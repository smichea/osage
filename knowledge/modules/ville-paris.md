---
type: Module
title: Ville-Paris
description: An independent city experiment. A portable scene and three fixed-tick drops tie each picture to a camera pose and each landing to its drawn surface.
resource: https://github.com/smichea/osage/tree/main/worlds/ville-paris
licence: MIT OR Apache-2.0
status: draft
tags: [paris, world, replay, physics]
generated: { by: "OpenAI/Codex", at: "2026-12-16T11:46:38Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Reproduce a descent onto either deck of Pont de Bir-Hakeim or onto a roof on the Grenelle side. A second implementation can take the same files and compare the impact tick, the camera and the picture.

# Concepts

One glTF 2.0 binary holds geometry, transforms, material colours and support names. A separate JSON file specifies initial foot position and velocity in metres and metres per second, gravity, terminal speed, camera keys, vertical field of view, resolution and expected surface ID. Positive Y points up. Positive X crosses the bridge from Passy towards Grenelle, negative Z points upstream.

# Architecture

The native client and the CPU runner decode the same GLB. A node named `support/ID` contributes a rectangular horizontal landing surface. The reader checks the two upper triangles, their four corners and their shared diagonal. For a hipped roof this recovers the smaller, flat summit. Bevy instances the meshes and draws them through [osage-render](/modules/osage-render.md). Beyond 200 m from a building’s bounding sphere, the window mesh keeps the outward face of each pane with its original colour, normal and position. The close mesh has six faces per pane. The window opening and roof geometry stay fixed.

In the point control, every simulation tick applies gravity to the vertical velocity, clamps the fall speed and integrates the foot. The solver sweeps the entire segment against the candidate surfaces and keeps the earliest crossing. Equal fractions use stable surface IDs. The foot stops at the interpolated point of impact. The viewer places a capsule with a 0.28 m radius and a 1.2 m straight section, centred 0.88 m above the foot. The directional sun points from (−480, 730, 350) towards the origin. The native client uses a 32 m horizontal grid to select nearby surfaces. The bench also runs an exhaustive scan.

The district accepts the human mannequin and imported rigid actors. Each limb can reserve a physical page and excite the shared material voice on contact. [Articulated district terrain](/algorithms/paged-ragdolls.md)

The rigid paths use the full triangles on each tagged node, including slopes and sides. A node named `collider/ID` can add arbitrary solid faces. Rapier or Jolt advances the actor and any dynamic box on the CPU. Bevy places each visible segment at its solved centre and orientation. The human has 15 parts joined at 14 anchors and a total mass of 75 kg. Joint landmarks come from the project's open Quaternius skeleton. The mass distribution, capsule dimensions and joint limits are authored inputs. [Dynamics module](/modules/osage-dynamics.md) · [Quaternius base characters](https://quaternius.itch.io/universal-base-characters)

The viewer selects visual levels with a geometric error bound when the object supplies one. The inspector’s repeatable `--detail-view EYE TARGET FOV_DEG HEIGHT_PX` samples this selection in sequence. [Projected mesh error](/algorithms/projected-mesh-error.md)

Each draw primitive carries its glTF alpha mode, cutoff and side setting. The complete scene and tiled views apply them to the material on that placement. A masked fragment draws when its combined vertex and base alpha reaches the cutoff. An opaque closed building box may hide its neighbour. A translucent placement or a mesh with holes keeps the neighbour eligible to draw. The viewer also accepts PNG and JPEG base colours on UV set zero. Its texture inspector reads the full set of model levels and reports the image passed to the GPU for each primitive. [Mipmaps for masked surfaces](/algorithms/cutout-mipmaps.md)

The offscreen test uses seven materials or face configurations and compares the final RGB across three render paths. Its inputs have solid base colours and optional vertex colours. [Vulkan test](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-alpha.py) · [glTF material specification](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html)

The rigid replay can time a window of public physics steps with `--time-physics-from TICK`. It warms the world up to the selected tick, then reports durations and contact counts for the remaining steps. [Timing the sleeping pedestrian](/oracles/pedestrian-impact.md)

The viewer follows the GLB object tree when placing static geometry. The headless inspector identifies the model path in each geometry channel. `--predict-impact` returns that path with the first instant of a geometric capsule contact. [Object profile](/modules/osage-objects.md) · [Ballistic impact](/algorithms/ballistic-impact.md)

The optional [hosted descent](/modules/grenelle-descent.md) runs the same resident Rust capsule in WebAssembly and displays the recorded camera keys over the mapped scene. The visit cooker binds the original native replay bytes to the same manifest as the contact mesh.

# Interfaces

The district crop uses a 2,000 m square in Lambert-93, centred at the mean of the four projected bridge corners. Run `python3 worlds/ville-paris/pilot_crop.py --geojson pilot.geojson` to export its boundary and the four historical IGN request windows. The S1 oracle transforms all 1,600 grid centres into the published GLB frame before checking its collision triangles. [Frozen bounds](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/reference/pilot-crop.json) · [Source extents and controls](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/s1-local.md#scene-coverage-and-render-workload)

The bidirectional horizontal frame converter verifies the visit manifest digest and maps the pilot’s projected E/N to local X/Z. The same implementation supplies the S1 coverage sample coordinates. Two shoreline controls near named roads in Passy and Grenelle compare this conversion to actual placed GLB vertices. It leaves height and survey accuracy to separately sourced controls. [Converter](https://github.com/smichea/osage/blob/main/worlds/ville-paris/pilot_scene.py) · [Control points and invocation](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/s1-local.md#convert-lambert-93-and-the-cooked-scene)


The local IGN road axes identify both the upper Quai de Grenelle and the lower Port de Grenelle. The preserved terrain queries and municipal levels leave the first 100 m of both pedestrian floors unresolved. The coverage check distinguishes the elevated bridge collision from the lower route at plan-view intersections. [Coverage, source limits and reproduction](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/quay-coverage.md)

For Q02 acquisition, four narrow polygons cover the two floor searches and their connections to the published walk. The worksheet joins 202 transects to archived terrain catalogue coverage; no local height falls within a metre of either set of transects. The offline delivery check distinguishes a pair of pavement edges, individual floor observations and an estimated three-point cross-section. The under-deck stations require separate level evidence. [Search windows, evidence and reception procedure](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/quay-coverage.md#offline-acquisition-package-for-the-two-proposed-levels)

The offline MNT tool prepares the four native-grid WMS windows from the archived catalogue and samples local GeoTIFFs by source cell. A missing value stays missing. The record distinguishes the vertical datum named by the catalogue from a CRS actually encoded in the file and carries separate authority for field observations of a pedestrian surface. [Raster request and receiving procedure](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/quay-coverage.md#preparing-and-checking-the-mnt-raster-locally)



The shared browser can run its authenticated session, Rapier walker and 60 Hz numbered-input producer in a dedicated worker. The page forwards keyboard state, heading and visibility and reads the latest corrected display pose. The S5 comparison checks the physical capsule, SDK sends, gateway queue and historical server position on the same clock. [Worker and reproduction](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/worker.md)

When a shared sporting visit advertises both tag component types, the browser displays the received-tag count, other players, and the course gates. The space key or button sends the camera ray and region tick from the last drawn frame. A tab journals one operation before transmission. After a disconnect or reload, the authenticated player can verify that operation with its original actor, epoch, sequence and argument bytes. The replica supplies the counter when the player rejoins. [Browser implementation and Chromium oracle](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/sport.md)

Run `cargo run -p osage-ville-paris -- --walk-bridge` to follow a Quaternius pedestrian on the lower deck of Bir-Hakeim. The pedestrian walks at 1.4 m/s along a circle of radius 2 m. The world finds the named road in the collision geometry of the same GLB it draws. The two top triangles supply both point heights and support under each overlapping shoe face. Selecting the road by name keeps the railway overhead out of the foot solve. This route covers a flat deck with continuous turns. It requires the local humanoid assets listed in the manifest.

Append `--shot FILE.png` for an offscreen picture, `--trace` for ten seconds of joint positions at 60 Hz, or `--trace-clip` to repeat the same motion with the calibrated walk clip alone. Coordinates are world metres. The left and right joint samples are the balls of the feet. The optional phase column identifies frames driven by the contact plan. Pass the two CSV paths to `python3 worlds/ville-paris/check-bridge-walk.py PLANNED.csv CLIP.csv`. On nine complete cycles the root traces match. For each foot and cycle the oracle selects the lowest quarter of heights in the clip control. Across 221 intervals whose ends both qualify, the 95th percentile horizontal forefoot speed is 0.798 m/s in the control and 0.00012 m/s with the plan. These are joint measurements on the authored walkway. [Human steps](/modules/osage-humans.md)


The shared ground visit opens with `--visit-world GATEWAY`. Its native observer reads the Paris world manifest digest on the reliable replica, verifies the scene, walk, contact and door, then renders the mapped door at its authored pose. `--visit-watch GATEWAY` reports the observed manifest and door state with the same network and verification path. Both modes clear door state on disconnect and accept a new snapshot after rejoining. The native visit and browser ground route share an sRGB daylight background. The [registered two-client view](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/export-block.md#daylight-in-the-two-visit-clients) records the pose, visual hash and foreground lighting differences. The standalone HTTP door fixture remains available through `--visit-state HTTP_BASE [open|close]`.

A route can request a finer native clock around the first predicted lift encounter. The resulting report records the predicted body slots, the first nonpositive native witness and the extra intervals spent. A second route field can spend additional solves as the joints take the load during the next tick. [Lift contact clock](../algorithms/lift-contact-clock.md) · [Load transfer](../algorithms/lift-contact-response.md)

In a paged replay, use `--support-footprint MAX_GAP_M` for the final footprint and add `--trace-body` to keep each tick. The report also projects the current material points and the mass centre 100 ms forward. The resident Rapier and Jolt receipts include final footprints at a 1 mm separation threshold. [Support footprint](../algorithms/articulated-support.md)

An object-profile GLB can replace the sector through the existing scene option. The viewer selects the primary or a requested visual mesh and gives each solver the declared physical surfaces and their materials. The object inspector can query the visual, physical and acoustic geometry along the same segment. [Object format and commands](/modules/osage-objects.md)

With a paged district, `--trace-body` records the centre immediately before each step and whether the solver advances. An unavailable wall or ceiling reports its surface ID and its path through the model tree. [Doorway and moving camera during a collision hold](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-clearance.py)

From the repository root, the following commands launch the window, capture a frame, or record and verify a run. The default window uses Rapier and an articulated human. The CPU command with the default flat routes and no engine argument selects the point control. A replay with a moving box selects Rapier automatically.

```sh
cargo run --release -p osage-ville-paris
cargo run --release -p osage-ville-paris -- --bench bench/out/ville-paris/local
cargo run --release -p osage-ville-paris -- --verify bench/out/ville-paris/local
node worlds/ville-paris/check-contact.mjs bench/out/ville-paris/local
cargo run --release -p osage-ville-paris -- --physics jolt --actor human --replay worlds/ville-paris/fixtures/bonnet.json --route moving
cargo run --release -p osage-ville-paris -- --physics rapier --actor human --replay worlds/ville-paris/fixtures/bonnet.json --bench bench/out/ville-paris/human
cargo run --release -p osage-ville-paris -- --physics rapier --actor human --replay worlds/ville-paris/fixtures/bonnet.json --verify bench/out/ville-paris/human
cargo run --release -p osage-ville-paris -- --route rail --render-bench bench/out/ville-paris/frames.json
cargo run --release -p osage-ville-paris -- --route road --tick 65 --shot bench/out/ville-paris/road.png
```

Pass `--full-detail` to either picture command to retain every window face at all distances. Compare two PNGs from the same tick with `python3 worlds/ville-paris/check-pictures.py FULL.png DISTANT.png`. The image check allows a mean absolute RGB difference of one code value out of 255 and at most 1% of pixels with any channel differing by more than eight.

Keys 1, 2 and 3 select the corresponding route in the current replay. The default routes are rail, road and roof. R restarts the current drop, Space pauses or resumes, and Escape exits. Pass `--scene FILE.glb --replay FILE.json` to supply the inputs explicitly. The default files are embedded so the window also runs away from the source tree.

Run `python3 worlds/ville-paris/check-paging.py --frames` to build independently readable pages, sweep request distances during the three descents and capture delayed and ready visual detail. The dedicated `ville-paris --paging` entry accepts a page directory or an HTTP(S) base URL, replay, latency, bandwidth and per-channel distances. An optional disk cache shares verified file contents between processes. [District content over HTTP](/algorithms/district-http.md) Its receipts include actual read bytes, installation and eviction ticks and the first supported landing. [Selection and controls](/algorithms/district-paging.md)

For the authenticated bridge spawn, the S5 join probe times the ordinary form submission, the first camera frame on the road, the first trusted walking input, its regional application and the next supported frame after acknowledgement. A separate frame identifies the detailed district GLB. A second Chromium process reopens the same HTTP disk cache on each transport. [Software browser oracle](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-join-readiness.py) The route host can serve the SDK and Protobuf through one optional dependency module. The comparison replays both real transport and cache states, checks the served module hashes and measures submission to Hello and the first supported frame. [Production and paired checks](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/join-readiness.md#paired-joins-with-one-dependency-module)

# Invariants

The point-control CPU receipt checks every tick, including the starting pose and the resting ticks. At display cadences of 30, 60 and 144 Hz the indexed path must reproduce the exhaustive trace byte for byte. Both bridge approaches finish within 2 cm of one another in plan and reach their named deck. The verifier reads both input digests and regenerates the complete trace before it accepts a run. A separate JavaScript check opens the GLB in Three.js, sums the velocities analytically in double precision and intersects each segment with the actual mesh triangles. It checks the surface and tick exactly and the contact point within 1 cm.

The rigid recorder writes `dynamics.csv` with one row per tick. It includes root pose, child poses, moving-box poses and reported contacts. Each contact identifies its collision substep. The JSON pairs each index with its stable part or surface ID. It reports which target was reached and the peak and final joint anchor gaps. The verifier reruns the same backend and checks the full trace. Per-step timing excludes trace encoding and world construction. Repeating a trace establishes reproducibility on that build.

# Knowledge

The city human profile is also used in the [suspended chassis trial](paris-road-impact.md).

The lower deck carries the road, the upper deck the metro. The fixture uses a crossing length of 237.16 m. The author chose the deck heights of 8 and 16 m for the vertical overlap test. Buildings, streets, terrain and the tower are original simplified geometry. [City of Paris](https://www.paris.fr/pages/le-pont-bir-hakeim-retrouve-une-seconde-jeunesse-cet-ete-8169) · [Musée d’Orsay](https://anosgrandshommes.musee-orsay.fr/index.php/Detail/objects/33359)

The [fixture generator](https://github.com/smichea/osage/blob/main/worlds/ville-paris/fixtures/make_sector.py) rebuilds the binary with the Python standard library. The [replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/fixtures/descent.json) contains the full camera path.

The bridge-edge replay places the actor 10 cm either side of the metro deck boundary. The bonnet replay uses the same pedestrian drop twice, onto a 1,250 kg box initially at rest or moving at 2.8 m/s along the road. Gravity, friction and contact impulses act on the box. Both its linear and angular response are recorded. [Edge replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/fixtures/deck-edge.json) · [Bonnet replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/fixtures/bonnet.json)

The resident lift route starts a stationary capsule off-centre on a horizontal platform at Bir-Hakeim. It travels up 3 m in five seconds and returns in five more. Run `python3 -B worlds/ville-paris/check-lift.py bench/out/ville-paris/lift` with a release build. The oracle checks the platform pose against the prescribed motion, reconstructs the lowest capsule point from its rotation and tests its distance from the initial foot anchor in the platform frame. It independently checks the solver contact point, upward normal and surface identity at every tick. The output gives maximum errors and contact counts on each half of the trip. On the 60 Hz fixture, Jolt’s world contact points coincide with the starting platform pose for the step and Rapier’s coincide with the ending pose. The oracle reports discrepancies against both times and applies the 2 cm criterion at step end. To see the same capsule run `target/release/ville-paris --replay worlds/ville-paris/fixtures/lift.json --actor capsule --mute`. [Lift replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/fixtures/lift.json) · [Contact measurements](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-lift.py)

Run `python3 -B worlds/ville-paris/check-paged-lift.py` for the same ride in the Rapier district. It cooks the same GLB into 128 m cells and compares both a lone passenger and a run in which a second physical observer traverses the district. The checker resolves surface names in each trace, then compares every float32 pose and every contact with its multiplicity. It also checks the planner’s support flag after the first contact and pairs each real eviction with an earlier publication of the same physical cell. [Streamed terrain contacts](/algorithms/paged-ragdolls.md) · [Paged lift check](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-paged-lift.py)

Run `python3 worlds/ville-paris/check-bonnet.py bench/out/ville-paris/bonnet-trials` after building the release binary. The runner varies the landing position, height and incident velocity on a 10 × 10 grid. It runs each case on the resting and moving box with both solvers and verifies every trace in a fresh process. Its independent geometry check measures capsule depth where the lowest point lies over the finite top face and the solver reports a top-facing contact. It counts runs of three consecutive 60 Hz physics ticks deeper than 20 mm, the final anchor gap and the final swing or twist error of single-axis elbows and knees. It records each failing route ID.

The [pedestrian impact check](/oracles/pedestrian-impact.md) records time to contact in seconds, signed distances between the oriented limbs and the moving box, and whole-body lift-off. It uses an imported GLB identified in both receipts by its digest.

# Reuse

For a headless physics consumer, add `--no-visuals` to `--paging`. The district index still supplies the source tree. The client fetches the support catalogue and the physical pages for the same solver, skips visual resources, and can still report static collision intersections and source nodes. [Transfer sizes and replay controls](/algorithms/district-http.md)

A world release can supply the directory reference printed by `cook-pages.py --pin-index`. Pass it to the replay with `--index-pin SHA256:BYTES`. With `--content-cache`, restarting that release offline works after the first run has fetched all the files required by the route. [Snapshot and cache controls](/algorithms/district-http.md)

To offer a smaller download to returning clients, keep the previous full first-frame package in the cooker's output directory and add `--previous-first-frame PREVIOUS_PIN` to `--pin-first-frame`. Give clients the printed launch reference and a persistent `--content-cache`. The cooker always publishes the complete current package for new installs. [District content over HTTP](/algorithms/district-http.md)

Add `--collision-ray-actor` to a paged collision query to include the capsule proxy or an articulated character. `actor_spans` gives the occupied length per body at the current physics tick. The actor table links imported bodies back to their rig nodes and materials. [Actor and terrain segment queries](/algorithms/scene-ray-coverage.md)

A paged scene can query its moving lift or bonnet with `--collision-ray FROM TO`. The reader uses the current solver pose. Results identify the local box faces encountered, any distance spent along a face and the remaining gaps in terrain coverage. [Physical segment coverage](/algorithms/scene-ray-coverage.md)

For a cold launch, `cook-pages.py --pin-first-frame` packages the directory and coarse mesh. Add `--first-frame-cell 0 0` for the Bir-Hakeim road spawn. Pass the printed `--index-pin` value to the ordinary paging client. The same road package also opens either aerial route. [Launch file and cache measurements](/algorithms/district-http.md)

A rendered district can be cooked with `--pin-visual-district` and opened using the printed `--index-pin`. It needs the coarse parent for the first frame and can issue nearby visual detail requests while that frame is prepared. Protected spawns also require collision support where the actor starts close to geometry. [Wire format and reference scenes](/algorithms/district-http.md)

For a headless region that can carry its complete geometry economically, cook with `--pin-bundled-physics`. The receipt counts detail installations from an already verified region in `physics.bundled_installs`. The HTTP transfer is counted once for the entire region. [Bundled collision pages](/algorithms/district-http.md)

For on-demand collision addresses, cook with `--pin-regional-physics` and pass its pin to `--no-visuals --index-pin SHA256:BYTES`. The default address group spans four tile keys on each horizontal axis. For an index containing every page address, cook with `--support-region-tiles 2 --pin-physics` and pass the printed pin to the headless replay. The cooker selects the smaller of the JSON and column physics directories. The native solver loads collision support for the spawn and each subsequent swept volume. Its receipt lists regional reads and installations in `support.regions.events`. A late response holds a threatened actor while the wall clock and I/O continue. Use `--trace-body` to distinguish solver steps from held poses. [Regional support files](/algorithms/district-http.md)

The interactive replay plays physical impacts using the material voices from `osage-sound-voices`. Both the impact track and the stationary room renderer load the bridge scene with `paris_soundscape::bridge()`. The tool owns the authored bridge scene. Ville-Paris uses the engine’s listener model for speaker panning and headphone cues, and excites the struck surface’s resonator with the impulse recorded for an articulated contact. The softer of the sole and surface determines the hardness of the strike. [Sound engine](/modules/osage-sound.md) · [Contact synthesis](/algorithms/contact-voices.md)

The city replay schedules arrivals at its moving camera. The same signal can be rendered to a stereo WAV with a per-impact receipt. Intervening acoustic surfaces filter this wave using the material and placement in their object tree. A screened contact can reach the listener through one or two openings or around the outside of a convex obstacle. Each solid bend records both incident owners. [Exterior wedges](/algorithms/exterior-acoustic-edges.md) [Sound through openings](/algorithms/diffracted-city-contacts.md) [Direct transmission](/algorithms/direct-sound-transmission.md) [Sound from city contacts](/algorithms/city-contact-sound.md)

The render receipt comparer takes paired files with `python3 worlds/ville-paris/compare-frames.py --control FULL.json --trial DISTANT.json`. Offscreen captures compile graphics pipelines synchronously so the first saved image contains the scene. The comparer rejects different inputs, actor, solver, camera ticks, optics, resolution, adapter, driver or timing methods and checks the reported quantiles against raw samples.

The CPU receipt gives elapsed nanoseconds for one suite of three drops and the number of candidate surface checks. Each of 61 samples times eight suites after warm-up, alternating the order of the two methods. Grid construction is timed separately. The render receipt gives elapsed wall time between completed GPU frames, the adapter and driver, image size and the simulation tick of each sample. It draws every sixth tick and includes the endpoint.

# Limits

The ordinary viewer and fixed replay load the full scene at startup. The paging experiment can open individual tile files. The point control measures the first crossing of a tagged flat top. The rigid pilot supports passive joints and moving solids. The bonnet is a solid box with a flat top. Vehicle suspension, active balance and getting up need separate experiments. The frame timing includes CPU and GPU work with one explicit fence per frame. The scene is a local metric model and geographic acceptance requires a mapped survey. An external comparison requires an actual scene import and independent pose and image receipts.
