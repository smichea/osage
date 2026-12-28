---
type: Algorithm
title: Looking for an answer
description: Spend one attention slot on an unresolved private question and keep failed views out of belief.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/search.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [perception, agency, simulation]
sources:
  - id: mos
    title: pomdp_py multi-object search
    resource: https://h2r.github.io/pomdp-py/html/examples.mos.html
  - id: study
    title: Human decisions under incomplete information
    resource: https://github.com/smichea/osage/blob/main/research/17-human-decisions.md
  - id: thor
    title: AI2-THOR concepts
    resource: https://ai2thor.allenai.org/ithor/documentation/concepts/
  - id: queue
    title: Rust VecDeque
    resource: https://doc.rust-lang.org/std/collections/struct.VecDeque.html
generated: { by: "OpenAI/Codex", at: "2026-12-21T05:27:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A lookout may see land during only part of a crossing. Specifying
one successful instant in advance fails under changes of course.
Checking every point at once gives a person unlimited attention.

# Idea

Like the sensing action in multi-object search[^mos], the attempt
precedes the result. A person's beliefs and unfinished goals[^study]
decide which questions are open. Only after selecting a view can
the world test presence, range and obstructions[^thor].

# Method

After the tick's messages and fixed sights, consider one view for each
[stationary](named-sight.md) autonomous actor. Without a goal, seek
an unknown or disputed value on the specified topic. With a goal,
evaluate this person's [agenda](private-agenda.md) on the same topic.
An inactive [conditional goal](personal-contingencies.md) cannot
start a search. After activation its first opportunity is the next
decision phase, within the original search window.
An unresolved conflict, ignorance or insufficient
[corroboration](stated-origins.md) can justify an attempt. A usable
answer, missing response rule, completed goal or infeasible estimate
cannot. A known answer can expire while the window remains open.

The least recently tried eligible view wins. Untried views come
first. Break ties by earliest exclusive end and then smallest ID.
A fixed sight need not spend this budget. Select all attempts before
testing any. A failed view consumes the slot. A clear view ends this
opportunity and supplies a dated report under the usual revision
rules. A report that leaves the person in doubt need not resolve other
questions.

A reading can further restrict a window to an evidenced
[watch](relative-events.md). Keep the intersection and its evidence
on the compiled opportunity. Reject an empty intersection.

Index windows by opening tick. Combine views only when observer,
topic, optional goal and both endpoints match. Within each window
retain the sorted untried IDs and a queue of failures[^queue].
All untried members precede all retries. Attempts for this person
are strictly ordered in time, so the oldest failure is always first
in the queue. Comparing just these group winners gives the minimum
of the full set. Dropping an expired window cannot change the
order within any remaining one.

# Invariants

* Hidden visibility and a subject's location never rank alternatives.
* Player control suspends autonomous searches. A return to autonomous
  control preserves the attempt order if the window is still open.
* An unsuccessful look supplies no positive or negative claim.
* Only the author sees the reason, the attempted view and failures.
  The observer can receive admitted sightings. A listener still needs
  an actual [transmission](relay-window.md).
* Checking a prediction requires an observation at an agreed time.
  The author cannot silently replace it with a variable-time search.

# Cost

For V authored views, compiling groups in ordered maps costs
O(V log(V + 1)) time and O(V) space. A tick visits the new openings
and the W active windows. It checks one personal question per window
and ranks candidates in O(W log(A + 1)) time for A searching actors,
in addition to evaluating the questions. At most A spatial queries
follow. Opening IDs are shared. A checkpoint keeps the cursors and
queues, with O(W + F) copying on the first write for F outstanding
failed attempts. There is no scan of inactive people.

# Failure modes

A finite attention budget can miss a short encounter. A sight can
be true at sampling time and stale by the time the listener learns
of it. An authored list of candidate views can omit the right point.
The model has no visual recognition, field of view, learned prior or
ability to walk to a better vantage point.

# Alternatives

A planner with calibrated beliefs can search likely locations first.
For a stationary person at one of two gates with equal prior weight,
exhaustive planning and the rotation both average 1.5 attempts.
Giving the second gate three times the weight lowers the informed
planner's mean to 1.25. The fixed order costs 1.75. These invented
weights are used only for the comparison.

# Oracle

Run `cargo test -p osage-scenario --test search`. For one lookout,
100 combinations of speed, range and end time matched an exhaustive
distance scan. The same results survived all 1,000 checkpoint cuts.
Two views locating a mobile traveller at gates 2 and 3 first see the
traveller at ticks 8 and 13 respectively, with a one-tick wait after
arrival in the second case. The tests also compare 81 pairs of
integer prior weights to an exact two-step decision tree.

A literal per-view scan also agrees on IDs and successes across
96 schedules of 60 views over 16 ticks, with three people, crossing
windows, memory expiry and a pause under manual control.

Run `cargo run --release -p osage-scenario --example population -- --attention`
for an unresolved question on 512 people over 32 ticks. The scripted
case fixes all 16,384 attempts in advance. The conditional case needs
512 rows per candidate location. All versions verify the same per-role
sequence. On 2026-12-20, interleaving four nine-sample runs per build
on logical CPU 3 gave the following medians in milliseconds per
simulation. Package compilation, cloning the initial model and
rendering are outside the timer.

| Views per person | Scripted (D-946) | Individual scan (D-945) | Shared windows (D-946) |
| ---: | ---: | ---: | ---: |
| 1 | 2.407 | 7.304 | 7.109 |
| 2 | 2.298 | 11.642 | 7.373 |
| 8 | 2.502 | 33.507 | 8.502 |
| 32 | 2.584 | 153.073 | 12.316 |

The largest case reduced evaluations from 524,288 to 16,384.
The measured range was 145.181–202.017 ms for the full scan and
11.303–14.654 ms for grouped windows. A single view offers little
opportunity to share work. Distinct questions still need independent
evaluations. A scripted schedule is cheaper if it already has the
correct answers for every variation.

# Reuse

Set `Look.search` to `Some(Search { before, goal })` for the
half-open window beginning at `Look.tick`. Omit the goal for an
independent watch. Use a separate observation ID per candidate.
See the [shipboard variation](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#when-the-lookout-chooses-to-look)
for an example that can relay news after a direct sighting.

[^mos]: The open multi-object search problem treats looking as an action.
[^study]: The design study compares agenda and belief models.
[^thor]: AI2-THOR checks range and occlusion for individual objects.
[^queue]: A deque supports removing the oldest item and appending a new one.
