<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Reserving entity IDs for two Paris visits

The Paris visit forwards the common server's ID-ledger options after it has validated its local manifest. Its default ledger world is `osage-paris`. Use the same world name at creation and startup. Every allocating region must use the same durable ledger, either directly or through its local service. Each of the two independent visits below serves its own gateway, door state and actors. The ledger supplies disjoint numeric IDs. An authoritative door journal preserves its own ID and state across process loss.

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

## Rebuilding an exclusive door from inputs

For an exclusive logical or physical door, use a fresh path with
`--visit-door-events` to enable [decision replay](../../../knowledge/algorithms/paris-door-events.md).
Use an existing coordinator tick file, the original ledger or ID
service and identical arguments on replacement.

```sh
paris-server --visit-manifest "$manifest" --content-url "$content" \
  --entity-id-ledger "$ledger" --region-tick-file "$clock" \
  --visit-door-store /srv/osage/a-door-events.json --visit-door-events
```

The event file is the only door state needed alongside the ledger,
manifest and clock. Keep it at the original path. Losing it starts a
new door. The file contains principal identifiers and the latest
checkpoint plus up to 64 ordered decisions. Snapshot and event files
are separate formats. With a passage panel, the file also preserves the
first effective collision tick of each state change. Keep the same
physical recipe and clock path across restarts. For shared event replay, follow the
[regional setup](#transferring-the-shared-door-between-live-regions) below.

## Allocating IDs from separate worker directories

After initialization, a dedicated process can own the ledger. The two workers can keep their files in separate directories. Use a trusted host with loopback connectivity.

```sh
osage-server --world osage-paris --serve-entity-id-ledger "$ledger" 127.0.0.1:7886
```

Save only the JSON after `entity ID source ` in the announcement line in each worker's local `source.json`. Replace `--entity-id-ledger "$ledger"` in each visit command with `--entity-id-source /path/to/that/worker/source.json`. Keep that path stable. Only the service needs the authoritative ledger. Never use copies of the ledger as worker descriptors. On restart reuse the same ledger and service address. Check that the descriptor matches before resuming the workers.

The [reservation service](../../../knowledge/modules/entity-id-service.md) runs on loopback and assumes a trusted host. A disconnected worker can spend its remaining block. When the block runs out the worker must contact the service. Separate allocation descriptors do not replace the shared files required by the door transfer or walker handoff modes. Those modes also verify canonical path bindings. Use independent door stores for the separate-directory bollard trial.

For a worker likely to cross a block boundary during a burst, add `--entity-id-prefetch` alongside `--entity-id-source`. It asks for one extra grant when the worker enters the last quarter of its current block. A crash can strand that entire extra grant. A cold refill and remote validation can still wait for the service. The [controlled SDK trial](../../../knowledge/algorithms/entity-id-prefetch.md) compares ordinary admission with a temporary ledger lock.

## Following the Grenelle bollard

For a manifest containing the bollard recipe and model, add the following options to the first process.

```sh
--visit-bollard-store /srv/osage/a-bollard.json --visit-bollard-publish /srv/osage/shared/post.json
```

Wait for the publication file to appear. Give the second process read-only access to that file and a dedicated writable path for its own receipt. Add the following options to the second command.

```sh
--visit-bollard-follow /srv/osage/shared/post.json /srv/osage/b-post-receipt.json
```

The owner alone accepts the detachment action. Both gateways replicate the same entity ID. The neighbour polls every 100 ms while anchored and stores the verified event before changing the collision mesh. Use the same paths after a restart. Keep the owner journal private and reserve each journal's lock and pending filenames. A detached owner journal predating event ticks can serve the original visit alone. Enabling publication on such a journal fails because the action tick is unknown.

The [relay fixture](../../../knowledge/modules/paris-bollard-relay.md) exercises interrupted publication, failed receipt storage and a walking probe against both poses.

### Following over loopback TCP

To keep the publication off disk, give the first process the following options.

```sh
--visit-bollard-store /srv/osage/a-bollard.json --visit-bollard-listen 127.0.0.1:7885
```

Once the owner is ready, start the second process with the following options.

```sh
--visit-bollard-subscribe 127.0.0.1:7885 /srv/osage/b-post-receipt.json
```

Both visits still use the same manifest and entity ledger. Use one subscription mode per neighbour. Keep the owner port stable across restarts. The [TCP link](../../../knowledge/modules/paris-bollard-link.md) accepts loopback addresses on a trusted host only. It has no authentication. The owner sends its current state at connection and refreshes the anchored state once per second. The subscriber retries a lost connection after admission and stops after storing the detachment. A new subscriber needs the owner online for its first snapshot.

## Recovering a lost bollard owner file

While the prop is still anchored, keep a byte-exact private copy of its owner file. Keep the manifest, original ID ledger or source descriptor and original deployment paths. After detachment stop the owner and export the private change to a fresh file in a protected backup directory.

```sh
paris-server export-bollard-change /srv/osage/a-bollard.json /backup/osage/post-change.json
```

Save the printed SHA-256 independently with the trusted backup inventory. The private file contains the winning player's operation key. Do not send it to the public content service, other players or neighbouring workers. Keep serving neighbours through the usual publication or TCP link.

On recovery, add these arguments to the original owner command, using the saved digest in STATE_SHA256.

```sh
--visit-bollard-store /srv/osage/a-bollard.json \
--visit-bollard-replay /backup/osage/post-anchor.json /backup/osage/post-change.json "$STATE_SHA256"
```

The same command can advance the exact anchored snapshot or confirm an already installed commit. A conflicting journal stops recovery. Preserve the original file if this happens. Once the [recovery check](../../../knowledge/modules/paris-bollard-recovery.md) succeeds, ordinary restarts can omit the replay arguments.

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

For a shared door, give both Paris processes the same cooked manifest, content root, canonical ledger path and door journal. Their logical region names must be distinct. The first process to publish the door becomes its owner at epoch 1. Start the intended initial owner first and observe its door before starting the other process. A fresh door gets one ID from the creating region. In snapshot mode, converting an existing exclusive journal retains its committed state and deduplication history. An existing durable ID is validated before reuse. After conversion, use regional mode to reopen this journal.

```sh
paris-server --visit-manifest "$manifest" --content-url "$content" \
  --entity-id-ledger "$ledger" --visit-door-store "$door" --door-region A \
  --listen 127.0.0.1:7878 --webtransport off

paris-server --visit-manifest "$manifest" --content-url "$content" \
  --entity-id-ledger "$ledger" --visit-door-store "$door" --door-region B \
  --listen 127.0.0.1:7880 --webtransport off
```

To record both edits and transfers, start with a fresh shared journal
and add `--visit-door-events --region-tick-file "$clock"` to both commands.
Both processes must use the same coordinator clock file and keep these
flags on restart. The coordinator advances the clock. Each participant
must use the same physical recipe when a panel is present. Shared event
replay cannot import an exclusive journal or a shared snapshot. The
transfer command below works with both shared formats.

Readers on either endpoint receive the same door ID and its `owner_region`, `owner_epoch`, open state and content revision. The destination acknowledges the current journal position, including recorded actions that did not change the visible door. Transfer that exact state with the local administrative command.

```sh
paris-server transfer-door "$door" A B 1
```

A successful transfer prints `2`. Retrying the last committed transition returns the same epoch. A competing transition from an earlier epoch fails. If the destination is offline or still catching up, the durable owner stays in place. Once it has acknowledged the current position, the operator can retry the same arguments. Restart either region with its original name and shared paths to recover the committed decision.

For automatic local recovery, add `--visit-door-failover` to each
`--door-region` process eligible to take over. This works with shared
snapshots and shared event journals. Keep all lease files intact on
the same trusted local filesystem. The first eligible shadow to confirm
lease loss and commit the transfer becomes owner. A suspended process
still holding its lease keeps authority. Ordinary regions check during
simulation updates. A routed region also polls on its journal thread.
A returning owner follows the new epoch as a shadow until another
transfer. Omit the option for manual control.

Clients send new edits to the advertised owner with both `expected_revision` and `expected_owner_epoch`. The revision identifies the application state and the epoch identifies the period during which a particular region held authority. A delay can span A → B → A without changing the revision. The browser retains the epoch of the original click across reconnection. Replay an already committed request at the current owner with its original identity, operation key and payload to retrieve the recorded result. With the two commands above, each public gateway serves its own region. The caller sends edits to the endpoint for the current owner. The opt-in relay below lets the player keep using their original gateway.

This pilot uses one trusted, lockable filesystem. Keep a single live ledger and door journal with their lock files. Independent writable copies can allocate overlapping IDs. Owner validation, recorded action outcomes and the new state share the same transaction lock and atomically replaced journal. The door test exercises a static object. Actor transfer at an agreed world tick, neighbouring history and a cross-border contact are separate Q16 requirements.

### Grenelle transfer results

On 2026-12-11, two independent Paris region processes alternated ownership of door 1002 on the Grenelle bridge manifest identified above. Two continuously connected SDK readers agreed with a third, single-region control through 1,000 transfers. The final state was epoch 1001, revision 1000. The former owner rejected all 1,000 writes sent to it after transfer.

The seven-test mapped run also exercised a suspended source with 64 bytes of an old SDK request already queued in TCP, concurrent retries of the same transfer, and process loss before and after the owner decision. Both readers recovered door 1002 at B, epoch 2, revision 2. Replaying the original edit returned revision 1. In a separate startup order, A reserved through ID 1032 before its gateway connected. B created door 1034, A later adopted it, and both readers observed the same edit after transfer to A.

Run the complete SDK suite, which now also includes the gateway relay checks on Linux, with the command under “SDK check” above. To repeat the extended comparison alone, run the following from the repository root.

```sh
OSAGE_ID_TEST_MANIFEST="$manifest" OSAGE_DOOR_TRANSFERS=1000 \
  cargo test --locked -p osage-paris-server --test visit_region_ids \
    alternating_static_door_transfers_match_a_single_region -- --nocapture
```

## Projecting a shared door for local readers

On the owner host, prepare a trusted JSON object in `$stream` with
`namespace` (the ledger's array of 16 bytes), `manifest` (the 32
SHA-256 bytes of the cooked visit manifest) and `entity` (the numeric
door ID from the visit). Use a separate output path for each recipient.
Reserve the output file and its `.lock` and `.pending` siblings for this
command. The source must be a shared snapshot or shared event journal.

```sh
paris-server project-door "$door" "$stream" "$gateway_copy"
paris-server project-door "$door" "$stream" "$neighbour_copy"
```

Each invocation reads one committed state, even after all regions exit.
It prints `installed` for a new state and `unchanged` for an equal or
older delivery. Run again to catch up or retry a busy destination.
A conflicting record fails the command. Consumers deserialize the
recipient file as `door::outbox::Projection` and call `state(&stream)`
using their independently supplied stream. Distribute only the
projection to the intended reader. The private journal includes
player identifiers. Use the original panel timeline for collision.

### Keeping projections current

Run this foreground process on the trusted owner host with one to
32 recipient paths. It can start before the first door commit. The
stream binding must already exist. Use distinct local paths and keep
the journal, lock, membership and temporary files separate.

```sh
paris-server follow-door "$door" "$stream" "$gateway_copy" "$neighbour_copy"
```

The publisher checks the shared journal every 100 ms. A separate
thread per recipient retries unavailable copies every 100 ms. A
recipient may miss intermediate states. Stop the process to stop
delivery. Restart the same command to catch up after an outage.
Use the journal writer's atomic replacements. Editing a journal in
place can leave a running publisher unaware of the change.

### Serving a read-only logical door

After the first successful delivery, start the neighbour with access
to its own copy, the trusted stream, the visit content and a shared
ID ledger or source. It needs no private door journal.

```sh
paris-server --visit-manifest "$manifest" --content-url "$content" \
  --entity-id-ledger "$ledger" --visit-door-follow "$neighbour_copy" "$stream" \
  --listen 127.0.0.1:7882 --webtransport off
```

The neighbour checks the published ID against the ledger and serves
the original DoorState without accepting edits. A running neighbour
keeps its last valid state during missing, corrupt or delayed deliveries.
Before restarting, ensure its copy is current. The reader polls every
100 ms. Use a visit without a collision panel. A physical passage
requires the release history maintained in the private journal.

## Operating the door from the original gateway

Add `--visit-route-door-actions` to **both** regional start commands above. In a split gateway/region deployment, put it on each `paris-server --region-only` process. Both region processes need to run on the same Linux host under one trusted Unix user with the same socket directory and journal. Use distinct region names. The operator can transfer ownership with the same `transfer-door` command while a player stays connected to either public gateway.

The home region keeps its player session and walker and forwards the authenticated door action to the owner. Both peers check the Unix user. Socket names are derived from the canonical journal path and region name under `/tmp/osage-door-relay-<uid>`. The per-user directory must be owned by that user with mode 0700. Each region accepts up to 16 concurrent exchanges in either direction. The relay waits up to five seconds for a reply. An unavailable owner or a lost reply gives the home region an `UNKNOWN` result to deliver on its tick. Retry the original operation with its original arguments. The visit UI keeps it in the tab journal for the **Vérifier** button.

To test the application retry through an owner outage, build `paris-server`, `osage-dev-credential` and the TypeScript SDK. Run the following with a Node runtime providing WebSocket and sessionStorage. The checker creates two disposable local regions, kills B after transfer, and reconnects B while the player stays on A.

```sh
node worlds/ville-paris/visit/route/check-door-relay-retry.mjs target/debug "$manifest"
```

On the Grenelle manifest above, two identified SDK players stayed on A while ownership moved A → B → A. Both used request number 41. One received B's committed revision 2 and the other received the rejection for their stale expected revision. The observers counted walkers 1003 and 1004 on A throughout and zero player walkers on B. Each batch of six fixed inputs moved the original walker 0.140 m. In the separate lock trial, input 12 was acknowledged while the test still held the journal lock. After release the replicas agreed at B, epoch 2, revision 1. Both gateway tests passed in each of 20 consecutive runs using the same server and SDK binaries.

In the visit retry check, B was killed before the click. A delivered `UNKNOWN`; after restarting B, the same public session retried the identical 84-byte action and received revision 1 of door 1002. The ordinary Chromium route also exercised reply loss **after** a commit. Starting with B as owner, the public visit on A opened the door over WebSocket and closed it over WebTransport. After each lost receipt the test reloaded the tab and recovered the committed revision through A. To repeat that check, run the existing [browser checker](route/check-shared-live.mjs) against gateway A with both regional processes running, the served visit manifest, and `OSAGE_VISIT_RELOAD=1`.

## Cold street patrols

For an ordinary mapped walk, pass `--visit-patrol-tick 900` to place
patrols 30 seconds into their ideal timetable at startup. Supply the
total ticks since departure at 30 Hz. In manual mode zero or omission starts at the
original endpoints. The option excludes road vehicles and Passy
crossings. A contested position falls back to the original departure.
By default each startup allocates fresh passer IDs. To preserve them,
use a dedicated private file per local visit with authored patrols.
Supply the same entity ID ledger or source descriptor on every launch.

* On first deployment add `--create-visit-residents region/residents.json`.
* On restart add `--visit-residents region/residents.json` with the
  original manifest, ledger and store paths. In manual mode supply the
  new elapsed tick independently. Recovery fails if the roster is missing.

The owner keeps an exclusive lock. Back up the roster with the ledger.
A blocked patrol keeps its ID. Reordering the routes changes the
manifest and requires migration.

### Automatic patrol time

Add `--visit-resident-clock` at creation and on every restart. Omit
`--visit-patrol-tick`. The first startup defines departure. With
`--region-tick-file`, retain that same clock path and release ticks at
30 Hz. A paused clock leaves the timetable paused. Otherwise the server
uses elapsed host time including downtime. Mixing modes or changing
clock paths requires migration.

The roster rejects readings before the last startup or committed arrival correction.
Keep the coordinator monotonic across restarts. A forward jump in host
time also advances the timetable. The clock alone cannot reconstruct a detour in progress.

### Scheduled stops for individual residents

A body in the walk header's `patrols` array may include two stop
durations. Supply a pair of unsigned integer ticks at 30 Hz, in the
same order as `ends`. Omit the pair to keep the ordinary patrol.

```json
{
  "ends": [[0, -2], [1.4, -2]],
  "collision_radius_m": 0.2,
  "dwell_ticks": [12, 24]
}
```

On a clear level route this walker leaves immediately, arrives at the
second end at tick 30 and waits through tick 54. The first movement
back is visible at tick 55. The walker arrives home at tick 84, waits
through tick 96 and moves again at tick 97. Use `--visit-fixed-walk`
for reproducible substeps. With automatic patrol time a restart at
tick 42 leaves 12 ticks of waiting. The schedule belongs to the
manifest. Set it before creating the roster. For a patrol with at least one
nonzero wait and automatic time, a delayed arrival shifts the remaining
schedule for that resident. The owner saves the latest correction at
the end of the release. A restart during the wait preserves the new
departure. For substep precision use fixed walking with the shared
regional clock. The host clock records whole ticks. A crash before
the arrival is committed can lose delays on the current leg.

### Short interruptions during a detour

For fixed walking under a shared regional clock, select
`--visit-resident-checkpoints` when creating a dedicated roster and
on every restart. This option includes automatic timing. Keep
`--visit-fixed-walk`, `--region-tick-file` and the same coordinator
path. Existing manual and ordinary timed rosters retain their modes.

The region saves the active group at startup, after 30 ticks and
when saving a corrected arrival. Restart within 30 ticks of the last
save to replay up to one second of autonomous walking. A longer gap
uses the timetable and committed arrival corrections. The shorter
replay assumes the same street geometry and excludes player commands
during the gap. A synchronous save can delay a busy region.

For background saves use `--visit-resident-async` in place of
`--visit-resident-checkpoints` with a fresh dedicated roster. Keep the
same option on restart. Startup still saves synchronously. During play
the region waits if four snapshots are queued or if publishing another
tick would exceed 30 ticks since the last confirmed save. A crash can
lose pending arrival corrections. Time spent offline also counts towards
the replay limit. Choose synchronous checkpoints if an arrival must be
durable before players see it.

### WebSocket writes

For a manifest visit, `--visit-websocket-nodelay` requests immediate
TCP writes on accepted WebSocket connections. Sporting tag visits
already request this setting. Other visits keep their existing socket
defaults unless the operator supplies the flag. Small messages can
use more TCP segments. This option leaves the region link, WebTransport
and the state byte allowance unchanged. See the [district comparison](../../../knowledge/oracles/paris-district-load.md#websocket-send-timing-d-541).
