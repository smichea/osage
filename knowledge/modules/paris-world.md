---
type: Module
title: osage-world-paris
description: The Paris world — a walk on foot in Amazon Lumberyard's Bistro — its walk grid and walkers, the tiles of light coming into each walker's block, and the server that sends them as each walker's place and speed ask.
resource: https://github.com/smichea/osage/tree/main/worlds/paris/world
licence: MIT OR Apache-2.0
status: draft
tags: [paris, world, streaming, light]
generated: { by: "openai-codex/gpt-6", at: "2026-12-11T06:17:00Z" }
---

# Purpose

A small world to show a street as real as a photograph, walked on foot, where a client draws in 3D only what is around its walker and receives all else as the light coming into it (D-136), taken inside the walker's cube (D-137).

With `paris-server --visit-manifest PATH --visit-spatial-interest`, the shared visit exposes its descriptor and door globally. An admitted player anchors a three-by-three neighbourhood of 32 m cells on its authoritative walker. A headless observer without a walker still sees the shared door. An explicit entity subscription cannot follow an out-of-range Paris walker. [Spatial membership](/algorithms/spatial-membership.md)

# Concepts

- **Walk grid:** cells of a quarter metre over the street, each with the height of its ground, or none where nobody stands; made from the street's model by `tools/bistro/export.py`.
- **Block:** the 9 cubes of 3 m around the cube the walker's eyes are in, one layer: what its client traces.
- **Cube's probes (D-137):** five full spheres inside a 3 m cube at the eyes' height, the centre and 0.75 m towards each corner, seeing through the cube's block what comes into it; named `c_X_Y_Z_K`.
- **Tile (D-136, where a cube's probes are not baked):** a face of a 3 m cube on a block's outer surface, its probe at its centre looking out; the same tile for every block it bounds.
- **Light coming in:** what a probe sees — radiance and distance — sent as AV1 ([osage-hologram-stream](/modules/osage-hologram-stream.md)'s `light`).

# Architecture

`walk::Walk` reads the grid; `step` moves a walker by its stride (forward and right relative to its heading, walking or running), sliding along what stops it and never up a step higher than 0.4 m; the server moves walkers with it and each client predicts its own the same way. `tiles::Block::of(eyes)` is a walker's block and `tiles()` its 30 tiles; `tiles::way(eyes, velocity, horizon)` the cubes the walker goes through by then going straight on, its own first, `tiles::ahead(eyes, velocity, horizon)` those within a metre either side of its way too, `probe_keys(cube)` a cube's probes, and `needed_light(eyes, velocity, horizon, there)` what to send (D-139), as `Needed { way, beside }`, each the most pressing first (D-142). On its way: what each cube it goes through is drawn with — its centre's probe, at half its size where it is packed so (`half_key`; D-141), or without probes its block's tiles —, then their centres whole (packed as tiles, which a client decodes where the walker looks). Beside its way: the same of the cubes within a metre of it and of the four beside its own, then, standing (under 0.5 m/s), its own cube's four other probes, at half their size first. Over 2.5 m/s (`RUNNING`) a walker runs, and a client decodes the middle of its view alone. The server of light answers `/need` with that `Needed`, as JSON. `ParisWorld` (a world module) places joining players and agents at the street entrance when their footprint fits, takes their `paris.stroll/1` intents, steps them every tick, announces its server of light in `paris.world/1`, and tells `Walkers` where each walker is. `paris-server` loads the grid and the baked tiles, serves the world, and beside it answers `/need?walker=ID` from the walker's place and velocity in the world — not from what its client says — then sends each probe's or tile's files (a probe's `meta.json` says where it stands). `paris-tiles` lists the tiles a street needs, for the baker.

The street header can supply endpoint pairs, for example `"patrols": [[[1,1],[5,1]]]` in horizontal X/Z metres. A resident may instead carry its own horizontal collision radius in metres, for example `{"ends":[[2,3],[12,3]],"collision_radius_m":0.35}`. The replicated walker advertises a custom radius. An absent radius denotes 0.20 m, as used by legacy endpoint pairs and controlled players. The server [finds a supported route around static obstacles](/algorithms/walk-grid-routing.md) for each pair. Without the field, a grid with space for two crossing routes near the entrance gets two [autonomous passers](/algorithms/pedestrian-encounters.md). It advances them after player movement and replicates their transforms and walker appearance. Only session walkers request light tiles.

In the default schedule, admission runs between the player step and the passer step (D-233). A joining body must clear the current positions of people at the entrance and the positions assigned earlier in the same tick. Paris tries the session's preferred spiral, the start, then supported grid centres within 3.8 m of it, nearest first. When all candidates are occupied, the session receives world updates and waits in arrival order. Leaving cancels its pending admission. A map with no valid entrance can keep every player waiting indefinitely. [Server admission](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/arrivals.rs)

With `paris-server --visit-manifest FILE --content-url URL/ --visit-fixed-walk`, the region admits arrivals once and advances all controlled walkers and autonomous passers twice before replicating. Each substep uses 1/60 s of simulated time for the walk-grid collision and crowd avoidance. The second substep sees the positions and velocities from the first. Numbered inputs apply at most one queued command per substep. A producer that continuously refills a saturated history retained 46 outstanding commands and a 1.07 m gap after three seconds of recovery. The current Rust predictor drains the entire saturated history before numbering fresh input. The shared visit requires a 30 Hz region with this option. The populated-corridor driver selects the same schedule with `--fixed-walk` and checks body counts, distances and simulated time at each measured tick. [Walk schedule](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/fixed_walk.rs)

Run `cargo test -p osage-paris-server --test arrivals` to replay two observers joining a street at different times, 32 simultaneous player arrivals and a single-place entrance. With the Bistro grid installed, set `OSAGE_PARIS_WALK_DIR` to its directory and pass `-- --include-ignored` to include the exported street.

For the mapped Grenelle ground visit, `paris-server --visit-manifest FILE --content-url URL/` reads the content-addressed file emitted by `worlds/ville-paris/visit_bundle.py`. It verifies the six file digests and uses the walk grid derived from the mapped road and quay. The reliable `paris.world/1` supplies the 32-byte manifest digest. Clients resolve `manifests/<lowercase hex>.json` against the base URL in Welcome. A separate asset origin can grant the visit page read and timing access to immutable files through the HTTP host’s `--allow-content-origin` option. The static browser route can open the same pinned manifest and verify its scene files without a running region. The manifest declares the export's horizontal axes, longitude, latitude and NGF-IGN69 height datum. Publishing an ellipsoidal Earth frame needs an independently established vertical transformation. The Bistro path keeps its light port, horizon and an empty visit digest.

On the ordinary shared Grenelle route the browser discovers its walker through the SDK controller identity. An advertised walk input and pose enable 60 Hz numbered movements using the existing Rapier capsule at the region's 1.4 m/s walking speed. The browser sends the first 24 outstanding steps, holds new input when all 48 pending slots fill, resumes after the region acknowledges that whole window, and restores the authoritative feet before replaying outstanding input. The browser waits for the first controlled pose before accepting walking input. Control can arrive before the first transform. A corrected position at the current acknowledgement also resets and replays the capsule. An identical repeated position leaves it untouched. The local capsule and the region's sampled grid are distinct support models. The rendered eye retains a fading correction offset below one metre. Offline walking and the accelerated route audit use the original local route controller. The real Chromium S5 check reads the controlled entity, actual Rapier body and projected camera independently. [Browser predictor](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/prediction.js) · [Network recovery oracle](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-prediction.mjs) · [Measured bridge errors](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/prediction.md)

During WebGL context loss the ordinary ground-route browser clears held movement and suspends drawing and input. Replication continues while the canvas is unavailable. On restoration it redraws the current door and camera using the verified resident scene. A changed manifest or page departure cancels the outstanding content generation, including body reads. A returning visitor rejoins the replacement revision. The S5 runner's `--graphics` mode tests a remote edit during the loss and a cache-evicted rejoin over both transports. The separate partial-cache oracle restarts Chromium with its private HTTP cache missing just the visual response. It compares origin GETs and hashes of all five content responses, then checks the new session against the door journal. [Shared route](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/export-block.md)

The visit packager normally crops the ground grid around the route. Its optional `--full-walk-support` mode covers the declared ground colliders at the same cell spacing and phase, with a separate cache entry. This supplies the 100 m bridge course on the existing Grenelle collision mesh. The packager reuses the sampled server grid when a door colour changes. A private record beside the public store binds the verified visual, route and contact hashes and the running cooker to the grid file digests and hinge. Both public grid objects are rehashed before reuse. A changed dependency or damaged object triggers rasterization. [Grid publication](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit_bundle.py) · [Measured production costs](https://github.com/smichea/osage/blob/main/design/12-shared-visit-agent-plan.md#reusing-the-verified-walk-grid)

With `--visit-door-store FILE`, the shared-visit world replicates an ownerless `paris.door/1` component and accepts the reliable action `paris.door.set/1` from identified human players. A delegated visitor can observe the door and receives no movable avatar in this mode. The region supplies the authenticated role and persistence capability on the world action. The door records the authenticated principal, client incarnation, operation sequence, arguments and original outcome together with the new state before replying. The latest 64 results per incarnation can be replayed. An older sequence is rejected. The pilot rewrites its JSON journal on the region tick for each new authorized operation and retains each writer incarnation across restarts. This cost grows with the number of writers and incarnations. Only one server can open a store file for writing. Storage I/O errors fail the action before publication. [Door authority](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/door.rs)

Run `cargo test -p osage-paris-server --test door` to exercise lost replies, reconnect and restart, observer permissions, and a conflicting reuse of the request ID.

The optional [tag geometry plugin](/algorithms/paris-tag-history.md) records authoritative eyes, ownership and course obstacles on each completed region tick. A world action can resolve a selection against that tick for up to 200 ms.

# Interfaces

A Paris visit can reserve numeric entity IDs from the same ledger as a second visit. Its normal or spatial/fixed region uses the shared server allocator for the world descriptor, shared door and controlled walkers. Independent visits use distinct door journals. With `--door-region`, two regions can share one door journal and publish its owner epoch to readers. Each new edit carries the epoch seen by the client. The coordinator commits an ownership change only after the live destination has acknowledged the same journal position. With a durable allocator, the first start binds that journal to its canonical path, ledger namespace and replicated ID before publication. A replacement process using the same journal and ledger restores the original door ID, revision and operation results. The other entities draw fresh IDs. A previous journal without a binding keeps its historical state when its first durable ID is assigned. [Operator procedure and SDK check](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/region-ids.md)

`ParisWorld { walk, walkers, light_port, horizon, manifest_sha256, door }`, `Walkers`, `Seen`, `TICK_HZ`, `types::{STROLL, WALKER, WORLD}`, `proto::{Stroll, Walker, World}`; `walk::{Walk, Stride, WALK, RUN, EYES, RADIUS, STEP}`; `tiles::{Block, Tile, Face, Needed, CUBE, PROBES, BESIDE, STANDING, RUNNING, way, ahead, needed_light, probe_keys, half_key}`; the programs `paris-server` and `paris-tiles`.

## Fixed region pacing

A visit using `--visit-fixed-walk` executes two 60 Hz movement substeps on each 30 Hz region tick. Add `--visit-absolute-deadlines` to pace that region against a monotonic deadline. Short scheduler delays reduce the next wait. If a full period is missed, the clock rebases and resumes regular spacing. The ordinary server and the fixed region without this flag retain their previous runner. [Region cadence, CPU and suspension measurements](https://github.com/smichea/osage/blob/main/design/q14-region-interest.md#absolute-deadlines-on-the-fixed-paris-region).

# Invariants

Paris advertises `paris.walk_steps/1` for clients that send numbered fixed steps. The region admits contiguous inputs inside a bounded window, spends one 60 Hz step of simulation credit for each accepted movement and publishes its feet and sequence together in `paris.walk_pose/1`. A walker selects this mode on its first valid batch. The original `paris.stroll/1` velocity input continues to work for other walkers.

- Each step sweeps the full horizontal disc against unsupported cells, including their corners. A walker goes where it faces at its pace; walls and bollards stop it and it slides along them; the ground is smooth and a kerb a step; a grid round-trips through its files. Tested.
- A block has 30 tiles on its surface, each looking out; neighbouring blocks share most of theirs; a walker needs more ahead when it goes faster; a cube with its probes baked sends them, one without its block's tiles. Tested.

# Knowledge

The optional regional door uses a [durable ownership epoch](/algorithms/door-ownership.md).

- Decisions: D-134, D-135, D-136 (the client traces the 9 cubes around the walker and receives only the light coming into them), D-137 (that light taken by five probes inside the walker's cube).
- Its client: [osage-paris-native](/modules/paris-native.md). Its light travels with [osage-hologram-stream](/modules/osage-hologram-stream.md).

# Reuse

Any world walked on foot over a model, where clients should draw only what is near: the walk grid and the tiles do not depend on the street.

# Limits

The walk grid is a height field: one floor a cell, no stairs inside buildings, no bridges over walkers. The tiles are baked for a fixed light (Bistro's sky); a world that moves (doors, crowds, weather) needs them made again, or computed live.

The [Grenelle junction check](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-junction.py) runs the normal world patrols against the published route grid on the bridge deck, through its bend to the quay and towards the mapped junction. It reports admission, trajectories crossing a bounded gate and sustained pauses. The [measured crossing coverage](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/export-block.md#coverage-of-the-grenelle-junction-for-the-s3-crowd-trial) records the current limit of the ground bundle.

## Sporting visit

The optional sporting course exposes `paris.tag/1` on a player's controlled avatar. The stable operation key combines the server's persisted epoch, the avatar's replicated ID and the client's action sequence. The gateway supplies the player's authenticated per-world identity. A new operation checks ownership and the past view; a returning player can recover the identical outcome of a committed operation after a lost reply or a restart. A single atomic JSON replacement records the last 64 outcomes per principal, the sender's action revision and any recipient's score. Misses and blocked attempts have reliable outcomes. Configure the visit with the immutable manifest, a matching course JSON and a private journal path. [Sporting visit and reproduction](https://github.com/smichea/osage/blob/main/worlds/paris/server/sporting-visit.md) · [Historical geometry](/algorithms/paris-tag-history.md)

Sporting visits select immediate WebSocket sends through the gateway configuration. On the mapped S5 action trial this reduced the p95 excess above socket RTT from 130.91 to 26.82 ms across intervals without TCP retransmissions. The server sent about 25 more data segments per second on the acting client’s connection. [Sporting network trials](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md)
