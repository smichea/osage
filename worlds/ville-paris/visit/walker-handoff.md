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
