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

Wait for `phase=prepared`, `ack_tick=105`, `target_ready=true` and both region completion marks at 105. Keep the clock at 105 until the decision succeeds. Commit returns the new epoch. Then release the first tick at B.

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
