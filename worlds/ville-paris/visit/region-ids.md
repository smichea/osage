<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Reserving entity IDs for two Paris visits

The Paris visit forwards the common server's ID-ledger options after it has validated its local manifest. Its default ledger world is `osage-paris`. Use the same world name at creation and startup. Every allocating region needs access to the same durable ledger file. Each of the two independent visits below serves its own gateway, door state and actors. The ledger supplies disjoint numeric IDs. An authoritative door journal preserves its own ID and state across process loss.

Set `manifest` to the cooked `manifests/<digest>.json`, `content` to its HTTP(S) content root ending in a slash, and `ledger` to a file in an existing persistent directory. Stop previous allocating processes and establish the greatest ID ever used by this deployment, including retired entities. The example ceiling of 1,000,000 is illustrative.

```sh
paris-server --visit-manifest "$manifest" --content-url "$content" \
  --create-entity-id-ledger "$ledger" 1000000 65536
```

Creation exits after synchronizing the ledger. It refuses to overwrite an existing file. On a host without the scene assets, the equivalent administrative command is `osage-server --world osage-paris --create-entity-id-ledger "$ledger" 1000000 65536`.

Start the following commands in separate processes. Pick distinct door-state paths in an existing writable directory. The example uses two WebSocket ports on one host.

```sh
paris-server --visit-manifest "$manifest" --content-url "$content" \
  --entity-id-ledger "$ledger" --visit-door-store /srv/osage/a-door.json \
  --listen 127.0.0.1:7878 --webtransport off

paris-server --visit-manifest "$manifest" --content-url "$content" \
  --entity-id-ledger "$ledger" --visit-door-store /srv/osage/b-door.json \
  --visit-spatial-interest --visit-fixed-walk \
  --listen 127.0.0.1:7880 --webtransport off
```

On a separated gateway/region deployment the ledger belongs on the `paris-server --region-only` process. A wrong world, missing ledger or malformed record prevents startup. Reserve the unused part of an old block permanently after a crash. Use the same ledger and journal paths to restart an existing visit. [Reservation mechanism and operating limits](../../../knowledge/algorithms/entity-id-reservations.md)

## SDK check

Run the test with `OSAGE_ID_TEST_MANIFEST` set to the absolute path of the cooked manifest to exercise that visit. With the variable unset it creates a small flat test bundle. It opens a Rust SDK player against each live WebSocket gateway and checks the advertised manifest digest, the reliable `grenelle-door` component and the controlled walker. It also checks that the wrong-world, missing-ledger and damaged-ledger starts exit before serving.

```sh
OSAGE_ID_TEST_MANIFEST="$manifest" cargo test --locked -p osage-paris-server \
  --test visit_region_ids -- --nocapture
```

On 2026-12-11, two simultaneous Paris region processes served the Grenelle bridge manifest `27dcb01df65a83672865ba3ef61cc3d04d7cef980a24ed232efe6c82453be922` on one Linux host. With ceiling 1,000 and blocks of 32, the SDK observed these IDs.

| Visit | World descriptor | Grenelle door | Controlled player |
| --- | ---: | ---: | ---: |
| Ordinary | 1001 | 1002 | 1003 |
| Spatial, fixed walk | 1033 | 1034 | 1035 |

The flat test bundle reproduced the six IDs. Both runs used local WebSocket and checked all three startup failures.


## Recovering the door after a process failure

Restart the visit with the original door journal at its canonical path and the same authoritative ledger. The existing single-writer lock excludes a second live process opening that journal. On the first durable start, Paris stores the ledger namespace, path and numeric ID alongside the current revision and action outcomes. It synchronizes the file and its directory before publishing the door. A journal from an earlier deployment retains its state and deduplication history. Its first ledger-backed visit assigns a fresh ID because the older journal did not record a numeric ID.

The replacement process burns a fresh allocator block for new entities. It validates the journal's namespace, canonical path and saved ID against the ceiling preceding that block before restoring the door. An independent ledger with the same world name, a copied journal at another path, an out-of-range ID or starting without the original ledger all fail startup. Keep ledger and state together in deployment backups. A fork or rollback of the authoritative storage can invalidate reservations or discard a committed action. The example assumes existing persistent directories and shared storage with working locks, synchronized rename and directory synchronization.

An older numeric-only ledger acquires its namespace automatically when the updated region next reserves a block. The previous reader rejects the new record at its next reservation. Upgrade allocating processes together. Visits without a ledger retain their previous single-region numbering and journal format until the first ledger-backed start.

Both the flat fixture and the mapped bridge manifest above recovered door 1002. The world descriptor and avatar changed from 1001 and 1003 to 1033 and 1034. The SDK recovery test seeds a legacy journal at revision 9. An identified player opens the door and receives revision 10. The test kills the actual Paris process, restarts it and reads the open door using the original numeric target. Closing it advances the revision to 11. Retrying the original open request returns its recorded revision 10 while another SDK reader observes that the door remains closed at 11.

This restart trial uses an exclusive journal. The shared-journal trial below adds a second live region and exercises process loss on both sides of an ownership change.


## Transferring the shared door between live regions

For a shared door, give both Paris processes the same cooked manifest, content root, canonical ledger path and door journal. Their logical region names must be distinct. The first process to publish the door becomes its owner at epoch 1. Start the intended initial owner first and observe its door before starting the other process. A fresh door gets one ID from the creating region. Converting an existing exclusive journal retains its committed state and deduplication history. An existing durable ID is validated before reuse. After conversion, use regional mode to reopen this journal.

```sh
paris-server --visit-manifest "$manifest" --content-url "$content" \
  --entity-id-ledger "$ledger" --visit-door-store "$door" --door-region A \
  --listen 127.0.0.1:7878 --webtransport off

paris-server --visit-manifest "$manifest" --content-url "$content" \
  --entity-id-ledger "$ledger" --visit-door-store "$door" --door-region B \
  --listen 127.0.0.1:7880 --webtransport off
```

Readers on either endpoint receive the same door ID and its `owner_region`, `owner_epoch`, open state and content revision. The destination acknowledges the current journal position, including recorded actions that did not change the visible door. Transfer that exact state with the local administrative command.

```sh
paris-server transfer-door "$door" A B 1
```

A successful transfer prints `2`. Retrying the last committed transition returns the same epoch. A competing transition from an earlier epoch fails. If the destination is offline or still catching up, the durable owner stays in place. Once it has acknowledged the current position, the operator can retry the same arguments. Restart either region with its original name and shared paths to recover the committed decision.

Clients send new edits to the advertised owner with both `expected_revision` and `expected_owner_epoch`. The revision identifies the application state and the epoch identifies the period during which a particular region held authority. A delay can span A → B → A without changing the revision. The browser retains the epoch of the original click across reconnection. Replay an already committed request at the current owner with its original identity, operation key and payload to retrieve the recorded result. The public gateway currently serves one region link per endpoint. Changes to the endpoint that accepts mutations require a routing choice by the caller.

This pilot uses one trusted, lockable filesystem. Keep a single live ledger and door journal with their lock files. Independent writable copies can allocate overlapping IDs. Owner validation, recorded action outcomes and the new state share the same transaction lock and atomically replaced journal. The door test exercises a static object. Actor transfer at an agreed world tick, gateway routing, neighbouring history and a cross-border contact are separate Q16 requirements.

### Grenelle transfer results

On 2026-12-11, two independent Paris region processes alternated ownership of door 1002 on the Grenelle bridge manifest identified above. Two continuously connected SDK readers agreed with a third, single-region control through 1,000 transfers. The final state was epoch 1001, revision 1000. The former owner rejected all 1,000 writes sent to it after transfer.

The seven-test mapped run also exercised a suspended source with 64 bytes of an old SDK request already queued in TCP, concurrent retries of the same transfer, and process loss before and after the owner decision. Both readers recovered door 1002 at B, epoch 2, revision 2. Replaying the original edit returned revision 1. In a separate startup order, A reserved through ID 1032 before its gateway connected. B created door 1034, A later adopted it, and both readers observed the same edit after transfer to A.

Run the seven SDK tests with the command under “SDK check” above. To repeat the extended comparison alone, run the following from the repository root.

```sh
OSAGE_ID_TEST_MANIFEST="$manifest" OSAGE_DOOR_TRANSFERS=1000 \
  cargo test --locked -p osage-paris-server --test visit_region_ids \
    alternating_static_door_transfers_match_a_single_region -- --nocapture
```
