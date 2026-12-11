<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Reserving entity IDs for two Paris visits

The Paris visit forwards the common server's ID-ledger options after it has validated its local manifest. Its default ledger world is `osage-paris`. Use the same world name at creation and startup. Every allocating region needs access to the same durable ledger file. Each of the two independent visits below serves its own gateway, door state and actors. The ledger coordinates only their numeric entity IDs.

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

On a separated gateway/region deployment the ledger belongs on the `paris-server --region-only` process. A wrong world, missing ledger or malformed record prevents startup. Reserve the unused part of an old block permanently after a crash. Persistent door objects, replicated entity IDs and ownership transfers have separate lifecycles. [Reservation mechanism and operating limits](../../../knowledge/algorithms/entity-id-reservations.md)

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
