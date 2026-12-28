---
type: Algorithm
title: Predicting encounters between walking pedestrians
description: Tests simultaneous motion on the ground plane and chooses a walkable velocity for each autonomous passer.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/passers.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, pedestrians, collision]
sources:
  - id: orca
    title: Optimal Reciprocal Collision Avoidance
    resource: https://gamma-web.iacs.umd.edu/ORCA/
  - id: crowd
    title: DetourCrowd navigation and local steering
    resource: https://recastnav.com/classdtCrowd.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T03:20:51Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Two routes can cross at the same point at different times. A walker needs to yield when both bodies would occupy that point together and keep walking when the other person will already have passed.

# Idea

In the horizontal plane, subtract one walker's velocity from the other's. The distance from their relative trajectory to the origin is the distance between their centres. Compute the minimum on the next simulation tick and again over one second.

# Method

For centre offset **d** and relative velocity **v**, the time of closest approach is −(**d** · **v**) / (**v** · **v**), clamped to the time interval. At zero relative speed use the current separation. Two discs overlap when their squared separation is below their squared combined radius. The default radius is 0.20 m. Subtract both radii from the centre distance to get the surface gap in metres. A negative gap is penetration.

The server first moves controlled walkers. In replicated ID order, each passer tries a step towards its endpoint, using the same ground-height and wall-sliding rules as player movement. If the resulting velocity clears both intervals, take that step. Otherwise try eleven headings at walking and half-walking speed, plus standing still. First maximise clearance to committed trajectories and to the starting positions of undecided walkers. Among ties prefer the step with most clearance if undecided walkers continue at their previous velocities. Cap both surface gaps at zero once the bodies clear. Remaining ties use the distance to the preferred velocity, change from the last velocity and a soft penalty when the two surfaces approach within 0.25 m over the next second. When the direct step forecasts more than one neighbour inside that comfort distance, turn the preferred velocity 45 degrees towards the walker's left for candidate scoring. A passer that has moved slower than 0.1 m/s for 0.75 s can yield for the following 0.6 s. While its direct route remains obstructed, it prefers a sideways step and can also try headings 135 degrees to either side or directly backwards. Each candidate still goes through the walk grid and reserved-space checks. A clear direct step takes priority during the manoeuvre.

Use already accepted velocities for earlier walkers. For each undecided walker, test its previous velocity over both intervals and also allow for it stopping this tick.
For more than eight participants, sort indices of the starting positions by each horizontal coordinate once per tick. Keep the greatest absolute velocity component on each axis, updating the bound after each passer decides. For the candidate velocity **v**, an upper bound on relative travel on an axis is (|v| + greatest neighbour speed on that axis) × max(tick duration, forecast duration). Binary-search each sorted axis to find neighbours whose axis separation minus that travel is at most the walker's radius plus the largest participant radius and the 0.25 m comfort margin. Scan the shorter span and check separation on the other axis. A neighbour outside either span cannot change the hard gap or the comfort penalty, even if it stops this tick. Each retained neighbour goes through the same two-body calculation. The default two-passer street uses a direct scan.

By default Paris looks for two six-metre crossing routes near the entrance. Streets can also supply endpoint pairs for the [walk-grid route search](/algorithms/walk-grid-routing.md). An ordinary passer reverses within five centimetres of its endpoint. A [scheduled stop](cold-patrol.md) uses the precise standing point and reserves the stationary disc during the wait.

On entering a yield interval, a stalled resident looks for a nearby oncoming resident. It can seek a refuge if its disc cannot move sideways by the sum of their radii on either side. Give priority to the resident that has yielded more passages, breaking ties by the lower replicated ID. Snapshot those values at the start of the tick. Exclude a resident already pulling aside. In open space the local velocity search suffices.

The yielding resident plans back towards the endpoint from which it came. Sample the retreat at intervals of at most 0.20 m, retaining bends, until a supported lateral step of the combined radii plus 0.25 m reaches a waiting place. If the original endpoint is still inside the bottleneck, follow its outward tangent on supported floor. Walk to the waiting place under the usual collision checks. Leave when the other resident crosses the mouth of the bay, turns and moves away along the intended direction, or leaves the world. Rejoin the patrol as soon as its next waypoint is visible to the swept disc. A completed retreat counts towards priority on later encounters. [Passing-place search](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/passers/refuge.rs)

A [recovered patrol](patrol-restart.md) limits its requested step before sampling. The same signal and neighbour checks still apply.

# Invariants

Swapping the two walkers leaves the predicted separation unchanged. Controlled players keep their original steps. Only the server selects a passer's motion. Its replicated walker component identifies it as a passer to clients.

# Cost

For N participants, sorting the two arrays costs O(N log N) time and O(N) memory per tick. Each candidate costs O(log N + S), where S is the smaller of the horizontal coordinate spans. Only walkers inside both spans need a closest-approach calculation. A clear straight route needs one candidate. A stalled resident in single-file traffic can additionally scan the resident list once on entering a yield interval and request one reverse route on the static grid. Sampling that route until the first bay costs one pair of lateral sweeps per 0.20 m of retreat. In a densely packed crowd, or when all participants can reach the same small area, S can still approach N.

# Failure modes

The one-second forecast assumes constant velocity. When all candidate moves overlap, the best achievable current-tick surface gap can still be negative. A passage with no accessible space to pull aside can still deadlock. The retreat search follows the route towards the original endpoint and then its tangent. A bay on a different branch can be missed. The grid stores one floor per cell. The height filter skips centres separated vertically by at least eye height. Static obstacles are handled when the route is planned. This local decision considers other walkers during a step.

# Alternatives

ORCA divides avoidance responsibility between agents and solves velocity constraints.[^orca] DetourCrowd combines local steering with navigation corridors.[^crowd] Paris tests a finite set of velocities that its walk grid can execute.

# Oracle

Run `cargo test -p osage-world-paris passers`. Single-file replays check complete outward and return journeys on a straight passage and one with a bend, a start inside the passage, and a narrow strip with no bay. Every movement is checked for swept terrain support, speed and continuous pair separation. A 64-person plaza replay starts each walker on a five-metre circle and sends it to the opposite point. Every pair must clear the diameter throughout each tick and everyone must reach both ends within thirty seconds. A second plaza offsets the 64 destinations around an ellipse so that walkers can block each other close to their endpoints. It must meet the same clearance and return requirements. A mixed-radius street replay follows each body to its own supported passage and back, in both spawn orders. Another replay checks patrol starts and player admission next to a large resident. The indexed search is checked against every participant for a 60-person field with four body sizes, including later decisions after a faster velocity is accepted and a tick longer than the forecast. The check compares the collision gap and the distance range used by the comfort penalty. Six pairs of straight trajectories cover head-on motion, simultaneous and staggered crossings, parallel travel and a lateral offset. Two route replays also measure continuous separation between server ticks and count visits to both endpoints. A stationary player and a grid too small to contain a crossing are separate controls. With the exported Bistro street installed, set `OSAGE_PARIS_WALK_DIR` to the directory containing `walk.json` and `walk.bin` and run `cargo test -p osage-world-paris two_passers_in_the_installed_street -- --ignored`.

For that street replay, set `OSAGE_ENCOUNTER_CSV` to a file path to record both centres, their current horizontal velocities in metres per second and the one-second overlap prediction for every tick. This records the velocities actually chosen. Each walker can change course on the following tick.

# Reuse

The closest-approach calculation applies to any two constant-velocity discs. A different world can supply its own footprint, traversability rules and preferred velocities.

[^orca]: [Optimal Reciprocal Collision Avoidance](https://gamma-web.iacs.umd.edu/ORCA/), University of North Carolina.
[^crowd]: [DetourCrowd class reference](https://recastnav.com/classdtCrowd.html), Recast Navigation.

## Which Grenelle actors reach a reader?

The district preflight runs a public, observer-only WebSocket SDK session against a fixed-walk Paris region built from each hash-verified visit. It reconstructs the earlier quay cohort from its source manifest, route endpoints and S3 receipt. For every admitted passer it records the public ID, appearance seed, content reference and displacement between applied transform samples. A reliable time-sync echo closes a three-second sample. An unknown public entity, missing patrol, repeated appearance seed or stationary passer fails this fixture. The archived crossing receipt supplies the separate, longer traversal result. [Preflight](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-district-population.py) · [Live SDK reader](https://github.com/smichea/osage/blob/main/worlds/paris/server/examples/district_population.rs)

| Visit (SHA-256 prefix) | Declared patrols | Moving public passers | Other public entities | Vehicle / animal actors |
| --- | ---: | ---: | --- | ---: |
| S4 bridge, `27dcb01d` | 0 | 0 | world, door | 0 / 0 |
| Bridge-to-quay control, `2e338cb7` from `c255457c` | 32 | 32 | world, door | 0 / 0 |

The quay receipt records 32 crossings on its supported control route. The mapped junction admitted zero. All 32 replicated walkers carry `osage:builtin/avatar` and distinct `paris.walker/1.look` seeds. The Paris native client uses that seed to select an `osage_humans::Human` and applies remote poses. The two installed Quaternius body files each contain three meshes and one skin. Their animation library contains 43 clips including walk and jog. The preflight verifies these glTFs, their referenced buffers and images against the two CC0 source archives in the asset manifest. The sporting page currently draws its displayed players with capsule geometry. The public quay visit can now add the separately admitted autonomous walkers from its optional human model catalogue (below). [Native walker binding](https://github.com/smichea/osage/blob/main/worlds/paris/native/src/net.rs) · [Sporting page](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/tag-view.js)

The moving bonnet and articulated quadruped fixtures exercise contact physics separately. Neither supplies a model, district route or replicated actor for these visits. The S3 target still requires 128 pedestrian, 32 vehicle and 12 animal actors, with 32 pedestrians and eight vehicles passing the mapped junction. [S3 scene](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md) · [Bonnet fixture](https://github.com/smichea/osage/blob/main/worlds/ville-paris/fixtures/bonnet.json) · [Quadruped fixture](https://github.com/smichea/osage/blob/main/tools/object-convert/fixtures/make_quadruped.py)

```sh
cargo build --offline -p osage-paris-server --example district_population
python3 worlds/ville-paris/check-district-population.py \
  target/debug/examples/district_population "$SPORT_MANIFEST" "$CONTROL_SOURCE_MANIFEST" \
  "$JUNCTION_RECEIPT" assets > district-population.json
```

### Rendering the admitted cohort in the connected visit

`bundle_district_walkers.py` extends the verified source manifest with a `districtWalkers` catalogue. The original six city objects, authored patrols and collision grid retain their original digests. The derived manifest pins the Quaternius source, licence, archive digests and all mesh, texture, buffer and motion bytes served to the page. Cooking requires the local source archives and their installed derivatives. The cook verifies both and performs no downloads. The two control bundles receive the same asset references. [Catalogue builder](https://github.com/smichea/osage/blob/main/worlds/ville-paris/bundle_district_walkers.py)

Both catalogue variants [validate the archived skins](../modules/paris-walker-skin.md) and check the hair bindings against both bodies before publishing the manifest.

The browser subscribes only when the optional role exists. The first admitted `paris.walker/1` with `passer_by=true` and a transform opens the catalogue. Its unsigned 64-bit appearance seed selects body, skin tone, hairstyle, shirt colour and animation phase by the native rule. Walkers share pose-independent models, clips, textures and materials. Each actor owns a skeleton and animation mixer. The native body's skinned vertices carry outfit colours according to their dominant joints. The browser's fabric shader uses the source mesh, whereas the native renderer additionally smooths and offsets its fabric surface. The browser applies authoritative translation and rotation and advances idle, walk or jog clips from timed horizontal displacement. An older snapshot preserves the latest timed motion sample. After 100 ms without another timed sample, presentation returns to idle. Leaving scope or disconnecting removes the actor and releases its skeleton. A late model result is accepted only for the same admission. The experimental `far-20hz-offscreen` route mode also accumulates animation time while a passer's conservative 1.25 m silhouette sphere is outside the camera frustum; the next visible draw evaluates the accumulated pose. It does not affect player rigs or audio. [Page renderer](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/district-walkers.js) · [Scope, lifecycle and pose replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-passer-detail.mjs)

The optional [district motion probe](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#shorter-idle-refresh-and-district-motion) records a submitted rig once per drawing frame using the first skinned mesh callback. It checks the root against the timed transform and uses the original local receipt clock. Unloaded actors produce no draw sample. A submission does not establish pixel visibility.

The visit adds one shared, instanced contact-shadow draw for visible server passers within 35 m. The server constrains passers to the walk grid. At the [Passy crossing](passy-stance.md), passers use up to two slope-aligned instances on the avenue during approach, waiting and restart. On ordinary terrain the visitor uses the replicated foot height for passers only. On the island stairs, [fitted district actors](cygnes-legs.md) including controlled players share the batch, using up to two footprints per actor at the drawn tread heights. Its soft radial vertex-alpha bands need no texture or per-actor resource; the 128-instance capacity bounds the batch. The ordinary footprint sits 6 mm above the authoritative foot translation, with depth testing on and depth writes off. The audit URL can hide it with `walker-shadows=off`; `routeAudit.contactShadows` and `routeAudit.freezeWalkers` switch it and freeze the same replicated roots and animation pose for a matched image comparison. Scope abort removes the batch and disposes its instance buffer, shared geometry and material. When hidden, the render loop skips matrix generation and upload.

In the local 32-passer SwiftShader audit, the frozen 1280 × 720 before/after pair changed 26,405 pixels. Three's render-call counter increased from 138 to 139 and submitted triangles increased by 1,536, exactly 48 per visible passer. This is a draw and image check, not a physical-GPU frame-rate measurement. The captures and receipt are in `bench/out/agent-roadmap/pedestrian-contact-shadows`.

The local WebSocket oracle starts Chromium with SwiftShader and a Paris server with public interest. It checks two independently sampled SDK positions and calf joint rotations, records the IDs of skinned primitives submitted by Three.js and compares framebuffer pixels with the walkers present and temporarily hidden at the same camera position. The empty control with a catalogue and the historical empty manifest both issue zero model requests. On the recorded lap, all 32 IDs moved and articulated a calf, all 32 reached the renderer, and there were 533,869 submitted triangles. Removing the group changed 4,156 framebuffer pixels at the sampled view. The page requested 30 distinct catalogue/model resources once each. This validates the 32 bridge-to-quay patrols. It does not measure district vehicle or animal rendering, junction crossings, real GPU throughput, or S5 interpolation. [Browser oracle](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-district-walker-view.py)

```sh
python3 worlds/ville-paris/bundle_district_walkers.py "$QUAY_MANIFEST" assets "$STORE"
node worlds/ville-paris/visit/route/check-passer-scope.mjs
python3 worlds/ville-paris/check-district-walker-view.py "$BUILT_OSAGE" "$QUAY_MANIFEST" "$SPORT_MANIFEST" "$OUTPUT"
```


Add `--normal-page` to exercise the normal connected route with a real click on the join form, its production animation loop and a 1280 × 720 canvas. The probe observes the application's Three.js renderer and records post-render callbacks on each ID's skinned meshes. In the recorded quay visit, all 32 root positions and calf rotations changed and all 32 IDs submitted geometry. The scene submitted 199 draws and 545,680 triangles in each of six sampled frames. The empty catalogue and the legacy manifest both drew zero pedestrians and requested zero pedestrian assets. These captures exercise visible motion and resource selection on SwiftShader. Performance qualification on the reference GPU is open. [Normal route capture](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-district-live.mjs)

In a shared visit with a district avatar catalogue, another player's replicated Walker supplies the appearance seed and its Transform places the feet. A Controller with a different per-world identity selects the remote player. Each client keeps its own body out of the first-person camera and releases remote bodies on scope exit or disconnect. Player and passer rigs share assets and animation, and their populations are counted separately. Sporting visits draw players from their game display frames. [Visit replica](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/shared.js)

### Measuring skinned geometry at distance

`bundle_district_walkers.py --lod` offers an optional second triangle list for each primitive of the two bodies and five hairstyles. On the qualified quay, cooking with the flag produced manifest `6bd693ba`; omitting it reproduced the historical `40017c26` digest. All seven lists together occupy 191,076 bytes (little-endian u32). Their indices address the original vertices. The geometry therefore shares its positions, normals, UVs, joint indices, weights and fabric attributes with the full model. The material and animation come from the same verified CC0 source assets. The catalogue's optional `lod.proof` identifies the input hashes, simplifier version and per-primitive results. [Cook and quality control](https://github.com/smichea/osage/blob/main/worlds/ville-paris/cluster-walker-lod.mjs)

The offline cook uses the installed meshoptimizer 1.1.1 edge-collapse simplifier. Its error metric incorporates normals, UVs and how the weighted vertices move in three sampled gait poses. It locks open and non-manifold edges within each original material primitive, including boundaries between discontinuous UVs. If an edge collapse changes an incidence, the cook pins its original neighbours and retries. The result must have exactly the original open and non-manifold edges, component count and Euler characteristic. The male body drops from 14,318 to 4,354 triangles and the female body from 15,060 to 4,576. The short hairstyles drop from 830 to 248 triangles and the parted style from 1,301 to 391. The long hair and buns have many open boundaries, so 2,866 of 2,906 and 3,240 of 3,284 triangles remain.

At draw time, camera-space depth and the vertical focal length project the catalogue's 25 mm error budget into framebuffer pixels. The renderer can select coarse at one pixel and restores full at 1.5 pixels. Each admitted root, material and mixer persists across the switch. The largest simplifier-reported error on this fixture was 4.77 mm. That metric is distinct from the sampled silhouette differences. [Two-rig and historical-catalogue control](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-passer-detail.mjs)

The cook projects both surfaces at 100 pixels per metre in four azimuths. Each primitive is sampled in its bind pose and at three phases apiece of idle, walk and jog. All 440 paired masks passed. Of 447,773 full-model foreground samples, the symmetric difference of the masks contained 7,571 pixels. Every differing pixel had a foreground pixel from the other mask within √5 pixels. A deliberate cut removing half of a square fails this check. These are opaque double-sided silhouettes for the sampled poses, projections and grid. Shading, self-occlusion, other poses and camera cuts require the separate browser comparison.

```sh
python3 worlds/ville-paris/bundle_district_walkers.py --lod "$QUAY_MANIFEST" assets "$STORE"
node worlds/ville-paris/visit/route/check-passer-detail.mjs "$LOD_MANIFEST"
```


### The live 32-pedestrian comparison on Grenelle

Four ordinary page visits used the same client, 720p camera, real SDK cohort and Paris server. Each visit completed 40 timed draws on SwiftShader, with one timer query per draw. The full catalogue and the catalogue with reduced indices alternated in full / reduced / reduced / full order. Each draw submitted all 32 actors. Their triangle count fell from 533,869 to 194,015 (63.7%). The scene kept 199 draw calls. Every actor moved in every trial. [Frame capture](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-district-live.mjs) · [Independent replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/compare-district-lod.py)

| Catalogue | Scene triangles per frame | Frame interval p95 (ms) | SwiftShader query p95 (ms) | Resolved queries |
|---|---:|---:|---:|---:|
| Full 1 | 545,680 | 1,447.8 | 1,438.7 | 38/40 |
| Reduced 1 | 205,826 | 763.4 | 648.9 | 40/40 |
| Reduced 2 | 205,826 | 718.5 | 634.9 | 40/40 |
| Full 2 | 545,680 | 2,283.0 | 2,263.8 | 38/40 |

The two late queries in each full run were still outstanding at the two-second deadline. Percentiles use the resolved samples. These results on a shared software renderer leave the reference laptop's frame budget open.

A separate render replay kept the camera, pose, lights and district occluders fixed while it drew the live reduced cohort twice with its two sets of indices. A third draw with that cohort hidden identified the foreground. Across four image pairs the foreground intersection over union was 98.7–99.0%, and the mean absolute colour difference was 3.75–4.56 on the 0–255 scale across the foreground union. There was one extra silhouette pixel without a full-model neighbour within one pixel on either axis. The four pairs covered two phases at the bridge entrance, a narrowed field of view in the switching band, and a 15 m advance on the mapped road. During a field-of-view round trip the sampled actor kept the same ID, location, root and leg bone. At estimated errors of 0.75, 1.25, 1.75, 1.25 and 0.75 pixels it selected reduced, reduced, full, full and reduced. [Pose-matched images](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-district-lod-pixels.mjs)

Run `python3 worlds/ville-paris/check-district-lod.py MANIFEST BUILT_ROOT OUTPUT` in the four-cell order above, then `python3 worlds/ville-paris/compare-district-lod.py ROOT`. For the pixel replay use `--mode pixels` with the reduced catalogue. The raw campaign is in `bench/out/agent-roadmap/district-lod-comparison`. The SHA-256 of `frames.json` is `c3b37554a01ace8b0a68771b25cc7e86ed79c6638a3e617eca1a28730745bf8d`. The digest of `images-final/page.json` is `5849e9ba616e2a6ae295efef5e04e90aa7dd0b573ac65979135a6be7543b71c1`.

### Counting the 199 WebGL submissions

Run `python3 worlds/ville-paris/check-district-lod.py MANIFEST BUILT_ROOT OUTPUT --mode draws`, then `python3 worlds/ville-paris/compare-district-lod.py OUTPUT --cell`. A fresh visit uses the ordinary 720p entrance camera and 32 live SDK actors. The probe attributes changes in the renderer's draw and triangle counters to each actual `renderBufferDirect` call. A source records its mesh path, actor, geometry, material, face and group. The counters must sum to the scene totals on every recorded frame. Per-actor triangle estimates from mesh callbacks provide a separate check. The camera's sky colour is a framebuffer clear.

Both catalogues issued 128 pedestrian calls and 71 scene calls in all 40 captured frames per catalogue. Pedestrian triangles fell from 533,869 to 194,015 with reduced indices. The four surfaces on each person were the body, eyes, eyebrows and hair. With reduced indices the bodies accounted for 121,898 triangles, eyes 9,216, eyebrows 11,988 and hairstyles 50,913. The remaining scene accounted for 11,811 triangles. All 32 actors moved, animated and submitted geometry.

The entrance camera saw 31 building meshes named `colliderBATIMENT…`. These submitted 2,064 triangles through 31 distinct geometries and the same opaque, front-sided material. The render mesh names also serve as identifiers in the content pipeline. An experiment can batch this group on the display side while retaining the authored collision geometry. Measure the actual calls and triangles from the entrance and an occluded street camera, compare images at matching poses, and check unchanged walking contacts. The receipts and per-submission source tables are under `bench/out/agent-roadmap/district-draw-census/`. This census used SwiftShader and includes the probe's CPU overhead. The reference device's frame-time budget remains open.

### Spatial building batches on the occupied quay

The normal route page uses individual building meshes by default. Select `building-batches=48` or `building-batches=64` to group direct siblings by the world XZ cell containing each mesh centre. The earlier `building-batches=spatial` selects 64 m. Each group uses one opaque, front-sided standard material, render order and layer mask. The geometry copies keep the source triangle order within each mesh, bake the child transform into parent space and recalculate the batch bounds. The renderer culls each batch as one object. A visible member can therefore bring additional triangles into the submitted frame. Static singletons, multi-material groups, transformed meshes with reversed winding, transparent surfaces and animated scenes retain their ordinary rendering path. [Eligibility and grouping](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/building-batches.js)

Every original GLB node remains addressable by its original name and IGN source ID. The visible aggregate skips picking, so the original geometry identifies the building under a ray. A visit abort releases the merged geometry and restores the original visibility. The Rapier walker still builds its shapes from the digest-verified contact role. The node test compares transformed positions, checks disposal and runs the option on the separate 2,088-node historical bridge with no qualifying buildings. [Lifecycle and compatibility test](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-building-batches.mjs)

Run `node --test worlds/ville-paris/visit/route/check-building-batches.mjs` and `python3 worlds/ville-paris/check-district-lod.py MANIFEST BUILT_ROOT OUTPUT --mode building-batches`. The paired oracle originally joined two ordinary WebSocket visits in a local network namespace. Its expanded comparison below joins all three configurations. Both use the full manifest and production walker. The optional page renders each fixed camera synchronously twice with the same actor, animation, lighting and camera state, enabling only one representation at a time. The oracle compares every RGBA pixel and checks each actual draw and triangle against the renderer counters. Its second camera stands at the end of the mapped quay route and aims at a building selected from a front-facing, eye-height slice of the original contact mesh. [Paired camera and walking oracle](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-building-batch-view.mjs)

On district manifest `40017c2673411b9716d0c4efe0e64e04ebb4efb0d2c9a6068c610d4350ed2bd4`, 29 of the 31 eligible building meshes formed eight batches of 2–7 members. Two were singletons. The source inventory retained all 39 IGN building IDs, including the multi-material buildings and footprint visuals. The optional module loaded only on the enabled visit. Chromium 155.0.8059.84 and SwiftShader produced the following 1,280 × 720 draws, with the full-detail pedestrian catalogue.

| Camera | Total calls, original → batched | Building calls | Total triangles, both | Building triangles, both | Visible pedestrian IDs, both | Changed RGBA pixels |
|---|---:|---:|---:|---:|---:|---:|
| Bridge entrance | 199 → 178 | 31 → 10 | 545,680 | 2,064 | 32 | 0 / 921,600 |
| Quay facing the street façade | 66 → 45 | 30 → 9 | 10,951 | 1,896 | 0 | 0 / 921,600 |

Both pages' original building inventory matched. With or without batching, the walker reached the final quay station within 2 mm horizontally and stayed grounded for all 3,399 inputs across the bridge and quay. The street centre ray hit original building `BATIMENT0000000241922884` at 23.3731 m. A separate capsule started 0.42 m from this wall, outside the mapped walkable support. Its 14 inward sweeps stopped at a final horizontal distance of 0.3024 m. The two runs produced identical positions, ground flags and support IDs on both paths (SHA-256 `55b4a1589393bc7149b0466000b135236e4c46a83a7598e216aed1e25a33f92f`). The paired PNGs and per-draw receipt live in `bench/out/agent-roadmap/district-building-batches/paired/`; `building-batches.json` hashes to `8b77c08336a0e59c59c0f93e0b9deefba8a2fd7bebc151f4a3b558041dd74b0a`. This measures draw submissions for two fixed views. Frame time on the target device, other camera positions and a fully populated S3 district remain open.

#### Culling along the mapped route

Run `node worlds/ville-paris/visit/route/check-building-frusta.mjs MANIFEST PAIRED_BUILDING_BATCHES_JSON OUTPUT_JSON`. The Node replay verifies all asset digests and reproduces the route foot positions and supports from the paired browser receipt. At both measured cameras the replay must reproduce the names of all submitted building meshes and their draw and triangle counts in both representations. At each of the 3,399 movement steps it then places the eye 1.65 m above the foot and evaluates four headings relative to the current authored route segment, using the visit's 64° vertical field of view, 16:9 aspect, 0.03 rad pitch and 0.1–900 m clip planes. Three.js r187 tests each mesh's transformed bounding sphere against the same projection–view frustum as its WebGL renderer. The counts below predict submitted primitives for the 31 original single-material building meshes and their replacements. They exclude the rest of the scene, pixel coverage, depth rejection and GPU time. [Offline frustum replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-building-frusta.mjs)

| Heading | Additional triangles, median / p95 / worst | Calls saved, min / median / max | Steps with extra triangles | Steps with an extra call |
|---|---:|---:|---:|---:|
| Forward | 0 / 432 / 708 | 0 / 21 / 21 | 1,580 | 0 |
| Right | 104 / 340 / 340 | −1 / 1 / 21 | 3,303 | 609 |
| Backward | 92 / 424 / 500 | −1 / 0 / 8 | 1,740 | 524 |
| Left | 292 / 708 / 708 | −1 / 2 / 6 | 2,777 | 780 |

At 88.8525 m, the forward frustum accepted three individual buildings totaling 428 triangles. The batched scene submitted one singleton and two batches, totaling 1,136 triangles and including eight extra source buildings. Across all four headings, 1,250 of the 13,596 poses admitted a batch even though all individual buildings fell outside the frustum. Two independent replays produced the same `route-frusta.json` (SHA-256 `a8e1e23d133696571aabb5a8bf4ac8fb18cb6bff627a449222fc77fbb920c9d2`) in `bench/out/agent-roadmap/district-building-batches/`. The results support keeping the 64 m option experimental while comparing smaller cells or finer batch culling at the worst forward and lateral poses.

#### Choosing a cell size for the next browser trial

Pass a fourth output path to the frustum replay to compare 16, 32, 48 and 64 m using the same merger, cell origin, GLB and every camera pose above. The original `spatial` opt-in uses 64 m. Each heading has 3,399 equally weighted samples. Call means below are for the 31 individual building primitives and their replacements. Triangle percentiles use the per-pose difference from individually culled meshes, pooled across all four headings.

| Cell size | Mean calls forward / right / backward / left | Total calls across 13,596 poses | Poses with one extra call | Extra triangles p95 / worst | Largest group sphere radius / its largest member radius |
|---|---|---:|---:|---:|---:|
| 16 m (all singletons) | 20.63 / 12.69 / 3.06 / 3.74 | 136,355 | 0 | 0 / 0 | — |
| 32 m | 12.83 / 8.00 / 2.08 / 3.10 | 88,377 | 287 | 240 / 308 | 1.35 |
| 48 m | 8.68 / 5.70 / 1.83 / 2.17 | 62,490 | 287 | 312 / 532 | 1.65 |
| 64 m | 6.98 / 4.90 / 1.80 / 2.17 | 53,872 | 1,913 | 432 / 708 | 1.81 |

All four lie on the trade-off between total calls and worst triangle increase. The 48 m candidate retains 89.6% of the 64 m draw savings over ungrouped meshes. Like 32 m, it adds a call on 156 rightward and 131 backward poses, with none forward or leftward. Across the four sizes the largest call penalty on one pose was one. The 48 m worst triangle increase occurs looking backward after 81.235 m (step 2,954): 708 → 1,240 triangles and 9 → 6 calls. This pose was selected for the next browser trial alongside the entrance and façade. The offline comparison used the two measured 64 m pixel pairs as anchors. All four size comparisons above are geometry predictions. The replay reproduces the complete 64 m control byte-for-byte and saves individual group radii, per-heading percentiles and the first worst pose in `cell-sweep.json` (SHA-256 `b43d81b16c7359cd31527a08d14e7c26d565cf14ba85f85d4989f54f811909ae`). [Cell-size comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/building-cell-sweep.mjs)

#### Three matched WebGL poses with 48 m and 64 m cells

The `--mode building-batches` browser oracle joins the ordinary page separately with individual buildings, the historical 64 m option and the new 48 m option. In the 48 m visit, it also builds a 64 m layout using the production merger, checks its memberships and submissions against the independent 64 m admission, then renders all three layouts synchronously. All share the same interpolated actors, bones, materials and light for each image triplet. Switching affects building draws only. The backward camera gets its eye from the production Rapier controller after the 2,954th numbered replay step and looks back along route segment nine. This places it at (103.6303, 1.6651, 96.9085) m, after 81.235 m of commanded travel. [Browser oracle](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-building-batch-view.mjs)

| Camera | All draw calls, individual / 48 m / 64 m | Building draw calls | All triangles | Building triangles | Submitted pedestrian IDs |
|---|---:|---:|---:|---:|---:|
| Bridge entrance | 199 / 181 / 178 | 31 / 13 / 10 | 545,680 in each | 2,064 in each | 32 |
| Quay facing the street façade | 66 / 48 / 45 | 30 / 12 / 9 | 10,951 in each | 1,896 in each | 0 |
| Backward at 81.235 m | 157 / 154 / 153 | 9 / 6 / 5 | 541,004 / 541,536 / 541,476 | 708 / 1,240 / 1,180 | 32 |

All three 1,280 × 720 triplets matched pixel-for-pixel on SwiftShader. At this particular rear pose 48 m submitted 60 more triangles and one more draw than 64 m. Each page retained all 39 authored building IDs and reproduced the same 3,399 supported walking steps and 14 sweeps against `BATIMENT0000000241922884`, ending 0.3024 m from the wall. The per-object accounting and PNGs are under `bench/out/agent-roadmap/district-building-48/browser/`; `building-batches.json` hashes to `87e6237b30eb8e3c54f485b5e2600353a3be611fe070af2c425400515b1fdf2b`. These counts characterize submissions on the tested views. Timing on the reference hardware remains open.

A second trial chose its two camera poses from the offline route before launching its single Chromium visit. Pass an extra `SELECTED_POSES_JSON` after the two output paths to `check-building-frusta.mjs`, then pass that file to `check-district-lod.py … --mode building-batches --building-poses SELECTED_POSES_JSON`. The first selection takes the earliest step where every individual mesh and 48 m group fails the frustum test but a single 64 m group survives. The second maximises extra triangles at 48 m over 64 m among poses where 48 m also takes more draws. Both poses use the browser walker's replayed eye, checked against the preregistration. Each render counter below matched the prediction in `district-building-48/preselected.json` (SHA-256 `37e6383f0e8902a36e94520b6cac1ccf3aa2438756ddf92de40ada012f9a717f`).

| Camera | Building calls, individual / 48 m / 64 m | Building triangles | All calls | All triangles | Submitted pedestrian IDs |
|---|---:|---:|---:|---:|---:|
| Rightward, step 1 (0.0275 m) | 0 / 0 / 1 | 0 / 0 / 144 | 11 / 11 / 12 | 6,366 / 6,366 / 6,510 | 0 |
| Backward, step 2,709 (74.4975 m) | 13 / 7 / 5 | 1,180 / 1,292 / 1,180 | 112 / 106 / 104 | 362,462 / 362,574 / 362,462 | 22 |

The additional 64 m submission on the rightward view was the batch rooted at `BATIMENT0000000241922875`, also containing `BATIMENT0000000241922956` and `BATIMENT0000000241923032`. On the backward view 48 m cost two extra draws and 112 extra triangles relative to 64 m. Both 720p image triplets were identical. Full per-object measurements and six PNGs accompany `district-building-48/crossovers/selected-webgl.json` (SHA-256 `f5b8277b268e9d1aa5289f452bf78cfaa00340a83e7827299ee264f6f5c362bc`).

The consecutive native Kart T2 software control compared the frozen renderer at the earlier `26a66be` baseline with the run started at `f172b36`. All four 109 × 61 images (frames 16, 49, 82 and 115) matched exactly, and both race states hashed to `4762d0137aade423`. The 1,789 available content files matched the reference inventory; the same 12 entries lacked local files in both runs. The replay used the Chromium SwiftShader Vulkan driver, 128 × 72 output, 132 frames and 120 warm-up frames. It paused during warm-up for the network campaign and exited normally. Kart exercises a separate native scene. The measurements of the district grouping itself are the WebGL draws and image triplets above. The comparison receipt is `bench/out/agent-roadmap/district-building-48/kart/comparison.json` (SHA-256 `ded4747f319254d5a1e3358ebaea82a4bbb15a6d88d7b36f98677037f40b2675`).

The [moving operator trial](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#moving-operator-on-the-street) uses separate foreground browsers and ordinary movement commands. Restrict the remote measurement to the operator's actor. Match submitted positions to regional steps and include repeated positions when measuring presentation error. Only changed translations with advancing ticks contribute to receipt latency. A local camera reserve failure still invalidates the combined restart comparison.

The [distant animation replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/sport.md#experimental-distant-passer-skeleton-cadence)
compares a passer against a player with the same motion history.
After deferred frames, a speed change within one clip uses a single
mixer update. Weight playback scales by the elapsed time at each
speed and restore the current scale afterwards. The next speed
change always evaluates immediately, so the pending interval has
one scale. On a clip switch after a deferral, stop the old action
and advance the empty mixer clock by the pending time before
starting the new action. Without pending time, start the incoming
action before stopping the outgoing one. Shared joint bindings
then remain active across the switch. No mixer update occurs
between activation and stop for passers. Player rigs evaluate every draw.
For remote players with [regional footfalls](replicated-footfalls.md)
a walk-to-run or run-to-walk switch evaluates both actions for up
to 200 ms using shared step progress.

The district scope uses the draw clock for receipt timestamps too.
In the rig replay, motion without a refresh remains active at 100 ms
and expires by 116 ms. A second sequence renews motion at 96 and
156 ms. Check every joint against a player evaluated on each frame
and count quaternion writes during the transition to walking.

The optional [shared interval player](/algorithms/shared-clip-interval.md)
binds only passer rigs. A failed binding keeps the original mixer.
The same scheduler supplies elapsed time and scale in both paths.
On a direct evaluation, advance the empty mixer clock by unscaled
elapsed time and the joint player by scaled time. During replay,
compare evaluation deltas from the end of asynchronous loading.
After successful binding the walker can [detach unused hair
bones](/algorithms/rebound-hair.md) from the private clone.
