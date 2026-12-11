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

## Reproduction

The Rust SDK check creates its own clock and journals. Set `OSAGE_ID_TEST_MANIFEST` to test a cooked visit. With the variable unset it uses a small walkable fixture.

```bash
OSAGE_ID_TEST_MANIFEST="$manifest" cargo test --locked -p osage-paris-server \
  --test visit_region_ids walker_handoff -- --nocapture
```

The application-level region boundary and clock are fixed by the operator in this trial. Automated spatial crossings, repeated transfers, neighbouring collision history and ownership of a physical contact are further [Q16 requirements](../../../design/07-city-scale-quality.md#q16--two-regions-with-a-single-writer-per-object).

## Grenelle transfer results

On the mapped Grenelle bridge (`27dcb01df65a83672865ba3ef61cc3d04d7cef980a24ed232efe6c82453be922`), A and the independent control admitted the traveller at tick 101. B started after tick 103. A captured walker 1002 at tick 104 and retained authority through 105. B's existing player used session 1 locally, the same numeric session as the traveller on A. The gateway refused attempts from B's local player to move the traveller. Its own walker 1034 reached input 14.

After the decision, Linux suspended B while A had already sealed the input batch for 106. The control advanced to input 10. A's player remained connected at input 8 until B resumed. The same SDK session then observed the same transform, rotation and applied inputs as the control through tick 111 and input 20. Disconnecting that session removed the transferred actor without removing B's resident.

Separate tests killed B after its acknowledgement but before commit, immediately after commit and after the first confirmed target tick. The restarted process recovered the durable queue, and the two SDK views matched the control through input 16. A fourth case killed B with tick 104 released and its input batch already sealed. The original socket received the recovered pose at input 6 before the clock advanced again. [Crash tests](../../paris/server/tests/support/walker_recovery_trial.rs)

Losing A closes the traveller's original socket. Before commit, the operator receives a refusal and B removes its staged copy. After the first target confirmation, B retires the actor at its last confirmed pose. In both cases B publishes one departure and continues simulating its resident. Rejoining the same actor after loss of the home process remains open. [Source-loss tests](../../paris/server/tests/support/walker_source_crash.rs)

In the early-release trial the shared clock advanced to 106 while both live regions held at 104. The independent control reached 106. The coordinator rejected 106 as the first target tick and accepted 105. Both SDK sessions then received the same poses as the control at 105, 106 and 107, through input 12. All 16 region ID and transfer tests passed on the mapped manifest. [Clock boundary test](../../paris/server/tests/support/walker_clock_boundary.rs)
