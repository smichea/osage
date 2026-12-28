#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Run the rendered threshold against a private, impaired WebSocket or WebTransport gateway."""
import argparse
from contextlib import ExitStack, suppress
from datetime import datetime
import json
import math
import os
from pathlib import Path
import re
import runpy
import signal
import struct
import subprocess
import sys
import threading
import time
from tempfile import TemporaryDirectory

from courtyard_door_network import CUT_SECONDS, DoorNetwork, HOST, count

HERE = Path(__file__).resolve().parent
ROUTE = HERE / "visit/route"
S5 = runpy.run_path(str(ROUTE / "check-s5.py"))
regional = runpy.run_path(str(HERE / "check-door-network-trace.py"))["regional"]
FIFO = runpy.run_path(str(HERE / "check-door-fifo-wait.py"))


def transferred_service(events, first_tick):
    """Bound admission by the first observed simulator substep with that pending tail."""
    head = tail = 0
    applied, visible = {}, {}
    previous = -math.inf
    for index, (at, row) in enumerate(events):
        tick, last, pending = int(row["tick"]), int(row["last"]), int(row["pending"])
        end = last + pending
        if (row["stage"] != '"applied"' or tick != first_tick + index // 2 or at < previous
                or int(row["first"]) != head + 1 or last != head + int(head < end)
                or pending < 0 or end < tail or end > head + 48 or (index % 2 and end != tail)):
            raise ValueError("invalid transferred substep")
        for seq in range(tail+1, end+1):
            visible[seq] = at
        if head != last:
            applied[last] = at
        previous, head, tail = at, last, end
        if index % 2 and head >= 48:
            return visible, applied
    raise ValueError("incomplete transferred service")


def ingress_events(path, actor):
    for line in path.read_text().splitlines():
        if "osage_input_timing:" not in line:
            continue
        row = dict(FIFO["FIELDS"].findall(line))
        if row.get("actor") != actor:
            continue
        if row.get("session", "1") != "1":
            raise ValueError("unexpected walking session")
        yield datetime.fromisoformat(line.split()[0]).timestamp()*1000, row


def ingress(path, actor, cut, offers):
    if "walker" in cut:
        gateway = [(at, int(row["last"])) for at, row in ingress_events(path, actor) if row["stage"] == '"gateway"']
        first = cut["walker"]["committed"]["first_target_tick"]
        fifo, applied = transferred_service(ingress_events(path.with_name("peer.log"), actor), first)
    else:
        events = []
        first_tick = None
        for at, row in ingress_events(path, actor):
            events.append((at, row))
            # Stop on the complete fixed tick containing step 48.
            if row["stage"] == '"applied"':
                if row["tick"] == first_tick and int(row["last"]) >= 48:
                    break
                first_tick = row["tick"]
        fifo, applied, _, _, gateway = FIFO["reconstruct"](events)
    restored = cut["restored_ms"]
    if not gateway or gateway[0][0] < cut["end_ms"] or 48 not in applied:
        raise ValueError("missing or premature post-cut delivery")
    packets = {}
    for end in (24, 48):
        sent = [at-restored for at, last in offers["repeats"] if last == end]
        arrivals = [at-restored for at, last in gateway if last == end]
        if len(sent)<2 or not arrivals or arrivals[0]>fifo[end]-restored:
            raise ValueError(f"unmatched repeated packet ending at {end}")
        packets[end] = dict(sent_ms=sent, arrivals_ms=arrivals, applied_ms=applied[end]-restored)
        key = "observed_tail_ms" if "walker" in cut else "admitted_ms"
        packets[end][key] = fifo[end]-restored
    return packets


def state(folder, revision):
    door = json.loads((folder / "door.json").read_bytes())["door"]
    if door["revision"] != revision or door["open"] != (revision % 2 == 1):
        raise ValueError(f"unexpected durable door at revision {revision}")


class WalkerClock:
    """Single ticket writer, with a pause for the three handoff boundaries."""
    def __init__(self, folder, server, distinct=False):
        self.distinct = distinct
        helpers = runpy.run_path(str(ROUTE / "check-stopped-door-page.py"))

        class Clock(helpers["Clock"]):
            def settled(self):
                if not self.journal.exists():
                    return False
                regions = helpers["read"](self.journal)["regions"]
                return all(regions.get(name, {}).get("finished") == self.tick for name in ("courtyard", "bank"))

        self.clock = Clock(folder)
        self.server = server
        self.helpers = helpers
        self.held = False
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.error = None
        self.thread = threading.Thread(target=self.drive, daemon=True)
        self.thread.start()

    def drive(self):
        while not self.stop.wait(1 / 30):
            with self.lock:
                if self.stop.is_set():
                    return
                if self.held:
                    continue
                try:
                    self.clock.advance()
                except OSError as error:
                    self.error = error
                    return

    def close(self):
        self.stop.set()
        self.thread.join()
        if self.error is not None and self.clock.path.parent.exists():
            raise self.error

    def hold(self):
        with self.lock:
            self.helpers["wait"](self.clock.settled, "both walker regions before input")
            self.held = True

    def transfer(self, actor, close_pending):
        with self.lock:
            self.helpers["wait"](self.clock.settled, "both walker regions before capture")
            ready = dict(actor=actor, principal="threshold-walker")
            status = self.helpers["handoff"](self.server, self.clock, ready, "courtyard", "bank", 1)
            receipt = dict(committed=self.checkpoint(status), at_ms=time.time_ns()/1e6)
            if self.held:
                op = self.helpers["read"](self.clock.journal)["operation"]
                receipt.update(captured=self.image(op["captured"]), boundary=self.image(op["boundary"]))
                if not close_pending:
                    self.drain(receipt)
            return receipt

    def advance_queue(self, receipt, ticks, key):
        # Caller holds the lock or has paused the background tick writer.
        for i in range(ticks):
            self.clock.boundary()
            if self.distinct or i == ticks - 1:
                image = self.image(self.helpers["read"](self.clock.journal)["operation"]["confirmed"])
                if i == ticks - 1:
                    receipt[key] = image
                else:
                    receipt.setdefault("intermediate", []).append(image)
        if key == "drained":
            self.held = False

    def drain(self, receipt):
        self.advance_queue(receipt, 21, "drained")

    def panel_pending(self, folder, receipt, revision, split=False):
        action = "close" if revision == 2 else "reopen"
        opened = revision == 3
        # The independent relay can commit while both simulators are paused.
        # Gateway receipt alone can race the publication of the next ticket.
        def committed():
            door = self.helpers["read"](folder / "door.json")["door"]
            if door["revision"] < revision:
                return False
            tick = self.clock.tick + 1
            if (door["revision"] != revision or door["open"] != opened
                    or door["panel"]["poses"].get(str(tick)) != {"revision": revision, "open": opened}):
                raise ValueError(f"{action} missing at tick {tick}: {door['panel']}")
            receipt[action + "_entity"] = door["identity"]["entity"]
            receipt[action + "_tick"] = tick
            return True

        with self.lock:
            self.helpers["wait"](committed, f"durable operator {action} before next release", seconds=3)
            if opened:
                self.advance_queue(receipt, 15, "drained")
            elif split:
                self.advance_queue(receipt, 3, "before_transfer")
            else:
                self.drain(receipt)

    def publish_transfer(self, receipt):
        with self.lock:
            self.advance_queue(receipt, 3, "before_reopen")

    def image(self, data):
        image = self.helpers["confirmed"](data, position=True)
        if self.held:
            raw = subprocess.check_output(["protoc", "--decode_raw"], input=bytes(data["data"])).decode()
            image["pending"] = re.findall(r"^10 \{\n(.*?)^\}", raw, re.M | re.S)
            if self.distinct:
                # WalkerCheckpoint.transform.rotation (5.2) is a unit quaternion.
                transform = re.search(r"^5 \{\n(.*?)^\}", raw, re.M | re.S)[1]
                rotation = re.search(r"^  2 \{\n(.*?)^  \}", transform, re.M | re.S)[1]
                words = dict(re.findall(r"^    ([1234]): 0x([0-9a-fA-F]{8})$", rotation, re.M))
                image["rotation"] = [struct.unpack(">f", bytes.fromhex(words.get(str(i), "00000000")))[0]
                                     for i in range(1, 5)]
        return image

    def checkpoint(self, status):
        operation = self.helpers["read"](self.clock.journal)["operation"]
        image = self.image(operation["confirmed"])
        if image["tick"] != status["confirmed_tick"] or operation["home_session"] != 1:
            raise ValueError("unexpected checkpoint tick or home session")
        return dict(status, image=image, session=operation["home_session"])

    def status(self):
        with self.lock:
            self.stop.set()
            self.helpers["wait"](self.clock.settled, "both walker regions before audit")
            status = json.loads(self.helpers["cli"](self.server, "walker-transfer-status", self.clock.journal))
            return self.checkpoint(status)


def transfer_closed_door(folder, server, process, start):
    journal = folder / "door.json"
    while True:
        before = json.loads(journal.read_bytes())
        if process.poll() is not None or time.monotonic() - start > 20:
            raise ValueError("no closed door ready for transfer")
        if before["door"]["revision"] < 2:
            time.sleep(.01)
            continue
        if (before["owner"], before["epoch"], before["door"]["revision"], before["door"]["open"]) != (
                "courtyard", 1, 2, False):
            raise ValueError("unexpected pre-transfer state")
        attempt = subprocess.run([server, "transfer-door", journal, "courtyard", "bank", "1"],
                                 text=True, capture_output=True, timeout=5)
        if attempt.returncode and "door destination not ready" in attempt.stderr:
            time.sleep(.02)
            continue
        if attempt.returncode or attempt.stdout.strip() != "2":
            raise ValueError(f"transfer failed: {attempt.stderr}")
        after = json.loads(journal.read_bytes())
        if ((after["owner"], after["epoch"], after["previous_owner"]) != ("bank", 2, "courtyard")
                or before["door"] != after["door"] or before["manifest_sha256"] != after["manifest_sha256"]):
            raise ValueError("door state changed across transfer")
        return dict(at_ms=time.time_ns()/1e6, revision=2, owner="bank", epoch=2,
                    entity=after["door"]["identity"]["entity"])


def queued_history(cut, actor, source, destination, closed, reopened=None):
    """Check all FIFO snapshots against the offered commands and regional traces."""
    receipt = cut["walker"]
    capture = receipt["committed"]["capture_tick"]
    offers = receipt["headings"]
    if len(offers) != 48:
        raise ValueError("incomplete queued approach")
    steps = {}
    x, y, z = receipt["origin"]
    previous = cut["start_ms"]
    closing = "close_tick" in receipt
    if closing and not (receipt["close_entity"] == cut["transfer"]["entity"]
                        and receipt["close_tick"] == capture + 3 and receipt["at_ms"] <= closed):
        raise ValueError("close request outside the committed handoff")
    resumed = "before_reopen" in receipt
    transfer = cut["transfer"]["at_ms"]
    if resumed and not (closing and receipt["reopen_entity"] == receipt["close_entity"]
                        and receipt["reopen_tick"] == capture + 9 and reopened is not None
                        and transfer <= reopened <= cut["end_ms"]):
        raise ValueError("unexpected bank reopening")
    for seq, heading in enumerate(offers, 1):
        key = actor, seq
        region, other = (source, destination) if seq <= 4 else (destination, source)
        if key not in region or key in other:
            raise ValueError(f"wrong simulator for queued step {seq}")
        stamp, tick, panel, feet = steps[key] = region[key]
        blocked = closing and seq > 6 and not (resumed and seq > 18)
        if resumed and seq > 18:
            timed = reopened <= stamp <= cut["end_ms"]
        elif resumed and seq > 12:
            timed = transfer <= stamp <= reopened
        else:
            timed = closed <= stamp <= transfer if blocked else stamp <= closed
        if not blocked:
            x -= math.sin(heading) * 1.4 / 60
            z -= math.cos(heading) * 1.4 / 60
        if not (previous <= stamp and tick == capture + (seq-1)//2
                and timed
                and panel == ("Closed" if blocked else "Open") and math.dist(feet, [x, y, z]) < .001):
            raise ValueError(f"unexpected queued step {seq}: {region[key]} expected {[x,y,z]}")
        previous = stamp

    snapshots = [(2, receipt["captured"]), (4, receipt["boundary"]), (6, receipt["committed"]["image"])]
    if resumed:
        snapshots.extend([(12, receipt["before_transfer"]), (18, receipt["before_reopen"])])
    snapshots.append((48, receipt["drained"]))
    if receipt.get("distinct"):
        if len({struct.pack(">f", heading) for heading in offers}) != 48:
            raise ValueError("duplicate offered heading")
        snapshots.extend((int(img["confirmedApplied"]), img) for img in receipt["intermediate"])
        snapshots.sort(key=lambda pair: pair[0])
        if [seq for seq, _ in snapshots] != list(range(2, 49, 2)):
            raise ValueError("incomplete per-tick queue history")
    for seq, image in snapshots:
        if receipt.get("distinct"):
            half = offers[seq-1] / 2
            expected = [0, math.sin(half), 0, math.cos(half)]
            # Either quaternion sign encodes the same rotation.
            if not min(math.dist(image["rotation"], [sign*v for v in expected]) for sign in (-1, 1)) < 1e-5:
                raise ValueError(f"unexpected rotation after step {seq}")
        _, tick, _, feet = steps[actor, seq]
        suffix = ["  1: 0x3f800000\n  3: 0x" + struct.pack(">f", heading).hex() + "\n"
                  for heading in offers[seq:]]
        if not (image["tick"] == tick and image["actor"] == actor and image["confirmedApplied"] == str(seq)
                and image["pending"] == suffix and math.dist([image["pose"][k] for k in "xyz"], feet) < .001):
            raise ValueError(f"queued checkpoint mismatch after step {seq}")
    receipt["history"] = list(steps.values())
    return steps


def walker_history(cut, actor, replaced, source, destination):
    """Match the handoff receipt with the single simulator for each observed step."""
    receipt = cut["walker"]
    initial, final = receipt["committed"], receipt["final"]
    first = initial["capture_tick"] + 2
    queued = "drained" in receipt
    stopped = receipt.get("drained", initial["image"])
    if not (cut["start_ms"] <= receipt["at_ms"] <= cut["transfer"]["at_ms"] <= cut["end_ms"]
            and initial["phase"] == "committed" and initial["target_ready"]
            and initial["image"]["confirmedApplied"] == ("6" if queued else "0")
            and initial["confirmed_tick"] == first and initial["ended_tick"] is None
            and initial["regions"] == {"bank": first, "courtyard": first}):
        raise ValueError("unconfirmed walker cutover")
    for status in (initial, final):
        if not (str(status["actor"]) == status["image"]["actor"] == actor and status["session"] == 1
                and status["principal"] == "threshold-walker"
                and status["home"] == status["source"] == "courtyard"
                and status["owner"] == status["target"] == "bank"
                and status["epoch"] == 2 and status["source_epoch"] == 1
                and status["source_checkpoint_tick"] == status["ack_tick"] == first-1
                and status["capture_tick"] == first-2 and status["batch_tick"] is None
                and status["first_target_tick"] == first and status["confirmed_tick"] >= first):
            raise ValueError("changed walker identity or authority boundary")
    finished = final["regions"]
    if finished["bank"] != finished["courtyard"] or finished["bank"] < final["confirmed_tick"]:
        raise ValueError("unsettled final walker regions")
    if replaced:
        if not (final["phase"] == "ended" and final["reason"] == "original player left the source region"
                and final["ended_tick"] == final["confirmed_tick"] + 1 <= finished["bank"] and not destination
                and final["image"]["pose"] == stopped["pose"] and final["image"]["confirmedApplied"] == stopped["confirmedApplied"]
                and source and all(a != actor and tick >= final["ended_tick"] for (a, _), (_, tick, _, _) in source.items())):
            raise ValueError("old walker survived replacement")
    elif not (final["phase"] == "committed" and final["ended_tick"] is None and not source and destination
              and final["confirmed_tick"] == finished["bank"]
              and all(a == actor and tick >= first for (a, _), (_, tick, _, _) in destination.items())
              and (actor, 48) in destination and destination[actor, 48][1] <= final["confirmed_tick"]):
        raise ValueError("retained walker moved outside destination")
    else:
        sequence = int(final["image"]["confirmedApplied"])
        pose = [final["image"]["pose"][k] for k in "xyz"]
        last = destination.get((actor, sequence))
        if sequence < 48 or not last or last[1] > final["confirmed_tick"] or math.dist(pose, last[3]) > .001:
            raise ValueError("destination checkpoint disagrees with movement")


def region_history(folder, cut, actor=None, replaced=False):
    steps, decisions = regional(folder / "region.log")
    if "transfer" in cut:
        peer_steps, peer = regional(folder / "peer.log")
        if "walker" in cut:
            if "drained" in cut["walker"]:
                queued = queued_history(cut, actor, steps, peer_steps, decisions[2][0], peer[3][0])
                steps = {k: v for k, v in steps.items() if k not in queued}
                if replaced:
                    peer_steps = {k: v for k, v in peer_steps.items() if k not in queued}
            walker_history(cut, actor, replaced, steps, peer_steps)
            if not replaced:
                steps = peer_steps
        elif peer_steps:
            raise ValueError("unexpected movement on door peer")
        if set(decisions) != {1, 2} or set(peer) != {3, 4}:
            raise ValueError(f"unexpected regional writes {decisions} / {peer}")
        if not (decisions[1][0] <= cut["start_ms"] <= decisions[2][0] <= cut["transfer"]["at_ms"]
                <= min(cut["end_ms"], peer[3][0]) and peer[3][0] < peer[4][0]
                and [decisions[1][1], decisions[2][1], peer[3][1], peer[4][1]] == [True, False, True, False]):
            raise ValueError("transfer outside closed outage")
        cut["transfer"].update(source=decisions.copy(), destination=peer)
        decisions.update(peer)
    return steps, decisions


def audit(folder, row, cut):
    actor = row["offers"]["actor"]
    steps, decisions = region_history(folder, cut, actor)
    if "drained" in cut.get("walker", {}):
        if math.dist(steps[actor, 48][3], row["confirmedFeet"]) > .001:
            raise ValueError("queued arrival disagrees with public pose")
        return dict(actor=actor, applied=48, feet=steps[actor, 48][3],
                    close_ms=decisions[2][0], reopen_ms=decisions[3][0])
    history = [(n, tick, panel, feet) for (a, n), (_, tick, panel, feet) in steps.items() if a == actor and n <= 48]
    if [n for n, *_ in history] != list(range(1, 49)):
        raise ValueError(f"missing regional steps for {actor}, found {len(history)}")
    if not cut["start_ms"] <= decisions[2][0] <= cut["end_ms"] or decisions[2][1]:
        raise ValueError("the operator did not close during the outage")
    if steps[actor, 1][0] < cut["restored_ms"] or steps[actor, 48][0] >= decisions[3][0]:
        raise ValueError("unexpected step timing around the cut")
    if any(panel != "Closed" or math.dist(feet, row["confirmedFeet"]) > .001 for _, _, panel, feet in history):
        raise ValueError("regional door contact disagrees with public pose")
    return dict(actor=actor, applied=len(history), ticks=[history[0][1], history[-1][1]],
                packets=ingress(folder / "region.log", actor, cut, row["offers"]),
                history=history, close_ms=decisions[2][0], reopen_ms=decisions[3][0],
                first_after_restore_ms=steps[actor, 1][0] - cut["restored_ms"], feet=history[-1][3])


def replacement_inputs(path, row, cut):
    """Keep the original cutoff and locate all rejected inputs on the same host clock."""
    old = row["offers"]["actor"]
    new, session = row["fresh"]["actor"], row["fresh"]["session"]
    start, restored = cut["start_ms"], cut["restored_ms"]
    grants = grant_offsets(row["grants"], cut)
    if len(grants) != 3 or row["grants"][1]["grant"] != 0:
        raise ValueError("missing grant loss before replacement")
    lost, granted = (restored + offset for offset in grants[1:])
    left = gateway_events(path, restored).get("left")
    queued = "drained" in cut.get("walker", {})
    last_allowed = first_fresh = None
    rejected = []
    for line in path.read_text().splitlines():
        if "osage_input_timing:" not in line or 'stage="gateway"' not in line:
            continue
        event = dict(FIFO["FIELDS"].findall(line))
        stamp = datetime.fromisoformat(line.split()[0]).timestamp()*1000
        identity = event["actor"], event["session"]
        if identity == (new, session):
            first_fresh = stamp if first_fresh is None else min(first_fresh, stamp)
        elif queued and identity == (old, "1") and stamp < start:
            last_allowed = stamp if last_allowed is None else max(last_allowed, stamp)
        else:
            rejected.append(dict(actor=identity[0], session=identity[1], last=int(event["last"]),
                                 cut_ms=stamp-start, restore_ms=stamp-restored, loss_ms=stamp-lost,
                                 departure_ms=None if left is None else stamp-restored-left,
                                 grant_ms=stamp-granted))
    timing = dict(install_ms=cut["install_ms"]-start, removal_ms=cut["end_ms"]-start,
                  restored_ms=restored-start, loss_ms=lost-start, grant_ms=granted-start,
                  departure_ms=None if left is None else restored-start+left,
                  last_allowed_ms=None if last_allowed is None else last_allowed-start,
                  first_fresh_ms=None if first_fresh is None else first_fresh-start, rejected=rejected)
    if "pause_ms" in cut:
        timing["pause_ms"] = cut["pause_ms"]
    cut["replacement_inputs"] = timing
    if rejected:
        print(json.dumps({"rejected_gateway_inputs": timing}), file=sys.stderr, flush=True)
        raise ValueError(f"unexpected replacement traffic: {len(rejected)} rejected gateway inputs")
    if "pause_ms" in cut:
        raise ValueError("negative control did not expose a delayed input")
    if first_fresh is None or int(session) <= 2:
        raise ValueError("no replacement traffic")


def replacement(folder, row, cut, reopen):
    path = folder / "region.log"
    steps, decisions = region_history(folder, cut, row["offers"]["actor"], True)
    old, new = row["offers"]["actor"], row["fresh"]["actor"]
    if old == new or any(actor != new for actor, _ in steps):
        raise ValueError("unexpected regional actor after replacement")
    if not cut["start_ms"] <= decisions[2][0] <= cut["end_ms"] or decisions[2][1]:
        raise ValueError("missing durable closure during outage")
    if reopen and not (decisions[2][0] < decisions[3][0] <= cut["end_ms"] and decisions[3][1]):
        raise ValueError("missing durable reopening during outage")
    expected = "Open" if reopen else "Closed"
    session = row["fresh"]["session"]
    replacement_inputs(path, row, cut)
    first = row["grants"][-1]["feet"]
    for seq in range(1, 49):
        stamp, tick, panel, feet = steps[new, seq]
        if stamp < cut["restored_ms"] or panel != expected or math.dist(feet, first) > .001:
            raise ValueError("inherited movement or wrong leaf")
    return dict(old=old, actor=new, session=session, idle=48, first_after_restore_ms=steps[new, 1][0]-cut["restored_ms"],
                feet=first, panel=expected, close_ms=decisions[2][0], reopen_ms=decisions[3][0])


def queue(transport):
    handle = "40:" if transport == "webtransport" else "30:"
    q = next(q for q in S5["qdiscs"]() if q["handle"] == handle and q["kind"] == "netem")
    delay = q["options"]["delay"]
    if (delay["delay"], delay["jitter"]) != (.04, .01):
        raise ValueError("unexpected S5 delay profile")
    if transport == "webtransport" and q["options"]["loss-random"]["loss"] != .02:
        raise ValueError("unexpected S5 UDP loss profile")
    return q


def grant_offsets(grants, cut):
    """Align the browser's monotonic clock with the local network namespace."""
    if abs(cut["restored_ms"] - cut["start_ms"] - cut["duration_ms"]) > 5:
        raise ValueError("host clock changed during outage")
    if any(abs(g["clockErrorMs"]) > 5 for g in grants):
        raise ValueError("browser clock changed during trial")
    if not grants or grants[0]["unixMs"] >= cut["start_ms"]:
        raise ValueError("missing initial grant before outage")
    return [g["unixMs"] - cut["restored_ms"] for g in grants]


def gateway_events(path, restored_ms, session=1, *, before=None):
    """Report the selected walker's lifecycle and first post-cut input, if observed."""
    events = {}
    selected = re.compile(rf"\bsession={int(session)}\b")
    for line in path.read_text().splitlines():
        if not selected.search(line):
            continue
        if "session joined" in line:
            key = "joined"
        elif "session left" in line:
            key = "left"
        elif "ending overloaded scoped session" in line:
            key = "overloaded"
        elif "osage_input_timing:" in line and 'stage="gateway"' in line:
            key = "input"
        else:
            continue
        if key not in events:
            at = datetime.fromisoformat(line.split()[0]).timestamp()*1000
            if key == "input" and before is not None and at < before:
                continue
            events[key] = at - restored_ms
    return events


def connection_attempts(row, cut):
    """Match the live WebTransport attempt to each grant and its gateway session."""
    attempts = {}
    previous = -math.inf
    for event in row["transportEvents"]:
        number, name = event["attempt"], event["event"]
        at = event["unixMs"] - cut["restored_ms"]
        if not math.isfinite(at) or at < previous or type(number) is not int:
            raise ValueError("invalid transport chronology")
        previous = at
        if name == "created":
            if number != len(attempts) + 1:
                raise ValueError("nonconsecutive transport attempts")
            attempts[number] = {}
        attempt = attempts.get(number)
        if (attempt is None or name not in ("created", "ready", "failed", "closed", "rejected", "client-close")
                or name in attempt or (name in ("ready", "failed") and ("ready" in attempt or "failed" in attempt))
                or (name in ("rejected", "closed") and ("rejected" in attempt or "closed" in attempt))):
            raise ValueError("inconsistent transport events")
        if name == "ready" and any(k in attempt for k in ("closed", "rejected", "client-close")):
            raise ValueError("transport became ready after closing")
        attempt[name] = at

    grants = cut["grant_offsets_ms"]
    def match(grant, gateway):
        live = [n for n, events in attempts.items() if events.get("ready", math.inf) <= grant + 5
                and all(events.get(k, math.inf) >= grant for k in ("client-close", "closed", "rejected"))]
        if len(live) != 1:
            raise ValueError("ambiguous or missing ready transport at grant")
        number, = live
        events = attempts[number]
        if not events["created"] - 5 <= gateway["joined"] <= grant + 5:
            raise ValueError("gateway join outside connection attempt")
        return number

    old = cut["gateway_offsets_ms"]
    if not grants or not all(map(math.isfinite, grants)) or match(grants[0], old) != 1:
        raise ValueError("initial grant did not use first connection")
    last = attempts[len(attempts)]
    if any(k in last for k in ("closed", "rejected", "client-close", "failed")):
        raise ValueError("final transport already ended")
    if row["outcome"] == "retained":
        if len(grants) != 1 or len(attempts) != 1 or "left" in old or old.get("input", -1) < 0:
            raise ValueError("retained session interrupted")
    else:
        if row["outcome"] != "replaced" or len(grants) != 3 or len(attempts) < 2:
            raise ValueError("incomplete replacement lifecycle")
        _, lost, granted = grants
        fresh = cut["fresh_gateway_offsets_ms"]
        if (not grants[0] < lost < granted or match(granted, fresh) != len(attempts)
                or any(a["created"] < lost - 5 for n, a in attempts.items() if n > 1)
                or "left" in fresh or fresh.get("input", -1) < max(0, granted-5, fresh["joined"])
                or "input" in old or not grants[0] <= old.get("left", math.inf) <= granted + 5):
            raise ValueError("gateway lifecycle disagrees with replacement")
        for number, attempt in attempts.items():
            if number == len(attempts):
                continue
            ended = min(attempt.get(k, math.inf) for k in ("failed", "closed", "rejected", "client-close"))
            if ended > granted or (number == 1 and ended > lost + 5):
                raise ValueError("unfinished previous connection")
    return dict(granted_attempt=len(attempts), offsets_ms=attempts)


def follow_outcome(row, cut):
    """Distinguish a spontaneous transport loss from a test or client shutdown."""
    gateway = cut["gateway_offsets_ms"]
    offsets = cut["grant_offsets_ms"]
    events = [e for e in row["transportEvents"] if e["event"] not in ("ready", "failed")]
    if not events or events[0]["event"] != "created" or gateway["joined"] >= offsets[0]:
        raise ValueError("missing original walker connection")
    if row["outcome"] == "retained":
        if len(offsets) != 1 or len(events) != 1 or gateway.get("input", -1) < 0:
            raise ValueError(f"no uninterrupted session receiving input: {gateway}, {offsets}, {events}")
        return
    if row["outcome"] != "replaced" or len(offsets) != 3:
        raise ValueError("incomplete replacement")
    _, lost, granted = offsets
    if len(events) > 1 and events[1]["event"] in ("closed", "rejected"):
        ended = events[1]["unixMs"] - cut["restored_ms"]
    else:
        raise ValueError("missing spontaneous transport loss")
    if not 0 <= ended <= lost + 5 or not lost < granted or "input" in gateway:
        raise ValueError(f"grant loss outside the post-restoration interval: {gateway}, {offsets}, ended={ended}")
    if "left" not in gateway or gateway["left"] > granted + 5:
        raise ValueError("old gateway session still present at new grant")
    if not any(event["event"] == "created" and lost <= event["unixMs"] - cut["restored_ms"] <= granted
               for event in events[2:]):
        raise ValueError("no reconnect between grants")
    first = next(frame for frame in row["draws"] if frame["actor"] == row["fresh"]["actor"])
    cut["first_replacement_draw_ms"] = granted + first["at"] - row["grants"][2]["at"]


def finish_runner(process):
    """Let Node close Chromium and Paris even when an outage fails validation."""
    if process.poll() is not None:
        return
    # A rejected control reply runs trial's finally block before Node exits.
    with suppress(BrokenPipeError):
        print("abort", file=process.stdin, flush=True)
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        with suppress(ProcessLookupError):
            os.killpg(process.pid, signal.SIGTERM)
        process.wait(timeout=5)


def run(args):
    S5["isolate_network"]()
    S5["netem"]()
    cmd = ["node", ROUTE / "check-threshold.mjs", args.manifest, args.wasm, args.bin, "--render", "--s5"]
    if args.transport == "webtransport":
        cmd.append("--webtransport")
    if args.predictor:
        cmd.append(f"--{args.predictor}-only")
    if args.reclose:
        cmd.append("--reclose")
    if args.replace:
        cmd.append("--replace")
    if args.pause_source:
        cmd.append("--pause-source")
    if args.distinct_headings:
        cmd.append("--distinct-headings")
    if args.reopen_pending:
        cmd.append("--reopen-pending")
    if args.close_pending:
        cmd.append("--close-pending")
    if args.queued_walker:
        cmd.append("--queued-walker")
    if args.transfer_walker:
        cmd.append("--transfer-walker")
    if args.transfer_door:
        cmd.append("--transfer-door")
    if args.follow:
        cmd.append("--follow")
    if args.reopen:
        cmd.append("--reopen")
    with ExitStack() as stack:
        tmp = stack.enter_context(TemporaryDirectory(prefix="threshold-s5-"))
        process = stack.enter_context(subprocess.Popen(cmd, text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                                       env=dict(os.environ, TMPDIR=tmp), start_new_session=True))
        stack.callback(finish_runner, process)
        results = []
        network = None
        for line in process.stdout:
            request = json.loads(line)
            if "command" not in request:
                if network is None or "steps" not in cut:
                    raise ValueError("missing network measurements")
                if args.predictor and request["worker"] != (args.predictor == "worker"):
                    raise ValueError("wrong predictor")
                cut["grant_offsets_ms"] = grant_offsets(request["grants"], cut)
                cut["gateway_offsets_ms"] = gateway_events(folder / "region.log", cut["restored_ms"],
                                                           before=cut["start_ms"] if args.queued_walker else None)
                if request["outcome"] == "replaced":
                    cut["fresh_gateway_offsets_ms"] = gateway_events(
                        folder / "region.log", cut["restored_ms"], request["fresh"]["session"])
                if args.follow:
                    follow_outcome(request, cut)
                if args.follow or args.replace:
                    cut["connections"] = connection_attempts(request, cut)
                if args.transfer_walker:
                    clock.close()
                request["network"] = cut
                results.append(request)
                print(json.dumps(request), flush=True)
                trial.close()
                network = None
                continue
            command = request["command"]
            if command == "clock" and args.transfer_walker:
                clock = WalkerClock(Path(request["dir"]), args.bin / "paris-server", args.distinct_headings)
                stack.callback(clock.close)
                print("ok", file=process.stdin, flush=True)
                continue
            if command == "hold" and args.queued_walker:
                clock.hold()
                print("ok", file=process.stdin, flush=True)
                continue
            if command == "cut":
                if network is not None:
                    raise ValueError("overlapping network trials")
                trial = stack.enter_context(ExitStack())
                folder = Path(request["dir"])
                network = DoorNetwork(S5, folder, args.transport, args.bin / "paris-server", Path(request["manifest"]))
                network.install(trial, network.track, HOST, False)
                if args.queued_walker:
                    actor = request["actor"]
                    def received():
                        return {24, 48} <= {int(row["last"]) for _, row in ingress_events(folder / "region.log", actor)
                                            if row["stage"] == '"gateway"'}
                    clock.helpers["wait"](received, "both full packets before loss")
                if args.pause_source:
                    print("pause-source", file=process.stdin, flush=True)
                    paused = json.loads(process.stdout.readline())
                    if paused["command"] != "paused":
                        raise ValueError("missing source suspension")
                    time.sleep(.12)
                outage = trial.enter_context(ExitStack())
                install_ms = time.time_ns()/1e6
                network.install(outage, network.cut, ["walker"], True)
                start = time.monotonic()
                cut = dict(start_ms=time.time_ns()/1e6, install_ms=install_ms, transport=args.transport, queue_before=queue(args.transport),
                           namespace=network.report["namespace"], server_sha256=network.report["server_sha256"])
                if args.pause_source:
                    print("ok", file=process.stdin, flush=True)
                    resumed = json.loads(process.stdout.readline())
                    if resumed["command"] != "resumed" or not paused["at"] < install_ms < cut["start_ms"] <= resumed["at"]:
                        raise ValueError("source suspension did not bracket rule installation")
                    cut["pause_ms"] = [paused["at"]-cut["start_ms"], resumed["at"]-cut["start_ms"]]
                state(folder, 1)
                if args.transfer_walker:
                    cut["walker"] = clock.transfer(request["actor"], args.close_pending)
                # Start the approach, then restore from the durable decision.
                # A stalled rendering loop can take seconds to read the receipt.
                print("ok", file=process.stdin, flush=True)
                if args.close_pending:
                    clock.panel_pending(folder, cut["walker"], 2, args.reopen_pending)
                cut["target_ms"] = args.cut_ms or (13000 if args.replace else CUT_SECONDS * 1000)
                if args.transfer_door:
                    cut["transfer"] = transfer_closed_door(folder, args.bin / "paris-server", process, start)
                if args.reopen_pending:
                    # The operator waits for epoch 2, then requests permission to reopen.
                    clock.publish_transfer(cut["walker"])
                    continue
            elif command == "resume" and args.reopen_pending:
                if not clock.held or "before_reopen" not in cut["walker"]:
                    raise ValueError("unexpected reopen request")
                print("ok", file=process.stdin, flush=True)
                clock.panel_pending(folder, cut["walker"], 3)
            if command == "cut" or (command == "resume" and args.reopen_pending):
                time.sleep(max(0, cut["target_ms"]/1000 - (time.monotonic() - start)))
                revision = 3 if args.reopen else 2
                while json.loads((folder / "door.json").read_bytes())["door"]["revision"] < revision:
                    if process.poll() is not None or time.monotonic() - start > 20:
                        raise ValueError("operator did not finish during the cut")
                    time.sleep(.01)
                state(folder, revision)
                cut.update(dropped=count(network.cut), traffic=count(network.track))
                cut["end_ms"] = time.time_ns()/1e6
                outage.close()
                cut["restored_ms"] = time.time_ns()/1e6
                cut["duration_ms"] = (time.monotonic() - start)*1000
                if args.cut_ms and abs(cut["duration_ms"] - args.cut_ms) > 100:
                    raise ValueError(f"unmatched outage {cut['duration_ms']:.1f} ms for {args.cut_ms} ms target")
                for direction in ("to", "from"):
                    if not cut["dropped"]["walker_"+direction]["packets"] or not cut["traffic"]["operator_"+direction]["packets"]:
                        raise ValueError("missing walker loss or operator progress")
                continue
            elif command == "restore":
                if "restored_ms" not in cut:
                    raise ValueError("missing restoration")
            elif command == "revoked":
                if args.replace or network is None:
                    raise ValueError("unexpected grant loss report")
                cut["revoked"] = dict(worker=request["worker"], phase=request["name"], grants=request["grants"],
                                      transport_events=request["transportEvents"])
                cut["gateway_offsets_ms"] = gateway_events(folder / "region.log", cut["restored_ms"],
                                                           before=cut["start_ms"] if args.queued_walker else None)
                cut["grant_offsets_ms"] = grant_offsets(request["grants"], cut)
                _, decisions = regional(folder / "region.log")
                if 2 in decisions:
                    cut["close_ms"] = decisions[2][0]
            elif command == "audit":
                if args.transfer_walker:
                    cut["walker"]["final"] = clock.status()
                    origin = cut["walker"]["committed"]["image"]["pose"]
                    if args.queued_walker:
                        arrivals = [(stamp, int(event["last"])) for stamp, event in ingress_events(folder / "region.log", actor)
                                    if event["stage"] == '"gateway"' and stamp < cut["start_ms"]]
                        if actor != request["offers"]["actor"] or not {24, 48} <= {last for _, last in arrivals}:
                            raise ValueError("missing pre-cut gateway inputs")
                        cut["walker"].update(distinct=args.distinct_headings, arrivals=arrivals, origin=request["grants"][0]["feet"],
                                             headings=[s["heading"] for s in request["offers"]["steps"]])
                    elif math.dist([origin[k] for k in "xyz"], request["grants"][0]["feet"]) > .001:
                        raise ValueError("walker handoff changed the original granted position")
                replaced = args.replace or (args.follow and len(request["grants"]) > 1)
                steps = replacement(folder, request, cut, args.reopen) if replaced else audit(folder, request, cut)
                cut.update(steps=steps, queue_after=queue(args.transport))
                if cut["queue_after"]["packets"] <= cut["queue_before"]["packets"]:
                    raise ValueError("no game traffic through netem")
            else:
                raise ValueError(command)
            print("ok", file=process.stdin, flush=True)
        expected = (2 if args.reclose else 1) * (1 if args.predictor else 2)
        if process.wait() or len(results) != expected:
            if network is not None:
                print(json.dumps({"unfinished_cut": cut}), file=sys.stderr)
            raise RuntimeError("incomplete S5 threshold trials")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("manifest", "wasm", "bin"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--transport", choices=("websocket", "webtransport"), default="websocket")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--reclose", action="store_true")
    mode.add_argument("--replace", action="store_true")
    mode.add_argument("--follow", action="store_true", help="audit the observed grant outcome after a short cut")
    parser.add_argument("--pause-source", action="store_true", help="negative control: suspend courtyard across loss installation")
    parser.add_argument("--distinct-headings", action="store_true", help="alternate 48 unique headings and audit every tick")
    parser.add_argument("--reopen-pending", action="store_true", help="reopen on the bank with 30 queued strides left")
    parser.add_argument("--close-pending", action="store_true", help="close after the first bank tick with 42 strides pending")
    parser.add_argument("--queued-walker", action="store_true", help="queue 48 steps before the outage")
    parser.add_argument("--transfer-walker", action="store_true", help="move walker authority before the door")
    parser.add_argument("--transfer-door", action="store_true", help="move the closed door to a second region during loss")
    parser.add_argument("--reopen", action="store_true", help="reopen during the replacement outage")
    parser.add_argument("--predictor", choices=("worker", "page"), help="run one predictor independently")
    parser.add_argument("--cut-ms", type=int, help="require the requested outage within 100 ms")
    parser.add_argument("--inside", action="store_true", help=argparse.SUPPRESS)
    options = parser.parse_args()
    if options.cut_ms is not None and not (CUT_SECONDS * 1000 <= options.cut_ms <= 20000):
        parser.error("--cut-ms must be between the S5 minimum and 20000")
    if options.replace and options.cut_ms is not None and options.cut_ms < 13000:
        parser.error("replacement requires at least 13000 ms")
    if options.follow and (options.transport != "webtransport" or not options.cut_ms or options.cut_ms >= 10000):
        parser.error("--follow requires --transport webtransport and --cut-ms below 10000")
    if options.pause_source and not (options.queued_walker and options.replace):
        parser.error("--pause-source requires --queued-walker and --replace")
    if options.distinct_headings and not options.queued_walker:
        parser.error("--distinct-headings requires --queued-walker")
    if options.reopen_pending:
        if not options.close_pending:
            parser.error("--reopen-pending requires --close-pending")
        options.reopen = True
    if options.close_pending and not options.queued_walker:
        parser.error("--close-pending requires --queued-walker")
    if options.queued_walker and not options.transfer_walker:
        parser.error("--queued-walker requires --transfer-walker")
    if options.transfer_walker and not options.transfer_door:
        parser.error("--transfer-walker requires --transfer-door")
    if options.transfer_door and not (options.replace or options.follow):
        parser.error("--transfer-door requires --follow or --replace")
    if options.reopen and not (options.replace or options.reopen_pending):
        parser.error("--reopen requires --replace or --reopen-pending")
    if options.replace and options.transport != "webtransport":
        parser.error("--replace requires --transport webtransport")
    if options.inside:
        run(options)
    else:
        sys.exit(subprocess.call(["unshare", "-Ur", sys.executable, __file__, *sys.argv[1:], "--inside"]))
