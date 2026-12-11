#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Replay fixed Paris admissions and elapsed empty slots on the captured regional timeline."""
import argparse
import json
import runpy
from collections import Counter, deque
from pathlib import Path

HERE = Path(__file__).parent
REGION = runpy.run_path(str(HERE / "check-region-clock.py"))
QUEUE = REGION["QUEUE"]


def timeline(events, origin):
    """The original slots, and the admitted prefix available at each step."""
    tail = 0
    slots = []
    for e in events:
        if e["stage"] == "queued":
            tail = e["applied"] + e["pending"]
        elif e["stage"] == "applied":
            slots.append(dict(at=e["time"] - origin, tick=e["tick"], tail=tail, actual=e["last"]))
    for first, second in zip(slots[::2], slots[1::2], strict=True):
        assert first["tick"] == second["tick"]
    return slots


def phase_at(t, trace):
    start, = trace["starts"]
    for key, end in (("initial_rest", start["started"]), ("first_walk", start["stopped"]),
                     ("rest_turn", start["restarted"]), ("second_walk", trace["beforeCut"]),
                     ("cut", trace["restored"]), ("recovery", trace["released"])):
        if t < end:
            return key
    return "final_rest"


def replay(slots, inputs, headings, trace, allow_neutral):
    applied = 0
    last_empty = None
    last_nonempty = None
    timings = {}
    opportunities = []
    for i, slot in enumerate(slots):
        credited = None
        previous = slots[last_empty] if last_empty is not None else None
        if slot["tail"] > applied and previous and previous["tick"] + 1 == slot["tick"]:
            # Every step after the donor must also have been empty. Any consumed
            # input invalidates the donor, including a regular neutral command.
            assert last_nonempty is None or last_empty > last_nonempty
            n = applied + 1
            kind = ("move" if inputs[n]["moving"] else
                    "neutral" if n > 1 and headings[n] == headings[n-1] else "turn_or_initial")
            opportunities.append(dict(sequence=n, kind=kind, donor=phase_at(previous["at"], trace),
                                      application=phase_at(slot["at"], trace),
                                      age_ms=slot["at"] - previous["at"],
                                      issued_before_donor_ms=previous["at"] - inputs[n]["local"],
                                      gateway_before_donor_ms=previous["at"] - inputs[n]["gateway"]))
            if allow_neutral and kind == "neutral":
                credited = n
                applied = n
                timings[n] = slot["at"]
        if slot["tail"] > applied:
            applied += 1
            timings[applied] = slot["at"]
            last_nonempty = i
            last_empty = None
        elif credited is not None:
            # Assign the neutral to the old empty slot, then hold the current step.
            # Once an input is consumed it invalidates all previous donor slots.
            last_nonempty = i - 1
            last_empty = i
        else:
            last_empty = i
        if not allow_neutral:
            assert applied == slot["actual"], (i, applied, slot)
    assert applied == max(inputs) and len(timings) == applied
    return timings, opportunities


def analyse(root, run, events):
    oracle = run["oracle"]
    path = root / (oracle["transport"] + "-poses.json")
    assert QUEUE["digest"](path) == run["samples_sha256"]
    trace = json.loads(path.read_text())
    samples = trace["samples"]
    src = events[int(oracle["actor"])]
    inputs, _ = REGION["stages"](samples, src, trace["timeOrigin"])
    slots = timeline(src, trace["timeOrigin"])
    headings = {s["n"]: s["heading"] for s in samples if s["kind"] == "physical" and s["numbered"]}
    base, _ = replay(slots, inputs, headings, trace, False)
    candidate, opportunities = replay(slots, inputs, headings, trace, True)
    assert max(inputs) == oracle["final_ack"]
    assert all(inputs[n]["queued"] <= candidate[n] <= base[n] for n in inputs)
    held = [s for s in samples if s["kind"] == "physical" and s["forward"]]
    cut, restored, release = (trace[k] for k in ("beforeCut", "restored", "released"))
    cap = next(s for s in held if cut <= s["t"] < restored and s["n"] - s["ack"] == 48)
    restart = next(s for s in held if s["t"] >= restored and s["n"] > cap["n"])
    def summarize(numbers):
        return dict(count=len(numbers), accelerated=sum(candidate[n] < base[n] for n in numbers),
                    saved_ms=QUEUE["stats"]([base[n] - candidate[n] for n in numbers]),
                    base_queue_ms=QUEUE["stats"]([base[n] - inputs[n]["queued"] for n in numbers]),
                    candidate_queue_ms=QUEUE["stats"]([candidate[n] - inputs[n]["queued"] for n in numbers]),
                    send_to_admission_ms=QUEUE["stats"]([inputs[n]["queued"] - inputs[n]["send"] for n in numbers]))
    first, = trace["starts"]
    windows = {"first_walk":(first["started"]+500,first["stopped"]-300),
               "second_walk":(first["restarted"]+500,cut-300),
               "new_movement_after_drain":(restart["t"], release)}
    phases = {key:summarize([n for n,s in inputs.items() if s["moving"] and lo <= s["local"] < hi])
              for key,(lo,hi) in windows.items()}
    empty = Counter()
    for slot, previous in zip(slots, [0] + [s["actual"] for s in slots[:-1]]):
        if slot["actual"] == previous:
            empty[phase_at(slot["at"],trace)] += 1
    final = oracle["final_ack"]
    final_ack = next(s for s in samples if s["kind"] == "server" and s["n"] == final)
    return dict(transport=oracle["transport"], final=final,
                final_application_gain_ms=round(base[final] - candidate[final], 3),
                observed_release_to_final_ack_ms=round(final_ack["t"] - release, 2),
                phases=phases, all_inputs=summarize(list(inputs)),
                unused_ordinary_slots=empty, donation_opportunities=opportunities,
                cap_tail=cap["n"], cap_application_gain_ms=round(base[cap["n"]] - candidate[cap["n"]],3),
                observed_restore_to_new_ms=round(restart["t"]-restored,2),
                observed_final_error_m=oracle["final_capsule_error_m"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    root = parser.parse_args().directory
    receipt = json.loads((root / "receipt.json").read_text())
    assert receipt["complete"] and receipt["scope"]["fixed_walk_substeps"] == 2
    log = root / "gateway.log"
    events = QUEUE["server_trace"](log)
    print(json.dumps(dict(receipt_sha256=QUEUE["digest"](root / "receipt.json"),
                          log_sha256=QUEUE["digest"](log),
                          runs=[analyse(root,run,events) for run in receipt["runs"]]),indent=2))


if __name__ == "__main__":
    main()
