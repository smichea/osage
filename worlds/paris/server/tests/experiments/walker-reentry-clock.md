<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Measuring SIGCONT to a visible SDK walker

The [stopped-owner visit](browser-unrelated-progress.md) has a traveller, a B resident, an observer and a B visitor who joins under the lock. In this variant a dedicated Unix socketpair connects the Python controller to the Chromium observer's DevTools reader. It measures the interval between resuming A and applying the returning walker's EntityEnter in B's public SDK. The cutoff is delivery to the SDK membership tracker. Composed frames have a separate presentation clock.

All timings use Python's monotonic kernel clock. The controller brackets the actual pidfd SIGCONT syscall with two reads. For each sampling request it records the time before writing and the time after receiving a reply. Between those operations Node performs one CDP evaluation in the observer's document. The document keeps a single append-only sequence of membership events, even as the before/after windows open and close. Each event records the stable actor's last received state-datagram tick and the optional snapshot tick on the actual EntityEnter. A delayed or empty sample cannot erase an intervening departure or entry.

For a membership event, the lower bound uses the send time of the last sample that did not yet contain the event. The upper bound uses the return time of the first sample that contained it. Subtracting the later and earlier SIGCONT bounds respectively gives the elapsed interval. The reduction checks the event ordinals, actor, observer session and membership observed between consecutive samples. It fails on a missing event or an ambiguous event spanning the signal. No conversion between browser and host clocks or assumption of symmetric network or scheduling delay enters this calculation.

Use the same local binary, manifest, built SDK and issuer arguments as in the stopped-owner procedure. Add `--unrelated-progress candidate --reentry-clock paced` and export `RUST_LOG=info,osage_walker_peer=debug,osage_server::shared_tick=debug`. An optional `--held-ticks N` fixes the number of additional clock tickets released while the holder is stopped. The controller keeps issuing approximately 30 tickets per second during the single-region input replay and the peer's recovery. If the actor is still absent eight seconds after the observer arms its after window, the controller records a deliberate pause, lets outstanding region ticks finish, then resumes tickets. The healthy after window measures 60 tickets once the returning entity is present. `--reentry-clock settle` keeps the older pacing barriers for separate diagnostics.

The receipt directory includes the monotonic bounds of every tick release in `released-ticks.json`, the original signal in `resumed`, ordered CDP samples in `observer-samples.jsonl`, peer projections in `region-B.log` and public inputs/poses in `page-after.json`. Recompute the result, including the first recovered snapshot's exact server tick and all 120 healthy tick decisions from that run:

```sh
python3 worlds/paris/server/tests/experiments/check-walker-reentry.py "$receipt_directory"
```

## Grenelle paired trials

Artifacts are relative to `bench/out/agent-roadmap/regional-walker-reentry/`. The baseline server was rebuilt from commit `74c0a7c` (SHA-256 `de4ef0894cb140dce434fc0af35d9fb9a4567da45267c255df84ea1b59879a20`). The candidate was `423fbd8b42d4db97a04e18fc33850268d09330eadf47cbf5a29cff84270602a3`. They used the same pinned browser SDK, Grenelle manifest and trace filters. Each matched WebSocket run released 77 additional tickets while A held the transaction. The corresponding WebTransport depth was 120. The worker had already missed the first stopped tick, so the checkpoint lag at the signal ceiling was 78 and 121 ticks respectively.

| Cell | Ceiling at SIGCONT → EntityEnter snapshot tick | Release → first SDK entry (ms) | Missing projections after signal ceiling | Effective ticks/s to observer |
| --- | --- | ---: | ---: | --- |
| `baseline-websocket-1` | 438 → 652 | 7,579.6–7,600.1 | 213 | 38.42–38.52 |
| `candidate-websocket-1` | 489 → 586 | 3,443.0–3,464.6 | 96 | 50.51–50.83 |
| `candidate-webtransport-120` | 480 → 723 | 8,574.4–8,603.3 | 242 | 42.31–42.45 |
| `baseline-webtransport-120` | 467 → 750 | 9,960.1–9,979.0 | 282 | 40.49–40.56 |

The effective rate divides the number of checkpoint ticks from the last frozen observation to the returned snapshot by the bounded end-to-end duration. It includes the continuing clock, region work, transport and observation. All four rows observed one departure and one return, with no diagnostic clock pause. Each server provided an exact checkpoint for all 240 healthy ticks across its two transports. The observer recovered the original traveller after A resumed and its final pose agreed with the independent single-region replay and the durable checkpoint. Both locally controlled B walkers also received numbered movement while A was suspended.

A preliminary, unmatched WebTransport baseline (`baseline-webtransport-1`) accumulated 68 additional tickets. It returned in 10,867.8–10,923.3 ms, at snapshot 733 after a deliberate 290.1 ms pause at ceiling 732. The depth-matched candidate at 68 tickets (`candidate-webtransport-1`) exhausted that ceiling before the page reached its held-phase barrier and was left incomplete. Its return latency could not be measured. The paired WebTransport trials use 120 tickets to exercise a working voluntary input from the new visitor under the lock.

## Crossed repetitions

The second WebTransport pair ran baseline then candidate at 120 held tickets, reversing the initial order. At 77 tickets an unprepared WebSocket candidate exhausted the ceiling before the held browser barrier (`candidate-websocket-repeat`); its unprepared baseline counterpart completed at 7,555.1–7,575.4 ms (`baseline-websocket-repeat`). To complete the reversed WebSocket pair at exactly 77 tickets, `--prepare-arrival` loaded the blank fourth visit form on both editions before SIGSTOP. The fixture verifies zero SDK sessions in that form, then submits the credential and sends the numbered walk only after confirming the held lock. The table compares editions within each pair.

| Reversed cell | Ceiling at SIGCONT → returned snapshot | Release → first SDK entry (ms) | Missing projections after signal ceiling | Effective ticks/s to observer | Explicit pause (ms) |
| --- | --- | ---: | ---: | --- | ---: |
| `candidate-websocket-prepared` | 432 → 562 | 4,574.8–4,597.6 | 129 | 45.24–45.47 | 0 |
| `baseline-websocket-prepared` | 421 → 707 | 10,978.1–11,006.0 | 285 | 33.07–33.16 | 672.5 |
| `baseline-webtransport-repeat` | 473 → 768 | 10,677.2–10,707.5 | 294 | 38.85–38.96 | 347.0 |
| `candidate-webtransport-repeat` | 481 → 785 | 10,890.9–10,920.0 | 303 | 38.92–39.02 | 130.7 |

The candidate returned earlier in both WebSocket pairs. In WebTransport it returned earlier in the first pair and later in the repetition. Both repeated WebTransport runs returned at the first snapshot after an explicit clock pause. The four candidates and four paired baselines passed all 960 healthy checkpoint comparisons. Each recorded exactly one departure and one entry for actor 1258 in the uninterrupted stream on observer session 2, with the same traveller identity, ownership epoch 3 and final pose. These are two independent paired observations per transport. They cannot establish a percentile or a portable WebTransport latency improvement.

The auxiliary shell wrapper for `candidate-webtransport-repeat` reported a separate command error after the Python trial had written its complete receipt. The browser and trial completed successfully. Independent reprocessing verified the raw signal record, continuous SDK sequence, tick trace, public and durable states, and the reported bounds for that directory.

## How late was the worker at a missed projection?

Region B logs two events in the same process. The main world records when it decides whether the image for tick *t* is present. The peer worker observes *t* after finishing its previous tick and before logging the completion of *t*. The two completion timestamps therefore bound the availability of the exact image without substituting the later journal confirmation for the observation itself. The analysis checks the actor, contiguous worker and world ticks, presence at worker completion, and a missing image at the corresponding world decision. It uses the process log's UTC timestamps for differences within B. The SDK entry remains tied to its own monotonic clock and snapshot tick.

Across the eight paired visits above, there were 1,844 missing world projections strictly between SIGCONT's released ceiling and the first SDK return. On every one of those decisions the worker was still finishing an earlier tick at least 51.892 ms later. The median lower bound was 1.153 s. These measurements explain why increasing the wait by one 30 Hz frame is a poor first change to the live schedule.

| Extra wait from B's original decision | Worker definitely finished the target in time | Availability falls across the cutoff | Previous tick still unfinished at cutoff |
|---|---:|---:|---:|
| One 30 Hz interval | 0 | 0 | 1,844 |
| Two intervals | 0 | 6 | 1,838 |
| Three intervals | 9 | 12 | 1,823 |

The classifications use the recorded schedule. Changing the waiting policy would also change when the main world releases future tickets and serves its other players. The next controllable experiment is the peer's work per replayed tick under backlog, with the same exact checkpoints, moving SDK observer and clock-pause records. Add `--worker-bounds` to the existing command to reproduce the per-tick bounds. The eight local reports are under `bench/out/agent-roadmap/regional-walker-reentry/worker-bounds/`.
