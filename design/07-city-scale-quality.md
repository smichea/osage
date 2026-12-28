<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 07 — Paris at city scale

Engineering roadmap · 2026-11-22 · Engine measurement baseline `16bb6e5` · Paris scope reviewed at `e34f242`

**First deliverable.** A player descends from 600 m above the Seine at Pont de Bir-Hakeim. The Eiffel Tower stays visible where the sightline is clear. At the bridge, one approach reaches the upper rail deck and a second reaches the lower level from the side. The replay records which surface caught the player and when its collider became ready. Build the first 2 × 2 km around the bridge from Paris map data and run it in the independent `ville-paris` experience. [City account of the two decks](https://www.paris.fr/pages/le-pont-bir-hakeim-retrouve-une-seconde-jeunesse-cet-ete-8169) · [View of the tower from the bridge](https://www.paris.fr/pages/l-olympiste-arena-bercy-stade-tour-eiffel-par-la-rive-gauche-27870)

**Release objective.** Sustain a continuous, persistent, 1:1 world of Paris, France, within the boundary of commune 75056. Its 20 municipal arrondissements include the Bois de Boulogne and Bois de Vincennes. The city reports 105.4 km² including the Seine and both woods. Use the union of the official arrondissement polygons as the playable footprint. Streets, slopes, both riverbanks and their crossings must line up on native and browser clients. Target convincing detail on foot, responsive movement, dense crowds and traffic, and stable light in motion. Qualify the engine first against a fixed external reference, then demonstrate an advantage in a blind comparison and in measured engine behaviour. Observation supplies situations to test. Implementation inputs are Osage code, original or licensed open content, public specifications and research. Performance and quality thresholds below are proposed gates. [INSEE commune record](https://www.insee.fr/fr/metadonnees/geographie/commune/75056-paris) · [Paris figures](https://cdn.paris.fr/paris/2025/12/12/paris_ra2024-chiffres-cles-3-pages-09-12-copie-qJLj.pdf) · [Official arrondissement boundaries](https://opendata.paris.fr/explore/dataset/arrondissements/) · [Contribution rules](../CONTRIBUTING.md) · [Engine architecture](adr/0001-architecture.md)

**Playable pilot.** `worlds/ville-paris` has its own native window, geometry and replay. Its original metric scene exercises both bridge decks and a roof. The mapped pilot is still an acceptance target. S0 uses the separate Bistro world as a lighting control. [Run the experience and its checks](../knowledge/modules/ville-paris.md)

Jump to the [Paris map inputs](#paris-map-inputs), the [delivery order](#delivery-order) or the [first three pull requests](#first-three-pull-requests).

The first sector has an independent triangle-contact check and a controlled window-detail comparison. On Iris Xe at 1280 × 720 the median of four run-level p95s fell from 40.20 to 34.57 ms. One of the four pairs regressed. Four fixed pictures had mean absolute RGB error below 0.23 on an 8-bit scale. The external browser runtime rejected the supplied level name, so the matched external measurement is still open. [Measurement tools and method](../knowledge/modules/ville-paris.md)

## Paris map inputs

Q02 builds the pilot on both banks, from Grenelle to Passy. Store its boundary as a projected 2 × 2 km crop centred on the bridge midpoint in the frozen source geometry. Use the municipal arrondissement polygons for the boundary, IGN BD TOPO for building footprints, streets, water and rail, and IGN RGE ALTI for ground elevation. Use the city's street survey to check the positions of kerbs and bridge approaches where available. Record each source edition, feature ID, coordinate system, licence, attribution and file digest. Carry source IDs through to the cooked mesh and collider. A building footprint or ground sample gives insufficient information to certify a bridge deck or an interior. Model these separately, tag their provenance, and gate the two deck heights on independent elevation evidence. [IGN BD TOPO](https://www.data.gouv.fr/datasets/bd-topo-r) · [IGN RGE ALTI](https://www.data.gouv.fr/datasets/rge-alti-r) · [Paris street survey](https://opendata.paris.fr/explore/dataset/pcrs-paris/)

The horizontal pilot boundary is frozen in EPSG:2154. Its origin for the crop grid is the southwest corner (646729.10 E, 6860972.39 N). The archived IGN road and water requests each cover 3.698% of this square. The building and POI requests each cover 0.597%. Use the same projected boundary to clip and compare future source editions. The current visit still publishes its source-local tangent frame. [Projected boundary](../worlds/ville-paris/visit/reference/pilot-crop.json) · [Coverage and reproduction](../worlds/ville-paris/visit/s1-local.md#scene-coverage-and-render-workload)

Transform the source geometry in f64 metres into one declared Lambert-93 frame and NGF-IGN69 normal heights. Pin the horizontal realization, vertical transformation and city origin `(E0,N0,H0)` in the manifest. Convert to Osage's grid axes as `(x,y,z) = (E−E0,H−H0,N0−N)` before quantising cell-local offsets. Test conversion in both directions on independent control points on opposite banks. Check map alignment against the published source accuracy. Use a separate 0.10 m limit for numerical round-trip error and test east, north and up offsets explicitly to catch a sign swap. Publish the corresponding geodetic origin through the existing `WorldDescriptor.earth_frame`, converting the origin height to ellipsoidal height and accounting for the angle between grid north and true north at the origin. Native, browser and server must resolve a checkpoint to the same cell and support ID. [IGN on Lambert-93 realizations](https://geodesie.ign.fr/actualites/evolution-venir-des-codes-epsg-du-rgf93) · [IGN height systems](https://geodesie.ign.fr/faq) · [World descriptor](../spec/proto/osage/v0/protocol.proto) · [Paris walking axes](../worlds/paris/world/src/walk.rs)

The existing Bistro street and camera remain the S0 lighting control with their own scene ID and coordinate frame. Geographic acceptance starts at S1 on the mapped pilot. Keep surveyed geometry, reconstructed detail and authored interiors distinguishable in the asset manifest. [Current Bistro export](../tools/bistro/export.py) · [S0 measurements](../research/10-incoming-light.md)

## What exists and where to start

| Starting point | Evidence in this revision | Consequence for implementation |
|---|---|---|
| Paris visibility and incoming light | The cube library has 81, 27, 9 and 3 m levels. Paris predicts the light needed along a walk, lends GPU layers to probes and can draw the meshes in a ring. In one fixed 720p view on Iris Xe, five probes gave 28.0 dB against Cycles at 57 ms with the ray march and 28.0 dB at 33 ms with the ring. A seven-second moving run with the five-probe ring had a 47 ms median. [Cube selection](../crates/osage-cubes/src/lib.rs) · [Paris measurements](../research/10-incoming-light.md) | Preserve the fixed view **and** the walk. Extend the measured path to geometry and collision. Evaluate height, turns and missing data explicitly. |
| Static meshes | The Bistro street test used 2,829,226 source triangles. With 0.1 m vertex clustering it drew 857,546, but the image using the meshes' own colour fell from 28.0 to 26.2 dB. The measured frame cost changed little across simplification settings. [Paris trials](../research/10-incoming-light.md) · [Prop simplifier](../crates/osage-props/src/lod.rs) | Cook seam-preserving levels once. Measure download bytes, silhouette and UV seams separately from draw time. |
| Native rendering | In the L4 night/rain kart run at 1440p, T4 took 27.36 ms mean and 44.3 ms p95. Solari lighting took 17.4 ms. A separate daytime trace found Bevy mesh preparation and visibility spikes at roughly 56,000 mesh entities. Both mesh swapping and a far-patch merge lost time in earlier Iris Xe trials. [Decisions D-121 and D-123–126](decisions.md) · [Render bench](../bench/README.md) | Optimise static instance submission and traced lighting in separate A/B runs. A triangle count alone cannot choose either repair. |
| People and vehicles | Paris walks a height grid at a 30 Hz region tick. Rigged bodies, named bones and clips exist. Kart has a 60 Hz custom step, contact tests and native/Wasm golden results. Its spectators and wildlife also include local visual behaviours. [Paris walk](../worlds/paris/world/src/walk.rs) · [Human rigs](../crates/osage-humans/src/lib.rs) · [Kart physics](../worlds/kart/physics/src/lib.rs) · [Wildlife](../worlds/kart/native/src/wildlife.rs) · [Physics oracle](../knowledge/oracles/physics-golden.md) | Build a multilayer contact scene and an articulated actor beside these paths. Use the kart as a regression sentinel. |
| Multiplayer and browser | The region broadcasts entity changes to joined sessions. v0 already distinguishes reliable lifecycle changes from volatile state. The Rust and TypeScript SDKs exist. The two browser render entry points use three.js WebGL. [Region replication](../crates/osage-server/src/region.rs) · [Wire contract](../spec/README.md) · [Browser demo](../packages/client-three/src/main.ts) · [Browser kart](../worlds/kart/client/src/main.ts) | Introduce per-view interest and a web city reader using the existing session. Separate asset delivery, presentation and the authority that commits an interaction. |
| Domain design | A single object tree with independent physical and visual cuts, and adjoining regions exchanging light, are proposals. The current gateway can connect to one region in another process. [Objects](06-objects.md) · [Regions and light](05-regions-and-light.md) · [Region link](../knowledge/modules/region-link.md) | Ship one tree and one authority first. Prove the ownership boundary and the light boundary independently. |

## Qualification scenes

Version the following input scripts, seeds, camera optics, actor speeds, weather, material set and expected events. Use cheap geometry in continuous integration. S1–S7 take their streets and checkpoints from the versioned Paris map. For each route record its source feature IDs, coordinates, allowed connections and measured length. S0 keeps the Bistro camera, transform, tone curve and lighting fixed for historical comparison.

| ID | Script and load | What a failure looks like |
|---|---|---|
| S0 — Bistro lighting control | Start at the existing Bistro reference camera. Stand, walk the existing four-cube route, run it and turn 180°. Run the normal view, then a diagnostic pass capturing every frame. | A black frame at a cell edge, a dark floor, a shimmering sill, an old probe shown after a camera cut. |
| S1 — descent | Fly over the 2 × 2 km Bir-Hakeim pilot from 600 m above local ground and descend to a mapped Grenelle roof at up to 55 m/s. Two more runs end at the same horizontal checkpoint on Pont de Bir-Hakeim, one approaching the lower level from the side and one landing on the rail deck from above. Include negative grid coordinates, a camera cut, and two cameras looking apart. Count at least 30 million instanced source triangles across the fixture and at least 1 million unique source triangles. | Entire city submitted each frame, skyline vanishes, roof confused with street, fine collision arrives after the actor has passed it. |
| S2 — wet route | Drive a right-bank route through the souterrain de l’Alma and past the Seine in rain at dusk. Pin both portals, permitted lane direction and actual route length at cook time, aiming for 2 km. Pass opposing headlights and moving trees. Repeat dry at noon and at up to 40 m/s in the simulation stress run. [City tunnel record](https://cdn.paris.fr/paris/2020/02/26/1e400fbbd4bc793d04354f2aab79b5f7.pdf) | Hitches at corners, wet surfaces that glow in shadow, vehicle instability on entry to a new cell, sound from the wrong side of the tunnel. |
| S3 — busy junction | Seed 128 pedestrians, 32 vehicles and 12 animals in the district. Route 32 pedestrians and 8 vehicles through the mapped junction at the Grenelle end of Pont de Bir-Hakeim. A biped steps off a ledge onto a moving bonnet, slides to rest and gets up. Repeat with a quadruped contacting a kerb. | Double impulses, feet skating, broken limb limits, cloned animation phases, traffic deadlock, visible actors vanishing on promotion. |
| S4 — shared interaction | Two controlled clients and a headless observer. A client tags a moving avatar at 100 m on Quai de Grenelle with a virtual beam. Replay an open sightline and one blocked by a wall. Move the same test across a region boundary. | Early definitive feedback, duplicate result, stale obstruction, disagreement after reconnect or handoff. |
| S5 — bad link | Replay S1 and S4 with a fixed seed, an empty cache, 20 Mbit/s content throughput, 80 ms round-trip time, ±20 ms jitter and 2% loss on the datagram path. Separately withhold a collision page for 500 ms, corrupt one chunk, then cut the link for 2 s. | Falling through a surface, an unbounded queue, a stalled render thread, an old page applied after a new one. |
| S6 — playable route | Join on foot in Grenelle, enter an authored courtyard interior attached to a mapped footprint, cross the Seine at Bir-Hakeim to Passy and return after a door or bollard changed. Play the route by keyboard or gamepad. A browser client watches the same changes. | Technically fast but empty streets, implausible transitions between activities, missing cues, unreadable prompts, a reset object after a round trip. |
| S7 — continuous city | Traverse Paris from the Bois de Boulogne through Bir-Hakeim, Île de la Cité and Bastille to the Bois de Vincennes. Target a 24 km journey and record the measured length on the pinned paths. Independently test a walkable checkpoint in each of the 20 arrondissements. Four populated areas run concurrently, each at S3 density, with 128 headless clients distributed across four simulation workers. Two rendered clients visit changing interiors, a tunnel and a waterfront. Run for two hours, bring the groups together, separate them and restart one worker. | A city that only works as isolated blocks, memory growing with distance travelled, streets empty at a boundary, repeated scenery without identifiable places, or an object losing its history on return. |

## Targets and evidence

| Dimension | Release gate |
|---|---|
| Frame pacing | Apply the existing tier frame budgets to **p95** on S0–S3 and S6. T1 720p ≤33.3 ms, T2 1080p ≤16.7 ms on Iris Xe, T3 1440p ≤16.7 ms and T4 1440p ≤33.3 ms on L4. Each p99 ≤1.5× its tier budget. For an initial T3 pass allocation aim at CPU main thread ≤10 ms and GPU ≤14 ms p95, measured separately because they overlap. For T4 aim at GPU ≤29 ms. Record internal and output resolution, dynamic resolution limits and effective ray features. [Existing budgets and reference machines](../bench/README.md) |
| Streaming | No blank frame or wrong support surface on any replay. On the ordinary link ≥99% of requested visible refinements reach the chosen level by their deadline. Boot readiness includes a valid camera, inputs, collidable starting area and skyline. Aim for ≤5 s p95 from join on S5 with the 2 s cut disabled, and ≤2 s on a warm cache. Report bytes to first input and delay to first fine detail separately. |
| Memory and CPU | Initial combined budget for **resident streamable content** is 512 MiB on T1, 768 MiB on T2, 1.5 GiB on T3 and 2 GiB on T4, including decoded pages, pinned parents, in-flight uploads and render copies. Count shared allocations once on unified memory. Report total process RSS and device allocation high-water marks as well. Repeat the route ten times and return to within 5% of the post-warm-up content footprint. |
| Simulation and network | On four dedicated reference vCPUs, 32 simulated clients plus the S3 population, 30 region ticks/s, p99 world step including two 60 Hz substeps ≤25 ms. Bound volatile replication to 128 kbit/s per client at p95 over one-second windows in this fixture. Report reliable traffic and content separately. Every accepted interaction has one authoritative outcome on every entitled client. |
| Pictures, motion and sound | Use matching fixed-camera Cycles frames and masks for the floor, near façade, sky and moving actors. For the existing S0 five-probe view, preserve ≥27.8 dB whole-frame PSNR and each regional score at least as high as its matching control minus 0.5 dB. Score radiance in linear light before the view transform and image PSNR after the same AgX transform. In motion count holes, disocclusions, silhouette displacement and ghost duration. Score audiovisual continuity with the comparative trial below. Carry the same tier gates onto rendered S7 routes. [Reference render](../tools/bistro/truth.py) · [Image measurements](../research/10-incoming-light.md) |

A local Grenelle S5 probe now times the authenticated page through supported walking, regional acceptance and the first detailed district draw on cold and warm WebSocket and WebTransport visits. [Measurements and procedure](../worlds/ville-paris/visit/join-readiness.md)

For a healthy online control, cap bulk content at 100 Mbit/s, set round-trip latency to 20 ms with zero injected loss, and record the actual throughput. Run 40 independent cold joins and 40 warm joins per target to estimate startup p95. The S5 fault run uses its own link profile.

Alternate control and candidate five times on the same build settings, machine and driver after one warm-up. Save each run and judge the median of the five run percentiles. Also report the worst frame and require every run to pass the correctness invariants. Test cold process/content cache separately from warm steady-state and report shader compilation time. Time presented frames with a wall clock and bounded frames in flight. Capture every frame for integrity in a separate run so image writing does not distort pacing. Count camera cuts and late frames in the report. Mark unavailable optional counters in the receipt. Missing evidence for a required gate leaves that gate inconclusive.

**Comparative trial.** At Q01 freeze the requested external title's retail build, platform, edition, preset and display conditions in the evaluator's private run sheet under reference A. Store a build fingerprint, preset digest and machine identifier in each anonymised result so a second evaluator can repeat it. Use its conventional raster preset for T3 and its enhanced lighting preset for T4 on a platform where that profile is available. Register one common supported PC, FOV, displayed resolution, controller, frame cap, route descriptions and recording method. Match observable traffic density, moving actors, illumination, travel speed and sightlines within registered bands. Record equivalent activities in each world. Use absolute image metrics only for different renders of the *same* Osage scene. A cloud timing from one application and a console timing from another cannot establish a relative frame-time result.

Before viewing results, fix camera tasks, sample size (initial proposal 60 independent participants), random order and scoring. Hide product labels, balance order, allow ties worth half a vote, and record whether participants recognised the source. The six independently rated axes are distant continuity, materials/light in motion, human and animal movement, driving/contact response, crowd and traffic behaviour, and audiovisual coherence. Give participants playable trials for the response axis. Use a participant-clustered bootstrap and simultaneous 95% intervals across the six axes and two declared comparison profiles. **Parity** requires all lower bounds for Osage preference ≥45% on both profiles and all technical gates. **Beyond parity** requires lower bounds >55% on at least two predeclared axes (distant continuity and movement), plus a ≥20% lower p99 frame time on S2’s predeclared matched wet route at equal output settings with the cap disabled for the timing run. Repeat on a second supported PC. Publish settings, counts, uncertainty and Osage receipts. A missing matched external run leaves the external verdict open. Publish the internal gates that passed.

## Delivery order

| Milestone | Tickets | Playable exit | Approximate effort |
|---|---|---|---|
| M0 — establish the bench | Q01 | Replay and score the existing Bistro lighting control. Freeze common test conditions. Begin external reference capture as an independent evaluation track. | 2–3 person-weeks |
| M1 — skyline to pavement | Q02–Q05 | Fly and land in the mapped Bir-Hakeim pilot, then repeat with the network delayed. A conservative collision layer works before the general rigid-body solver arrives. | 8–13 person-weeks |
| M2 — light, motion and city life | Q06–Q13 | Drive the wet Alma route and walk through the crowd at Bir-Hakeim. Recover from the bonnet contact. Play on T1 through T4 with the same simulation. | 27–43 person-weeks |
| M3 — one shared district | Q14–Q18 | The interaction resolves across two regions. A native player, a browser player and an observer agree. Hear the vehicle move from open street into a tunnel. | 17–29 person-weeks |
| M4 — finish the Seine pilot | Q19 | Complete the Grenelle–Passy route on the target devices. Measure authoring and incremental-cook costs before expanding it. | 9–16 person-weeks |
| M5 — Paris and comparative release | Q20–Q21 | Qualify all 20 arrondissements and both woods, recover world state after a worker restart, run the comparative trial and issue a verdict for each axis. | 16–30 person-weeks plus city art and panel scheduling |

Estimates cover engine work, the Bir-Hakeim pilot and the tooling for Paris. At Q19 use measured hours per block and per landmark, plus the counts in the municipal import, to estimate the remaining city art. The effort ranges assume one engine/render developer, one simulation/network developer, one tools/client developer and a technical artist, with access to the reference machines and licensed open art. Start fixture art in Q02. The rendering, physics and network work can overlap as soon as their listed prerequisites pass. Q21 accepts a joint result from the same revision. Work on Q02 onward can proceed while the external measurements are collected. Each ticket below names its direct prerequisites. New file names and types are proposed interfaces.

## Streaming a city

### Data contracts for the first implementation

| Boundary | Proposed representation | First interoperability test |
|---|---|---|
| Cook → readers (Q02/Q03) | Versioned JSON index. Use signed 32-bit cube coordinates, metres, local axes and SHA-256 content keys. Keep visual payloads in glTF/GLB and textures in KTX2 with explicit mip levels and colour space. Each collision page starts with a format version, local bounds and length-delimited shape records. Use little-endian f32 local vertices and offsets, u32 indices and material slots. Labelling roof, road and bridge as distinct support surfaces survives simplification. | Independently read a negative-coordinate two-floor fixture in Rust and TypeScript. Match IDs, dimensions, material slots and both ray intersections within 1 cm. Reject a truncated record or a count exceeding the declared chunk size. |
| Planner → workers (Q04/Q05) | A demand is keyed by content digest and payload kind. Track subscribers and their generations separately so cancelling one observer cannot cancel another observer's required read. The completion carries the digest, byte count and generation of the receiving slot. Keep disk/network read, decode, CPU-ready and GPU-ready/tick-ready timestamps. | Deliver a cancelled request late after the slot was reused. Its bytes may enter the content cache, but its obsolete completion must leave the new slot intact. |
| Simulation → presentation (Q10/Q12) | Canonical state carries a u64 tick and body ID, integer cell, local f32 translation, unit quaternion, linear and angular velocity. Materials select friction/restitution. A joint profile gives parent/child local frames, limits in radians and mass in kg. Keep solver state at full precision. Trial compact remote poses with signed 16-bit cell-local offsets and three signed quaternion components plus the omitted index and sign. Transmit extent/scale in the versioned profile. | Round-trip root and joint samples across a cell seam. Target ≤1 cm root position error and ≤1° angular error at p99. Compare full-pose and packed bytes per actor per second. |
| World → SDKs (Q14/Q15) | Use protobuf schema IDs from the negotiated bundle. A reliable enter snapshot establishes the object's revision and tick floor. Pose updates carry a tick, while a committed result carries an action sequence, authority tick and result revision. Large mesh/texture bytes use content references. | Feed both SDKs the same encoded enter, stale pose, newer pose, repeated result and leave. Compare final entity state and event counts. [Core content reference](../spec/proto/osage/components/v1/components.proto) |

### Q01 — Reproducible replay and receipts

**Tools.** The first implementation is in `worlds/ville-paris`. A single GLB supplies visible geometry and landing surfaces, and a JSON replay drives a fixed simulation clock and scripted camera. The client accepts `--scene`, `--replay` and `--shot`. The CPU bench writes a trace for every simulation tick and a receipt with SHA-256 digests for both inputs. The render bench times a sequence of known camera ticks. Add controller input for walking and continue with the streaming events below. [City runner](../worlds/ville-paris/src/main.rs) · [CPU verifier](../worlds/ville-paris/src/bench.rs) · [Kart receipt](../worlds/kart/native/src/bench.rs)

Record commit, fixture/content hash, camera/pose hash, compiler, GPU/driver, tier, active techniques, cache state, bytes read/decoded/uploaded, resident bytes, deadlines, contact ticks, rendered primitives, frame histogram and GPU pass times when supported. Emit events keyed by tick, cell, content hash and generation. **Accept** when two runs give identical event/pose hashes at two render cadences, the verifier rejects a missing frame and a mismatched fixture, and S0 reproduces the timed and diagnostic routes independently. First fixture can be two adjacent cubes without downloaded art.

### Q02 — Stable object identities and the Paris map import

**Content/tools · after Q01.** Add an offline import under the proposed `tools/paris/` path. Reuse the Bistro mesh export logic where applicable. Put the format reader in a proposed renderer-independent `crates/osage-city-format` crate with an `osage-content` adapter. The server and the headless tests consume the pure-data reader. Start with the Bir-Hakeim crop, with separate IDs for the chosen roof, the lower bridge surface, the rail deck and the water. Import the Alma road and tunnel portals as a second small crop for the Q09 wet-route test. Clip city layers by the pilot bounds, stitch crossing features using stable source IDs, and instance detailed façades within the mapped footprints to reach the S1 workload. Retain common meshes and materials as shared, immutable blobs. Use the existing cube keys for spatial lookup. Above 81 m add a coarse district index so a flyover can enumerate visible roots without scanning every fine cube. Snapshot in world metres with Y up, positive Z south and explicit local origins. [Object proposal](06-objects.md) · [Existing exporter](../tools/bistro/export.py) · [Content entry point](../crates/osage-content/src/lib.rs) · [3D Tiles hierarchy](https://github.com/CesiumGS/3d-tiles/blob/main/specification/README.adoc)

Write `district.json` with format major/minor, commune code, source editions, projected frame, height datum, origin, units, root IDs, build digest and chunk table. A node has a persistent authored ID, parent/children, local transform, bounds, geometric error in metres, material ID, physical/visual payload references, dependency hashes and compressed/decoded byte counts. Serialize 64-bit IDs as decimal strings in JSON. Distinguish prototype IDs, placed instance IDs and session entity IDs. Derive placed IDs from source namespace and stable feature key for mapped objects, and from stable author and instance keys for authored detail. Keep the edition in the revision record so a routine source update preserves identity. Changing a mesh changes its hash while the placed object's ID persists. Physically meaningful coarse nodes carry mass, centre of mass, inertia and surface material groups. Make open surfaces explicitly single-sided or extruded by an authored thickness. For a coarse support, check the fine collision mesh for support height and clear headroom over the whole declared swept footprint within a 2 cm tolerance. Mark overhangs, doors and ambiguous cells as requiring the fine page.

**Accept** when two clean cooks yield identical manifests and hashes, reordering the input preserves all IDs, editing one window changes only the affected chunks and ancestors, and unsupported major versions fail before allocation. Verify the Grenelle roof, both Bir-Hakeim decks and a doorway using ordered rays and capsule sweeps. Cross-check road, river and deck heights at the same projected position. Keep the current Paris export loadable through its existing entry point. [Asset manifest](../assets/manifest.toml)

### Q03 — Visual levels with a known geometric error

**Content/render · after Q02.** Cook building and prop levels with attribute-aware simplification. Lock tile boundaries, hard edges and material/UV seams. Measure conservative geometric error against the source, including quantisation. Atlas coarse façades and bake a far silhouette for whole blocks. Give foliage a separate thinning/impostor path. At run time choose a cut of the object tree using projected error in pixels, with vertical FOV in radians. Start with `error_m × viewport_height / (2 × tan(fov_y/2) × nearest_depth_m)`. Clamp depth at the near plane. Subdivide above 2 px, coarsen below 1 px as initial T3 settings. A parent continues to draw until all required visible children have a drawable payload. Use a complementary dither during the transition. [Prop levels](../crates/osage-props/src/lod.rs) · [Tree cards](../crates/osage-props/src/impostor.rs) · [meshoptimizer simplification](https://meshoptimizer.org/#simplification)

**Accept** on S0 when the first coarse level saves ≥40% of encoded mesh bytes, loses ≤0.5 dB against the full ring in each façade mask and moves the 95th-percentile outline by ≤1 pixel at the declared switch distance. Test head-on, grazing and oscillating viewpoints. S1 must always have a drawable ancestor and draw each opaque branch once outside the short fade. Emit source, unique, resident, culled and submitted triangle counts independently.

### Q04 — One deadline planner for distinct kinds of data

**Streaming · after Q02.** Add a pure `plan(now, observers, bodies, inventory, costs, limits) -> demands` beside the cube selection. Wrap Paris `needed_light` as a producer. A demand carries cell/object, payload kind (collision, navigation, visual level, texture mip, incoming light), revision, earliest use, deadline, cost estimate and priority. Combine observers by the earliest deadline. Predict swept body bounds and camera cones independently. A spectator camera may raise visual priority but cannot move the simulation's collision interest. [Cube reach](../crates/osage-cubes/src/lib.rs) · [Paris priorities](../worlds/paris/world/src/tiles.rs)

Estimate lead time from per-class read, transfer, decode, queue and publication latency plus a safety margin. Measure end-to-end p99 deadline misses too. For collision use a conservative bound `speed × lead + 0.5 × max_accel × lead² + swept_radius`. With proposed sample values of 55 m/s, 0.40 s, 9.81 m/s² and 2 m, prepare about **25 m** ahead along the trajectory. This is a worked test input. Recompute it for a fast car, a new link, a hard turn or a moving landing surface. Within each priority class serve the least slack first. Reserve bytes and worker time for support surfaces and the visible coarse cut. Age optional work within its own allowance.

**Accept** in a virtual-clock test with recorded S1/S5 inputs. Requests for the landing surface must precede optional detail, duplicate observers produce one read per hash, a camera cut cancels stale visual work, and the planner performs zero I/O. Log the predicted and actual time to first use so the coefficient can be tuned from traces.

### Q05 — Read, decode and publish within bounded budgets

**Streaming/runtime · after Q03 and Q04.** Implement a bounded executor for local files and immutable HTTP chunks. Keep selection outside the worker pool. Track `queued → reading → verified → decoded → staged → resident` for each payload and generation. Track collision, mesh, material and light readiness independently. Check the declared size and digest before decoding, limit decoded size, coalesce readers of the same hash, and discard stale completions. Use a byte-limited CPU queue and a per-frame GPU upload allowance. Publish after the render fence or at a simulation tick boundary as appropriate. Reclaim only unpinned resources after their last reader completes. The Paris HTTP endpoint already serves whole files and a separate demand query. First ship independently addressable chunks with ordinary GET. [Existing HTTP service](../crates/osage-hologram-stream/src/http.rs) · [Paris light publication](../worlds/paris/native/src/light.rs)

For M1 implement a fixed 60 Hz falling capsule in the fixture. Integrate gravity into velocity, sweep from the current to the proposed pose, stop at the earliest time of contact and record the supporting surface ID. Use this same step with local and HTTP data. The boot bundle pins a skyline cut, the spawn area's conservative walkable surfaces and a safe spawn transform. Preserve individual vertical layers and openings. Only a coarse shape explicitly certified for support in that volume can substitute for a missing collider. If the next swept volume lacks any certified support/clearance data, the authority stops at the last verified pose and signals the hold. Continue rendering, fetching and accepting input. Resume from that pose when ready, with bounded input replay. When swapping a loaded floor, transfer active contacts by surface ID and apply the replacement atomically. A resource limit first sheds distant mips and optional probe detail.

**Accept** S1/S5 over 1,000 seeded approaches with zero fall-throughs, wrong-deck landings, double contacts or blank frames. The deliberately late page must cause a recorded proxy use or hold, and the hold must release within two simulation ticks of verified readiness. Test hash failure, cancellation after decode, a full queue, memory pressure and a second camera. On a healthy link the controlled replay must complete without a hold. Record actual bytes, high-water marks and p99 slack.

## Drawing the district

### Q06 — Instance submission and visibility

**Render · after Q03 and Q05.** Extend `Scatter` with a cooked instance source. Keep one draw batch per compatible mesh, material, cell group and pass. Store transforms, variation seeds, local bounds and LOD indices in contiguous buffers. Apply conservative cell frustum tests on the CPU, then test per-instance projected error. On capable adapters, compact visible indices on the GPU and issue indirect draws. Try hierarchical depth occlusion only after the simpler path is timed. Use previous-frame occlusion conservatively, invalidate on a camera cut, and expose a full-visibility diagnostic. On T1 or devices without the required features, use CPU selection and ordinary instanced draws. Shadow and ray passes choose their own conservative cuts, keyed to the same object IDs. [Scatter pipeline](../crates/osage-props/src/lib.rs) · [Render plugins](../crates/osage-render/src/lib.rs) · [wgpu capabilities](https://docs.rs/wgpu/30.0.1/wgpu/struct.Features.html)

**Accept** when S1 submits ≤10% of the district's source triangle instances at the frozen aerial viewpoint, keeps 99% of reference silhouette pixels within 2 px, and S2 cuts main-thread p95 mesh preparation and visibility time by ≥30% against entity-per-level submission on L4. Compare visible pixels to the conservative CPU oracle over 200 camera positions. Count false occlusion of visible test objects, which must be zero. Measure CPU, GPU, allocations and shadows separately. Retain the previous path for small scatter sets if its total cost wins.

### Q07 — Near meshes, the ring and distant incoming light

**Render/light · after Q03 and Q05.** Wrap the existing Paris light producer in an adapter exposing centre readiness, an immutable tile key and upload acknowledgement. The city streamer owns budgets and readiness. The light producer owns its codec, probe selection details and layer pool. Keep the last complete mapping until its replacement is ready. This is the integration boundary for work already underway. Start with the measured five-probe ring. Try choosing up to three valid contributors per surface point using direction and depth agreement. Use mesh albedo only with a compatible light bake, with a floor on the albedo divisor. For a changing door or passing vehicle add dynamic geometry and local lights, mark stale bake inputs by revision and blend corrections when a new bake becomes available. [Ring shader](../worlds/paris/native/src/light.wesl) · [Paris renderer](../worlds/paris/native/src/street.rs) · [Bake and ring trials](../research/10-incoming-light.md)

**Accept** on S0 with the picture gates above and ≤0.05% pixels unseen by any representation in the fixed camera. At 1280 × 720 on Iris Xe target ≤33.3 ms p95 on the four-cube walk, measured with GPU pacing. On S1, crossing a representation boundary must produce zero all-black transition frames. Log per-layer allocation, occupancy, contributor count and time-to-ready. Ship the five-probe path if the adaptive version misses either image or time threshold, and leave the failed threshold visible on the milestone.

### Q08 — Traced lighting and temporal reconstruction

**Render/Solari · after Q01 and Q06.** Split the experiment in three. First capture a neutral diffuse wall, masked railing, skinned walker and moving emissive lamp in an original scene. Record unfiltered realtime, filtered realtime and a converged path-traced reference at fixed exposure. The existing study found a filtered floor radiance of 0.88–0.89 relative to raster, while its reference was 0.94–0.97 on the same setup. Second, use motion, depth and normal agreement to reject old samples after disocclusion, cuts, resizing or a material revision. Normalise spatial weights and test constant radiance explicitly. Third, meter acceleration-structure builds, refits, instances and memory. Use coarse ray proxies where appropriate, and test masked geometry and an animated proxy against the silhouettes seen by raster. [Ray integration](../crates/osage-render/src/raytracing.rs) · [Denoiser](../crates/osage-render/src/denoise.rs) · [Shader](../crates/osage-render/src/denoise.wesl) · [Reservoir sampling paper](https://research.nvidia.com/labs/rtr/publication/bitterli2020spatiotemporal/) · [Temporal filter paper](https://research.nvidia.com/labs/rtr/publication/schied2017spatiotemporal/)

Run full resolution, then a lower internal lighting resolution with depth-aware reconstruction, under identical camera paths. Count the cost of reconstruction and resets. **Accept** when mean filtered radiance on constant patches changes ≤2% from the input, the static floor is within 5% of the converged reference, moving edges leave visible history for ≤2 frames, and S2 meets the T4 pacing budget. Require a fixture for the pinned Solari dependency before attributing a discrepancy to it. Devices that cannot create the required pipeline select the raster path and record that capability in their receipt. A raster result qualifies for its raster tier.

### Q09 — Time, surfaces, weather and reflections

**Render/technical art · after Q07 and Q08.** Put a world-owned weather state (tick, sun direction, cloud amount, rain rate, wind and surface wetness) through the Paris world descriptor/components. Extend the existing sky, shadow and material plugins. Author roughness, normals, material scale and drainage masks for stone, asphalt, metal, glass, foliage and water. Blend a physically plausible wet layer into the surface model. For standing water, start with local reflection probes and a screen-space pass on T3, then evaluate the traced reflection on T4. Run wet and dry tyre/foot contact against the same surface material identifiers. Bind traffic lights, windows and lamps to time of day. [Rendering programme](03-rendering.md) · [Sky](../crates/osage-render/src/sky.rs) · [Ground material](../crates/osage-render/src/ground.rs) · [Kart rain](../worlds/kart/native/src/rain.rs) · [Texture container](https://registry.khronos.org/KTX/specs/2.0/ktxspec.v2.html)

**Accept** locked noon, dusk and rainy night views plus the moving tunnel transition in S2. An off-screen lamp still has a defined reflection fallback, a covered patch stays dry and a dynamic actor casts a shadow at close range. Score luminance on registered material patches against matched reference renders (within 10% on diffuse midtones), ghost duration against Q08, and timing against each tier. Inspect wetness continuity at UV and cell boundaries. Keep deterministic weather samples in the replay and precompute far-material mips in linear light.

D-407 adds [daytime rain reflections and river impacts](../knowledge/oracles/grenelle-route-geometry.md#rainy-river) to the Grenelle visit. The mirror adds a scene pass on refresh. D-408 [reuses it during short transverse steps](../knowledge/oracles/grenelle-route-geometry.md#daytime-rain-mirror-motion) in manual rain. D-409 [closes the regional wave loop and follows lighting under reduced motion](../knowledge/oracles/grenelle-route-geometry.md#regional-river-loop).

D-357 and D-358 exercise [covered paving](../knowledge/oracles/grenelle-route-geometry.md#rain-cover-in-the-passage) and a [shared 30 Hz shower](../knowledge/oracles/grenelle-route-geometry.md#regional-shower-replay) in the Grenelle browser visit. D-359 adds [directional rain](../knowledge/oracles/grenelle-route-geometry.md#directional-rain) with a shared shelter projection for streaks, impacts and wet paving. D-360 extends [shelter to Passy](../knowledge/oracles/grenelle-route-geometry.md#passy-rain-cover) across the street and frontage batches, including night highlights. D-362 tests [Passy asphalt and concrete](../knowledge/oracles/grenelle-route-geometry.md#passy-street-materials) against a continuous reference slab across two batches. D-363 checks [shop parallax](../knowledge/oracles/grenelle-route-geometry.md#passy-shop-windows) during a lateral walk. D-365 compares [window irradiance](../knowledge/oracles/grenelle-route-geometry.md#passy-window-light) with area quadrature. D-366 checks [wet window reflections](../knowledge/oracles/grenelle-route-geometry.md#passy-wet-window-reflections) with the source in and out of view. The [recovery camera](../knowledge/oracles/pedestrian-impact.md#direct-sun-during-recovery) also tests a moving pedestrian shadow under two fixed solar elevations. These local trials leave the S2 tunnel sequence, calibrated references, shared physical material response and tier budgets open.

## Movement, people and vehicles

### Q10 — Fixed-step contacts and a multilayer character controller

**Physics · after Q02 and Q05.** The headless `osage-dynamics` crate supplies Rapier and Jolt adapters for the native city experiment. Compare their integration and cost on the fixtures before selecting a region backend. Exchange body ID, shape handle, pose, velocity, material ID and a tick-stamped contact event. Cook boxes, capsules, static triangle surfaces and convex compounds offline. Load broad-phase bounds per cell. Sweep fast bodies continuously and use contact manifolds with stable feature IDs. At each Paris region tick run two fixed 1/60 s simulation steps, accumulating simulation time independently of frame rate. Test stairs, slopes, ceilings and moving supports with a swept capsule plus step-up, slide and ground snap. Keep support ID and local contact point while the supporting body moves. The current walk grid remains an adapter for old streets. [Current walking rules](../worlds/paris/world/src/walk.rs) · [Region schedule](../crates/osage-server/src/region.rs) · [Kart golden tests](../worlds/kart/physics/tests/golden.rs) · [Rapier determinism conditions](https://rapier.rs/docs/user_guides/rust/determinism/)

The region computes authoritative contacts on the CPU. The GPU animates skin, particles and optional visual deformation. Use cell-local f32 for the solver and integer cell origins for world placement. Pin compiler, solver settings and insertion order for repeatability. Cross-platform prediction starts with the capsule. Enable exact joint prediction only for a platform pair that passes its own bitwise replay. Otherwise render interpolated server poses. **Accept** when S1/S5 keep their support guarantees, a lift carries a standing actor within 2 cm over 10 s, stepping the same input at different display rates produces the same authority hash, and the existing kart native/Wasm goldens still match. Measure contact island count and solver time under S3 load.

The resident Bir-Hakeim lift passes the standing-capsule criterion on both native solvers. The platform travels 3 m up and 3 m down in 600 steps at 60 Hz. The greatest displacement of the foot from its starting point in platform coordinates is 0.151 mm on Rapier and 2.838 mm on Jolt. Both solvers report the lift on all 600 steps and each reproduces its poses and contacts at simulated display rates of 30, 60 and 144 Hz. This result covers a vertical, level platform in a fully loaded sector. The same district in paged Rapier reproduces all 601 states and 1,200 contact witnesses of the resident run while five detailed collision pages load and two are evicted. The passenger stays supported throughout both phases of the trip. Stairs and slopes still require their own controller tests. [District comparison](../worlds/ville-paris/check-paged-lift.py) [Reproducible lift check](../worlds/ville-paris/check-lift.py)

### Q11 — Population, locomotion and independent levels of detail

**Simulation/animation · after Q03 and Q10.** Seed persistent district residents, activities, pedestrian crossings and animal routes. Use a tiled walkable mesh for multi-floor areas with explicit stair, door and crossing links. Start with two crossing routes and a blocked door. Test the Recast offline builder and small server-side corridor queries. A far agent stores ID, activity, route segment, progress and clock. Promote into local avoidance and foot placement for interaction, retaining velocity and animation phase. Visual LOD uses screen size (full skin, reduced rig/mesh, pose atlas). Animation samples at proposed 60/20/5 Hz by prominence. The server selects AI/physics activity by proximity to *any* relevant actor and predicted contact. Active dynamic bodies always use the same fixed physics step. A distant on-screen crowd can be cheap while an off-screen imminent collision gets a full step. A quadruped uses its own rig map, stance and gait phases. [Human skeleton and clips](../crates/osage-humans/src/lib.rs) · [Existing spectators](../worlds/kart/native/src/crowd.rs) · [Walkable mesh and tile queries](https://recastnav.com/)

The Bistro height-field implementation now takes patrol endpoints, plans around static obstructions, and steers two walkers around a shared corner at 30 Hz. A closed passage and a passage too narrow for the body each yield no route. The multi-floor, streaming and population checks below remain open. [Walk-grid routing](../knowledge/algorithms/walk-grid-routing.md)

A [native Grenelle window trial](../knowledge/modules/paris-native.md#planted-shoes-on-the-grenelle-approach) tracked a rendered shoe vertex over 20 complete near walk stances. Its horizontal path was 1.164 cm at p95 while the bodies travelled 63.97 cm over the same stances. A repeat produced nine complete stances and 1.264 cm at p95. Both runs encountered frequent animation transitions. These transitions, dense S3 population and promotions remain open.

**Two-sided bridge population (D-699, D-700).** The optional
[bridge population](../knowledge/algorithms/paris-bridge-patrols.md)
(efe5241c) keeps 16 junction patrols and moves 16 to four bridge
tracks. Both simulations admitted 32 walkers over 1,800 ticks.
The longest stationary interval fell from 2.567 to 0.767 s.
Two walkers crossed the sampled bridge gate versus zero in the
control. All 10,608 deck probes passed. The minimum projected
gap to the first two metres of the arrival route is 2.732 m.

In one 640 × 336 SwiftShader frame, the client had 30 loaded
roots, 23 inside the camera bounds. Two server actors were absent
from that sample. The test does not distinguish asset readiness
from interest filtering. Projected width grew from 35 to 339 px,
with 988 direct pixel changes, 92 draws and 137,229 triangles
versus 252 pixels, 128 draws and 194,015 triangles for D-698.
The poses and visible counts differ. These observations establish
a wider distribution, without establishing a frame-time gain or
a realistic street density.

**Accept** on S3 and on a round trip out of scope. Preserve IDs, gait phase and route progress at every promotion. Target planted-foot slip <3 cm over one planted phase at p95, no jump >5 cm on promotion in a continuous walk, and no route through the closed door. A second client seeing the same actor keeps the same activity and root pose. Report population by AI, physics, animation and mesh level separately, along with planning calls and skinning time. Fail a test that silently reduces the prescribed population.

### Q12 — Articulated contact, ragdoll and recovery

[D-338](decisions.md#d-338--match-the-settled-pose-to-an-authored-rise-before-tuning-more-keys) tests [pose matching](../knowledge/algorithms/recovery-entry.md). D-339 tries the optional authored rise in the live patrol before the procedural fallback. D-340 [reduces foot travel](../knowledge/oracles/pedestrian-impact.md#mirrored-entries-and-foot-travel) but leaves the matched share at one of 24 transfers in the crossing sweep.

D-435 and D-436 measure the [first push and last palm plant](../knowledge/oracles/pedestrian-impact.md#first-push-with-arm-support)
on three matched starts. The [transfer controller](../knowledge/algorithms/rise-transfer.md)
holds planted hands and feet while the body shifts. The pressure
test still finds moments outside the support area during the rise.
For the [assisted back rise](../knowledge/oracles/pedestrian-impact.md#unloading-the-palms-on-the-back-rise)
the largest minimum hand share over ticks 48–52 is now 89.31%.
The [crouch correction](../knowledge/oracles/pedestrian-impact.md#balance-through-the-crouch)
reduces the worst missed moment from 500.3 to 352.5 Nm. The
[second heel roll](../knowledge/oracles/pedestrian-impact.md#heel-support-during-extension)
raises planar support from 22 to 40 of 118 samples and reduces peak
foot-only load from 1461.9 to 1302.6 N. The [release adjustment](../knowledge/oracles/pedestrian-impact.md#release-under-load)
reaches 41 supported samples and moves the worst miss to tick 22
at 310.6 Nm. The last paired support still requires at least
99.02% hand share even though the visible palms have already lifted.
The browser closes
the [visible seated gap](../knowledge/algorithms/rise-seat.md) on both meshes.
From rest through tick 24, the [skin replay](../knowledge/oracles/pedestrian-impact.md#visible-seated-contact)
also reduces peak lower leg penetration from 25.11 mm to below 0.001 mm
on the level test surface. This leaves physical support unchanged.
The [post-rise pivot replay](../knowledge/oracles/pedestrian-impact.md#rendered-pivot-pressure)
now checks the rendered skeleton against the supporting sole vertices.
With [5 mm of knee extension reserve](../knowledge/oracles/pedestrian-impact.md#extension-reserve-during-the-pivot)
the full segment model at 30 Hz measures 313.03 mm mean miss
without trunk correction and 1.30 mm with it. The pressure point
falls inside the support area in 656 of 720 observations. All 64
misses occur on held-out idle phases. At 60 Hz the same turn improved
from 346 to 1,100 passes in 1,488 observations. The worst estimated
pressure miss remains 160 mm.

These trials cover the matched recovery path on level ground.
The bonnet and quadruped gates below require separate evidence.

**Physics/animation · after Q10 and Q11.** Bake a rig profile from an openly licensed skeleton. Map pelvis, torso, head and limbs to capsules/convex parts, with mass fractions, inertia, local joint frames, swing/twist limits, motors and collision exclusions for adjacent bones. Author a second profile for a four-legged animal. Implement `animated → driven joints → free joints → recover → animated` with explicit entry conditions and a cooldown. Seed bodies from current and previous model-space bone poses, including root and support velocities. Blend joint motor strength down on impact. Derive the visible skeleton from solved poses. On rest, find a safe capsule pose and select a face-up/face-down recovery clip. [Human rig interface](../crates/osage-humans/src/lib.rs) · [Joint constraints](https://rapier.rs/docs/user_guides/rust/joints/)

For the bonnet fixture, run broad phase on swept actor/car bounds, solve continuous time of first impact, then form contacts with point, normal, material pair and effective mass. The solver applies opposing impulses to both dynamic bodies at the contact point, including angular response and friction bounded by the normal impulse. A proposed compact contact record contains tick, both IDs, feature IDs, local anchors, unit normal and accumulated normal/tangent impulses. Use it for audio, replay and diagnostics. Close clients need the root and selected joint rotations. Distant clients need root, mode and phase. The authority alone changes physical mode.

**Accept** 100 drops on static and moving bonnets and 100 quadruped side contacts. Require finite poses, ≤2 cm sustained penetration after the first two substeps, joint limits within 5° after settling and one impact cue per contact episode. In an isolated two-body fixture with gravity, damping and external drives disabled, linear momentum drift must stay under 1% of initial incident momentum. On level ground the supported body must settle without visible jitter and recover with <5 cm root discontinuity. Log failure seeds, joint error and contact work. Use a driven platform as the fixture before Q13 supplies the complete vehicle.

The native city pilot now exercises the passive human and a freely moving solid on the road at Bir-Hakeim. Its grid pairs 100 incoming states with a bonnet initially at rest or in motion. The checker measures top-face overlap, the final gap at the anchors and angular error at elbows and knees. The reference scene and measurements for the four-legged rig and recovery have their own acceptance cases. [City replay and commands](../knowledge/modules/ville-paris.md) · [Physics adapters](../knowledge/modules/osage-dynamics.md)

The [quadruped side contact trial](../knowledge/oracles/quadruped-side.md) sends a nine-part mechanical rig into both flanks of an initially stationary suspended vehicle at five speeds from 2.4 to 4.0 m/s and ten longitudinal offsets. With optional resistance at all eight hinges, 88 of 100 approaches settled within four seconds, up from two with free hinges. All 100 settled by 7.77 s. Peak overlap was 0.6686 mm and peak final hinge error was 0.00863°. Each of 100 contact episodes produced one cue. The [folded rise](../knowledge/algorithms/quadruped-rise.md) now returns all 100 to a standing pose with a maximum trunk step of 18.741 mm. Nine require a 20 mm preparation shift. After cooldown the [three-cycle direction preview](../knowledge/oracles/quadruped-side.md#direction-preview) completes 420 mm on all 100 approaches, nine in reverse. The one-cycle choice stopped early on two. The roll and walk remain kinematic. The [chassis forecast](../knowledge/algorithms/recovery-chassis-forecast.md) checks rises and strides at constant linear and angular velocity. Actuator control, turning, braking and predictions for other vehicles remain open.

In the [animated departure trial](../knowledge/oracles/pedestrian-impact.md#animated-departure), two named samples initialise the 15-part pedestrian on the suspended vehicle clock. Temporary motors hold the sampled posture during flight and fade over 100 ms at the first positive impulse against either the road or the chassis. A [grounded recovery trial](../knowledge/oracles/pedestrian-impact.md#grounded-recovery) starts from the final solved transforms. The offset pedestrian slid off the moving car, settled on the road and rose from a face-down pose. The largest pelvis step was 28.02 mm. The [walking clip](../knowledge/oracles/pedestrian-impact.md#walking-clip) trial now transfers two Walk_Loop samples to the rig and reconstructs the skeleton through recovery. The largest part centre error was 5.30 µm. A [regional patrol](../knowledge/oracles/pedestrian-impact.md#patrol-handoff) now supplies the two latest fixed steps and returns to its original waypoint after recovery. A separate [automatic approach](../knowledge/oracles/pedestrian-impact.md#predicting-contact) sweeps the physical limbs against the rotating chassis before each step. The region transferred control on the same step that first loaded the chassis at 4 m/s. The host must opt into this check. The [impact sound trial](../knowledge/oracles/pedestrian-impact.md#impact-sound) measured 224 contact episodes over 200 drops and emitted one cue per episode. The mono source survived replay with different block sizes. The [spatial skeleton trial](../knowledge/oracles/pedestrian-impact.md#spatial-skeletons) sends the pelvis and mode to both SDK replicas and limits the detailed pose to anchors within 12 m. Each client reconstructed six poses in its near interval and lost the detail entity on leaving range or returning to ordinary walking. The optional [native pose override](../knowledge/oracles/pedestrian-impact.md#physical-skin) now applies these poses to both dressed body profiles. The CPU skinning trial measured less than 0.86 mm vertex displacement from the uncompressed reference over 205 snapshots. Visual inspection, frame-time measurements and simultaneous physical pedestrians remain open.

The optional [visit driver](../knowledge/oracles/pedestrian-impact.md#visit-driver) now runs the swept handoff and recovery on the region clock. In the through crossing the same patrol resumed at regional tick 300. Under a stopped car the actor remained physical through tick 550. The clear-road control preserved all 180 sampled car transforms.

The [wall recovery replay](../knowledge/oracles/pedestrian-impact.md#solid-wall-and-patrol-return) exposes a motion quality gap. The torso rises as a unit and dips into a squat. The three authored targets preserve joint anchors but do not establish credible support. Review hand and foot planting, weight transfer and pelvis height against a documented human reference. The [wall query timings](../knowledge/oracles/pedestrian-impact.md#recovery-wall-cpu-trial) only measure collision checks. The [tucked transfer trials](../knowledge/oracles/pedestrian-impact.md#ground-transfer-results) reduced foot travel on horizontal drops. The [prone hand trial](../knowledge/oracles/pedestrian-impact.md#prone-hand-trial-2026-12-17) adds a short two-hand plant. The [palm trial](../knowledge/oracles/pedestrian-impact.md#palm-reach-results) covers displayed hand placement. The [knee transfer trial](../knowledge/oracles/pedestrian-impact.md#knee-to-foot-results) advances foot contact on prone starts. The [foot release trial](../knowledge/oracles/pedestrian-impact.md#offset-release-results) checks toe clearance after an offset impact. The [supine trial](../knowledge/oracles/pedestrian-impact.md#supine-transfer-results) improves mean pressure alignment during the transfer from the back. The [back push](../knowledge/oracles/pedestrian-impact.md#supine-hand-support-results) bridges lift-off with both hands. The [release trial](../knowledge/oracles/pedestrian-impact.md#supine-release-results) reduces the pressure peaks after the push and before extension. The [sole trial](../knowledge/oracles/pedestrian-impact.md#supine-sole-results) reduces visible penetration on both rigs without changing physical contacts. The [heel roll](../knowledge/oracles/pedestrian-impact.md#supine-heel-results) brings both feet down through hand release but leaves a 435 mm static gap at tick 55. A [human reference comparison](../knowledge/oracles/pedestrian-impact.md#human-reference-results) finds unchanged hip and knee peaks at the rig stops. The [trunk trial](../knowledge/oracles/pedestrian-impact.md#trunk-and-pelvis-results) reduces the peak pressure error on the fixed plant while increasing the error just after hand release. [Moving landings](../knowledge/oracles/pedestrian-impact.md#moving-foot-midpoint-results) retain their previous timing. Balance after release, detour foot sliding and a matched human trajectory remain open.

### Q13 — Road vehicles, traffic and mutable props

**Vehicle/world · after Q09 and Q12.** Add one four-wheel road vehicle to Paris with a convex chassis, four suspension queries, spring/damper forces at wheel contact points, and bounded longitudinal/lateral tyre forces tied to material wetness. Share the fixed CPU step with authority and encapsulate driver controls separately from presentation. A lane graph supplies directed lanes, speeds, stops, signals and queue slots. Seed traffic, promote kinematic distant vehicles into solver bodies ahead of contact, and carry their wheel/root velocities through the transition. The first mutable prop is a bollard with an anchored and a detached state. Commit the transition once and invalidate affected visual and collision nodes by revision. [Kart handling baseline](../worlds/kart/physics/src/lib.rs) · [Object hierarchy](06-objects.md) · [Paris world](../worlds/paris/world/src/lib.rs)

**Accept** a dry/wet braking pair from 15 m/s (wet distance must increase for the declared tyre pair), a kerb traversal, suspension settling and the moving-car variant of Q12. On S3 all eight near vehicles clear the junction after two complete green cycles with a clear exit. On S6 the bollard stays detached after unloading and returning. Record stopping distance, pitch/roll, wheel loads and stuck-agent count. Preserve the kart's original handling and golden results.

In the [straight signal control](../worlds/ville-paris/visit/junction-traffic.md#straight-signal-control), four of eight chassis cleared in each cycle on both surfaces. A [moving approach with 32 vehicles](../worlds/ville-paris/visit/junction-traffic.md#moving-approach-with-32-vehicles) promoted the eight nearest drivers before braking and kept 24 distant cars moving. A [regional mixed trial](../worlds/ville-paris/visit/junction-traffic.md#autonomous-walkers-and-vehicles-on-one-clock) routed 32 of 128 autonomous pedestrians across the lane and held the first vehicle for 116 steps of green until the crossing cleared. These trials use synthetic geometry. The [Passy convoy](../knowledge/oracles/grenelle-route-geometry.md#passy-convoy) clears eight physical cars in two greens on the S6 avenue triangles. Its straight lane and signal plan are illustrative. Competing approaches, animals and the live transition from walking to contact remain open.

In the separate [suspended chassis trial](../knowledge/oracles/pedestrian-impact.md#suspended-road-chassis), the 15-part passive rig landed on the four-wheel chassis at 100 matched initial states per speed. Upper face overlap peaked at 13.40 mm from rest and 16.09 mm at 2.8 m/s after the first two impact substeps. The scene uses a flat dry road. The separate recovery trial covers an offset drop. Live patrol activation and cue counting remain open.

On the Grenelle bridge, the regional chassis stopped from 15 m/s in 114 fixed steps on the dry calibration and 193 on the wet calibration. Its four wheels remained supported throughout both runs. Two fresh admissions per surface reproduced the entire trajectory on the tested host. Recasting four wheel rays against the visible meshes gave a maximum point difference below 0.01 mm across 4,356 hits. The populated visit retains all 48 existing content roles. In the public SDK trial two readers agreed on the vehicle pose and 256 pedestrian poses matched the control. A 0.15 m raised strip from the shared engineering fixture has since been crossed head-on and at 5°. The bridge road's 44 vertical faces are 1.60 m deck sides. The two candidate junctions have five mapped approaches each, with zero road support hits in the 1,514 centreline samples. The cached traffic direction on the separate bridge segment opposes the direction of the braking pilot. Junction traffic, a surveyed kerb and moving-car contact remain open. [Braking and replay](../knowledge/oracles/grenelle-road-braking.md) · [Visible wheel contact](../knowledge/oracles/grenelle-wheel-view.md) · [Regional admission and SDK observation](../worlds/ville-paris/visit/road-vehicle.md) · [Junction coverage](../worlds/ville-paris/visit/junction-traffic.md)

In the optional bollard visit, a nearby authenticated player can detach the 1.08 m cast-iron post. Both browser predictors place the visible and collidable surface from the same revision. After a page reload, revision 1 is present on the new session and a collision query inside the new worker hits the post in its fallen location. The activated region persists the successful operation under the original entity ID. After 1,096 numbered steps on the same regional connection, the prop left the player's subscribed cells and re-entered with the original ID and revision 1. Across six approaches to both poses, the shared native and WebAssembly contact solver reduced the largest pre-acknowledgement discrepancy in the browser from 375.735 mm to 2.278 mm. The short bridge trial establishes the prop interaction for S6. Its full playable route still requires the courtyard and the return across the river. [Durable mutation](../knowledge/algorithms/mutable-bollard.md) · [Browser and worker results](../worlds/ville-paris/visit/bollard-page.md)

The extended S6 visit has a playable entrance through the southwest wall of IGN building `BATIMENT0000000241922939`. The original inner ring supplies the courtyard footprint; the paving, passage and fittings are authored. The travelling visitor can go from the courtyard to the Passy side of the bridge and back while a second page stays near the post. The 658.70 m physical path has the same eye coordinates in the plain and dressed scenes. Their 39 collision shapes are identical. The three detours in the separate 849.70 m regional SDK circuit include an additional visit to the old quay door before the courtyard and Passy. [Playable visit](../worlds/ville-paris/visit/courtyard-route.md) · [Independent geometry and controls](../knowledge/oracles/grenelle-route-geometry.md)

**A second visitor closes the door (D-733).** The second local
session walked 4,968 inputs from its bridge spawn and waited outside.
After the first visitor reached the court, the second closed the
door. The first saw revision 2 and reopened it at batch 244 before
crossing at 248. The trip retained D-732's distance, both ordered
waypoint lists and finish errors. This tests two local WebSocket
sessions in one headless browser. Combining D-723's retreat with
a second closure after arrival produced revisions 4 and 5, a
reopening at batch 250, a crossing at 254 and a 258.45 m trip
ending 0.322 m from the start.

**Back to Bir-Hakeim (D-732).** At the courtyard arrival the
[municipal guide](../knowledge/modules/paris-city-live.md) offers
a return on request. The local browser kept the same walker for
255.09 m and 10,944 accepted inputs. The independent track check
found all nine approach points in both orders. The walker reached
the courtyard within 0.376 m at batch 228, crossed the far opening
and door again at 233 and 248 and finished within 0.325 m of the
bridge start. This covers the prescribed path with the door open
on return. Arbitrary detours remain outside the guide.

**Returning to the street (D-723).** The municipal guide restores
the entrance cue on a reverse crossing before arrival. The local
browser trial entered at batch 209, returned outside at 212, closed
and reopened the door, then re-entered at 215. The independent
segment check agreed on all three batches. The visitor passed the
far opening at 230 and finished at 234 after 131.04 m, within
0.377 m of the target. This checks a retreat through the same
opening. It does not cover detours around other buildings.

**Through the passage to the courtyard (D-722).** The municipal
guide now continues beyond D-721's threshold. The same nine approach
points led to the door at batch 209, the far opening at 224 and
the courtyard arrival at 228. The 5,472 accepted inputs covered
127.68 horizontal metres and ended 0.376 m from the authored target.
The browser requires an observed admission and a final radius of
0.45 m. The independent Python check also verifies both crossings
against their finite segments. This is a fixed itinerary. The full
local island and Passy circuit still covered 2,091.21 m.

**From Bir-Hakeim to the shared door (D-721).** With
`&guide=courtyard` the [municipal visitor](../knowledge/modules/paris-city-live.md)
can face each turn with C or the on-screen button. The original
bridge start took 5,016 accepted walking inputs to cross the open
door. The 210 samples covered 117.05 horizontal metres and reached
the nine approach points at batches 0, 27, 55, 93, 96, 130, 167, 199
and 202. The largest projection difference was below 2 nanometres
against the Python conversion. This measures arithmetic agreement,
not surveyed accuracy. The test uses a single local member. Both
orientation controls recovered from a deliberate quarter turn.
The guide follows authored turns and ends at the threshold.

**Courtyard door in the municipal view (D-720).** The [city
camera](../knowledge/modules/paris-city-live.md) now offers a nearby
player a button and an E shortcut. Anonymous visitors see the state.
Two local memberships in one headless tab observed the same three
changes across opening, closing and reopening. The municipal player
then walked through the passage in 576 accepted inputs. The prompt
disappeared beyond the entrance. The test starts at the doorway
and uses a development credential.

Two independent keyboard players now meet in the covered passage with the 32-person district population. Each saw the other player and the same moving pedestrian at two distinct positions. One page used the authored courtyard lights at night, the other used the wet surfaces and rain animation. Both returned to revision 1 of the bollard after it left their area of interest. The occupied run covers the courtyard branch. The full daylight circuit above covers Passy. The local footstep timing trial is recorded under Q18. Reference-device response and frame pacing remain open. [Two-browser encounter and captures](../worlds/ville-paris/visit/occupied-passage.md)

## Sharing a world across clients

### Q14 — Interest, snapshots and prediction

**Network/SDK · after Q02 and Q10.** Build a cell-to-entity index in the region. For each session intersect spatial interest with permitted subscriptions, include its controlled actor and required global state, and diff the result against its last membership. Use addressed sends for enters, full snapshots, changes and leaves. Apply the same filtering on join, periodic full volatile refresh and permission changes. Existing region-wide public worlds keep their current policy. Budget near transforms first, coalesce obsolete transforms for a slow peer, and keep reliable state bounded. Add a receive-side simulation tick floor to reliable snapshots for negotiated peers so an old datagram arriving after re-entry cannot overwrite fresh state. Keep tick floors aligned across the two SDKs. [Region replication](../crates/osage-server/src/region.rs) · [Region router](../crates/osage-region-link/src/lib.rs) · [Rust replica](../crates/osage-sdk/src/world.rs) · [TypeScript replica](../packages/sdk-ts/src/world.ts)

Predict only the local controlled movement from sequenced inputs. Return authoritative state with the last applied input. Replay remaining inputs, correct the physics pose at once and smooth the visual difference separately. Interpolate other actors between snapshots and bound dead reckoning. Extend the kart predictor's tested pattern to the new character controller. Legacy sessions without a tick floor use ordered reliable state for entities subject to leave/re-entry, preserving the same visibility rules. [Existing predictor](../worlds/kart/client/src/prediction.ts) · [Protocol v0](../spec/README.md)

**Accept** when native and TypeScript receive identical lifecycles for a join, exit, rapid re-entry, late datagram, revocation and reconnect. Run S3/S5 with WebTransport and with WebSocket fallback. Check the bandwidth and server tick gates, zero out-of-scope values and <10 cm local capsule position error at p95 during ordinary walking under the S5 link. Log correction size and convergence time after a real collision separately.

### Q15 — One authoritative answer to a shared interaction

**World/network · after Q10 and Q14.** Build S4 as a sporting tag rule in the example world. Add a narrow world action-dispatch hook to `osage-world-module-api` and the region for allow-listed world actions. Core device and delegation actions keep their current handlers. Reuse the existing reliable `ActionRequest/ActionResult` envelopes. Register a world-specific action and result schema and advertise the capability. A click creates a local *pending* effect and sends the controlled entity, input sequence, view tick, origin and unit direction. The server derives permissible origin/range from its history and the world's rules. Validate ownership, time window and rate, reconstruct the historic target poses **and moving blockers**, intersect the first eligible shape, then commit the final result on the authority's current tick. Initial history window 200 ms. Reject older requests explicitly. [Action envelopes](../spec/proto/osage/v0/protocol.proto) · [World interface](../crates/osage-world-module-api/src/lib.rs) · [Region dispatcher](../crates/osage-server/src/region.rs)

Persist an outcome keyed by world, actor incarnation and action sequence for a bounded replay window. Commit the outcome and the target's state change atomically, and return the same outcome to a duplicate request from the same actor. Reliable discrete state carries the new result revision to the target and entitled observers. The originator resolves the pending effect using the correlated result. Volatile pose datagrams continue independently. A reconnect reads current state and the last accepted action revision. A miss has a final result too. World authors choose scoring or consequences.

**Accept** the open, blocked, moving-blocker and expired cases at 100 m. One press has one result under duplicated delivery and a disconnect between commit and reply. At S5 latency, pending feedback appears by the next local frame, and a confirmed result arrives within one RTT plus two region ticks at p95 in the absence of reliable-stream retransmission. Log the full latency distribution with retransmission enabled. A delayed transform cannot undo a committed outcome.

### Q16 — Two regions with a single writer per object

**Distributed simulation · after Q14 and Q15.** Extend the single-region router to serve two fixed regions with an overlapping band. Add durable ID allocation by non-overlapping ranges, a monotonic world tick and a coordinator that fences writes by owner epoch. Reserve the existing ID range on upgrade. Keep a shadow copy of an approaching actor, its contacts, pending inputs, recent outcomes and pose/blocker history. Protocol for a handoff is prepare at tick N, acknowledge snapshot and subsequent deltas, then commit ownership for N+k. Old owner serves through N+k−1. Resolve the commit in one durable owner record. Readers and event sinks reject stale epochs. If the new authority or coordinator cannot acknowledge, pause transfer at the verified boundary. Recover from the last committed owner and journal position. Chart the outcome of a cross-border contact as a single ordered event with a stable ID, assigning one solver owner to the interacting island. [Region link](../crates/osage-region-link/src/network.rs) · [Existing remote-region test](../crates/osage-server/tests/region_elsewhere.rs) · [Region proposal](05-regions-and-light.md)

**Accept** after 1,000 crossings and injected process stops before and after the commit. Preserve entity ID, exactly one writer and one contact outcome. Tick the destination from the transferred state. Compare both clients' final revisions to a one-region oracle. Rerun S4 with the actor, target and blocker on different sides, querying read-only neighbouring history at the same world tick. An unavailable history produces an explicit unresolved/rejected attempt. Durable state wins on rejoin.

**Independent light experiment**, after Q07 as well. Exchange revisioned border probes in the two-region fixture, tagging coordinate frame, bake time and sequence. Read only the preceding turn's neighbour field, cap work per turn, and retain the last valid field on delay. Switch a lamp near the boundary. Compare edge luminance to a single-region bake over five turns and measure bytes and time to settle. Initial adoption gate ≤5% steady-state luminance error and ≤1 MiB/s per shared face on the fixture. If it misses either, ship local probes with the baked outer boundary. The ownership tests run with either light source. [Proposed border experiment](05-regions-and-light.md)

### Q17 — Browser city client and remotely hosted content

**Browser/SDK · after Q05 and Q15.** Add a Paris view to the three.js client using the negotiated world schema and Q02 manifest. Pass the cooked geodetic origin, orientation and content base URL through the world configuration to the gateway, which currently sends empty `content_base_url` and absent `earth_frame` values. Populate those existing fields of `WorldDescriptor` for Paris. Advertise the Paris manifest digest alongside them through the Paris world component and retain the light-port field for existing clients. Serve immutable glTF, texture mips, lightweight meshes and browser code from a static origin or CDN. A controlled session still exchanges state with the gateway. A recorded route can read all inputs and data from the static host. Use an explicitly configured cross-origin policy when assets are on another host. Start with the pinned WebGL renderer, instancing, CPU level selection and streamed mips. Then try three.js WebGPU indirect draws under feature detection using the same assets and scene fixtures. [Web client](../packages/client-three/src/main.ts) · [Gateway welcome](../crates/osage-server/src/gateway.rs) · [Paris descriptor](../worlds/paris/world/proto/paris/v1/paris.proto) · [Browser engine survey](../research/02-web-engines-webgpu.md) · [three.js renderer](https://threejs.org/docs/pages/WebGPURenderer.html)

**Recorded replay recovery (D-686).** The [municipal replay](../knowledge/modules/paris-city-replay.md)
survived two WebGL losses in a fresh software Chromium profile.
At tick 11,910 the restored image matched exactly after browser
cache eviction with no new requests. A second loss while moving
preserved the tick and allowed playback to restart. The bridge
shadow rendered three times in total. This checks resident assets
on loopback. Live snapshot recovery and hosted GPU trials remain
open.

**In-flight block recovery (D-687).** A third context loss
during a held sample read preserved tick 11,999 in district 16.
Rejecting that cancelled read caused no retry. A subsequent seek
to tick 12,020 delivered district 15 with one fresh request.
The stationary shadow rendered four times across all three losses.

**Static replay export (D-688).** The [site export](../knowledge/modules/paris-city-replay.md#static-site)
on D-678 and the 4–35 prepared directory produced 376 files
totalling 6,017,314 bytes plus a 65,141-byte receipt. Two builds
matched. A same-length edit to the final sample block prevented
publication. A generic static loopback server supported four
district transitions and three WebGL recoveries on SwiftShader.
The 640 by 480 callback p95 was 283.3 ms. Remote hosting, the
720p reference device and a controlled world session remain open.

**Separate static origins (D-689).** The [two-origin check](../knowledge/modules/paris-city-replay.md#separate-data-origin)
observed Chromium reject a readable HTTP inventory before the
data service allowed the player origin. With explicit access and
timing headers, every payload used the data origin. Four district
transitions and three WebGL recoveries passed. Only the descriptor
and receipt changed relative to the single-origin build. Both
servers ran on loopback. This does not measure internet delivery.

**Shared visit frame (D-690 and D-691).** Two SDK sessions on
the populated D-660 visit received the configured content URL
and matching manifest digest. Both readers checked the declared
Grenelle frame and 36.78 m NGF-IGN69 datum. Two control vertices
matched the local model within 0.009 mm. This measures transfer
precision only. The optional EarthFrame remains absent under
D-251 pending a verified ellipsoidal height. The populated visit
used two [ID blocks](../knowledge/algorithms/entity-id-reservations.md)
per region.

**Shared walker positions (D-692).** The [atlas converter](../knowledge/algorithms/paris-walker-frame.md)
matched the Python cooker within 4 nm across 46,334 samples on
4–35 and 644 on 28–26. One origin-centred affine transform missed
by up to 2.566 mm on 4–35. Each live SDK check observed 13 poses
and 24 acknowledged steps over 0.560 m. The resulting location
loaded the bridge and municipal boundary. This checks live data
under Node. Browser integration remains open.

**Live camera (D-693).** A [municipal browser session](../knowledge/modules/paris-city-live.md)
joined the D-660 region on WebSocket with the matching D-678 atlas,
with no controller recording supplied. The first-person view
advanced 1.11998 m for 48 acknowledged inputs. While WebGL was
lost, the displayed input stayed at 24 and the SDK reached 48.
The restored camera displayed 48 and rendered a fresh shadow.
The three sampled positions matched the Python conversion.
This is a loopback SwiftShader test with discrete movement.
Hosted S4, continuous input and visible peers remain open.

**Continuous input (D-694).** The [live browser](../knowledge/modules/paris-city-live.md)
completed 37 steps on one held key. From the last received position
when input stopped, 7 cm remained on release, 7 cm on blur, zero
on graphics loss and 13.33 cm on a running release. In this trial
the server applied 122 numbered steps including both button batches.
These are distances between confirmed poses in a loopback trial.

**Live district walkers (D-695).** With `walkers=1`, the headless
[city check](../knowledge/modules/paris-city-live.md) measured
32 skinned actors after restoration, a changing calf pose and
0.356 mm maximum root error rounded up on the sampled frame.
The check applied 120 steps across 45 paints. Moving actors
invalidate mirror reuse. Pixel visibility and device cost remain open.

**Direct crowd and physics loading (D-697, D-698).** Across three
640 × 336 software trials, hiding the 32 district roots changed
242, 235 and 252 direct pixels. Each restoration reproduced every
RGBA byte. These rigs cost 128 draws and 194,015 triangles per
direct view, excluding the contact batch and reflection. In the
last sample their roots were 44–55 m away, clustered across 35
horizontal pixels. This confirms collective visibility only. The
last trial deferred the 2,050,249-byte Rapier module through 125
accepted inputs. A subsequent local walker requested it once and
stood within 2 cm of the test floor. Compressed bytes, local cold
start delay and GPU time remain unmeasured.

**Illustrative skyline walls (D-701, D-702).** The optional
[fitted bays](../knowledge/algorithms/paris-wall-bays.md) cover
263 wall panels on the 39-building page. All 5,299 triangles
retain their positions and ordering. The original 64,782 bytes
grow to 100,212 with shorts or 88,809 with bytes. On the D-700
arrival view after context restoration, the compact attributes
match the wider RGBA frame exactly. Compared with plain shading,
21,707 pixels change at 640 × 336 with identical triangle and
call counts. This measures the direct view with frozen reflection.
Facade accuracy, motion aliasing and device cost remain open.

**Municipal pedestrian shadows (D-703–D-705).** The optional
[bridge shadow](../knowledge/algorithms/paris-bridge-shadow.md)
darkened 547 direct character pixels by up to 49 display levels
in a 640 × 336 software frame. The two nearest qualifying rigs
[projected onto asphalt](../knowledge/algorithms/recovery-sun.md)
changed 12 pixels by up to six levels. With road reception of
the static shadow disabled, the same links changed 209 pixels
by up to 31 levels. The viaduct already shades much of this
footprint. Both effects retained the draw and triangle counts
and restored the same RGBA buffer. Across 47 paints including
two graphics losses, depth was rendered three times. Filtering,
joint extraction and fragment work still need a device budget.

**Accept** when a fresh browser profile on the reference laptop runs S1 and joins S4 from hosted URLs, with no local helper process on the player's machine. Test WebGL2 and available WebGPU separately, cancel stale requests, simulate an evicted cache and a lost graphics context, and rehydrate from the latest snapshot. The T1 web route targets 720p at 33.3 ms p95. Compare cell selection, contact outcomes and entity IDs with native/headless, and label unsupported browser/GPU combinations explicitly. Confirm a basic v0 client can still join.

### Q18 — Sound, camera and feedback from world events

**Audio/client · after Q12, Q13 and Q17.** Use the workspace sound engine and its material voices for city events. The native impact replay already uses its listener and contact synthesis. Extend this to a scene with bounded voices. Let world material pairs choose footstep, tyre, scrape and impact sounds. Derive loudness from contact impulse/sliding speed, deduplicate by contact episode, and blend distant sources into district ambience. Use a room/portal graph and a few priority occlusion queries for the tunnel and interior. Use the same event IDs on native and Web Audio clients. Add camera collision sweeps and damped follow modes for walking, riding and getting up. Surface pending/confirmed interaction feedback and a visual equivalent for the essential sound cues. [Sound engine](../knowledge/modules/osage-sound.md) · [City impact playback](../knowledge/algorithms/city-contact-sound.md) · [Procedural vehicle sound](../worlds/kart/components/sound/src/lib.rs) · [Paris camera and walker](../worlds/paris/native/src/walker.rs)

The road visit now sends [nearby contact onsets](../knowledge/oracles/pedestrian-impact.md#nearby-sound) on the solver clock. A Rust SDK reader sampling every second regional tick recovered all four events across two encounters. Its mono source matched 19,200 reference samples. The [Web Audio route](../knowledge/oracles/pedestrian-impact.md#web-audio) schedules these strikes on eight independent voices. Five offline Chromium renders placed the first audible sample at frame 1,081 for a 3.43 m path and substep six. The [native source](../knowledge/oracles/pedestrian-impact.md#native-audio) now uses the same bank under the walking camera. Its first 4,800 stereo frames differed from the worklet by less than 1e-9 per sample in that trial. The [passage trial](../knowledge/oracles/pedestrian-impact.md#impact-through-the-passage) now filters the same strike with the replicated door in both poses. The worklet measured −6.04, −13.95 and −25.93 dB at 250, 1000 and 4000 Hz. Native and worklet samples differed by at most 1.76e-8. The [software impact timing trial](../knowledge/oracles/pedestrian-impact.md#impact-caption-and-software-output) captured caption pixels and stereo samples. Requesting 128 frames on the nearby sound graph reduced absolute skew p95 from 61.3 and 59.7 ms to 32.6 and 33.5 ms in two runs of 20 strikes each. The shorter buffer showed more clock drift. Live contact motion and device loopback timing remain open.

Shared browser visits show [directional captions](../knowledge/modules/paris-sound-cues.md) for nearby player footsteps and road impacts even with audio disabled. The visitor can switch captions off separately. The SDK replay shows one caption for the first valid contact and none for duplicate admission. The [native walking HUD](../knowledge/modules/paris-native-contacts.md) also shows vehicle impacts and remote player steps without a device. The native audio output reserves eight voices for impacts and eight for steps. With one limestone step at 2.5 m/s and a fixed 3.43 m path, both renderers began at frame 480 and agreed on all 40,960 stereo values. The [moving listener replay](../knowledge/oracles/pedestrian-impact.md#moving-listener-and-grounded-footsteps) now matches 491,520 stereo frames across 20 steps through the courtyard. Independent histories keep a second walker from retargeting the first. Displayed-frame timing remains open.

In road visits the region now captures the support material and step number before sending a [remote footfall](../knowledge/oracles/pedestrian-impact.md#regional-footfalls). Two replicas agreed on all seven contacts across an asphalt and paving boundary. Native and WebAssembly playback matched over 286,720 samples after dropping the first copy of each event. Chromium also reproduced these samples with one continuous mixer using all 141 messages delivered to the second player. The silent recording tap matched 208,896 complete stereo frames. In the [step caption trial](../knowledge/oracles/pedestrian-impact.md#regional-step-captions-and-software-output) the shipped hint gave 27.7 and 27.5 ms absolute software skew at p95 across 21 steps per run. The interactive hint gave 54.0 and 57.1 ms. The [D-273 skinned shoe replay](../knowledge/oracles/pedestrian-impact.md#skinned-player-landings) now ties the regional walking interval to half the authored cycle. Each body showed eight alternating landings for eight strikes with 31.7 ms absolute p95 skew on the simulation clock. On the [straight running replay](../knowledge/oracles/pedestrian-impact.md#running-contacts) both models showed ten alternating contacts with absolute p95 skew of 27.5 and 31.6 ms. The [mixed replay](../knowledge/oracles/pedestrian-impact.md#changes-of-pace) removed a spurious landing at the return to walking. All nine contacts matched their sounds at 30, 60 and 120 draws per second. The [bounded draw projection](../knowledge/oracles/pedestrian-impact.md#between-player-updates) reduced nearly stationary intervals from 381 to 66 of 496 at 120 Hz. On the [original sideways trajectory](../knowledge/oracles/pedestrian-impact.md#lateral-player-travel), steering reduced the worse of the two bodies’ p95 shoe displacements from 762 to 56 mm at 120 Hz while preserving chest orientation. Peak swing speed rose from 25 to 36 m/s. [Steady run projection](../knowledge/oracles/pedestrian-impact.md#steady-running-gaps) reduced this to 19.4 m/s with unchanged landing times at the cost of up to 6.7 cm more lead on an unexpected stop. Corrections can still produce abrupt movement. Physical loopback and live presentation timing remain open.

On the S6 browser route an optional audio control plays the local asphalt footfall from each 0.75 m of grounded travel. A regional confirmation or a camera correction does not advance the stride. On two ordinary authenticated visits, 13 distance crossings each matched 13 attacks in independent software recordings. Event-to-software-output p95 was 40.3 ms on the page predictor and 42.0 ms on the worker in the first pair. Under a separate 2.40 s UI stall four worker footsteps remained audible at their walking cadence. Rejoining through a new WebSocket in the same document cleared the old stride on both predictors. [Reproduction and PCM measurements](../worlds/ville-paris/visit/footstep-page.md)

On the populated route the actual supporting triangle now selects the asphalt or limestone voice. Both browser predictors crossed each boundary in both directions at about 1.40 m/s. All 82 recorded attacks matched their expected heel and sole samples. Repeating the runs on the old manifest produced a further 82 asphalt attacks. Physical output latency remains unmeasured. [Material trial and recordings](../worlds/ville-paris/visit/footstep-materials.md)

The optional S6 courtyard manifest places the visit door between the existing passage walls. Two authenticated clients observed revisions 0, 1 and 2 as the visitor opened and reclosed it. At fixed positions 2.10 m apart, a native replay of these states traced the sound through the same portal and crossed the timber sheet only when closed. Independent measurements on the stereo recordings found 6.04, 13.95 and 25.95 dB of attenuation at 250, 1,000 and 4,000 Hz. The largest error from the authored targets was 0.075 dB. Reclosing reproduced the initial WAVs exactly. The published result covers direct sound with stationary endpoints. The live browser comparison below covers a moving visitor. Physical device output remains unmeasured. [Recordings and reproduction](../worlds/ville-paris/visit/courtyard-door.md) · [Door authoring](../worlds/ville-paris/visit/courtyard-door-authoring.md)

On the optional browser route, a visitor can listen to a fixed source in the passage, operate the replicated door and walk to the source side. The eye pose and the geometry select delay, panning and per-band transmission. A stereo tap on each worklet distinguishes the remote source from the walker's own feet. To measure direct sound on the source side with a closed door, the visitor opens the door, walks through and closes it again. The regional simulation and both browser predictors use the same finite leaf for walking contact. [Physical crossing procedure](../worlds/ville-paris/visit/door-contact.md) [Live listening trial](../worlds/ville-paris/visit/courtyard-door.md#listening-during-the-browser-visit)

The [browser walking camera](../knowledge/modules/grenelle-walk-camera.md) sweeps a 20 cm sphere on every moving draw. The optional trailing view damps the camera arm. On the [S6 return walk](../worlds/ville-paris/visit/s6-camera-clearance.md), the original first-person trajectory stayed identical. The trailing view cleared the near corners by at least 10.1 cm across the four registered runs. The [native walking camera](../knowledge/modules/paris-native-camera.md) now sweeps the placed street geometry. In a separate replay on the registered triangles, both native modes matched the browser within 0.106 mm. The [browser vehicle cameras](../knowledge/modules/paris-road-view.md) replayed both 100 m crossings from aboard and behind. The eye stayed at least 1.30 m from the static scene across the solver and both SDK streams. The [native observer](../knowledge/modules/paris-native-ride.md) replayed the same 10,296 camera samples within 0.063 mm of the browser. The [native recovery camera](../knowledge/modules/paris-recovery-camera.md) kept at least 1.5 m of viewing distance across all 75 recovery samples beside a synthetic wall. The fixed arm fell below that distance on every frame. The selected arm took one extra sphere cast. The [browser recovery view](../knowledge/modules/grenelle-recovery-view.md) reproduced the native eye within 0.002 mm on that trace and rendered both body variants in software Chromium. A [recorded physical recovery beside a solid wall](../knowledge/oracles/pedestrian-impact.md#solid-wall-and-patrol-return) now exercises the solver, the blocked walking cells and the camera on a flat test road. The walker returned around the wall in 90 regional ticks after resuming. In the 75-frame software replay the selected camera cleared the floor and wall by at least 0.778 m. The browser and [native walker](../knowledge/modules/paris-physical-walker.md#short-detail-gaps-on-the-native-client) each held the previous complete pose for 33.3 ms on the same three frames. Live camera checks on the registered city route remain open.

The [single bonnet recording](../knowledge/oracles/pedestrian-impact.md#one-bonnet-strike-on-a-shared-recording-clock) puts decoded sound 6.23 ms before the first sampled contact pose on a stationary vehicle. This offline trial leaves live loopback unmeasured. [Keeping animated fingers](../knowledge/oracles/pedestrian-impact.md#preserve-authored-finger-rotations-on-physical-walkers) reduces male finger penetration from 88 to 2.43 mm in the browser replay. The remaining whole-mesh peaks are 36.31 mm at the male calf and 32.99 mm at the female pelvis. The [extended hand trial](../knowledge/oracles/pedestrian-impact.md#hand-reach-in-the-shared-profile) reduces peak mesh intrusion to 27.5 mm on the male body. It remains experimental because the wall and stopped-car server trials failed with that profile.

The [native passage tests](../knowledge/algorithms/paris-passage-routing.md) now cover two doors in series and a competing open detour. Closing both leaves reduced the test strike by 12.06 dB. The [browser module](../knowledge/modules/paris-passage-web.md) matched the native attenuation within 0.01 dB in a controlled worklet trial. Chromium verified the replicated paths. The [connected Grenelle arrival](../knowledge/oracles/pedestrian-impact.md#connected-courtyard-arrival) now carries sound through one hinged door and a free exit across 12.074 m. Native and web replay differed by at most 4.09e-9 per sample. The moving replay uses a synthetic trajectory. A live network walk with synchronized display and output measurements remains open.

The [shared door button trial](../knowledge/oracles/door-recovery.md#door-action-timing-plan-2026-12-16) separates a trusted click, the first visible button label and the decoded action result. Chromium software rendering showed the next action after 670.5 and 801.9 ms. The two receipts took 79.0 and 68.9 ms. The pending label never reached a measured paint. A [40-click comparison](../knowledge/oracles/door-recovery.md#rendering-the-pending-action) allowed a stationary writer to yield one draw after submitting the action. Button paint p95 fell from 559.9 to 459.5 ms. Authority p95 rose from 82.0 to 86.1 ms. Neither group showed the pending text. Presentation backlog and common-PC measurement remain open.

The [S6 browser voice budget](../knowledge/oracles/pedestrian-impact.md#s6-browser-voice-budget) reserves eight local steps, eight nearby steps, eight impacts and eight courtyard voices. On [road visits](../knowledge/oracles/pedestrian-impact.md#continuous-car-in-web-audio) one nearby slot carries the continuous car. Chromium and the native reference agreed within 4.48e-8 across 16,384 samples. Under simultaneous overload the three worklets admitted 32 starts, including after reset. The live T1 device trial remains open.

The [controlled tunnel drive](../knowledge/oracles/paris-tunnel-drive.md) records 12 seconds of vehicle motion and stereo audio across a 90 m covered section. An optional listener room in osage-sound limits the late return. The recorded interior gained 1.58 dB relative to open-road playback. The residual crossed the measurement threshold at 3.20 and 9.35 s, with the chassis crossing at 3 and 9 s. A [wet asphalt run](../knowledge/oracles/paris-tunnel-drive.md#matched-rolling-noise-recordings) at identical speed raised the rolling component by 4 dB and the combined interior recording by 2.61 dB with one car voice. In the separate [steering trial](../knowledge/oracles/paris-tunnel-drive.md#steering-on-dry-and-wet-asphalt) both source recordings first diverged from their rolling and engine controls seven samples after steering began. Applied lateral power excites the existing voice. A [glancing wall trial](../knowledge/oracles/paris-tunnel-drive.md#sliding-along-a-finite-wall) drives body scrape from a sliding work estimate in the same voice. The [Grenelle facade trial](../knowledge/oracles/grenelle-road-braking.md#building-surfaces) uses mapped collision walls on a test pavement. Longitudinal wheel slip and material calibration remain open. This authored street leaves the mapped S2 route, connected rooms and live T1 budget open.

The [native road listener](../knowledge/modules/paris-road-native-audio.md#native-vehicle-checks) now follows one regional car alongside eight impact and eight footstep slots. At 3.43 m its software source first emits at frame 480. The 10 ms propagation delay excludes device latency. A live tunnel crossing on the mapped route and the combined T1 timing trial remain open.

The [S2 route cook](../knowledge/oracles/paris-road-stations.md) checks the selected direction of each mapped road axis and measures two finite portal crossings. The dry and wet test drives put the listener 360 ms behind the chassis at both boundaries. The archived Bir-Hakeim deck controls direction only. The Alma road sequence, lane evidence and opening locations remain outstanding.

**Municipal walking feedback (D-706).** The material-tagged
D-700 revision (c531a951) preserves contact geometry. The
[confirmed stride check](../knowledge/algorithms/paris-city-footsteps.md)
selected asphalt at arrival and paving in the courtyard.
A silent Chromium worklet reported two asphalt onsets over
1.68 m after context restoration. The 24 inputs during graphics
loss produced no cue or onset. Another 1.12 m after muting
produced one visual cue and no onset. This tests local feedback
on acknowledged distance. Actual sound output latency, turning
error and remote municipal footsteps remain open.

**Stride material at boundaries (D-819, D-820).** On each of
c531a951 and 5be8f77b the [confirmed stride check](../knowledge/algorithms/paris-city-footsteps.md)
reduced wrong material selections from 120 to zero over 840
straight crossings near the asphalt and paving boundary. The
municipal client now samples support where the stride threshold
was crossed. It also checks for WebGL loss before acknowledging
a drawn pose or feeding local movement to the sound graph.
The silent browser run on c531a951 retained the last displayed
input through loss, resumed with two asphalt attacks and kept
one cue while muted.

**Grouped turns (D-821 through D-823).** The municipal stride
counter uses acknowledged commands to reconstruct short bends
when free movement matches the region's endpoint within 0.1 mm.
On a synthetic six-second right-angle zigzag, grouped confirmations
now recover 11 walking and 31 running strikes, up from 7 and 22.
The [turn sweep](../knowledge/algorithms/paris-city-footsteps.md)
matched individual strike positions within 0.1 mm and selected
the same material on both test manifests. Reversals still use
the chord on legacy visits.

**Regional stride evidence (D-824, D-825).** The offline Rust
grid and the grouped client agreed on 38 strikes against lamps,
114 while sliding past them and 13 through turns. Reversals
lost 13 of 13. A local spatial fixed visit can now add a
[two-byte count](../knowledge/algorithms/paris-stride-evidence.md)
to each published movement pose. In a separate WebSocket test,
40 six-command groups returned exactly to their starting point.
The SDK client recovered three walking and ten running strikes
with the count and zero without it. Clipped groups retain the
chord. Regional handoff and bandwidth under load remain open.

**Municipal listener (D-707, D-708).** Two SDK players on
c531a951 supplied behind and ahead indications at 7 and 8 m.
A second [silent browser run](../knowledge/modules/paris-city-live.md)
turned sideways and reversed the listener. Over the first
200 ms of each remote step, left/right squared sample sums
were 0.000284/0.308289 and 0.218375/0.000136. The dominant
channel agreed with each caption. Muting preserved indications.
Turning off indications suppressed them. This comparison uses
direct sound, without the detailed route's portal filtering.

**Municipal door transmission (D-709, D-710).** The connected
court variant 5be8f77b uses the [same portal path](../knowledge/algorithms/paris-city-footsteps.md)
as the detailed route. With the verified street-side foot point
and either the indoor eye or the courtyard arrival, the same
WebAssembly paving strike retained 15.505% of its open energy
through the closed panel. Reclosure reproduced the first buffer
exactly. In a separate silent browser document the stationary
listener produced one accepted ground strike and two path updates
with its original ID, despite a repeated opening notification.
The probe supplies the door states directly. The separate two-client
bridge run checked stereo reversal outside the cells.

**Municipal door crossing (D-711).** Arrival fixture c5a55172
changes the D-709 walk start. Two independent WebSocket memberships
share one silent Chromium tab. The listener stayed 0.795 m outside.
The court operator opened, closed and reopened the door, ending
0.476 m outside after 240 accepted inputs. Across revisions 0–3
the remote worklet acknowledged seven strikes with closed-panel
energy multipliers (0.25, 0.04, 0.0025) or unit gains when open.
The check requires a strike in each phase. It measures routing
at the worklet boundary. Device latency and the ±3 dB acoustic
target still need separate measurements.

**Exposure on a walking camera (D-719).** The [moving eye
check](../knowledge/algorithms/paris-city-exposure.md#oracle)
uses the municipal controls after the remote operator disconnects.
The server accepted 576 inputs. The 25 horizontal positions agreed
with the Python projection within 1.17 × 10⁻¹⁰ m. The 21 inward
batches took the eye from −2.475 m to 9.283 m relative to the
door. The gain peaked at 3.365 times and returned to unity 917 ms
after the first zero target on the court side in one SwiftShader run.
At 3.124 m all 194,560 green values rose relative to unity gain.
Neither settled exterior view had a green increase. No channel newly
saturated in these three pairs. This measures a software traversal,
including scheduling time. The meter still ignores view direction.

**Optional passage exposure (D-718).** At the D-711 street
eye, [camera adaptation](../knowledge/algorithms/paris-city-exposure.md)
settled at 1.420 times gain with the door open. The ceiling patch
green percentile spread rose from 7 to 8 codes without additional
saturated channels. Frame counts of 30 draws without visitors and
39 with visitors were unchanged by the curve. The camera requests
extra paints during adaptation. This checks one stationary eye and
a synthetic clock. Walking exposure and device cost remain open.

**Remote shoes on courtyard paving (D-731).** The [shoe
projection](../knowledge/algorithms/local-shoe-contacts.md#municipal-paving)
now follows the nearest two visible remote players within 35 m.
The 840-input visitor test sampled the receiver from above at the
street, passage and courtyard stations. Contacts darkened 731, 627
and 637 pixels respectively in the green channel. No changes were
observed beyond 26 cm from the joints, or after lifting both
links by one metre. The courtyard page retained three draws.
This covers the authored paving only.

**Animated visitors in the shaded court (D-730).** The
[skinned lighting](../knowledge/algorithms/paris-passage-skin.md)
now shares the paving sky field. Three isolated renders of each
pose separate passage and yard effects on a moving visitor. The
extension left the street and passage centre unchanged, affected
2,744 pixels at the courtyard exit and darkened the final pose
with 2,749 changed pixels. The isolated visitor retained four
draws. The browser test covered 25 poses in a two-member region
with 840 accepted remote inputs. The 128 × 192 comparison does
not measure frame pacing or validate the lighting against photos.

**Opposite walls in the glazing (D-729).** The [courtyard
reflection](../knowledge/algorithms/paris-city-courtyard.md#opposite-wall-reflections)
uses the ten roof edges. The largest distance discrepancy across
192 shader probes was below 0.13 mm against the same walls split
into triangles. Disabling the reflection changed 15,986 pixels by
at least two green codes in the court frame. The view retained
25 draws and 56,757 triangles. The reflected walls are simplified
and exclude moving people. GPU time remains open.

**Courtyard glazing (D-728).** The [casement finish](../knowledge/algorithms/paris-city-courtyard.md#casement-depth)
uses the 42 existing glass quads. Curtains and a rear picture
respond to the camera through the original frames. Collapsing
their depth changed 16,949 pixels by more than three green codes
in the 640 × 304 court view. The camera retained 25 draws and
56,757 triangles. The interiors are illustrative. Reflections
of the opposite wall remain open.

**Exposure in the shaded courtyard (D-727).** The [live
meter](../knowledge/algorithms/paris-city-exposure.md) now reads
the courtyard sky field during the final three metres of the passage.
In the 576-input trial the camera settled at 3.78 times gain in the
court and unity on the street. The paving patch gained seven green
codes of percentile contrast without new clipping. The court view
retained 25 draws and 56,757 triangles. The measurement compares
two renders of the same view. No reference photograph was used.

**Courtyard daylight (D-725 and D-726).** The [roof opening
field](../knowledge/algorithms/paris-court-sky.md) estimates diffuse
sky fractions between 0.0071 and 0.0169 across the paving. A one-cell
extension and overlap with the passage remove a bright strip at
the exit. The live 640 × 304 court view darkened 22,158 pixels
on paving and 172,660 on the building and fittings by more than five
green codes in separate comparisons. The street control had zero
such changes. Both court comparisons retained 25 calls and 56,757
triangles. The 4 KiB field is shared. The lower facade gradient
and reflected fraction remain approximations. The exposure meter
still returns to street gain on entering the dark courtyard.

**Passage surface relief (D-724).** A [shared tile](../knowledge/algorithms/paris-city-passage-light.md)
modulates the street and court openings in opposite directions at
the bevels of the paving and lining. The moving camera shows the
change mainly on the paving. On the fixed open view, 9,395 pixels
changed by at least two green codes with no new clipping. The
direct render retained 30 draws and 56,817 triangles, adding a
174,762-byte mip chain and one filtered sample on mapped surfaces.
The change does not add geometry. GPU time remains unmeasured.

**Exposure against the municipal sky (D-717).** The [mixed
enclosure calculation](../knowledge/algorithms/paris-city-passage-light.md)
replaces the fixed colour coefficients on the textured passage
and animated visitors. Four of 22 inward stations had net brightening
in D-716. None did on the repeat. Both exterior pairs remained
identical. The isolated actor used four draws in either mode.
The open frame without visitors retained 30 calls and 56,817
triangles. Switching to closed-panel lighting with the geometry
held open reduced 95,797 pixels by more than five green levels.
The passage is darker and the ceiling joints have low contrast.
Neither these RGB comparisons nor the diffuse balance test measure
real illuminance or visual adaptation.

**Walking through the two light transitions (D-716).** After
the four panel states the same peer continued out to the street,
then walked 11.76 m to the court. The [paired camera](../knowledge/algorithms/paris-passage-skin.md#oracle)
sampled 22 stations on the inward leg. At depths −2.716 and
9.046 m relative to the door the effect changed zero RGB pixels.
At 3.444 m it changed 2,759 pixels and reduced the summed 8-bit
RGB codes by 152,611. Both versions used four actor draws per
station. The first run allowed 8 cm of pose error and observed
4.67 cm. Waiting for agreement within 1 cm yielded matching
horizontal positions at all 25 samples in the repeat. This
is a synchronization gate, not a latency result.

Near each mouth, some poses were brighter with the illustrative
aperture model than with exterior shading. The signed difference
depends on pose and view. Absolute colour changes fell towards
both openings. Calibrated exposure and frame timing remain open.

**Light on animated visitors (D-715).** The [skinned vertex integral](../knowledge/algorithms/paris-passage-skin.md)
uses the two openings and shared door state. On one live traversal
23,727 pixels darkened and 447 brightened by over ten red levels
relative to exterior shading at the same pose. Moving the light
volume 30 m away left all RGB pixels unchanged in the on/off pair.
The control tests spatial exclusion at a fixed pose. D-716 extends the check to a moving peer. Frame time remains open.

**Light in the covered passage (D-714).** The [two-opening table](../knowledge/algorithms/paris-city-passage-light.md)
adds 25,090 bytes. The summed diffuse factor along the floor centre
line fell from 0.336 at 0.5 m inside each opening to 0.035 at the
midpoint. On the 640 × 304 D-713 street view, 91,257 pixels darkened
by more than ten green levels against the exterior Lambert baseline.
Removing just street light while holding the door open reduced
87,728 pixels by more than five levels. The direct pass retained
30 calls and 56,817 triangles. This measures an illustrative
lighting change without a claim about real illuminance.

**Dressed municipal passage (D-713).** The optional [court page](../knowledge/algorithms/paris-city-courtyard.md)
restores the paving, lining, entrance and casements from the dressed
Grenelle visit. On D-711, hiding the page changed 7,904 pixels with
the panel closed and 112,152 open in a 640 × 304 framebuffer. With
district rigs enabled the two openings changed 91,514 and 107,495
pixels. Both trials also passed the same four audio states and the
physical crossing. The page costs 270,898 bytes and three draw groups.

**Replicated municipal panel (D-712).** The street listener now
sees the same published door used for the audio check. With a 640 × 304
framebuffer inside a 640 × 480 browser viewport
in SwiftShader, hiding the moving leaf changed 180,272 direct pixels
closed and 67,723 open on both cycles with district rigs disabled.
With rigs enabled the ranges were 156,554–180,272 closed and
66,779–67,723 open. The five boxes add up to five mesh draws per
view. The check observes actual repaints and accepted audio events
on the same traversal. It gives no device timing or guarantee about
the appearance of the surrounding facade.

**Accept** a recorded drive into and out of the tunnel, a single bonnet impact and a recovery beside a wall. A loopback recording must put contact sound within 50 ms of its displayed local event at p95. The number of voices stays within a declared 32-voice T1 budget. Compare open/closed door attenuation with the authored target (±3 dB). No camera enters solid geometry on the registered S6 path. Record input-to-first-visible-response on the common PC, separately from authoritative confirmation.

## Content and release

### Q19 — Dress Grenelle and Passy on the Seine

**Passy in the municipal walk (D-740 to D-742).** With the D-709
visit, add `--passy-walk` to the dressed D-735 cook. Two optional
[avenue and frontage pages](../knowledge/oracles/paris-city-passy.md)
add 47,816 and 232,844 encoded bytes and 22,274 triangles. The four
existing layer directory digests stay fixed. These two pages touch
seven 81 m cells. Selecting by bounds alone adds five empty cells.

At Bir-Hakeim use P to head for the shops and R on arrival to turn
back. In the local Chromium test, 9,552 inputs produced 399 observations
including the initial grant. The 17 ordered stops span 543.20 m of
horizontal chords between observations. The same guest reached the
displays within 0.200 m and the bridge within 0.208 m. The 0.9 m
start allowance covers the offset grant. Every subsequent stop uses
0.45 m. The route mixes running and walking and does not measure a
human completion time or give traffic clearance.

On SwiftShader the authored blocks recover 59 book displays and 12
doors. At the final outward pose, disabling the shop projection
changed the green channel by at least two levels at 134,184 of
185,600 pixels. Both views took seven draws. A second enabled frame
matched the first. These illustrative façades still need surveyed
references, other weather conditions and device timings.

**Daylight detail cost (D-743 and D-744).** Normalised RGB8 and
single-channel sign coverage lower the extra shop buffers and base
texture from 1,494,296 to 774,092 bytes. All 185,600 RGB pixels at
the shop arrival matched D-742 on SwiftShader. The browser still
needs temporary canvas readback. Two [pedestrian figures](../knowledge/algorithms/passy-signals.md)
on the municipal avenue add 7,516 bytes at the same one street draw.
Both face the crossing and default to stop. See the [signal probes](../knowledge/oracles/paris-city-passy.md).

**Municipal crossing (D-745 and D-746).** The [kerb trial](../knowledge/oracles/paris-city-passy.md)
uses the original combined S6 bundle. It remains separate from the
D-709 shop trip because the latter changes contacts, kerbs and patrols.
The D-745 spatial run delivered seven followers at the kerb but lost
the lead after parking. D-746 keeps only the public signal carrier
global in this pilot. It costs a car's state per distant viewer.
On the corrected run the same visitor saw all eight cars and the
shader changed from stop to walk and back while the input sequence
remained at 4,272. From the kerb facing the parked lead, the original
layout used 38 calls against 10 with traffic hidden. Hiding the cars
changed 3,356 green samples by at least two levels at 640 × 290.
The municipal view lacks contact shadows and road sound. The
test stops before stepping into the lane.

**Batch the lead (D-747).** The [walking camera](../knowledge/algorithms/passy-convoy.md)
needs no cabin cutaway. On the D-746 kerb view, grouping the lead
with the followers reduced the vehicle calls from 28 to 14 and
total draws from 38 to 24. A separate lead reconstructed from the
same poses matched every RGB pixel on SwiftShader. Extra capacity
costs 920 bytes. This establishes a draw reduction at one pose.
It does not establish a frame time improvement.

**Municipal tyre contacts (D-748).** The [streamed decal](../knowledge/algorithms/road-contacts.md)
uses the visible flat deck and lane paint. It avoids fetching the
1,134,608-byte contact file solely for shading. From the D-747 kerb
the eight cars received 80 shadow triangles in one draw, taking
the total from 24 to 25. At the two-level green threshold the
detailed visit's blue tint brightened two pixels and darkened 685.
Neutral black darkened 705 pixels without brightening any in the
same view. This measures a software render, with no sun direction
or calibrated shadow intensity.

**Passy motor (D-749).** On the same parked convoy the
[one-voice selector](../knowledge/algorithms/passy-motor.md)
picked follower seven at 13.1 m instead of the lead at 53.8 m.
Its equal-power path score was 16.9 times the lead's. The silent
Chromium sink captured 51,200 stereo frames with nonzero energy,
39 controls, one start and no remote steps. Alternating 5 and
5.15 m over 60 synthetic observations reduced switches from 59
to zero at a peak estimated loss of 0.257 dB. Traffic leaves seven
remote step voices. Moving handoffs and perceived loudness remain
untested in the street.

**Two moving motors (D-750).** The [convoy bank](../knowledge/algorithms/passy-motor.md)
keeps both delay lines across a change in distance rank. On a
synthetic pass the D-749 winner went silent for 672 frames (14 ms).
The pair matched the sum of separate renders at every sample over
41,984 stereo frames. Across 512 eight-car configurations the worst
observed loss at either rank was 2.499 dB against immediate selection.
At the [parked kerb](../knowledge/oracles/paris-city-passy.md)
Chromium started two engines and captured 53,248 frames.

Six simultaneous nearby steps fit alongside both cars. At saturation
the three graphs admitted 32 voices. On an i5-1335U, six 32-block
Node runs after compilation measured p95 times of 0.201–0.255 ms
for two motors versus 0.190–0.245 ms for one. The two-motor peak
was 0.967 ms. A separate run during compilation peaked at 2.946 ms,
above the 2.667 ms quantum. These are local render timings. Device
latency, audible quality and replacement by a third passing car
remain open.

**Live lane replacement (D-751).** The [in-flight handoff](../knowledge/algorithms/motor-handoff.md)
keeps the filtered pending emission of a displaced car, bounded by
its last receipt. In the synthetic three-car case the isolated lane
went from 480 silent frames to zero with a 3.43 m incoming path.
A 256-frame residual lease still left a 224-frame gap. Departure,
reset and explicit stop dropped pending audio immediately.

Across five Node runs with two passes each at 32 voices on the
i5-1335U, the median peak of the first five blocks was 0.525 ms
with a cut and 0.575 ms with the handoff, including the control
update on block one. The largest handoff peak was 0.634 ms, or
1.300 ms in a separate run during other tests. Cut trials ran
first. The comparison measures local cost without establishing
device timing. Two preallocated buffers add 38,400 bytes plus
filter state. The live browser checked 51,200 parked stereo frames.
A moving three-car street recording and listening review remain open.

**Vehicle glazing (D-752).** With the optional daylight inventory,
[Passy car windows](../knowledge/algorithms/road-glass.md) borrow
the existing sky texture. At the [parked kerb](../knowledge/oracles/paris-city-passy.md#daylight-car-glazing)
978 pixels changed by at least two channel levels. The daylight
view stayed at 26 calls and 65,562 triangles. Six synthetic rays
matched the expected RGB values and three close views showed no
changes outside the glass. This software comparison measures
direction and coverage. Nearby building reflections, interior
transmission and device timings remain open.

**Passy fronts in glazing (D-753).** The [finite wall test](../knowledge/algorithms/passy-front-reflections.md)
adds 576 bytes per frontage page and a 576-byte shader array with
an integer count. At the original kerb no pixels changed by two
levels. From the shop pavement [the same convoy](../knowledge/oracles/paris-city-passy.md#daylight-car-glazing)
showed 2,784 changed pixels versus the D-752 sky, at 28 calls and
78,078 triangles in either case. The largest error over 50 shader
hits was 0.119 mm against triangle intersections. This measures
the authored layout on SwiftShader. Storeys and windows are simplified.
The street still lacks reflections of roofs, passing cars and end
walls. Device cost for the twelve tests per pane fragment is open.

**Hatchback highlights (D-754).** The [swept sheet normals](../knowledge/algorithms/road-paint.md)
removed the 47.93° maximum normal discontinuity above the belt
while keeping a 31.63° minimum fold at the doors. Three.js at
60° also smoothed the crown but erased that fold. On the
[daylight convoy](../knowledge/oracles/paris-city-passy.md#daylight-car-glazing)
the sky coat changed 986 pixels at two levels with 26 calls and
65,562 triangles in both frames. All eight cars still matched the
separate lead comparison. The box-filtered reflection misses
local occlusion. Device timings and silhouette work remain open.

**Car silhouette (D-755).** The [crowned hatchback](../knowledge/algorithms/road-body.md)
adds 412 triangles per car. The eight parked cars increased the
daylight kerb frame from 65,562 to 68,858 triangles at 26 calls.
At the same roof triangle count the peak vertical error against
the quartic profile fell from 7.943 mm with a uniform grid to
4.898 mm with cosine sampling. The belt stays within the chassis
outline, with a 7.714 mm maximum inset. The [three view masks](../knowledge/oracles/paris-city-passy.md#daylight-car-glazing)
changed while wheel clearance and glazing tests passed. The
original collision envelope and camera remain unchanged. Reference
hardware timings and artist review remain open.

**Daylight interiors (D-756).** The [closed cabin](../knowledge/algorithms/road-cabin.md)
adds 128 triangles per daylight car to the existing trim. The
eight-car kerb view reached 69,882 triangles at 26 draws. Half
opacity changed 975 pixels against opaque windows. The peak sky
reflection difference fell from 101 to 51 levels. At the side eye
2,719 pixels still responded to the building fronts. Reversing two
overlapping instances changed zero pixels with the liner, compared
with 6,140 changes without the cabin. The far windows do not show
the opposite street. Hardware timings remain open.

**Scripted drivers (D-757 and D-758).** The [fixed pose](../knowledge/algorithms/road-driver.md)
adds 276 triangles and the recessed pillar and roof bevels add 16.
At the same Passy kerb, the eight-car SwiftShader comparison reached
72,218 triangles at 26 draws. Removing only the drivers and rims
changed 69 pixels by at least two levels. In three closer views
the opaque control now hides the entire pose. All cars share one
stylised driver without steering or head motion. The test measures
visibility and submission counts. It cannot establish frame time
on the target hardware.

**Vehicle variants (D-759).** The municipal queue now mixes three
hatchbacks, three estates and two fastbacks. The [roof profiles](../knowledge/algorithms/road-profiles.md)
share one chassis and collision shape. In the 900 by 500 side
view the estate added 4,868 silhouette pixels and lost three.
The fastback lost 3,981 and added none. Compared with eight
hatchbacks, 936 pixels changed at the shop-side camera on
SwiftShader. The kerb still used 26 draws and 72,218 triangles.
The trade is six textures carrying 144,672 bytes plus vertex
fetches. Device timing and distinct handling remain open.

**After hours at Passy (D-760).** The detailed route has dry and
wet late-night presets. [Bookshop shutters](../knowledge/algorithms/passy-shops.md#after-hours)
replace all 59 displays and suppress their emission, pavement light
and reflected rooms. The [closing trial](../knowledge/oracles/grenelle-route-geometry.md#passy-shop-windows)
restored both open frames exactly at nine draws. Manual presets
leave individual shop schedules, a shared clock and pedestrian
reactions open. The municipal daytime walk keeps the displays.

**Shared trading hours (D-761).** The detailed visit's optional
[dry day](../knowledge/algorithms/passy-hours.md) starts at 18:00
and repeats every 24 simulated minutes. Two SDK connections with
simulated deliveries agreed at closure and after skipping to opening.
The browser matched the manual day, evening and late frames exactly.
The schedule is common to all bookshops. Live delivery skew, gradual
twilight and pedestrian reactions remain unmeasured.

**Twilight (D-762).** The [shared day](../knowledge/algorithms/passy-hours.md#twilight)
now fades lighting for thirty simulated minutes at dawn and dusk.
At the fixed Passy eye, the largest one-minute mean RGB change was
3.46 byte levels versus 67.99 for the previous instantaneous dusk.
These samples retained the same draw count and the midpoint replayed
exactly. This comparison excludes the river. Its reflection pass
still switches discretely. The sun direction stays fixed.

**Seine twilight (D-763).** The [regional river comparison](../knowledge/oracles/grenelle-route-geometry.md#regional-river-loop)
at a low stationary eye found one pixel changing above five levels
at the day boundary against 186,823 for the full mirror swap.
The fixed camera reused eight of eleven samples around half light.
Refreshing added 33 draws to the eye's 33. These SwiftShader
measurements use frozen waves and exclude device timing.

**Directional daylight (D-764).** The [simulated sun](../knowledge/algorithms/passy-hours.md#solar-direction)
follows an inclined half-circle in the Grenelle frame. At a fixed
shop view 09:00 and 16:30 differed by 21.14 RGB levels on average
at equal direct power. No extra draws were needed. Twilight shades
two directional sources. The high and low manual presets retain
their fixed shadow maps. Moving shadows and calendar calibration
remain open.

**Moving Passy shadows (D-765).** The [street projection](../knowledge/algorithms/passy-sun.md)
adds two depth draws on a new angle near the avenue. Against five
rays per probe, 14 of 2,010 classified road and pavement samples
disagreed across four hours. The test excluded 222 boundary samples.
The largest one-minute dusk change at the shop was 5.15 percent
of the endpoint difference. Small casters, moving actors and
coverage beyond Passy remain open.

**Walkers in shade (D-766).** At two positions selected by
[street rays](../knowledge/oracles/grenelle-route-geometry.md#walkers-in-passy-street-shadow),
the local walker, district player and passer all received the
building shadow. Moving the rigs at a fixed angle required no new
depth draws. Each isolated character retained four eye draws.
Their own silhouettes still do not enter the street depth map.

**Walker shadows (D-767).** The [overhead control](../knowledge/oracles/grenelle-route-geometry.md#walkers-casting-on-passy)
shows two animated poses casting on the street at a fixed solar
angle. The local walker has priority. The nine eye draws and
static depth stayed constant. The shader adds up to thirty capsule
tests per candidate fragment. Hardware cost remains unmeasured.

**Low sun (D-768).** A [ray against the pose envelope](../knowledge/algorithms/passy-sun.md#low-sun)
restored 10,970 shadow pixels beyond the old cutoff at 18:00.
The 512 square crop matched the full segment evaluation byte for
byte while excluding 45.4% of visible candidates.

**Offscreen shadows (D-769).** Sweep district silhouettes away
from the sun into the camera frustum. All seven [camera positions](../knowledge/oracles/grenelle-route-geometry.md#shadows-across-the-frame-edge)
matched forced admission, including five beyond the frame edge.
The selector favours the local and in-frame walkers. Crowds
can displace an offscreen caster.

**Group shadows (D-770).** A [shared joint texture](../knowledge/algorithms/passy-sun.md#joint-texture)
raises Passy admission from two to sixteen poses. The [group test](../knowledge/oracles/grenelle-route-geometry.md#passy-shadow-groups)
matches four isolated footprints and exercises the sixteenth row.
Nine eye draws remain in the crop.

**Joint transfers (D-771 and D-772).** Retain texture rows through
camera rank changes. A [twelve-frame comparison](../knowledge/oracles/grenelle-route-geometry.md#passy-joint-transfers)
with sixteen rigs sent 55,200 bytes against 92,160 for full uploads
and matched every image. Five dense motion steps still required
the full 7,680 bytes each. Hardware timing remains open.

**Traffic in street shade (D-773).** The detailed [traffic receivers](../knowledge/oracles/grenelle-route-geometry.md#vehicles-in-passy-street-shadow)
lost 69.05% to 75.98% of direct red pixels above threshold at
the shaded placement and zero at the clear one. Two followers
in opposite exposures matched the separate renders with 14 eye
draws and no depth refresh.

**Projected cars (D-774).** Moving [chassis volumes](../knowledge/algorithms/passy-car-sun.md)
supplement the tyre patches in simulated Passy daylight. Against
[mesh rays](../knowledge/oracles/grenelle-route-geometry.md#passy-car-projection)
the two orientations reached 99.02% and 97.68% intersection over
union. The eight slots need sixteen vec4 uniforms and a count.

**Vehicle penumbra (D-775).** Eight angular samples lowered
absolute red error by 79.2% and 80.1% against the [112-ray
control](../knowledge/oracles/grenelle-route-geometry.md#vehicle-penumbra).
The softened mask reached 98.69% and 97.50% overlap with centre
mesh rays. Up to eight volume tests per candidate vehicle replace
the single test. Hardware cost remains open.

**Rear lights (D-776 and D-777).** The [regional and local controls](../knowledge/oracles/grenelle-route-geometry.md#rear-light-cues)
brighten the upper rear panels while slowing. Regional speed
samples cannot establish pedal state. The local car can hold
the cue through an occupied crossing. The lead and a packed
follower each changed 612 rear pixels at unchanged draw count.

**Regional brake command (D-778).** The [eight-car test](../knowledge/oracles/grenelle-route-geometry.md#rear-light-cues)
reports a held lead through red, then a release while its follower
still brakes. RoadSound field 6 costs two bytes per chassis sample.
The browser uses speed inference only for older samples. The
reliable pedestrian permission stays independent.

**Live brake observation (D-779).** The [regional browser trial](../knowledge/oracles/paris-city-passy.md#regional-brake-observation)
matched 5,903 fresh car samples with no disagreement across the
eight slots. Eight writes lacked a command. Browser decode to
packing took 17.6 ms at median and 39.4 ms at p95. The rear view
changed 510 red pixels. Transport and display latency remain open.

**Controlled crossing (D-780).** The [shared crossing test](../knowledge/algorithms/road-patrol-crossing.md)
admits a player just before the change, then holds the vehicle
queue through 60 stationary steps and the remaining crossing.
The same input just after the change acknowledges the original
position and the first vehicle receives step 601. This covers
one synthetic lane with no patrols.

**Guided crossing (D-781).** The [regional round trip](../knowledge/oracles/paris-city-passy.md#guided-crossing)
now reaches the shops and returns to Bir-Hakeim on the combined
S6 bundle with the convoy enabled. The visitor waited at both
kerbs and followed 17 stops over 543.20 m. The signal follows
the queue even after all eight cars park. The D-781 visitor reached
the crossing after parking.

**Moving encounter (D-782).** With the [separate encounter plan](../knowledge/oracles/paris-city-passy.md#moving-encounter)
four vehicles passed the waiting visitor. At pedestrian red the
last 24 running inputs were acknowledged without moving the player.
The local browser followed all 17 stops over 543.16 m. The smallest
sampled gap was 0.523 m on screen and 0.587 m in a separate server
trial. Conservative bounds between observations were 0.319 m and
0.537 m respectively under linear relative travel and shortest yaw.
This covers one straight lane on dry pavement.

**Regional road grip (D-783).** The Passy queue samples the
[regional shower](../knowledge/algorithms/paris-weather.md) before
each pair of physics steps. All 28,800 rolling controls over one
cycle matched the expected wet or dry preset. The [braking check](../knowledge/oracles/grenelle-road-braking.md#intermediate-grip)
retained the mapped dry and wet stops. On a level fixture the
intermediate settings increased stopping distance monotonically.
These pilot settings still need measured tyre data.

**Moving in rain (D-784).** The [timed approach](../knowledge/oracles/paris-city-passy.md#regional-grip)
caught 1,462 samples over 1 m/s during rainfall on wet asphalt.
All 21,185 wet and dry controls matched the advertised regional
timeline. Four cars passed the visitor. The municipal road still used
the daylight finish in that trial.

**Wet municipal avenue (D-785).** Asphalt and crossing paint now
reflect the sky and nearby fronts as the road gets wet. The
[fixed camera comparison](../knowledge/oracles/paris-city-passy.md#wet-road)
kept 21 draws across dry, damp and wet views. The isolated test
recovered the dry image exactly. Frame time remains unmeasured.

**Reflected municipal traffic (D-786).** The wet road now tests
the displayed convoy before the fronts. A [mirrored mesh comparison](../knowledge/oracles/paris-city-passy.md#convoy-reflections)
measured 97.66% to 97.89% silhouette intersection over union on a
flat film. The uniform-sky trial kept 21 draws. Its median software
render and readback grew from 106.7 to 126.3 ms. Measure hardware
cost separately before making a frame budget claim.

**Upper windows and stone (D-787).** The twelve illustrative lots
now show offset curtain and room planes in 376 upper openings.
The [aligned glass test](../knowledge/oracles/paris-city-passy.md#upper-floors)
found 51,597 changed samples after a lateral move and zero with
depth disabled. The street view retained 22 draws and the original
ground shop crop. The wet road still reflects simpler front planes.

**Daylight block shadows (D-788).** The live street, buildings
and vehicles receive a fixed shadow from the twelve lots. The
[triangle comparison](../knowledge/oracles/paris-city-passy.md#block-sunlight)
measured 99.25% shadow intersection over union on the live street
crop and at least 99.33% across the two street-length plane tests.
The cache costs one draw per admission and about 5 MiB. The
triangle tests cover horizontal receivers. Vehicle and facade
accuracy remain unmeasured.

**Dry aggregate (D-789).** Passy borrows the verified bridge
colour on equipped inventories and uses local grain otherwise.
The [matched street trial](../knowledge/oracles/paris-city-passy.md#dry-aggregate)
kept 22 draws across uniform, grain and mapped finishes. The two
pages share a single 4 MiB base level. The avenue still lacks
the detailed road normal and roughness maps.

**Pavement at the shops (D-790).** Live visits with walkAlbedo
now share its projection and drying sample across the two street
pages. The [continuous-plane comparison](../knowledge/oracles/paris-city-passy.md#pavement)
found a worst crop mean error of 0.226 green levels at three doorways.
The base texture adds 4 MiB. Detailed roughness remains
specific to the detailed route.

**Rain shelter (D-791).** The building page now shelters both
paving strips according to the peak regional wind. The
[triangle comparison](../knowledge/oracles/paris-city-passy.md#rain-shelter)
measured 99.38% shelter IoU for vertical rain and 96.95% for the
authored wind. The largest projected cell dimension was 11.73 cm,
below the detailed route's 20 cm grid pitch. The two projections
differ, so this alone does not establish higher accuracy. Budget
2.5 MiB for depth and colour and one additional draw on admission
or direction change. Runoff and wind shifts remain open.

**Regional streaks (D-792).** On a live visit with the shared
paving, 529 columns now follow the shower clock near the shops.
The [fixed street test](../knowledge/oracles/paris-city-passy.md#shower)
measured one extra draw in rain and no visible streaks under a
complete overhead slab. Reduced motion keeps the wet material
without moving drops. The original trial used fixed daylight.
Splash rings and moving shelter remain open.

**Photographed cloud cover (D-793).** Use `--overcast` with
`city_inventory.py` to include both panoramas. Live visits share
one regional cloud sample across the dome, lights and reflected
sky. The [stationary trial](../knowledge/oracles/paris-city-passy.md#cloud-cover)
kept 22 draws and reduced mean street luma from 115.18 to 90.64
at full cover. The second photograph costs 27,978 bytes on the
wire and about 2.67 MiB with mipmaps. The result is display graded,
without a radiometric calibration.

**Lighting reflected walls (D-794).** Glass and the wet street
now light each facade hit using the municipal lights and block
shadow. The [plaster comparison](../knowledge/oracles/paris-city-passy.md#reflected-plaster)
reduced overcast mean RGB error from 72.58 to zero on twelve
small patches. The street view retained 23 draws during rain.
The comparison excludes openings.

**Displays and balconies (D-795 and D-796).** The wet road and car
glazing now resolve projecting slabs, iron rails, books and curtains.
On [twelve controlled crops](../knowledge/oracles/paris-city-passy.md#reflected-displays-and-balconies)
mean RGB error fell by 75.3% for displays and 85.2% for balconies.
The street kept 22 draws and the building page added 96 bytes.
The effect was small on convoy windows.

**Reflected awnings and masonry (D-797 and D-798).** Intersect
the canopy and hem before looking into each reflected display.
The [six awning comparisons](../knowledge/oracles/paris-city-passy.md#reflected-awnings)
measured 99.80% to 99.90% silhouette IoU and a 53.9% reduction
in mean absolute RGB error including the stone surround. Borrow
the existing red sign mask and release the binding on withdrawal.
Edge aliasing, adjacent lot occlusion and physical GPU cost remain open.

**Moving vehicle shadows (D-799).** Project the displayed Passy
convoy onto the municipal asphalt and stripes using the detailed
route's analytic sun test. The [four orientations](../knowledge/oracles/paris-city-passy.md#municipal-vehicle-shadows)
reached 96.35% to 96.85% silhouette IoU without additional draws.
D-800 follows the displayed roof in both projections. Compared
with a common hatchback, [mean silhouette IoU](../knowledge/oracles/paris-city-passy.md#projected-roof-profiles)
for the other profiles rose from 93.97% to 97.76% in reflections
and 96.35% to 96.50% in shadows. Pedestrian projection and
physical GPU cost remain open.

**Municipal walker shadows (D-801).** In project mode the Passy
crossing and shop paving initially received the nearest two selected rigs.
The [controlled capsule trial](../knowledge/oracles/paris-city-passy.md#municipal-walker-shadows)
measured 94.69% to 95.33% mask IoU for one and two projections.
D-802 and D-803 compared [a dressed walker](../knowledge/oracles/passy-walker-sun.md)
against its shadow. On 24 held-out poses mean IoU rose from
78.06% to 80.63%. One jogging pose regressed. D-804 and D-805
[checked both bodies and all five hair meshes](../knowledge/oracles/passy-walker-sun.md#district-motion).
The body-specific fit reduced signed transition error by 8.2%
on nine held-out sequences for the second body. D-806
[retained offscreen shadows](../knowledge/oracles/passy-walker-sun.md#camera-coverage)
through eleven overhead translations and nine perspective turns,
matching a forced projection in each frame. D-807 shares sixteen
[stable pose rows](../knowledge/oracles/passy-walker-sun.md#municipal-crowd)
across the bridge and Passy surfaces. A grid of sixteen dressed
actors matched the minimum of their individual shadows byte for
byte with one receiver draw. Network jitter and competition beyond
sixteen nearby rigs remain open.

**Road colour compression (D-738 and D-739).** Keep the D-676
JPEG quantizer 3. The [matched bridge views](../knowledge/oracles/paris-road-codecs.md)
found a near-field loss of 2.34 to 3.01 dB across three smaller
encodings and two material budgets. WebP improved the distant
band by over 2.6 dB but also lost detail at walking distance.
These measurements isolate the rendered colour map at one pose.

**Animated hair palettes (D-813).** The [three-view comparison](../knowledge/oracles/passer-hair.md#palette-results)
covered all ten hair and body combinations. Keeping the original
vertex indices and seven joint matrices per hairstyle reduced hair
matrix storage by 84% across 33 actors. Both reference and reduced
palettes produced identical hair vertices and framebuffer samples.
This checks attachment through motion. Scalp clearance and visual
fit remain open.

**Walker scale and bounds (D-812).** The [rest geometry
check](../knowledge/modules/paris-walker-skin.md#invariants) scanned
all seven models against their declared extrema and checked 455
joint transforms. Python and Three.js agreed on the maximum matrix
error for each model within 1e-14. Tests reject stale bounds,
centimetre conversion errors in either direction and damaged
inverse bind matrices. Retargeted animation remains separate.

**Walker skin weights (D-811).** The [district import
check](../knowledge/modules/paris-walker-skin.md) validates 25,597
vertices and ten hair bindings before catalogue publication.
Both quay builds reproduced their historical objects. The check
covers the two body meshes and five hairstyles in the catalogue.
Inverse bind accuracy and animation quality remain separate checks.

**Material provenance (D-810).** The [Poly Haven input
check](../knowledge/modules/paris-polyhaven.md) rejects 88 invalid
record cases across two sky inputs and six street maps before
encoding. Repeating D-809 preserved all four inventory digests
and both sequences of public file counts. This check covers the
selected input sets and trusts the registered attribution.

**Mixed material edits (D-809).** The [Passy rebuild
check](../knowledge/oracles/paris-city-rebuild.md) reproduced the
291 archived files and compared eight edits with four fresh stores.
Both edit orders restored the same clear inventory and retained 295
files without replacing prior versions. The input visit remained
fixed throughout.

**One sky edit (D-808).** With the archived Passy visit, shore,
walk, skyline cells and asphalt, [adding the overcast
panorama](../knowledge/modules/paris-city-daylight.md#interfaces)
to a warm clear store took 0.407 s versus 3.903 s for a fresh
two-sky build in one local run. These are builder times excluding
interpreter startup. Only the cloud image and inventory were new.
All 291 files in the fresh store matched byte for byte. The previous
clear inventory remained available. Repeating the selection took
0.141 s and reverting took 0.079 s with zero public writes.
This measures one pilot and a local encoder, without a citywide
geometry invalidation or a frame-time claim.

**One bridge material edit (D-737).** Compare the D-735 dressed
inventory and [material-only refresh](../knowledge/modules/paris-city-finish.md#interfaces)
with a cold cook using the same options and `--albedo-q 5`.
On 2026-12-19, i5-1335U, FFmpeg n9.0.2, 1024-square outputs, the
full cook took 22.69 s. After warming the three default channels,
changing the colour quantizer from 3 to 5 took 0.593 s. Repeating
the unchanged refresh took 0.309 s median over seven runs.
The edited JPEG was 310,253 bytes and the new inventory 37,671.
All 291 public files of the fresh build matched the refreshed
store byte for byte. Older objects remained available. The edit
ran one conversion and unchanged repeats ran zero. The timing
includes source checks and excludes Python process startup. This
tests a rebuild boundary. D-738 scores the resulting colour edit above.

**Resident skyline edits (D-736).** The [Three.js check](../knowledge/oracles/paris-skyline-reload.md)
kept six of seven fitted meshes on a one-metre roof edit. The
standalone view read 6,818 bytes versus 39,212 for a clean load of
the edited skyline. Staging peaked at 104,454 geometry bytes versus
177,618 with the single page. Corrupt and superseded replacements
left the previous scene usable. Linked visits still require a
coherent revision across the other layers.

**One-building edits (D-734 and D-735).** The [skyline edit trial](../knowledge/algorithms/paris-skyline-pages.md#editing-a-skyline)
compares seven runs per layout, starting from projected triangles.
Times are local medians in milliseconds. Reload covers the Python
reader with warm filesystem caches. Bytes include the skyline
directory and exclude the rest of the city inventory.

| Layout | Initial bytes | Replacement bytes | Repeat | Roof edit | Cold edited build | Reload |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 729 m, one page | 37,090 | 37,088 | 24.62 | 78.59 | 170.11 | 16.07 |
| 81 m, seven pages | 39,216 | 6,818 | 30.05 | 36.08 | 171.34 | 22.40 |

The optional split cut replacement bytes by 81.6% on this roof.
It requires six more page reads and six more meshes for the full
view. Three.js retained 64,782 plain geometry bytes and 88,809
with fitted bays in both layouts. The dressed inventory retained
all 14 occupied building cells. The atlas oracle checked 16,471
cells on the split inventory. A second seven-run trial measured
58.43 and 19.82 ms for the respective edits with identical byte
counts. Background load varied between trials. Source extraction, other layers,
network time, device frame costs and artist hours remain unmeasured.

The optional [photo walk](../knowledge/modules/cygnes-photo-trip.md) links the island start, Pont de Bir-Hakeim and the Passy shops. The player chooses the framing and can resume the free walk at any time. [Guided walking](../knowledge/oracles/grenelle-route-geometry.md#guided-photo-stops) follows the same corners and stops for each picture.

The [upstream planting](../knowledge/oracles/grenelle-route-geometry.md#upstream-planting) uses the mapped bank edge and leaves a view of the Eiffel Tower from the crossing. It [persists across six weather presets](../knowledge/oracles/grenelle-route-geometry.md#upstream-weather).

The [island bark trial](../knowledge/algorithms/cygnes-bark.md) covers the eight detailed trees beside the access path.

The [Bir-Hakeim railing](../knowledge/oracles/grenelle-route-geometry.md#bir-hakeim-railing) follows both deck edges and leaves the island entrance open. The motif still needs reference photography.

On the combined local visit, [paved bridge edges](../knowledge/oracles/grenelle-route-geometry.md#paved-bridge-walk) carry the long legs of the island walk. The crossings and pavement widths are illustrative.

The [island crossing](../knowledge/oracles/grenelle-route-geometry.md#island-crossing) marks the guided path from the stairs to the opposite pavement on the existing bridge deck. One [local car](../knowledge/oracles/grenelle-route-geometry.md#island-traffic) stops, waits for the visitor and continues towards Passy. Its [optional engine and tyres](../knowledge/oracles/pedestrian-impact.md#island-motor) follow the same 60 Hz simulation.

[Local bridge pedestrians](../knowledge/oracles/grenelle-route-geometry.md#local-bridge-promenade) walk in both directions, queue behind a stopped visitor and resume when space opens. Loaded local actors block a direct approach and allow a sideways bypass. Regional encounters still use the server.

The local trailing camera adds [shoe contact shadows](../knowledge/oracles/grenelle-route-geometry.md#local-shoe-contact) from the island to the Passy shops.

The [Passy pedestrian signals](../knowledge/oracles/grenelle-route-geometry.md#passy-crossing-views) default to stop. A [regional replay](../knowledge/oracles/grenelle-route-geometry.md#passy-crossing-gate) drives both signals from the shared patrol and car decision. The optional [live crossing](../knowledge/oracles/grenelle-route-geometry.md#live-passy-crossing) now carries this decision to the browser with the car. The [compact hatchback](../knowledge/oracles/grenelle-route-geometry.md#compact-hatchback) shares its panels with the seven followers. All eight vehicles now share [road contact shadows](../knowledge/oracles/grenelle-route-geometry.md#road-contact-shadows). The [clearance and stall trial](../knowledge/oracles/grenelle-route-geometry.md#passy-clearance-and-stalled-input) checks displayed separation and restores stop on stale input.

The [animated pedestrian check](../knowledge/oracles/grenelle-route-geometry.md#animated-passy-clearance) bounds separation between the posed skin and all eight cars on sampled browser frames. The [interval trial](../knowledge/oracles/grenelle-route-geometry.md#passy-intervals-between-poses) checks interpolated motion on both clocks with separate geometry assumptions. The [waiting stance](../knowledge/oracles/grenelle-route-geometry.md#passy-waiting-stance) fits the two shoes independently to the lowered crossing. The [stop and restart replay](../knowledge/oracles/grenelle-route-geometry.md#passy-stops-and-restarts) measures joint travel and shoe slip on the same crossing.

The [island lanterns](../knowledge/oracles/grenelle-route-geometry.md#island-lanterns) light the stairs, parapets and [nearby walkers](../knowledge/oracles/grenelle-route-geometry.md#walkers-under-parapet-lanterns) at night. [Moving shadows](../knowledge/oracles/grenelle-route-geometry.md#parapet-lantern-shadows) follow the local walker or two nearby district rigs. Lamp placement and output are illustrative.

The [combined S6 circuit](../knowledge/oracles/grenelle-route-geometry.md#s6-combined-city-results) brings the two banks onto the same playable route as the structural courtyard. The [street barrier comparison](../knowledge/oracles/grenelle-route-geometry.md#passy-server-barriers) checks server and browser contact at a lamp base and a shop wall. The [combined island and Passy visit](../knowledge/oracles/grenelle-route-geometry.md#combined-island-and-passy) joins the illustrative ramp, allée and shops in one optional S6 circuit. The [island weather cycle](../knowledge/oracles/grenelle-route-geometry.md#island-weather-cycle) checks stone and verge continuity through all six lighting and rain presets. The [island-facing edge](../knowledge/oracles/grenelle-route-geometry.md#island-deck-edge) adds painted ironwork under the slab. The [visible staircase](../knowledge/oracles/grenelle-route-geometry.md#island-staircase) follows the two existing contact planes. The [masonry arch trial](../knowledge/oracles/grenelle-route-geometry.md#island-arch) replaces four iron frames and checks the pier contacts. The [chassis trial](../knowledge/oracles/grenelle-road-braking.md#island-arch) compares ten drives with and without the arch. The [local trailing walker](../knowledge/oracles/grenelle-route-geometry.md#local-stair-walker) fits its legs to the visible flight. Its [stance trial](../knowledge/oracles/grenelle-route-geometry.md#local-stair-support) measures horizontal drift of the skinned shoes at three display cadences. The [turning trial](../knowledge/oracles/grenelle-route-geometry.md#stair-turns-and-stops) covers reversals and staggered stops on the same flight. The [shoe edge trial](../knowledge/oracles/grenelle-route-geometry.md#stair-edge-clearance) checks bevel crossings and measures vertical corrections during braking. The [pivot trial](../knowledge/oracles/grenelle-route-geometry.md#stair-pivot-support) tracks sole drift and time without support through a reversal. The [swing trial](../knowledge/oracles/grenelle-route-geometry.md#stair-swing-height) checks vertical movement through flight and landing. The [district stair trial](../knowledge/oracles/grenelle-route-geometry.md#district-stair-support) exercises both player and passer rigs against the visible flight. The [16-actor stair trial](../knowledge/oracles/grenelle-route-geometry.md#stair-crowd-cost) measures pose cost and checks the fitted joint matrices. The [first entry measurement](../knowledge/oracles/grenelle-route-geometry.md#stair-binding-cost) isolates shoe preparation and verifies reuse on return. The [two-guest stair trial](../knowledge/oracles/grenelle-route-geometry.md#two-district-guests-on-the-island-stairs) compares live loopback positions with owner acknowledgements and replays the received poses in Chromium. [Two concurrent browsers](../knowledge/oracles/grenelle-route-geometry.md#concurrent-stair-browsers) each drew the remote walker during descent. The [island retaining wall](../knowledge/oracles/grenelle-route-geometry.md#island-retaining-wall) adds bevelled stone and a darker waterline along 37 spans. [Rain exposure](../knowledge/oracles/grenelle-route-geometry.md#island-rim-in-rain) follows the bridge shelter. [District sunlight](../knowledge/oracles/grenelle-route-geometry.md#two-district-sun-casters) follows up to two nearby players on the stairs. [Shoe clearance and contact shadows](../knowledge/oracles/grenelle-route-geometry.md#shoe-support-and-shadows) now have separate checks. [Lateral weight transfer](../knowledge/oracles/grenelle-route-geometry.md#lateral-transfer) uses the supporting forefoot as a visual reference. [Idle preparation](../knowledge/oracles/grenelle-route-geometry.md#stair-approach-scheduling) reduces entry cost when a crowd approaches. Sustained frame rate, validation against recorded stair motion, first-frame stalls, surveyed steps, landings, masonry and sculptural relief remain open.

The [browser daylight study](../knowledge/modules/grenelle-daylight.md) covers the Bir-Hakeim deck and 26 background meshes. The [frontage kit](../knowledge/oracles/grenelle-route-geometry.md#frontage-results) fits illustrative relief to 15 buildings. The [roof study](../knowledge/algorithms/grenelle-roofs.md) fits illustrative pitches on the same shells. The [fine detail option](../knowledge/modules/grenelle-detail-view.md) improves sampling on two architecture crops. Window locations and rooflines still need survey evidence. The [Grenelle bank study](../knowledge/oracles/grenelle-route-geometry.md#bank-mesh-results) joins 160 m of the mapped shoreline to the upper street with an illustrative lower quay. The [Port de Suffren trial](../knowledge/oracles/grenelle-route-geometry.md#port-de-suffren-surface-trial-2026-12-16) adds illustrative lane markings and kerbs. The [Seine reflection trial](../knowledge/modules/grenelle-river-light.md) covers two river views in the low sun preview. The [Eiffel study](../knowledge/oracles/grenelle-route-geometry.md#eiffel-results) checks the bearing and five fixed views. The [Cygnes trial](../knowledge/oracles/grenelle-route-geometry.md#cygnes-results) adds 701.6 m of visual path and a bare Passy bank. The [canopy trial](../knowledge/oracles/grenelle-route-geometry.md#cygnes-canopy-results) shares detailed trees near the deck. The [shadow trial](../knowledge/oracles/grenelle-route-geometry.md#island-shadow-results) removes visible lawn stripes from the deck view. The [Seine comparison](../knowledge/oracles/grenelle-route-geometry.md#paired-wave-procedure) measures repetition and contrast in the deck view. The [experimental access](../knowledge/modules/grenelle-cygnes-access.md) connects the bridge and island on foot. The [compact walk grid](../knowledge/oracles/grenelle-route-geometry.md#height-storage-results) stores the same heights in 575,236 bytes. The [WebSocket round trip](../knowledge/oracles/grenelle-route-geometry.md#websocket-results) verifies dense and compact server paths and exposes uphill prediction drift. The [uphill prediction trial](../knowledge/algorithms/cygnes-uphill.md) reduced peak local error from 114 to 39 mm on the fixed clock. The [live worker trial](../knowledge/modules/cygnes-browser.md) reached both landings with a moving camera and the [optional worker pacing trial](../knowledge/oracles/grenelle-route-geometry.md#worker-queue-pacing-2026-12-17) reduced the p95 queue to four commands on both legs. The [stone finish](../knowledge/algorithms/cygnes-stone.md) covers the path and walls under low sun. The [planted verge](../knowledge/algorithms/cygnes-verge.md) adds low grass near the ramp. The [moving tree batch](../knowledge/algorithms/cygnes-grove.md) supplies nearby detail with a four-metre ordered transition. The [stratified mask](../knowledge/oracles/grenelle-route-geometry.md#stratified-grove-mask-trial-2026-12-17) reduced shadow updates from sixteen to four per isolated crossing. The [distant crown trial](../knowledge/oracles/grenelle-route-geometry.md#distant-crown-trial-2026-12-17) raised axial silhouette overlap with full geometry from 52% to 78% and increased the nine-pair peak to 175,229 changed samples. Mid-range stippling remains visible. The [Passy avenue](../knowledge/modules/grenelle-passy.md) trial adds 239 m of illustrative streetscape on the mapped axis. The [ground frontage trial](../knowledge/oracles/grenelle-route-geometry.md#passy-ground-frontage) checks folded awnings, stone courses and decorative doors. An optional [illustrative block study](../knowledge/modules/grenelle-passy-blocks.md) adds recessed windows and pitched roofs. The [Rue des Eaux junction](../knowledge/modules/grenelle-passy.md#rue-des-eaux-option) connects two mapped road axes visually. The optional [pedestrian crossing](../knowledge/oracles/grenelle-route-geometry.md#passy-pedestrian-crossing) extends the S6 walk to the shops and back. The [Passy weather trial](../knowledge/modules/grenelle-passy-weather.md) compares day, rain and night at three scales. A [rainy night comparison](../knowledge/oracles/grenelle-route-geometry.md#wet-passy-highlights-results) checks view-dependent street lighting. The [night skyline study](../knowledge/oracles/grenelle-route-geometry.md#night-landmark-results) measures contrast and beam variation in four views. The [night river study](../knowledge/oracles/grenelle-route-geometry.md#night-seine-results) isolates the tower in the reflected view. A [short night walk](../knowledge/oracles/grenelle-route-geometry.md#night-mirror-motion-results) measures mirror reuse against full refreshes. Surveyed access, measured Passy frontages, moving shadows and calibrated material references remain open.

**Technical art/world · after Q09, Q11, Q13, Q17 and Q18.** Dress Grenelle and Passy on their mapped blocks. Pin reference views of Pont de Bir-Hakeim, the Eiffel Tower and Île aux Cygnes. Model the banks, island access, lane markings and pedestrian signals. Add an authored interior with stairs and a working door, and finish the Alma tunnel tile for S2. Produce a modular façade/street kit, vegetation with silhouettes, a rigged biped and quadruped with gait/recovery clips, vehicle variants and open sound sets. Make each hero location readable at foot, vehicle and aerial scales. Supply lighting references, material swatches, density limits per block and a short playable errand connecting the locations. Add time-of-day activities, queues and reactions so the route works when the player stops or turns back. [Content manifest](../assets/manifest.toml) · [Object authoring](06-objects.md) · [Technical-art programme](03-rendering.md)

Make the cook reject missing licence/source/hash, inconsistent metre scale, bad bounds, incompatible rig weights, invalid mip chains and collider IDs without a material. Rebuild only affected chunks when a door or material changes. From an empty build directory reproduce all fixture digests. Deliver a plain and a dressed version of the same Paris import, sharing route and surface IDs. Check the tower’s bearing from the bridge, the island outline and the order of riverbank crossings against the pinned map. **Accept** S6 in both versions. Score close, mid and aerial captures in daylight, rain and night. Capture the actual route duration, recognisable landmarks, unique and repeated assets, authored hours per block, bytes changed by a one-building edit, and reload time. Repeat S1 after importing four times the pilot area from adjacent Paris tiles with the same camera path and visible detail. Aim for ≤10% extra p95 main-thread time and resident bytes for unchanged visible content.

### Q20 — Stream and persist the whole of Paris

**Offline prototype (D-495 through D-508).** The [boundary index](../knowledge/modules/paris-city-index.md) passes a synthetic twenty-district test and [area comparisons](../knowledge/algorithms/paris-city-footprint.md) on two archived shapes. The [skyline loader](../knowledge/modules/paris-skyline.md) reads placed pilot geometry with a synthetic boundary directory in a headless Three.js test. [Window updates](../knowledge/algorithms/paris-skyline-stream.md) reuse pages across simulated camera moves and preserve the previous group if a replacement fails. The [surface audit](../knowledge/modules/paris-city-surface.md) finds 623 of 625 pilot cells with uncovered area when admitting only the pinned water mesh. The [terrain cooker](../knowledge/modules/paris-terrain.md) joins the four Grenelle windows with synthetic heights only. Three.js stages buildings and terrain together and checks [terrain normals](../knowledge/algorithms/paris-terrain-normals.md) against a continuous reference mesh offline. The [crossing pages](../knowledge/modules/paris-city-crossing.md) add the pinned Seine and authored Bir-Hakeim meshes to the same selection. The [street directory](../knowledge/modules/paris-streets.md) supports offline queries over 73 archived axes. The [grade audit](../knowledge/modules/paris-street-support.md) finds continuous centreline support on 15 axes under the strict gap threshold. The offline [capsule replay](../knowledge/modules/paris-city-walk.md) passes fixed clearance and both controller directions on 13 of those 15 axes with a bounded tracking retry. Six additional passes depend on relaxing the horizontal gap threshold. This does not establish a connected walk through Paris. Official municipal coverage including the woods, terrain availability, city-wide skyline rendering and persistent simulation remain open.

**Owner recovery (D-509).** The [bollard outbox](../knowledge/modules/paris-bollard-outbox.md) retains the detachment and its region tick alongside the private receipt. Two local recipients can independently apply the event after a restart. The [local relay](../knowledge/modules/paris-bollard-relay.md) (D-510) projects that event into a second process via a shared filesystem. The [TCP link](../knowledge/modules/paris-bollard-link.md) (D-511) also delivers it over loopback without a publication file. Authenticated cross-host delivery and multi-revision neighbourhood histories remain open.

**ID allocation (D-512).** The [entity ID service](../knowledge/modules/entity-id-service.md) owns the reservation ledger on one trusted host. Two Paris workers use separate local descriptors. The loopback test restarts the service, commits a detachment while its publication link is offline and restores both workers. [Optional lookahead](../knowledge/algorithms/entity-id-prefetch.md) (D-513) prepares one more grant. In three SDK joins at a block boundary with a 120 ms ledger lock, median admission fell from 124 to 66 ms. The unlocked control showed no improvement. Allocation still depends on one authority. No cross-host failover or four-worker S7 claim follows from this fixture.

**Local convergence (D-514, D-515).** The [four-worker oracle](../knowledge/oracles/paris-district-load.md) drives 64 walking clients through 16/16/16/16, 64/0/0/0 and back. In two optimized runs the maximum worker p99 during convergence was 26.21 ms. Both reached a full qualifying recovery window by two seconds. Worst per-client p95 state traffic was 111.624 kbit/s. This uses a flat fixture, overlapping CPU sets and WebSocket reconnections that replace avatars. Continuous handoff, city content, dedicated load hosts and the two-hour circuit remain untested here.

**Remote positions (D-516).** The same oracle now checks receipt of every nearby player's transform. All 4,032 directed pairs received updates during the stable gathering on both Grenelle and the flat fixture. The longest SDK delivery gaps reached 513 ms and 448 ms respectively despite meeting traffic and update budgets. Crowded motion remains an open quality concern. These local runs do not measure displayed motion or continuous regional handoff.

**Weighted service (D-517).** Paris gives remote copies of walking acknowledgements half the waiting priority of movement. Across two runs per map the packed p95 of maximum position gaps decreased from 510 to 412–435 ms on Grenelle and from 443 to 372–375 ms on flat. Remote acknowledgement gaps reached 846 ms. Local input progress held. Three of four runs passed strict checking. One flat dispersal update exceeded 33.3 ms at 36.88 ms. See the [measurements and limits](../knowledge/oracles/paris-district-load.md).

**Independent transform defaults (D-518).** The native Paris client and the [district oracle](../knowledge/oracles/paris-district-load.md) opt into lossless omission of unit scale and identity rotation in paced State. Packed p95 maximum position gaps reached 244–245 ms on Grenelle and 204–205 ms on flat across two optimized runs per map. All four strict checks passed. The worst gap still reached 277 ms on Grenelle. Display continuity under network loss remains open.

**Crowd presentation (D-519).** The [headless native replay](../knowledge/oracles/paris-district-playout.md) scores all 4,032 directions at 60 Hz. With simulated packet loss and transit jitter on the Grenelle capture, the existing adaptive buffer reduced the fraction of frozen moving frames from 15.72% to 2.37% against a fixed 100 ms delay. P95 position error at presentation time decreased from 14.95 to 7.93 cm. P95 distance to current authority increased from 29.40 to 32.42 cm. Reducing this delay cost remains open. The replay covers root trajectories only.

**Remote correction (D-520 through D-522).** The [native buffer](../knowledge/algorithms/remote-root-correction.md) spends 25 ms of prediction on routine sparse gaps, fades excess corrections over 50 ms and reserves extra delay for a very late advancing clock. On four crowd captures with and without added impairment, current p95 error fell by 11.5–17.4% versus the prior adaptive buffer. Held motion increased by up to 0.38 percentage points. Both WebTransport corridor replays passed the relative continuity check at 30, 60 and 120 Hz. On the severe trace, 30.94% of moving frames at 60 Hz were still held and current error reached 1.14 m at p95. See the [replay results and scope](../knowledge/oracles/paris-district-playout.md).

**Clean owner replay (D-523).** The [bollard recovery fixture](../knowledge/modules/paris-bollard-recovery.md) reconstructs the missing owner journal from the original anchor and one private detachment. All five isolated release runs matched the committed bytes and stable entity ID. From killing the old process through an authenticated retry and a fresh door mutation, elapsed time ranged from 131 to 163 ms. This covers one prop and a surviving local ledger, door and visit. Scheduled resident recovery, district placement and ordered multi-event replay remain open.

**Cold patrol placement (D-524).** The [street timetable](../knowledge/algorithms/cold-patrol.md) accepts an elapsed regional tick. At 900 ticks a public SDK observer sees the walker halfway back along a 28 m path and moving towards the origin. Tests cover a complete period near the largest tick and occupied starts. Persisting the epoch and activity changes remains open.

**Resident identities (D-525).** The [local roster](../knowledge/modules/paris-residents.md) reserves one ID per authored slot, including unreachable routes. After killing and restarting the server at a new timetable phase, the public SDK observed the same two IDs and looks on opposite sides of an inaccessible slot. The roster bytes stayed identical. This covers one locked owner with the same manifest and ledger.

**Automatic timetable recovery (D-526).** The [roster clock](../knowledge/modules/paris-residents.md) records departure and latest startup alongside the IDs. Across two process kills and three coordinator releases, the same walker passed six SDK position checks within 1 mm on a clear 28 m route. Host time is available for autonomous visits. The startup bound cannot detect a rollback to a point between the last startup and the last live update. Actual encounter delays and individual activity changes remain open.

**Scheduled stops (D-527).** Individual [patrol timetables](../knowledge/algorithms/cold-patrol.md) now support separate waits at each endpoint. The public SDK compared twelve samples across two process replacements against uninterrupted walking. On the clear 1.4 m fixture the first return and departure movements occurred at ticks 55 and 97 in both runs, within 1 mm of the expected positions. A parallel walker kept moving. This recovers planned stops from the manifest and elapsed clock. Live delays and unscheduled activities remain open.

**Completed detours (D-528).** The [resident roster](../knowledge/modules/paris-residents.md) now records the latest arrival that shifts a timed route. In the 5.6 m crossing fixture a stopped walker forced a detour. The other walker arrived after 253 fixed substeps against an ideal 240. A kill during the three-second wait preserved the departure boundary at substep 433. SDK samples matched the continuous run within 1 mm. A synchronous roster replacement can delay publication. Recovery during a detour and unscheduled activities remain open.

**Short group replay (D-529).** With [group checkpoints](../knowledge/modules/resident-checkpoints.md), the server restored both residents at release 60 after a kill at 67 and replayed fourteen steering substeps before admission. The SDK position at 68 and subsequent samples matched the continuous run within 1 mm. Arrival and departure remained at substeps 253 and 433. A gap over 30 releases falls back to the timetable. Live player inputs during the gap, street changes and storage cost under load remain open.

**Resident load (D-530 and D-531).** The [four-worker comparison](../knowledge/oracles/paris-district-load.md) adds 512 residents and measures commit duration inside each update. A bounded local predictor priority restored all 9,536 expected self transforms in both modes of the first corrected pair. Both exceeded the update limit during dispersal. The reverse-order pair missed frames, with a 103.12 ms group commit p99 in the slower run. All six strict runs failed. Reducing synchronous storage stalls and preserving delivery through overload remain open.

**Background resident saves (D-532).** The optional [ordered writer](../knowledge/modules/resident-writer.md) limited lag to 30 releases. On one [paired run](../knowledge/oracles/paris-district-load.md#background-saves-d-532), main thread p95 on saves fell from 10.96 to 2.05 ms. Background completion p95 was 18.71 ms. Both runs missed phase and delivery gates. Investigate long updates without saves and packed delivery before claiming district readiness.

**Crowded packet selection (D-533 and D-534).** [On-demand selection](../knowledge/algorithms/spatial-membership.md#oracle) reduced median time per batch by 29 percent at 192 actors. Two completed [async district runs](../knowledge/oracles/paris-district-load.md#selection-under-load-d-533) passed the existing strict checks with all 9,536 packed slots each. The synchronous control missed convergence at 36.34 ms. Remote pose gaps still reach 1.17 seconds at p95 of pair maxima. Improve remote motion continuity under the same byte and local predictor constraints.

**Remote motion (D-535 to D-538).** [Dense crowd replay](../knowledge/oracles/paris-district-playout.md#sparse-stops-and-entry-history-d-537-and-d-538) now compares reliable entry positions and recorded movement under repeatable loss. Supplemental WalkPose samples failed the hold target and remain experimental. The native buffer brakes after sparse updates. On two captures moving holds fell from about 9 to 4.6 percent and from 12 to 7 percent with impairment. Current position error p95 still approaches 54 cm under loss. Both captures exceeded the hub convergence step budget. Investigate the join burst and measure root error separately from foot placement.

**Admission and visibility (D-539 and D-540).** Reuse [tick-local snapshots and public neighbourhoods](../knowledge/algorithms/spatial-membership.md) after checking eligibility. Two [district runs](../knowledge/oracles/paris-district-load.md#public-neighbourhoods-d-540) reached 25.83 and 24.98 ms hub p99 during convergence, both below 33.3 ms. One still lost two slots and delivered three late at tick 359. Investigate delivery between the state stamp and the SDK before the rejoin deadline.

**WebSocket delivery (D-541).** The optional `--visit-websocket-nodelay` setting reduced [packed timestamp-to-SDK p99](../knowledge/oracles/paris-district-load.md#websocket-send-timing-d-541) by 61 and 52 percent in two local comparisons. All four runs passed. The [native replay](../knowledge/oracles/paris-district-playout.md#websocket-comparison-d-541) showed little change in holds and retained a 340 ms p95 delay. Keep the setting opt-in and measure remote update cadence and transport overhead separately.

**Remote translations (D-542 through D-545).** The offline [repeat screen](../knowledge/oracles/paris-district-load.md#repeated-translations-in-the-packed-phase) found less than 10 percent potential savings in root count when guarding long gaps. [Separate clock replay](../knowledge/oracles/paris-district-playout.md#separate-clock-replay) with supplemental translations and finite braking reduced holds by 33–44 percent across eight schedules at unchanged delay. Keep this experimental until stale acknowledgements can be excluded in live traffic and orientation has separate coverage.

**Certified playback (D-546 and D-547).** Fixed spatial visits can opt into `--visit-certified-translations`. All 55,540 marked observations across two runs agreed with owner positions. [Native translation playback](../knowledge/oracles/paris-district-playout.md#certified-native-playback-d-547) reduced holds from 4.56 to 3.04 percent and from 6.64 to 4.11 percent with impairments. The second enabled [server run](../knowledge/oracles/paris-district-load.md#remote-translation-certification-d-546) passed. The first and both controls exceeded step limits. Keep publication off by default until the load gates pass consistently.

**Membership (D-548).** Reusing public positions within one tick reduced the steady 64-reader median by 56–62 percent over four local measurements. With dispersed readers the difference ranged from 0.005 ms faster to 0.058 ms slower. Both new [four-worker captures](../knowledge/oracles/paris-district-load.md#public-position-reuse-d-548) passed all load budgets and the D-547 motion gates. These are local workers sharing a host with the generator.

**Municipal footprint (D-549).** The [registered Paris Data index](../knowledge/modules/paris-city-index.md) contains 16,471 cells in 246 pages across all twenty arrondissements. A separately attributed ODbL database counts a [measured overlap](../knowledge/algorithms/paris-official-footprint.md) of 0.006264 m² once. Source point checks and interior controls in both woods pass. The derived area is 105.372772 km². Geometry differs from the declared surface by +634.59 m² in the 12th and −634.63 m² in the 13th. The offline skyline boot test accepts this directory with the pilot's 39 buildings. Detailed terrain, a city-wide skyline and the S7 distributed qualification remain open.

**Pilot inventory (D-550).** The [offline report](../knowledge/algorithms/paris-city-inventory.md) finds geometry in 351 distinct cells across eight district cell sets. The other 16,120 contain none of the four measured layers. The 73 street axes intersect 108 cells, the 39 buildings intersect 14, the Seine mesh intersects 281 and the authored crossing intersects seven. Shared cells count once city-wide. These figures measure presence only. Terrain, banks and park paths remain unassessed.

**Municipal surface gaps (D-551).** The [continuous audit](../knowledge/algorithms/paris-surface-union.md) measures 933,232.616 m² of pilot water inside Paris. Seven tiles are full within 1 mm², 274 partial and 16,190 empty. No provider terrain was available. The remaining 104,439,539.001 m² require evidence. The 7/15 correction applies within each surface class.

**Terrain audit cost (D-573).** [Coverage rectangles](../knowledge/algorithms/paris-terrain-coverage.md) reduced median decode and sweep time from 564 to 109 ms on a dense synthetic page. Isolated quads retain their full face count. The municipal gaps remain unchanged.

**Catalogue junctions (D-574).** The [terrain cooker](../knowledge/modules/paris-terrain.md) accepts multiple local plans and receipts. Four adjacent synthetic tiles recovered 3.25 m² at the joins and matched all four pages of a continuous control. Provider coverage remains unverified.

**Terrain preparation memory (D-575).** [Temporary raster blocks](../knowledge/algorithms/paris-terrain-blocks.md) reduced median peak process memory from 215.1 to 62.8 MiB over three runs per mode on a synthetic 648 by 648 grid. All runs produced the same directory digest. This measures a local batch, with city-scale ingestion and storage still open.

**Native acquisition plan (D-576).** The [offline sample plan](../knowledge/modules/paris-terrain-plan.md) budgets 432,528,676 points over 337 disjoint windows for all occupied cells. The local Grenelle record confirms one of 140 projected catalogue positions. The other 139 require independent metadata. The 22 controls are included in the budget. This establishes no route or provider coverage.

**Catalogue matching (D-577).** The [offline inventory check](../knowledge/algorithms/paris-terrain-catalogue.md) reproduces the Grenelle plan from local metadata. A synthetic extension to all 140 slots produced 337 distinct request windows. Real municipal catalogue coverage still needs separate evidence.

**Illustrative banks (D-552).** The [crossing loader](../knowledge/algorithms/paris-bank-pages.md) now streams six named visual objects in 382 cells. The five-layer pilot touches 655 cells. The Eiffel point test selects 2,230 of 207,562 bank bytes. The coarse pass omits one Grenelle texture. These authored meshes leave the D-551 terrain gaps unchanged.

**Grenelle masonry (D-553).** The [textured bank page](../knowledge/algorithms/paris-bank-texture.md) restores the missing map at an extra 6,837 payload bytes. Software WebGL matched the original PNG at every pixel of one 256 × 256 test view. Removing the map changed 55,552 pixels. Lighting, outdoor routes and device budgets remain open.

**Island access (D-554).** The [swept capsule comparison](../knowledge/algorithms/paris-grade-clearance.md) separates the adjusted 296-segment witness from the static triangles. Rapier still reports contact after shorter casts and after refining the deck. Both controller directions complete with tracking on return. The Allée des Cygnes chain remains unqualified.

**Named promenade (D-555 and D-556).** The [Allée des Cygnes survey](../knowledge/modules/paris-streets.md) resolves three verified axes in 14 cells. The [static sweep covers](../knowledge/algorithms/paris-sweep-cover.md) and triangle separation agree on the corrected profile. The original cast still reports contact. Static checks plus both controller directions pass for 21 of 25 complete profiles, including seven that require the relaxed seam tolerance. The original gate passes 19. Pedestrian access remains unspecified.

**Survey stream (D-557).** The [inventory-driven reader](../knowledge/algorithms/paris-survey-stream.md) loaded 17 geometry pages across 37 island views versus 187 reads with fresh boots. The 18 revisited software WebGL views matched the original frames and tracked buffers returned to 1,021,858 bytes. This short overhead control leaves the held-out routes and S7 endurance test open.

**Municipal streaming (D-558).** The [atlas reader](../knowledge/algorithms/paris-atlas-stream.md) matched the offline directory across 16,471 cells. The 20 official district controls and eight pinned review targets required 60,617 boundary page bytes. Bir-Hakeim and the Eiffel cell have pilot data. Île de la Cité, Montmartre, Bastille, Canal Saint-Martin and both wood targets lack it. Addressing these locations does not demonstrate physical access.

**Ordered S7 candidates (D-836).** The [street itinerary](../knowledge/algorithms/paris-city-itinerary.md)
tests all five search areas in one chain. Within an experimental
100 m radius only Bir-Hakeim has candidate endpoints on the
73-axis pilot. Both woods, Île de la Cité, Bastille and all 20
district controls lack endpoints. All four links remain open.

**Ordered area replay (D-837).** On the local Passy to Cygnes
[physical replay](../knowledge/modules/paris-city-walk.md#ordered-search-areas),
six tracks visited all five requested areas across 1,235.986 m.
A 0.5 mm target at the third stop failed both local tracks while
the server grid passed all eight schedules. The visit remains
a survey with no evidence of pedestrian permission or citywide
connectivity.

**Grid transport (D-838).** For twenty repeated Passy legs,
[bounded command batches](../knowledge/algorithms/paris-grid-batches.md)
matched all 2,861,840 positions from an enlarged one-shot reference.
The largest response fell from 87.16 MB to 4.88 MB. Eighteen
processes cost 0.66 s extra in one trial. This covers the grid
exchange only, leaving the full city path and capture memory open.

**Grid memory (D-839).** The [packed street runner](../knowledge/algorithms/paris-grid-batches.md)
reduced peak Node RSS during command preparation and grid exchange
by 59.4% on the repeated 24.7 km fixture. The command, target and
position digests matched. The five-area receipt remained byte
identical. This does not measure renderer or full capture memory.

**Trace publication (D-840).** The [streaming writer](../knowledge/modules/paris-trace-publisher.md#long-export-comparison)
retained the original raw bytes, compressed blocks and district
changes for 2,861,844 repeated samples. Peak Python RSS fell from
885 to 95.5 MiB for this export fixture. The simulation process
and browser residency remain separate measurements.

**Settled browser stops (D-841).** The [replay check](../knowledge/modules/paris-city-replay.md#settled-replay-memory)
on the D-837 walk initially counted 15 geometries at departure and
17 on return with the same pages. Using the cold start as a reference
failed. After a full warm-up circuit, all ten subsequent comparisons
at ten stops matched the warm reference exactly. Accounted content
ranged from 855,006 to 1,873,313 bytes, with 5–18 geometries and
0–1 textures on Chromium SwiftShader. This is a sparse diagnostic.
Continuous playback, process RSS and driver peaks remain open.

**Browser process memory (D-842).** On 2026-12-20, Chromium
SwiftShader at 640 × 480 on an i5-1335U replayed ticks 11850–12210
of the D-837 forward walk. An initial run failed the membership
check. Three renderers left during six startup passages in the
next run. The [Linux sampler](../knowledge/techniques/paris-browser-memory.md)
then observed the same ten processes from the reference start through
ten measured crossings. Peak summed RSS was 1,166,092 KiB including
duplicated shared mappings. Peak PSS was 558,190 KiB and anonymous
PSS peaked at 298,849 KiB. At the same starting tick PSS changed
from 553,380 to 548,786 KiB (−0.83%). All ten passages reached
29,088 trace bytes during prefetch and crossed into district 15.
The 120 timed samples took 36.1 ms median, 48.0 ms maximum, with
at most 5.2 ms start delay. The npm suite overlapped startup.
These sampled process totals include browser overhead. They do
not establish a streamable content budget or a full route peak.

**Full continuous outbound run (D-843).** On 2026-12-20 the
[continuous run oracle](../knowledge/oracles/paris-run-memory.md)
covered the 1,235.986 m D-837 forward run on Chromium SwiftShader,
640 × 480, i5-1335U. Over 310.04 s the observer recorded 16,832
settled paints, with at most six ticks between observations. District
15 first appeared at tick 4,226 against the trace change at 4,224.
All 31 block hashes matched. All 30 prefetch opportunities showed
both decoded blocks. Accounted settled content peaked at 1,885,759
bytes in ticks 4,800–5,399. Each block had process coverage.
Two startup scans lost processes at seconds 0 and 1 (ESRCH).
The 309 successful scans had one membership change and a maximum
gap of 1,006 ms. Sampled peaks were 1,286,200 KiB summed RSS,
603,215 KiB PSS and 347,597 KiB anonymous PSS. Different process
sets at the ends preclude a matched drift comparison. This single
pass excludes the return, native GPU measurements and hardware
frame pacing.

**Streaming trace decode (D-844).** The [lane reader](../knowledge/algorithms/paris-trace-pages.md)
eliminates one full application input copy per decode (at most
14,544 bytes). On 2026-12-20, Node 26.12.0 on an i5-1335U decoded
the 240 D-837 blocks from memory, requesting the first tick of
each. Six alternating trials after two warm-ups gave median totals
of 36.0 ms for whole-response collection and 34.8 ms for chunk
writes. The ranges overlap. The HTTP comparison reproduced all
143,096 positions, camera neighbours and district labels with and
without prefetch. The D-841 SwiftShader receipt matched byte for
byte. No claim about browser RSS, inflater internals or sustained
speed follows from this comparison.

**Checkpoint connections (D-578).** The [28-target gap audit](../knowledge/algorithms/paris-checkpoint-gaps.md) finds one continuous direct floor from a replayed axis to a review target. The 1.97 m connection to Bir-Hakeim stalls toward the target and succeeds on return. No axis has both strict replay and documented two-way pedestrian access. No municipal route is certified.

**Bir-Hakeim endpoint (D-579).** The [endpoint audit](../knowledge/algorithms/paris-endpoint-clearance.md) finds a promenade wall inside every accepted capsule at the selected floor. A separate stop 30 cm short passes both static checks and both controller directions. The review target remains unchanged and blocked at this grade.

**Continuous promenade approaches (D-580).** The [two end-to-stop trials](../knowledge/algorithms/paris-stop-routes.md) complete in both directions without resetting at the turn. The 692.723 m strict profile requires a tracking retry toward the stop. The 12.216 m route needs the 10 micrometre seam allowance. Both pass the additional plane-based static checks. Original casts still report contact. Neither trial reaches the exact review target or grants access.

**Static route checks (D-614).** The [ordered contact hierarchy](../knowledge/algorithms/paris-contact-bounds.md) reduced box tests by 99.31% on 43 Passy paths. The median offline sweep batch took 43.49 ms against 1,300.16 ms for the full scan. All first witnesses and candidate counts matched. The Bir-Hakeim target remains obstructed and the two nearby stops retain their separate results.

**Single-stride pursuit (D-615).** The additional [offline controller attempt](../knowledge/algorithms/paris-capsule-tracking.md) lowered maximum lateral error from 27.232 to 3.821 mm on the last incomplete strict axis. All 15 strict profiles now have a static witness and a successful controller replay in each direction across the three pursuit methods. The original fixed cast plus two pursuit methods still passes 13. Seven of ten sensitivity-only axes have both kinds of evidence. The 48 excluded axes remain untested and no nearest strict axis changed across the 28 targets. Pedestrian access remains unverified.

**Partial street evidence (D-616 and D-617).** The separate [fragment audit](../knowledge/algorithms/paris-street-fragments.md) found positive support on 21 of the 48 excluded axes. Seven fragments passed static and bidirectional replay at their measured endpoints. Nine more passed after moving an unsupported start 308 mm inwards. Across those 16 axes the successful portions sum to 164.111 m. Lengths can overlap. All 48 remain excluded from whole-axis routing.

**Passy kerbs (D-618).** The [local crossing trial](../knowledge/oracles/grenelle-route-geometry.md#passy-kerb-crossings) recovered four missing strips and passed 24/24 probes against a temporary server grid, up from 4/24. The D-619 Python exporter matches all 161 browser strips. Along the chord only 4/8 probes pass with finite lip support at the endpoints. D-620 adds optional sloping edges. With endpoints sampled on the taper, 8/8 oblique probes and 4/4 continuous 7 m traversals pass. D-621 follows the entire 24.618 m approach in both directions at both speeds, with at most 16.2 mm deviation under the experimental controller. All eight transverse taper probes pass. D-622 and D-623 pass 24/24 physical replays on the experimental export with immediate and delayed server poses. D-624 reduces peak vertical display error from 40.7 to 17.8 mm for immediate poses. The delayed schedule stays within 20.4 mm. All 24 physical traces match the control. The static grade exclusion remains in force.

**Stepped street audit (D-625).** The [separate replay](../knowledge/algorithms/paris-stepped-streets.md) checks surveyed axes against the D-623 visit. Of its 73 axes, 22 have continuous grades including numerical sensitivity. One additional stepped profile passes both static checks and both directions over 24.618 m. The 0.19 µm bridge seam requires the sensitivity allowance. The remaining 50 lack a complete witness. The stepped result does not confer pedestrian access or enter ordinary nearest queries.

**Stepped survey chains (D-626 and D-627).** Three overlapping [survey chains](../knowledge/algorithms/paris-stepped-streets.md) pass static checks and controller replay in both directions. The longest spans 400.122 m across six links. Preserving the original straight grades outside lifted samples reduced its cover from a budget failure at 325.989 m to 749 queries for the complete path. All six links lack affirmative pedestrian evidence. These runs retain the numerical seam allowance.

**Stepped grid replay (D-628 to D-631).** The [server grid](../knowledge/modules/paris-street-prediction.md) rejects the start of the 400.122 m local chain. With node 4 moved 308 mm inward for a separate experiment, the 399.814 m profile passes walking and running both ways with immediate and delayed acknowledgements. Maximum vertical disagreement is under 18 mm. The original endpoint remains unsupported on D-623.

**Full chain with illustrative paving (D-632 to D-634).** The optional
[apron](../knowledge/modules/grenelle-passy-access.md) preserves the
original endpoints and adds 75 cm of visible pavement. Six of eight
schedules passed before the inclined road correction. All eight now
pass offline over 400.122 m with no loss of support. The extension adds
760 bytes to the GLB and the packed grid shrinks by 256 bytes. This
trial establishes neither surveyed continuity nor pedestrian access.

**Bridge endpoint (D-640).** Aligning the last displaced bridge
endpoint raises the strict total to 20 continuous axes. All 20 pass
in both directions, 17 directly. Across all 22 continuous axes,
tracking retries fall from 18,542 extra ticks on D-633 to 3,559.
The two remaining sensitivity gaps are at the ends of the illustrated
streets. The 21 successful axes including sensitivity are unchanged
from D-638.

**Rue des Eaux and terminal checks (D-641 to D-646).** Two transverse
fans on the last level section recover the Rue des Eaux return. The
[terminal variant](../knowledge/modules/grenelle-passy-access.md)
adds two illustrative 75 cm extensions. All 22 continuous axes now
pass strict local replay, including three requiring tracking. One
additional stepped axis passes separately and 50 axes remain without
a complete grade. Eight grid schedules each pass on 11 to 6, 17 to 24
and the 400.122 m stepped chain. The [grounding check](../knowledge/modules/paris-street-prediction.md)
reduces the long chain's horizontal peak from 49.8 to 18.5 mm.
This tests offline prediction on three chains. It establishes no
pedestrian permission and does not qualify the other axes on the grid.

**Full grid inventory (D-647 to D-649).** On the terminal variant
the [dual replay](../knowledge/modules/paris-street-prediction.md)
improved from 172 to 176 passing schedules over 22 continuous axes
without moving endpoints. The local visit controller passed 20
directly and two with tracking. None has documented pedestrian
access. Of the 51 remaining axes, one has a separate stepped witness
and 50 still lack complete coverage. This is a fixed offline schedule
without live network or display timing.

**Filtered chains (D-650 and D-651).** [Filtered survey search](../knowledge/algorithms/paris-street-search.md)
matched Dijkstra on all 4,356 ordered pairs. Of these 572 are
connected including 66 self pairs. The 475 m and 681 m chains
each passed eight schedules. The largest horizontal target error
fell from 49.75 to 25.51 mm on both with the revised partial-stride
check. The local controller used one and two tracking retries
respectively. The individual inventory retained 176 passes.

**Ordered stops (D-652 and D-653).** The [continuous tour](../knowledge/modules/paris-city-walk.md)
covered 22 axes in 30 traversals. It failed local tracking in
both directions and passed seven of eight grid schedules, with
56.03 mm peak horizontal error against 50 mm allowed. Keep it
out of accepted routes. Receipt checks now recompute cadence
and numeric gates for both inventories and chains.

**Ordered tour recovery (D-655 and D-656).** The same tour
passed eight of eight schedules after checking [grounded ray
misses](../knowledge/algorithms/passy-axis-support.md) and
preventing a witnessed drop through the level deck. Peak target
error fell to 16.82 mm. Both local runs needed tracking after
direct pursuit exceeded its lateral bound. All 176 individual
schedules still pass. This qualifies the offline survey only.
The remaining 51 axes and pedestrian access evidence are separate.

**Allée des Cygnes (D-659 to D-665).** The [terminal island
visit](../knowledge/oracles/grenelle-route-geometry.md#terminal-island-connection-d-659-and-d-660)
joins the ramp to the packed road edge and adds an illustrative
75 cm end cap. The three archived island axes now have strict
grades. On the continuous 701.597 m route, the original fixed
headings passed one of eight schedules. [Optional guidance](../knowledge/algorithms/paris-street-guidance.md)
passed eight with under 0.072 mm grid error and 32.88 mm peak
horizontal error across both controllers. The local capsule
needed reverse tracking and the slope-adjusted clearance witness.
A separate stop on the ramp passed after the downhill retry.
This remains an offline experiment with no pedestrian access claim.

**Combined inventory (D-664).** The [25-axis inventory](../knowledge/modules/paris-city-walk.md)
passed 200 schedules. Selection by predicted drift changed
commands on only the long island axis. The other 24 retained
fixed headings. Filtered reachability grew from 572 to 716 pairs
including the same 66 self pairs. The 48 exclusions remain
outside the continuous filter.

**Passy to the far end of the island (D-666 and D-667).**
The [16-link guided route](../knowledge/modules/paris-city-walk.md)
covers 1.25 km without resetting at the bridge. All eight
schedules passed after the grounded plane corrections. The
peak horizontal error fell from 66.71 to 32.88 mm. Local tracking
and the grade-adjusted witness were necessary. Among the 48
exclusions from continuous search, 26 have no projected interval,
21 have partial coverage and the [separate crossing](../knowledge/algorithms/paris-stepped-streets.md)
passed eight stepped schedules.

**Optional mixed survey (D-668 to D-670).** With the separate
[stepped crossing](../knowledge/algorithms/paris-stepped-streets.md),
190 of 4,356 ordered pairs save 14.041604 m each. The 4–1 path uses
15 links and costs 1,235.986154 m in projection. Only seven of eight
schedules originally passed. A grounded [crest and slope retry](../knowledge/algorithms/paris-grade-clearance.md)
recovered the delayed run on the island. Across all eight schedules
peak horizontal error fell from 66.67 to 32.88 mm and vertical
disagreement from 32.74 to 23.64 mm with no unsupported samples.
The mixed filter requires another inventory scan and eight stepped
schedules before replaying the chosen path. It grants no pedestrian
access and adds no connected pairs.

**Survey replay pages (D-671).** The [trace publisher](../knowledge/modules/paris-trace-publisher.md)
can now stream four 60 Hz authority trajectories after the eight
grid schedules pass. The 400 m mixed chain crosses districts 16
and 15 in both directions. Its 80 blocks preserve 46,334 positions
including starts. This measures offline sample delivery on the
existing pilot geometry. Live district transfer remains separate.

**Playback read-ahead (D-672).** The [HTTP reader](../knowledge/algorithms/paris-trace-pages.md)
checked all 46,334 positions and four district transitions. The
independent ring audit found 6,423 samples where taking the first
district of the cell would mislabel this trajectory. With delivery
inside the 500 ms lead, all 76 internal boundaries used an already
decoded block. Peak decoded storage rose from 14,544 to 29,088 bytes.
This measures local HTTP reads without a browser frame-time claim.

**Bridge replay in Chromium (D-673 to D-675).** On the 4–35 grid
trace the [browser oracle](../knowledge/modules/paris-city-replay.md)
checked all four district changes and a single fetch at the first
crossing's preceding block boundary. In five 640 by 480 SwiftShader
runs per mode, the median callback p95 was 150 ms without shadows
(range 133.5–266.6) and 133.3 ms with the optional
[static shadow](../knowledge/algorithms/paris-bridge-shadow.md)
(range 116.7–183.4). The groups ran sequentially under changing
load, with an additional screenshot before playback in the shadow
series. No performance gain follows from these timings. One depth
pass darkened the shaded road patch from 118.35 to 89.35 on a
0–255 weighted RGB scale. Sky and sunlit asphalt means stayed
unchanged. This covers the streamed bridge only.

**Optional asphalt (D-676).** The [streamed bridge materials](../knowledge/modules/paris-city-finish.md)
reuse all three verified CC0 road maps. At tick 11,910 the sunlit
patch spans 59.70 weighted RGB levels and the shaded patch spans
42.00, up from zero in both. The five-run median callback p95
with shadows rose from 133.3 to 216.6 ms on SwiftShader. The
first view adds three map requests and 12 MiB of decoded base
levels. These numbers cover a software renderer, one light and
the local pilot.

**Bridge material budget and sky (D-677 to D-679).** The colour-only
[finish](../knowledge/modules/paris-city-finish.md) transfers 424,108
bytes instead of 1,751,066 and uses 4 MiB of base levels instead of
12 MiB. In five alternating pairs on D-676 with shadows the median
callback p95 was 166.6 ms for colour only and 200 ms for all maps.
Both retained four district transitions and one shadow update.
Under this light the lit patch means differed by 0.95 of 255.
These local SwiftShader numbers exclude the separate
[photographed sky](../knowledge/modules/paris-city-daylight.md).
It adds 163,564 bytes and changes the light elevation to 47.87
degrees. Both texture budgets passed with the updated shadow bias.
The untextured daylight control recovered a uniform lit road and
kept the sky variation of 50.36 levels at tick 11,910.

**Streamed water (D-680 and D-681).** The optional
[Seine shader](../knowledge/modules/paris-city-water.md) reflects
the daylight panorama across 15 pages with 270 shared positions.
The side view test checks a 1,070-pixel strip on the river. Scene
objects remain absent from the reflection. The shader adds no
image downloads or mirror pass. Callback p95 measured 333 ms in
one software run versus 267 ms for the flat control. Reordering
water after opaque objects measured 433 ms in a separate run and
was discarded. Treat these single runs as diagnostics only.

**Optional scene reflections (D-682).** Removing the Eiffel Tower
from the mirror alone changed 495 of the 1,070 river samples.
There were 55 reflected views for 55 paints. The first frame rose
from 22 to 33 calls and from 46,372 to 86,446 triangles. Software
callback p95 was 300 and 317 ms in two runs. This does not establish
a speedup. Only resident geometry is available to the reflected eye.

**Stationary reflection reuse (D-683).** The extended replay check
needed 48 mirror passes over 56 paints. Repeating the same view
preserved all 1,070 water samples without refreshing the target.
Changing the projection, camera, committed pages or landmark lighting
requires a new pass. Software callback p95 reached 433 ms in this
run. The saved passes do not demonstrate faster moving playback.

**Panorama latitude bounds (D-684).** On the same D-678 replay,
the two sky draws together fell from 18,048 triangles to 5,184.
The first shadowed mirror frame fell from 86,446 to 73,582 triangles
at 33 calls. Forward and left 640 by 480 PNGs at tick 11,910 matched
the originals byte for byte. Both software runs measured 317 ms
callback p95. The crossing gap grew from 328 to 1,047 ms in this
pair. There is no demonstrated latency gain.

**Playback gap attribution (D-685).** On a fresh mirror run the
block crossing took 238.4 ms including 0.2 ms awaiting a pose.
The district crossing took 199.1 ms including 191.9 ms before
demand and 0.1 ms awaiting a pose. Delaying response delivery
until 250 ms after demand produced a 254.5 ms pose interval
despite two superseded requests. The browser fetched the block
once in both runs. These observations cannot attribute the earlier
1,047 ms outlier or isolate GPU time.

**Display corrections (D-635 to D-637).** The [bounded road correction](../knowledge/algorithms/passy-display-clearance.md)
reduces the largest vertical display discrepancy from 33.44 to
26.13 mm over the same eight schedules. Peak error change is unchanged
and the sum of squared changes rises by 0.134%. These are predicted
display coordinates before camera processing or rendering.

**Stitched deck (D-638 and D-639).** The optional [deck repair](../knowledge/algorithms/paris-deck-stitch.md)
eliminates all three projected gaps over 400.122 m. Both static checks
and all eight schedules pass at the 10 nm station threshold. The 73-axis
inventory gains five strict continuous grades (14 to 19). Including
sensitivity and retries, 21 of 22 continuous axes now pass in both
directions against 19 before. The remaining reverse traversal of
TRONROUT0000000000193201 loses support on the avenue. The stepped
axis remains separate. Published grid bytes are identical and the
illustrative apron and access limitations remain.

**Physical walk streaming (D-581).** At 60,455 controller positions, [window reuse](../knowledge/algorithms/paris-walk-stream.md) matched exhaustive atlas selection and municipal cell contents. Including initial loading, 215 of 60,456 requests required a full scan. This local test waits for residency and does not establish rendered continuity or S7 endurance.

**Walking perspective (D-582).** The [camera selection](../knowledge/algorithms/paris-walk-views.md) matched the fully resident pilot in all 58 software WebGL frames. Local selection alone differed in 42. Camera selection cost 45 reads against 19 local or 24 fully resident. Frame time and display while pages are pending remain open.

**Walking page reuse (D-583).** The optional [encoded cache](../knowledge/algorithms/paris-page-cache.md) at 16 KiB saved 21 of 45 camera reads and 22,565 of 734,003 payload bytes across 58 matching frames. It retained up to 16,215 bytes alongside the unchanged decoded peak. Full residency still costs roughly the same tracked bytes for this small pilot. Test continuous display during pending reads before choosing a default.

**Walking turns (D-584, D-585).** The [pending view oracle](../knowledge/algorithms/paris-walk-turns.md) submits all 60,455 poses across four runs. With an 8 KiB cache and twelve-pose delays the centre view differed on 31 of 141 pending frames. Adding 60° side views matched all 141 at 85 reads against 69. The sum of tracked peaks was within 1,304 bytes of full residency. Keep side views optional pending larger scenes, real transfer timings and frame cost measurements.

**Camera selection at municipal scale (D-586, D-587).** The [bounds hierarchy](../knowledge/algorithms/paris-camera-index.md) reduced box tests from 5,301,159 to 659,272 across 339 perspective views with identical ordered selections. The workload places a synthetic box on each of 16,471 official occupied tiles alongside 24 real pilot page bounds. First construction still cost 88–135 ms locally. Citywide mesh coverage, transfer cost and device frame times remain open.

**Camera index startup (D-588).** With [idle preparation](../knowledge/algorithms/paris-camera-startup.md) on the same municipal fixture, the first single-camera query in three fresh headless Chromium tabs took 15.8–17.8 ms against 92.5–146.2 ms with synchronous construction. Completion took 845–914 ms while the reader served flat queries. These CPU measurements exclude page decoding, display and device frame cost.

**Moving camera startup (D-589).** [Temporary groups](../knowledge/algorithms/paris-camera-groups.md) reduced tests from 4,465,923 to 665,754 when all groups were available. Across four headless comparisons the median cumulative cost of selecting three views at 96 controller poses fell from 558.3 to 386.4 ms against exhaustive fallback. The median per-run p95 stayed at 11.1 ms and the median maximum rose from 19.45 to 22.95 ms. Slow early queries remain open.

**Shared camera traversal (D-590).** [Sharing page bounds](../knowledge/algorithms/paris-camera-traversal.md) preserved ordered membership and reduced the median per-run p95 from 8.6 to 6.6 ms over four paired comparisons on the same 96 poses. The median per-run maximum fell from 20.25 to 14.2 ms. Two pairs had higher maxima and one shared query reached 17.6 ms before any mesh loading or display work.

**Served municipal replay (D-591).** The opt-in [browser replay](../knowledge/modules/paris-city-replay.md) reads the inventory and controller trace over loopback HTTP. It loaded a municipal boundary page at tick 9,039, changed rendered geometry through a return turn and restored the starting pixels after rapid seeks. The 640 by 480 headless browser recorded p95 animation callback intervals of 83.4 and 50.0 ms in the two three-second samples using software WebGL. A gap at the water edge is visible from the first pose. Full terrain, the detailed walking client and reference-device frame timing remain open.

**Passy shoreline (D-592).** The optional [municipal bank continuation](../knowledge/algorithms/paris-passy-shore.md) covers 75.76 m of archived shoreline, adds 32 triangles and costs 327 extra compressed bytes. Only the Passy payload changes. The first view still exposes the downstream boundary of the IGN water extract. Full river coverage requires more source geometry.

**Island trees (D-593 and D-594).** The optional [grove](../knowledge/modules/paris-city-canopy.md) adds one draw. On the same Passy route the initial view submitted 36,496 triangles without it, 197,640 with full detail and 37,232 with distance switching. The reverse turn retained 184,979 triangles. At tick 180 the two captures with and without trees differed at 68,112 pixels inside the canvas. Three-second SwiftShader samples gave forward and reverse p95 callback intervals of 100 and 50.1 ms without the grove, 450 and 233.3 ms at full detail, and 150 and 233.4 ms with switching. These short software runs show the remaining near-view cost. They do not establish device performance.

**Intermediate trees (D-595 through D-597).** The [trunk-preserving subset](../knowledge/algorithms/paris-canopy-coverage.md) replaces six of eight full placements in the reverse turn. The first silhouette-only attempt left holes through trunks. The revised cook retains all 1,795 trunk triangles and scores at least 0.858 IoU on four new oblique masks. The turn drops from 184,979 to 103,121 scene triangles while calls increase from 12 to 13. The initial pose stays at 37,232 triangles and 19 calls. The page costs 30,009 more compressed bytes and 40,024 more tracked bytes. Three interleaved pairs of three-second 640 by 480 SwiftShader runs gave 18, 22 and 21 callback intervals with D-594 and 27, 28 and 35 with D-597. Respective p95 values were 450, 200 and 366.6 ms versus 249.9, 300 and 116.8 ms. Scheduling and page transfers varied. These runs support reduced submission and more callbacks in this fixture. They leave frame stability and hardware timing open. All 60,455 window checks passed with a peak of 1,829,285 tracked bytes.

**Distant page (D-598).** With [camera-based replacement](../knowledge/modules/paris-city-canopy.md) the first HTTP pose read 531,528 page bytes against 845,887 and retained 1,402,740 decoded bytes against 1,839,847. Both the first canvas and reverse tick 180 matched the D-597 PNG hashes. The 60,455-position sequential three-camera oracle chose the coarse payload at 24,494 positions and the complete payload at 12,947. It saved 177,099 tracked bytes on average. Peak remained 1,852,841 bytes. With an 8 KiB encoded cache, the complete route read 1,354,438 bytes in 58 reads against 1,351,766 in 56. This defers transfer at startup but costs two additional proxy reads overall. These figures exclude headers and the controller trace. The inventory grew by 100 bytes.

**Controller paging (D-599).** The [sample reader](../knowledge/algorithms/paris-trace-pages.md) loads 13,179 bytes at the first pose instead of 3,442,397. All 102 compressed blocks and their directory total 487,970 bytes against 1,085,759 for whole-trace gzip. The HTTP oracle matched every position, elevation and camera neighbour at 60,455 ticks. The first and reverse tick 180 canvas hashes match D-598. Geometry and initial trajectory bytes together fell from 3,973,925 to 544,707 excluding other directories, scripts and HTTP overhead. The local host still parses the whole trace and spends about 329 ms preparing the blocks.

**Prepared replay (D-600).** The [controller publisher](../knowledge/modules/paris-trace-publisher.md) writes the 102 immutable sample blocks and directory during checkpoint generation. Median local replay registration across five alternating pairs fell from 299.442 to 8.343 ms excluding Python startup. The extra files used 487,970 bytes logically and 839,680 allocated on the test filesystem. The host can serve the entire route without the source JSON. The HTTP comparison uses that JSON separately to check every tick.

**Replay districts (D-608).** The [projected ring lookup](../knowledge/algorithms/paris-trace-districts.md) agreed with independent membership checks at 60,455 pilot positions and 4,204 mixed-cell probes. Selecting the first tile contributor mislabelled 2,190 probes. The annotated first transfer uses 13,263 bytes.

**Client residency (D-601).** After a warm traversal, the [reader circuit](../knowledge/oracles/paris-reader-circuit.md) matched the active pages and sample blocks at all 432,000 simulated steps. The largest drift in tracked committed bytes was 0.03054% with an 8 KiB cache and zero without it. The cache reduced geometry and boundary reads from 563 to 371. This accelerated local pilot excludes the renderer, worker memory and citywide real-time qualification.

**Worker residency (D-602 and D-603).** The [local convergence sampler](../knowledge/oracles/paris-district-load.md#worker-memory-during-convergence-d-602) found a returned RSS increase of 18.34%, 34.07% and 27.71% at the receiving worker in three default release trials. The other three workers stayed within five percent. The unsampled control missed the dispersal step limit on three workers. Two attempts with a two-arena limit lacked the required warm history. This 22-second diagnostic compares equal client counts after rejoining. It does not establish a leak or qualify the two-hour worker gate.

**Allocator accounting (D-604).** Two complete [GNU/Linux probe pairs](../knowledge/oracles/paris-district-load.md#allocator-probe-d-604) found 5.63 and 6.84 MB lower hub RSS across a one-time trim, with less than 85 kB change in allocator-estimated use over those same intervals. Returned hub RSS drift fell from 17.82% to 4.41% and from 20.57% to 6.10% respectively. One additional pair failed the population check. Both complete pairs met timing and traffic limits. The five percent memory gate remains open. Production settings are unchanged.

**Adaptive release (D-605 through D-607).** The [experimental trigger](../knowledge/algorithms/region-heap-contraction.md) ran once on the hub after dispersal. Hub RSS drift fell from +27.22% to +6.21% and from +28.91% to +5.46% in reversed order. Limiting the glibc thread cache to one entry per size class across the test process tree brought all four workers within five percent in [three 22-second trials](../knowledge/oracles/paris-district-load.md#thread-cache-sensitivity-d-606-and-d-607). Maximum growth was 4.44%. Timing and traffic passed. The override includes the load generator. The two-hour server gate remains open and production defaults are unchanged.

**Repeated convergence (D-609 and D-610).** A [continuous four-worker trial](../knowledge/oracles/paris-district-endurance.md) held the same processes for four 45-second cycles. All four recoveries took two seconds. The hub released memory four times and ended at +3.25% RSS. The other three workers ended at +7.39% to +8.74%. The third dispersal reached 45.411 ms p99. In a separate two-cycle comparison a fixed glibc mapping threshold increased final RSS on all three returning workers. The short D-607 outcome does not establish stability over repeated admissions. Two-hour and distributed evidence remain open.

**Empty-region release (D-611).** Lowering the experimental drop and free-space floors to 3 MiB only at zero players passed the [four-cycle comparison](../knowledge/oracles/paris-district-endurance.md#empty-regions-d-611). Maximum final RSS drift fell from 8.74% to 4.11%. Phase p99 peaked at 30.635 ms and all four recoveries took two seconds. The 180-second local trial leaves the two-hour and distributed gates open. Production settings are unchanged.

**Two-hour trial (D-612 and D-654).** The [160-cycle loopback run](../knowledge/oracles/paris-district-endurance.md#two-hours-on-loopback-d-612-d-654)
failed the state continuity gate. All 48 migrating clients missed
state during cycle 38, accounting for 92 client-seconds. Final
raw RSS drift peaked at 4.47%. The incomplete history prevents
qualification. Repeat with scheduling evidence before attributing
the slowdown to a subsystem.

**Scheduler sampling (D-657).** The [two-cycle pilot](../knowledge/oracles/paris-district-endurance.md#scheduling-pilot-d-657)
passed with two-second recoveries, a 21.906 ms maximum phase
p99 and 2.92% maximum final RSS drift. The optional scan took
525 µs per worker at p95. The two-hour gate remains open.

**Long scheduling trial (D-658, D-696).** All checked client
seconds carried state. The [160-cycle trial](../knowledge/oracles/paris-district-endurance.md#long-scheduling-trial-d-658)
failed the 100 ms heap alignment limit on 16 pairs, peaking at
1.209 s. Four concentration windows 30 minutes apart were affected.
No strict memory or timing result is available.

**Eiffel landmark (D-559).** The [streamed tower](../knowledge/algorithms/paris-landmark-stream.md) changes 717 pixels in a 160 × 160 bridge view. Its 208,389-byte page loads once across the 37 island stations. The six-layer inventory still covers 655 cells. The daylight reference has no physical or night qualification.

**Eiffel night lighting (D-560).** The [analytic wash](../knowledge/algorithms/paris-landmark-night.md) differs from the detailed lookup by 2.51 display luma levels on average over 717 bridge-view pixels. It avoids 81,952 bytes of lookup data and keeps one tower draw. GPU cost, wider city lighting and the held-out dusk revisit remain open.

**Regional recovery (D-561).** The [reservation index](../knowledge/algorithms/resident-reservations.md) reduces median placement checks for 4,096 residents from 60.41 to 5.22 ms. Keep the scan below 512 entries. The [512-resident test](../knowledge/modules/resident-checkpoints.md#indexed-recovery-with-512-residents) matches the tick 60 group digest after immediate replacement and after replaying 30 missed ticks. One local observer saw the target update within 1.11 s in all six replacement trials. The four-worker interaction gate remains open.

**Populated worker replacement (D-562).** The [local four-worker trial](../knowledge/oracles/paris-district-restart.md) preserved 512 resident IDs and matched all three continuing groups after 30 replayed ticks. The 32 returning players regained control and all 128 clients confirmed motion. Replaying a door operation left its two-entry journal intact. Three launches took 1.20 to 1.48 s through the acknowledgement barrier. Real-time S7 qualification on separate hosts remains open.

**Exclusive door replay (D-563).** The optional [ordered decision file](../knowledge/algorithms/paris-door-events.md) reconstructed the same 7,769 bytes as a direct snapshot after 140 commands and two checkpoint rotations. The [four-worker comparison](../knowledge/oracles/paris-district-restart.md#decision-replay) matched all six outcome and population reports. The two-command event file used 722–726 bytes versus 347–348 for the snapshot. Shared moving doors and a unified world journal remain open.

**Physical door replay (D-564).** The [clocked panel trial](../knowledge/algorithms/paris-door-events.md#physical-release-comparison) killed an exclusive server between each decision and its first collision release. Both storage modes matched at all 54 measured walking positions across closed, open and closed approaches. A separate 69-command replay preserved the full pose timeline after compaction. Shared ownership and continuous angular motion remain outside this mode.

**Shared door replay (D-565).** The [shared history](../knowledge/algorithms/paris-shared-door-events.md) recovered all 7,680 reference bytes after two transfers and a checkpoint rotation. The event file used 8,125 bytes. After both local servers stopped between opening and collision release, their replacements agreed on owner B at epoch 2. A retry left the file unchanged and the walker crossed in 36 inputs. Readers verify the digest and replay up to 64 decisions under the lock. The trial leaves sustained throughput and multi-host recovery unmeasured.

**Populated ownership recovery (D-566).** In the [four-worker comparison](../knowledge/oracles/paris-district-restart.md#transfer-during-recovery), a surviving worker took over an open door while its owner was offline. All 64 affected readers saw authority return to the replacement at epoch 4. The four shared runs matched both exclusive controls on 512 residents and two action outcomes. Replacement took 1.23–1.96 s on loopback. The timer excludes failure detection and the explicit takeover command during downtime.

**Local door failover (D-567).** An opted-in [surviving region](../knowledge/algorithms/door-failover.md) can acquire authority on process lease loss. A routed player kept the same walker and closed the door before the old owner returned. Both [populated trials](../knowledge/oracles/paris-district-restart.md#owner-exit) matched the manual controls. Processing 23 released ticks through all 96 surviving clients and confirming the new owner took 1.06–1.20 s locally. A suspended lease holder keeps authority. Multi-host detection remains open.

**Shared door outbox (D-568).** The [compacted projection](../knowledge/modules/paris-door-outbox.md) recovered the latest logical state at two local destinations after both regions exited. In the 128-player failover trial the snapshot and event projections used 401 and 397 bytes respectively. Each matched all 64 affected SDK readers. Transfer epochs and content revisions survive reordering. Publication is on demand. Automatic delivery, every intermediate transition and the physical timeline remain outside this projection.

**Local door delivery (D-569, D-570).** The [publisher](../knowledge/modules/paris-door-delivery.md) delivered an edit and an ownership change while a second recipient could not write. The [neighbouring visit](../knowledge/modules/paris-door-replica.md) exposed the opening to its SDK reader 176–190 ms after the writer receipt in three loopback trials. It recovered a later closure with both original regions and the publisher offline. Repeated polls retain one current logical state. Cross-host transport and physical releases remain open.

**Tools/distributed simulation · after Q16 and Q19.** Build the sparse tile index from the union of the 20 official arrondissement polygons, including both woods. Read high-level bounds and coarse skyline pages at boot. Populate terrain, Seine banks, bridges, streets, buildings and park paths from the frozen map layers. Produce a small CI fixture and the full Paris S7 world. Report area, source features processed or explicitly excluded, missing tiles, cook hours, asset counts and encoded bytes per arrondissement. A disjoint camera path and a revisit after dusk are held out from tuning. [Cube hierarchy](../crates/osage-cubes/src/lib.rs) · [Region proposal](05-regions-and-light.md) · [Content pipeline](../tools/bistro/export.py)

Separate a logical region's ID from the worker hosting it. Index active bodies and subscribers, keeping hot regions in memory and cold regions as snapshots plus a tick-indexed event journal. Resume a cold population from its schedules, replay durable events once and materialise actors with stable IDs ahead of contact. Multiplex several regions on each worker. Move interacting islands with the Q16 ownership protocol when load shifts. Time-slice navigation jobs and baking outside the authority tick. Write an outbox in the same transaction as durable world changes, with idempotent consumption by the gateway and neighbouring workers. Persist detached props, doors and resident activities. Pin a fixture tick, worker placement, snapshot and event digest to make a failure reproducible. [Region routing](../crates/osage-region-link/src/lib.rs) · [World and server research](../research/03-world-server-replication.md)

**Accept** S7 on four workers with four reference vCPUs each, using separate load generators. Hold the Q14 bandwidth limit per client and the tick limit per worker under balanced load. During convergence, move 64 clients into one district, keep p99 step ≤33.3 ms, then return to ≤25 ms within 10 s after dispersal. A restart restores the latest committed event revision and makes its area interactive again within 5 s on the test setup. Replay the journal into a clean server and match durable-state hashes. After the two-hour circuit, client streamable bytes and resident worker bytes for the same active set must be within 5% of the initial warm footprint. Check that every occupied base tile intersecting the city boundary has its required data and that the union of clipped terrain or water tiles leaves no unexplained hole. The 20 arrondissement checkpoints and one path inside each wood must be reachable. Validate the rendered routes against frame and continuity limits. Pin eight review sites across Paris, including Bir-Hakeim, the Eiffel Tower, Île de la Cité, Montmartre, Bastille, Canal Saint-Martin and both woods.

### Q21 — Qualification and cutover

**S6 evidence (D-817).** The [offline attester](../knowledge/oracles/paris-s6-evidence.md)
checked two archived Grenelle visits against their own routes,
the two visitors' shared bollard histories, three pairs of camera
reports and nine view pairs. All six checks passed. The release
verdict remains inconclusive. The archived walks lack frozen
release provenance, frame distributions, resident byte counts,
reference masks, population, sound and native parity evidence.

**S6 camera positions (D-818).** Replaying the same two bundles
offline added three checks. Across 170,006 paired positions the
greatest native to browser distance was 0.106 mm in physical
follow, below the 1 mm limit. Both implementations received shared
anchors. Independent live movement and rendered image equivalence
remain open.

**S6 footstep replay (D-826, D-827).** The [offline replay](../knowledge/oracles/paris-s6-footsteps.md)
verified 876 grounded strikes across the complete route. Both
archived manifests lacked material tags. In separate tagged
recooks, all 197 paving attacks changed and the 679 asphalt
attacks were identical over their first 100 ms. The two new gates
bring the paired check to eleven passes. Live sound timing and a
full visit on the tagged revisions remain unqualified.

**Live material crossing (D-828, D-829).** Four [silent browser
recordings](../knowledge/oracles/paris-live-materials.md) on the two
tagged variants verified 164 local strikes. The main thread and
worker each produced 24 asphalt and 17 paving attacks per visit.
The four event-to-software-output p95 values ranged from 40.58
to 41.64 ms. This brings S6 to twelve passing checks on the
recorded subsets. The short crossing does not qualify hardware
latency or the full route on the new revisions.

**Full dressed walk (D-830).** A [two-page draw trace](../knowledge/oracles/paris-s6-draw.md)
on the tagged dressed revision verified all 58 stops and the
return of the changed bollard. Across 7,119 traveller intervals,
p95 was 218.1 ms and p99 was 353.3 ms. On the Passy crossing p95
rose from 222.6 ms outbound to 377.9 ms returning, while the
stationary witness went from 309.2 to 299.5 ms. These are draw
return intervals on SwiftShader at 427 × 252. Release hardware
and presentation timing remain unassessed.

**Passy turn (D-831, D-832).** With the same eye and the recorded
return orientation, [distant tree cards](../knowledge/algorithms/grenelle-bridge-trees.md)
reduced submissions from 373,744 to 91,826 triangles. Median draw
through readback fell from 91.7 to 27.6 ms on SwiftShader. The
trial changed 614 of 107,604 pixels at the turn. Keep it opt-in
pending moving continuity and hardware measurements.

**Bridge continuity (D-833).** On 401 interpolated return poses
the [complementary tree mask](../knowledge/algorithms/grenelle-bridge-trees.md)
reduced the worst switch from 151 to 31 pixels with a channel
change above 16. The mask submitted 34.7% fewer triangles than
the original and 8.2% more than the binary switch. Repeated
software trials reproduced the crossing records. Keep both
treatments optional pending fast turns and perceptual evaluation.

**Bridge turns (D-834, D-835).** Over four fixed-eye rotations,
[mean depth selection](../knowledge/algorithms/grenelle-bridge-trees.md#fixed-eye-turns)
removed all twenty switches observed with depth blending. The
walking peak dropped from 31 to 26 pixels. The tradeoff was 10.3%
more pixels differing from the original across 96 orientations
and 1.3% more submitted walking triangles than depth blending.
No release profile has changed.

**Release/quality · after Q06–Q20.** Run S0–S7 on one frozen asset manifest and source revision. Add a city attester alongside the kart attester for frame distributions, byte budgets, portal/landing correctness, actor counts, outcomes, image masks and sound cues. Store compact JSON receipts, exceptional traces and links to authorised captures. Keep one fast deterministic test per subsystem in CI, and schedule full GPU runs only on the project's approved hardware. Perform the blind comparison and report the registered intervals and matched frame timings for both profiles. A failure is recorded against the responsible ticket with scene, tick and data revision.

Enable the new paths per world and capability. Start with a replay, then an opt-in district and one authoritative region, then two regions, then default native/browser entry points. Test returning to the former reader with its compatible manifest, restoring the old server process **before** enabling a new epoch format, and restoring from a snapshot **after** enabling it. Mixed versions either negotiate the compatible subset or receive an explicit upgrade requirement. Keep both asset manifests reachable through the rollout. **Accept** when each mandatory technical gate and the declared comparison criterion has its own receipt. Attribute advances to the measured scene, edition/profile and hardware. City-wide qualification requires S7 on the official Paris extent, with its mapped routes, population and per-arrondissement results. The second-PC run and the headless/native/browser consistency check belong in the release record. [Bench contract](../bench/README.md) · [Protocol compatibility](adr/0002-protocol-v0.md)

## Work in the software Osage uses

The current lockfiles pin Bevy/Solari 0.20.1, wgpu/Naga 30.0.1 and three.js 0.187.0. Rapier, Recast and meshoptimizer are proposed evaluations. Measure an unmodified release first. For each adopted change record its version, licence, fixture, before/after result and local fallback. A temporary upstream patch has an owner, an exact revision, a removal condition and a test that also runs against the unpatched version. [Rust lockfile](../Cargo.lock) · [Browser lockfile](../package-lock.json)

| Software | Change to prototype and ownership boundary | Proof and disposition |
|---|---|---|
| Bevy render, ECS and Solari | Q06 experiments with batched extraction and indirect submission in an Osage plugin first. Q08 isolates mask/skin support, invalidation or energy bias in a small standalone Bevy scene. A generic missing render hook or verified estimator defect belongs in a proposed Bevy change. | Compare pinned, local patch and next compatible release on the same CPU trace, light patches and motion masks. Keep scene policy, tier selection and denoiser tuning in Osage. [Solari design](https://bevy.org/news/bevy-0-17/#bevy-solari-raytraced-lighting-experimental) |
| wgpu and Naga | Query features and limits once, including timestamps and indirect draws. When a backend or shader translation behaves differently, reduce to a tiny dispatch/draw, fixed input buffer and expected pixels. Use a validation test at the narrowest layer that exhibits the fault. | Run on two backends with identical inputs. A working Osage fallback is available while a generic conformance fix is evaluated upstream. [wgpu feature contract](https://docs.rs/wgpu/30.0.1/wgpu/struct.Features.html) |
| GDAL and PROJ (proposed cook tools) | In Q02 project and clip the Paris vector layers with `ogr2ogr` and align the ground raster with `gdalwarp`. Pin the coordinate operation, grid files, tool versions and no-data rule in the import receipt. | Compare the two-bank control points and a tile seam before exporting meshes. Ship the converted tiles to clients. [GDAL vector conversion](https://gdal.org/en/stable/programs/ogr2ogr.html) · [GDAL raster alignment](https://gdal.org/en/stable/programs/gdalwarp.html) · [PROJ coordinate operations](https://proj.org/en/stable/operations/index.html) |
| Blender/Cycles, FFmpeg/libaom and dav1d | Extend the existing exporter and baker with geometry revisions and linear reference outputs. Pin bake/encode settings in the cook receipt. Decode first, middle and last probe tile independently on both build platforms. Use separate quality and timing runs. | Extend the existing last-tile smoke test, compare decoded pixels to source, and track bytes and CPU time per ready tile. Escalate an isolated codec fault only if a valid independent bitstream decodes incorrectly. [Light packer](../crates/osage-hologram-stream/src/bin/light-pack.rs) · [Decoder](../crates/osage-hologram-stream/src/decode.rs) · [AV1 specification](https://aomediacodec.github.io/av1-spec/) |
| three.js and browser APIs | Q17 shares the manifest reader, packing tests and lifecycle cases across the web paths. Encapsulate WebGPU/WebGL differences in the renderer adapter. Capture one minimal scene if culling, skinning or recovery from context loss differs at the same inputs. | Require output masks, timings and a named fallback before enabling the new backend by default. Keep world streaming priorities and networking in Osage. [three.js level selection](https://threejs.org/docs/pages/LOD.html) |
| meshoptimizer, Rapier, Recast | Trial the mesh simplifier only in the cook, the solver behind the headless dynamics interface, and navigation meshes as server/cook inputs. Check licence compatibility, native/Wasm build surface and determinism where required for each adoption. | Q03 seam/byte targets, Q10/Q12 contact replays and Q11 multi-floor routing decide independently. Retain full-detail ring meshes, the walk-grid adapter or authored links on fixtures where the new option fails. [meshoptimizer](https://meshoptimizer.org/) · [Rapier](https://rapier.rs/docs/user_guides/rust/determinism/) · [Recast](https://recastnav.com/) |
| Protobuf, Rust/TypeScript SDKs and transports | Add fields and world types through the existing schema bundle. Pin encoded vectors for both SDKs, test missing/unknown fields, negotiation, tick floors, and ordered recovery over WebSocket as well as WebTransport. | Extend the existing conformance tests before changing defaults. Major incompatible world payloads receive a new type major. Keep large immutable assets on the HTTP content path. [Wire schemas](../spec/proto/osage/v0/protocol.proto) · [TypeScript session](../packages/sdk-ts/src/session.ts) |

## First three pull requests

1. **Replay contract (Q01).** The independent `ville-paris` runner checks both deck approaches and the roof drop with two CPU methods. Extend its receipts with content readiness and keep the Bistro timing run under its own scene ID.
2. **Bir-Hakeim at two levels of detail (Q02/Q03).** Import one mapped Grenelle building and the bridge crop. Export both deck IDs, the roof ID, a coarse visual parent and its first child mesh. Check the coordinates on both banks. Compare silhouette masks at the same Paris camera and rerun the independent Bistro S0 control.
3. **First late-page landing (Q04/Q05).** Connect a virtual-clock demand planner to a reader that can hold and release a named page. Write the invariant test for the lower level beneath the Bir-Hakeim rail deck first. Wire the same path into the offline client, then the HTTP reader. Record the moment the support was requested, verified, activated and touched.

Existing commands for the starting fixtures, from the repository root, are below. The city run embeds its original scene. The S0 film needs the prepared Bistro street and probes. Use a dedicated output directory for each capture. At the planning snapshot the first command passed eight cube tests, 24 kart physics unit tests and two recorded-bit tests.

```sh
cargo run --release -p osage-ville-paris -- --bench bench/out/ville-paris/local
cargo run --release -p osage-ville-paris -- --verify bench/out/ville-paris/local
cargo test --locked -p osage-cubes -p osage-kart-physics
cargo test --locked -p osage-server --test region_elsewhere
cargo run --release -p osage-kart-native -- --bench --tier T2
OSAGE_FILM_EVERY=1 cargo run --release -p osage-paris-native -- --offline --tier T3 --ring --film bench/out/city-s0-diagnostic 7
```

A change that lands includes its fixture, its pass/fail result and the knowledge card for the implemented mechanism. Record a new design decision when a measured experiment changes an adopted interface, dependency or tier default. [Knowledge index](../knowledge/index.md) · [Decision log](decisions.md)

## Matched pedestrian impacts

The city can now import a parent-first articulated object for an impact on a freely moving bonnet. The test identifies the first contact substep, the deepest sampled limb overlap and whole-body lift-off relative to the moving top face. It records the scene, rig and replay digests. The two routes start the box at rest or at 2.8 m/s. [Object format](08-object-format.md) · [Impact oracle](../knowledge/oracles/pedestrian-impact.md)

## Qualification of local district pages

The original Bir-Hakeim fixture is available as a coarse visual parent, 323 detailed visual tiles and 309 physical tiles. The paging replay advances the same 60 Hz descent with actual file reads under a simulated transfer clock. At 20 Mbit/s per channel, both 200 and 600 ms request delays passed with a radius of 64 m for collision and 48 m for fine visual geometry. Holding the collision tile through impact lets the capsule pass through the bridge. Holding only the visual tile retains coarse detail at the correct physical landing. The protected replay now reads a 23,690-byte catalogue of exact upward support faces. The rail, road and roof land at ticks 807, 67 and 790 with a two-second page delay. The complete page replaces the support in the solver. Vertical walls and ceilings still require their physical page. [Method and replay](../knowledge/algorithms/district-paging.md)

The 1,000-approach run uses a fixed seed, four arrival conditions, and a reference with resident geometry for every route. Predictive contacts on the single capsule reduced the maximum downward excursion from 79.28 mm to 9.75 mm. The 4 cm limit went from 62 failures to zero. The protected runs matched the reference contact tick in all cases. In the later district format, shared visual model pages and material instances use a 96 m visual request radius with a 64 m physical radius on the three measured descents. A 96-case sweep includes separate impulse and surface-crossing controls at the internal road edge. [District method](../knowledge/algorithms/district-paging.md) · [Reproduce the approaches](../worlds/ville-paris/check-approaches.py)

## Island grove transfer comparison (D-845)

On 2026-12-20 the D-672 inventory and D-837 circuit on an i5-1335U
read the detailed grove 24 times. [Delta lanes](../knowledge/algorithms/paris-canopy-lanes.md)
reduced each payload from 315,695 to 242,047 bytes. Meshoptimizer
vertex and exact index sequence coding with unchanged colours and
outer DEFLATE reached 233,467 bytes before framing. Keep delta lanes
optional. They avoid shipping a new browser decoder but require
220,980 transient bytes. Full restored buffers matched byte for byte.
With the same 8 KiB cache, scene reads fell from 11,361,629 to
9,594,077 bytes across 663 requests. The 2,070 recorded spans and
peak committed content of 1,881,468 bytes matched. One Node trial
took 5.64 s versus 5.01 s for the original including all controller
and scene updates. This is a bandwidth tradeoff on one itinerary.

## Depth views on the bridge (D-1027)

21 December 2026. Run the [depth view oracle](../knowledge/algorithms/depth-views.md#oracle)
with the dressed S6 manifest `788e24d33de9d44d761b595a0dd87699f6596ae3a0066fba8583a5407653e7e4`
and receipt `831faad802b22fb3b374b35c46ec99ab3226fd91df0c35d568b9b9fbaf0401cc`.
Headless Chromium 155.0.8059.84 used SwiftShader WebGL2 and MSAA.
The page was 480 × 360 CSS pixels. The drawing buffers were 1920 × 1080
and 2560 × 1440. Hold the walkers and ordinary daylight fixed.

On Bir-Hakeim looking towards Grenelle, 14 trees of 20,143 triangles
each accounted for 282,002 of the 373,744 triangles at stop 37. Hiding
all 14 changed only 8,937 pixels at 1080p and 15,453 at 1440p. A small
whole-frame error can hide a large change to the trees.

Compare the existing [angular cards](../knowledge/algorithms/grenelle-bridge-trees.md),
meshoptimizer 1.1.1 and two views of each eligible tree. For the
simplifier, retain the original attributes, weight the three colour
channels at 0.5 each, allow pruning and permissive collapses and aim
for 2,000 triangles at relative error 0.01. The result was 7,481 at
0.0099912, with a shared 44,886-byte index buffer. Simplify once outside
the timed runs. Use the same limits for that mesh and the new views,
over 70 m and at most 144 projected pixels across the bounding sphere.
The flat control allocates the same targets but draws at centre depth.

In each cell the first number counts submitted triangles. The second
counts pixels with a difference greater than 16 in any 8-bit RGB channel
against full geometry at the same camera. Sum one settled frame for each
heading (37 and 38) at each stop (37, 32, 27 and 22) in the eight-view
column. The last column sums twelve steps between stops 38 and 39 with
the heading from 38, including all offscreen refresh triangles.

| Height | Method | Stop 37 looking back | Eight views | Twelve moving frames |
|---:|---|---:|---:|---:|
| 1080 | Original | 373,744 / 0 | 1,952,389 / 0 | 4,484,928 / 0 |
| 1080 | meshoptimizer | 196,476 / 3,562 | 1,483,895 / 14,291 | 2,534,980 / 45,198 |
| 1080 | Angular cards | 252,922 / 1,483 | 1,811,442 / 2,178 | 3,276,780 / 18,876 |
| 1080 | Flat | 91,770 / 3,453 | 1,207,172 / 12,851 | 1,906,898 / 37,016 |
| 1080 | Depth | 91,770 / 3,457 | 1,207,172 / 12,838 | 1,906,898 / 36,701 |
| 1440 | Original | 373,744 / 0 | 1,952,389 / 0 | 4,484,928 / 0 |
| 1440 | meshoptimizer | 272,448 / 1,759 | 1,686,487 / 8,273 | 3,383,334 / 19,865 |
| 1440 | Angular cards | 373,762 / 462 | 1,952,407 / 462 | 4,485,000 / 1,303 |
| 1440 | Flat | 212,616 / 1,723 | 1,529,428 / 7,364 | 2,772,947 / 18,521 |
| 1440 | Depth | 212,616 / 1,723 | 1,529,428 / 7,361 | 2,772,947 / 18,482 |

### What depth buys

The return view kept 119 draw calls. At 1080p all 14 trees switched.
At 1440p eight switched. Alpha-to-coverage lowered the 1080p count from
4,162 to 3,457 against binary coverage. Its separate timing cost remains
unknown. Angular cards kept more of the original geometry and had fewer
large errors. Depth made little difference to the flat image on this
walk. Its advantage appeared where a box protruded through a wall.
The flat control lost the front face. The depth version agreed with
full geometry for both wall positions. Two runs matched all 260 pairs
of candidate and reference hashes, with unchanged canvas alpha. A turn
through 0, 4, 8, 4 and 0 degrees after filling needed no new captures
and returned to the starting image.

With the water clock running, sun hashes from different runs diverged.
A separate 1080p check with reduced motion held the river still. The
number of submitted depth views was 14, 0, 0 and 14 across day, sun,
sunset and day. Both sun settings matched the full-geometry controls
byte for byte and the last day matched the first.

### Cost and limits

The return view inherited three captures at 1080p and one at 1440p.
The first draw including readback took 213.5 and 306.0 ms respectively.
Filling the remainder took 11 and 7 captures at one per update. The
walk required 9 and 2 refreshes. Peak nominal target storage including
colour mipmaps and depth was 8,563,352 and 4,893,344 bytes before
driver costs. Original meshes remain resident.

Eight alternating pairs on the settled return view timed the draw
through synchronous readback, excluding selection and capture. The
median for the full scene and the median for depth were 217.8 and
150.1 ms at 1080p, 300.3 and 259.8 ms at 1440p. Depth took less time
in all eight pairs at each size. Two identical full draws also gave
286.0 and 265.6 ms at 1080p, 298.4 and 301.5 ms at 1440p. Load varied
between runs. Avoid ranking separate pages by these absolute times.

Across five warm updates per fixed view, including selection and
readback, p95 and maximum were 292.1 and 295.3 ms for full geometry
versus 163.7 and 164.6 ms for depth at 1080p. At 1440p the corresponding
pairs were 302.4 and 325.4 ms versus 282.5 and 286.9 ms. These 40
software samples per method and size cannot establish input latency
or hardware frame pacing. Keep the mechanism opt-in. The full route
with a nearby person and a persistent changed object, both hardware
profiles and the [sunlit material and contact checks](../research/19-street-rendering.md)
remain open.

## Geometry in the river reflection (D-1029)

21 December 2026. Use the same manifest and receipt as the
[bridge comparison](#depth-views-on-the-bridge-d-1027). Run the
[reflection oracle](../knowledge/algorithms/reflection-detail.md#oracle)
in software WebGL2. At 1080p on stop 37, looking in the direction
from 38, the first high sun frame submits 1,128,166 triangles. Count
at each draw because nested renders can reset the ordinary counters.

| Pass | Calls | Triangles with original geometry | With reflection detail ready |
|---|---:|---:|---:|
| Main view | 120 | 378,256 | 378,256 |
| River update at 640 × 360 | 119 | 377,582 | 225,080 |
| Sun shadow at 2048 × 2048 when refreshed | 92 | 372,328 | 372,328 |

Each pass originally submits 14 trees at 20,143 triangles each.
The [selected method](decisions.md#d-1029--select-geometry-for-a-reflected-view-independently)
uses one 55,500-byte index buffer for 9,250 triangles per tree when
the reflected view allows it. This saves 40.4% of the reflected
triangles and 20.2% of the combined main and reflected triangles
with a cached shadow (755,838 to 603,336). The draw count stays
constant. Reusing an existing river image avoids the pass altogether.

### Visible changes

Freeze waves and walkers. Force each reflection to refresh. Alternate
full and selected geometry inside the reflection, then remove the same
trees from the reflection only. Count display pixels where any RGB
channel differs by more than 16 out of 255 from the full reference.
The 1080p observations below include the effect of water shading.

| Light and eye | Trees simplified | Reflected triangles before → after | First trial | Selected | Omitted |
|---|---:|---:|---:|---:|---:|
| Sun 37 | 14 | 377,582 → 225,080 | 14 | 15 | 190 |
| Sun 27 | 6 | 297,010 → 231,652 | 471 | 308 | 1,706 |
| Sun 22 | 4 | 194,370 → 150,798 | 718 | 162 | 2,763 |
| Sun 18 | 0 | 154,050 → 154,050 | — | 0 | 46 |
| Low sun 37 | 14 | 377,582 → 225,080 | 21 | 20 | 240 |
| Night 37 | 14 | 373,070 → 220,568 | 4 | 4 | 133 |

The first trial used relative error 0.01 and 0.5/0.75 target pixels.
It reached 200,314 reflected triangles at sun 37. With 0.007 and
0.25/0.30 pixels, the count of marked differences fell from 4,062 to
1,629 over the 15 common views in 720p, 1080p and 1440p. Omitting
the trees gave 16,422. One extra pixel at sun 37 illustrates the
variation between views. A single pixel at sun 27 still changed by
113 channel units. The closest view, added after the initial trial,
matched every channel of the full reference at all three sizes.
Two independent runs of the selected variant matched reference and
candidate hashes and error totals at all 18 views. The direct and
shadow geometry stayed intact and alpha was unchanged throughout.

### Time and limits

Six pairs per size at sun 37 include the synchronous readback. The
full control overrides selection inside the mirror, so both modes pay
for selection. Medians in milliseconds on SwiftShader follow.

| Height | First run full / selected | Repeat full / selected | Pairs faster with selected geometry |
|---|---:|---:|---:|
| 720 | 624.7 / 544.4 | 413.4 / 386.2 | 11 of 12 |
| 1080 | 965.0 / 952.1 | 647.2 / 597.2 | 7 of 12 |
| 1440 | 1,863.8 / 1,650.2 | 864.6 / 835.2 | 9 of 12 |

Load varied. At 1440p the first run's slowest selected draw took
3,073.6 ms against 2,842.7 ms for full detail. Initial 1080p draws
retained full detail and took 3,728.8 and 4,179.8 ms. The first
observed simplified draws completed at 5,923 and 6,160.5 ms from
the condition change. Those times include compilation, shadow setup,
rendering and readback. They cannot isolate worker time.

Keep `reflection-detail=auto` opt-in. The browser test covers one
static coloured model and still water. Motion, other materials, actual
device frame times and input response remain open. The
[native mesh thresholds](08-object-format.md#closer-detail-transitions-d-1028)
apply to a separate path with certified deviations.

## Sky visibility under a viaduct (D-1030)

21 December 2026. Compare the [sky visibility field](../knowledge/algorithms/sky-visibility.md)
against [independent ray queries](../worlds/ville-paris/visit/route/check-sky-reference.mjs)
on the graded Bir-Hakeim road. Use the S6 build with manifest
`6a9de9a95b1faec19c62ed3e9e76efccdb9cedc31bbfb15a5f41b5b663bd482e`
and the 58-stop receipt
`87ac026a7a8c72740a66607fbb150cb2b8c7a03ad4f4b584452ffdf7d327b742`.
Run from the repository root with the build root, manifest path,
output directory and receipt path in the variables below.

```sh
node --test crates/osage-hologram/web/*.test.mjs worlds/ville-paris/visit/route/check-bridge-trees.mjs
python3 -B worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-sky "$RECEIPT"
```

### How much light reaches the road

Cast 4,096 cosine-weighted rays per point, using a polar grid in world
space. Sample 70 places across the span, 96 around four pairs of posts
and 96 around four other pairs. The post probes are 4 to 114 cm from
the feet. They deliberately overrepresent contact errors. The table
gives absolute error in the fraction of visible sky over all 262 points.
The overhead control keeps just the 84 triangles above the road. Both
profiles use 4,692 blocking triangles.

| Geometry and treatment of hidden samples | Mean | P95 | Maximum |
|---|---:|---:|---:|
| Unobstructed sky | 0.5309 | 0.8738 | 0.8772 |
| Overhead only | 0.1187 | 0.4068 | 0.4189 |
| Light, raw | 0.0242 | 0.0975 | 0.2324 |
| Light, constant extension | 0.0224 | 0.0847 | 0.1269 |
| Light, one-sided linear extension | 0.0178 | 0.0573 | 0.0935 |
| Full, raw | 0.0176 | 0.0940 | 0.1701 |
| Full, constant extension | 0.0133 | 0.0565 | 0.0939 |
| Full, one-sided linear extension, 128 directions | 0.0144 | 0.0391 | 0.0715 |
| Full, one-sided linear extension, 256 directions | 0.0099 | 0.0333 | 0.0661 |

Use the [one-sided extension](decisions.md#d-1030--measure-diffuse-sky-visibility-on-static-receiving-surfaces)
only inside a solid foot. It leaves the span probes unchanged and
reduces the largest error by more than half on each grid relative to
raw storage. Mean errors on the second post series were 0.0228 and
0.0109. At 8 m along the bridge the reference falls from 0.819 by the
outer edge to 0.421 at the centre. The finer grid gives 0.809 and 0.429.

### Separate the sky from the sun

Follow the [lighting controls](../research/19-street-rendering.md#correction-and-separation-of-lighting-effects).
Freeze the walkers. Compare at stops 37, 31 and 38 under high sun
and with the hemisphere disabled. Also check low sun, sky alone and
disabled sun shadows at stop 37. Two runs matched map bytes and both
image hashes in all 18 comparisons. All six direct-only pairs matched
exactly. No channel brightened, alpha stayed constant and switching
back to ordinary daylight restored the original pixels.

At 1080p, stop 37 looking towards Grenelle changed 750,530 pixels,
62,734 by more than 16 out of 255 in any RGB channel. The largest
difference was 38. Both draws submitted 239 calls and 755,990 triangles
with a forced river update and cached shadows. Beside the posts,
1,228,178 pixels changed, 188,219 by more than 16. Both draws used
59 calls and 468,960 triangles. These differences measure the reach
of the effect. Only the ray comparison measures visibility accuracy.

### Cost and limits

Chromium 155.0.8059.84 used SwiftShader WebGL2 on an i5-1335U.
Worker times include delivery. Each frame time is the median of four
paired draws at stop 37 including synchronous readback, in milliseconds.

| Profile | R8 map and directions | Worker first / repeat | First original / enabled | Repeat original / enabled |
|---|---|---:|---:|---:|
| Light at 720p | 1024 × 192, 192 KiB, 96 | 988.6 / 485.9 | 501.3 / 486.8 | 243.1 / 244.3 |
| Full at 1080p | 2048 × 192, 384 KiB, 256 | 3469.7 / 2830.8 | 644.9 / 765.2 | 405.1 / 399.3 |

Concurrent build load varied. The slowest repeated full draw rose from
418.4 to 471.7 ms. These measurements establish neither a speed gain
nor frame pacing on a physical GPU. Keep `sky-visibility=light` and
`sky-visibility=full` opt-in for sun and sunset. The road retains its
original lighting during preparation. In the moving light-profile
check, road and paint advanced together from zero to one in six equal
steps, then held. The 300 ms fade advances by at most 50 ms per update.
Reduced motion applies the change immediately.

The reference covers one static receiving layer with world-up sky
weighting. It omits bounce light, nearby walls outside the supplied
geometry, vertical steel receivers and moving occluders.

## Graded viaduct profiles (D-1031)

21 December 2026. Use the same build, manifest, 58-stop receipt and
software renderer as the [graded road](#sky-visibility-under-a-viaduct-d-1030).
Keep the original contact scene and freeze walkers. The
[profile trial](../worlds/ville-paris/visit/route/check-bridge-profiles.mjs)
requires WEBGL_multi_draw for the matched controls. The fallback uses
one fixed instanced mesh and has separate unit coverage.

```sh
node --test crates/osage-hologram/web/*.test.mjs worlds/ville-paris/visit/route/check-{bridge-trees,viaduct-profiles}.mjs
python3 -B worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-profiles "$RECEIPT"
```

[The visible structure](../knowledge/modules/viaduct-profiles.md)
adds a flared base, curved shoulder, flanges, collars, fasteners and
a graded set of beams. The 78 supports run from 4.73 to 5.61 m high
on this pin. At stop 37, looking in the direction of 38, compare the
[per-camera selection](../knowledge/algorithms/instance-detail.md)
with the same profiles at full detail. The 640 × 360 mirror refreshes
on every comparison. The table excludes a cached shadow.

| Geometry | Main column triangles | Mirror column triangles | Total triangles in both views | Calls |
|---|---:|---:|---:|---:|
| Original box frames, counted in the total | — | — | 755,990 | 239 |
| All detailed | 285,900 | 266,840 | 1,315,642 | 243 |
| All middle | 84,300 | 78,680 | 925,882 | 243 |
| Adaptive 720p | 39,036 | 22,928 | 824,866 | 243 |
| Adaptive 1080p | 49,260 | 23,736 | 835,898 | 243 |

At 1080p the main view draws 5 fine, 10 middle and 60 distant
profiles. The mirror draws 2 middle and 68 distant. This saves
82.8% of the full main column work and 91.1% of the mirror column
work. The entire two-view pass still submits 10.6% more triangles
than the original box scene. Each pass includes 6,264 beam triangles.
On the first high sun frame, the shadow submits 463,532 triangles in
94 calls, including 78 middle columns, against 372,404 in 92 before.

### Image comparison

At each pixel use the largest absolute RGB channel change against the
all-detailed frame. Count pixels over 16 out of 255. Compare the
fixed middle profile and meshoptimizer 1.1.1 at exactly the same
adaptive triangle counts. The latter uses permissive pruning and
weights 0.5 per normal component and 1 per linear colour component.
Use the same placement selections per pass, shadow and sky map.
The nearer study eye is at (−59.25, 0.514, −91.03) m looking towards
(−54.29, 1.35, −89.995) m. The crossing eye at 31 looks across the
river. Eye 38 looks down at the foot of a support.

| Height and view | Fixed middle | Attribute-aware collapses | Authored profiles | Largest channel change with profiles |
|---|---:|---:|---:|---:|
| 720 towards Grenelle | 755 | 1,734 | 775 | 93 |
| 720 across | 944 | 1,702 | 371 | 113 |
| 720 base | 753 | 1,198 | 257 | 95 |
| 720 near | 687 | 1,086 | 554 | 55 |
| 720 low sun | 1,990 | 2,472 | 1,336 | 93 |
| 1080 towards Grenelle | 1,374 | 1,856 | 757 | 87 |
| 1080 across | 2,105 | 0 | 0 | 0 |
| 1080 base | 1,614 | 0 | 0 | 0 |
| 1080 near | 1,172 | 1,287 | 610 | 51 |
| 1080 low sun | 4,231 | 2,874 | 1,422 | 88 |

The 720p threshold change from 1.65 to 1.15 pixels added 1,616 main
triangles looking towards Grenelle and cut that count of marked pixels
from 953 to 775. The middle profile still has 20 fewer on this view.
The central 5% of width by 42% of height at the near eye matched
full detail exactly on both profiles. All ordinary day images were
restored after sunset. Two captures with and without local elevation
bounds gave identical colour hashes and difference counts across
all five views at both resolutions, including the original geometry.
The result compares two simplifications of an authored model. The
photograph provides a visual reference only.

### Time and limits

Four draws per variant in alternating order at stop 37. The original
boxes run on a separate page. Times are medians in milliseconds
including synchronous readback. The first pair of numbers in each
column compares independent runs with local elevation bounds.

| Height | Original boxes | All detailed | Fixed middle | Attribute-aware | Adaptive |
|---|---:|---:|---:|---:|---:|
| 720 | 438.8 / 464.4 | 665.5 / 591.8 | 473.0 / 523.0 | 540.4 / 460.8 | 565.9 / 496.9 |
| 1080 | 663.3 / 682.0 | 851.6 / 1,103.9 | 732.7 / 996.5 | 769.9 / 834.2 | 749.9 / 925.1 |

The first run produced the complete report before the outer process
terminated with status 143. The repeat exited successfully and matched
all hashes. Adaptive draws beat full detail in 15 of 16 pairs. The
fixed middle and attribute-aware controls each won some comparisons.
The slowest adaptive draw took 1,036.9 ms. Switching to sun took
75.6–106 ms before drawing with profiles and 26.9–49.2 ms without
them. The first adaptive draws including shadow and shader setup took
2,290.6–3,860.9 ms. These measurements include variable machine load
and instrumentation. Keep profiles opt-in. The moving turn, other
structures, pedestrian contacts, GPU timings and input latency remain
open.

## Local elevation ranges (D-1032)

21 December 2026. The [sky projection](../knowledge/algorithms/sky-visibility.md)
uses a sparse table of minimum and maximum elevations per 16 columns.
The additional storage is 7 KiB at 1024 columns or 16 KiB at 2048.
The [profile check](#graded-viaduct-profiles-d-1031) rebuilds the
transformed envelope vertices, checks their positions against the
worker input, then compares local bounds with the original global
interval on the same triangles. All map bytes must agree with the
browser result. The ordinary geometry also reproduced the four graded
road captures shared with D-1030 byte for byte.

| Map | Node global / local ms, first | Global / local ms, repeat | Browser worker ms with local bounds, first / repeat |
|---|---:|---:|---:|
| 1024 × 192, 96 directions | 1,828.6 / 762.0 | 1,937.2 / 883.9 | 853.6 / 777.3 |
| 2048 × 192, 256 directions | 7,027.7 / 3,897.3 | 7,078.8 / 3,062.3 | 3,199.8 / 3,561.3 |

These are separate measurements. The Node test runs the global
version first. In a separate alternating-order test against the
pre-change function, the profiled input saved 40% twice at 1024 and
64% and 49% at 2048. On the original 4,692 triangles the savings
were 21% and 26%, then 16% and 31%. Flat patches skip the table.
A large footprint crossing most of the grade can still pay for a
lookup without narrowing the search.

### Geometry used for lighting

For both methods, compare the 23,748-triangle input with the 95,820
triangles obtained by substituting the middle shadow geometry.
Measure the absolute change in visible fraction over the whole field
and over 13 × 13 samples around each of the 78 feet. The latter
includes hidden samples. With a plain square base the finer grid's
largest difference was 0.2824. Keep the actual recesses.

| Width | Mean over field | Mean near feet | P95 near feet | Maximum anywhere |
|---|---:|---:|---:|---:|
| 1024 | 0.00032 | 0.00105 | 0.01176 | 0.03137 |
| 2048 | 0.00031 | 0.00122 | 0.00784 | 0.01961 |

With local bounds, middle geometry took 1,676.7 and 1,661.7 ms at
1024 in Node. At 2048 it took 9,530.5 and 6,828.7 ms. The envelope
alone saved 47–59% across these trials, missing the 50% target in
one case. This comparison measures the cost and effect of reducing
geometry. It does not measure error against incident radiance.

## Viaduct detail in motion (D-1033 to D-1036)

21 December 2026. Reuse the [graded build and receipt](#sky-visibility-under-a-viaduct-d-1030),
high sun, frozen walkers, the 640 × 360 reflection and the same
software renderer. [Capture the turn](../knowledge/oracles/viaduct-motion.md)
from station 37 facing the direction at 38. Advance yaw in 10°
steps to the original bearing. Then move in 20 equal steps to 38.
Measure the 36 turn increments and 20 walk increments separately.
Count a replacement only for a slot submitted in the same pass
on both sides of the step. Redraw it with the previous geometry
at the current pose. In both comparisons count pixels where at least
one RGB channel differs by more than 16 out of 255.

```sh
node --test crates/osage-hologram/web/*.test.mjs worlds/ville-paris/visit/route/check-{bridge-trees,viaduct-profiles}.mjs
check=worlds/ville-paris/check-courtyard-motion.py
python3 -B "$check" "$BUILT" "$MANIFEST" "$OUT/profiles" --bridge-profiles "$RECEIPT"
python3 -B "$check" "$BUILT" "$MANIFEST" "$OUT/turn" --bridge-motion "$RECEIPT"
python3 -B "$check" "$BUILT" "$MANIFEST" "$OUT/film" --bridge-film "$RECEIPT"
```

### Section and threshold selection

Compare the existing [view projection](../knowledge/algorithms/instance-detail.md)
with radial distance and with radial distance adjusted for the mean
horizontal derivative. All three keep the same hysteresis. First
run on the [316-triangle section](#graded-viaduct-profiles-d-1031).
The turn and walk peaks below compare two selections at one pose.
The spatial peak compares each turn image with the all-fine draw.

| Height | Setting | Turn switches main / mirror | Turn peak | Walk peak | Spatial peak | Turn column triangles, both views |
|---|---|---:|---:|---:|---:|---:|
| 720 | View | 34 / 9 | 390 | 143 | 1,012 | 863,372 |
| 720 | Radial | 0 / 0 | 0 | 105 | 1,790 | 678,332 |
| 720 | Mean | 0 / 0 | 0 | 149 | 1,111 | 806,332 |
| 1080 | View | 40 / 10 | 226 | 134 | 1,113 | 1,014,852 |
| 1080 | Radial | 0 / 0 | 0 | 68 | 1,529 | 870,908 |
| 1080 | Mean | 0 / 0 | 0 | 312 | 1,127 | 939,524 |

At 720p and 310° with mean scaling, simplifying only distant
columns accounted for 907 of 1,111 marked pixels. A flat outer lip
and an inward step with fewer rings gave 1,282. The shallow strip
gave 1,062. Keeping the original three collars without the
longitudinal ribs gave 870 at 212 triangles. With four subdivisions
at each end this fell to 792 at 244 triangles. Compare diffuse
multipliers from 0.84 to 1.0 at 0°, 310° and the nineteenth walking
step. The original central web multiplier of 0.94 gave the smallest
sum of maximum channel errors at 244 triangles. The three counts
were 695, 788 and 779. Eight subdivisions at 308 triangles and a
multiplier of 0.88 gave 636, 759 and 748 but raised total channel
error at all three poses. Keep the smaller mesh.

At 1080p with mean scaling, the middle-to-fine transitions at
steps 7 and 19 affected 312 and 276 pixels. With the original shadow,
forcing just that column to use crease points 0, 3, 4 and 6 of the
fine section reduced those counts to 269 and 243. Other subsets
reached 261 and 229 but more than doubled the total channel error
in one or both views. None reached 134 for both steps. Retain the
middle geometry and select by radial distance at 1080p.

### Fixed views with the new section

At 37 facing the bearing at 38 the selected combinations draw 33,356
and 39,564 column triangles at 720p and 1080p respectively. The
reflection draws 17,080 in either case. With the shadow cached,
total triangles fall from 824,866 to 813,338 and from 835,898 to
819,546 in 243 calls. Both still exceed the 755,990 triangles and
239 calls of the original box scene.

Repeat the D-1031 attribute-aware simplification with the same
weights. Meshoptimizer 1.1.1 produced exactly 1,124 and 244 triangles
with reported errors of 0.005998 and 0.064315. The table counts
pixels over the channel threshold against the original full profiles.
The last column uses the previous view-dependent selector and
316-triangle far shape. Only the two middle columns use identical
triangle budgets and selections.

| Height and view | Fixed middle | Attribute-aware | Current | D-1031 |
|---|---:|---:|---:|---:|
| 720 return | 755 | 2,543 | 695 | 775 |
| 720 across | 944 | 1,702 | 371 | 371 |
| 720 base | 753 | 2,401 | 453 | 257 |
| 720 near | 687 | 1,719 | 682 | 554 |
| 720 low sun | 1,990 | 3,726 | 1,843 | 1,336 |
| 1080 return | 1,374 | 2,783 | 800 | 757 |
| 1080 across | 2,105 | 2,024 | 471 | 0 |
| 1080 base | 1,614 | 2,383 | 538 | 0 |
| 1080 near | 1,172 | 3,021 | 1,056 | 610 |
| 1080 low sun | 4,231 | 4,248 | 1,831 | 1,422 |

All ten views improve over the fixed middle profile and the
matched-budget alternative. Eight worsen against D-1031. At low sun
the 720p error exceeds the target used for high sun. The central
area in the near view still matches full detail at both resolutions.
All day restorations, original box views, full-detail controls,
fixed middle controls and both sky maps matched the earlier hashes.
Retain the opt-in status of the bridge study.

### Viewing the comparison

The film uses a separate 14.4 m move at eye height. The camera
starts looking towards the tower and turns along the bridge. Render
at 1920 × 1080 with the sun preset and the full sky setting for
both versions. Shape, resulting sky occlusion and cast shadows
change together. This film illustrates the complete visual change.
It cannot isolate the effect of selection.

```sh
for role in before after; do
  ffmpeg -framerate 30 -i "$OUT/film/$role-%03d.png" -pix_fmt yuv420p -c:v libx264 -crf 15 "$OUT/film/$role.mp4"
done
```

The capture process terminated with status 143 after the first
sequence and 160 images of the second. Repeating the second sequence
in a fresh process reproduced all 160 PNGs byte for byte. The two
completed sequences used identical eyes and targets at 300 frames.
After reversing the scanline order, all 600 decoded source images
matched their recorded SHA-256 values for the raw RGBA buffer. The
encoded videos use lossy compression. The ten-second playback
duration is independent of CPU and GPU presentation time.

### Turn with the 244-triangle section

Prime every selector at the start of each path, check repeated IDs
and require the replay to submit the requested IDs for exactly the
same visible sets. The [motion oracle](../knowledge/oracles/viaduct-motion.md)
also checks camera identity, target size, any shadow refresh and
the closing RGBA hash. D-1037 retains one byte per placement and
per camera through 256 levels. This saves 234 bytes of typed array
storage for each eye on this bridge.

The comparison below varies only the selection method. Spatial is
the sum of pixels over the 16-level threshold against full detail.
Edge counts just the outer tenth on either side. The selected rows
are marked in bold.

| Height | Setting | Column triangles | Spatial | Edge | Spatial peak | Switches main / mirror | Worst replacement |
|---|---|---:|---:|---:|---:|---:|---:|
| 720 | View | 768,764 | 7,165 | 933 | 792 | 34 / 9 | 333 |
| 720 | Radial | 578,972 | 13,142 | 2,865 | 1,252 | 0 / 0 | 0 |
| 720 | **Mean** | 709,276 | 7,354 | 1,767 | 788 | 0 / 0 | 0 |
| 1080 | View | 926,796 | 7,536 | 1,026 | 938 | 40 / 10 | 198 |
| 1080 | **Radial** | 776,732 | 9,527 | 2,032 | 1,038 | 0 / 0 | 0 |
| 1080 | Mean | 848,588 | 8,478 | 1,765 | 932 | 0 / 0 | 0 |

The 720p mean peak falls 29.1% from 1,111 with the old distant shape.
Both chosen settings stay below 0.1% on every turn image. With
identical geometry the view-dependent selector gives fewer spatial
differences in aggregate, particularly at the edges. At 1080p mean
scaling lowers the spatial peak but keeps more geometry. The choice
also considers what happens during the approach.

Against D-1031 with the old section, the combined change saves 17.85%
and 23.46% of column triangles during the turn. At 720p the entire
main and reflected scene falls from 11,286,553 to 11,132,457 triangles.
At 1080p it falls from 11,438,033 to 11,199,913. Totals exclude the
cached shadow. A fixed-eye yaw test samples consecutive submissions
at 10° intervals. It cannot exclude sub-step changes in another
selector, texture shimmer or changes in visibility.

### Approach with the 244-triangle section

Keep the same metrics over 20 new eyes. The replacement count
compares the two colour passes together. A switch of a submitted
column can still be hidden by foreground geometry.

| Height | Setting | Column triangles | Spatial | Edge | Spatial peak | Switches main / mirror | Worst replacement |
|---|---|---:|---:|---:|---:|---:|---:|
| 720 | View | 1,038,784 | 13,197 | 0 | 816 | 5 / 4 | 141 |
| 720 | Radial | 897,088 | 16,004 | 716 | 946 | 4 / 0 | 66 |
| 720 | **Mean** | 968,800 | 13,828 | 716 | 801 | 3 / 0 | 46 |
| 1080 | View | 1,224,976 | 15,239 | 0 | 915 | 4 / 2 | 134 |
| 1080 | **Radial** | 1,085,872 | 20,809 | 1,217 | 1,238 | 3 / 0 | 68 |
| 1080 | Mean | 1,226,160 | 16,731 | 0 | 978 | 3 / 0 | 312 |

The worst change during the walk falls from 143 to 46 at 720p and
from 134 to 68 at 1080p against D-1031. Both selected settings
stay within the high-sun spatial target during translation. At 1080p
the aggregate error still exceeds D-1031's 17,931. The smaller
replacement counts come at the cost of more spatial differences.
The two complete passes save 1.59% and 1.93% of submitted triangles
during the approach. Draw counts hold at 3,324 over the turn and
4,860 over the approach for each resolution.

All 116 full-detail reference images matched between the original
trial and the revised trial. The fixed-view controls were repeated
with the D-1037 history storage. All hashes and counts of pixels
over the threshold matched. These are geometric workload and
image checks in one software renderer. They establish neither
tier frame budgets nor response times on physical devices.

## Seeded surfaces on the river bank (D-1038 to D-1042)

21 December 2026. A room should be recognisable on a second machine.
In the browser, bind a version, a room number, a material name and
a surface number. Assign the **same surface** to all panels of one
continuous finish and carry metric UVs across the cuts. A second
door in the same room can use another surface number to keep its
own wear pattern. Keep these numbers stable in the caller. The
protocol and native Bevy batches have no new fields.

The [algorithm](../knowledge/algorithms/surface-pyramid.md) and
[oracle](../knowledge/oracles/surface-budgets.md) describe the
reference methods and commands. Compare the output with two controls.
The first integrates a finished 512² tile by area. The second
integrates the raw recipe before constraining the fine samples.
These answer different questions about replay and appearance.

### Generation

Core i5-1335U, Linux, Node 26.12.0, single synchronous generator,
room 127, surface 0. Warm both budgets once and alternate the order
over 21 paired runs. Times cover colour, height and roughness down
to 1². The final two columns are mean absolute errors in bytes
against the independent raw control at 128².

| Finish | 128² median / p95 ms | 512² median / p95 ms | RGB | Height and roughness |
|---|---:|---:|---:|---:|
| Limestone | 5.04 / 5.89 | 76.33 / 88.53 | 2.24 | 4.77 |
| Oak | 5.54 / 6.78 | 87.21 / 89.49 | 3.61 | 4.69 |
| Enamel | 3.51 / 4.39 | 57.24 / 60.18 | 2.17 | 5.70 |

All 128² bytes match exact four-by-four reductions of the finished
512² tile. Shared levels also match for direct 64² and 256² requests.
The two chains together use 131,070 bytes at 128² and 2,097,150
bytes at 512². The largest deviation from the raw control was
53.125 byte levels in the scalar channels on enamel. The constraint
on the parent mean changes fine contrast. None of these CPU
measurements includes worker launch, transfer, upload or shading.

Before accepting the recipe, compare directional rounding at 512².
In room 127 the largest absolute mean left-minus-right difference
across the tested colour and scalar groups fell from 0.501 to
0.0057 bytes or less. Rounding each small mip directly from the
base held its per-channel 1² error within half a byte. On the oak
panels the 25 mm to 12.5 mm difference ratio rose from 0.288–0.374
to 1.034–1.052 with the varying cut. This rules out one strong
period on these two panels. It leaves realism open to visual review.

### Browser views

Chromium 155.0.8059.84 with SwiftShader on the same laptop.
Use the graded S6 manifest beginning `6a9de9a9` and the receipt
beginning `87ac026a`. The two settings are `river-masonry=light`
and `river-masonry=full` in sun or sunset. Leave the parameter
out to use the original bank. The first path uploads 87,380 bytes
of colour at 128² with scalar roughness. The second uploads both
chains at 512². The worker produces both maps at either budget.

| Main view | Draws before / after | 720p pixels over 8 | 1080p pixels over 8 |
|---|---:|---:|---:|
| Close joints | 14 / 15 | 381,903 | 884,466 |
| Shore at sunset | 8 / 9 | 138,355 | 319,243 |
| From the viaduct | 24 / 25 | 599 | 2,811 |

The image columns count pixels with an absolute difference greater
than eight in any RGB channel between the **new profile without
maps** and that same profile with the budget's maps. The draw
columns compare the original bank with the complete result.
Higher counts mean a more visible change. They say nothing about
its quality. Refreshing and redrawing produced identical readbacks
in each of the six comparisons. The 18 panel bakes agreed with
Node. All 20 captured bridge controls from D-1037 were byte-identical
when rerun with the masonry option absent.

In the plain 676-triangle profile, switching from double-sided to
back-face casting reduced the green-channel standard deviation on
the uniform close control from 3.45 to 0.34 at both heights. Measure
the central 80% of the width from 55% to 85% of the image height
before adding runoff. The [finished wall](../knowledge/algorithms/river-masonry.md)
replaces 52 wall triangles with 4,362. Subdividing the entire
coping and facing for colour had required 9,372. Straight courses
can still repeat on long reaches. Wetness, coping and topography
are illustrative. This trial establishes neither hardware frame
budgets nor automatic tier selection.

## Progressive surface textures (D-1043)

21 December 2026. A [renderer pool](../knowledge/algorithms/surface-stream.md)
shares a material across objects and both colour views. Begin at
64² and generate only the next missing level. Prepare one texture
plane per update and switch the maps together. As in
[Wicked Engine](https://wickedengine.net/category/devblog/2024/06/02/texture-streaming/index.html),
keep the coarse levels, fade newly available detail and delay
eviction. Here a conservative projection replaces GPU feedback and
the parent supplies the next generation. This compares Osage paths
for a generated finish. There is no cross-engine speed claim.

Set `river-masonry=auto` for the Web probe in sun or sunset.
Either `bridge-profiles=light` or `sky-visibility=light` caps
colour at 128² and uses mean roughness. Otherwise the ceiling is
512² with a second map for relief and roughness. Omit the masonry
parameter to keep the original scene. The fixed settings remain
controls. All 20 PNGs from their earlier comparison reproduced
byte for byte.

### What changes in the image

Use the [surface oracle](../knowledge/oracles/surface-budgets.md)
with the same Chromium 155.0.8059.84, SwiftShader, Three.js r187,
i5-1335U, Linux, manifest and receipt as above. Submit both the
main and reflected views. The far view looks from the viaduct.
Move close to the joints, wait for the full chain, travel six steps
and return. Each row compares a budget with its own fixed control.

| View | Far → near → return | Far / fixed texture bytes | Immediate change | Six-step change |
|---|---|---:|---:|---:|
| Light, 720p | 64 → 128 → 64 | 21,844 / 87,380 | 3.166 | 0.681 |
| Full, 1080p | 128 → 256 → 512 → 128 | 131,070 / 2,097,150 | 2.905 | 0.603 |

For each pixel take the largest absolute RGB change in bytes.
Average over the entire image. Report the worst transition with
the camera fixed close up. Compare changes between successive
settled levels with changes between consecutive frames during
refinement. The smaller peaks amount to 78.5% and 79.2% reductions.
The measure excludes camera motion. All six settled framebuffers
matched their respective fixed controls exactly. Each close view
kept 15 main and 14 reflected draws. The far views kept 25 and 23.
Day restoration also passed. This leaves oblique views, occlusion,
fast camera changes and many unrelated materials to check.

### Time to the first textured draw

After a warm-up, rotate the three paths over 21 trials each.
Start a new worker, keep requesting animation frames on all paths
and read a pixel back after the first textured draw to a 128² target.
Keep the shader and module cache warm. Entries give median / p95
milliseconds. This isolates readiness from scene compilation.
During the separate cold scene study, the first packet callbacks
arrived after 2,061 and 1,976 ms on the busy software renderer.

| Budget | Fixed 64² | Progressive at 64² | Fixed at ceiling |
|---|---:|---:|---:|
| Colour | 34.6 / 35.0 | 34.6 / 35.3 | 34.7 / 35.3 |
| Colour and relief | 34.9 / 35.5 | 51.5 / 52.2 | 102.1 / 102.4 |

The full path spends another frame preparing the second plane.
It displays the first pair earlier than a single 512² bake.
The light path showed no meaningful first-draw improvement.
Worker scheduling and frame phase influence these times.

### Total work and storage

On a warm worker request 64² and each doubling up to the ceiling.
Compare growing the chain with regenerating every chain and with
a single request at the ceiling. Rotate order for 21 trials after
one warm-up per mode. Include messages and copies. Exclude frame
waits and uploads. The worker always computes both channels.

| Ceiling | Grow, median / p95 ms | Regenerate, median / p95 ms | One job, median / p95 ms |
|---|---:|---:|---:|
| 128² | 5.4 / 5.9 | 7.2 / 8.5 | 5.1 / 5.4 |
| 512² | 64.3 / 68.1 | 88.6 / 91.2 | 63.7 / 66.1 |

| Ceiling | Parents cloned | Child and initial bytes returned | Repeated bake bytes returned | Total texture bytes submitted including return | Peak texture overlap |
|---|---:|---:|---:|---:|---:|
| 128² | 24,576 | 131,070 | 163,836 | 131,068 | 109,224 |
| 512² | 516,096 | 2,097,150 | 2,785,272 | 2,916,342 | 2,621,436 |

Each replacement uploads a full chain including previously resident
mips. The complete trip therefore submits about 50% and 39% more
texture bytes than the respective fixed settings. Eviction uses
the CPU chain and needs no worker job. Overlap counts old and new
texture data at a swap. It excludes driver overhead, CPU buffers and
delayed GPU disposal. Each observed upload submission took at most
0.3 ms on the calling thread. This says nothing about asynchronous
GPU stalls. Check physical frame pacing, memory pressure across
many finishes and interaction latency before choosing a default.

## Texture memory across a room (D-1044 to D-1046)

21 December 2026. A [pool ceiling](../knowledge/algorithms/surface-budget.md)
limits the combined nominal mip bytes for procedural finishes.
Prioritise visible bases and then relative missing detail. Reserve
space for a simultaneous replacement. Switch both planes together.
The maximum of the two latest demands filters isolated visibility
gaps. After 24 identical submissions let only the current projection
and the recipe key decide the allocation.

Two regressions motivated these rules. With two 450-pixel requests
and a 2,752,506-byte ceiling, hiding one finish on alternate frames
caused 16 wasted uploads in 32 updates. The corrected trace had
zero extra uploads. A permanent 12.5% advantage for prior choices
left two 512² pairs after returning to a view that originally had
three. Expiring the advantage restored the first image exactly.

### Room comparison

Run the [surface oracle](../knowledge/oracles/surface-budgets.md#shared-memory-ceiling)
on the same software renderer as D-1043. Four adjacent workbenches
share a room key. Each has one limestone, one oak and one enamel
finish. The worktop has its own handle on the same oak as the doors.
Sixteen handles therefore use twelve chains. The test isolates
material selection in a metric fixture. It does not measure city
residency or the full route.

Use a 672 KiB ceiling at 720p with colour and a 10 MiB ceiling at
1080p with both planes. The light path caps a single tile at 128²,
the full path at 512². Force every tile to its maximum for the
reference. Test the D-1043 per-tile policy, the largest common cap
that fits all twelve finishes, the first allocation held fixed
throughout the turn and the new pool. All use the same poses.
The uniform policy leaves space unused between powers of two.
The frozen policy starts with exactly the same allocations as
the new pool.

| Budget and policy | Peak texture bytes | Total bytes submitted | Mean error left / right | Near-half error after turn |
|---|---:|---:|---:|---:|
| Light reference | 1,070,404 | 1,310,688 | 0 / 0 | 0 |
| Light per tile | 1,070,404 | 1,310,688 | 0 / 0 | 0 |
| Light uniform 64² | 262,128 | 262,128 | 1.674 / 1.671 | 1.779 |
| Light frozen | 655,344 | 786,408 | 0.066 / 0.500 | 0.521 |
| Light pool | 677,188 | 1,223,304 | 0.066 / 0.063 | 0 |
| Full reference | 25,690,086 | 33,423,264 | 0 / 0 | 0 |
| Full per tile | 25,690,086 | 36,568,986 | 0 / 0 | 0 |
| Full uniform 256² | 6,422,502 | 8,257,464 | 0.905 / 0.910 | 1.118 |
| Full frozen | 9,961,446 | 12,976,056 | 0.060 / 0.940 | 1.167 |
| Full pool | 10,354,662 | 30,015,384 | 0.060 / 0.065 | 0.070 |

Average the largest absolute RGB byte difference at each pixel.
For the near half use the left half looking from the left and
the right half looking from the right. After the turn the number
of pixels differing by more than eight on any channel fell from
4,302 to 368 against the light frozen control, and from 43,396
to 347 against the full frozen control. The whole-image means
include the unchanged background. The matching per-tile and
reference images show that some detail was unnecessary even
without memory pressure.

The pool cut the peak by 36.7% and 59.7% against per-tile demand.
It submitted 55.6% and 131.3% more bytes than the frozen control
over the full sequence. The largest observed CPU level arrays
tracked by the two pools totalled 1,081,320 and 10,223,592 bytes
respectively. The worker copied 245,760 and 4,915,200 parent
bytes across the sequence. These are separate costs. Driver
allocation, delayed destruction and worker scratch memory remain
outside the nominal ceiling.

The room used 89 draws in every settled view. Both bounded runs
reclaimed their maps and levels on exit. Each view returned to the
first framebuffer exactly. The four bank captures from D-1043
remained byte-identical. The room renders the settled endpoints
with controlled update steps between them. Measure in-motion
transfer stalls, visible pressure changes and input latency on
physical machines before applying these budgets beyond the probe.

## Visibility on static boxes (D-1047 to D-1049)

21 December 2026. A [shared Web layer](../knowledge/algorithms/box-visibility.md)
projects occluders onto all six faces of fixed, opaque axis-aligned
boxes. Face charts are separate from the material pattern. A change
of texture resolution leaves the local lighting in place. The
directional factor affects the selected sun. The diffuse factor
scales indirect diffuse light in reach of neighbouring surfaces. The
source material still supplies the colour, bump and roughness.

[Godot's static directional mask](https://docs.godotengine.org/en/stable/classes/class_lightmapgi.html)
was the design reference. The [surface oracle](../knowledge/oracles/surface-budgets.md#face-lighting-and-cached-shadows)
compares the live r187 Three.js shadow pass and its cached output.
The measured scene uses the same four workbenches, twelve finishes,
89 boxes and cameras as D-1044. Linux, Core i5-1335U, Node 26.12.0,
Chromium 155.0.8059.84 and SwiftShader. Use graded manifest
`6a9de9a9` and receipt `87ac026a`. The two framebuffers are
1280 × 720 and 1920 × 1080. The light points towards (−5, 7, 3).
Use a 65 cm ambient radius. The 0.018 radian disk half-angle
makes the penumbra legible in this trial. It is an artistic
setting without solar calibration.

### Projection and angular samples

Compare row projection with [independent ray intersections](https://pbr-book.org/4ed/Shapes/Basic_Shape_Interface)
over seven boxes from the first bay. Check every exposed centre
and both channels. Time nine alternating pairs after one check.
The projection path includes layout, hidden samples, dilation and
packing. The slab control uses the same layout and rays, skips
hidden samples and tests each box without an acceleration tree.

| Profile | Texels/m | Ambient and disk rays | Equal bytes checked | Projection median | Slab median |
| --- | ---: | ---: | ---: | ---: | ---: |
| Light | 28 | 48 and 16 | 28,242 | 2.77 ms | 50.47 ms |
| Detailed | 56 | 128 and 64 | 111,028 | 20.55 ms | 596.94 ms |

This speed difference applies to the CPU subset. No GPU baker,
accelerated ray tracer or full indirect light solver was timed.
In the whole room, 1,249 exposed positions also matched both
same-ray controls per profile. Compared with 2,048 ambient rays,
ambient p95 absolute error in 8-bit levels was 6.48 and 3.42.
Node reproduced the worker's entire atlas byte for byte.

Measure angular coverage on 180 edge orientations at 201 offsets
each. Use the exact area fraction of a circular segment. Separately,
freeze 436 light and 440 detailed positions at shadow transitions
from the original 16 and 32 ray spirals. Compare all candidate disks
to the same 2,048-ray reference there. Entries below are p95
absolute error on a 0–255 scale.

| Disk | Rays | Circular segments | Light room | Detailed room |
| --- | ---: | ---: | ---: | ---: |
| Spiral | 16 | 18.75 | 28.45 | — |
| Concentric Hammersley | 16 | 22.99 | 19.55 | — |
| Paired | 16 | 18.02 | 8.59 | — |
| Spiral | 32 | 11.07 | 13.08 | 10.93 |
| Concentric Hammersley | 32 | 12.43 | — | 13.76 |
| Paired | 32 | 10.64 | 8.93 | 8.72 |
| Spiral | 64 | 6.27 | — | 6.93 |
| Paired | 64 | 6.19 | — | 5.07 |

Keep the light disk at 16 paired rays. Doubling improved the
analytic result yet barely changed these room edges. At 32
detailed rays pairing alone worsened the largest room error from
12.42 to 15.06. Spend 64 paired rays on the detailed disk. The
largest error there fell to 6.48. Sampling transitions again from
the selected maps against a 512-ray control gave p95 10.33 and
5.10 on 425 and 437 exposed positions. These are different samples
from the fixed comparison.

A 4 × 4 corner test caught an interpolation error. Four buried
axial neighbours left one dark diagonal in a fully exposed
bilinear footprint. Filling from an exposed diagonal in that case
raised the interpolated result from 191.25 to 255. Keeping
material creation order also fixed a single changed pixel at
zero sun intensity in the detailed view.

### Shadow maps and visible cost

Use a square directional PCF map spanning 16 m with depth range
0.1 to 22 m, normal bias 0.003 and bias −0.00015. The large maps
were 1024² and 2048². Freezing the same shadow map matched an
updated draw exactly in both views. The smaller cached map also
matched after translating the camera 38 cm. Refreshing drew
89 shadow casters plus 89 main draws. Both a cached PCF map and
the two-channel layer used just the 89 main draws at rest.

The WebGL target reported 24 depth bits and four 8-bit colour
components. Match nominal attachment bytes using the largest
integer square that fits the atlas allocation. This gives
372² and 713², or 968,688 and 3,558,583 bytes. A depth-only
implementation could use a larger map in the same budget.
Driver storage and alignment are unknown.

Compare direct light alone at each eye with the large PCF image.
Take the largest absolute RGB channel change per pixel on a 0–255
scale. The last two columns count changes above eight and report
the worst single pixel. Each pair lists compact PCF first, then
the box layer.

| View | Compact mean | Box mean | Pixels over eight | Maximum |
| --- | ---: | ---: | ---: | ---: |
| Light left | 1.024 | 0.450 | 23,922 / 13,432 | 50 / 65 |
| Light right | 1.098 | 0.388 | 26,884 / 10,642 | 46 / 43 |
| Detailed left | 0.519 | 0.306 | 32,219 / 22,987 | 58 / 62 |
| Detailed right | 0.536 | 0.263 | 33,849 / 19,966 | 48 / 37 |

The specialised layer reduced mean disagreement by 41–65% on
these four views. It had a higher worst error on both left views.
The reference has its own filtering and bias. The two paths also
differ in emitter size, back-face treatment and sampling. Agreement
with this control does not determine physical or perceptual quality.

Turning on both channels changed 232,155 and 264,674 pixels by
more than eight relative to the original light views. The detailed
counts were 501,274 and 575,595. Moving the sun disabled its old
shadow. No channel leaked into the other in the isolation checks.
Both profiles reproduced the first combined image on return. All
24 original captures from D-1044 remained byte-identical.

| Profile | Atlas | Extra RG8 bytes | Scratch arrays | Preparation range |
| --- | ---: | ---: | ---: | ---: |
| Light | 842 × 577 | 971,668 | 705,600 | 83.1–155.5 ms |
| Detailed | 1810 × 985 | 3,565,700 | 2,822,400 | 410.3–805.4 ms |

The ranges cover three worker starts with the selected directions
under varying machine load, including the adapter and geometry
copies up to receipt of the prepared layer. Upload and first
shading are separate. One run overlapped the native control.
Texture limits in D-1044 cover only materials. Budget the
visibility bytes separately and allow for CPU copies, small chart
records and material variants. One bilinear read still costs
fragment work. Keep the existing lighting while preparing. The
client must restore and rebuild for moving occluders. General
meshes, bounced light, a continuous solar path, upload stalls,
latency and pacing on real GPUs remain open. No automatic
activation in a world or native client.

## Sharing visibility and material memory (D-1050 to D-1052)

21 December 2026. D-1049's dense lighting alone exceeds the
original 672 KiB light material limit. Use the same assembly,
poses, software environment and [surface oracle](../knowledge/oracles/surface-budgets.md#shared-tiles-and-movement).
Preserve the dense samples, deduplicate small [visibility tiles](../knowledge/algorithms/box-pages.md)
and reserve the actual map in the [material pool](../knowledge/algorithms/surface-budget.md)
as it arrives. All 44 captures from D-1049 still match exactly
with these options off.

### Lighting alone

Select the tile by the lower integer sample of its bilinear
footprint. Include a positive neighbour per axis and the corner.
The address table occupies the first rows of the same texture.
Byte counts include empty slots and the table. The comparison
with symmetric gutters charges the table and tile bytes but
allows perfect packing. Whole-chart aliases alone needed at least
634,854 and 2,491,612 bytes. Collapsing constant chart axes first
still needed 589,440 and 2,324,634.

| Profile | Tile side | Unique tiles | Symmetric bytes | Stored bytes | CPU median (range), ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Light | 4 | 1,716 | 210,662 | 148,350 | 4.20 (4.08–7.33) |
| Light | 8 | 954 | 230,676 | 171,288 | 3.05 (2.93–5.42) |
| Light | 16 | 512 | 361,618 | 300,968 | 2.65 (2.56–4.80) |
| Detailed | 4 | 3,767 | 563,118 | 415,840 | 14.73 (14.45–15.60) |
| Detailed | 8 | 1,962 | 515,496 | 378,144 | 10.46 (10.05–10.88) |
| Detailed | 16 | 1,058 | 754,800 | 629,748 | 9.01 (8.64–9.53) |

These are 15 rotating Node measurements after a warm check,
covering compaction of an already computed field. Select 4 and
8 here. The resulting 215 × 345 and 234 × 808 maps save 84.7%
and 89.4% of the original 971,668 and 3,565,700 bytes.
All 1,529,750 and 4,559,976 byte comparisons including overlaps
matched. The selected payloads matched the browser worker digests.
Count the original dense allocation and dictionary scratch in
worker memory. A dependent unfiltered read precedes the ordinary
bilinear lookup. No mips or new sampler are needed on this path.

With material sizes unchanged compare against the original
density of 28 and 56 texels per metre. Lower-density dense controls
at 10 and 17 texels per metre consumed 146,168 and 375,808 bytes.
At the two light poses they changed 27,833 and 27,167 pixels by
more than eight levels. At the two detailed poses they changed
52,692 and 49,952. The shared tiles changed two pixels per
light pose and eight and fourteen per detailed pose, all by one
level. Texture coordinates are remapped in floating point.

### Motion under the original room limits

Use one 672 KiB or 10 MiB texture ceiling. Start with the D-1044
textures settled, then admit the fixed light map under pressure.
Count overlap during upload. The fixed bytes reduce future grants.
Complete a partial pair or discard it before using the next upload
slot. The camera moves through 16 cosine-spaced positions per leg
for a total of 32 moving views. Re-evaluate the frustum on each
draw. Between 33 and 89 boxes were visible. Hold both endpoints
and check the return digest. The ceiling applies to texture data.
The largest observed CPU arrays held by the two pools were
1,131,366 and 10,208,520 bytes.

D-1051 charged the atlas but could release a base while a finish
was only briefly offscreen. Two requests per workbench can share
one map. Count every submitted handle without a base, including
those conservative bounds. D-1052 protects a recently granted
base ahead of a visible refinement until the hold time expires.
It also delays the final choice of replacement until the latest
camera demands are known. With six changing finishes and two
late maps, selecting a pending growth one update early used to
raise a capacity error at step 19. The test now completes without
a failed texture at either channel count.

| Profile and policy | Peak bytes | Frames missing a base | Missing requests | Moving uploads | Moving bytes | Whole run bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Light D-1051 | 677,188 | 12 | 52 | 16 | 742,720 | 2,179,906 |
| Light D-1052 | 677,188 | 0 | 0 | 8 | 436,896 | 1,874,082 |
| Detailed D-1051 | 10,339,590 | 14 | 52 | 14 | 2,206,364 | 32,818,326 |
| Detailed D-1052 | 10,339,590 | 0 | 0 | 8 | 1,703,928 | 33,277,092 |

The detailed run sent 1.4% more bytes overall including startup
and both stops. Each row represents one asynchronous run. Worker
completions can change the transfer sequence. Both policies
returned identical settled frames. During the 32 moving views
updating just the map bindings incurred zero material version
increments against 576 for a full refresh in each profile.
All 35 draws per profile matched full refresh exactly. The layer
and pool released all owned data on exit.

Using the same compact lighting with the larger original material
allowance as the image control, sharing the ceiling increased the
mean largest RGB channel difference by 0.146 and 0.155 levels at
the light endpoints. 3,224 and 3,107 pixels differed by more
than eight. The detailed averages stayed below 0.00005 and no
pixel differed by more than two. The lighting itself stayed fixed.

These are Web renderer mechanisms exercised on a bounded test
scene. Neither the controlled steps nor the synchronous readbacks
measure interactive frame pacing. More varied geometry can lose
the storage gain and the extra texture read can be costly. Keep
the dense fallback. Check actual upload stalls, latency, memory
and frame times on both hardware classes before setting defaults.

## Colour planes for procedural finishes (D-1053)

The [colour plane](../knowledge/algorithms/surface-plane.md)
saves two bytes per texel at each mip. It targets the three
opaque room recipes in the Web renderer. The original layout
remains the default. Keep the same room and surface keys,
geometry, lighting, UVs and six scalar means. Use the existing
memory allocator with the actual byte cost of the new layout.
A single detailed map now serves as albedo, bump and roughness.
The shader still samples each role.

### Choice of colours

In [the comparison](decisions.md#d-1053--use-one-filtered-plane-for-a-procedural-finish)
fit the omitted channel independently for every tile. Try each
pair of retained components. The lowest RMS fit to the full 512²
tile omitted green from limestone and enamel and blue from oak.
Use all ten levels of eight keys for each finish, giving 2,796,200
linear byte samples per row, including four keys outside the
workbench scene. The table gives RMS for each approach, then
the mean absolute error, rounded-up p99 and maximum of the
equation derived directly from the recipe.

| Finish | Fit at 64 | Fit at 512 | Equation | Mean | p99 ceiling | Max |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Limestone | 1.0624 | 1.0596 | 1.0633 | 0.8414 | 3 | 5.52 |
| Oak | 0.7941 | 0.7940 | 0.7966 | 0.6305 | 3 | 4.05 |
| Enamel | 0.6390 | 0.6365 | 0.6398 | 0.4957 | 2 | 4.93 |

The full fit has the lowest RMS. The recipe stays within 0.004
on these samples and provides its coefficients before the worker
starts. A separate room and surface key checked that every retained
byte agrees with the original at all sizes, including incremental
growth. The detailed layout preserves height and roughness exactly.

On a Core i5-1335U, Linux and Node 26.12.0, the
[direct bake comparison](../crates/osage-procedural/web/bench-surface-colour.mjs)
alternated 15 pairs after four warm pairs per case. Times below
are minimum / median / maximum in milliseconds. Both paths still
sample the full recipe. The packed worker projects temporary
samples before refining the next level. These timings exclude
startup, transfer and rendering.

| Finish | Width | Original | Packed |
| --- | ---: | ---: | ---: |
| Limestone | 128 | 6.71 / 7.13 / 7.67 | 6.64 / 7.22 / 8.80 |
| Oak | 128 | 7.52 / 7.83 / 8.13 | 7.54 / 7.80 / 8.15 |
| Enamel | 128 | 5.23 / 5.54 / 6.00 | 5.24 / 5.62 / 6.11 |
| Limestone | 512 | 78.72 / 86.32 / 89.77 | 75.59 / 85.05 / 92.69 |
| Oak | 512 | 100.96 / 104.91 / 111.25 | 101.57 / 105.55 / 107.68 |
| Enamel | 512 | 62.68 / 65.08 / 68.51 | 62.73 / 65.15 / 70.40 |

### Equal-size controls and equal budgets

Use the [surface oracle](../knowledge/oracles/surface-budgets.md)
on the 89 boxes with 16 bindings to 12 finishes. Chromium
155.0.8059.84, Three.js r187 and SwiftShader rendered the two
profiles. Keep the 148,350 or 378,144 byte lighting map identical
within each profile. Take the maximum absolute difference over
display RGB channels per pixel against the original layout at
the profile cap. Average over the frame, then over the 32 moving
positions. Also measure the half of the frame on the camera side
as a proxy for nearby materials.

At matching resolution the 128² chain falls from 87,380 to
43,690 bytes and the 512² chain from 2,097,150 to 1,398,100 bytes.
All twelve packed chains plus lighting peak at 672,630 and
17,155,344 bytes including replacements. The respective moving
image means are 0.158 and 0.280 with maxima of 2 and 7 on the
0–255 scale. Before adding the static light map the initial
means are 0.122 and 0.210. The 1080p control exceeds the 10 MiB
budget to isolate colour reconstruction from resolution changes.

| Budget and layout | Peak bytes | Mean | Near half | Pixels above 8 per frame | Max |
| --- | ---: | ---: | ---: | ---: | ---: |
| 672 KiB original | 677,188 | 1.294 | 1.295 | 22,639 | 29 |
| 672 KiB packed | 672,630 | 0.158 | 0.163 | 0 | 2 |
| 10 MiB original | 10,339,590 | 1.090 | 1.164 | 40,333 | 68 |
| 10 MiB packed | 10,310,980 | 0.672 | 0.800 | 13,006 | 56 |

In the light profile every finish stayed at 128². At the two
settled views the whole-frame means fell from 0.207 and 0.214
to 0.113 and 0.106. In the camera-side half they increased from
0.055 and 0.071 to 0.117 and 0.109. In the detailed profile the
settled whole-frame means increased from 0.050 and 0.053 to
0.195 and 0.184. The original layout can preserve colour better
on close surfaces that already have enough resolution.

| Profile and layout | Worker payload | Parent clones | Total uploads | Total bytes | Moving uploads | Moving bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Light original | 1,769,448 | 344,064 | 38 | 1,874,082 | 8 | 436,896 |
| Light packed | 524,280 | 98,304 | 25 | 803,694 | 0 | 0 |
| Detailed original | 22,020,072 | 5,406,720 | 125 | 33,277,092 | 8 | 1,703,928 |
| Detailed packed | 19,398,640 | 4,784,128 | 62 | 28,776,996 | 16 | 11,359,552 |

Worker payloads count level arrays only. Total uploads include
warm-up, fixed lighting and settlement after movement. Original
light workers also transfer scalar data omitted from the GPU.
While overall traffic decreased, six new 512² uploads arrived
during movement in the detailed packed run. Each costs 1,398,100
bytes. One upload per step still permits a large burst. The same
64 captures from the preceding study remained byte-identical.
The camera follows fixed steps with synchronous readbacks. These
measurements provide no hardware frame time or input latency.

## Defer the largest texture growth during turns (D-1054)

In the same warmed room, [D-1054](decisions.md#d-1054--limit-new-texture-growth-during-camera-motion)
passes `{maxGrowthSize:256}` to each moving update of the detailed
pool. Each ideal width is limited to the larger of 256 and its
resident width before memory grants. The application supplies the
motion interval. The allocator can still admit missing bases,
reclaim space for fixed textures and reduce existing detail.
At the endpoints the normal 512² profile resumes. Compare this
with unrestricted packed growth and a uniform 256² packed control.
Keep the same 10 MiB ceiling and fixed lighting.

| Detailed layout | Peak bytes | Mean error | Near half | Pixels above 8 per frame | Moving bytes | Total bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Original | 10,339,590 | 1.090 | 1.164 | 40,333 | 1,703,928 | 33,277,092 |
| Packed, uniform 256² | 4,572,432 | 1.346 | 1.467 | 50,942 | 0 | 5,883,120 |
| Packed, unrestricted | 10,310,980 | 0.672 | 0.800 | 13,006 | 11,359,552 | 28,776,996 |
| Packed, growth to 256² while moving | 10,310,980 | 0.698 | 0.841 | 15,666 | 0 | 25,106,988 |

On this route six of the sixteen material bindings still used
512² throughout each turn. The rest used 256². One oak finish
can serve two bindings. All twelve finishes were already present.
A new material entering a different room can still require
uploads through 256². Unit tests cover this case, dropping a
late reply and cancelling an incomplete two-map replacement.

Compared with the original, average image error fell 35.9% in
motion, with gains in 26 of the 32 positions and losses in six.
The deferred run beat uniform 256² in all positions with 48.1%
lower mean error, using 2.26 times its peak storage. Against
unrestricted packed growth it gained in two views, matched 20
and lost in ten. Mean error increased by 0.027 on the 0–255 scale.
Unrestricted growth uploaded up to 1,398,100 bytes per moving
step. The original maximum was 349,524. Both packed paths
returned the same pixels at all three settled captures.

Across the entire trial the deferred pool transferred 16,777,200
bytes of worker arrays and cloned 4,128,768 parent bytes. It
issued 56 uploads including replacements and the static map.
Traffic outside the moving views rose from 17,417,444 to
25,106,988 bytes compared with unrestricted packed growth.
That extra work on stopping can delay fine detail. The uniform
control stays cheaper if this cost matters more than fidelity.

The 32 measured JavaScript update submissions took a mean of
0.644 ms with unrestricted growth and 0.112 ms with deferral.
Their maxima were 2.2 and 0.3 ms. This interval ends before
drawing and excludes worker time, GPU completion and readback.
The controls serialize rendering with pixel readbacks. Different
worker completion times can change transfer counts. Neither
these samples nor the native software regression run measure
responsiveness on the target hardware.

The [oracle](../knowledge/oracles/surface-budgets.md) exports
metrics before fetching captures individually. A single reply
with the extended 1080p PNG set failed during transport.
All 88 images shared with the preceding two-profile run matched
byte for byte after splitting the transfer. Browser reference
frames live in diagnostic CPU storage outside the texture pool.

## Cold room entry (D-1055 to D-1057)

The previous route started with all twelve finishes in memory.
For the [cold entry](decisions.md#d-1055--cover-a-cold-room-with-one-bounded-texture-preview)
keep the same lighting and camera on the left of the workbenches.
Empty the surface pool before each policy. The light map stays
fixed. This isolates material entry from geometry and light
preparation. Keep the 672 KiB and 10 MiB texture ceilings.

### Choosing a filter

Use [the preview comparison](../crates/osage-procedural/web/bench-surface-preview.mjs)
on the eight earlier keys per material. Compute the largest
absolute difference among the three linear colour channels at
each of the 64² parent texel centres and average it across all
texels and keys. Read the small tile with periodic bilinear
filtering. Even an exact area mip loses high frequencies and the
two-component decoder still approximates one colour.

| Finish | Tile | Exact mean | Centre at tile pitch | Four rotated samples | One per parent row and column | Exact area mip |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Limestone | 8 | 18.21 | 22.22 | 14.63 | 14.04 | 14.02 |
| Oak | 8 | 9.27 | 8.54 | 8.02 | 7.66 | 7.62 |
| Enamel | 8 | 6.42 | 17.58 | 5.65 | 5.40 | 5.34 |
| Limestone | 16 | 18.21 | 14.81 | 11.97 | 11.97 | 11.96 |
| Oak | 16 | 9.27 | 8.21 | 6.95 | 6.95 | 6.91 |
| Enamel | 16 | 6.42 | 10.37 | 3.87 | 3.87 | 3.93 |

[D-1056](decisions.md#d-1056--sample-the-parent-lattice-for-cold-previews)
uses 512 or 1,024 evaluations per finish against 4,096 for the
exact base. The four samples coincide with the rotated grid at
16². A regular four-sample grid gave 5.07 on 8² enamel, but
15.41 on stone and 8.41 on oak. The selected filter reduced
the errors at the area mip itself from 7.33, 4.08 and 2.49
for the rotated grid to 0.87, 1.36 and 1.13 at 8². Keep the same
filter for all three finishes. A lower reconstruction error on
one material can reflect a different blur after interpolation.
The true 64² worker base remains the only input to refinement.

### First visible tint

Before the [background calculation](decisions.md#d-1057--prepare-the-preview-ahead-of-base-levels-on-the-same-worker),
use the room tint and wear to predict the finish average. Fit the
two retained colour channels and scalar roughness by least squares
on the exact 1² values from rooms 256 to 319 with surface numbers
0 to 63. Remove the known signed room warmth before fitting.
Round coefficients to byte units. The benchmark repeats the fit
and checks its predictions on the eight earlier keys. Refit if
the material equations change.

The [preview](../knowledge/algorithms/surface-preview.md)
reserves one allocation before dispatch. The existing surface
worker fills the atlas and transfers it back with a 144-byte
array of mean values. Exact bases follow on the same worker.
The 8² atlas occupies 2,400 bytes including gutters. The 16²
version costs 7,776 bytes. A synchronous version is available for
loading outside a critical frame. Retain the atlas while the room
is active so that evicting exact mips restores the preview.
The fallback still lacks a local height map and estimates a
single roughness value.

### Setup costs

Run the [surface budgets oracle](../knowledge/oracles/surface-budgets.md)
on the same Core i5-1335U, Linux and Node 26.12.0 as D-1053.
Rotate three preparations for the same twelve finishes. Use
seven fresh processes per case for cold setup and 15 trials
after four warm-ups for repeated setup. Times in milliseconds
show minimum / median / maximum. Exact preparation computes twelve
packed 64² pyramids synchronously as a quality control. The
background column measures only caller work to prepare the
tints and storage. It excludes dispatch, worker startup, recipe
generation on that worker and drawing.

| Tile and state | Exact bases | Direct preview | Background setup |
| --- | ---: | ---: | ---: |
| 8² cold | 47.38 / 62.96 / 64.01 | 12.33 / 14.12 / 15.50 | 1.23 / 1.29 / 1.64 |
| 8² warm | 26.00 / 32.48 / 39.74 | 1.26 / 1.65 / 2.45 | 0.06 / 0.20 / 0.27 |
| 16² cold | 47.09 / 56.55 / 65.74 | 16.28 / 17.35 / 19.95 | 0.92 / 1.20 / 1.25 |
| 16² warm | 25.71 / 28.32 / 37.97 | 2.31 / 2.87 / 3.83 | 0.06 / 0.21 / 0.29 |

In the browser trial direct setup took 5.0 / 9.4 ms and
background setup 0.2 / 0.4 ms. Dispatch and first update cost
another 0.4 / 0.6 ms for the latter. The preview packet took
19.3 / 17.4 ms to return and the preview was admitted 22.8 /
18.5 ms after starting the update. During this interval the
material can use the estimated tint. These are single software
runs with a warm module cache.

### Images and transitions

Compare the maximum absolute difference per display pixel across
RGB against the same view with all twelve 64² bases present. Take
the mean over the entire frame on Chromium 155.0.8059.84 with
Three.js r187 and SwiftShader. Hold growth at 64² until every
base arrives. Use the same light map throughout. The mean-only
control uses the sampled preview means before texture admission.

| Material state | 720p mean | 720p pixels above 8 | 1080p mean | 1080p pixels above 8 |
| --- | ---: | ---: | ---: | ---: |
| Plain fallback | 41.478 | 551,263 | 41.904 | 1,239,152 |
| Estimated tint at entry | 3.259 | 106,084 | 3.267 | 239,484 |
| Sampled mean alone | 3.179 | 101,063 | 3.167 | 224,664 |
| Preview atlas | 2.441 | 57,976 | 2.061 | 76,461 |
| Six bases, plain fallback | 4.032 | 39,053 | 4.087 | 87,372 |
| Six bases, preview | 0.119 | 1,340 | 0.102 | 1,689 |
| Twelve bases | 0 | 0 | 0 | 0 |

At equal weight for each of the twelve incomplete states, mean
error fell from 9.466 to 0.475 and from 9.578 to 0.395. This
comparison starts at atlas admission. The extra wait with only
the tint is outside those twelve states. The first atlas image
still differed by up to 30 and 31 levels. Sharp knots, chips
and bump response return only with the full textures.

Both preview paths matched in all thirteen captures, preserved
89 draws, restored the preview after 26 absent updates and
returned to the sampled mean after disposal. The first test
exposed a stale fallback on eviction. Keeping the same preview
uniform bindings when compiling the resident program restored
the original pixels. The active resident shader has no extra
sampler. All 96 captures from the preceding study matched.

| Profile | Peak before / with preview in bytes | Total uploads | Uploaded bytes before / with preview |
| --- | ---: | ---: | ---: |
| 672 KiB | 683,552 / 685,952 | 25 / 26 | 803,694 / 806,094 |
| 10 MiB | 10,164,836 / 10,172,612 | 42 / 43 | 12,873,620 / 12,881,396 |

Including the atlas cost one more upload. After lifting the
growth limit, the background trial took 55 / 214 updates to
settle including 32 idle checks, against 52 / 184 without any
preview. Those loops took 232 / 925 ms against 220 / 777 ms.
The first exact base arrived one update later at 720p and on
the same update at 1080p. Worker start time, diagnostic
readbacks and update cadence vary. These counts establish order
in this trial. They cannot establish interactive frame pacing.
Both settled images matched the earlier packed material reference
exactly. Test a real traversal with simultaneous geometry and
light arrivals on the target hardware before changing defaults.

## Late static shadows (D-1058 and D-1059)

The earlier cold entry assumed that visibility had finished.
The [new path](../knowledge/algorithms/box-entry.md) can draw
the original boxes while the material and visibility workers run.
A finished visibility map needs its own reservation. At admission
the source maps are current and the weight is zero. Change one
shared vector on subsequent frames. Elapsed time before the
first binding has no effect on the transition. A duration of
zero gives the immediate control.

The [room test](../knowledge/oracles/surface-budgets.md#simultaneous-entry)
drops the original geometry buffers, starts a new surface pool
and uses the same camera and seed 127. The source meshes and
program caches already exist. There is no network delay in
this test. A first draw of all 89 elements preceded both
texture uploads. Binding the shadow map changed zero pixels
on that update. The two workers can finish in either order.
Controlled worker tests exercise both orders and the 30, 60 and
120 Hz schedules. All reach the same halfway weight and finish
in 200 ms of presentation time.

### Changes between displayed images

Freeze the materials at their final detail to separate lighting
from concurrent uploads. Replay the weights from the concurrent
run over twelve equal intervals. At each pixel measure the
largest absolute change across the three displayed colour
channels. Record the peak of each statistic over the sequence.
The peaks may occur at different steps. The immediate control
changes only once.

A rough estimate from the 720p endpoint bytes assumed a simple
sRGB encoding and linear interpolation before encoding. It gave
worst local steps of 47, 17 and 34 for linear, quadratic and the
midpoint of those two ramps, matching the first draws. It missed
the linear peak mean by 0.13 levels. It also predicted 3,782
pixels changing by over eight levels for a sinusoidal ease-out.
Use actual draws to decide. For the joined control the initial
speed is 4/3 per normalized interval. The second half follows
`1 − 4(1 − t)²/3`. Both value and speed are continuous at halfway.

| Schedule | 720p peak mean | Worst step | Pixels over 8 | 1080p peak mean | Worst step | Pixels over 8 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Immediate | 8.414 | 172 | 232,192 | 8.485 | 178 | 501,428 |
| Linear | 1.031 | 47 | 9,623 | 1.034 | 49 | 20,790 |
| Quadratic | 1.192 | 17 | 3,876 | 1.208 | 17 | 10,163 |
| Midpoint | 0.926 | 34 | 4,847 | 0.939 | 34 | 9,647 |
| Joined | 1.020 | 20 | 4,421 | 1.035 | 20 | 10,681 |
| Sinusoidal | 1.013 | 19 | 3,372 | 1.026 | 19 | 7,888 |

Use the standard sinusoidal ease-out for the opt-in path. At
equal duration it gave the fewest pixels changing by over eight
levels at the worst step on both profiles. The reduction from
linear was 65% and 62%. Quadratic gave a lower worst individual
step by two levels. The midpoint gave the lowest peak mean.
The sinusoidal and joined controls gave close peak means. This
one view gives no general ranking across rooms or displays.
No step needed a texture upload or material revision during the
frozen comparison. A 200 ms transition delays full contrast by
that interval, subject to presentation cadence.

### Cost at simultaneous entry

| Profile | Peak bytes with preloaded light | Peak bytes with concurrent light | Uploads | Uploaded bytes | Settled bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| 672 KiB | 685,952 | 685,952 | 26 | 806,094 | 675,030 |
| 10 MiB | 10,172,612 | 9,910,468 | 43 | 12,881,396 | 9,823,088 |

Both orders used the same upload counts and total bytes here.
The binding occurred on update 21 and 17 respectively, after
one and three surface handles had a map. Worker scheduling
and readbacks affect this order and the peak. Keep the original
ceilings. No update uploaded two textures. All 116 earlier
PNG captures matched byte for byte. Concurrent and preloaded
entry ended with equal pixels, resolutions and resident bytes.

The initial source geometry is resident before the charted
copies arrive. The retained geometry, shader setup, worker
memory and driver padding are outside the texture ceiling.
The static mask cannot follow moving objects. Height changes
surface lighting without changing the silhouette. This is
a software WebGL 2 check on SwiftShader with forced readbacks.
Measure frame times, input response and first shader use on
both hardware profiles before applying a default to a client.

## Receiver buffers (D-1060)

The [late shadow comparison](#late-static-shadows-d-1058-and-d-1059)
starts with the original geometry on the renderer. The disposable
layer adds a second copy of positions, normals, material UVs and
indices for each illuminated box. Its 24 additional UV pairs
bring the size of that copy to 1,032 bytes per receiver.

[Retain one chart](../knowledge/algorithms/box-charts.md) on the
original geometry when the caller can keep that attribute for
the lifetime of the mesh. The Float32 option preserves exactly
the coordinates computed by the old version. The compact option
encodes integer texel corners in an unnormalized Uint16 pair.
The vertex shader divides by the original dense atlas dimensions,
including when many visibility pages share the same data. The
first binding claims the attribute. An identical layout can use
the same array on both host and renderer. A changed layout uses
a buffer update of the same length.

### Measurement

Run the [receiver check](../knowledge/oracles/surface-budgets.md#receiver-buffers)
with the D-1058 scene, Chromium, SwiftShader and Three.js r187.
Observe WebGL calls around identical source, lit, moving, restored
and rebaked draws. Count vertex and index payload bytes only.
Exclude visibility and material textures, driver alignment and
other object overhead. Use fresh source geometry buffers for
each method. Hold all finish sizes and textures fixed over the
motion. Reverse the receiver order for the last bake to move
charts within the atlas.

The independent meshes keep the metric material UVs of the
original room. For the D-1061 stress case, scale a single unit
cube to the same bounds at all 89 placements. That changes
the material UVs and bounding spheres. Compare each method
only against the disposable control with the same geometry.
Individual draws retain their original materials, order and
frustum tests.

The second case initially revealed a cost in host setup. Using
only the first slot saved one copy yet left 88 complete copies
of the same shape. Oscillating CPU times under simultaneous
software draws did not establish a timing benefit. D-1061
keeps one temporary set of ordinary buffers for all additional
views of a repeated shape. Each view retains independent face
coordinates. All temporary buffers belong to the same layer.
This lets Three.js delete them together without invalidating the
original geometry, even if the source is still being drawn.

### Transfers and residency

The initial source used 74,760 bytes across 356 buffers in the
independent room and 840 bytes across four buffers for the scaled
cube. The first and subsequent transfers below exclude these
initial stores. Peak and idle figures include them. Idle is the
state after removing only the light layer and drawing the
ordinary materials again.

| Source and chart | First bytes | First uploads | Peak bytes | Idle bytes | Repeat bytes | Reordered bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Distinct, copies | 91,848 | 445 | 166,608 | 74,760 | 91,848 | 91,848 |
| Distinct, Float32 | 17,088 | 89 | 91,848 | 91,848 | 0 | 17,088 |
| Distinct, Uint16 | 8,544 | 89 | 83,304 | 83,304 | 0 | 8,544 |
| Repeated, copies | 91,848 | 445 | 92,688 | 840 | 91,848 | 91,848 |
| Repeated, Float32 | 17,928 | 93 | 18,768 | 1,032 | 17,736 | 17,928 |
| Repeated, Uint16 | 9,384 | 93 | 10,224 | 936 | 9,288 | 9,384 |

In the independent room the compact format cut the first
geometry transfer by 90.7% relative to copies and 50% relative
to retaining float coordinates. It halved peak buffer storage
relative to copies. The repeated shape kept a single 96-byte
chart at rest. Its other 88 charts and one temporary shape are
sent again on a new bake. With the reversed layout, all 89
retained buffers in the independent case received a subdata
update, against one in the repeated case. All observed buffers,
vertex arrays and geometries were released on assembly removal.

Both profiles gave the same storage counts. All thirteen draws
for each arrangement and format matched their controls byte for
byte at 720p and 1080p. The number of submissions varied from
33 to 89 across camera positions in the independent case and
39 to 89 in the repeated case. Each layout preserved its own
draw counts. The 132 earlier PNG captures matched the previous
run, including the simultaneous entry using integer charts.

These gains concern geometry payloads. Shader variants still
need their vertex array bindings. The independent geometry
trial had 178 live vertex arrays at first lighting for all three
formats. Verify integer decoding on each target GPU as shader
division may round differently. The default `copy` option keeps
source geometry untouched. The two retained modes trade idle
storage for lower transfers. Neither combines draw calls.

### Host setup (D-1061)

Run `bench-box-charts.mjs` with both room records in three fresh
Node processes after the software browser exits. Scale unit
shapes to the 89 recorded bounds and use a single material to
isolate the geometry costs. Reuse an already computed field in
a synchronous worker stand-in. The timing includes validation,
chart construction, material variants and binding. It excludes
worker execution, drawing, WebGL transfers and disposal.

The table reports the median of the three run medians and
their range in milliseconds. Each run uses 45 repetitions per
method after nine warm-ups. The repeated case uses one shape
and one additional set of private ordinary attributes, shared
between 88 temporary views in either retained mode.

| Profile and source | Disposable copy | Retained Float32 | Retained Uint16 |
| --- | ---: | ---: | ---: |
| 720p distinct | 2.258 (1.842–3.083) | 0.607 (0.525–0.850) | 0.574 (0.527–0.828) |
| 720p repeated | 2.594 (2.409–2.652) | 0.746 (0.733–0.812) | 0.782 (0.729–0.858) |
| 1080p distinct | 1.698 (1.661–2.483) | 0.565 (0.479–0.717) | 0.600 (0.512–0.778) |
| 1080p repeated | 2.307 (2.144–2.891) | 0.628 (0.518–0.636) | 0.609 (0.545–0.672) |

The largest reduction came from avoiding shape copies. The
two retained formats overlapped in host time on every input.
Binding alone on distinct shapes took 0.086 / 0.091 ms in the
compact case against 0.080 / 0.048 ms with copies. Checking
the retained attributes also has a cost. On repeated shapes
the compact path bound in 0.033 / 0.032 ms against 0.077 /
0.063 ms. A precomputed packet with one shared material cannot
predict time to the first shaded frame. Hardware pacing, program
compilation and motion during simultaneous entry remain open.

## Drawing boxes by material (D-1062)

21 December 2026. A second drawing path in the shared
[box layer](../knowledge/algorithms/box-batches.md) keeps the
original local vertices and computes each camera-space translation
on the host. A vertex index identifies one of the source boxes.
A change of camera can reorder visible indices without changing
texture coordinates, light charts or authoritative state. The
ordinary path remains the default.

### Comparison

Use the [room oracle](../knowledge/oracles/surface-budgets.md#box-draws)
with compact charts and settled colour planes on Chromium with
SwiftShader and Three.js r187. Preserve the 89 placements, including
the 81 boxes in ten repeated material groups and eight singletons.
Compare ordinary meshes, BatchedMesh and the new path. Exercise
a wide view of all boxes, nine perspective positions with
a change of light strength and a return to the starting position.
The totals below exclude the initial overview. Each pass submitted
8,592 triangles across the ten views.

| Method | Indexed calls | Multi-draw calls | Total calls | Changed pixels at 720p | Changed pixels at 1080p |
| --- | ---: | ---: | ---: | ---: | ---: |
| Individual meshes | 716 | 0 | 716 | 0 | 0 |
| BatchedMesh with multi-draw | 78 | 94 | 172 | 1,219 | 5,143 |
| BatchedMesh without multi-draw | 716 | 0 | 716 | 1,219 | 5,143 |
| Material batches, either context | 172 | 0 | 172 | 0 | 0 |

Differences are counts of pixels with at least one changed RGBA
byte compared to individual meshes at the **same resolution**.
The largest channel errors on the library control were 37 and
21 respectively. Both implementations reached 18 calls when
all boxes were visible and the extension was available. For the
second context, hide `WEBGL_multi_draw` before renderer creation
and repeat the room in isolation. This exercises the library
fallback on the same software rasterizer. Device coverage is open.

Each grouping method added 75,816 bytes of geometry to the warmed
83,304 bytes. BatchedMesh also used 20 texture objects for transform
and draw tables. Osage used no added textures and sent 24,336 bytes
of index changes across the ten views. Count only payload bytes.
Drivers, host copies and extra shader programs cost more. The
temporary geometry follows the layer lifetime. Its disposal
returns the renderer to the previous geometry count.

An independent simultaneous-entry run checked the first source
draw, all thirteen illumination weights and the settled result.
At both resolutions the first draw still required 89 calls.
Each subsequent comparison required 18 calls with grouping
and matched the ordinary pixels. The two budgets held. All
132 previously captured PNGs in the full stream comparison
were unchanged. This test covers a stationary camera during
admission and movement after the maps settle.

### Host transfers and capacity (D-1063)

The first version sent 32 translation vectors per active group.
Sending just the occupied part of a shared shader array reduces
the overview from 3,840 to 972 bytes of camera origins and the
motion total from 35,328 to 9,192 bytes. World origins compiled
away with this lighting. The indices still identify fixed slots
even if a placement is culled. Preserve the complete sort within
a material even for a group larger than the original 32 slots.

Repeat the room comparison with each extension setting at both
resolutions. Check 32, 33, 64, 65, 129, 257 and 512 translated
boxes of a single material separately at 640 by 360. Use a grid
of 32 columns of 0.15 m cubes with 0.2 m spacing, a camera 6 m
away and a vertical field of view of 54 degrees. Each case on
SwiftShader, reporting 4,096 vertex uniform vectors, went from one
draw per box to one draw in total with identical readbacks. The
host tests check ordinary rendering below the required uniform
capacity. A 512-box group requires 1,152 vectors under the current
reservation. The test only covers static boxes.

The additional work includes host culling, sorting, index updates,
uniform uploads and up to four program capacities. The ten-view
samples include WebGL observation overhead. Software submission
and readback times varied with load and gave no reliable frame
pacing result. Hardware timing, other material shaders, moving
objects and nested views require separate qualification.

## Metric relief (D-1064)

The [shared WebGL material](../knowledge/algorithms/surface-relief.md)
takes black-to-white height in metres. The three illustrative
ranges are 22 mm for limestone, 4 mm for oak and 0.5 mm for
enamel. They have no measured physical calibration. Keep the
same room and surface keys, mip generator, UVs and roughness.
The light path keeps its constant roughness and reads no height.
Full detail adds one filtered height tap to the standard three,
more arithmetic and a program variant. It requires no additional
texture, triangles or calls. Only the shading normal changes.

### Calibrated slopes

Use the [surface budgets oracle](../knowledge/oracles/surface-budgets.md#metric-relief)
with Chromium and SwiftShader. Across one period of 2 by 1 metres
sample a 512² R8 map at texel centres. Round the sum
`127 + 57 sin(2π 10 f u) + 49 sin(2π 7 f v)` to bytes. Scale
the normalized height by `0.024 / f` metres. The fine wavelengths
therefore keep the same reference slope amplitudes. Take the
analytic derivatives before quantization. Compare to the decoded
RGB8 view-space normals with lighting bypassed. Accumulate squared
angles over all 320 by 180 pixels of each view.

Use orthographic widths of 0.25, 1 and 2.5 metres at frequency
factor 1. At factor 8 restrict widths to 0.25 and 0.5 metres to
keep the target frequencies resolved. For every width take a
frontal view, a 55° rotation and a mirrored plane at −45°.
Report the root mean square angle in degrees.

| Height estimate | Filtered taps | Slow, 9 views | Fine, 6 views | All 15 |
| --- | ---: | ---: | ---: | ---: |
| Standard Three.js with the numeric height | 3 | 10.293 | 10.310 | 10.300 |
| Standard with scale set for 320 pixels per metre | 3 | 11.310 | 6.661 | 9.721 |
| Derivatives of one filtered height | 1 | 1.307 | 2.706 | 1.989 |
| Forward differences in screen space with metric lengths | 3 | 1.305 | 2.700 | 1.985 |
| Centred differences in screen space with metric lengths | 4 | 0.698 | 1.456 | 1.068 |
| Centred along UV axes with no minimum span | 4 | 0.698 | 1.456 | 1.068 |
| Centred along UV axes with a minimum span of 1/512 | 4 | 0.622 | 0.946 | 0.768 |

On these views UV axes align with screen axes up to reversal.
Removing the lower bound reproduced the centred screen result
in each view. The 28% lower aggregate error at four taps comes
from the minimum span. At a width of 2.5 metres the bound is
inactive and all three four-tap results agree. For the mirrored
fine pattern at widths of 0.25 and 0.5 metres the respective
errors fell from 1.715° and 1.167° to 0.947° and 0.946°.

Repeat with a 23° image rotation, undoing the rotation for both
pixel positions and decoded normals in the analytic comparison.
This separates the choice of axes from the choice of span.

| Four-tap estimate at 23° | Slow, 9 views | Fine, 6 views | All 15 |
| --- | ---: | ---: | ---: |
| Centred in screen space | 0.699 | 1.671 | 1.188 |
| Centred along UV axes with no minimum span | 0.662 | 1.521 | 1.090 |
| Centred along UV axes with a minimum span of 1/512 | 0.574 | 0.947 | 0.745 |

Expanding the minimum span to two cells on the original views
in exploratory runs improved the slow set to 0.517° and degraded
the fine set to 1.720°. Keep one cell across all resident sizes.
This comparison covers the two test signals, one texture format
and one renderer. Filtering, input quantization and output
quantization all contribute to the measured error.

### Changes during an oak close-up

Illuminate surface 0 of room 127 with a directional light from
`(0.1, 2, 0.34)` and a hemisphere light. View a 0.68 metre
width at 320 by 180. Use a single packed texture for the three
material inputs. At 512² facing the camera, the previous scale
of 0.012 with the standard shader differed from zero bump by
0.13 on average and at most one code value. Metric relief differed
by 10.91 on average with a peak of 99. These differences measure
visibility. They cannot establish a plausible appearance.

Compare the largest absolute RGB channel change per pixel against
an immediate switch at the same pose. For each column showing
a step, take the worst result during the existing six-step fade
from D-1043. Pixel values are on the 0 to 255 scale.

| Angle | Growth | Mean immediate | Mean step | Peak immediate | Peak step |
| --- | --- | ---: | ---: | ---: | ---: |
| 0° | 128 to 256 | 6.98 | 1.28 | 52 | 19 |
| 0° | 256 to 512 | 5.39 | 1.11 | 70 | 31 |
| 55° | 128 to 256 | 8.07 | 1.47 | 58 | 21 |
| 55° | 256 to 512 | 6.99 | 1.38 | 57 | 34 |

On a separate perspective approach, move from 1.5 to 0.5 metres
and turn from 5° to 40° over fourteen poses. Request the same
two growth steps explicitly. Draw both states at each pose to
isolate the transition. Admission kept every pixel in both
projections. On approach the largest step mean was 0.892 and the
peak was 23. Local highlights can still jump. This test excludes
motion between poses, changes of exposure and the time spent
waiting for a texture. Check those separately on hardware.

### Costs and limits in the shared room

Compare with D-1062 on the same graded build and camera path.
All 65 light stream captures and all ten light bank captures
matched their earlier PNGs byte for byte. In the full setting
the six untextured bank controls and six room views before
texture arrival were also unchanged. In each profile grouping
the boxes still reduced 716 calls to 172 across ten views with
8,592 triangles and no changed pixels relative to individual
draws with the same shader. The full packed stream retained its
peak of 10,310,980 bytes and 62 uploads.

There is a cost to making fine heights visible. Across 32 poses,
compare the packed stream with each shader's own fully resident
unpacked reference at the same pose. The mean largest absolute
RGB channel difference rose from 0.672 to 1.059 and the worst
single pixel from 56 to 72. At equal resolution the packed
colour approximation alone averaged 0.278 with a peak of six.
In the full movement test the uniform 256² alternative averaged
2.777 and the variant delaying growth during motion averaged
1.132. During simultaneous entry the largest individual step of
the lighting ramp rose from 19 to 22.

A separate WebGL test with just the oak, the same lighting
and five renders per readback measured median times of
5.96 and 14.02 ms per render at 0°, then 4.54 and 9.73 ms
at 55°, for the standard and metric paths respectively.
The repeat inside the browser bank test measured 6.48 and
14.89 ms at 0°, then 4.88 and 10.69 ms at 55°. All five
fallback controls returned the same RGB bytes. These SwiftShader
measurements include submission and readback. They combine
the fourth height tap, explicit gradients and arithmetic. Keep
the technique confined to the detailed option. Measure device
timing and motion error before expanding its use.

## Directional height filtering (D-1065 and D-1066)

The shared WebGL surface module offers an optional
[two-probe filter](../knowledge/algorithms/paired-height.md)
for square procedural height maps. Request it with
`useMetricRelief(material, metres, 'paired')`. On the graded bank
the local selector is `height-filter=paired`. The two-argument
API keeps the D-1064 filter. Both paths use the same metre scale,
four UV offsets, roughness, material keys and mip chain. The
new shader replaces each explicit gradient fetch with two
trilinear lookups at a common level. The trade is eight explicit
level lookups and footprint arithmetic against four gradient
lookups. Only one program per chosen filter is needed for all
height amplitudes. Keep the light profile unchanged.

### Choosing a footprint

The [D-1065 comparison](decisions.md#d-1065--separate-height-filtering-from-the-distance-between-samples)
used the D-1064 analytic signals and the settled oak tile.
The first control held all distances at one cell and translated
UVs by constant offsets for ordinary implicit filtering. The
second preserved the variable distances and used the longer
projected edge as a scalar filter width. A third blended slopes
from constant offsets at one and three cells. This kept the
filter directional and spent eight implicit lookups. A further
control distributed two trilinear probes symmetrically quarter
of a projected edge from each sample without tapering their
separation. A reduced version of the line filter from
[McCormack et al.](https://www.merl.com/publications/docs/TR2000-23.pdf)
used the ellipse axes and widened the minor width for a limit of
two probes. These are local exploratory implementations.

| Estimate | Slow RMS, 0° roll | Slow RMS, 23° roll | Oak mean change at 0° | At 55° | At 80° |
| --- | ---: | ---: | ---: | ---: | ---: |
| D-1064 gradient filter | 0.622° | 0.574° | 0 | 0 | 0 |
| Fixed one-cell distance | 0.714° | 0.752° | 1.26 | 1.98 | 0.71 |
| Scalar level | 0.623° | 0.576° | 1.70 | 3.08 | 4.57 |
| Blend of one and three cells | 0.593° | 0.586° | 0.70 | 1.52 | 0.49 |
| Fixed separation on longer edge | 0.521° | 0.529° | <0.01 | 2.01 | 0.12 |
| Two probes with increased width | 0.545° | 0.546° | 1.13 | 0.85 | 2.54 |

For these intermediate lit comparisons render the 2 by 0.8 metre
patch in a 0.68 metre view at 320 by 180. Measure the mean of
the largest absolute RGB differences against D-1064. At 80°
parts of the frame lie outside the finite patch. The turn test
below uses a larger plane to cover the view.

The selected approximation takes the direction from the principal
axis of the UV footprint. It estimates the length from the
longer projected pixel edge and the width from area divided by
length. This can underestimate the length by a factor of up to
√2. In preliminary turns, using the exact major length with
a four-to-one width limit produced a mean disagreement of 0.98.
The longer-edge width estimate with the principal direction and
a three-to-one limit brought that difference below 0.25. Using
the longer edge for direction too gave 0.19 but could switch
axes abruptly at an edge-length tie. Keep the continuous
orientation and fade the separation from a quarter edge to
zero as the width to length ratio goes from 1/2 to 2/3.
The older and new paths both retain the one-cell lower bound
on the distance used to measure a slope.

### Measurements on the production filters

Use the [surface budgets oracle](../knowledge/oracles/surface-budgets.md#metric-relief)
for Chromium with WebGL 2 and SwiftShader. Over 30 views the
root mean square normal error changed from 0.757° to 0.735°.
The largest increase on one view was 0.069°. The fine band
lost a small amount of accuracy under both rotations.

| Pattern | Roll | Native gradients | Paired filter |
| --- | ---: | ---: | ---: |
| Slow | 0° | 0.6221° | 0.5432° |
| Fine | 0° | 0.9460° | 0.9498° |
| Slow | 23° | 0.5735° | 0.5518° |
| Fine | 23° | 0.9466° | 0.9481° |

For each of twelve small turns compare two frames from the
same shader. The mean largest absolute change in a colour
channel per pixel fell from 1.584 to 1.523 on a 0 to 255
scale. The worst local change rose from 43 to 48. Separately
compare the two shaders at the end of each turn. The mean
difference was 0.213, with a peak of 12 at 84° yaw and 45°
roll. These small turns stress both the exchange of the
longer projected edge and the transition between one and two
distinct sample positions. They leave continuous camera motion
and frame pacing open.

### Room and stream

Compare the same route with D-1064 in both settings. All
65 light stream captures matched byte for byte. Across the
ten room views at each resolution, the shared box path still
drew 8,592 triangles in 172 calls with the same pixels as
716 individual calls using the new filter. At 1080p the
packed stream kept its 10,310,980 byte peak and 62 uploads.
Over the 32 moving views, mean difference from each shader's
own fully resident reference rose from 1.059 to 1.067.
Comparing the two shaders directly on three 1920 by 1080
captures gave the following differences.

| Room view | Mean | 99th percentile | Peak | Pixels above eight |
| --- | ---: | ---: | ---: | ---: |
| Wide | 0.0679 | 1 | 7 | 0 |
| Centre | 0.0402 | 1 | 4 | 0 |
| Return | 0.0802 | 1 | 19 | 92 |

The bank stream reached the fixed reference at near, far
and return poses. The strongest average step during growth in
the detailed view was 1.354 codes compared with 6.292 for
immediate replacement. D-1064 measured 1.353 and 6.247.

At the same resolution the mean differences on the bank were
0.164 at the joint, 0.096 on the shore and 0.002 in the distance.
The material board changed more, at 0.913 on average and 31 at
the worst pixel. Its differences concentrate around mortar edges.
All ten light bank captures matched the earlier images exactly.

On oak, compare all three admissions from 64² to 512² over
21 perspective poses as well as two fixed angles. No pixel changed
on the admission frames for either program. The largest subsequent
step on approach increased from 0.892 to 0.901 on average and from
23 to 24 for one pixel. At the two fixed angles the paired filter
kept the largest step mean at 1.466 and the peak at 34. Both filters
passed the five fallback cases, including zero UV derivatives.

### Software rendering cost

Measure the same 512² packed oak at 320 by 180 with three warm
draws per program. Rotate the programs over twelve triples and
read back after every five renders. The table gives median elapsed
milliseconds per render. Run the bank check alone, then repeat
the isolated comparison twice in fresh browsers. Each run samples
the same poses and uses the same program order. Every reported
measurement except elapsed time matched across the three runs.

| Run | Angle | Standard | D-1064 | Paired | Reduction from D-1064 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Bank | 0° | 6.41 | 14.52 | 7.25 | 50.1% |
| Bank | 55° | 5.41 | 11.00 | 7.50 | 31.8% |
| Isolated 1 | 0° | 5.91 | 14.13 | 6.84 | 51.6% |
| Isolated 1 | 55° | 4.74 | 9.66 | 6.21 | 35.7% |
| Isolated 2 | 0° | 4.76 | 12.09 | 5.20 | 57.0% |
| Isolated 2 | 55° | 3.65 | 8.26 | 4.84 | 41.4% |

In a preliminary run concurrent with the room check the two
55° medians were 17.89 and 14.22 ms, a reduction of 20.5%.
A separate branch skipping coincident lookups produced the
same pixels but slowed two of three angles on that loaded host.
Keep both lookups. The 25% target held for the isolated comparison
under the measured conditions. These times include readback,
rasterization and shading of one patch. They cannot establish
a speedup for the whole room, frame pacing or the better filter
on a hardware GPU. Keep native gradients as the default until
the target device has been measured.

## Filtering the visible channels (D-1067)

The D-1066 maximum occurred at a yaw of acos(0.6) on a
0.68 metre view with no initial roll. Hold the 512² packed
oak of room 127 at full residency. Under the original grazing
sun, change yaw and roll together by 0.05°. The largest change
in any RGB channel at a pixel was 48 on the 255 scale. Zero
bump scale and detaching the height map both gave 16. Holding
roughness constant gave 48 and removing specular gave 47.
With a 0.001° change the earlier paired filter gave 13.
Emitting just the encoded normal gave 1 and emitting just
linear albedo gave 12. These separate outputs are diagnostic
controls. Their maxima occur at different positions.

### Selecting the filter

Compare the approaches in [D-1067](decisions.md#d-1067--separate-motion-of-the-grain-from-changes-in-filtering).
The centre reads still used implicit anisotropic sampling.
Sample the same two positions and level as the height filter
at the centre of the footprint. On a packed finish two reads
serve albedo and roughness together. On separate planes the
shader makes four centre reads. Both layouts keep eight
trilinear height samples. There are no extra images, mip
levels, history buffers or transfers.

Keep the D-1066 ratio of the estimated width to length of the
footprint. The pair is a half edge apart for ratios up to
one half. Compare where its separation reaches zero. Each row
reports the worst temporal change over twelve turns. Apply the
existing cross-program limits to the second pose of each 0.05°
turn. Use the largest of the twelve means and the largest pixel
difference to the native gradient program.

| Filter | 0.05° peak | 0.001° peak | Largest mean difference | Largest pixel difference |
| --- | ---: | ---: | ---: | ---: |
| D-1066 | 48 | 13 | 0.661 | 12 |
| Shared positions, collapse at 2/3 | 48 | 3 | 0.675 | 12 |
| At 3/4 | 44 | 3 | 0.675 | 12 |
| At 4/5 | 41 | 2 | 0.675 | 12 |
| At 1 | 40 | 2 | 1.321 | 28 |

Use 4/5. Extending the taper to one crosses both existing
limits of one code on average and sixteen at a pixel.
This is a choice on the measured views. The test does not
establish an optimum over all materials or drivers.

### Moving and fixed points

Use the [surface budgets oracle](../knowledge/oracles/surface-budgets.md#metric-relief)
and the same two motions. Compare D-1064 native gradients,
the revised height filter with native centre samples, then
the full [paired channels](../knowledge/algorithms/paired-channels.md)
option. Each row covers 691,200 pixel pairs. Average the
maximum absolute RGB change at each pixel. Count changes
above eight across the twelve views.

| Turn | Filter | Mean change | Maximum | Pixels above eight |
| --- | --- | ---: | ---: | ---: |
| 0.05° | Native | 1.584 | 43 | 9,448 |
| | Revised heights | 1.505 | 40 | 8,395 |
| | All channels | 1.501 | 41 | 8,331 |
| 0.001° | Native | 0.116 | 34 | 472 |
| | Revised heights | 0.072 | 13 | 131 |
| | All channels | 0.062 | 2 | 0 |

At the smaller angle the largest difference between programs
at the second pose was 34. At the larger angle the mean
difference over all twelve second poses rose from 0.213 to
0.244 against the native reference. A disagreement with a
moving reference can include its own discontinuity.

For the 0.05° rotation near 53.13°, translate the plane in
camera XY to keep one chosen point of the wood centred on its
original pixel. Repeat for seven points including the previous
maximum at (301, 91), counting from the bottom left. In test
order the three sets of changes are as follows.

| Filter | Absolute changes at the seven fixed points | Peak |
| --- | --- | ---: |
| Native | 27, 10, 9, 3, 4, 1, 2 | 27 |
| Revised heights | 5, 2, 12, 2, 4, 1, 0 | 12 |
| All channels | 5, 2, 2, 0, 0, 1, 0 | 5 |

This cancels screen motion of one point per draw. The footprint,
lighting and rounding can still change. Keep the 30 analytic
views as an independent check on smoothing. Paired slope RMS
moved from 0.735° to 0.734° with a worst increase over native
of 0.041° at one view. The mean lit relief effect against flat
wood moved from 10.966 to 10.965. On the perspective approach
all three admission frames kept their pixels. The largest
subsequent mean step went from 0.901 to 0.897, while the
largest individual change rose from 24 to 25.

### Room and bank

Compare the same manifest, receipt and camera path with D-1066.
All 65 light stream captures and ten light bank images matched
byte for byte. The ten room views at each resolution kept 8,592
triangles and 172 grouped draws with the same pixels as 716
individual calls. The packed 1080p route kept a peak of
10,310,980 bytes and 62 uploads. Mean error over the 32 moving
views against the current fully resident reference changed from
1.067 to 1.066. At equal resolution the packed and separate
layouts differed by 0.279 on average over the moving views
with no pixel above six.

Compare lit 1920 by 1080 images against D-1066 directly below.
The material board shows larger differences than the room. It
includes steep surface angles and remains a stress test for
the approximation.

| View | Mean | 99th percentile | Peak | Pixels above eight |
| --- | ---: | ---: | ---: | ---: |
| Wide room | 0.064 | 1 | 7 | 0 |
| Centre | 0.043 | 1 | 5 | 0 |
| Return | 0.075 | 1 | 20 | 57 |
| Bank joint | 0.031 | 1 | 3 | 0 |
| Shore | 0.068 | 1 | 16 | 22 |
| Distant reach | 0.010 | 0 | 3 | 0 |
| Material board | 0.738 | 8 | 46 | 20,736 |

With the detailed bank the strongest average change during
streaming was 1.354 codes against 6.296 on immediate replacement.
The near, far and return views reached the fixed reference.

### Software cost

Use 320 by 180 with Chromium and SwiftShader. Warm each program
three times and alternate their order over twelve groups of four
on one 512² packed finish. Report median milliseconds per draw
including one readback per five draws. Repeat the bank comparison
in two fresh browsers with only the relief test. The twelve oak
images and all measurements except elapsed time matched in all
three runs.

| Run | Angle | Standard | Native gradients | Paired heights | All channels |
| --- | ---: | ---: | ---: | ---: | ---: |
| Bank | 0° | 6.48 | 15.67 | 7.57 | 7.06 |
| Bank | 55° | 5.07 | 10.84 | 6.77 | 6.42 |
| Repeat 1 | 0° | 6.28 | 15.37 | 7.52 | 6.61 |
| Repeat 1 | 55° | 5.41 | 11.11 | 6.84 | 6.77 |
| Repeat 2 | 0° | 7.20 | 15.17 | 7.21 | 6.52 |
| Repeat 2 | 55° | 5.93 | 11.47 | 7.23 | 7.15 |

The combined filter took 38% to 57% less time than native
gradients on this patch. The difference from paired heights
alone was as small as 0.07 ms. The main reason to filter
colour and roughness together is the stability of small turns.
Keep this an option. Room pacing, input latency, driver cost
and behaviour of other recipes on device remain open.

As a separate regression control the same native T2 executable
and camera path at 320 by 180 on SwiftShader reproduced all
four screenshots. The before and after runs timed nine frames
each. Means were 1,576 and 2,134 ms and p95 was 3,017 and
2,970 ms. Every frame exceeded 16.7 ms. The second run shared
the CPU with the room test. This executable does not run the
WebGL shader.

## Stone colour across long walls (D-1068)

The D-1040 vertex tint leaves the same light and dark stones
every 5.2 metres along a wall and every 1.92 metres vertically.
Keep the same textures and the D-1067 sampling paths. The
[new option](../knowledge/algorithms/surface-masonry.md) changes
the contribution of the individual stone to linear albedo.
It leaves the sampled grain, joints, normals and roughness in
place. The mortar pattern and pores still repeat.

Use [the comparison in D-1068](decisions.md#d-1068--vary-masonry-colours-across-repeats-of-a-seeded-finish)
and the [long wall procedure](../knowledge/oracles/surface-budgets.md#long-walls).
The independent control gives each block a tint from the
recipe lattice, using absolute coordinates and the same mask.
The selected shader reuses the 64 original tints once each per
logical group. It supplies four packed joint words and one key
per material. This adds 20 bytes of uniform values and three
lattice evaluations on a resolved pixel. No lookup in another
texture is needed.

### Appearance and colour balance

Read linear red at the centre of 2,048 stones per wall. The
table gives horizontal and vertical correlation one tile apart,
standard deviation over the 2,048 block averages and standard
deviation over the 32 group averages. The last two columns
are in 8-bit codes. The repeated reference scored 1 in both
directions for all four seeds. Both storage layouts and both
budgets gave the same statistics at 16 pixels per nominal
block along each axis.

| Room and surface | Colour choice | Horizontal | Vertical | Contrast | Group variation |
| --- | --- | ---: | ---: | ---: | ---: |
| 127, 0 | Repeat | 1 | 1 | 19.70 | 0 |
| 127, 0 | Independent | 0.105 | 0.059 | 19.32 | 2.116 |
| 127, 0 | Permutation | 0.141 | 0.129 | 19.18 | 0 |
| 127, 1 | Independent | 0.079 | 0.115 | 19.42 | 2.658 |
| 127, 1 | Permutation | 0.036 | 0.127 | 19.71 | 0 |
| 128, 0 | Independent | 0.129 | 0.110 | 19.52 | 1.579 |
| 128, 0 | Permutation | 0.124 | 0.141 | 18.48 | <0.001 |
| 4294967295, 47 | Independent | 0.131 | 0.135 | 19.38 | 2.114 |
| 4294967295, 47 | Permutation | 0.159 | 0.102 | 19.88 | <0.001 |

Independent tints often gave lower correlation, especially
on the bank seed. They moved its average from 165.20 to 169.24.
The permutation kept every wall within 0.001 code of its
original mean and retained 97.3% to 107.9% of its original
contrast. These are measurements of face interiors. Larger
stones have more influence in an image of the whole wall.

### Joints and cuts

An initial transition started 2.5/128 of a nominal block from
a vertical joint or 6.6/128 from a horizontal joint. It kept the
bright edge of the original stone when a darker one replaced it.
On a magnified 512² tile with native sampling the extra red peak
above the two endpoints reached 47 codes on vertical joint
profiles and 53 on horizontal ones. Compare cubic transitions
from the actual centre over 4, 6, 8, 10, 12 and 16 parts in
128. A wider transition could keep a bright rim. At a width
of 8/128 the same peaks were 38 and 16. Use 4/128 across
vertical joints and 6/128 across horizontal joints, widening
to a pixel if needed. No tuning depends on the admitted mip.

For the bank recipe sample 112 half profiles on each axis.
With the selected filter the light peaks were 2 and 0,
and the detailed peaks were 7 and 4. Every sampled mortar
centre retained its original RGB. Across all sixteen layout,
resolution and seed cases, the red correction varied by at
most one code in each five by five interior. On the bank seed
two separate draws with continuous UVs and independent mesh
origins matched the single draw exactly. Returning to one
draw also matched. All six signed block addresses agreed
with the CPU values. At one pixel per block the shader left
the original output unchanged.

### Matched views and costs

Both bridge checks enable `stone-colour=varied`. Compare with
D-1067 using the same manifest, receipt, camera and sunlight.
The 134 room captures, two boards of individual materials,
twelve oak images, six source views and six untextured profiles
were byte identical. The initial bank uploads kept all colour
and relief mip hashes and the same 87,380 and 2,097,150 bytes
respectively for light and full. As before, each visible wall
added one colour draw relative to the original untextured bank.

Compare each textured image with its previous counterpart on
the same profile. Measure the largest absolute RGB difference
per pixel. These numbers include the sky and water. They
describe the extent of the change, without a photographic
ground truth for the stone.

| Profile | View | Mean | Peak | Pixels above eight |
| --- | --- | ---: | ---: | ---: |
| 720p | Close | 6.950 | 27 | 291,957 |
| | Shore | 2.798 | 41 | 122,171 |
| | Distant | 0 | 0 | 0 |
| 1080p | Close | 6.840 | 37 | 643,100 |
| | Shore | 2.852 | 41 | 281,332 |
| | Distant | 0.000012 | 2 | 0 |

Only 24 pixels changed in the distant detailed view. In the
progressive test both settings kept every pixel when a larger
texture arrived at floor one. Each settled image matched the
fixed control, including the return. The largest subsequent mean
step rose from 0.681 to 0.683 codes at 720p and from 1.354 to
1.357 codes at 1080p. Immediate replacement gave 3.175 and
6.309 respectively.

Use Chromium and SwiftShader at 320 by 180 with light and
detailed maps, keeping the same lighting and height filter
within each pair. The two projected sizes are 32 pixels and
one pixel per nominal block along each axis. Report median
milliseconds per draw with one readback per four draws.
Repeat the isolated patch in two new browsers. The spatial
and colour checks agreed across all three runs.

| Profile | Run | Close repeat | Close varied | Distant repeat | Distant varied |
| --- | --- | ---: | ---: | ---: | ---: |
| Light | Bank | 2.738 | 3.375 | 2.525 | 3.263 |
| | Repeat 1 | 1.538 | 1.925 | 1.512 | 1.938 |
| | Repeat 2 | 1.613 | 1.950 | 1.525 | 1.963 |
| Detailed | Bank | 3.962 | 4.387 | 4.000 | 4.425 |
| | Repeat 1 | 3.762 | 4.163 | 3.800 | 4.125 |
| | Repeat 2 | 3.688 | 4.188 | 3.750 | 4.238 |

The option cost 21–29% on the light patch and 9–14% on the
detailed patch. Even the distant case paid for the shader
despite producing the same pixels. A draw covering only
unresolved stone is a candidate for the original shader.
Keep this an option pending device measurements and an
evaluation of the cost of switching programs in motion.

The separate native T2 check used the same executable and
repeated the same four screenshots at 320 by 180. The nine
measured frames all exceeded 16.7 ms on both SwiftShader runs.
Mean frame time went from 2,134 to 2,833 ms and p95 from
2,970 to 5,820 ms. Both shared CPU time with browser tests.
The native executable does not use this WebGL material.

## Projected size of masonry cells (D-1069)

A stone's tint can fade out in a low-resolution reflection
while remaining visible in the main view. A single distance
from the origin of the bank cannot distinguish those views.
[The design comparison](decisions.md#d-1069--skip-unresolved-masonry-tint-per-colour-draw)
uses distance hysteresis as a starting point. Keep D-1068's
per-fragment fade as the image reference. Use the same
lighting, material maps, relief and geometry throughout.

For a static mesh, measure the physical lengths of both grid
steps on every triangle once. Bound the largest of the shorter
steps in the current viewport. Include off-axis perspective,
shear and a depth allowance for finite differences. See the
[derivation](../knowledge/algorithms/projected-cell.md).
Omit the tint at a bound of 1.5 or below. Restore it above
1.75. Both values are inside the two-pixel cutoff. Use one
history per camera. Keep the original program for an uncertain
bound and for draws containing even one potentially resolved
part. This selection runs inside the existing optional
`stone-colour=varied` path. It leaves mip selection independent.

### Which views actually changed programs

Run the [bank and stream oracles](../knowledge/oracles/surface-budgets.md#long-walls)
with the D-1068 manifest and receipt. During the progressive
approach the main camera retained the tint on every draw.
The reflected wall omitted the tint in the following draws.

| View | 720p light | 1080p detailed |
| --- | ---: | ---: |
| Distant | 4 of 4 | 12 of 12 |
| Close | 0 of 9 | 0 of 17 |
| Travel | 1 of 6 | 1 of 6 |
| Return | 25 of 25 | 22 of 22 |

The distant, close and return images in both profiles matched
D-1068 byte for byte. All four initial presentations of a
larger texture preserved the preceding image. The largest
subsequent mean step stayed at 0.683 and 1.357 codes.
These counts describe the submitted wall draws. A skipped
reflection does not imply a saving across the whole screen.

On a separate lit wall, compare the same 21 views on both
budgets with separate and packed channels. All 84 adaptive
readbacks matched the always-varied program. The test visits
the transition band in both directions. It alternates two
cameras and a linear render target, then tilts the wall
under perspective with an off-centre frustum. The adaptive
material prepared three combinations in each case. The
display used both programs and the small linear target used
the repeat. Repeated changes reused all three. Other target
and lighting combinations can require their own variants.

All six fixed bank images also matched D-1068. The colour
and relief chains retained the same hashes and sizes of
87,380 and 2,097,150 bytes for light and detailed respectively.
The adjacent room retained all 134 images, peaks of 672,630
and 10,310,980 bytes and 25 and 62 texture uploads. The four
coarse and fine admission images also matched.

### Time per draw and per pair of views

Compare the plain repeat, the D-1068 shader and adaptive
selection in Chromium on SwiftShader. Use the same lighting
and uncompressed texture chains. Report median milliseconds
over twelve samples in balanced order after warm-up with
one readback per four submissions. The bank check overlapped
Rust tests. Run the same check in two fresh browsers in
sequence after those tests finish. Compare within each row
because absolute software times depend on other CPU work.

The first two groups use the 320 by 180 display. Close
stones span 32 pixels along both axes and distant stones
one. The pair measures a complete cycle from an 80 by 45
linear target at one pixel per block to the display at four
pixels per block. The test recorded 96 material version
changes per adaptive paired run and zero in each fixed view.

| Profile | Run | Close repeat | Varied | Adaptive | Distant repeat | Varied | Adaptive | Pair repeat | Varied | Adaptive |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Light | Bank | 3.075 | 3.675 | 3.738 | 3.050 | 3.850 | 3.262 | 4.050 | 4.312 | 4.325 |
| | Fresh 1 | 2.375 | 2.900 | 2.800 | 2.575 | 3.150 | 2.688 | 2.988 | 3.562 | 3.500 |
| | Fresh 2 | 2.625 | 3.238 | 3.137 | 2.725 | 3.213 | 2.700 | 3.375 | 3.725 | 4.000 |
| Detailed | Bank | 7.350 | 7.812 | 7.838 | 6.988 | 7.225 | 6.563 | 7.725 | 8.175 | 8.025 |
| | Fresh 1 | 5.587 | 6.075 | 6.100 | 5.438 | 6.000 | 5.387 | 6.150 | 6.788 | 6.788 |
| | Fresh 2 | 5.887 | 6.525 | 6.887 | 5.650 | 6.188 | 5.588 | 6.025 | 6.550 | 6.675 |

Adaptive selection cut the median cost of the distant draw
by 14.7–16.0% on light and 9.2–10.2% on detailed relative
to always varying the stone. It recovered at least half the
measured overhead on all six distant comparisons. Some
medians were below the repeat control. The underlying
shading work is equivalent there and timing noise limits
the interpretation of small differences.

On the close view the change ranged from 3.4% faster to
5.6% slower. On the paired view it ranged from 1.8% faster
to 7.4% slower. A small reflection contributes few pixels.
The extra CPU work and program changes can outweigh the
saving. Keep this optional. Measure frame pacing and the
break-even area on devices before generalising the choice.

The native T2 control used an unchanged executable, camera
path and four identical captures at 320 by 180. All nine
timed frames exceeded 16.7 ms in each run. SwiftShader mean
frame time increased from 2,833 to 4,827 ms and p95 from
5,820 to 7,694 ms with concurrent browser and build work.
That native control does not execute this WebGL material.

## Switching cost on small surfaces (D-1070)

Use [D-1070](decisions.md#d-1070--account-for-projected-area-before-changing-a-material-program)
to separate the decision to omit a tint from the decision to
change programs. In a first trial, multiplying all the surface
area by the nearest visible magnification still selected the
repeat for every distant 640 by 360 reflection. Drawing only
the wall in white on black through that camera covered just
3,844 pixels. That is under a quarter of the trial budget
even before other objects hide the bank.

### Local coverage comparison before implementation

21 December 2026. Compare a single area with areas by small
groups of triangles. [meshoptimizer](https://meshoptimizer.org/#mesh-shading)
computes bounds per meshlet for spatial culling. Its grouping
also takes vertex reuse into account. Preserve the existing
index order and limit the number of groups for this CPU cost
estimate. No extra geometry is submitted. The quality test
keeps the original bounds even if input order produces poor
locality. Aim to suppress the invalidations on the measured
reflection and retain them where the far surface fills a
320 by 180 target. Compare estimates with isolated coverage
and report the extra CPU work and storage.

### Separating quality from the cost of switching

Keep the per-camera cell bound and hysteresis from D-1069.
A view that can show the tint still gets it on the first
draw. When the tint has already faded, charge the projected
area of the surface towards a change of program. Clear the
sum as soon as any submission needs detail. A small view can
therefore benefit from the repeat if it persists. A small
reflection alternating with a close view can keep the same
material definition throughout. See the [area method](../knowledge/algorithms/material-switch.md)
for the estimate and its limits.

For the 4,362 triangles of the river wall the static scan
formed 64 groups of at most 69 triangles in existing order.
The group array occupies 4,096 bytes. The two profiles share
the same 640 by 360 reflection size. Both had a projected
step bound of 1.070 pixels in that view at the distant pose.
An isolated one-sample mask measured 3,844 covered pixels
out of 230,400 before occlusion by other scenery. The
grouped estimate of 11,147 was 2.90 times the measured
area. It still fell below the trial threshold of 16,384.
Clipping, facing and overlap can all reduce actual coverage.

The table counts changes of the tint option between adjacent
recorded wall draws, including the transitions between the
main view and its reflection. It excludes the first draw.
An unchanged material can still use distinct compiled programs
for the different output formats.

| Profile | Recorded draws | D-1069 changes | D-1070 changes |
| --- | ---: | ---: | ---: |
| 720p light | 88 | 59 | 0 |
| 1080p detailed | 114 | 69 | 0 |

All six settled images matched D-1069. The original gradual
texture admissions still preserved the previous image on
the first presentation of each larger map. The tests use
the same manifest and receipt. No new texture upload, draw
or geometry is needed for the estimate. The isolated mask
draw is part of the oracle only.

### Matched shader controls

Run the [bank and stream checks](../knowledge/oracles/surface-budgets.md#long-walls)
and repeat the timing functions in two fresh browsers in
sequence. Use the same software renderer for each comparison.
All 112 readbacks across both budgets and layouts matched the
always-varied program. With a continuous series of 3,600-pixel
views, the first four used the detailed program and the fifth
used the repeat. Returning to a close view restored the tint
on the first draw. Both the immediate and delayed options
retained the original map hashes. All six fixed bank views,
four texture admission captures and 134 room images matched
D-1069. The packed room still used 672,630 bytes and 25 uploads
on light and 10,310,980 bytes and 62 uploads on detailed.

Hold the display at four pixels per block and the target at
one pixel per block. Extend the wall beyond the display so
each target is covered. Time groups of four pairs following
three warm-up pairs. Rotate the four conditions through all
four slots three times. Count calls to `customProgramCacheKey`
and material version increments over 48 pairs. The counts
agreed in every run. They measure selection work. A cache
lookup need not compile another shader or bind a different
program on the GPU.

| Target | Pixels | Immediate lookups | Adaptive lookups | Change in light median | Change in detailed median |
| --- | ---: | ---: | ---: | ---: | ---: |
| 80 by 45 | 3,600 | 96 | 0 | −4.2% to −1.2% | −0.9% to +0.8% |
| 160 by 90 | 14,400 | 96 | 0 | −1.1% to +2.6% | 0.0% to +1.5% |
| 192 by 108 | 20,736 | 96 | 96 | −3.0% to +1.8% | −1.0% to +0.2% |

Changes compare the adaptive median time to the immediate
median within each run. The largest target makes the same
choice in both paths and gives a sense of time variability.
On the isolated 320 by 180 distant draw all paths had zero
warm lookups. The adaptive option still saved 18.5–19.9%
on light and 7.3–8.8% on detailed relative to always varying
the tint. Compared to immediate selection, the distant draw
ranged from 3.4% faster to 2.9% slower. Close draws ranged
from 2.8% faster to 2.2% slower.

### Cost on the river wall

Use the real wall transforms and the two cameras at the
distant pose. Keep its lighting fixed under one hemisphere
light. Replay the geometry alone through the 640 by 360
half-float reflection target and onto the 720p or 1080p
display. All three options produced identical hashes of the
reflection and of the display in each profile. The immediate
option changed material version 96 times per run. Both other
paths kept the material version fixed.

Report median milliseconds per pair including one synchronising
pixel read every four pairs. Measure projection separately in
microseconds per call, first for the cell test alone and then
including group area estimation. Use twelve samples of 256
calls in alternating order after two warm-ups.

| Profile | Run | Always varied, ms | Immediate, ms | Adaptive, ms | Cell, µs | Cell and area, µs |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Light | Bank | 18.375 | 18.088 | 17.688 | 7.03 | 11.13 |
| | Fresh 1 | 17.238 | 17.325 | 17.113 | 7.03 | 10.35 |
| | Fresh 2 | 18.750 | 19.488 | 19.200 | 7.23 | 11.13 |
| Detailed | Bank | 37.725 | 37.113 | 37.362 | 10.55 | 15.23 |
| | Fresh 1 | 31.800 | 32.450 | 31.612 | 6.45 | 10.16 |
| | Fresh 2 | 38.412 | 37.925 | 38.050 | 6.64 | 10.16 |

The extra projection cost was 3.3–4.7 µs. Light pairs took
1.2–2.2% less time than immediate switching. Detailed pairs
ranged from 2.6% faster to 0.7% slower. The reduction in
material changes is repeatable. The data do not establish a
general improvement to frame time, a device-independent
break-even area or the latency of the complete city. Keep
the varying tint optional and qualify the threshold on actual
devices before broader use.

The native T2 check used the same executable and camera path
as D-1069. All four 320 by 180 captures matched. Both runs
exceeded 16.7 ms on all nine timed frames in SwiftShader.
Mean time changed from 4,827 to 3,525 ms while p95 rose
from 7,694 to 9,144 ms with concurrent software rendering
and test work. This executable does not use the WebGL path.

## Raster bounds for water (D-1071)

Use the [reflection window](../knowledge/algorithms/reflection-window.md#oracle)
with the graded S6 scene and [D-1071](decisions.md#d-1071--bound-the-raster-area-of-a-planar-reflection).
Load the paired height filter and the varied masonry finish.
Compare the original 640 by 360 half-float reflection with a
scissor around the projected receiver. Keep the viewport, fixed
sky, camera, mesh selection and shadow settings. Also compute a
cheaper full-width bound for the upright camera by projecting
a horizontal ray. Expand both bounds by the same dry wave
limits and two texels. The polygon has 672 points and 674
triangles.

| View | Height with horizon only | Scissor width × height | Target area | Display pixels reading the mirror, 720p / 1080p |
| --- | ---: | ---: | ---: | ---: |
| Return | 239 | 640 × 233 | 64.72% | 34,463 / 76,695 |
| Pier | 320 | 419 × 318 | 57.83% | 9,680 / 21,024 |
| Shore | 197 | 548 × 196 | 46.62% | 151,255 / 340,072 |
| Joint | 260 | 0 × 0 | 0% | 0 / 0 |
| Distant reach | 209 | 551 × 207 | 49.50% | 27,653 / 61,419 |

Read the effective WebGL scissor and viewport during the
nested draw. Before the restricted pass, fill the target with
bright magenta. All four components matched the full pass
inside the rectangle. All components retained the sentinel
outside. Displayed RGBA bytes matched at time zero and after
advancing the cached waves by 117 ms. Replacing the complete
cached image by the sentinel produced the changed-pixel counts
in the last column. At the distant reach, advancing the waves
alone changed 9,592 and 29,811 pixels. Starting impacts or
entering shifted reuse forced a full refresh without an
explicit dirty flag.

No extra texture, upload, draw or triangle was required.
Distant views kept 23 mirror draws and 82,914 triangles.
An empty region at the joint still submitted 14 draws and
50,452 triangles. Occlusion by the bank and bridge remains
outside the bound.

Time the distant mirror hook on Chromium with SwiftShader.
Include CPU selection, the real nested render and a blocking
one-pixel float read. Give the horizon method its rectangle
in advance. Cycle all six draw orders three times after one
warm-up of each path in a fresh browser. Report medians of
18 measurements per path. Separately time finite bounds alone
in ten groups of 128 calls after two warm-up groups.

| Profile | Run | Full, ms | Horizon, ms | Finite, ms | Finite bounds, µs |
| --- | ---: | ---: | ---: | ---: | ---: |
| Light | 1 | 17.40 | 17.00 | 16.60 | 28.52 |
|  | 2 | 19.35 | 18.00 | 18.05 | 30.47 |
|  | 3 | 20.30 | 19.00 | 18.45 | 41.02 |
| Detailed | 1 | 19.15 | 17.35 | 16.75 | 27.34 |
|  | 2 | 17.85 | 16.65 | 15.75 | 29.30 |
|  | 3 | 16.60 | 15.00 | 14.25 | 28.91 |

The finite bound removed 50.5% of eligible target pixels.
The horizon bound removed 41.9%. Against the full pass the
finite bound saved 4.6–14.2% of the median time. An earlier
two-way comparison of full and finite draws with 16 samples
per path found 7.1–13.0% under different load. Against the
horizon the difference ranged from 0.05 ms slower to
0.90 ms faster. The finite bound was faster in five of six runs.
The smaller area is repeatable. A timing advantage over the
horizon is uncertain. Neither area measures actual fragment
invocations.

A saturated GPU, a vertex-bound pass, an occluded scene and
fast paths for clearing an entire target can all change the
trade-off. Keep `reflection-window=auto` optional. Qualifying
the complete frame, input latency and pacing across physical
devices remains open.

The separate native T2 check used the same release executable
and camera path as D-1070. All four 320 by 180 captures matched.
Both SwiftShader runs exceeded 16.7 ms on all nine timed frames.
Mean and p95 were 3,525 / 9,144 ms before and 1,565 / 2,068 ms
after under different concurrent loads. This control does
not exercise the WebGL change.

## Off-screen water (D-1072)

Use the [receiver oracle](../knowledge/algorithms/receiver-visibility.md#oracle)
and [D-1072](decisions.md#d-1072--cull-empty-planar-receivers-before-draw-submission).
Replay the 58 camera poses in the S6 graded receipt in order.
Use the same Chromium scene, frozen walkers and lighting, paired
height filter and varied masonry. Switch between D-1071 and
D-1071 with the mesh visibility refinement, alternating which
draws first. Force a fresh sample request per pose on both paths.
The live option remains `reflection-window=auto`. The separate
`--bridge-window` control disables rejection to exercise even
the zero-area scissor.

The renderer's sphere and a single box each accepted all 58
poses. The full projected scan found no surviving triangle at
positions 0 through 8. The early test found the same nine
empty views. In 720p and 1080p passes concurrent with the
native and workspace checks, all 116 image pairs had identical
RGBA bytes. Neither path changed the shadow settings, lighting
or water simulation. The count on a hidden frame remained at
the last actual update. A separate transition went from
position 37 to 0 and immediately back at the same clock phase,
without a forced refresh. Replace the old target with magenta
during the gap. The returning image matched the original after
one actual refresh and the next identical view reused it.

In these first two runs, removing the nine water draws saved
6,066 main-view triangles. It also removed 600 of 3,850 mirror
calls and 645,052 of 11,215,471 mirror triangles. All 49 views
with water retained identical main and reflected submissions.
At 720p, median duration across the 58 poses including readback
rose from 664.2 to 736.0 ms under contention. At 1080p it
fell from 1,169.1 to 1,085.5 ms. Use these runs to check
images and counts. Concurrent software renderers make the
times difficult to interpret.

For the next comparison, wait for both the native renderer
and the Rust tests to exit. Time the 58 poses at 720p with
light materials and at 1080p and 1440p with full materials.
The all-pose time includes the full image read. Separately
hold stations 0 and 37 fixed. Render the complete warmed scene
with a forced refresh request and one synchronising pixel
read. Alternate first draw, discard one warm-up pair and
retain eight pairs per station. The CPU test uses the same
58 frusta in eight consecutive sweeps per sample. Report the
median of twelve samples after two warm-ups. A visible receiver
pays for the extra test and the projected bounds.

All 174 image pairs matched byte for byte. The two lower
resolutions also reproduced their initial run hashes. All
three heights rejected the same nine positions, left shadow
submissions untouched and used one update on return. A separate
720p check of the return sequence passed in rain, night,
night with rain, sunset and sun, then reproduced the day image.
The oracle includes this preset check at 720p.

| Height | Full scan, µs | Any hit, µs | Mirror triangles before | After |
| ---: | ---: | ---: | ---: | ---: |
| 720 | 29.74 | 4.74 | 11,215,471 | 10,570,419 |
| 1080 | 28.77 | 4.53 | 11,215,471 | 10,570,419 |
| 1440 | 46.77 | 7.00 | 11,215,471 | 10,570,419 |

Each cell below gives D-1071 followed by D-1072 in milliseconds.
With 58 poses the nearest-rank p99 equals the worst sample.
The first baseline draw at station 0 was the worst at all
three heights. It may have incurred first-use work before the
new path ran at this pose. The difference in the worst times is a poor
estimate of a steady-state saving.

| Height | Median, ms | p95, ms | Worst, ms |
| ---: | ---: | ---: | ---: |
| 720 | 366.7 / 348.9 | 550.4 / 516.5 | 1,224.9 / 524.8 |
| 1080 | 598.3 / 586.2 | 847.0 / 726.7 | 1,432.9 / 789.5 |
| 1440 | 930.1 / 940.8 | 1,178.2 / 1,095.4 | 2,327.9 / 1,351.7 |

For the warm measurements, station 0 has no visible water
and station 37 sees the river from the bridge. Negative
changes mean less time with rejection enabled.

| Height | Station | Before, ms | After, ms | Change | Faster pairs of 8 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 720 | 0 | 307.7 | 295.2 | -4.0% | 5 |
| 720 | 37 | 296.2 | 300.8 | +1.6% | 4 |
| 1080 | 0 | 533.1 | 528.4 | -0.9% | 3 |
| 1080 | 37 | 518.0 | 490.5 | -5.3% | 6 |
| 1440 | 0 | 663.4 | 677.7 | +2.1% | 3 |
| 1440 | 37 | 600.8 | 577.0 | -3.9% | 6 |

The new test took 4.5–7.0 µs per view across a sweep.
It removed 15.6% of mirror draws and 5.8% of mirror triangles.
Geometry savings were repeatable. Frame time varied across
the tests. Even with the mirror absent at station 0,
the 1440p warm median rose by 2.1%. At station 37 both paths
drew identical geometry and the difference ranged from 5.3%
faster to 1.6% slower. Timing variation is substantial relative
to the observed changes. Retain the opt-in setting. These
software tests do not establish device frame pacing or input
latency at any tier.

The independent native T2 check used the same release binary
and camera path as D-1071. All four 320 by 180 captures matched.
Both SwiftShader runs exceeded 16.7 ms on all nine timed frames.
Mean and p95 were 1,565 / 2,068 ms before and 2,089 / 2,523 ms
after under concurrent load. This executable has no WebGL path.

## Early depth on the bridge (D-1073)

[D-1073](decisions.md#d-1073--test-early-depth-for-large-opaque-surfaces)
tests [early depth](../knowledge/algorithms/early-depth.md#oracle)
on an opaque road with 292 triangles. Keep the existing sky,
surface textures, shadows, geometry detail selector and bounded
reflection. Compare three paths in one browser session.

* Normal keeps the D-1072 opaque order.
* Colour moves the original colour draw immediately after the sky.
* Depth keeps the original colour order and draws the road first
  with colour writes disabled and a positive two-unit depth offset.
  Enable this experiment with `early-depth=auto`.

The source is shared by reference. In the first diagnostic at
720p, both a zero offset and two units preserved the displayed
bytes on the two deck headings. Use two units as a conservative
allowance for depth quantisation. Neither trial establishes a
portable precision margin. A separate WebGL
`ANY_SAMPLES_PASSED` query around each main draw before the
road found that 76 of 121 draws passed at least one sample on
return, dropping to 75 with early depth. On the outward view
the count fell from 27 of 29 to 25. One and two viaduct draws
respectively lost their last surviving sample. The renderer
still submitted all of those draws. These queries measure
visibility after testing, without counting shader invocations.

The browser oracle forces fresh reflections where water is
visible, compares displayed RGBA bytes, checks the updated
floating-point mirror rectangle and counts submitted geometry.
A separate shadow refresh on return compares the static map's
draws with early depth enabled and disabled. Reverting to day
must recover the original image hash.

The first run included concurrent native and Rust work during
the light sweep. A sparse set of camera poses at larger sizes
gave the same pairwise results on depth but changed the scene
history. At 1080p the ordinary draw at stations 31 and 37 used
one fewer detailed support than the original continuous run.
The same happened at station 31 at 1440p.
The difference of 2,688 triangles is exactly the difference
between a 3,812-triangle support and the 1,124-triangle level.
The [detail selector](../knowledge/algorithms/instance-detail.md)
uses per-camera hysteresis. Replay the full sequence in order
at every size when comparing against earlier route captures.

The repeat started after the native and workspace tests exited.
Use the S6 graded receipt, frozen walkers and the two sun presets
in headless Chromium with SwiftShader. At each resolution the
58 ordinary views matched D-1072 in image hashes and both
cameras' draw and triangle counts. The five further comparisons
cover the return heading, outward heading, a post, the foot of
the support and low sun. The outward heading also occurs at
station 31.

Across these 189 comparisons the depth path preserved every
displayed byte and every component of all 162 updated mirror
rectangles. The oracle checked the actual bound target before
readback. The colour reorder changed 488 pixels across 136
comparisons, with at most 19 in a single image. The depth
path added 56 main and 52 reflected draws per resolution.
Overall that adds 324 draws to 24,012 and 94,608 triangles
to 77,941,178 across the two colour passes. The forced
shadow refresh stayed at 95 draws and 467,842 triangles
at each size. All day restores matched.

For the warm measurements, discard the first triplet, then
cycle all six permutations of the three methods. Time a
render and a blocking one-pixel read, with a fresh reflection
whenever visible. The table gives medians. A win means lower
depth time than normal time within one permutation. The last
column shows the earlier run for context. The first run had
different load and the shorter route at the two larger sizes.

| Height | View | Normal, ms | Colour, ms | Depth, ms | Depth change | Wins | First run change |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 720 | Courtyard | 295.4 | 349.0 | 299.3 | +1.3% | 2/6 | +6.1% |
| 720 | Return | 529.7 | 524.3 | 541.4 | +2.2% | 3/6 | +17.1% |
| 720 | Outward | 383.5 | 380.4 | 378.9 | −1.2% | 2/6 | −10.3% |
| 1080 | Courtyard | 531.3 | 527.3 | 540.2 | +1.7% | 2/6 | +2.7% |
| 1080 | Return | 784.3 | 787.5 | 759.3 | −3.2% | 3/6 | +9.3% |
| 1080 | Outward | 605.1 | 625.0 | 592.4 | −2.1% | 4/6 | −1.6% |
| 1440 | Courtyard | 630.4 | 622.5 | 622.2 | −1.3% | 4/6 | −1.1% |
| 1440 | Return | 781.0 | 778.3 | 788.8 | +1.0% | 2/6 | +1.0% |
| 1440 | Outward | 700.9 | 708.2 | 695.2 | −0.8% | 2/6 | +3.4% |

The repeat missed the 5% goal in every case. The largest
decrease was 3.2% and the largest increase was 2.2%. Keep
the ordinary order by default. This is a local adaptation of
selective depth submission. The comparison used the existing
Osage WebGL renderer throughout. It provides no cross-engine
ranking or evidence of improved input latency and frame pacing
on physical devices.

The independent native control reused the D-1072 T2 release
executable and camera path. All four 320 by 180 captures matched.
Both SwiftShader runs exceeded 16.7 ms on all nine timed frames.
Mean and p95 were 2,089 / 2,523 ms before and 2,216 / 4,293 ms
after under concurrent load. The native executable does not
exercise the WebGL change.

## Filtering small triangles in a reflection (D-1074)

21 December 2026. Start with the [sample grid comparison](decisions.md#d-1074--filter-triangles-between-samples-in-a-secondary-view).
Use the same 640 × 360 single-sample mirror and 20,143-triangle
tree as [D-1029](#geometry-in-the-river-reflection-d-1029).

An initial test with floating-point floor and a branch at
each sample boundary preserved the mirror and display at six
viewpoints. On the return heading, 402,504 reflected triangles
fell to 166,970 using the two axes and 160,536 using four
directions. The latter took 14.7–14.9 ms to select on two
warm calls while other checks ran. At station 57 it inspected
three trees for 4.6–5.5 ms without saving a triangle. At
station 43 it spent 24.8–26.0 ms.

Keep the same guarded GeometryFX test and additional directions.
Compare using two integer truncations on positively shifted
coordinates to identify boundary crossings with fewer branches.
Adapt the D-1029 projected sphere estimate as a cost gate.
On these six views, every sphere above 36 pixels in estimated
radius overflowed the index capacity. Try a threshold of one
quarter of the square root of the source triangle count, or
35.5 pixels here. This heuristic may skip potential savings.
The full source remains the fallback. Aim to halve the CPU
time at the return heading. Recheck the images and the ratio
of retained triangles before using the faster selector.

The first cost gate reduced the 57 selection to at most
0.1 ms. The two return selections still took 13.8 and
10.2 ms under load. Compare the same projected intervals
with branchless scalar comparisons and with pairs of
16-bit labels in one word. Use the [zero subword test](https://graphics.stanford.edu/~seander/bithacks.html#ZeroInWord)
only as a Boolean across the pair. Keep the sentinel for
uncertain boundaries. Require identical indices and order
on the same mesh and matrices, then recheck in the browser.

In the local JavaScript comparison, use the tree positions
and indices and the captured mirror matrices from 37 looking
towards 38, 31, 9, 38, 43, 0, 17, 25 and 57. Compare every
surviving index against the independent labels on those views.
Then time all 14 return placements without the density gate
or cache. Rotate the first variant each round and discard four
rounds. Over 32 rounds under concurrent load, four directions
took a median of 11.12 ms with scalar tests, 10.24 ms with
one integer difference per direction and 8.46 ms with paired
labels and an early exit after the axes. Always testing the
second pair took 9.15 ms. The two-axis versions took 8.53 and
6.33 ms with scalar and paired labels respectively. Indices
and order matched. The chosen implementation packs the labels
and retains the last projection, viewport dimensions, direction
choice and index buffer for each placement.

Run the [browser oracle](../knowledge/algorithms/sample-filter.md#oracle)
in software WebGL2 after the native and workspace tests exit.
Select `reflection-window=auto`, leave simplification disabled
and enable `reflection-samples=auto`. The control replaces the
filter with a direct draw in the same scene. Test two axes and
four directions against that control. Freeze walkers and
waves, request new reflections on each comparison and keep
the camera sequence in order. The three screen sizes share a
fixed 640 × 360 mirror.

The 58 recorded views plus five extra comparisons per resolution
gave 189 matching display images and 162 matching updated
mirror rectangles. Both filters matched the full source in
every component. The full path also matched the D-1073 hashes
and colour pass counts at every view. The extra comparisons
include a second sun direction. The forced shadow refresh
kept its 95 draws and 467,842 triangles. Both the unforced
reflection reuse and return to day passed.

| Method | Return tree triangles | Return mirror triangles | Route tree triangles | Route mirror triangles | Route index uploads, bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Full | 282,002 | 402,504 | 6,727,762 | 10,570,419 | 0 |
| Axes | 46,468 | 166,970 | 4,291,605 | 8,134,262 | 4,236,906 |
| Axes and diagonals | 40,034 | 160,536 | 3,775,821 | 7,618,478 | 5,130,516 |

Each route column covers the 58 stations only. The mirror
kept 3,250 draws and these counts at each resolution. On
return, the four directions removed 85.8% of the tree
triangles and 13.8% of the two-axis survivors, meeting both
geometry targets. Over the route they removed 27.9% of mirror
triangles. Main geometry stayed unchanged. Across both colour
passes this saves 13.1%, 12.9% and 12.8% at 720p, 1080p and
1440p respectively.

Count actual element buffer uploads after the initial scene
setup. With four directions 189 placements fit the budget
over the route, compared to 156 with two. This explains
the extra transfer cost even though fewer triangles reached
the renderer. Peak traffic with four directions was 360,336
bytes at station 41. The return heading used 240,204 bytes,
then zero on a forced refresh at the same projection. An
unforced repeat skipped the mirror. Fourteen placement buffers
can hold 676,788 bytes on each of host and device. The two
shared label arrays add 147,320 host bytes.

At stations 23 through 56, where at least one tree used
the filter, median four-direction CPU selection took
3.10–3.15 ms across the three runs. Maxima were 7.6, 7.9
and 8.7 ms respectively. The return heading took 6.4–6.7 ms,
under half the first diagnostic time with a different load.
Repeating the exact projection took 0.1–0.2 ms.

### Moving mirror measurements

Move the eye 1 cm along world X per triplet. Keep the same
camera for all three draws in a triplet. Discard the first
triplet, then rotate all six permutations twice. Force a fresh
mirror draw and finish with one blocking float read. Times
include selection and uploads. They exclude the main view.
Wins count triplets in which four directions beat full geometry.

| Height | View | Full, ms | Axes, ms | Four directions, ms | Change from full | Wins |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 720 | Return | 49.50 | 35.20 | 36.15 | −27.0% | 12/12 |
| 720 | Outward | 28.80 | 28.95 | 28.15 | −2.3% | 9/12 |
| 720 | Station 57 | 35.35 | 37.40 | 36.90 | +4.4% | 4/12 |
| 1080 | Return | 60.15 | 42.00 | 43.25 | −28.1% | 12/12 |
| 1080 | Outward | 46.30 | 47.65 | 44.85 | −3.1% | 10/12 |
| 1080 | Station 57 | 48.55 | 48.90 | 48.30 | −0.5% | 5/12 |
| 1440 | Return | 63.80 | 43.90 | 45.45 | −28.8% | 12/12 |
| 1440 | Outward | 38.70 | 38.10 | 37.85 | −2.2% | 9/12 |
| 1440 | Station 57 | 45.35 | 45.80 | 46.90 | +3.4% | 2/12 |

In a separate 720p check, pass those 13 eye positions on
each heading to the same full image comparison with the
heading's original quaternion. The 26 comparisons preserved
all display bytes and updated mirror components. Each
heading produced 13 different image hashes and 13 different
filtered triangle totals. This small translation test cannot
establish stability on a full turn or on a different device.

The four directions beat full geometry on every return pair,
but took 2.7–3.5% longer than the two-axis baseline there.
They used fewer triangles on the whole route and took less
time on the outward heading. No placement qualified at
station 57, where differences in both directions include
measurement noise and the cost of checking eligibility.
Keep both selectors available in the shared module and keep
`reflection-samples=auto` optional. Measure frame pacing,
latency, CPU contention and index bandwidth on actual devices
before enabling either path by default. These measurements
do not compare WebGL2 directly with the GeometryFX GPU implementation.

The independent native control reused the D-1073 T2 release
binary and camera path. All four 320 by 180 captures matched.
Both SwiftShader runs exceeded 16.7 ms on the nine timed
frames. Mean and p95 were 2,216 / 4,293 ms before and
2,256 / 6,689 ms after under concurrent load. This executable
does not exercise the secondary WebGL pass.

## Reusing sample lists in motion (D-1075)

21 December 2026. Use [D-1075](decisions.md#d-1075--reuse-filtered-indices-across-small-changes-of-view)
and the [sample filter](../knowledge/algorithms/sample-filter.md)
on the same graded bridge poses. At the return heading, advancing
1 cm along world X for 13 steps invalidated all 14 exact cache
entries on every step. A symmetric 0.05-pixel margin required 71
rebuilds and 2,120,598 bytes of index prefixes. Projecting each
step forward by 3.1 times its signed bounds, limited to 0.1
pixels in each direction, took 56 rebuilds and 1,151,784 bytes.
The exact baseline required 182 rebuilds and 3,143,706 bytes.
These first measurements replayed captured matrices without
rasterization.

All 14 directional lists rebuilt together on steps 1, 5, 9 and
13. This concentrates CPU and upload work. Compare the uniform
horizon with the [existing per-source scheduling principle](../knowledge/algorithms/sound-delay-lines.md)
and [frame update offsets](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/Engine/Engine/FAnimUpdateRateParameters?application_version=5.5).
Change the first prediction interval by placement, then return
to the common horizon. Every reuse must still pass the actual
projection test. Aim for at most four simultaneous rebuilds per
step after the first on the 14-tree return. Report the first
step separately and include it in total work. A list that
overflowed already uses the full source. Test keeping that
fallback briefly to avoid repeated failed compactions.

### Comparing reuse policies

On 21 December 2026 run the [motion check](../knowledge/algorithms/sample-motion.md#oracle)
in headless Chromium with SwiftShader on the Core i5-1335U.
Use 720p light and 1080p and 1440p full, a 640 × 360 reflection
and the same S6 manifest and receipt as D-1074. Use the same
reflection window, receiver test and four directions. Compare
against unfiltered tree geometry on all 58 recorded views.
For the following 47 views use independent histories for the
exact matrix key, symmetric margin and signed prediction.

* On each heading start from the recorded pose, add 1 cm to
  world X thirteen times, then subtract 1 cm five times. Keep
  the orientation fixed.
* Starting at the return eye, test the original orientation,
  four small yaw changes, two cuts of opposite sign and a reset.
  Repeat the original view at sunset. At the initial return
  also repeat the selection with unchanged matrices and check
  the static shadow draws.
* Force a fresh mirror for each comparison where water is
  visible. Compare every displayed byte and the bits of every
  updated floating-point mirror component. Check that the source
  is restored and that a separate cached draw skips this work.
* Count WebGL index uploads, including whole buffer allocation
  on first use. Time the scene callback that selects triangles
  before rendering. Separately time a warm mirror draw with a
  blocking one-pixel read, excluding display rendering. Discard
  the initial triplet and use all six orders twice on twelve
  successive 1 cm steps.

The first process received SIGTERM while running the last
size. Retain the completed 720p and 1080p reports. Restart
1440p alone with the same checks from the first view. Both
runs produced identical route data. The 315 views include
288 with a mirror draw. All 600 display comparisons and 573
updated mirror comparisons matched the corresponding full
geometry. Every main draw and the tested shadow draws matched.
The static repeat sent no new indices. All 174 recorded
station hashes and the restored day images matched D-1074.

Camera history matters when comparing different runs. After
crossing the bridge the 720p return has different column
profiles from starting directly there. Repeating the separate
D-1074 sequence without the crossing reproduced all 26 moving
display hashes and the corresponding full draw counts. At
720p and 1080p the new turns before sunset also changed one
column from 3,812 to 1,124 triangles relative to D-1074, even
with the filter off. Replaying the previous approach via the
post and foot poses restored the old sunset hash at 720p.
This is consistent with [detail hysteresis](../knowledge/algorithms/instance-detail.md)
in the direct view. Compare the filters within each sequence.

The 13 forward steps on each heading produced these totals.
The first movement counts. The starting pose has already
initialized the lists.

| Heading | Reuse | Upload calls | Index bytes | Tree triangles | All mirror triangles |
| --- | --- | ---: | ---: | ---: | ---: |
| Return | Exact | 182 | 3,143,706 | 523,951 | 2,090,477 |
| Return | Symmetric | 71 | 2,120,598 | 831,867 | 2,398,393 |
| Return | Signed | 56 | 1,128,300 | 617,763 | 2,184,289 |
| Outward | Exact | 41 | 1,682,262 | 1,549,386 | 2,235,955 |
| Outward | Symmetric | 31 | 1,341,768 | 1,694,067 | 2,380,636 |
| Outward | Signed | 35 | 1,505,082 | 1,560,798 | 2,247,367 |

The signed interval saved 64.1% of return index bytes while
adding 4.5% to total mirror triangles. All 14 lists still
rebuilt on the first step, moving 263,754 bytes against
241,272 for the exact key. The next twelve steps repeated
4, 4, 3, 3 uploads. No extra GPU buffer is required per
placement. The five reverse steps took 17 uploads and
352,560 bytes against 70 and 1,212,714 for the exact key.
Across the eight turns and resets the saving was 21.7% in
bytes at a cost of 3.5% in mirror triangles.

At the outward eye the signed version saved only 10.5% of
bytes for 0.5% more mirror triangles. The symmetric version
moved fewer bytes there, at a higher triangle cost. On the
58 recorded jumps the signed version still transferred
5,130,516 bytes. It selected exactly the same total mirror
triangles at each station as D-1074. Small continuous motion
is the case where reuse helps.

### Cost in software

Selection totals in milliseconds over the thirteen steps,
including the first. Peaks compare exact and signed in
that order. The change compares signed to exact.

| Height | Heading | Exact | Symmetric | Signed | Change | Peak ms |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 720 | Return | 86.2 | 47.7 | 30.0 | −65.2% | 8.3 / 6.6 |
| 720 | Outward | 37.3 | 28.2 | 29.0 | −22.3% | 3.6 / 3.1 |
| 1080 | Return | 75.4 | 48.1 | 27.2 | −63.9% | 7.4 / 6.2 |
| 1080 | Outward | 32.5 | 26.3 | 28.4 | −12.6% | 3.1 / 2.9 |
| 1440 | Return | 92.1 | 48.8 | 31.3 | −66.0% | 8.2 / 7.1 |
| 1440 | Outward | 34.6 | 27.5 | 29.9 | −13.6% | 3.7 / 3.2 |

Median milliseconds for the warm mirror alone. Wins count
steps where the signed method was faster than the exact key.

| Height | Heading | Exact | Symmetric | Signed | Change | Wins |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 720 | Return | 34.80 | 33.55 | 31.25 | −10.2% | 12/12 |
| 720 | Outward | 29.30 | 29.45 | 27.85 | −4.9% | 9/12 |
| 720 | Station 57 | 44.10 | 43.05 | 40.75 | −7.6% | 10/12 |
| 1080 | Return | 45.45 | 44.50 | 41.15 | −9.5% | 9/12 |
| 1080 | Outward | 28.30 | 30.50 | 26.65 | −5.8% | 6/12 |
| 1080 | Station 57 | 43.60 | 44.55 | 42.50 | −2.5% | 8/12 |
| 1440 | Return | 49.20 | 48.25 | 46.45 | −5.6% | 9/12 |
| 1440 | Outward | 41.25 | 41.85 | 42.60 | +3.3% | 6/12 |
| 1440 | Station 57 | 51.55 | 51.55 | 53.35 | +3.5% | 6/12 |

The return meets the selection, transfer and triangle targets.
The signed method won 30 of 36 paired mirror timings there.
The outward result includes a 3.3% slowdown at 1440p. At
station 57 no tree qualifies, yet the medians moved from
7.6% faster to 3.5% slower. That control shows how variable
these software timings are under load. This compares CPU
selection policies within the four-direction filter. It does
not establish which filter is fastest on a physical GPU.

Keep `reflection-samples=motion` optional. The ordinary path
is unchanged and `reflection-samples=auto` retains exact matrix
reuse. Test full frames, input delay, larger movements and
other rasterizers before changing defaults.

The unchanged T2 native binary and route produced the same
four 320 × 180 captures in the preceding and current SwiftShader
runs. Mean and p95 on nine timed frames moved from 2,256 /
6,689 ms to 1,404 / 3,149 ms under different loads. Nine and
eight frames respectively exceeded 16.7 ms. The native
control does not exercise this browser change.

## Reconstructing a moving view (D-1076)

21 December 2026. Compare [spatial filters](../knowledge/algorithms/spatial-resolve.md)
on the same main view, following [D-1076](decisions.md#d-1076--reconstruct-a-reduced-moving-view-on-a-fixed-canvas).
Use the S6 graded manifest `6a9de9a9…` and receipt `87ac026a…`,
Chromium WebGL2 on SwiftShader, the Core i5-1335U, four MSAA
samples and a 640 × 360 reflection. Keep the receiver test on.
Use light for 720p and full at both larger sizes.

Draw the return view followed by four 1 cm steps along world
X, the outward view, the post, its foot and sunset. For each
pose render the full-size reference and draw the original
scene at 65% of each dimension on the same canvas. Copy the
small display image once. Apply all five methods to that
texture. The first two directions also compare every source
byte with the ordinary resized canvas. Recheck the day image,
viewport, statistics and mirror refreshes.

All six resized sources matched. The moving pass used one
additional draw. All 27 outputs from the integrated method
matched the separate bounded filter. The day hashes matched
the previous run at all sizes. On a diagonal, impulse,
constant and ramp the scalar four-coefficient reference
agreed to the byte for all five methods, including after a
nested render target at pixel ratio 1.25.

The following values pool RGB squared errors over nine views,
then take the square root in display bytes. The column for
edges uses pixels where a channel differs from the preceding
row or column by at least 24 in the reference. The motion
column compares changes in the first five frames with the
corresponding changes in the reference. It includes sampling
error and any change of detail from the smaller viewport.
Count a pixel as outside if a channel exceeds the range of
the four nearest reduced texels by more than one byte.
The last column times the filter alone with a blocking pixel
read, using the median of ten trials with rotating order.

| Height | Filter | RMS | Edges | Motion | Outside | Filter ms |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 720 | Bilinear | 4.452 | 17.286 | 3.174 | 0 | 13.00 |
| 720 | Centre | 4.438 | 17.268 | 3.171 | 0 | 13.50 |
| 720 | Five reads | 4.336 | 16.822 | 3.203 | 149,036 | 22.15 |
| 720 | Nine reads | 4.337 | 16.841 | 3.200 | 135,638 | 33.15 |
| 720 | Bounded | 4.308 | 16.800 | 3.153 | 0 | 29.00 |
| 1080 | Bilinear | 4.142 | 18.137 | 3.043 | 0 | 27.35 |
| 1080 | Centre | 4.132 | 18.124 | 3.035 | 0 | 29.90 |
| 1080 | Five reads | 4.029 | 17.620 | 3.022 | 280,163 | 56.70 |
| 1080 | Nine reads | 4.031 | 17.646 | 3.021 | 254,332 | 78.75 |
| 1080 | Bounded | 4.008 | 17.619 | 2.976 | 0 | 68.10 |
| 1440 | Bilinear | 3.929 | 18.545 | 2.929 | 0 | 26.85 |
| 1440 | Centre | 3.915 | 18.508 | 2.922 | 0 | 31.30 |
| 1440 | Five reads | 3.832 | 18.099 | 2.899 | 434,516 | 62.75 |
| 1440 | Nine reads | 3.833 | 18.119 | 2.898 | 394,104 | 92.30 |
| 1440 | Bounded | 3.812 | 18.085 | 2.852 | 0 | 74.60 |

The bounded kernel reduced RMS error against bilinear by
3.24%, 3.23% and 2.98%. The last result missed 3%. It reduced
error against nine reads by 0.56–0.67% and filter time by
12.5–19.2%. Five reads cost less with slight overshoot on
thin shapes. The largest excursion was 32 bytes. The central
pair alone changed little against bilinear.

Time complete scene draws with the return camera moving 1 cm
per frame. Use full, bounded and resized in forward and reverse
blocks. Separate the first draw of each block and use the next
four. Include the mirror, copy where applicable and a blocking
one-pixel read. Exclude simulation, browser composition and
physical display. Values below are medians of eight warm
draws in milliseconds.

| Output | Reduced | Copy storage | Full | Bounded | Resized | Against full | Against resized |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1280 × 720 | 832 × 468 | 1.49 MiB | 606.55 | 515.55 | 456.35 | −15.0% | +13.0% |
| 1920 × 1080 | 1248 × 702 | 3.34 MiB | 816.75 | 611.95 | 523.85 | −25.1% | +16.8% |
| 2560 × 1440 | 1664 × 936 | 5.94 MiB | 766.75 | 555.15 | 472.20 | −27.6% | +17.6% |

All 24 bounded draws beat their full-size counterparts. The
existing reduced canvas was faster at every median. The six
first draws at each size include changes of allocation and
are too few to establish an improvement on transitions.
In a separate turn through the ordinary motion checkbox,
the original canvas changed from 717 × 420 to 466 × 273
and back. The bounded version kept 717 × 420 and copied
466 × 273 only during the turn. Both returned to the original
setting. The measured timings vary with system load.

Keep `walk-reconstruct=bounded` optional. It may be useful
when the cheaper resize leaves time for better contours.
It cannot recover fine windows missing from the source.
The first quality target remains open at 1440p. A comparison
with full EASU, other content, physical device pacing and
input latency remain open.

The T2 control used the same native binary and route as the
previous run. The four 320 × 180 captures matched. On nine
timed frames in software the mean and p95 shifted from
1,404 / 3,149 ms to 2,217 / 3,845 ms under load. All nine
exceeded 16.7 ms in the new run. The native binary does not
include this WebGL path.

## Distant foliage (D-1077)

The graded city bundle has a visual island but no island walk
surface or wall collider. Requiring both before allowing distant
detail left a row of solid crowns at the bridge. The
[shared geometry function](../knowledge/algorithms/indexed-replacement.md)
takes only two indexed meshes and a split. The fixture supplies
the split, the existing positions and its crown material. Select
`distant-trees=cards` to try it in the two solar conditions. The
walkable island retains its moving selection.

Run the shared tests and the [production browser check](../worlds/ville-paris/visit/route/check-distant-grove.mjs)
on the S6 graded manifest and replay receipt.

```sh
node --test crates/osage-hologram/web/indexed-replacement.test.mjs
python3 -B worlds/ville-paris/check-courtyard-motion.py . "$manifest" "$out" --bridge-grove "$receipt"
```

The test compares raw components and first-use indices against
meshoptimizer. It includes a position seam, different attribute
sets, discarded CPU storage and the 16-bit restart boundary. In
the browser hold the sky, masonry, cameras, sun and water fixed
within each comparison. Test the crossing in both directions and
the return in low sun. Force a fresh shadow map and reflection.
Under Chromium and SwiftShader at 720p, 1080p and 1440p all nine
packed frames matched their in-place card clones byte for byte.
All nine differed from the solid crowns. Each return used 123
main and 122 reflected draws. The opposite view used 31 and 30.
There was no additional draw. In both passes the 135 bank triangles
stayed and the 110 crowns fell from 10,120 to 660 triangles.
The original still cast the shadow once. The day frame matched
its starting hash at every resolution.

| Geometry | Attributed vertices | Index entries allocated | Stream and index bytes |
| --- | ---: | ---: | ---: |
| Original | 21,865 | 30,765 | 735,280 |
| Cloned card variant | 21,865 | 30,765 | 953,930 |
| Packed variant | 1,625 | 2,385 | 66,520 |

This saves 93.0% of the additional geometry against the card
clone. The solid original remains allocated. The three RGBA8
layers cost 1,048,572 bytes with mipmaps, plus a 4,096-byte
rank texture, shared when the bridge also uses cards. The
replacement therefore adds memory over solids alone. These
figures exclude temporary arrays and driver costs. A worker
prepares the projections. Until it finishes the original stays
visible. The existing synchronous raster fallback is still
possible if workers are unavailable.

Isolate the first eight of the 110 placements. Render both
representations and the 20,143-triangle source at each root in
the same low sun over black. Use 150, 300 and 600 metres and
two bearings, normal to the row and 35° away. Include nonblack
resolved edge samples. Report intersection over union of the
silhouettes and the sum of absolute RGB errors over the union
divided by three times the reference area. Each view has equal
weight.

| Height | Solid overlap | Card overlap | Solid RGB error | Card RGB error |
| ---: | ---: | ---: | ---: | ---: |
| 720 | 0.5990 | 0.7230 | 43.23 | 24.80 |
| 1080 | 0.5847 | 0.7634 | 45.99 | 25.60 |
| 1440 | 0.5673 | 0.7790 | 47.78 | 26.64 |

Colour improved in all 18 comparisons. Silhouette overlap
improved in 17. At 600 m and 35° in 720p it fell from 0.728
to 0.593 on a reference of only 297 pixels. The three planes
can look dense together. Keep the option experimental. The
draw and byte reductions do not establish lower frame time,
fragment cost, motion stability or performance on physical PCs.

## Filtered edges and screen rotation (D-1078)

The [depth view](../knowledge/algorithms/depth-views.md)
reconstructs colour from a premultiplied mip sample. A source
using alpha to coverage can instead store a fractional alpha and
a full colour in the single-sample capture. For example, dividing
0.2 by 0.25 would return 0.8. The new test reproduced the
incompatible capture. It did not establish a visible halo on the
existing city tree. Keep that category of source on its own
draw. In a two-state test it makes zero captures and keeps the
original mesh on both canvas types. A conventional hard cutoff
still produces a capture. The cost for a skipped object is its
original geometry at distance.

For the [sky field](../knowledge/algorithms/sky-visibility.md),
cover two three-column strips with an opaque canopy and leave
three empty columns between them. The unpadded map gave a half
visible sky at a fully covered edge. Extending one ring over
empty cells reduced it to zero. A 6 × 6 test of separate patches
checks diagonal contact and the lack of propagation. The extra
worker traversal reads at most eight neighbours per empty cell.
No new channel or GPU lookup is needed. A point between an
opaque foot and a gap can still have no exposed neighbour in
its footprint. The graded sky trial passed both presets with
mean absolute errors of 0.0178 and 0.0099 against reference
rays. These scene errors do not measure an improvement along
every possible boundary.

For the [paired material filter](../knowledge/algorithms/paired-height.md),
let S be the sum of the two outer products of UV derivatives.
With diagonal entries a and c and off-diagonal b, the squared
major length is (a + c + hypot(a − c, 2b)) / 2. Compare that
value, the original longer squared edge, and a 10% interpolation
from the edge toward the eigenvalue. Keep the 3:1 width limit,
taper, map contents and sample count. Use the same software
renderer, 45 analytic views per program and the lit oak of D-1067.

| Length estimate | 45° slow RMS | 45° fine RMS | Largest RMS increase over native | Mean change per 0.05° turn | Mean change per 0.001° turn |
| --- | ---: | ---: | ---: | ---: | ---: |
| Longer edge | 0.5568° | 0.9439° | 0.0888° | 1.5007 | 0.0623 |
| 10% interpolation | 0.5569° | 0.9439° | 0.0949° | 1.5108 | 0.0631 |
| Full ellipse | 0.5418° | 0.9494° | 0.0415° | 1.5170 | 0.0641 |

The full ellipse reduces the worst increase and keeps the
estimated axes invariant under roll. It loses agreement with
the native gradient sampler on lit wood. On the second pose of
the twelve larger turns, the worst mean / peak differences
were 0.675 / 12, 0.969 / 14 and 3.117 / 35 respectively. Only
the first two met the D-1067 limits. All three kept the seven
registered points to a peak change of five.

**The two-sided comparison fails for all three variants.**
At the first pose near 53.13° the mean difference was 1.750
and the peak was 36 against limits below 1 and at most 16.
The full ellipse also exceeded the limits at three other
orientations. The old filter and the partial correction
missed only the first pose near 53.13°. The native reference
itself changed by as much as 43 during that turn. Agreement
with it measures fidelity to that sampler. It cannot determine
absolute correctness. The smaller motion and fixed points
are separate stability measures.

Keep the existing shader and add the 45° slope views. The
[surface oracle](../knowledge/oracles/surface-budgets.md#metric-relief)
reports failures on both sides in `turnAgreement`, with the
original second-pose gate unchanged. A supersampled reference
and checks on physical GPUs remain open.

The separate T2 control used the same verified release binary and
camera path as D-1076, headless SwiftShader at 320 × 180. After
one interrupted run the repeat matched all four stored captures.
Under varying concurrent load the mean / p95 went from
2,217 / 3,845 ms to 3,796 / 6,915 ms. All nine timed frames in
each run exceeded 16.7 ms. The native executable excludes the
WebGL changes. This comparison checks image stability only.

## Directional foliage (D-1079)

The [shared foliage module](../knowledge/algorithms/foliage-views.md)
uses one rotating surface and twelve directions. The three
[D-1077](#distant-foliage-d-1077) fixed planes are the baseline.
The alternative uses the same opaque bank prefix, 110 transforms,
sun, shadow sources and mirror. Select `distant-trees=directional`
in the two solar presets on the distant bank. The worker keeps
the source geometry available during preparation. The comparison
uses the S6 manifest `6a9de9a9…` and receipt `87ac026a…` in
SwiftShader. All three 720p baseline images matched the previous
crossed-plane captures byte for byte.

### Silhouettes and colour

Use eight full models of 20,143 triangles each as reference. At
each of 150, 300 and 600 m compare broadside and 35° oblique.
Read an opaque black and white background pair for each rendering.
Covered samples are independent of background. One minus the
normalised red difference estimates coverage. Require the green
and blue differences to agree within two code values. Divide the
sum of pixelwise minima by the sum of maxima for fractional IoU.
This differs from the earlier binary mask. Sum absolute RGB8
differences over both silhouettes on black and divide by three
times the count of touched reference pixels. Stray pixels outside
the model incur a penalty. All candidates share the denominator.

| Display height | Crossed IoU / RGB | Nearest | Hard cutoff | No lean fit | Directional |
| --- | ---: | ---: | ---: | ---: | ---: |
| 720 | 0.7148 / 24.78 | 0.7931 / 19.10 | 0.7304 / 22.18 | 0.7774 / 20.25 | 0.7907 / 19.11 |
| 1080 | 0.7382 / 25.57 | 0.8055 / 20.07 | 0.7643 / 22.39 | 0.7898 / 21.18 | 0.8050 / 19.98 |
| 1440 | 0.7452 / 26.63 | 0.8154 / 20.76 | 0.7778 / 23.09 | 0.8026 / 21.73 | 0.8157 / 20.61 |

Both metrics improved over the fixed planes in all 18 views. The
600 m oblique view at 720p went from 0.6208 to 0.7502 IoU. Nearest
heading alone matched or slightly exceeded the interpolated result
in some stills. The main advantage of interpolation was in motion.

### Camera motion

At 720p isolate one reference tree and one substitute. For each
step measure the L1 change in their signed coverage difference,
divided by the mean reference coverage area of the two frames.
This measures changes in the error relative to a moving reference,
including sampling of the reference itself. Test eight steps of
0.25° centred on 0°, 7.5° and 15° at each distance. Separately
translate both eye and target by a quarter pixel at a time at the
15° boundary. Each row gives the worst single step of that motion
at that distance. The oracle checks each distance separately.

| Motion | Distance | Fixed planes | Nearest | Interpolated |
| --- | ---: | ---: | ---: | ---: |
| Turn | 150 m | 0.0958 | 0.3560 | 0.0887 |
| Turn | 300 m | 0.0936 | 0.2538 | 0.0860 |
| Turn | 600 m | 0.0933 | 0.1570 | 0.0838 |
| Lateral | 150 m | 0.2703 | 0.4423 | 0.2375 |
| Lateral | 300 m | 0.3549 | 0.3762 | 0.2995 |
| Lateral | 600 m | 0.4648 | 0.3984 | 0.3828 |

The mean over 72 angular steps fell from 0.0687 to 0.0650.
Eight of nine individual turn peaks fell. **At 300 m around
7.5° the peak rose from 0.0813 to 0.0860.** The 24 lateral
steps averaged 0.3336 and 0.2840. These are measurements of
one model at low elevation. The single-sample mirror still
uses the hard cutoff. Its draws and coverage mode are checked
but an isolated mirror quality comparison remains open.

### Resources and limits

The colour mesh, including the bank prefix, used 37,890 bytes
against 66,520. The trees contributed 220 triangles against 660
in each of the main and mirror views. The bank drew once per
view, the original geometry once per shadow refresh. The
mipmapped RGBA8 array uses 1,048,560 bytes against 1,048,572
and drops the extra rank texture. The directional shader takes
two filtered samples. The standalone 10,000-placement test
checks 40,000 vertices, 20,000 triangles, 16-bit indices and
2,040,000 bytes of geometry. It does not render this many trees.
Selecting the final index width before filling the standalone batch
also avoids a temporary 240,000-byte array at that count. At 16,384
placements the index width doubles to avoid primitive restart.

For a diagnostic repeat of the bake in the browser, three paired
measurements in milliseconds were 83.6 / 92.8, 83.1 / 93.4 and
62.3 / 74.8 for crossed / directional. These include the crossed
resource setup, run sequentially on the page and exclude uploads.
They are separate from live worker latency and steady frame time.
A second run reproduced all saved directional images and scores.

Keep this optional. Check more species, overhead views, mirror
quality and frame times on the target hardware before changing
defaults. The separate native T2 check used the same executable
and matched all four captures. It cannot measure a browser shader.

Two tests of [reflection detail](../knowledge/algorithms/reflection-detail.md)
failed before the corresponding guards. A hashed or transmissive
surface could be simplified despite the opaque input contract.
An exception in a render callback could undo a new geometry
installed by its owner. The six tests now pass, including the
restoration of other borrowed meshes. The [surface stream](../knowledge/algorithms/surface-stream.md)
test lowers the growth limit before uploading a delivered packet,
then lowers it between the colour and relief planes of a compatible
pair. The first packet is released. The second completes on the
same worker and the 128-square pair stays resident at a later
64-square growth limit.

## Mean slope and texture grants (D-1080)

The [relief comparison](../knowledge/oracles/surface-budgets.md#metric-relief)
now measures the normal of the integrated slope as well as the
normal at the pixel centre. Each sinusoid contributes its centre
slope times the two sinc factors for its projected cycles per pixel.
The pixel footprint is affine on these orthographic test planes.
A 512 × 512 midpoint sum for five waves, including a reflected
direction and a negative lobe, agreed within 0.000002. The chart
itself only reaches 0.109 cycles per pixel along one edge.

The same 360 normal readbacks from eight programs supply both
metrics. Each row pools squared angles over the same nine slow or
six fine views. The final row pools all 45 views per program.
Values are RMS angular error in degrees on SwiftShader.

| Roll | Band | Native centre | Paired centre | Native mean slope | Paired mean slope |
| --- | --- | ---: | ---: | ---: | ---: |
| 0° | Slow | 0.6221 | 0.5415 | 0.6149 | 0.5360 |
| 0° | Fine | 0.9460 | 0.9506 | 0.8773 | 0.8806 |
| 23° | Slow | 0.5735 | 0.5475 | 0.5665 | 0.5420 |
| 23° | Fine | 0.9466 | 0.9497 | 0.8774 | 0.8798 |
| 45° | Slow | 0.5545 | 0.5568 | 0.5480 | 0.5508 |
| 45° | Fine | 0.9439 | 0.9439 | 0.8749 | 0.8749 |
| All | Both | 0.7498 | 0.7349 | 0.7122 | 0.6968 |

The paired filter had lower mean-slope error in 14 of 45 views,
equal error in 15 and higher error in 16. The largest reduction
was 0.5454° on the frontal 2.5 m view. The largest increase was
0.0890° on the frontal 1 m view with 45° roll. On lit oak the
first pose near 53.13° still exceeded the two-sided limits with
a mean channel difference of 1.750 and peak 36. Keep the existing
filter and this separate failure report. The analytic slope
comparison does not measure gloss or nonlinear lighting.

### Visible surface allocations

Check the [allocator](../knowledge/algorithms/surface-budget.md)
with projected widths (401, 200, 200), (511, 201, 57), (130, 170,
208) and (40, 70, 100). Enumerate legal widths including zero for
each finish. Independently sum six bytes per texel down to 1 × 1,
including overlap with the next smaller chain of the largest
resident texture when it can be refined. Probe each distinct total
and one byte below each positive total. Across 170 ceilings the
settled plans kept as many visible bases as possible. Whenever
all three fit, they also matched the smallest worst ratio of
projected width to granted resolution in those assignments.

For the first group the result at 720,887 bytes was (128, 128,
128). At 720,888 bytes the result became (256, 64, 64), with
589,818 resident bytes and 131,070 reserved. The worst ratio
fell from 3.133 to 3.125 while two finishes lost half their
linear resolution. Visible quality per material is not monotonic
in the budget. The comparison covers settled plans with no
outstanding failures or other users. It makes no claim about
a moving view, frame latency or the cost of driver allocations.

### Expiry after an offscreen reduction

The [surface stream](../knowledge/algorithms/surface-stream.md)
counts consecutive missing submissions independently of requests
for less detail. Publishing a smaller map restarts the latter
counter. When another material kept changing demand, this could
extend the first material's lifetime. In a seven-update hold test
the old path still had a 64-square pair on the seventh missing
request. Use the existing absence count to end the hold even
during motion. Keep the two-frame demand filter and priorities.

With one finish falling from 128 to 64 and a second alternating
between 120 and 121 pixels, compare the cost of returning at
updates 7 through 11. The following counts are nominal texture
uploads recorded by the test harness. A pair is 32,766 bytes
across two uploads. A packed base is 21,844 bytes in one upload.

| Return | Previous pair | Current pair | Previous packed | Current packed |
| --- | ---: | ---: | ---: | ---: |
| 7 | 0 | 0 | 0 | 0 |
| 8 or 9 | 0 | 2 | 0 | 1 |
| 10 | 0 | 2 | 1 | 1 |
| 11 | 2 | 2 | 1 | 1 |

This recovers memory on schedule at the cost of a new base
generation on some early returns. Across both layouts, fixed
and changing neighbours and two initial resolutions, all eight
cases regenerated the same mip bytes from the same recipe.
A second user submitting on update seven retained the published
maps with no upload and restarted the hold for both users.

For [instance detail](../knowledge/algorithms/instance-detail.md)
check projected segments from box corners in wide and tall views.
The test exercises all three profiles, with and without camera
history. Four separate local mutations each failed the new check.
They removed local scale, parent scale or the off-axis term, or
chose the smaller focal length. The production selector is unchanged.

## Shared edges in foliage projections (D-1081)

Split a rectangular opaque panel along either diagonal. Reverse
the winding of either triangle independently. On the first view,
the two-texel guard must be transparent and the entire interior
must remain opaque. With one diagonal and the split (0,1,2) and
(3,1,2), the previous rasteriser left 34 partial texels in the
128-square directional view and 65 in the 256-square crossed
view. The lowest alpha was 128 out of 255 in both.

For a third barycentric weight within one machine epsilon of zero,
compute the oriented edge relative to the sample and divide by
the signed triangle area. Test its sign without padding the edge.
Only the uncertain case needs another determinant and division.
All 16 layout, diagonal and winding combinations now have the
expected coverage. The packed access model retained its atlas
hash `47ed9633…`, 110 replaced trees and 17 levels.

This is a regression for two triangles sharing an edge. It does
not certify arbitrary ill-conditioned geometry or order-independent
interpolation for coplanar faces with different colours. The
first two weights and the existing depth tie rule are unchanged.

## Shared shadow layers and direct quad generation (D-1082)

Repeat the D-1077 and D-1079 commands. The original source
remains the caster in both colour options. With the earlier
single-batch adapter, enabling A then B and withdrawing A then
B left masks 1073741825, 1073741825, 1, 1073741825. The third
step lost B's caster and the last retained an unused bit.
[Shared ownership](../knowledge/algorithms/shadow-replacement.md)
keeps the third mask at 1073741825 and restores 1 on final removal.
The tests also cover the opposite order, other bits, default
view fallback and two independent lights. No new map update is
requested. The scope is a fixed non-variance shadow camera.

[Direct generation](../knowledge/algorithms/indexed-replacement.md)
uses the same first-use order as the general packer. Use
`node crates/osage-hologram/web/bench-foliage-views.mjs`,
optionally passing a saved D-1079 `foliage-views.mjs` with
its sibling imports. The synthetic source retains 405 indices
referencing 305 distinct, nonconsecutive vertices. Compare
every attribute, the index array and the expanded bounds
before timing. Node 26.12.0, four warm-ups and 20 alternating
timed calls per method and count. The table shows medians
excluding disposal.

| Trees | Index bits | Final bytes | Generic allocations | Direct allocations | Generic ms | Direct ms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 110 | 16 | 37,890 | 64,590 | 39,510 | 0.999 | 1.063 |
| 10,000 | 16 | 2,055,450 | 4,337,070 | 2,057,070 | 34.030 | 20.339 |
| 16,307 | 16 | 3,342,078 | 7,061,694 | 3,343,698 | 54.492 | 31.344 |
| 16,308 | 32 | 3,538,788 | 6,865,620 | 3,540,408 | 50.215 | 30.152 |

Allocation columns sum the typed arrays for geometry. Count the
standalone tail and temporary remap for the generic path. At
32 bits the remap itself becomes the final index. The direct
path reserves 1,620 scratch bytes for the prefix. Both sums
exclude the atlas, JS objects, maps and driver storage. Neither
is a measurement of peak memory. At 110 trees the direct median
was slightly slower. These timings only cover preparation.

Across 720, 1080 and 1440 lines, all six saved PNGs, all three
score files and all colour hashes matched the D-1079 run. The
nine paired views retained their main, mirror and shadow draw
and triangle counts. The original camera, access restrictions
and opt-in settings remain in force.

## Single-sample foliage in a reflected view (D-1083)

`--bridge-foliage` adds `reflection-scores.json` on the first
run. Look up towards one tree from below with a vertical direction
component of −0.04 from centre to eye before normalisation.
Measure an 80-square crop of a 640 by 360 projection in a
single-sample half-float target. Read black and white backgrounds
to recover the silhouette. Average the detailed geometry over
4 by 4 finer samples for each test pixel. Use a constant
projection at both sample counts. The reference has finite
sampling error, particularly at 600 m.

Use headings 0, 7.5, 15 and 67.5 degrees relative to the tree.
Offset the crop from −0.5 through +0.5 pixel in quarter-pixel
steps. At each pose require binary masks nested by threshold.
Require a strict decrease in total passing area and an exact
match between a half threshold and the unmodified shader.
For each distance average overlap, absolute relative area
error and linear RGB error over 20 poses. The last column
takes the largest change of signed coverage residual over
the 16 motion steps, divided by mean reference area for the pair.

| Metres | Threshold | IoU | Area error | RGB error | Peak change |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 150 | 0.3750 | 0.6717 | 19.66% | 0.02049 | 0.2015 |
| 150 | 0.4375 | 0.6753 | 10.79% | 0.01987 | 0.2119 |
| 150 | 0.5000 | 0.6631 | 1.44% | 0.01985 | 0.2214 |
| 150 | 0.5625 | 0.6418 | 12.08% | 0.01992 | 0.2224 |
| 300 | 0.3750 | 0.6349 | 18.11% | 0.01864 | 0.3084 |
| 300 | 0.4375 | 0.6298 | 3.87% | 0.01757 | 0.3786 |
| 300 | 0.5000 | 0.5781 | 14.58% | 0.01826 | 0.3052 |
| 300 | 0.5625 | 0.5177 | 30.57% | 0.01883 | 0.2785 |
| 600 | 0.3750 | 0.5349 | 6.16% | 0.01785 | 0.4368 |
| 600 | 0.4375 | 0.5056 | 20.02% | 0.01793 | 0.5116 |
| 600 | 0.5000 | 0.4098 | 43.61% | 0.01850 | 0.4706 |
| 600 | 0.5625 | 0.3323 | 58.04% | 0.02013 | 0.3837 |

The mean reference areas were 166.36, 41.63 and 10.73 pixels.
At 600 m the current shader loses 43.61% of the projected area.
The lowest threshold reduces this loss, but overshoots at
150 and 300 m. No constant passed the combined criterion.
Keep the half threshold. These isolated samples precede water
distortion, reflection weighting and tone mapping. Both runs
gave identical scores. The D-1079 camera and motion outputs
remained identical as well.

## Stone colour and the half-block stagger (D-1084 to D-1087)

Run the [D-1068 wall test](../knowledge/oracles/surface-budgets.md#long-walls)
and `node crates/osage-procedural/web/bench-masonry-palette.mjs`.
The original mapping preserves the same eight source rows
in a single source column for every output column. A lower
correlation at a distance of eight stones can miss this pattern.

The [shared finish](../knowledge/algorithms/surface-masonry.md)
now accepts `{palette:'cross'}` as a fixed authoring option.
The default `classic` retains all previous assignments. The two
variants share textures, joint positions, roughness, height,
the derivative fade and the original 20 bytes of uniforms.
The crossed mode uses additional integer operations on the
same three lattice results. Different presets use distinct
shader keys and no additional texture lookup.

### From grid lines to a running bond

Use a separate shader readback of source addresses and check
each 8 by 8 group for all 64 entries. In the 128 groups across
the four reference walls the classic mapping retained 1,024
intact columns. Folding the upper bits into the lower bits
between two odd products removed those columns but retained
28 intact rows and 36 intact grid diagonals. The first crossed
mapping had no intact lines. It mixed all eight coordinates
along both axes and at least six along both grid diagonals.

Each odd course starts half a block to the left. The two
diagonals through the actual centres visit column offsets
`ceil(row / 2)` and `-floor(row / 2)`. On the descending
diagonal of a group with zero translation, the first mapping
visits source columns 6, 7, 6, 7, 6, 7, 6, 7. Both directions
must be tested along with the grid axes and grid diagonals.

Hold the two-table construction fixed. Enumerate 5,040
permutations per table after removing a constant output XOR.
Check all 64 translations of both kinds of diagonals. After
excluding tables with fewer than four distinct coordinates
per line, 976 pairs still form complete palettes. None reaches
six on both grid diagonals while retaining four on the shifted
ones. Maximise the weaker half-block result, then the total
number of distinct coordinates over the tested lines. Break
ties by enumeration order. The selected columns use
`[0,4,1,5,2,6,3,7]` and rows use `[0,6,3,5,7,1,4,2]`.
This search sees no room colours. Shifts of two packed
constants keep the same shader operation count as D-1085.

### Rendered walls

The two storage layouts and both budgets agree. Measure
Pearson correlation on the linear red codes from the D-1068
stone centres. Report the maximum over 134 local pairs per
wall at the specified offsets. The pooled column reports the
largest absolute correlation at one horizontal or vertical
repeat over the four entire walls.

| Mapping | Room 127 surface 0 | 127 surface 1 | 128 surface 0 | 4294967295 surface 47 | Pooled |
| --- | ---: | ---: | ---: | ---: | ---: |
| Independent | 0.446 | 0.387 | 0.354 | 0.456 | 0.135 |
| Classic | 0.391 | 0.465 | 0.500 | 0.550 | 0.159 |
| Single fold | 0.377 | 0.567 | 0.400 | 0.296 | 0.147 |
| First crossed tables | 0.438 | 0.398 | 0.459 | 0.396 | 0.166 |
| Cross, stagger checked | 0.452 | 0.568 | 0.593 | 0.426 | 0.152 |

The final tables reduce the maximum pooled score relative to
classic but increase the worst local score in three of the
four walls. The independent control retains its D-1068 group
colour drift. The crossed wall mean stayed within 0.001 code
of the original, with 96.8% to 108.1% of its contrast. Mortar
centres, the split draw and the distant view agreed exactly.
Maximum joint excess was five codes at the smaller budget
and seven at the larger. All 32 default bank captures matched.

Twelve alternating rounds of four lit draws at 320 by 180 with
one readback per round and program gave classic and crossed
medians per draw of 4.04 and 4.20 ms on light maps, 5.74 and
5.80 ms with detail. These are local SwiftShader times under
variable load. Real GPU cost and perceptual benefit remain open.

### Reserved rooms

Keep all tables fixed before testing rooms 1024 through 1279,
surface zero. For each of 256 rooms compare the same 134
group pairs by unshaded face tone alone. Count exact address
copies and repeated addresses at contacts across group
boundaries. There are 34,304 pairs and 205,056 contacts.
Each test includes at least one exact group repeat.

| Mapping | Median of room peaks | p95 of room peaks | Exact group copies | Repeated contacts |
| --- | ---: | ---: | ---: | ---: |
| Classic | 0.364 | 0.530 | 3 | 3,286 |
| First crossed tables | 0.344 | 0.493 | 4 | 3,148 |
| Cross, stagger checked | 0.350 | 0.520 | 1 | 3,179 |

These modest differences describe the discrete layout. They
exclude grain, material shading, filtering and the influence
of a stone's area on the image. Keep the existing mapping by
default. Select the alternate palette consistently for all
pieces of a finish and across hardware profiles.

## Foliage atlas budgets (D-1088 to D-1094)

Use the [D-1079](#directional-foliage-d-1079) mesh, coverage,
lit colour and motion references with the same S6 inputs and
SwiftShader. Repeat with `--bridge-foliage` and
`--bridge-foliage-budget` in separate directories. The six old
captures, four original score files, image hashes and pass counts
matched D-1083 exactly. The new `layouts-*.json` files retain all
controls. Each cell below gives mean fractional overlap and RGB8
error over the same six stills.

| Directions, side, filter | 720 | 1080 | 1440 |
| --- | ---: | ---: | ---: |
| 12 × 128 direct | .79067 / 19.108 | .80503 / 19.984 | .81570 / 20.609 |
| 12 × 64 box | .79066 / 19.088 | .80502 / 19.958 | .81424 / 20.604 |
| 12 × 64 direct | .79154 / 19.169 | .80484 / 20.024 | .81343 / 20.793 |
| 8 × 128 direct | .77535 / 19.809 | .78511 / 20.857 | .79212 / 21.676 |
| 8 × 64 box | .77538 / 19.785 | .78512 / 20.833 | .79119 / 21.662 |
| 8 × 64 direct | .77402 / 19.904 | .78258 / 21.022 | .78784 / 21.898 |

The two twelve-view reductions met the mean overlap loss under
.01 and colour increase at most 5% at all three heights. Box
lost some overlap on 11 of 18 stills. Its worst loss was .00586
at 1440 lines, 150 m, 35°, also its only colour regression
(+.079). Direct lost overlap on nine and increased colour error
on eleven, with losses of .01016 and +.561 in that same view.
All three eight-direction choices missed the overlap target.

### Movement and lighting controls

Peak change in the signed coverage residual at 720 lines
uses the D-1079 denominator. The extra turns are centred
on 22.5° and 180°. Each triple gives 150, 300 and 600 m.

| Layout | Original turns | Lateral moves | Extra turns |
| --- | --- | --- | --- |
| Three planes | .09584 / .09356 / .09334 | .27026 / .35489 / .46485 | .08681 / .08728 / .08693 |
| 12 × 128 | .08867 / .08601 / .08378 | .23750 / .29946 / .38282 | .08292 / .07963 / .09299 |
| 12 × 64 box | .08867 / .08609 / .08387 | .23744 / .29979 / .38300 | .08284 / .07946 / .09280 |
| 12 × 64 direct | .08865 / .08601 / .07831 | .23570 / .31022 / .39472 | .08330 / .08094 / .09052 |
| 8 × 128 | .08680 / .08609 / .07841 | .23806 / .30996 / .44159 | .08214 / .08098 / .09290 |

Both reduced twelve-view choices keep the original two motion
families below three planes with at most a 5% peak increase
over 128 per distance. The largest individual step increases
over 128 were .00064 for box and .01796 for direct across the
three families. Every candidate lost to three planes on the
600 m extra-turn peak. In the 60 single-sample mirror frames,
box matched the full overlap and motion within 1e-10 but
increased linear colour error in every frame by up to .000139.
Direct lost up to .01736 overlap and added up to .09412 motion
error. The [distant reflection gap](#single-sample-foliage-in-a-reflected-view-d-1083)
remains.

To isolate heading selection, use two flat-colour arrays with
eight and twelve layers, alternate draw order, and shift the
camera and yaw under a translated, scaled parent. The initial
white ambient reference lost up to 19.18 codes to the lighting
model. Reading the interpolated albedo before lighting limited
the worst channel error to 0.5 code at 7,200 interior samples
in 400 perspective and orthographic frames.

### Memory and preparation

The [shared pool](../knowledge/algorithms/foliage-budget.md)
admits full, box or direct in that order. The extra
`distant-trees=auto` trial supplies 256 KiB for light and 1 MiB
for full. No automatic hardware detection. Each geometry still
uses 220 triangles for 110 trees and the same original caster.
All 18 matched camera comparisons retained draw and triangle
counts in main, mirror and shadow. The nine full comparisons
were byte-identical. Stable redraws reused the shadow map.

| Layout | Mipped device bytes | Peak worker payload | Retained CPU bytes | Median worker ms (range) |
| --- | ---: | ---: | ---: | ---: |
| 128 direct | 1,048,560 | 2,739,664 | 786,432 | 106.7 (96.5–121.2) |
| 64 box | 262,128 | 2,215,376 | 196,608 | 115.2 (100.4–136.0) |
| 64 direct | 262,128 | 1,363,408 | 196,608 | 73.2 (65.9–76.6) |

Nine whole preparations per layout in rotated order followed
one warm-up each. Include worker startup, input copies and
transfers. The source and projection account for 904,656 bytes.
These are payloads and wall times on a shared software test
host. Box saves 75% of the texture payload but retains the fine
raster cost. No frame-rate gain follows from these numbers.

On 1 MiB of texture and 3 MiB of worker payload, four serial
height variants retained 1,048,512 device bytes and 786,432 CPU
bytes together. Both charges returned to zero on disposal.
Without the serial plan, the first full atlas would leave 16
texture bytes. Tests compare all 81 schedules in each of three
four-model orders at peak and texture boundaries. A rejected
job leaves the source available. A throwing or recursive removal
listener cannot retire another group's caster.

## Isolating the finest foliage level (D-1095)

In the same light run compare the original 128 image, that
array starting at mip 1, and the 64 box image. For each of the
seven common levels, reading all twelve RGBA8 layers gave a
maximum difference of one code between aligned texels. Restoring
the original level restored the image hash in every view.

| Height and pose | Full vs box, pixels over 16 / peak | Full vs starting at mip 1 | Mip 1 vs box |
| --- | ---: | ---: | ---: |
| 720 return | 0 / 3 | 0 / 0 | 0 / 3 |
| 720 outward | 0 / 3 | 0 / 0 | 0 / 3 |
| 720 sunset | 0 / 3 | 0 / 0 | 0 / 3 |
| 1080 return | 37 / 45 | 37 / 46 | 0 / 3 |
| 1080 outward | 649 / 94 | 649 / 94 | 0 / 4 |
| 1080 sunset | 37 / 44 | 37 / 44 | 0 / 3 |
| 1440 return | 2,084 / 55 | 2,091 / 56 | 0 / 4 |
| 1440 outward | 2,704 / 98 | 2,709 / 97 | 0 / 4 |
| 1440 sunset | 2,200 / 68 | 2,198 / 68 | 0 / 4 |

Omitting level zero reproduced the large edge differences at
higher resolution. Comparing the box filter with the renderer's
first mip gave at most four codes. These are differences between
atlases. The separate mesh comparison above measures accuracy.
Retain the full directional option by
default when requested. A height alone is insufficient to select
detail across arbitrary views. Projected width also depends on
distance, placement and the lens.

## Shifted lenses and water cuts (D-1096 to D-1099)

The optional [mean selector](../knowledge/algorithms/instance-detail.md)
previously selected levels 0, 1, 0, 1, 0 when alternating a
2000 × 1000 perspective view at 15 m with its left and right
halves. The parent field now yields 0 throughout. The original
selector and a first correction using only the local angular
interval both missed thresholds in unequal windows. Use 2,048
midpoints between unprojected edge bearings of a 3000 × 1000
lens. Across three film offsets and two zooms the new selection
agreed just above and below both thresholds in the full view and
three unequal tiles, 96 decisions. Equal density and independent
fresh camera histories matter here.

The S6 `--bridge-motion` turn and walk summaries at 720 and 1080
lines matched D-1033 for all three settings. During the turn,
mean kept zero switches in both main and mirror. During the walk
it changed three main placements at each height. This checks the
centred lens. The shifted-window checks use synthetic placements.

For [mirror detail](../knowledge/algorithms/reflection-detail.md),
deleting both high vertices of a 0.1 m ridge leaves its proxy
entirely under water. The original estimate admitted that mesh
at 60 m on a 200-square target. The box check retains the
original until the water clears both sets of triangles. On
the D-1029 walk the 18 views passed. At each display size,
14, 6, 4 and 0 trees use the alternative at stations 37, 27,
22 and 18 in sun. Station 37 still submits 225,080 triangles
instead of 377,582 in the mirror. No direct or shadow reduction
was introduced. The synthetic crossing demonstrates the fix.
The real route checks that the original savings remain.

A declined foliage installation and an externally detached
child both previously left the caster on layer 30. The
[shared helper](../knowledge/algorithms/shadow-replacement.md)
now restores the source on removal as well as explicit withdrawal.
A separate admission check frees the first grant of three,
replans the suffix and fits both remaining bases in 1,900,000
CPU bytes.

The native T2 compatibility check used an unchanged executable,
software Vulkan, 320 × 180 output and 272 × 153 internal pixels.
The four captures and camera path `d1211e0a72c6afaf` matched.
Mean / p95 went from 2,800.53 / 5,994.11 to 1,539.97 / 2,090.26 ms.
All nine timed frames in both runs exceeded 16.7 ms. The native
run does not exercise the web modules. Its timing variation
cannot establish a speedup or predict physical GPU performance.

## Precision of the water window (D-1105)

Use the [D-1071 comparison](#raster-bounds-for-water-d-1071)
and the [D-1072 visibility check](#off-screen-water-d-1072).
Also check the projection of a 16 m square extending to local
X = 8,192 m. The 2,048² mirror uses the actual Three r187
texture matrix. Start with stale red texels and clear the
computed rectangle green. Sample it on a horizontal receiver
using the uploaded projection. Inspect a 32² region starting
at (1504, 512), marking coverage in blue. The central test
pixel is (1526, 512) in bottom-left coordinates.

The old window started at column 517. The first bilinear tap
at this pixel landed on 513 in the Float32 control. With
SwiftShader, 15 of 300 covered pixels showed stale red before
the change. The new window starts at 261 and none show red.
Keeping 517 as a deliberate cut reproduces all 15. The extra
256 columns illustrate the cost of the conservative bound.
At a 9,990 m local offset with an uncertain denominator, the
guard falls back to the full target. Translating the same
geometry through its model matrix retains a partial window.

At far distance 10,050 m a second triangle lies more than
10 m behind the ideal clip plane. Three accepts the mesh.
The Float32 projection admits all three vertices with a 5 cm
near plane. The previous triangle refinement incorrectly
rejected them. Both visibility and raster bounds now keep
the triangle. Both reject it when the near distance is 10 m.
These stress cases cover standard transforms with highp vertex
math. They do not prove an interpolation bound on every driver.

In the two S6 profiles, all ten display hashes matched the
prior recorded run. Current and cached bytes, sentinel tests
and submissions matched the unrestricted control. The shore
window gained one column, from 548 to 549 by 196. All other
boxes stayed fixed, including 551 × 207 at the reach. This
still removes 50.5% of the eligible mirror pixels.

The separate visibility run kept 49 of 58 mirror draws at
each of 720, 1080 and 1440 lines. All 174 comparisons matched
the view drawn without the additional rejection. Repeating
the D-1071 timing produced the following medians.

| Profile | Full ms | Horizon ms | Finite ms | CPU bounds µs |
| --- | ---: | ---: | ---: | ---: |
| Light | 17.65 | 15.80 | 15.00 | 37.89 |
| Detailed | 18.70 | 16.85 | 17.55 | 58.20 |

CPU bounds alone previously took 27–41 µs. There is more work
per surviving triangle. Software runs under different load do
not establish a timing gain over the horizon.

### Depth cut across the eye (D-1107)

A third Float32 control spans depths of approximately ±8,192 m.
At 120 m above the receiver with a near distance of 1/16 m,
the ideal far plane is 128.0625 m. The projected centre of
row 134 lies at 128.435 m. Interpolating the vertex clip
distances retains it. The original D-1105 window ended just
before that row. Carrying the absolute depths of the original
vertices through the cut restores it. This is a scalar
simulation of vertex rounding, separate from the stale-texel
WebGL test. The ten S6 rectangles and display hashes stayed
identical to D-1105. Under concurrent software rendering the
two CPU medians reached 96.48 and 92.58 µs.

## Moving lines and colour (D-1100 to D-1106)

Keep the [D-1076 source, camera path and error definitions](#reconstructing-a-moving-view-d-1076).
Run the same `--bridge-reconstruct` command with eleven filters.
Compare the original five with two bounded cubic coefficients,
a 1.5× amplification of bounded cubic detail before clipping,
limited Hermite tangents, adaptive RGB guidance and a narrower
control that blends only between separated diagonal pairs.
The six new controls use the same eight texture reads as the
original bounded filter. See the [algorithm](../knowledge/algorithms/limited-hermite.md).

### Analytic controls

Move a one-texel vertical strip through 256 positions spaced
by 1/64 of a source pixel. Compare the 657 to 1,011 horizontal
enlargement with exact box coverage. Keep the 256 row centres
aligned. Measure peak-to-peak variation in output area minus
quantised source area, normalised by contrast and expressed
in source pixels. The grey strip goes from 61 to 194. A
reversed strip and a black-to-white strip check polarity and
saturation. A step 64 texels beyond the start checks overshoot.

The axial control cannot test the adaptive weight, which
vanishes on a grid edge. Separately enlarge 96 × 64 to
149 × 99. Integrate the strip over each source and output
pixel for 33 phases from −0.5 to +0.5 with normals (1, 0.375)
and (1, 0.875). Draw the two strips and an affine ramp as
separate grey images so that a shared colour decision cannot
couple unrelated tests. Pool display error and the change in
that error over each fixed band, in 8-bit codes.

| Filter | Grey variation | RMS A | Change A | RMS B | Change B | Max ramp error |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Bounded | 0.1075 | 12.898 | 1.4323 | 12.424 | 1.1764 | 0.499 |
| Bounded −0.75 | 0.1515 | 12.305 | 1.4181 | 11.376 | 1.1537 | 1.701 |
| Amplified | 0.1124 | 12.144 | 1.4130 | 11.152 | 1.1481 | 0.499 |
| Hermite | 0.0391 | 13.082 | 1.4768 | 13.094 | 1.2587 | 0.499 |
| Diagonal pairs | 0.0391 | 12.903 | 1.4616 | 12.585 | 1.2311 | 0.499 |
| Adaptive | 0.0391 | 12.506 | 1.4246 | 11.964 | 1.1737 | 0.499 |

The adaptive result kept the axial reduction on the reversed
strip. On saturated contrast the variation fell from 0.1096
to 0.0382. The amplified filter still has the lowest error
of these six on the obliques. The adaptive maximum error on A
rose from 54.44 to 60 codes even as RMS fell. A slight improvement
in successive-frame error on B needs verification on more slopes.

For the 4 × 4 input the centre of a 7 × 7 output exercises
half phase on both axes. With a bright 240–250 strip between
black rows, changing one 240 to 241 moved the D-1104 result
from 245 to 250. Limiting the extra correction reduced this
to 245–247. A diagonal of (40, 200, 120) against (200, 40, 120)
with column gains (½, 1, ¾, ¼) lies on the plane R + G = 2B.
The distance from that plane fell from 4.49 to zero codes.
With gains (½, 1, 1, ½), the blue channel stays flat across
the central samples and clips independently. The 9.39-code
error persisted. Hermite alone scored 0.41 and zero on these
two patterns. Keep this limitation visible in the report.

### Between source rows (D-1108)

Repeat the 256 source phases on 393 output rows to exercise
a nonzero adaptive weight. Interpolate the quantised source
area linearly to each output row centre. The grey variation
was 0.0997 with the bounded cubic, 0.0440 with Hermite and
0.0391 with adaptive. The saturated strip gave 0.1080, 0.0382
and 0.0408. Neither adaptive case exceeded the step bounds.
With the bright strip's 240–250 gradient in red alone and
a one-code change in all three channels, red rose from 245
to 248. The grey perturbation therefore understates the largest
observed change.

### Scene results

At each height use the same nine views as D-1076. Measure
eight warm complete frames per method in forward and reverse
order. Keep transitions separate. For isolated filtering,
rotate all eleven methods in both directions for 22 samples
each. The table gives the D-1106 SwiftShader medians with a
blocking read. The last column is the percentage reduction
in display RMS against linear enlargement.

| Height | Filter | RMS | Edges | Motion | Filter ms | Reduction % |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 720 | Linear | 4.452 | 17.286 | 3.174 | 7.30 | 0.000 |
| 720 | Bounded | 4.308 | 16.800 | 3.153 | 18.95 | 3.242 |
| 720 | Hermite | 4.213 | 16.478 | 3.094 | 21.00 | 5.385 |
| 720 | Adaptive | 4.218 | 16.492 | 3.105 | 23.30 | 5.260 |
| 1080 | Linear | 4.142 | 18.137 | 3.043 | 30.80 | 0.000 |
| 1080 | Bounded | 4.008 | 17.619 | 2.976 | 80.50 | 3.229 |
| 1080 | Hermite | 3.937 | 17.352 | 2.914 | 82.20 | 4.964 |
| 1080 | Adaptive | 3.939 | 17.362 | 2.918 | 97.80 | 4.895 |
| 1440 | Linear | 3.929 | 18.545 | 2.929 | 34.00 | 0.000 |
| 1440 | Bounded | 3.812 | 18.085 | 2.852 | 83.55 | 2.981 |
| 1440 | Hermite | 3.749 | 17.835 | 2.797 | 101.00 | 4.570 |
| 1440 | Adaptive | 3.751 | 17.839 | 2.798 | 102.75 | 4.531 |

Both new options passed the 3% threshold. Neither increased
display or edge error on any of 27 views, or motion error on
any of 12 steps, relative to bounded. Neither left the central
colour range by more than one code. All scalar controls matched
to the byte. The full view and bounded hashes matched D-1076.
The integrated adaptive draw matched the separate filter. The
six reduced inputs matched the ordinary resize. All three
fixed-canvas options retained 717 × 420 while copying 466 × 273
on the fractional pixel ratio check.

| Height | Full ms | Bounded ms | Hermite ms | Adaptive ms | Resize ms |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 720 | 778.80 | 733.10 | 703.50 | 764.65 | 815.30 |
| 1080 | 1299.65 | 830.75 | 1428.70 | 1339.30 | 1400.00 |
| 1440 | 1077.10 | 755.15 | 772.50 | 839.65 | 591.65 |

Other software rendering and checks overlapped these timings.
The 1080 run took longer than 1440. No reliable device ranking
follows. In particular, at 1440 the adaptive pass cost 42%
more than resizing. Keep the existing default. These filters
beat the local bounded control on the reported scene metrics.
The complete FSR 1 EASU filter has yet to be compared.

## Inherited error in oak (D-1109)

Run `node crates/osage-procedural/web/bench-surface.mjs --oak`.
For sixteen v1 surfaces, compare the actual tile with the
[D-1038 raw 512² bake](#seeded-surfaces-on-the-river-bank-d-1038-to-d-1042).
Keep unrounded means over 4 × 4 and 8 × 8 reference blocks.
In each 2 × 2 group of 128² residuals the mean equals the
64² residual. The sum of squared deviations from that mean
is the part a finer level could change. All 327,680 block
and channel comparisons satisfied both identities exactly.
The table reports RMS in byte units. Shares are fractions of
squared error, pooled across keys before division.

| Channel | 128² RMS | Inherited RMS | Detail RMS | Inherited % | Range by key % |
| --- | ---: | ---: | ---: | ---: | ---: |
| Red | 8.012 | 6.187 | 5.091 | 59.62 | 56.32–62.26 |
| Green | 3.877 | 2.980 | 2.479 | 59.11 | 55.78–61.78 |
| Blue | 1.503 | 1.124 | 0.998 | 55.90 | 52.93–57.96 |
| Height | 6.390 | 4.849 | 4.162 | 57.59 | 54.79–60.64 |
| Roughness | 5.134 | 3.927 | 3.307 | 58.51 | 55.36–62.36 |

Even a perfect 128² detail correction would leave the inherited
part. This measures departure from a dense bake of the same
recipe. It does not isolate the growth rings or measure visual
realism. An experiment changing those means must preserve
the identity of existing v1 surfaces. The diagnostic changes
no texture, seed, cache key or runtime work.

## Manual updates of a depth occluder (D-1110)

Run the [D-1073 oracle](#early-depth-on-the-bridge-d-1073).
In a 32² target, place a red 8 × 8 box in front of a green
wall. Move the box from X = −8 to X = 8 without a child
traversal. The stale depth control leaves the blue clear
colour visible at all 64 vacated pixels. Copying the source
world matrix on update recovered the whole wall. The full
RGBA target matched the ordinary draw. Manual callers must
update the source transform before enabling the depth pass.

All 189 S6 display comparisons and all active reflection
rectangles matched. Each size retained 56 extra main draws
and 52 extra reflected draws. The colour-first negative
control changed 488 pixels across the three sizes. Over the
nine warm cases the median change from ordinary rendering to
early depth ranged from −5.6% to +3.7% in software. Keep the
pass optional. A precision override now skips it.

## Sampling the oak base (D-1111)

Run `node crates/osage-procedural/web/bench-surface.mjs --oak-sampling`.
Use the [D-1109 reference](#inherited-error-in-oak-d-1109).
The first sixteen surfaces repeat the earlier check. Freeze
the layouts and test on surfaces 16 through 31 with room keys
given by the low 32 bits of 2,654,435,761 times the surface
number. The new results below are RMS byte errors, shown as
64² / 128². The report preserves both batches independently.
The measurements used Node 26.12.0. SHA-256 prefixes of
`surface.mjs` and `surface-recipes.mjs` in the working tree
were `01e9cc75925a56b5` and `eb26e3435ebeeb57`.

| Layout | Pitch | Red | Green | Blue | Height | Roughness |
| --- | ---: | --- | --- | --- | --- | --- |
| v1 centre | 16 | 6.243 / 8.029 | 3.007 / 3.884 | 1.131 / 1.507 | 4.849 / 6.373 | 3.952 / 5.134 |
| Square | 8 | 5.351 / 7.357 | 2.590 / 3.570 | 1.008 / 1.417 | 4.758 / 6.304 | 3.541 / 4.824 |
| Square | 4 | 6.674 / 8.369 | 3.241 / 4.068 | 1.240 / 1.590 | 6.170 / 7.428 | 3.128 / 4.530 |
| Four quadrants, distinct rows | 4 or 2 | 1.551 / 5.282 | 0.802 / 2.585 | 0.434 / 1.086 | 0.804 / 4.214 | 0.930 / 3.406 |
| Four rows, fixed column | 4 | 1.228 / 5.196 | 0.661 / 2.545 | 0.401 / 1.074 | 0.582 / 4.177 | 0.735 / 3.358 |

Use the [stratified sampling comparison](../knowledge/algorithms/surface-pyramid.md#alternatives)
on each 16 × 16 cell. The square uses offsets 4 and 12 on
both axes. The two other layouts use Y offsets 2, 6, 10 and
14. The fixed column uses X = 8. The quadrant pattern uses X
offsets 6, 14, 2 and 10 respectively. Pitch controls the
recipe's internal filtering. A smaller pitch admits fibres
and can also change the joint coverage. Comparing the square
at pitch 8 with the fixed column at pitch 4 confounds both
effects. The four-quadrant control has the same number of
samples, the same Y offsets and the same pitch as the fixed
column. It is the strongest of the remaining tested layouts.
Its pitch 2 and pitch 4 results coincide. At these Y offsets
the recipe gives identical joint coverage and fibre attenuation
for both pitches. The square at pitch 4 misses part of the
joint because its closest samples are four units from the edge.

The fixed column reduced pooled RMS against v1 by 64.6–88.0%
on the base and 28.8–35.3% after one refinement. No channel
lost on any of the 16 additional keys at either level. Against
the four-quadrant control the advantage shrank to 7.7–27.6%
on the base and 0.87–1.63% at 128². In the first and last
rows of each board, 64² red, height and roughness RMS fell
from 5.49, 4.40 and 3.96 to 1.47, 0.70 and 0.83. The largest
absolute red error on the new keys fell from 32.09 to 11.16.
On the initial keys the fixed column still had a larger red
peak than the quadrant control, 14.64 against 12.64. Knots and
other short features in X remain a risk.

Each four-sample base costs 16,384 recipe evaluations against
4,096 for v1. With ordinary refinement this raises the count to
32,768 from 20,480 at 128² and to 360,448 from 348,160 at 512².
A pitch-8 square could reuse the raw 128² predictions if a
generator retained them. Counts do not predict elapsed time.
The sample layout is an offline comparison only. Regenerating
stored v1 keys with a new base would change all finer maps.
These are linear stored bytes. The two-channel colour plane
reconstructs blue from red, and shading adds other errors.
Check the moving image under grazing light before choosing a
new public recipe.
