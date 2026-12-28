<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Transferring a fixed Paris walker

This pilot transfers one identified walker between two Paris region processes on a single host. The player's original public connection stays on A. B can already have its own players. Both regional processes use the same cooked manifest, durable entity ID ledger, walker journal and operator-released tick file. Each gateway retains its own sessions. The single-region control in the SDK trial uses a separate ledger and follows the same ticks.

## Starting the regions

Set `manifest` to the cooked manifest path, `content` to its HTTP(S) root ending in a slash, and `ledger`, `journal` and `clock` to distinct paths in a persistent operator-controlled directory. Use the original files when restarting. Initialize a new ledger using the deployment's actual historical ID ceiling as described in the [ID procedure](region-ids.md). Create the clock before starting either region. For this example the initial published tick is 100.

```bash
python3 worlds/ville-paris/visit/region-tick.py "$clock" new 100
common=(--visit-manifest "$manifest" --content-url "$content" --visit-fixed-walk
        --entity-id-ledger "$ledger" --visit-walker-store "$journal" --region-tick-file "$clock")
paris-server "${common[@]}" --visit-walker-region A --listen 127.0.0.1:7878 --webtransport off
```

Start B in a second shell using the same common arguments, `--visit-walker-region B` and a different listening address. A gateway can welcome a connection at a held tick. The region admits queued joins on the next released update. A late region adopts the current published tick before serving. Each running region executes every subsequent released tick in order. Use the clock writer for every update to compare the previous value under its writer lock and replace the file atomically.

```bash
python3 worlds/ville-paris/visit/region-tick.py "$clock" 100 103
```

## Preparing and committing

Obtain the replicated actor ID and its controller's per-world principal from an admitted SDK session. The traveller uses numbered, fixed-step Paris walk input. With both regions ready at tick 103, request capture at tick 104. The source stores its initial checkpoint after both movement substeps. A still simulates tick 105, including its pending inputs. B acknowledges that final source image before an operator can commit.

```bash
paris-server transfer-walker "$journal" A B "$actor" "$principal" 104
python3 worlds/ville-paris/visit/region-tick.py "$clock" 103 105
paris-server walker-transfer-status "$journal"
```

Wait for `phase=prepared`, `ack_tick=105`, `target_ready=true` and both region completion marks at 105. Commit the immediate successor, 106. If the clock has already released later ticks, both regions wait at 105 for the decision and execute the released ticks in order afterward. This barrier pauses the entire regional simulation while its gateway can still receive messages. In the following example the clock is still at 105.

```bash
paris-server commit-walker "$journal" 106
python3 worlds/ville-paris/visit/region-tick.py "$clock" 105 106
paris-server walker-transfer-status "$journal"
```

The local entity on A keeps the original socket's control grant. A sends admitted input for the tick and publishes B's confirmed pose. B simulates the same replicated ID without assigning it a B-local session number. A player's local session number can be identical in both gateways. The operator can inspect `first_target_tick` and `confirmed_tick` to distinguish the ownership decision from the latest finished movement step.

## Returning the same walker to its home region

Wait for both regions to finish tick 106 and for the status to report `owner=B`, `home=A`, `epoch=2` and `confirmed_tick=106`. Request the return for capture at 107. The final argument is the owner epoch observed when deciding to request the transfer.

```bash
paris-server transfer-walker "$journal" B A "$actor" "$principal" 107 2
python3 worlds/ville-paris/visit/region-tick.py "$clock" 106 108
paris-server walker-transfer-status "$journal"
```

Once both regions have finished 108 and A acknowledges that tick, commit the return. A enables simulation on the entity that already carries the player's control grant. B keeps a read-only replica.

```bash
paris-server commit-walker "$journal" 109 2
python3 worlds/ville-paris/visit/region-tick.py "$clock" 108 109
paris-server walker-transfer-status "$journal"
```

The return decision yields epoch 3. Repeat the procedure with the new owner and epoch after the next confirmed tick. A keeps receiving numbered player inputs on the same socket throughout. After A resumes simulation it holds the next update until B has consumed the preceding pose. A paused peer can therefore stall other actors in a coordinated region. The transfer succeeds again after the peer recovers. Losing the home process itself closes the original session.

An exact repeat of a completed request or decision reads its historical receipt. For example, retrying the first decision for tick 106 with expected epoch 1 still returns 2 after A has recovered ownership at epoch 3. A new request made against epoch 1 is refused. Both peers must use the same journal and its adjacent `.decisions` file. Back up the pair together at a quiescent point. The active record carries only the committed length of the receipt history. A restart ignores a partial append beyond that length.

Use `walker-owner-at` to identify which region simulated a completed tick, including after further transfers. For the timeline above, query 108 to obtain B at epoch 2, then query 109 after A confirms it to obtain A at epoch 3.

```bash
paris-server walker-owner-at "$journal" "$actor" 108
paris-server walker-owner-at "$journal" "$actor" 109
```

The answer names the actor, tick, simulator and epoch. A decision for 109 alone is insufficient to answer 109. A tick before the first captured state, an unexecuted tick, or another actor yields an error. An early version of the pilot could decide a first target tick several slots after the final source tick. If an imported journal contains such a gap, the query reports no execution there, including after the actor has returned home. Positions and per-substep contact geometry require their own history.

When deploying the new journal format, stop both processes that use the old format before starting an upgraded region. Status and exact receipt retries can inspect a live old journal. A region admission or administrative write that would upgrade a live old journal returns an error. In a trial with two original v1 executables, both regions subsequently completed tick 101. Once they stopped, upgraded executables opened the same file in version 2. Restarting the home process ends its original socket.

## Reproduction

The Rust SDK check creates its own clock and journals. Set `OSAGE_ID_TEST_MANIFEST` to test a cooked visit. With the variable unset it uses a small walkable fixture.

```bash
OSAGE_ID_TEST_MANIFEST="$manifest" cargo test --locked -p osage-paris-server \
  --test visit_region_ids walker_handoff -- --nocapture
```

The application-level region boundary and clock are fixed by the operator in this trial. Automatic selection of the boundary from world geography, neighbouring collision history and ownership of a physical contact are further [Q16 requirements](../../../design/07-city-scale-quality.md#q16--two-regions-with-a-single-writer-per-object).

To repeat the crossing at the same measured line on Grenelle, set the manifest and the number of crossings. The regular test uses four crossings.

```bash
OSAGE_ID_TEST_MANIFEST="$manifest" OSAGE_WALKER_TRANSFERS=1000 \
  cargo test --locked -p osage-paris-server --test visit_region_ids \
  walker_handoff::round_trips -- --nocapture
```

## Grenelle transfer results

On the mapped Grenelle bridge (`27dcb01df65a83672865ba3ef61cc3d04d7cef980a24ed232efe6c82453be922`), A and the independent control admitted the traveller at tick 101. B started after tick 103. A captured walker 1002 at tick 104 and retained authority through 105. B's existing player used session 1 locally, the same numeric session as the traveller on A. The gateway refused attempts from B's local player to move the traveller. Its own walker 1034 reached input 14.

After the decision, Linux suspended B while A had already sealed the input batch for 106. The control advanced to input 10. A's player remained connected at input 8 until B resumed. The same SDK session then observed the same transform, rotation and applied inputs as the control through tick 111 and input 20. Disconnecting that session removed the transferred actor without removing B's resident.

Separate tests killed B after its acknowledgement but before commit, immediately after commit and after the first confirmed target tick. The restarted process recovered the durable queue, and the two SDK views matched the control through input 16. A fourth case killed B with tick 104 released and its input batch already sealed. The original socket received the recovered pose at input 6 before the clock advanced again. [Crash tests](../../paris/server/tests/support/walker_recovery_trial.rs)

Losing A closes the traveller's original socket. Before commit, the operator receives a refusal and B removes its staged copy. After the first target confirmation, B retires the actor at its last confirmed pose. In both cases B publishes one departure and continues simulating its resident. Rejoining the same actor after loss of the home process remains open. [Source-loss tests](../../paris/server/tests/support/walker_source_crash.rs)

In the early-release trial the shared clock advanced to 106 while both live regions held at 104. The independent control reached 106. The coordinator rejected 106 as the first target tick and accepted 105. Both SDK sessions then received the same poses as the control at 105, 106 and 107, through input 12. All 16 region ID and transfer tests passed on the mapped manifest. [Clock boundary test](../../paris/server/tests/support/walker_clock_boundary.rs)

### Repeated crossings and loss of the outgoing owner

On the same Grenelle manifest the SDK measured a reversible direction from the actual spawn and placed a line halfway between the near and far probe positions. Each leg kept the walker on the source side for the capture and acknowledgement. A previously queued stride and a newly arrived stride moved it across the line on the first target tick. An overlapping, duplicated packet on the original socket tried to replace the queued stride.

The same actor 1002 on A's session 1 completed 1,000 alternating crossings and ownership decisions. A, B and the independent control agreed on transform, rotation and input acknowledgement at all 3,000 ticks. B's local resident 1034 retained its own control stream. The run ended at tick 3103, input 6004, in A at epoch 1001. The minimum measured distance from the line on the expected side was 0.023335 m. Replaying the first decision at the final crossing returned its original epoch without changing the active journal. [SDK trial](../../paris/server/tests/support/walker_round_trips.rs)

A separate trial killed B after A acknowledged the return image at tick 106. The decision was refused while B was absent. B restored its checkpoint, A resumed simulation at 107 and B restarted again as a mirror. Both SDK views matched the control through 109 and input 16. A stale request from epoch 1 could not reopen the first transfer. [Return crash trial](../../paris/server/tests/support/walker_return_crash.rs)

With A back at epoch 3, another trial paused B at 107 and released the clock through 112. A confirmed 108 and held it until the mirror consumed the pose. After B resumed, its SDK observed each successive tick through 112. The traveller reached input 22 and the resident input 20. Each matched an independent control. [Slow mirror trial](../../paris/server/tests/support/walker_slow_mirror.rs)

### Continuing independent visits during a stalled handoff

For a fixed Paris visit with a shared clock, add `--visit-walker-independent-peer` to the non-home region. The switch takes effect after that region first imports the transferred actor's verified checkpoint. The home process keeps the original player's socket and continues sealing its numbered input. The peer processes every released walker tick in order. This also applies when a later decision makes the peer the simulator. One in-memory checkpoint and a released tick counter suffice even when the walker falls behind.

A resident or newly admitted visitor in the peer's region can move on each tick released by the clock. A mirror can expose the owner's validated checkpoint as soon as it reads it, before writing its own durable acknowledgement. When the peer is the simulator, it first commits the new pose. At replication the main world allows up to 100 ms for an exact confirmation within three ticks of live time. After a timeout it skips another wait until the worker has produced a newer observation. While more than three ticks behind, the worker catches up without holding unrelated world updates. If the image is unavailable it withdraws the traveller from that region's view. Reappearance uses the same replicated actor ID at a subsequent world tick with a matching pose. If the operator holds the clock, a confirmation arriving after publication can first become visible at the next released tick. The protocol preserves the traveller's input FIFO and ownership history. A client of the peer may miss intermediate poses during this interval. The journal's regional progress counter reports the walker worker's progress.

Once the handoff has committed and the home is the simulator, its peer has no local inputs or physics step for this actor. The peer waits for the exact next committed image. Under the journal lock it checks that its previous regional start and finish agree and precede that image by one tick, then persists both marks together. While waiting, the old equal marks remain visible to an operator. Each home input lot, simulated pose and mirror confirmation still reaches durable storage. Preparation and real simulator turns keep their separate start records. If the peer dies after observing T and before recording its confirmation, the previous durable mark remains. The home must retain T until the peer has acknowledged it, before committing T+1. At startup the new peer generation reads that durable image, restores the actor by its ID, and finishes the peer tick. A request arriving while both actual walker cursors still precede capture can start a new leg. Its owner change still requires the exact boundary image and a live acknowledgement. The SDK trial suspends the home for six released slots, verifies that the waiting mirror left the journal byte-identical, requests a fresh outward crossing during the wait, and checks every resumed home transform and input against a standalone region. [SDK trial](../../paris/server/tests/support/walker_round_trips.rs)

On 60 confirmed Grenelle mirror ticks at 30 Hz on the test host's Btrfs filesystem, the previous peer wrote the walker journal 120 times and spent 734.6 ms cumulatively saving it. The combined acknowledgement wrote it 60 times and spent 407.7 ms. The home still wrote 120 times in both runs. The per-write median on the peer was 5.45 and 6.34 ms respectively. These numbers cover the durable journal writer, and browser re-entry additionally depends on the backlog size and competing world work. [Browser trial](../../paris/server/tests/experiments/browser-unrelated-progress.md)

A separate Linux SDK crash trial parks only the mirror's writer after it obtains the transaction lock. The connected B client receives 108/input 14 while B's two durable marks still read 107. The trial checks the kernel write lock through the old process's file descriptor, kills that process and releases 109. A retains its confirmed image for 108 while the batch for 109 is pending. B restarts under the same regional name with the next generation, recovers 109 at the held clock, and accepts its replacement visitor under a new resident actor ID. A's existing traveller session and public actor survive. Both views agree with the standalone control through 110/input 18 after an overlapping input retry. [Recovery oracle](../../paris/server/tests/support/walker_mirror_observation_crash.rs)

For an optional breakdown of journal work, enable `osage_walker_io=debug` on a participant. Each durable update reports the previous and next start/finish marks, time waiting for the lock, time reading and changing the record, and time saving it. The server releases the transaction before writing the log.

The shared journal still gates initial membership, startup recovery and the first remote import. A stopped home process cannot serve its own sockets until resumed. Sporting and distributed-contact visits need verified same-tick observations of the traveller and are excluded from this mode. Ordinary visits retain the synchronous per-tick mirror.

## Browser outage during handoff

The [threshold runner](../../../knowledge/oracles/door-recovery.md#transferring-the-walker-before-closing-the-door)
can transfer the walker and door within one isolated WebTransport
outage. Supply the cooked Grenelle door manifest, Paris movement
WebAssembly and a binary directory containing the Paris server and
development credential helper. This check also needs Node, Chromium,
the built SDK, protobuf's `protoc` and the S5 Linux network tools.

```sh
TMPDIR=/var/tmp python3 worlds/ville-paris/check-threshold-s5.py \
  "$manifest" "$wasm" "$bin" --transport webtransport --predictor worker \
  --transfer-door --transfer-walker --follow --cut-ms 4500
```

The operator opens the door before loss. Start the bank region, cut
the walker connection and wait for both regions to finish the current
ticket. Transfer session 1's walker from courtyard to bank at epoch 2.
Only after the first confirmed bank tick does the browser issue the
48-step approach. The operator closes the door, transfers the closed
door to bank and continues to submit through courtyard.

The home gateway retains its original connection or admits a fresh
actor after departure. Compare `network.walker.committed` and
`network.walker.final` with the first grant and both step logs.
The clock starts at 100 and issues one ticket after each 1/30 s wait
outside the controlled handoff and audit boundaries. Elapsed outage
time includes coordination. Use the actual cut duration in the receipt.

### Observed outage outcomes

Repeat with Worker follow cuts of 4000 and 6500 ms. For the page,
replace `--follow --cut-ms 4500` with `--replace --reopen` and select
`--predictor page`. The receipts below are in
`bench/out/agent-roadmap/threshold-attempts-*/result.jsonl`. Each
trial used the archived local server with digest prefix 82c749640f
and an isolated loopback network.

| Run | Actual cut ms | Granted attempt | Capture / first bank tick | Last confirmed / ended | Final common tick |
| --- | ---: | ---: | --- | --- | ---: |
| WN8BdH | 4037 | 1 | 291 / 293 | 504 / active | 504 |
| nVGXW4 | 6544 | 2 | 260 / 262 | 436 / 437 | 589 |
| lT6OYT | 13030 | 3 | 264 / 266 | 515 / 516 | 717 |

All three first imported checkpoints matched the grant for actor 1004,
session 1, applied input zero. Door 1003 moved separately at closed
revision 2. The operator received all four confirmations in sequence
from the two owners. The rendered epochs never reversed.

In WN8BdH the home gateway received the repeated packets and the bank
simulated commands 1–48 at ticks 422–445. Both packet tails were
visible at the first service sample 1,323 ms after restoration.
Command 48 was applied at 2,429 ms. The bank's final checkpoint
matched the logged pose after command 161 within 1 mm.

In nVGXW4 and lT6OYT the imported walker remained at its original
pose through its final confirmed tick. The two regions retired it on
the following tick. Only the home region moved fresh actor 1006,
starting with 48 neutral commands against the closed and reopened
door respectively. The interrupted approach had no applied input
before capture.

## Queued browser movement during loss

Add `--queued-walker` to the joint trial above. After opening, the
runner starts the bank and holds the shared clock until the home
gateway has seen both packet tails (24 and 48). The browser predicts
the crossing before the cut. The operator waits for the entire queue
to drain before requesting closure. This isolates continuation of
movement through an open doorway. The [pending closure trial](#closure-with-transferred-inputs-pending)
changes that timing.

| Checkpoint | Relative tick | Applied | Pending | Simulator |
| --- | ---: | ---: | ---: | --- |
| Capture | 0 | 2 | 46 | courtyard |
| Boundary | 1 | 4 | 44 | courtyard |
| First confirmation | 2 | 6 | 42 | bank |
| Queue drained | 23 | 48 | 0 | bank |

The runner compares each pending Stroll with the corresponding
browser offer, including its binary32 heading. It checks the sequence,
tick, panel and position of all 48 steps independently against the two
regional traces. Every step uses the same forward stride. Sequence
numbers establish service order, but swapping two identical payloads
would be invisible.

* Worker, `--follow --cut-ms 4000`, lqpaDU. The original grant
  survived 4,057 ms. The queue crossed at ticks 304–306 and drained
  at 327. The first post-restoration gateway input arrived 88 ms
  later than restoration. The camera stayed at least 457 mm clear
  of the closed panel. Both regions finished tick 411.
* Worker, `--follow --cut-ms 6000`, yQZcdi. After 6,041 ms of loss,
  the transport ended 461 ms after restoration. Capture at 291 led
  to first confirmation at 293 and drain at 314. The old actor
  retired at 414 after its last confirmation at 413. Attempt 2
  obtained the next grant 2,729 ms after restoration. The first
  48 steps of the new actor were neutral against the closed door.
* Page, `--replace --reopen`, AWkLDC. The outage lasted 13,052 ms.
  Capture at 303 led to first confirmation at 305 and drain at 326.
  The old actor stayed at applied 48 through tick 438 and retired
  at 439. Connection attempt 3 obtained the new grant. Its first
  48 steps were neutral with the door open.

Keep the stricter timing requirement for `--follow`. Two 6,500 ms
attempts (DAwo5n and GzQWdN) failed the post-restoration loss check.
In GzQWdN Chromium reported transport termination 40 ms **before**
restoration and the grant disappeared 30 ms before restoration.
The gateway recorded departure 9 ms after restoration. These three
events use different observation points. A separate 4,500 ms repeat
(HflhFY) failed the retained-session input check. Its log lacks
the gateway offset needed to distinguish early from missing input.
The runner now reports the offsets on both failures.

## Closure with transferred inputs pending

Add `--queued-walker --close-pending` to the joint trial. Hold the
clock at the first confirmed bank tick. Let the independent relay
commit the operator's close. Require revision 2, closed, in the door
timeline for the next ticket. Then release the remaining 21 ticks.
The home region still owns the door until the queue drains.

Waiting for gateway receipt alone failed in 3p1x4t. The bank used
the open pose for step 7 at tick 323 even though its trace came
after the closure log. A ticket released before the transaction
can still use the old pose. Match the durable effective tick before
releasing either simulator.

| Run | Predictor and flags | Cut ms | First bank tick | First closed tick | Drained | Ended |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| iHhwha | Worker `--follow --cut-ms 4500` | 4530 | 271 | 272 | 292 | active |
| SdkGm7 | Worker `--follow --cut-ms 6000` | 6030 | 278 | 279 | 299 | 389 |
| d54rDA | Page `--replace --reopen` | 13031 | 256 | 257 | 277 | 437 |

In each run the first six steps moved the walker from −340 mm to
−200 mm along the door normal. Closing there introduced overlap.
The bank consumed steps 7–48 against the closed leaf without moving
the walker deeper or ejecting it. Both replacements started with
48 neutral inputs, first against the closed door in SdkGm7 and the
reopened door in d54rDA.

In iHhwha the acknowledgement of 48 reached the browser 81 ms before
the replicated closure. The camera stopped at +325.5 mm, leaving
3 mm of clearance. After reopening it converged within 1 mm of the
authoritative position in 631 ms. The largest opening correction was
180 mm in one frame.

In the queued modes the bank finishes step 48 before the door changes
hands. A retained browser can still draw the source closure at that
acknowledgement, as seen for one frame in ExG05r. Require the bank
by the next acknowledgement. Keep the earlier deadline for the
ordinary trial where all movement starts after the transfer. No
replacement may render a source closure.

## Reopening with 30 strides pending

Run the joint trial with `--queued-walker --close-pending --reopen-pending`.
Use `--follow --cut-ms 4000` for the page, `--follow --cut-ms 4500`
or `--follow --cut-ms 6000` for the Worker, or `--replace` for a
deliberate page replacement. The new flag requests revision 3 during
loss. It moves the door transfer earlier than the other queued trials.

After the first bank confirmation the operator closes at applied
count 6. Advance three ticks, save a checkpoint with 36 commands left,
then transfer the closed door to the bank. Advance three more ticks
to publish the new owner. The operator waits for epoch 2 and the
runner waits for both simulators to finish step 18 before allowing
the operator to reopen. Verify revision 3 in the same door timeline
for the very next tick. The second intermediate checkpoint must have
30 pending commands at the same position as the first one.

| Run | Predictor | Actual cut ms | Grant attempt | Capture | First reopened tick | Drained | Outcome |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| CxDE2i | Page | 4042 | 1 | 261 | 270 | 284 | Retained |
| E25Nt6 | Worker | 4536 | 1 | 261 | 270 | 284 | Retained |
| kkPNIQ | Worker | 6036 | 2 | 261 | 270 | 284 | Replaced |
| Ls6X6z | Page | 13055 | 3 | 264 | 273 | 287 | Replaced |

In all four regional histories steps 7–18 consumed forward input
without changing position. Steps 19–48 moved the original actor
700.06 mm from the blocked position. Both retained cameras settled
within 0.1 mm of +500 mm. Both new actors started with 48 neutral
steps against the open door.

The 705 recorded draws went from revision 1 directly to revision 3
and then 4. The short closed interval was visible in the regional
histories. These runs give no evidence of a rendered revision 2.
If a retained stream draws the old owner's closure, reject it after
step 12. Reject any such frame on a replacement grant.

## Distinguishing the pending strides

Add `--distinct-headings` to the reopening trial above. The test
hook supplies alternating offsets to the predictor before it moves
and queues each stride. The first pair turns +0.060 and −0.060 rad
from the door normal. Increase the magnitude by 0.001 rad per pair
through ±0.083 rad. Only the initial window uses these offsets.
Both SDK packets must decode to 24 consecutive strides with the
expected indexed headings. Require 48 distinct binary32 values.

Save the confirmed checkpoint at every completed tick through step
48. For each of the 24 checkpoints, match the remaining commands to
the wire suffix exactly. Compare the rotation with the second input
of that tick, allowing either sign of the unit quaternion. Compare
each individual step position to the path integrated from the grant,
holding the position on steps 7–18. Rotation and queue checks still
apply when motion is blocked. The checkpoints sample the end of each
pair. They cannot independently show the transient rotation of the
first blocked substep.

| Run | Predictor | Cut ms | Capture | First reopened tick | Drained | Outcome |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| Fai1J8 | Page | 4039 | 252 | 261 | 275 | Retained |
| grkeAF | Worker | 4540 | 259 | 268 | 282 | Retained |
| PhRAdD | Worker | 6046 | 254 | 263 | 277 | Replaced |
| egBmfp | Page | 13040 | 272 | 281 | 295 | Replaced |

The original walkers travelled 697.97 mm after reopening. Both
retained sessions confirmed +497.71 mm along the door normal. In
copies of each receipt, swap the first two pending commands in one
checkpoint at a time without changing any position. The verifier
rejected all 92 swaps at their modified checkpoint. The unit test
also checks a wrong rotation during a blocked tick, a missing tick
and a repeated heading. The extra checkpoint reads hold the clock
between ticks, so these runs measure ordering and correctness only.

## Single-region browser input control

Run the [control](../../../knowledge/oracles/threshold-control.md) on
a successful distinct-heading reopening receipt. For example, from
the repository root with the same three paths as the S5 runner:

```sh
TMPDIR=/var/tmp unshare -Urn sh -c 'ip link set lo up && exec node "$@"' node \
  worlds/ville-paris/visit/route/check-threshold-control.mjs \
  "$manifest" "$wasm" "$bin" \
  bench/out/agent-roadmap/threshold-attempts-jeGndl/result.jsonl
```

The control starts a fresh ledger, one region and two WebSocket SDK
clients. Only courtyard registers with the shared clock, the walker
journal has no transfer operation and the door stays at epoch 1.
The runner checks the server and original and staged manifest hashes,
the starting pose and both entity IDs. It submits the recorded 48
strides in two packets before releasing the capture tick. Each edit
is committed by the operator before its effective tick.

| Browser receipt | Capture | Effective ticks for edits 1, 2, 3, 4 | Control receipt |
| --- | ---: | --- | --- |
| grkeAF | 259 | —, 262, 268, — | lEooqi |
| egBmfp | 272 | —, 275, 281, — | lEooqi |
| PhRAdD | 254 | —, 257, 263, — | lEooqi |
| Fai1J8 | 252 | —, 255, 261, — | lEooqi |
| jeGndl | 258 | 246, 261, 267, 392 | lEooqi |
| s6beOm | 270 | 255, 273, 279, 684 | r7NBAt |

Control files are under `bench/out/agent-roadmap/threshold-control-*/result.jsonl`.
The original four receipts omit the timing of the edits outside
the movement window. Their controls open before capture and close
after step 48. The two later browser trials saved all four effective
ticks. jeGndl retained the Worker session after 4,531 ms of loss.
s6beOm replaced the page session after 13,033 ms.

All 288 step comparisons matched exactly on sequence, tick, panel
pose and three position components. Both control clients observed
revisions 0 through 4. Both browser roles ended at revision 4.
A copy of jeGndl with only the recorded x position of step 19 changed
by 1 mm failed at step 19 (control gtWWB3). This comparison covers
the original walk across the outage and the door edits. The control
does not reproduce transport loss or the fresh actor's movement.

A separate page trial wczOoz failed the gateway check for a revoked
actor. Its diagnostic did not record the input time. Keep that run
excluded and record the actor, session, packet tail and both cut and
restoration offsets on future failures.

## Gateway inputs around the cut

The browser grant, session lifetime and outage have separate
boundaries. On replacement, inspect `network.replacement_inputs`
in the JSON receipt. If the gateway check rejects any input, read
`rejected_gateway_inputs` in stderr. Both use the end of the loss
rule installation as zero. Each rejected input also has signed
offsets from restoration, grant loss, departure and the fresh grant.
The browser's wall clock check allows 5 ms of uncertainty.

The two ordinary distinct-heading trials below passed. Input times
are the last original and first fresh gateway observations. The
installation started at −13.34 ms and −9.47 ms respectively.

| Run | Mode | Last original ms | Grant lost ms | Session left ms | Restored ms | Fresh grant ms | First fresh ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| pSVNYD | Page replacement | −3.49 | 6511 | 10121 | 13046 | 17121 | 17249 |
| RQKJYJ | Worker follow, 6000 ms | −6.41 | 6498 | 6516 | 6082 | 9088 | 9162 |

For a negative control add `--pause-source` to the distinct-heading
`--replace` trial. After the gateway observes both initial packet
tails, the runner stops its own courtyard process and checks its
stopped state. Chromium continues sending. Hold for 120 ms before
installing loss, then resume the process while the rules are active.
A watchdog releases the child if the control exchange stalls. The
ordinary replacement criterion still rejects any original input
observed at or after zero. Expect a nonzero exit and inspect the
specific diagnostic before attributing the failure.

| Run | Predictor | Pause interval ms | Rejected inputs | Trace interval ms | Grant lost ms | Session left ms |
| --- | --- | --- | ---: | --- | ---: | ---: |
| 8Lai8a | Page | −127.81 to +21.18 | 15 | +29.54 to +36.73 | 6423 | 10092 |
| Ic6QuU | Worker | −130.17 to +6.01 | 16 | +8.39 to +12.86 | 6431 | 10105 |

All 31 entries belonged to actor 1004 on session 1 and ended at
sequence 24 or 48. The gateway logs the application task receiving
a message. The trace cannot establish the exact time a packet
entered the host. A delayed task can log an input after the cutoff
while the browser still holds the original grant. Neither control
demonstrates input after revocation. The earlier wczOoz failure
lacks the timestamps needed to classify it.
