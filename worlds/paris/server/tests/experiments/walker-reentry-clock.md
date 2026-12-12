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

## Sharing a durable confirmation under backlog

The archived 60-tick steady trace (`regional-walker-reentry/sdk-cost/summary.json`) shows why the journal is worth measuring separately. After a return to A, A saved 120 full records (729 ms in save) and B saved 60 (408 ms in save and another 68 ms acquiring its locks). A seals the numbered input lot and then commits the simulated image. B installs that exact image, offers it to the world and records that it finished the tick. Each full save serializes the record, syncs the staged file, renames it and syncs its parent directory.

For an experiment, pass `--visit-walker-fold-confirmations` on both regional processes and `--visit-walker-independent-peer` on B. Both flags require the walker store. The ordinary acknowledgement remains the default. Only a settled mirror with a strictly later local tick already released can offer a receipt. The existing member lease carries the actor, ownership epoch, home and mirror generations, tick and exact checkpoint bytes. A validates these again under the journal writer lock, including the member's live kernel lock, before replacing the previous image. A saves B's previous acknowledgement and A's successor in its existing transaction. B waits up to 33 ms for that opportunity, then persists the ordinary mark itself. Even after seeing A's mark, B synchronizes the journal directory under a read lock to cover a writer lost between rename and directory sync. Each successful fold eliminates one full journal replacement and **one net sync**. The per-offer lease write is volatile. Recovery uses the existing journal schema and durable marks. A near-live worker continues to save in the ordinary order.

Three actual Grenelle processes ran on two logical CPUs with a 64-tick backlog. The SDK moved A's traveller through A→B→A and held the A process at tick 107. While A was stopped, B applied all 24 numbered resident inputs, moved its resident and removed the missing traveller. After SIGCONT the home stream matched an independent single-region SDK for every tick through 171. The reducer checks two home saves for every tick, the exact set of mirror acknowledgements, 64 consecutive worker completions, and the driver's receipt. At 172 B displayed the same traveller, confirmed pose and input 24. The table uses one server executable, SDK driver, manifest and logging configuration for all four cells.

| Trial order | A full saves | B full saves | Folded ticks | Sum of full-save elapsed time, A / B (ms) | SIGCONT → verified B at 171 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ordinary 1 | 128 | 64 | 0 | 688.3 / 359.8 | 1850.3 |
| Folded 1 | 128 | 1 | 63 | 847.2 / 5.3 | 2011.5 |
| Folded 2 | 128 | 1 | 63 | 755.7 / 6.2 | 1884.2 |
| Ordinary 2 | 128 | 64 | 0 | 675.1 / 368.1 | 1897.3 |

This cut full replacements from 3 to 2.016 per tick. The two trace sums exclude polling, lease writes and B's directory-only syncs. They measure wall time inside each save boundary, not device I/O bytes or CPU. The AB/BA elapsed results cross. Native tests/builds ran concurrently on this machine; the timings establish neither a service-latency improvement nor a new count of missing browser projections.

Two additional fault points hold A alive before its journal write lock. With B released immediately before its ordinary save, it published its durable mark in 17.8 ms. With B released immediately after its offer write, the first durable mark took 46.1 ms (51.6 ms on a separate repetition). These bounds include signal delivery, the save and the SDK test's polling. The intentional 33 ms wait is a real cost when A cannot act. In the other fault injection, SIGKILL removes B after its exact receipt reached the lease file. A seals 109 but preserves confirmed 108 and B's mark at 107 despite the residual bytes. The next B generation rejoins while the clock is held at 171 and drains to the same final pose. Only the original home socket and traveller survive the peer crash. The same test also restarted B with the pre-change executable (`c3f2db7fdce514000d4e133a3783beab176216429cd513435e2cfbc06e2d949c`), omitted its unsupported flag and completed the replay. Set `LEGACY_SERVER` to that separate executable and pass `dead_peers_offered_receipt_cannot_advance_home_until_replacement` to the shell runner to exercise that direction of compatibility.

The mapped manifest is `27dcb01df65a83672865ba3ef61cc3d04d7cef980a24ed232efe6c82453be922`. The measured server is `4040a1084d6bd8a98bd0a5ea1cc5f21df210d9852a06fd0de3af9d1244f9734f`. The local data, comparison JSON, fault logs and raw per-region traces are in `bench/out/agent-roadmap/regional-walker-fold/`.

```sh
# Select the project Btrfs filesystem for TMPDIR and set OSAGE_ID_TEST_MANIFEST
# to the mapped manifest when invoking Cargo directly. Without it the tests use a flat fixture.
cargo test --offline -p osage-paris-server --test visit_region_ids 'walker_handoff::backlog::' -- --test-threads=1 --nocapture

# To compare traces, build the SDK test with --no-run. DRIVER is the resulting
# visit_region_ids-* executable. BAKED is its target/debug/paris-server; PINNED is
# a separate copy/reflink of that server. OUT exists; each cell must be new.
EX=worlds/paris/server/tests/experiments
for cell in ordinary-1 folded-1 folded-2 ordinary-2; do
    mode=independent
    case "$cell" in folded-*) mode=folded ;; esac
    "$EX/run-walker-fold.sh" "$DRIVER" "$BAKED" "$PINNED" "$MANIFEST" "$OUT/$cell" \
        "${mode}_peer_drains_a_stopped_homes_64_ticks_without_retagging_a_pose"
done
python3 "$EX/check-walker-fold.py" "$OUT/ordinary-1" "$OUT/folded-1" "$OUT/folded-2" "$OUT/ordinary-2" --output "$OUT/comparison.json"
```

## Release depth and the mirror's wait

Two campaigns each ran an ordinary, folded, folded, ordinary sequence at four stop/depth combinations. A stopped at 107 with 12 applied inputs or at 111 with 20. The world had moved the traveller A→B→A in both cases. B accumulated 16 or 96 ticks. Every run checked each authoritative home pose against the independent SDK control, completed the same number of consecutive mirror ticks, then displayed the final traveller with input 24. Together the two campaigns verified 1,792 replayed ticks. The second campaign captured the durable home checkpoint before SIGSTOP. Its entire decoded state matched across both modes and depths for each stop after clearing the fresh ledger's 16-byte namespace. The reports retain the original checkpoint bytes and their hashes.

| Stop / depth | Ordinary saves | Folded saves, first / second campaign | Ordinary drain in ms, second campaign | Folded drain in ms, second campaign |
|---|---:|---|---|---|
| 107 / 16 | 48 | 35, 38 / 34, 33 | 759, 777 | 528, 421 |
| 111 / 16 | 48 | 34, 36 / 33, 33 | 330, 531 | 482, 549 |
| 107 / 96 | 288 | 193, 197 / 194, 193 | 2,116, 2,630 | 2,197, 2,166 |
| 111 / 96 | 288 | 196, 197 / 196, 194 | 2,648, 4,139 | 2,761, 2,634 |

At depth 96 the first campaign's four folded drains all beat their matched controls. The repeated trials crossed in both stop groups. The reduction in complete journal replacements reproduced in every cell. These elapsed times include shared-host scheduling.

A separate benchmark build changed only the mirror wait in `handoff/runtime/settled.rs` from 33 to 8 ms. The driver ran folded confirmation throughout, in order 33, 8, 8, 33 ms. The checkpoint digests, disk, manifest and SDK matched the second campaign. These eight runs verified another 448 worker ticks.

| Stop / depth | Saves at 33 ms | Saves at 8 ms | Drain at 33 ms (ms) | Drain at 8 ms (ms) |
|---|---|---|---|---|
| 111 / 16 | 33, 33 | 46, 47 | 505, 435 | 565, 589 |
| 107 / 96 | 194, 193 | 280, 264 | 2,818, 2,667 | 3,077, 2,571 |

With the home held after publishing its image, the first durable fallback took 44.1 and 50.4 ms at 33 ms, and 25.0 and 30.9 ms at 8 ms. Killing the mirror after its offer and replacing it also passed on the 8 ms build. A shorter deadline helped the stopped-home case while sacrificing most of the avoided writes in these backlog trials. Keep ordinary confirmations as the default and retain the 33 ms opt-in for browser trials that can measure how long the traveller stays absent.

The baseline server SHA-256 is `f40c8e5464e7fc5846d9eca716840f2dfebfecf1f6d4183b253a462ae8db998a`. The 8 ms build is `fe8ec7cbae701be85d51ef720db1d553488f6f85245a2cf288607d55843f83c2`. The local reports, patch, pinned SDK test, inputs and traces are in `bench/out/agent-roadmap/regional-walker-backlog-curve/`. Select each mode, suspension and depth using the runner above, for example

```sh
"$EX/run-walker-fold.sh" "$DRIVER" "$BAKED" "$PINNED" "$MANIFEST" "$OUT/111-96-folded-1" \
    selected_backlog_and_suspension folded 111 96
```
