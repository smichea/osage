#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Offline fixed-delivery replay of periodic mirror State alongside complete reliable displays."""

import argparse
from bisect import bisect_right
from hashlib import sha256
import json
import math
from pathlib import Path
import runpy

audit = runpy.run_path(str(Path(__file__).with_name("audit-mirror-s5.py")))
require, stats = audit["require"], audit["stats"]


def unique(rows, key):
    result = {}
    for row in rows:
        value = row[key]
        require(value not in result, ("multiple packets", key, value))
        result[value] = row
    return result


def distribution(segments):
    """Each segment has a linearly increasing age, and constant XYZ error/lag."""
    total = sum(end - start for start, end, _, _ in segments)

    def fraction_above(us):
        return sum(max(0, end - max(start, us)) for start, end, _, _ in segments) / total

    def percentile(p):
        lo, hi = 0, max(end for _, end, _, _ in segments)
        for _ in range(50):
            mid = (hi + lo) / 2
            if fraction_above(mid) > 1 - p:
                lo = mid
            else:
                hi = mid
        return round(hi / 1000, 3)

    def static_p95(selector):
        cumulative = 0
        for value, duration in sorted((selector(s), s[1] - s[0]) for s in segments):
            cumulative += duration
            if cumulative >= 0.95 * total:
                return round(value, 3)

    return dict(
        duration_us=total,
        p95_age_ms=percentile(0.95),
        pct_over_100ms=round(100 * fraction_above(100_000), 3),
        p95_lag_ticks=static_p95(lambda s: s[2]),
        p95_position_error_cm=static_p95(lambda s: s[3]),
    )


def intervals(events, prepared, xyz, first, last):
    """Latest tick wins, including late deliveries and equal-tick duplicates."""
    lo, hi = prepared[first], prepared[last + 1]
    seen = None
    advances = []
    times = []
    samples = []
    for at, tick in sorted(events):
        if at >= hi:
            break
        if tick not in prepared or (seen is not None and tick <= seen):
            continue
        require(prepared[tick] <= at, ("sample from future", tick, at))
        seen = tick
        times.append(at)
        samples.append(tick)
        if lo <= at:
            advances.append(at)
    require(bisect_right(times, lo) > 0, "missing warm-up at window start")
    tick_list = sorted(prepared)
    tick_starts = [prepared[t] for t in tick_list]
    cuts = sorted({lo, hi, *advances, *(prepared[t] for t in range(first, last + 1))})
    segments = []
    for at, stop in zip(cuts, cuts[1:]):
        displayed = samples[bisect_right(times, at) - 1]
        current = tick_list[bisect_right(tick_starts, at) - 1]
        require(
            displayed <= current and displayed in xyz and current in xyz, "missing position or incorrect tick"
        )
        segments.append(
            (
                at - prepared[displayed],
                stop - prepared[displayed],
                current - displayed,
                100 * math.dist(xyz[displayed], xyz[current]),
            )
        )
    require(sum(b - a for a, b, _, _ in segments) == hi - lo, "time coverage")
    return segments


def varint(value):
    return max(1, (value.bit_length() + 6) // 7)


def submessage(payload):
    # Each field used below has a single-byte key in protocol.proto.
    return 1 + varint(payload) + payload


def entry_size(tick, entity, display_type, position, display_bytes):
    # Infer every legal fixed32 field count consistent with the observed
    # absolute ComponentChanged length. Coordinates were read as f32. Quat
    # and scale components are never assumed equal across ticks.
    scalar = lambda v: 1 + varint(v)
    translation = submessage(5 * sum(value != 0.0 for value in position))
    candidates = set()
    for nq in range(5):
        for scale in (None, 0, 1, 2, 3):
            pose = translation + submessage(5 * nq) + (0 if scale is None else submessage(5 * scale))
            timed = scalar(tick) + 2 + submessage(pose)
            component = scalar(display_type) + submessage(timed)
            packet = submessage(scalar(entity) + submessage(component))
            if packet != display_bytes:
                continue
            ordinary = pose + (submessage(3 * 5) if scale is None else 0)
            transform = scalar(1) + submessage(ordinary)
            candidates.add(submessage(scalar(entity) + submessage(transform)))
    require(len(candidates) == 1, ("ambiguous ordinary pose width", entity, tick, display_bytes, candidates))
    return candidates.pop()


def omission_size(wire_bytes, entry):
    # A WT State packet is a ServerMessage carrying exactly one StateDatagram.
    bodies = [n for n in range(max(0, wire_bytes - 11), wire_bytes) if submessage(n) == wire_bytes]
    require(len(bodies) == 1 and bodies[0] >= entry, "invalid State envelope")
    return wire_bytes - submessage(bodies[0] - entry)


def socket_replay(rows, peer_rows, mirror, prepared, first, last):
    window = range(first, last + 1)

    def poses(log):
        return unique(
            (
                v
                for v in log
                if v["kind"] == "display" and v["id"] == mirror and v["has_pose"] and v["complete"]
            ),
            "tick",
        )

    source = poses(rows)
    require(all(t in source for t in window), "missing reliable image")
    state = unique((v for v in rows if v["kind"] == "state"), "tick")
    peers = [(poses(rs), unique((v for v in rs if v["kind"] == "state"), "tick")) for rs in peer_rows]
    xyz = {}
    delta = {}
    flag_bytes = 0
    for display, other_state in peers:
        for t, row in display.items():
            if row["marked"] and row["transform_applied"]:
                require(t not in xyz or row["xyz"] == xyz[t], ("sibling geometry", t))
                xyz[t] = row["xyz"]
        for t in window:
            if t not in state or t not in other_state:
                continue
            old, new = state[t], other_state[t]
            require(old["prepared_us"] == new["prepared_us"] == prepared[t], "different public State")
            require(sorted(old["acks"]) == sorted(new["acks"]), "differing non-mirror inputs")
            require(all(e != mirror for e, _ in new["poses"]), "projected peer retained mirror")
            require(display[t]["marked"], ("not a projectable tick", t))
            size = old["bytes"] - new["bytes"]
            require(size > 0 and delta.get(t, size) == size, "mismatched State envelope size")
            delta[t] = size

    direct_size_pairs = len(delta)
    for t in window:
        if t not in state:
            continue
        require(t in xyz and t in source, "no certified same-tick geometry")
        entry = entry_size(t, mirror, peer_rows[0][0]["source"], xyz[t], source[t]["bytes"])
        size = omission_size(state[t]["bytes"], entry)
        if t in delta:
            require(
                size == delta[t], ("codec length differs from two actual public packets", t, size, delta[t])
            )
        delta[t] = size
    delivered = {
        t: (row["applied_us"], t) for t, row in state.items() if any(e == mirror for e, _ in row["poses"])
    }
    for t in delivered.keys() & xyz.keys():
        position = next(x for e, x in state[t]["poses"] if e == mirror)
        require(position == xyz[t], ("mismatched reliable and State positions", t))
    require(all(t in xyz for t in window), "missing independent geometry")
    for t in window:
        # Charge the negotiated marker on every reliable sample in every replay policy.
        sizes = {
            display[t]["bytes"] - source[t]["bytes"]
            for display, _ in peers
            if t in display and display[t]["marked"]
        }
        require(sizes == {2}, ("unproven flag size", t, sizes))
        flag_bytes += 2
    reliable = [(r["applied_us"], t) for t, r in source.items()]
    ambiguous = {t: (r["applied_us"], t) for t, r in state.items() if t in window and t not in delivered}
    overlap = sorted(set(window) & source.keys() & delivered.keys())
    lead = [(source[t]["applied_us"] - delivered[t][0]) / 1000 for t in overlap]
    base = (
        sum(r["bytes"] for r in rows if r["kind"] in ("display", "state") and r["tick"] in window)
        + flag_bytes
    )
    policies = {}
    all_segments = {}
    for period in (0, 1, 2, 4):
        for phase in range(max(1, period)):

            def retained(t):
                return bool(period and t % period == phase)

            events = reliable + [event for t, event in delivered.items() if retained(t)]
            seg = intervals(events, prepared, xyz, first, last)
            possibility = intervals(
                events + [event for t, event in ambiguous.items() if retained(t)], prepared, xyz, first, last
            )
            omit = [t for t in state if t in window and not retained(t)]
            name = f"{period}/{phase}" if period else "none"
            policies[name] = dict(
                continuous=distribution(seg),
                received_protobuf_bytes=base - sum(delta[t] for t in omit),
                if_late_state_contained_mirror=distribution(possibility),
            )
            all_segments[name] = seg
    return dict(
        paired_state_envelope_sizes_checked=direct_size_pairs,
        same_tick_pairs=len(overlap),
        state_first=sum(x > 0 for x in lead),
        display_first=sum(x < 0 for x in lead),
        equal=sum(x == 0 for x in lead),
        display_minus_state_ms=stats(lead),
        absent_state_ticks=sorted(set(window) - state.keys()),
        state_payload_unobserved=sorted(ambiguous),
        policies=policies,
    ), all_segments


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("campaign", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    output = {}
    pooled = {}
    hashes = {}
    for name in ("wt-ba", "wt-ab"):
        cell = args.campaign / name
        receipt = json.loads((cell / "audit.json").read_bytes())
        for file, digest in receipt["sources"].items():
            require(sha256((cell / file).read_bytes()).hexdigest() == digest, file)
        hashes[name] = sha256((cell / "audit.json").read_bytes()).hexdigest()
        logs = {f.stem: [json.loads(row) for row in f.open()] for f in cell.glob("*.jsonl")}
        events = {
            r: audit["read_server"](cell / p) for r, p in [("A", "server.log"), ("B", "target-server.log")]
        }
        for label, rows in logs.items():
            if rows[0]["source"]:
                continue
            r = label[0]
            sid = rows[0]["session"]
            meta = receipt["sockets"][label]
            prepared = {
                t: v[2]
                for ((session, t, lane, _), stage), v in events[r].items()
                if (session, lane, stage) == (sid, "state", "offer")
            }
            peers = [v for k, v in logs.items() if k.startswith(r) and v[0]["source"]]
            key = f"{name}/{label}"
            output[key], seg = socket_replay(
                rows, peers, meta["mirror"], prepared, meta["first_tick"], meta["last_tick"]
            )
            for policy, segments in seg.items():
                pooled.setdefault(policy, []).extend(segments)
    aggregate = {}
    for key, segments in pooled.items():
        policies = [s["policies"][key] for s in output.values()]
        aggregate[key] = dict(
            continuous=distribution(segments),
            received_protobuf_bytes=sum(p["received_protobuf_bytes"] for p in policies),
        )
    args.output.write_text(
        json.dumps(dict(audit_sha256=hashes, sockets=output, aggregate=aggregate), indent=2) + "\n"
    )


if __name__ == "__main__":
    main()
