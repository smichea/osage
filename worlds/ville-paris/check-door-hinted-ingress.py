#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Locate actual full-window offers relative to gateway arrival, FIFO admission and application.

The first possible and certain arrival times bound ambiguous packets with the same endpoint.
For a FIFO extension, retain every prior native write consistent with its endpoint, contiguous
range and latest possible gateway time. A command admitted only by shifted writes can still
have arrived later under a different policy. Counts describe the observed schedule.
"""
import argparse
from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
import json
from pathlib import Path
import runpy

HERE = Path(__file__).resolve().parent
FIFO = runpy.run_path(str(HERE / "check-door-fifo-wait.py"))
BYTES = runpy.run_path(str(HERE / "check-door-walk-bytes.py"))
read, digest, require = FIFO["read"], FIFO["digest"], FIFO["require"]


def interval(edges, anchor):
    require(anchor["before_ns"] <= anchor["after_ns"] and edges[0] <= edges[1],
            "inverted kernel clock or filter interval")
    return [(anchor["unix_ns"] + edge - anchor[key]) / 1e6
            for edge, key in zip(edges, ("after_ns", "before_ns"))]


def phase_at(early, late, install, removal):
    if late < install[0]:
        return "before_cut"
    if install[1] <= early and late < removal[0]:
        return "during_cut"
    if removal[1] <= early:
        return "after_restoration"
    return "boundary_overlap"


def head_at(first, tails):
    low, high = tails
    if first <= low:
        return "already_in_regional_history"
    if first == low + 1 == high + 1:
        return "exactly_next_in_fifo"
    if first > high + 1:
        return "skips_unadmitted_input"
    return "clock_overlap"


def hint_coverage(head, tail):
    if tail is None:
        return "absent"
    offset = tail - (head - 1)
    if offset == 0:
        return "no_queued_command"
    if offset == 48:
        return "entire_window_admitted"
    if 0 < offset < 48:
        return "partial_window_admitted"
    return "outside_window"


def fixed_second_packet(required, possible_writes):
    """Would the second half of this same 48-command window cover the admitted extension start?"""
    starts = [row["ordinary_first"] + 24 for row in possible_writes]
    if min(starts) > required:
        return "skips_required_command"
    if max(starts) <= required:
        return "covers_required_command"
    return "depends_on_source_write"


def fifo_extensions(writes, snapshots, gateway, clock_lo, cap):
    """Bind a FIFO extension to a native write only when every other offered range is impossible."""
    ends = defaultdict(list)
    for w in writes:
        ends[int(w["last"])].append(w)
    arrivals = defaultdict(list)
    for at, endpoint in gateway:
        arrivals[endpoint].append(at)
    extensions = []
    tail = 0
    for at, _, new_tail in snapshots:
        if at > cap:
            break
        if new_tail == tail:
            continue
        require(new_tail > tail, "FIFO tail regressed")
        hits = arrivals[new_tail]
        index = bisect_right(hits, at)
        require(index, "admitted endpoint without a preceding gateway event")
        latest = hits[index - 1]
        # A compatible input must contain the entire newly admitted interval and have
        # passed the gateway by this time. No datagram ID or FIFO ordering is assumed.
        matches = [w["id"] for w in ends[new_tail]
                   if int(w["first"]) <= tail + 1 and w["atUnixMs"] + clock_lo <= latest]
        require(matches, "FIFO extension has no compatible native offer")
        extensions.append(dict(first=tail+1, last=new_tail, admitted_host_ms=at,
                               latest_compatible_gateway_ms=latest, possible_writes=matches))
        tail = new_tail
    return extensions


def first_restored_extension(extensions, snapshots, times, removal, source_types):
    require(times[0] < removal[0] <= removal[1] < times[-1], "restoration outside regional trace")
    start = bisect_left(times, removal[0]) - 1
    stop = bisect_right(times, removal[1])
    depths = [tail - head for _, head, tail in snapshots[start:stop]]
    out = dict(fifo_depth_at_removal=[min(depths), max(depths)], candidates=[])
    for ext in extensions:
        at = ext["admitted_host_ms"]
        if at < removal[0]:
            continue
        out["candidates"].append(dict(first=ext["first"], last=ext["last"],
                                      possible_writes=ext["possible_writes"],
                                      source_types=sorted({source_types.get(w, "unscoped") for w in ext["possible_writes"]}),
                                      after_removal_ms=[at-removal[1], at-removal[0]]))
        if at > removal[1]:
            break
    return out


def measure(folder):
    net, cost, trace = (read(folder / p) for p in ("network.json", "walk-bytes.json", "network-trace.json"))
    require(cost["sender"] in ("admitted-prefix", "single") and cost["admission_hints"]["verified_pose_callbacks"] > 0,
            "expected qualified walk with receiver hints enabled")
    # Recheck the call-to-wire association, emitted bytes, reported pose tails and source digests.
    reconstructed = json.loads(json.dumps(BYTES["reduce"](folder), allow_nan=False))
    require(reconstructed == cost, "byte or pose receipt changed")
    require(digest(folder / "region.log") == net["region_log_sha256"], "regional trace changed")
    actor, session = cost["actor"], cost["session"]
    writes = [w for w in trace["walkWrites"] if w["message"] == 2 and w.get("actor") == actor]
    walk_type = read(folder / "network-client.json")["walk_steps_type"]
    require(writes and all(w["component"] == walk_type for w in writes),
            "unexpected component on actor movement stream")
    fifo, applied, _, snapshots, gateway = FIFO["regional"](folder / "region.log", actor, session)
    times = [s[0] for s in snapshots]
    # Same 1 ms log tolerance as check-door-fifo-wait. Each native write carries
    # the send call token recovered in the same JS realm while the call is live.
    lo, hi = cost["host_minus_predictor_clock_ms"]
    lo -= 1
    hi += 1
    cap = min(writes[-1]["atUnixMs"] + lo, times[-1])
    _, possible, certain = FIFO["packet_ranges"](writes, gateway, lo, cap)
    cut = net["outage"]
    install = interval([cut["install_start_ns"], cut["installed_ns"]], cut["clock_after_install"])
    removal = interval([cut["remove_start_ns"], cut["removed_ns"]], cut["clock_after_removal"])
    require(install[1] < removal[0] and removal[1] < cap, "overlapping or incompletely captured filter intervals")
    rows = []
    for w in writes:
        p = w.get("predictor")
        if p is None or p["pending"] != 48:
            continue
        low, high = w["atUnixMs"] + lo, w["doneUnixMs"] + hi
        first, last = int(w["first"]), int(w["last"])
        head = int(p["applied"]) + 1
        shifted = first != head
        hint = int(p["admittedThrough"]) if "admittedThrough" in p else None
        require(not shifted or (hint is not None and first == hint + 1), "shift detached from pose")
        row = dict(write_id=w["id"], cycle=p["cycle"], generation=p["generation"],
                   first=first, last=last, ordinary_first=head, hint_tail=hint,
                   kind="shifted" if shifted else "ordinary", host_ms=[low, high],
                   phase=phase_at(low, high, install, removal))
        rows.append(row)
        require(low <= high, "inverted native write bracket")
        if high > cap or low <= times[0]:
            row["bounded"] = False
            continue
        row["bounded"] = True
        # Equal clock stamps at a boundary cannot order two distinct processes.
        row["fifo_tail"] = [snapshots[bisect_left(times, low) - 1][2],
                           snapshots[bisect_right(times, high) - 1][2]]
        row["fifo_start"] = head_at(first, row["fifo_tail"])
        require(row["fifo_start"] != "skips_unadmitted_input", "sender skipped a still missing predecessor")
        row["head_location"], row["gateway_minus_offer_ms"] = FIFO["ingress_at_call"](
            first, low, high, cap, possible, certain, fifo, applied)
        # Only the region and earlier native writes can establish that coverage.
        # The advisory itself supplies no receive timestamp for this comparison.
        shifted_only = range(max(head + 24, first), last + 1)
        row["newly_covered_missing"] = [
            n for n in shifted_only
            if FIFO["ingress_at_call"](n, low, high, cap, possible, certain, fifo, applied)[0] == "not_yet_at_gateway"
        ]
    require(sum(r["kind"] == "shifted" for r in rows) == cost["admission_hints"].get("shifted", 0),
            "unaccounted shifted native write")
    by_id = {row["write_id"]: row for row in rows}
    shifted_ids = {r["write_id"] for r in rows if r["kind"] == "shifted"}
    source_types = {w["id"]: "ordinary" for w in writes if w.get("predictor") is not None}
    source_types.update(dict.fromkeys(shifted_ids, "shifted"))
    extensions = fifo_extensions(writes, snapshots, gateway, lo, cap)
    first_restored = first_restored_extension(extensions, snapshots, times, removal, source_types)
    relevant = []
    for ext in extensions:
        possible_shifted = shifted_ids.intersection(ext["possible_writes"])
        if not possible_shifted:
            continue
        ext["every_compatible_write_shifted"] = len(possible_shifted) == len(ext["possible_writes"])
        if ext["every_compatible_write_shifted"]:
            options = [by_id[wid] for wid in possible_shifted]
            phases = {r["phase"] for r in options}
            ext["offer_phase"] = phases.pop() if len(phases) == 1 else "multiple_possible_phases"
            ext["fixed_second_packet_at_unchanged_fifo"] = fixed_second_packet(ext["first"], options)
            ordinary_limit = max(r["ordinary_first"] + 23 for r in options)
            ext["commands_beyond_every_compatible_ordinary_prefix"] = max(
                0, ext["last"] - max(ordinary_limit, ext["first"] - 1))
        relevant.append(ext)
        if len(ext["possible_writes"]) == 1:
            source, = possible_shifted
            require("uniquely_admitted" not in by_id[source], "same write explained multiple extensions")
            by_id[source]["uniquely_admitted"] = [ext["first"], ext["last"]]
    return dict(cell=folder.name, mode=cost["mode"], transport=cost["transport"], sender=cost["sender"],
                manifest=cost["manifest"], server_sha256=net["server_sha256"], host_clock_offset_ms=[lo, hi],
                install_bracket_ms=install, removal_bracket_ms=removal, native_coverage_ends_at_ms=cap,
                files={p: digest(folder / p)
                       for p in ("network.json", "network-trace.json", "region.log", "walk-bytes.json")},
                offers=rows, first_restored_fifo_extension=first_restored,
                fifo_extensions_with_a_possible_shifted_source=relevant)


def summarize(cells):
    counts, unique_heads, unique_new = defaultdict(Counter), defaultdict(set), defaultdict(set)
    coverage, second_packets = defaultdict(Counter), defaultdict(Counter)
    for cell in cells:
        for row in cell["offers"]:
            key = (cell["sender"], row["kind"], row["phase"])
            c = counts[key]
            c["offers"] += 1
            coverage[key][hint_coverage(row["ordinary_first"], row["hint_tail"])] += 1
            if "uniquely_admitted" in row:
                first, last = row["uniquely_admitted"]
                c["writes_proven_to_extend_fifo"] += 1
                c["commands_proven_admitted_by_these_writes"] += last - first + 1
            if not row["bounded"]:
                c["outside_capture"] += 1
                continue
            c[row["head_location"]] += 1
            c[row["fifo_start"]] += 1
            identity = (cell["cell"], row["generation"])
            if row["head_location"] == "not_yet_at_gateway":
                unique_heads[key].add((*identity, row["first"]))
            missing = row["newly_covered_missing"]
            c["offers_exposing_a_missing_command_beyond_ordinary_packet"] += bool(missing)
            unique_new[key].update((*identity, n) for n in missing)
        for ext in cell["fifo_extensions_with_a_possible_shifted_source"]:
            if ext["every_compatible_write_shifted"]:
                group = (cell["sender"], "shifted", ext["offer_phase"])
                c = counts[group]
                second_packets[group][ext["fixed_second_packet_at_unchanged_fifo"]] += 1
                c["extensions_requiring_a_shifted_offer"] += 1
                c["commands_admitted_by_a_shifted_offer"] += ext["last"] - ext["first"] + 1
                c["admissions_beyond_every_compatible_ordinary_prefix"] += (
                    ext["commands_beyond_every_compatible_ordinary_prefix"]
                )
    return [dict(sender=k[0], kind=k[1], phase=k[2], **({"offers": 0} | v),
                 received_hint_at_offer=dict(coverage[k]), fixed_second_packet_at_unchanged_fifo=dict(second_packets[k]),
                 distinct_missing_heads=len(unique_heads[k]), distinct_newly_covered_missing=len(unique_new[k]))
            for k, v in sorted(counts.items())]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("visits", nargs="+", type=Path)
    args = parser.parse_args()
    cells = [measure(p) for p in args.visits]
    require(len({c["cell"] for c in cells}) == len(cells)
            and len({c["files"]["network-trace.json"] for c in cells}) == len(cells), "duplicate input visit")
    require(len({(c["manifest"], c["server_sha256"]) for c in cells}) == 1, "mixed manifest or server")
    args.output.write_text(json.dumps(dict(summary=summarize(cells), cells=cells), indent=2, allow_nan=False) + "\n")


if __name__ == "__main__":
    main()
