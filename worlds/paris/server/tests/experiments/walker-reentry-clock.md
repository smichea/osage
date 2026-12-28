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

## Browser confirmation comparison at a fixed checkpoint

Use the Grenelle manifest, built SDK and local issuer from the [stopped-owner trial](browser-stopped-door.md). Set `out` to an empty directory on the journal filesystem. Run each transport separately. Keep the executable unchanged within a series.

```sh
export RUST_LOG=info,osage_walker_io=debug,osage_walker_peer=debug,osage_server::shared_tick=debug
for cell in ordinary1 folded1 folded2 ordinary2
do
  TMPDIR=/var/tmp python3 worlds/ville-paris/visit/route/check-stopped-door-page.py \
    --unrelated-progress candidate --reentry-clock paced --prepare-arrival \
    --checkpoint-tick 700 --held-ticks 95 --confirmation "${cell%?}" \
    --transport "$transport" --server "$server" --issuer "$issuer" \
    --manifest "$manifest" --sdk-root "$built_repo" --out "$out/$cell" || break
done
python3 worlds/paris/server/tests/experiments/check-walker-reentry.py \
  "$out/ordinary1" --compare "$out/folded1" "$out/folded2" "$out/ordinary2"
```

Only the traveller uses the existing deferred sender with single neutral idle, so one neutral command is confirmed before suspension. After the first healthy window the controller advances to tick 700. Opening tick 701 stops A inside the transaction. Releasing another 95 tickets puts the peer 96 checkpoints behind at SIGCONT. Both regions enable folded confirmations in the candidate. Only B runs an independent peer in either mode.

The comparison recomputes membership from the observer samples. Absence runs from the last departure before release to the first returning EntityEnter on the observer's own clock. The SIGCONT interval uses the host sampling bounds. These measure SDK membership, not presentation. The comparison verifies the raw checkpoint hash twice per run and the manifest and 16-byte namespace against each local ledger. It removes only the verified namespace field for cross-run equality, matching the native replay. It requires identical builds, actor, controller, state and release depth. The native transaction reducer checks every journal transition and worker completion over ticks 701–796.

### Grenelle browser results

All eight runs matched state SHA-256 `ad20cc174bd4fdd525a11c43a748adcda602659c3db823945a16e9e5de8e3450` after the namespace check. Each observer saw exactly one departure and one return. The recovered traveller matched the durable checkpoint and single-region replay. The 60 pre-stop projections were exact in every run. The last column counts exact projections over the next 60 tickets after recovery. Times are milliseconds. The pause is included in both elapsed measurements.

| Transport | Mode in execution order | Full saves | Observer absence | Resume to SDK return | Diagnostic pause | Exact after |
|---|---|---:|---:|---:|---:|---:|
| WebSocket | Ordinary 1 | 288 | 22830 | 19454–19483 | 7965 | 48 |
| WebSocket | Folded 1 | 194 | 16787 | 13484–13510 | 2858 | 56 |
| WebSocket | Folded 2 | 197 | 17673 | 14290–14316 | 3380 | 60 |
| WebSocket | Ordinary 2 | 288 | 17025 | 13731–13750 | 3114 | 60 |
| WebTransport | Ordinary 1 | 288 | 15928 | 12618–12642 | 1511 | 60 |
| WebTransport | Folded 1 | 192 | 13353 | 9994–10028 | 0 | 60 |
| WebTransport | Folded 2 | 193 | 8720 | 5416–5440 | 0 | 60 |
| WebTransport | Ordinary 2 | 288 | 11252 | 7971–7990 | 0 | 60 |

The 33 ms option removed 91–96 full replacements per 96 ticks. Its timing advantage reversed on the second WebSocket pair. With WebTransport both paired absences were shorter, but the first ordinary trial required a diagnostic pause and the host was shared. Keep ordinary confirmation as the default. The outstanding performance question is whether the peer can close a 96-tick gap while tickets continue at 30 Hz without a pause.

Local receipts live in `bench/out/agent-roadmap/browser-confirmation-6cnVv9/`. WebSocket used the locally linked server `82c749640f11…` while a Cargo build ran during part of the series. WebTransport used the completed Cargo binary `0d145b9a624b…`. Compare modes only within each series. The WebTransport directories use a `wt-` prefix. The raw traces remain available beside `websocket.json` and `webtransport.json`.

## Continuous 30 Hz recovery

Repeat the [fixed checkpoint comparison](#browser-confirmation-comparison-at-a-fixed-checkpoint) with `--reentry-clock continuous` instead of `paced`. Use a fresh directory for each run. Keep the 60 s browser guard and the independent visitor, replay and projection checks. This mode never stops issuing tickets to let a lagging peer drain. It runs from SIGCONT through the observer's next 60-ticket window and the final page receipt. The final durable state check may wait only after that receipt.

For ticket index *i* starting at one, the publication deadline is the end of the SIGCONT bracket plus floor(*i* × 10⁹ / 30) ns. Prepare the next file beside the live clock, then bracket the atomic rename on the host monotonic clock. The audit requires each rename to start on or after its deadline and finish before the next deadline, including the first ticket and the entire 60-ticket window. A late ticket followed by a burst fails even at a 30 Hz average. The report includes the maximum completion delay and maximum interval between completions. A maximum interval may exceed 33.33 ms when two consecutive publications land at different offsets in their respective slots.

The observer receives an exact image before the mirror necessarily finishes its durable confirmation. For each tick, compare B's world update with the external ticket it read, and its completed mirror checkpoint with the latest tick submitted to that worker. The first aligned tick has zero lag in both records. These measurements occur at distinct instants. Report the two lags at the returning snapshot separately from the count of exact public projections. A late worker completion can coexist with an exact public image. Missing or duplicate records invalidate the comparison.

### Continuous Grenelle results

With Chromium over WebTransport, both modes recovered from the same 96-tick backlog without pausing ticket delivery. The four qualifying runs with staged publication used server `0d145b9a624b…`, the shared filesystem and the same normalized checkpoint as the preceding comparison. All 2,810 tickets through the four final windows landed in their own slots. All 480 before/after projection decisions were exact. The observer saw one departure and one return in each run, and the final poses matched the independent replay and durable state.

| Run | Full saves | Absence (ms) | Resume to SDK return (ms) | Tickets | Measured Hz | Worst publication delay (ms) | Entry tick | First aligned tick |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| ordinary2 | 288 | 34669 | 31390–31409 | 1003 | 29.9993 | 21.86 | 1735 | 1763 |
| folded3 | 194 | 30277 | 26944–26965 | 869 | 29.9989 | 19.90 | 1602 | 1606 |
| ordinary3 | 288 | 22232 | 18940–18966 | 629 | 29.9967 | 10.48 | 1362 | 1373 |
| folded4 | 195 | 11630 | 8258–8291 | 309 | 29.9955 | 7.28 | 1042 | 1045 |

At the returning snapshot B had read the matching external ticket in every run. When its mirror finished confirming that snapshot, the next tick was already submitted in every run. Both lags reached zero on a common tick 3–28 ticks later. The worst external lag for B during recovery was three ticks.

The initial unstaged controller missed one publication slot in `ordinary1` despite eventual return after 55.5 s. Its `folded1` control passed but used that earlier controller. With staged publication the intended order was ordinary2, folded2, folded3, ordinary3. The observer was still missing the traveller after 60 s in `folded2`, which also missed one publication slot. The final observed state was 123 ticks behind B. Keep that failure in the record. An additional folded4 completed. The surviving order and improving publication delays confound any attribution of elapsed time to confirmation mode. Rust dependencies were compiling on the same host. Ordinary confirmation remains the default.

Local receipts live in `bench/out/agent-roadmap/continuous-reentry-QfKhkO/`. Rebuild `compare.json` with `check-walker-reentry.py ordinary2 --compare folded3 ordinary3 folded4` from that directory using the script's full path. The earlier failed receipts remain separate.

## Accounting for mirror recovery time

Add `osage_walker_recovery=debug` to the continuous trial's `RUST_LOG`. The independent mirror emits one monotonic measurement per settled tick. Use `--mirror-cost` with `--compare` to require these records. The reducer checks every actor, tick, phase sum, folded offer and standalone transaction against the existing journal traces. Without that option the comparison still reports transaction costs from previous captures.

Measure ticks 702 through the tick before the returning snapshot. Tick 701 includes the intentional suspension. The final snapshot can reach the observer before B finishes its own confirmation. The time outside the measured worker intervals includes these boundaries, scheduling between ticks and delivery. A's journal work overlaps B's waits. Standalone B lock, change and save times are inside B's confirmation interval. Adding either set of transaction times to the phase total would double count work.

In the original four qualifying runs, A spent 11.44–14.24 ms per tick across its two full saves and 0.40–4.38 ms acquiring their locks. B spent 6.14–6.69 ms saving each ordinary mark. With folded confirmation, B's standalone saves averaged 0.13 ms per tick including the ticks with no standalone write. Those traces do not separate the time spent waiting for the next home image from the time spent confirming the preceding one.

### Instrumented WebTransport series

The server was `0e004d340ed1…`. Chromium used the same route, checkpoint and release depth. Values below are milliseconds per interior tick. The last column is the time from SIGCONT to SDK return in seconds.

| Run | Ticks | Decision | Wait and read home image | Install and publish | Confirm | Return |
|---|---:|---:|---:|---:|---:|---:|
| Folded 1 | 288 | 0.67 | 0.71 | 0.58 | 20.24 | 6.522–6.544 |
| Folded 2 | 289 | 0.80 | 0.66 | 0.60 | 20.33 | 6.562–6.586 |
| Ordinary 2 | 351 | 0.76 | 16.31 | 0.42 | 6.93 | 8.665–8.686 |

The ordinary worker spent 5.72 s reading or awaiting A's images and 2.43 s confirming them. Its own writes took 1.81 s within that confirmation time. In the folded runs A accepted every interior offer. B spent 5.83 and 5.87 s confirming them, including waiting for A's successor and sealing the journal directory. The image for the following tick was then usually available. The phase totals leave 93–148 ms outside the interior ticks across these three trials. In each trial all 120 healthy projections were exact.

Ordinary 1 reached the 60 s limit without a return. All 1,800 slots passed. The final projection at tick 2596 reported completion through 2496, while the last worker message during shutdown reached 2500. Over the 1,795 complete interior ticks through 2496, B spent 38.73 s obtaining images and 18.40 s confirming them, including 12.82 s in its saves. These phases, decision and installation consumed 59.71 s. The mean is about 33.26 ms per tick before inter-tick overhead, leaving little margin to drain a backlog at 30 Hz. This incomplete trial does not enter the return comparison.

Local receipts live in `bench/out/agent-roadmap/mirror-cost-ovxhjS/`. From the project root, with `d` set to that path, run

```sh
audit=worlds/paris/server/tests/experiments/check-walker-reentry.py
python3 "$audit" "$d/folded1" --compare "$d/folded2" "$d/ordinary2" --mirror-cost
python3 "$audit" "$d/ordinary1" --incomplete-cost
```

The phase data show where the wait occurs. They do not isolate polling from home commit and directory sync time. Ordinary confirmation remains the default.

### Timing a folded receipt

Use `--fold-timing` in place of `--mirror-cost` for two regions on the same host with the recovery trace enabled. The checker joins the receipt for T to A's durable save at T+1. It requires exactly one pair per co-commit, including those B discovers under the exclusive lock after its 33 ms polling budget. Standalone confirmations remain in the direct total.

B samples its lease write, first observation of the changed mark, successful guard acquisition and directory sync completion. A samples the return from its save inside the writer transaction. The first observation can precede durability. Count time after the lease write through A's save as successor wait, then time through B's guard as reacquisition. If A finishes during the lease write, charge that overlap only to the lease. Reacquisition includes writer release, scheduling, reading and polling. The remainder includes trace emission and worker overhead inside confirmation.

Only this diagnostic join uses the shared host clock. The checker requires ordered boundaries, agreement within 1 ms with B's monotonic measurement through guard release, and containment inside the monotonic confirmation phase. These checks cannot detect every wall clock adjustment. The mechanism never uses wall time for a deadline or an acknowledgement.

Local WebTransport trials in `bench/out/agent-roadmap/fold-wait-0PZo75/` used the same stop at 700 and release at 796. Times below are means in milliseconds per co-commit. The first run also had two independent saves among 238 interior ticks. Both are excluded from these means.

| Run | Co-commits | Lease | Successor | Reacquire | Sync | Remainder | SDK return (s) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Folded 1 | 236 | 0.22 | 15.78 | 1.70 | 0.27 | 0.15 | 4.855–4.885 |
| Folded 2 | 256 | 0.23 | 16.76 | 1.64 | 0.32 | 0.15 | 5.453–5.477 |

B saw the new mark before A's save returned in 83 and 79 cases respectively. Four and three receipts used the exclusive recheck. Waiting through the successor save accounted for 87–88% of folded confirmation time. This interval includes work before A enters the save. The sleeping-home control confirmed independently in 44.239 ms and drained 64 ticks in 1.527 s.

Ordinary 1 exhausted the 60 s window with 1,800 valid slots and completion through 2415 at world tick 2596. The 1,714 interior ticks consumed 38.34 s obtaining images and 18.88 s confirming them. Local Rust compilation overlapped this trial. Treat these runs as timing diagnostics on a shared machine.

Ordinary 2 stopped at tick 1182 with an incomplete recovery clock. It fails the cadence check and is excluded even from the 1,800-slot timeout analysis.

Ordinary 3 passed the matched comparison and returned in 16.704–16.723 s. Across 593 interior ticks B spent 10.73 s obtaining images and 5.11 s confirming them. Host load varied between trials, so these elapsed times do not establish a general speedup. To reproduce the comparison from the repository root, run

```sh
d=bench/out/agent-roadmap/fold-wait-0PZo75
audit=worlds/paris/server/tests/experiments/check-walker-reentry.py
python3 "$audit" "$d/ordinary3" --compare "$d/folded1" "$d/folded2" --fold-timing
python3 "$audit" "$d/ordinary1" --incomplete-cost
```

### Time through the home successor

Run `python3 worlds/paris/server/tests/experiments/check-walker-reentry.py "$cell" --successor-cost` on a completed folded trial. This includes the browser audit and the mirror timing checks. For each receipt at T it also requires both A transactions at T+1, even when T+1 is the first return tick. Use the same debug targets as for folded receipt timing.

Intersect each stage with the interval from B finishing the lease write through A returning from the durable save. Earlier work contributes zero. The eight totals in `cost.receipt.successor_ms` must sum to the successor wait before conversion to milliseconds.

- `before_batch` includes the end of the prior tick, scheduling and ownership decisions before A starts the batch transaction.
- `batch` spans the transaction, including acquiring the lock, recording the inputs and persisting them.
- `activate` ends when the owner is ready. `simulate` spans the world schedule between the before-walk and after-walk hooks, including other systems running in that interval.
- `read` spans the post-simulation journal check through entry to the receipt wait. `receipt` ends when the last optimistic wait returns, including any revoked attempts.
- `prepare` covers the final writer acquisition, lease recheck and checkpoint capture. `save` uses the journal's microsecond save duration ending at the post-save observer, so the boundary is approximate.

The first two trials in `bench/out/agent-roadmap/successor-Zv2aSo/` measured the original owner path with the extra timers. The subsequent trials in `bench/out/agent-roadmap/home-read-Os6Gnx/` reuse the original home identity from the caller. Each trial starts from tick 700 and resumes at 796 over WebTransport. Values are milliseconds per co-commit within the return interval.

| Trial | Co-commits | Before batch | Batch | Activate | Simulate | Read | Receipt | Prepare | Save | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Original 1 | 239 | 1.08 | 5.04 | 1.07 | 0.89 | 1.17 | 0.88 | 1.26 | 4.74 | 16.13 |
| Original 2 | 219 | 0.88 | 4.96 | 1.02 | 0.84 | 1.16 | 0.82 | 1.22 | 4.17 | 15.08 |
| Reuse 1 | 276 | 1.16 | 5.51 | 1.04 | 1.18 | 0.66 | 0.89 | 1.21 | 5.53 | 17.17 |
| Reuse 4 | 213 | 0.88 | 4.77 | 0.99 | 0.87 | 0.62 | 0.90 | 1.06 | 4.38 | 14.47 |

Reuse 2 and 3 passed the browser and mirror phase checks, with SDK returns at 12.207–12.239 s and 9.577–9.607 s. The stricter receipt check rejected 1,534,843 ns at tick 789 and 1,038,684 ns at tick 705 respectively. The wall interval ends at sync completion while the monotonic timer also includes guard release. Both trials are excluded from the stage table. Local compilation overlapped Reuse 3. The ordinary control returned at 14.040–14.061 s. The sleeping-home controls confirmed independently in 45.113 ms with folding enabled and 6.954 ms in ordinary mode.

The reused identity is stable across transfers. The ordinary wait now takes the peer from the current journal on each poll. Both modes retain the writer's checks of current ownership, batch tick and epoch. The two durable saves remain separate. Shared-host variation in save times limits any inference about end-to-end speed.

The post-simulation read interval fell from 1.16–1.17 ms to 0.62–0.66 ms. Reuse 1 and 4 returned at 6.144–6.164 s and 4.041–4.063 s respectively. The original two intervals were 4.882–4.900 s and 4.299–4.327 s.

### Journal save stages

With the mirror phase and journal debug traces enabled, use `--save-cost` on a completed run or a matched comparison. This requests the existing browser, transaction and worker checks. Each save now supplies six nonnegative monotonic durations. The checker requires their exact sum to agree with the nanosecond timer and its truncated microsecond value. The observer samples the existing write path and emits the event after the writer releases the lock.

For each interior tick, A first saves the numbered input batch and then the completed checkpoint. B only saves independently when its receipt is outside the co-commit. Count whole saves on the tick of the transaction, including time before B writes its offer. These are nested costs and cannot be added to worker time. The rename column includes closing the file and opening the parent directory. Return includes closing that directory and leaving the save routine. Encoding includes flushing the buffered writer to the operating system.

Local WebTransport replay with a stop at 700, release at 796 and continuous 30 Hz clock, in milliseconds per save

| Run and writer | Saves | Create | Encode and flush | File sync | Rename | Directory sync | Return | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Folded 1 A batch | 327 | 0.243 | 0.563 | 2.461 | 0.702 | 2.365 | 0.021 | 6.355 |
| Folded 1 A checkpoint | 327 | 0.209 | 0.652 | 2.011 | 0.587 | 2.188 | 0.017 | 5.665 |
| Folded 1 B direct | 2 | 0.332 | 0.385 | 10.615 | 2.887 | 3.628 | 0.017 | 17.865 |
| Ordinary 1 A batch | 341 | 0.210 | 0.472 | 2.118 | 0.517 | 1.977 | 0.018 | 5.312 |
| Ordinary 1 A checkpoint | 341 | 0.214 | 0.471 | 2.121 | 0.516 | 2.002 | 0.018 | 5.343 |
| Ordinary 1 B direct | 341 | 0.183 | 0.425 | 2.105 | 0.573 | 1.995 | 0.018 | 5.300 |
| Folded 2 A batch | 279 | 0.273 | 0.509 | 2.135 | 0.566 | 2.055 | 0.017 | 5.556 |
| Folded 2 A checkpoint | 279 | 0.185 | 0.545 | 1.965 | 0.532 | 1.992 | 0.017 | 5.236 |
| Folded 2 B direct | 1 | 0.760 | 0.405 | 5.132 | 0.391 | 0.725 | 0.011 | 7.424 |

File and directory synchronization together accounted for 75.1%, 77.1% and 75.5% of A's total save time in run order. Both waits are required by the current replacement protocol. The three direct B saves across the folded trials are too few to estimate a typical fallback cost. The separate sleeping-home control confirmed independently in 42.846 ms and drained 64 ticks in 1.308 s.

The same binary and frozen state returned in 7.841–7.868 s, 8.308–8.332 s and 6.207–6.225 s respectively. All 120 healthy projections per run were exact. These timings describe a shared host with local compilation overlapping Folded 2. Reproduce the comparison from the repository root with

```sh
d=bench/out/agent-roadmap/save-stages-XQn48H
python3 worlds/paris/server/tests/experiments/check-walker-reentry.py \
    "$d/folded1" --compare "$d/ordinary1" "$d/folded2" --save-cost
```

### Two pre-created files in a storage replay

The [test-only writer](../../../world/src/handoff/tests/slots.rs) captures 96 ticks after a return home. Two forward steps arrive per tick. The live movement replay seals the batch, applies both steps and folds the prior receipt where applicable. Read back both durable records on every tick. Feed these same records to the current replacement writer and to two pre-created files. Alternate which writer goes first each tick. Require both the atomic bytes and the latest recovered frame to match the canonical JSON after every save.

The [frame and recovery rules](../../../../../knowledge/algorithms/walk-journal-slots.md) are confined to the Unix test fixture. It synchronizes both new files and their parent before timing, then synchronizes the selected file after each write. Each of four generations exercises nine partial prefixes, an altered payload and a complete retry. Recovery reopens the paths with the other file intact. This exercises the first use and the reuse of each file, including the case where a valid input batch survives an interrupted checkpoint.

Run from the repository root with a disk-backed temporary directory

```sh
TMPDIR=/var/tmp cargo test -p osage-world-paris --lib handoff::tests::slots -- --include-ignored --test-threads=1 --nocapture
```

Local unoptimized runs on Btrfs in `bench/out/agent-roadmap/slots-eNfspm/` measured mean milliseconds per pair of saves. For each writer, sum its two total_us values and divide by 96,000.

| Run | Atomic replacement | Two files | Reduction |
| --- | ---: | ---: | ---: |
| 1 | 5.846 | 3.607 | 38.31% |
| 2 | 5.654 | 3.490 | 38.27% |
| 3 | 5.939 | 3.659 | 38.38% |

The measurements exclude initial file creation, readback, movement, lock acquisition and recovery. No browser return or power-loss result follows from them. A reader racing the writer could see a complete frame before its sync returns. The test only reads after the writer stops. The live implementation retains atomic replacement.

### Concurrent slot recovery

The separate Unix test `slot_acknowledgement_survives_writer_exit` reuses the journal transaction lock. For generation 3 (batch) and 4 (checkpoint), a child holds the exclusive guard while overwriting the older of two files. At a controlled pause the parent checks the bytes visible without a lock, then attempts a guarded read. The guarded attempt must return `WouldBlock` without synchronizing or delivering any data.

| Writer pause | End of child | Generation recoverable after release |
| --- | --- | --- |
| New header and body, previous digest | Killed | Previous |
| New digest, before file sync | Killed | New |
| File sync complete, guard held | Killed | New |
| File sync complete, guard held | Orderly exit | New |

On each of the eight paths, inject a failed recovery sync and require zero deliveries. Retry by selecting both frames under a shared guard, syncing the selected open descriptor, then delivering its generation and canonical JSON bytes. The parent checks the file inode, rejects an exclusive lock attempt during both sync and delivery, and obtains it after return. A partial checkpoint therefore allows a reader to confirm the preceding batch only. The test models a process exit on a running host. A complete frame in the page cache can be recovered and synchronized after the writer exits. A power failure before that point can lose it.

The companion `slot_acknowledgement_cost` measures uncontended handoffs, with both lock acquisitions and a read after each of 192 writes. Both paths deserialize and reserialize the JSON for the same byte check. The replacement reader synchronizes the directory. The two-file reader also verifies the frame digests and synchronizes the selected file. The two paths alternate first position by tick. These timings include a reader after each batch as well as after each checkpoint, independently of live browser polling.

The same command as the storage replay produced three unoptimized Btrfs runs in `bench/out/agent-roadmap/slot-reader-W2MMVF/reader*.log`. Times below are milliseconds per generation from writer lock request through reader release.

| Run | Replacement mean | Two files mean | Mean reduction | Replacement p95 | Two files p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 3.437 | 3.345 | 2.68% | 4.199 | 4.460 |
| 2 | 3.306 | 3.119 | 5.66% | 4.316 | 3.954 |
| 3 | 3.412 | 3.073 | 9.93% | 4.995 | 3.953 |

The write-only reductions in the same three runs ranged from 37.13% to 40.13%. The two-file p95 increased in the first paired run. Measure optimized frame validation, JSON checks and recovery sync separately before considering a format change. Live storage remains unchanged.

### Optimized slot acknowledgement

Run the [paired test driver](run-walker-slot-cost.py) from the repository root with a fresh output directory and a disk-backed temporary directory. It requests a release test binary from Cargo and runs the same tests three times. The initial comparison covered four tests. The receipt extension adds a fifth, the queue control a sixth, checkpoint polling a seventh, writer replacement an eighth, movement recovery a ninth, an interrupted import a tenth and an interrupted publication an eleventh. It retains each raw log and records the executable and log SHA-256 digests in `summary.json`.

```sh
TMPDIR=/var/tmp python3 worlds/paris/server/tests/experiments/run-walker-slot-cost.py \
    "$(mktemp -d)/paired"
```

The timing test rotates first position by tick. For each of 192 generations per writer, require the following seven durations to sum exactly to elapsed time. All clocks are local and monotonic.

- Writer includes acquisition and release of the exclusive guard, serialization and the complete durable save.
- Lock includes acquisition of the shared guard after writer release.
- Load includes opening and reading files, selecting a generation, copying its payload and closing discarded descriptors. For the two files, subtract the nested validation time.
- Validate covers each frame digest and its generation, parity and length checks. The atomic replacement has no frame.
- JSON covers parsing the selected record, serializing it again and comparing the resulting bytes.
- Sync covers the recovery sync of the selected open file or the parent directory of the atomic journal.
- Release covers delivery checks, cleanup and release of the shared guard.

The driver reports means in microseconds per generation. Reader time is the sum of all stages after writer release. Percentiles describe complete handoffs. The driver requires the interruption controls, one set of stages per mode, the expected sample counts, ordered percentiles and agreement with the separately accumulated total truncated to microseconds. The measurements include the test's byte comparisons. The live reader need not perform all that work.

The three optimized runs on Btrfs in `bench/out/agent-roadmap/slot-release-hNQpK1/paired/` used the same executable and passed both interruption controls each time. The table gives microseconds per generation. Reader includes the six stages following the writer. Total p95 is the 95th percentile of the entire handoff.

| Run | Writer | Lock | Load | Validate | JSON | Sync | Release | Reader | Total mean | Total p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 replacement | 2463.6 | 44.1 | 24.8 | 0 | 95.6 | 17.4 | 4.0 | 185.9 | 2649.4 | 3371 |
| 1 two files | 1366.0 | 38.2 | 41.3 | 29.5 | 87.9 | 775.2 | 10.9 | 983.1 | 2349.1 | 3189 |
| 2 replacement | 2668.3 | 41.6 | 23.7 | 0 | 91.7 | 17.4 | 3.3 | 177.7 | 2846.0 | 4023 |
| 2 two files | 1423.0 | 37.8 | 40.0 | 30.0 | 86.5 | 770.1 | 11.0 | 975.4 | 2398.4 | 4111 |
| 3 replacement | 2487.2 | 40.6 | 24.0 | 0 | 91.2 | 16.7 | 3.4 | 175.9 | 2663.1 | 4068 |
| 3 two files | 1375.2 | 37.0 | 39.5 | 29.4 | 84.1 | 765.2 | 10.0 | 965.2 | 2340.5 | 3582 |

The two-file handoff took 11.34%, 15.73% and 12.11% less time on average. Its reader sync consumed 78.9–79.3% of the reader interval, compared with about 30 µs per generation for frame validation. The second run's p95 increased by 88 µs. A complete visible frame alone remains insufficient evidence of a finished writer sync. Keep the current recovery sync when that evidence is absent.

### Ephemeral writer receipt

The Unix replay adds a third writer and reader pair, using a separate pair of pre-created files. The writer holds the exclusive transaction guard through its file sync. Only a successful sync permits a nonblocking datagram send. A send failure leaves the reader responsible for synchronization.

The initial 72-byte receipt contained five little-endian 64-bit words (transaction lock device and inode, slot device and inode, generation), followed by the 32-byte SHA-256 digest from the frame. The reader acquires the shared transaction guard, chooses the highest intact generation, validates the JSON and uses a receive buffer one byte longer than the expected receipt. The writer lifetime extension below increases the receipt to 80 bytes. The original trial attempted one receive. The bounded backlog trial below allows four. The extra byte exposes oversized datagrams. The reader must match all fields to the held lock, selected open descriptor and checked frame before skipping recovery sync. Otherwise it syncs the selected file. Delivery always precedes guard release.

The same interruption test now includes a child that sends the receipt and pauses before dropping its guard. The parent must observe contention without consuming the datagram. After either abrupt termination or orderly release, the reader must deliver the expected batch or checkpoint without another sync. A subsequent read must sync again. The earlier cuts, including death after sync before sending, continue to require recovery sync. A separate control rejects a failed writer sync, mutations to every identity field and the digest, truncated and oversized hints, and a delayed receipt for the previous generation.

The experiment assumes cooperating writers, a stable transaction lock and no generation reuse within a channel lifetime. It uses a local socket pair in the timing test and a socket in the fixture directory for the process test. File identifiers and a digest do not authenticate a sender. No receipt is stored on disk. A live protocol would need a trusted channel scoped to the current journal and writer lifetime.

The [driver](run-walker-slot-cost.py) rotates all three modes through first position equally often. The receipt writer includes sending in its time. The reader's sync column for this mode measures receiving and checking the hint. A missing receipt fails the timing test so the fast path cannot silently include fallback samples. The fault tests explicitly exercise fallback.

Three release runs on Btrfs in `bench/out/agent-roadmap/slot-receipt-dF8ELb/paired/` used 192 generations per mode per run. All times are microseconds per generation. The reader mean includes the sync or receipt check. Each run also passed eight abrupt exits and four orderly releases across batch and checkpoint writes.

| Run | Writer mean | Reader mean | Sync or check | Total mean | Total p95 | Total p99 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 replacement | 2485.9 | 178.0 | 16.8 | 2663.9 | 3419 | 5715 |
| 1 two files | 1310.2 | 934.6 | 731.8 | 2244.8 | 2856 | 4972 |
| 1 receipt | 1323.7 | 213.7 | 14.6 | 1537.4 | 1901 | 3684 |
| 2 replacement | 2557.8 | 186.4 | 17.7 | 2744.2 | 3872 | 6693 |
| 2 two files | 1364.9 | 981.7 | 773.3 | 2346.6 | 2986 | 3962 |
| 2 receipt | 1386.0 | 218.5 | 15.8 | 1604.6 | 1952 | 4478 |
| 3 replacement | 2757.5 | 200.9 | 19.4 | 2958.4 | 4636 | 7843 |
| 3 two files | 1438.1 | 1077.0 | 848.9 | 2515.1 | 3057 | 6337 |
| 3 receipt | 1503.8 | 239.6 | 17.1 | 1743.5 | 2340 | 3454 |

The receipt reduced mean handoff time by 41.07–42.29% against replacement and 30.68–31.62% against two files with unconditional reader sync. Its p95 was lower in all three trials. In run 2 its p99 exceeded the unconditional two-file p99 by 516 µs. The timing fixture reads once after every generation. If a reader skips one generation, an old datagram can stay ahead of the current receipt and keep forcing recovery sync. Test that case before using the fast-path numbers to estimate gains in a live worker.

### Bounded receipt backlog

The reader now checks at most four datagrams per shared lock acquisition, enough for two ticks at two durable saves per tick. The first exact match ends the scan. A malformed or out-of-date hint consumes an attempt. Empty queues, receive errors and exhausted budgets without a match all require synchronization of the selected file. The cap bounds receive attempts. The file sync itself still depends on the filesystem.

The Unix regression `slot_receipt_backlog_is_bounded` captures seven ticks after a return home. The reader skips the first batch and several later frames. It must see the latest validated bytes on every delivery.

| Selected generation | Receipts available | Examined | Expected action |
| ---: | --- | ---: | --- |
| 2 | 1–2 | 2 | Match checkpoint |
| 6 | 3–6 | 4 | Match at the limit |
| 11 | 7–11 | 4 | Sync the batch and leave receipt 11 queued |
| 12 | 11–12 | 2 | Discard the stale batch receipt and match the checkpoint |

Next, fill the nonblocking socket with copies of receipt 12 until the kernel returns `WouldBlock`. Write and sync generation 13 while the queue is full. Require the hint send to fail and the durable file to remain readable. Inject a failed recovery sync on the first scan and forbid delivery. Repeated reads must drain up to four old hints apiece, release the lock between scans and synchronize generation 13 on every successful delivery. An additional empty scan must also sync. Generation 14 then needs exactly one receive and no second sync.

The first release build in `bench/out/agent-roadmap/slot-backlog-o6k6ef/` passed the serial control and failed during the four-thread library suite. The queue test reported `WouldBlock` acquiring a shared guard immediately after publication or probing for exclusive access after delivery. Running the four ordinary slot tests together reproduced the failure 11 times in 12 runs. All 12 repetitions with just the child-process test excluded passed on the same binary.

The observation is consistent with a descriptor surviving briefly in a child between fork and exec. Closing the parent's descriptor alone can leave a lock held by that copy. The fixture now unlocks explicitly at successful delivery and publication boundaries and after the exclusive probe. It still requires a failed exclusive acquisition during the sync and delivery callbacks. The paused writer still exits with its guard held so the interruption test exercises actual process lock release.

After the explicit unlock change, all 30 four-thread repetitions passed, as did the release library suite (139 passed, 16 ignored). Three serial six-test runs in `bench/out/agent-roadmap/slot-unlock-CBmSts/paired/` each filled the socket with 278 stale datagrams. The reader needed 70 bounded scans, including the first failed sync, to clear them. Each recovered the one-receive path on generation 14. The capacity is a local observation.

In those same runs, with immediate reads, the receipt variant reduced mean handoff time by 39.13%, 39.57% and 35.79% against replacement. The saturation test checks correctness separately and does not establish a timing gain for a delayed reader.

### Checkpoint polling

The release driver also measures `slot_checkpoint_cadence`. Each tick has a durable batch followed by a durable checkpoint. The reader polls only after the checkpoint. A separate set of files and sockets starts each schedule. All three modes use the same 96 pairs from the movement replay and each runs first 32 times.

- Replacement synchronizes the directory on each poll.
- Both issues a receipt after each successful file sync.
- Checkpoint issues a receipt only for the second save. The batch still receives its own file sync.

The steady schedule has 96 polls. The interrupted schedule skips polls 9, 25–26, 49–52 and 73–80, leaving 81 polls. Indices start at 1 for the first replayed tick. Every poll must deliver the exact latest checkpoint. Missing a poll does not remove a record from the replay. The storage test does not model an independent peer advancing the simulation across missing acknowledgements.

The driver checks all 576 samples per run in execution order. It queues the published generations, removes at most four at each poll and checks the reported scan count and fallback decision against the presence of the exact current generation. Each queue must drain by tick 96. A writer that cannot enqueue a scheduled hint fails the timing test. The separate saturation control exercises that case.

The mean per tick includes both writes and the read when scheduled. Poll means exclude skipped reads. The replacement reader always synchronizes its directory, so fallback counts apply only to the two-file modes. The measurements exclude movement, network delivery, pacing and log formatting.

Three release runs on Btrfs in `bench/out/agent-roadmap/checkpoint-cadence-tJInHy/paired/` used the same executable. Each cell below shows the mean and p95 in microseconds per tick, including the two durable writes.

| Run | Schedule | Replacement | Both | Checkpoint |
| --- | --- | ---: | ---: | ---: |
| 1 | Steady | 6383 / 7849 | 3035 / 3712 | 3028 / 3805 |
| 2 | Steady | 5626 / 8228 | 3510 / 5416 | 3481 / 6029 |
| 3 | Steady | 5428 / 7434 | 3224 / 4717 | 3149 / 4010 |
| 1 | Gaps | 5642 / 7939 | 3385 / 5145 | 3336 / 5223 |
| 2 | Gaps | 5060 / 6868 | 3143 / 4172 | 3013 / 3947 |
| 3 | Gaps | 5251 / 6839 | 3548 / 7739 | 3169 / 4608 |

Neither receipt mode required fallback during steady polling. In every gap trial the two-receipt queue forced 11 recovery syncs in 81 polls at indices 27, 53–55 and 81–87. Checkpoint receipts alone required three, at 53 and 81–82. With gaps, mean polling time fell from 336–417 µs to 250–269 µs. Mean tick time with checkpoint receipts was 39.65–40.88% below replacement. The p95 comparison between receipt modes varied by run. These figures describe a single cooperative reader with a dedicated channel. They do not measure browser reentry or allow skipping a required durable mirror acknowledgement.

### Writer lifetime

The Unix fixture supervisor keeps a single receiving socket open and gives each child a writer term through its private input pipe. It changes the logical channel by incrementing the term under the exclusive transaction lock. The 80-byte receipt inserts that little-endian 64-bit value between the generation and the digest. The file format is unchanged. The reader still matches every byte under its shared guard.

After replacement, the reader first synchronizes the selected file without consuming a datagram. An error prevents acknowledgement and leaves the same requirement in force for the next attempt. After success, the bounded scan accepts only the new term. The supervisor must observe the old writer's exit before authorizing its replacement. The transaction lock alone cannot detect an idle old writer. The test assumes a trusted supervisor and local channel. A restarted supervisor would need to discard the old queue before reusing term numbers.

The regression `slot_receipt_cannot_cross_writer_replacement` holds the journal, slot, generation 2 and checkpoint bytes constant through three child processes.

1. Interrupt the first writer after sync and send. Retain its queued receipt.
2. Interrupt the replacement after rewriting the identical frame before sync. Inject a failed reader sync. On retry require a real sync and zero datagrams consumed. On the following read require the original datagram to be examined and rejected, then sync again.
3. Interrupt the third writer after sync and send. Require a recovery sync even with a valid new receipt queued. The following read must accept it without a second sync. Another read must synchronize because the hint has been consumed.

Every child holds the exclusive guard at its pause. A concurrent transition must fail without advancing the term. The regression also rejects a transition past the maximum term.

All three release runs in `bench/out/agent-roadmap/slot-lifetime-xddxy3/paired/` passed the eight fixture tests with the new term. The five active slot tests passed 30 four-thread repetitions. The replay still required three recovery syncs in the 81-poll interrupted checkpoint schedule and none in the steady schedule. The replacement control proves which bytes can be acknowledged. It does not by itself prove that a recovered batch produces the correct next simulated pose.

### Movement from a sealed batch

The Unix regression `slot_interrupted_checkpoint_resumes_movement_once` compares the two-file recovery fixture with the uninterrupted numbered movement system. It runs with ordinary and folded confirmation enabled in turn. Both cases keep the original coordinator journal and session binding. The slot writer is a child process. The restarted simulation is a fresh admitted world in the test process.

| Tick | New input | Applied through | Still pending |
| --- | --- | ---: | --- |
| 17 | Four forward steps | 2 | Forward 3–4 |
| 18 | Two backward steps | 4 | Backward 5–6 |
| 19 | Two forward steps | 6 | Forward 7–8 |

The coordinator stops at tick 17. The two-file fixture holds its complete image in generation 2 and the sealed tick 18 batch in generation 3. Only the slots receive inputs 5 and 6. Construct the intended generation 4 from the independently simulated tick 18 reference. Pause the child after overwriting the header and body, before the digest. Require the coordinator lock to be busy, terminate the child and recover generation 3.

The test adapter takes the coordinator transaction, checks the batch against the exact confirmed base and synchronizes the selected descriptor before importing it. It rejects any mismatch outside the expected batch and start mark. A pending batch can resume only as described below. The runtime then reconstructs the walker from the sealed base and applies two substeps. The post-save observer writes the completed frame back to generation 4. Compare the entire frame with the intended bytes, its payload with the durable coordinator record and the live walker with the independent reference.

Retry first against the complete checkpoint, then after destroying the latest frame's digest so the batch becomes visible again. Both attempts must return invalid data and preserve the coordinator bytes and actor image. Advance to tick 19 and compare the entire walker again to check that commands 5 and 6 execute exactly once.

This tests an interrupted slot write while the coordinator survives. It does not cover an interruption between importing the batch and confirming the movement, or a full home process restart with a new session.

The three optimized runs in `bench/out/agent-roadmap/slot-resume-uuqc6M/paired/` passed all nine slot tests. The six active slot tests passed 30 four-thread repetitions. The complete release library suite reported 141 passed and 17 ignored. The driver requires the movement regression to appear and succeed in each current log.

### Retry after durable import

The Unix regression `slot_retry_after_import_preserves_pending_inputs` exercises the next interruption point in ordinary and folded mode. The parent retains its original membership and session. A child opens the same transaction file, checks the selected slot with the common import routine, saves the resulting pending coordinator record and pauses before dropping its guard. The parent verifies exclusion, kills the child and opens a fresh admitted world.

The import routine distinguishes an idle coordinator from a pending batch. Both cases require the immediately following tick, the same confirmed base and applied input count, and a live home owner in the correct epoch. On first import only, advance the start mark and add the proposed batch. On retry the mark must already name that tick. Compare the entire canonical record with the selected payload before returning permission to resume. The unchanged branch of the coordinator transaction skips the save.

The fixture uses four forward steps starting at input 1. It first supplies a valid alternative frame with four backward steps at the same generation. Require invalid data, an unchanged live actor and the same pending bytes and inode. Keep the original descriptor open to prevent inode reuse. Restore the original frame and retry with a save observer that fails the test if invoked. The next retry runs the recovered batch through movement. Require the uninterrupted tick 17 image with inputs 1–2 applied and 3–4 still pending, an identical completed slot and coordinator record, and rejection of a subsequent attempt without moving the actor.

This is a storage and movement adapter test. The complete home process and session remain outside the crash boundary. The live journal is unchanged.

Three release runs in `bench/out/agent-roadmap/slot-import-nBKN3O/paired/` passed all ten slot tests. The seven active slot tests passed 30 four-thread repetitions. The release library suite reported 142 passed and 17 ignored. The driver rejected both missing and failed import controls.

### Publication after confirmation

The Unix test `slot_publish_after_confirmed_writer_exit` stops a child inside the post-save callback for tick 17, before the first byte of generation 2. The child owns both coordinators and its admitted world. It settles the peer at tick 16 before import in both modes. The parent checks that a second writer is excluded, sends SIGKILL and waits for exit. Only the journal, the two files and a test copy of the imported generation's digest are needed for repair. The parent knows the initial generation is 1.

Under the exclusive transaction, read the coordinator and validate its confirmed execution. Check the odd file against the retained generation and digest. Starting from that sealed record, install the coordinator's image at the batch tick, clear the batch and reason, and finish the home mark. Require byte equality with the entire canonical coordinator record. Synchronize the journal directory before publishing. The adapter has no world and cannot execute commands.

Compare the confirmed walker with an independent uninterrupted run. Require the exact generation 2 frame, unchanged journal bytes and inode, and a second repair that only synchronizes the existing publication. Reject a wrong import digest, a conflicting generation 2 payload and a generation 4 frame carrying the same confirmed state. Preserve each conflicting frame byte for byte.

This covers a process exit with a surviving caller that knows which batch was imported. It does not address power loss, restoration of membership or admission of a new session. The two-file format remains test-only.

Three release runs in `bench/out/agent-roadmap/slot-publish-YOw106/paired/` passed all eleven slot tests. The eight active tests passed 30 four-thread repetitions. The release library suite reported 143 passed and 17 ignored. The driver rejected both missing and failed publication controls.

### Fixed trace budget

Re-run the [three journal stage traces](#journal-save-stages) with `--save-cost`. For each run, sum the six durations in `cost.save_stages` across batch, checkpoint and direct saves. Divide by the lower endpoint of `reentry_ms`. This gives an upper bound on the share of the observed interval covered by those interior saves. Count every save as fully exposed, even when it overlaps other work. Hold the tick sequence and all other durations fixed.

| Trial | B waiting for A (ms) | B confirming (ms) | A and B saves (ms) | Maximum share | At least outside saves (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Folded 1 | 251 | 7,044 | 3,966 | 50.6% | 3,875 |
| Ordinary 1 | 5,348 | 2,497 | 5,440 | 65.5% | 2,867 |
| Folded 2 | 182 | 5,548 | 3,018 | 48.7% | 3,188 |

Round the upper percentages up and the lower durations down. B's wait and confirmation columns come from `worker_ms.home` and `worker_ms.confirm`. Folding shifts most waiting into the confirmation phase, where B can wait for A's next save. Adding save time to those columns would double count work. Even granting free interior saves leaves at least 2.86 seconds outside them in every trace.

With a continuing 30 Hz clock, an earlier return could also avoid processing additional ticks. The table cannot predict that feedback or the browser speedup. Compare the same released backlog at a fixed final tick before extrapolating from storage replay.

### Fixed backlog comparison

Pass `--fixed-backlog` with `--compare` to measure the same completed work in each continuous trial. The browser audit first matches builds, transport, normalized frozen image, checkpoint and release depth within each series. B starts tick 701 before the stop ends, so use its completion as the time origin. End at completion of tick 796, the ceiling at SIGCONT. This covers 95 whole ticks before SDK entry. The clock keeps issuing tickets. The final column counts additional ticks already released to B's worker by that endpoint.

Require every completion from 701 through 796 in order, for the same present actor. B must already have released through 796 at the first completion. Its ceiling cannot decrease. Check each local monotonic phase sum against the interval between consecutive log timestamps, allowing one microsecond for timestamp precision. The sum over all ticks must fit the measured interval, which must fit the SDK upper bound. The difference between elapsed time and summed phases includes scheduling and logging. Use the existing transaction checks on this same range. With `--save-cost`, also reconcile each save stage by tick.

From the repository root, reproduce the three series with

```sh
a=worlds/paris/server/tests/experiments/check-walker-reentry.py
d=bench/out/agent-roadmap/mirror-cost-ovxhjS
python3 "$a" "$d/folded1" --compare "$d/folded2" "$d/ordinary2" --fixed-backlog --mirror-cost
d=bench/out/agent-roadmap/fold-wait-0PZo75
python3 "$a" "$d/ordinary3" --compare "$d/folded1" "$d/folded2" --fixed-backlog --fold-timing
d=bench/out/agent-roadmap/save-stages-XQn48H
python3 "$a" "$d/folded1" --compare "$d/ordinary1" "$d/folded2" --fixed-backlog --save-cost
```

| Series | Trial | Wait for A (ms) | Confirm (ms) | Elapsed (ms) | Remaining ticks |
| --- | --- | ---: | ---: | ---: | ---: |
| Mirror | Ordinary 2 | 1,418 | 528 | 2,060 | 62 |
| Mirror | Folded 1 | 78 | 1,957 | 2,191 | 67 |
| Mirror | Folded 2 | 53 | 1,790 | 1,975 | 60 |
| Receipt | Ordinary 3 | 1,533 | 674 | 2,323 | 70 |
| Receipt | Folded 1 | 63 | 1,616 | 1,808 | 55 |
| Receipt | Folded 2 | 54 | 1,624 | 1,798 | 56 |
| Saves | Ordinary 1 | 1,320 | 640 | 2,076 | 62 |
| Saves | Folded 1 | 64 | 1,848 | 2,069 | 63 |
| Saves | Folded 2 | 59 | 1,652 | 1,828 | 56 |

In the mirror series one folded run took 131 ms longer than the ordinary control on this interval despite returning to the SDK more than two seconds earlier. In the save series the first folded run finished just 6 ms earlier, with one more tick waiting. In the receipt series both folded runs finished over half a second earlier. Each series has only one completed ordinary control. Compare within each build and retain the incomplete trials as separate evidence. All nine completed trials used the live atomic journal. None measures a browser gain from the experimental slot writer.

The three reports are in `bench/out/agent-roadmap/fixed-backlog-LhAKat/`. Negative controls removed the initial completion, duplicated the final completion, repeated a timestamp, lowered the initial ceiling, shortened a single interval below its phase sum, shortened the SDK upper bound and moved entry to tick 796. All seven failed. Removing the new field reproduced the saved stage comparison exactly.

### Visibility during catch-up

The same command reports `fixed_backlog.recovery`. Its two lag arrays start at release + 1 and include the first SDK snapshot tick. At each completion subtract the worker tick from the ceiling released by B. At each regional update subtract the world tick from the clock ticket sampled by B. The two samples are taken at different instants. A zero in both arrays for one tick describes matching tick numbers at their respective observations. It does not imply simultaneous completion.

Across all nine completed runs B first matched its clock sample at 797. In every case the first projection with a positive wait budget, the first visible image after release and the SDK entry snapshot shared a tick. The logged projection wait ranged from 38.755 to 85.357 ms. The wait budget was 100 ms. In eight trials the worker never reached zero lag through that snapshot and its completion reported one more released tick. Only Receipt Folded 2 first reached zero at the entry tick, 958. The projection can use an observed home image before the mirror confirms it.

The SDK snapshot still arrived 144–499 ticks beyond the fixed endpoint. The successful wait accounts for only the last projection. A shorter wait budget would have to preserve that opportunity. Investigate how fast the worker closes the gap before that wait. Separate the first half of the remaining backlog from the final few ticks and retain incomplete runs as censored observations.

The lag values at entry agreed with the independent continuous cadence report in all nine trials. Removing a completion, regressing the worker ceiling, substituting a stale entry image or suppressing visibility at entry each failed the recovery check.

### Closing the remaining gap

Use the [fixed backlog commands](#fixed-backlog-comparison) and append `--successor-cost` to the save series. For the two 60 s timeouts use `--incomplete-cost` on `ordinary1` in the mirror and receipt directories. Reports in `bench/out/agent-roadmap/gap-JxwJdI/` contain `fixed_backlog.closure` for completed comparisons and `closure` for timeouts.

Start at B's worker completion of tick 796. For every completion subtract its tick from B's released ceiling. End at the worker tick sampled by the last zero-budget projection before the first positive budget. For a timeout without such a wait, use the worker tick sampled by the final scheduled projection. Ignore later shutdown completions. Validate each completion interval against the worker timers and require consecutive projections with monotone finished and observed ticks.

The initial segment ends when the gap first reaches half its starting value, rounded down. If that never happens the initial segment covers all available completions and the half tick stays null. The late segment starts at the first gap of ten or fewer, including any subsequent widening, and overlaps the reported after-half segment. Net rate divides the drop in gap by elapsed seconds. New releases continue throughout. A negative rate means the gap grew.

| Series | Trial | Start → final gap | Seconds to half | Initial net ticks/s | Late net ticks/s | Late ms per completion |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Mirror | Ordinary 2 | 62 → 3 | 3.08 | 10.07 | 8.19 | 25.88 |
| Mirror | Folded 1 | 67 → 4 | 1.80 | 18.88 | 18.08 | 20.74 |
| Mirror | Folded 2 | 60 → 4 | 1.61 | 18.64 | 10.31 | 24.24 |
| Receipt | Ordinary 3 | 70 → 3 | 7.58 | 4.61 | 5.32 | 28.01 |
| Receipt | Folded 1 | 55 → 4 | 0.81 | 34.44 | 19.37 | 19.36 |
| Receipt | Folded 2 | 56 → 4 | 1.46 | 19.22 | 9.10 | 25.36 |
| Saves | Ordinary 1 | 62 → 3 | 2.40 | 12.94 | 6.58 | 27.27 |
| Saves | Folded 1 | 63 → 4 | 1.75 | 18.28 | 3.85 | 29.43 |
| Saves | Folded 2 | 56 → 4 | 1.73 | 16.15 | 6.46 | 27.33 |

Both timed-out observations are right-censored at 60 s. Mirror Ordinary 1 started at 85, first reached 42 after 35.63 s, dipped to 36 and ended at 98. Receipt Ordinary 1 started at 89, never fell below 80 and ended at 178. Neither reached ten. Their last worker completions preceded the scheduled projection, which explains the larger projection gaps of 100 and 181. Receipt Ordinary 2 still fails the full-clock check.

Eight of nine completed trials closed the gap more slowly in the late segment. In Saves Folded 1, two independent confirmations consumed 109.09 ms over 53 late ticks. In Saves Folded 2, one consumed 50.95 ms over 34 ticks. Looking only at co-commits, mean confirmation still rose from 18.96 to 25.62 ms and from 19.79 to 24.00 ms respectively. The overlapping successor batch and checkpoint save intervals together rose from 10.50 to 15.26 ms and from 10.69 to 13.71 ms per co-commit. The batch interval includes transaction work. These are shared-host observations, with short late samples and no isolated change to storage.

The final gap at completion differs from the observed image lag at the next projection. A worker can expose the next image before confirmation. The three independent confirmations in the late save segments all had an offer, at ticks 974 and 993 in Folded 1 and 972 in Folded 2. In this build an offered independent save requires the 33 ms polling deadline and a writer-locked recheck that still finds the mark outstanding. The checker rejects an offered independent confirmation shorter than that deadline. A later release was already available when B offered its image. The trace cannot establish that waiting longer would have avoided the save.

The earlier nine reports matched exactly after removing the closure field. Negative controls rejected a missing projection, invalid budget, regressing worker progress, duplicate completion and missing worker image. The clock ending at 1182 was excluded before calculating a timeout.

### Mirror receipt deadline

Compare the existing 33 ms polling budget with 50 ms in the [settled mirror fixture](../../../world/src/handoff/runtime/settled.rs). The live caller always chooses 33 ms. The timer starts after the lease write. Expiry ends polling and starts an exclusive transaction that checks the mark again. The lock wait and durable save can extend confirmation beyond either budget. The main region's 100 ms projection budget and the atomic journal format stay unchanged.

The deterministic test substitutes one millisecond of logical time per retry. It exercises a successor at 20 ms, at 40 ms, at the exact expiration of each budget and an inactive home. At exact expiration A completes after B's last read and before the exclusive transaction. The recheck must find the mark and skip the independent save. On Unix an open descriptor pins the inode of the home save so a redundant replacement would be visible. After a separate mirror save require both marks at 17 and the original image, then let A advance. Every case must finish with A at 18, B at 17 and the exact successor image.

The wall-clock test uses real lease and journal writes, starting a second thread before B begins. Signal that thread when polling starts. In the late case A waits 40 ms before entering the successor path. In the locked case it waits 40 ms inside the writer transaction. In the sleeping case A does nothing until after B returns independently. Measure B from entry through its return, excluding the join and the subsequent home advance. The six rounds reverse budget order on alternate rounds. Each observation uses fresh membership. The delays are controlled surrogates for contention. The fixture does not run the browser, movement schedule or an artificial filesystem stall.

From the project root, choose a fresh directory in `out` and run

```sh
mkdir "$out"
TMPDIR=/var/tmp cargo test --release -p osage-world-paris --lib handoff::runtime::settled::tests \
    -- --include-ignored --test-threads=1 --nocapture >"$out/paired.log" 2>&1
python3 worlds/paris/server/tests/experiments/check-walker-fold.py --deadline-log \
    "$out/paired.log" --output "$out/comparison.json"
```

The checker requires both functional controls, all 36 rows in order and a passing test summary. An independent save cannot precede its budget. The sleeping home must permit an independent save every time. The paired change is the median of the six within-round differences.

Optimized run on the local filesystem in `bench/out/agent-roadmap/mirror-deadline-u9kQIF/`

| Home schedule | Independent saves at 33 / 50 ms | Median B at 33 ms | Median B at 50 ms | Median paired change |
| --- | ---: | ---: | ---: | ---: |
| 40 ms before transaction | 6 / 0 | 37.69 ms | 43.80 ms | +6.41 ms |
| 40 ms under writer lock | 0 / 0 | 43.69 ms | 44.01 ms | +0.39 ms |
| Sleeping through B's return | 6 / 6 | 37.92 ms | 54.23 ms | +16.31 ms |

The longer wait avoided a save only when A started late. With A already writing, the shorter budget's locked recheck also avoided the save. When A slept, both budgets made progress independently. Retain the 33 ms live budget. B's elapsed time alone cannot establish when both regions can advance to the next tick. Measure that joint endpoint over successive ticks before drawing a conclusion about throughput.

The release library suite reported 144 passed and 18 ignored. Running the deadline group separately with ignored tests enabled passed all three. The checker rejected missing, duplicate and reordered rows, absent independent progress, a premature save, a missing control and a failed summary. The earlier four-cell SDK comparison reproduced `regional-walker-fold/optin-abba.json` byte for byte.

### Joint completion over successive ticks

Run the movement fixture from the repository root with a fresh `out` directory.

```sh
mkdir "$out"
TMPDIR=/var/tmp cargo test --release -p osage-world-paris --lib handoff::runtime::settled::joint \
    -- --include-ignored --test-threads=1 --nocapture >"$out/paired.log" 2>&1
python3 worlds/paris/server/tests/experiments/check-walker-fold.py --joint-log \
    "$out/paired.log" --output "$out/comparison.json"
```

A and B use separate coordinators with a common atomic journal. Each series starts with an admitted walker returned to A at tick 16. Keep that world and session through tick 28. Supply four steps initially and two per tick thereafter, reversing direction every two ticks. Compare the entire encoded checkpoint at every tick with an independently advanced walker. Two commands must remain pending as the applied sequence advances by two. Require a cleared input batch, A's completed mark at T and B's at T−1 before starting the next pair.

Start one monotonic clock immediately before B confirms the prior image. Signal A once B has published its lease. A seals the next input batch, moves the walker and saves the successor. Each thread samples elapsed time on return. The later sample determines when both can advance. Sum these maxima over the selected ticks. Exclude worker creation, input preparation, reference simulation, final checks and logging between ticks. The sleeping control includes reading back the independent confirmation before A resumes.

Repeat this six-tick schedule twice per series.

1. Both regions run without an injected delay.
2. A sleeps 40 ms before taking the input batch transaction.
3. Both regions run without an injected delay.
4. A sleeps 40 ms while holding the input batch transaction. This lock protects the batch preceding the successor save. B can still save independently between the two transactions.
5. Both regions run without an injected delay.
6. A waits until B finishes independently, checks that the original image remains in the journal and resumes.

Six rounds reverse the order of the 33 and 50 ms series on alternate rounds. The checker requires 144 samples, exact round and tick order, identical checkpoint digests across all twelve series and agreement with the later completion time. The active subtotal excludes the two sleeping controls. Subtract the 33 ms total from the 50 ms total within each round before taking the median. This is a synchronized movement replay. It excludes continuous ticket arrivals, transport and browser rendering.

Optimized results from `bench/out/agent-roadmap/joint-deadline-PeuxHU/`. Each timing is a median of six round totals in milliseconds. Independent saves are counts across all six rounds.

| Schedule | Ticks per round | Saves at 33 / 50 ms | 33 ms | 50 ms | Paired change | Faster at 50 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Normal | 6 | 0 / 0 | 46.14 | 45.90 | +0.59 | 3/6 |
| Late batch | 2 | 12 / 0 | 92.85 | 97.55 | +5.32 | 1/6 |
| Locked batch | 2 | 12 / 0 | 98.07 | 96.65 | −2.89 | 6/6 |
| Sleeping | 2 | 12 / 12 | 88.81 | 123.09 | +34.35 | 0/6 |
| Active subtotal | 10 | 24 / 0 | 235.78 | 239.48 | +1.75 | 2/6 |
| All ticks | 12 | 36 / 12 | 323.11 | 361.90 | +35.13 | 0/6 |

With the longer budget B avoided 24 independent writes on active ticks. The joint time improved consistently only for the locked batch. The active subtotal varied from a 7.20 ms saving to a 10.52 ms increase. The sleeping controls increased the total in every round. Keep the 33 ms deadline for the next browser trial. The fixed mix of delays is a stress case and does not estimate their frequency in a visit.

All twelve image digests agreed between debug and optimized series. The checker rejected missing, duplicate and reordered samples, a changed checkpoint, the earlier endpoint substituted for the later one, missing independent progress, a wrong delay category, a failed summary and a failed movement control. The original deadline and four-cell SDK comparisons reproduced their previous JSON byte for byte. The release library reported 145 passed and 19 ignored. The separate joint run with ignored tests enabled passed both tests.
