---
okf_version: "0.2"
---

# osage knowledge

What osage knows about its own modules: their architecture, the algorithms and techniques they use, and the checks that prove their claims. Written to be read without the code, and reused in other engines. Format: [Open Knowledge Format v0.2](https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md) with the [osage engineering profile](profile.md).

## Start here

* [osage engineering profile](profile.md) - The types, fields and sections every card follows, and how the bundle is checked and federated.
* [Change log](log.md) - What changed in this bundle.

## Modules

* [Standalone Blood procedural batch](modules/blood-batch.md) - Generate OakLeaf v1 batches with caller-selected seeds and detail masks in an isolated native prototype.
* [osage-objects](modules/osage-objects.md) - Visual, physical and acoustic geometry in a glTF object tree.
* [osage-dynamics](modules/osage-dynamics.md) - Fixed-step rigid bodies, articulated actors and contact reports with Rapier and Jolt.

* [osage-render](modules/osage-render.md) - Rendering techniques as independent Bevy plugins, each configured for the fidelity tier the application runs at.
* [osage-kart-physics](modules/kart-physics.md) - The kart world's arcade physics, one deterministic Rust crate run natively by the server and as WebAssembly by clients.
* [osage-kart-client](modules/kart-client.md) - The browser client of the kart world: three.js, the kart predicted by the shared physics in WebAssembly, the paddock's things and the rain drawn.
* [osage-kart-boundary-light](modules/kart-boundary-light.md) - Camera-cell fields and offline Pinewood baking.
* [osage-kart-native](modules/kart-native.md) - The native client of the kart world, built on Bevy, and the testbed of the rendering programme with its benchmark.
* [osage-content](modules/osage-content.md) - Content from the asset manifest made ready to draw — textures with full mipmaps and filtering, photographs of the sky decoded to linear light.
* [osage-update](modules/osage-update.md) - Keeps a program folder up to date from a project's GitHub releases — the newest release of a tag prefix, downloads checked against GitHub's digests, files replaced in place; with kart-update, the kart's Windows launcher step.
* [osage-music](modules/osage-music.md) - Music for a world's players: playlists of files, internet radio and its directory (opt-in), a host's playlist shared on the local network and heard at the same point by all; decoded on a thread into a feed the audio output never waits on.
* [osage-report](modules/osage-report.md) - Crash reports for osage programs: a run's log, panic and start watched in a folder; at the next start, a report of a panic, a start that never finished or renderer errors, cleaned of what identifies the player, sent where the program says once the player agrees — to a relay that files GitHub issues without duplicates.
* [osage-voice](modules/osage-voice.md) - Players talking to one another as in a conference call: speech in ADPCM frames over UDP to a relay beside the world, each voice queued and mixed, any of them muted; the microphone opened only when the game asks.
* [osage-geometry](modules/osage-geometry.md) - Share local indices, price draw selections and choose per-view detail without linking a renderer.
* [osage-procedural](modules/osage-procedural.md) - Generate addressed geometry, fit procedural assets to observations and reproduce seeded materials.
* [osage-asset-oak](modules/procedural-oak.md) - Rebuild an oak branch or blade at a chosen detail and resolve which parts survive on one timeline.
* [Addressed geometry](algorithms/addressed-geometry.md) - Derive a part's visual choices from stable parent slots and build its highest affordable detail on demand.
* [Fitting shared shape parameters and individual variations](algorithms/procedural-fit.md) - Select a procedural program from several specimens, then rank seeds and edits for a new specimen using silhouette overlap.
* [osage-hologram](modules/osage-hologram.md) - Holographic textures (issue #7) — an object's appearance from every viewing angle, baked, and compressed as a video along the viewing direction.
* [osage-hologram-stream](modules/osage-hologram-stream.md) - Holograms sent by a server as a viewer needs them — the grid of views cut into blocks, each a short AV1 video along the viewing angle; a packer, a decoder in Rust, and a small HTTP server and client.
* [osage-cubes](modules/osage-cubes.md) - Nested cubes of 81, 27, 9 and 3 m around a viewer — its own 3 m cube in 3D, every other a hologram, each level centred on the cube the viewer is in — and which views of those holograms it needs before long.
* [Paris skyline loader](modules/paris-skyline.md) - Load distant geometry independently of the detailed visit.
* [Fitted bays on municipal walls](algorithms/paris-wall-bays.md) - Fit illustrative windows to existing skyline triangles.
* [Streamed Seine sky reflections](modules/paris-city-water.md) - Share a filtered slope field and a borrowed daylight panorama across streamed river pages.
* [District walker skin validation](modules/paris-walker-skin.md) - Check joint indices, weights and all ten hair bindings.
* [Paris Poly Haven input checks](modules/paris-polyhaven.md) - Validate complete sets of skies and street maps.
* [Paris daylight panorama](modules/paris-city-daylight.md) - Prepare a verified sky photograph and align the stationary bridge light with its sun.
* [Streamed bridge materials](modules/paris-city-finish.md) - Attach three verified asphalt maps and a painted iron material for the lifetime of the bridge page.
* [Paris live municipal camera](modules/paris-city-live.md) - Follow the controlled walker in a shared Paris region.
* [Paris municipal replay](modules/paris-city-replay.md) - Display pinned pedestrian traces on the visit host or a static HTTP origin.
* [Paris controller trace pages](algorithms/paris-trace-pages.md) - Seek within recorded runs using independent ten-second blocks.
* [Paris replay districts](algorithms/paris-trace-districts.md) - Locate controller positions in official districts.
* [Paris controller trace publisher](modules/paris-trace-publisher.md) - Serve prepared controller blocks from disk.
* [Paris island canopy](modules/paris-city-canopy.md) - Stream eight illustrative trees with one draw per view.
* [Visual animation cadence](algorithms/visual-animation-cadence.md) - Stagger pose evaluations while preserving the simulation clock.
* [Bounded skin draw palettes](algorithms/skin-draw-palettes.md) - Preserve skinning under per-draw matrix limits.
* [Shared skin clips](algorithms/skin-clip.md) - Keep a minimum set of sampled skin transforms under a mesh displacement limit.
* [Instanced skin surfaces](algorithms/skin-instances.md) - Draw replicas of a fixed skin with independent world transforms and animation phases.
* [Repeated geometry per camera](algorithms/instance-detail.md) - Choose the detail of each static placement in each colour pass while keeping one shadow profile.
* [Geometry hysteresis across resolution changes](algorithms/pose-retention.md) - Track every fixed grid's choices with one retained distance per placement.
* [Clearance between static render surfaces](algorithms/surface-clearance.md) - Measure the vertical gap over projected triangle intersections in a loaded scene.
* [Sky visibility on static surfaces](algorithms/sky-visibility.md) - Project overlapping occluders onto a graded surface and reuse its diffuse sky visibility across cameras.
* [Directional sky visibility in a volume](algorithms/sky-volume.md) - Share a static sky transfer field across moving receivers, views and daylight colours.
* [Fine sky visibility at ground contacts](algorithms/sky-ground.md) - Resolve low obstacles on a finer floor while counting overlap with the canopy once.
* [Solar contact on a visible ground surface](algorithms/solar-contact.md) - Reject a depth sample outside the finite segment toward a single sun on a forward ground receiver.
* [Visibility on the six faces of static boxes](algorithms/box-visibility.md) - Project nearby blockers and a directional light onto padded face charts without changing material UVs.
* [Shared visibility tiles](algorithms/box-pages.md) - Store identical RG8 neighbourhoods once while preserving bilinear samples across page boundaries.
* [Late arrival of static shadows](algorithms/box-entry.md) - Admit box visibility alongside procedural finishes and introduce both light factors over local presentation time.
* [Reusable coordinates for static box shadows](algorithms/box-charts.md) - Add one persistent face attribute to a receiver and preserve its original geometry buffers across lighting changes.
* [Material batches for illuminated boxes](algorithms/box-batches.md) - Draw visible translated boxes by material while keeping their individual texture coordinates, depth order and shadow charts.
* [Mesh detail for a planar reflection](algorithms/reflection-detail.md) - Select a shared alternative for the reflected camera and restore full geometry before direct drawing resumes.
* [Filtering triangles between samples](algorithms/sample-filter.md) - Skip static triangles whose projected intervals miss the pixel centres of a single-sample target.
* [Reusing filtered triangles in motion](algorithms/sample-motion.md) - Keep a compact index list while the projected motion of its whole placement stays inside a reserved interval.
* [Reconstructing a reduced moving view](algorithms/spatial-resolve.md) - Draw into a smaller viewport on a fixed WebGL canvas and limit cubic reconstruction to the four nearest colours.
* [Reconstructing overlapping pixel areas](algorithms/area-reconstruction.md) - Enlarge a scene using limited slopes and overlapping intervals while preserving each channel's mean before rounding.
* [Moving resolution from completed GPU work](algorithms/motion-resolution.md) - Select the source size for a moving WebGL view and withdraw reductions with little measured benefit.
* [Reconstructing a view during a camera turn](algorithms/turn-resolve.md) - Reproject one preceding colour sample grid to recover detail between current samples at a fixed eye.
* [Measuring detail and resolution on one display](algorithms/resolution-errors.md) - Separate changes to selected geometry from changes to the source grid using paired WebGL readbacks.
* [Limiting the brightness change of moving lines](algorithms/limited-hermite.md) - Reconstruct a reduced display image using limited Hermite tangents and an optional shared colour weight.
* [Replacing part of an indexed mesh](algorithms/indexed-replacement.md) - Keep a triangle prefix and pack a lower-detail suffix into a new draw with compatible vertex streams.
* [Directional foliage views](algorithms/foliage-views.md) - Project a leaning upright mesh around a ring and draw one surface per placement in the direct view and mirror.
* [Foliage atlas budgets](algorithms/foliage-budget.md) - Share a texture and worker allowance while protecting the remaining models of a known serial list.
* [Replacing colour geometry under a fixed shadow](algorithms/shadow-replacement.md) - Share a caster layer across independently retired replacements.
* [Directional pages and persistent tree shadows](algorithms/wood-standins.md) - Select a bounded group of directions and keep tree shadows through colour handoffs.
* [Opaque strips for tree shadows](algorithms/wood-shadow-strips.md) - Replace a covered stand's alpha-tested casters with bounded depth geometry built from the actual tree atlas.
* [Native hologram view windows](algorithms/hologram-window.md) - Select the neighbouring directions for every point of a stand-in and replace the texture arrays as the eye moves.
* [Raster bounds for a planar reflection](algorithms/reflection-window.md) - Restrict a mirror to the texels a finite horizontal surface can sample as its waves move.
* [Visibility of a finite mirror receiver](algorithms/receiver-visibility.md) - Reject an off-screen water surface before its material schedules the reflected view.
* [Early depth for a selected opaque surface](algorithms/early-depth.md) - Test a cheap occluder before shading nearby solids while retaining their original colour order.
* [Reusing a static object's colour and depth through camera motion](algorithms/depth-views.md) - Reproject a local view of a distant opaque mesh and retain the mesh until its view is ready.
* [Distant animated impostors](algorithms/skin-impostors.md) - Draw small characters at known headings from poses captured with colour or surface properties.
* [Scene lighting for distant walkers](algorithms/skin-lighting.md) - Relight captured walking poses with the current scene lights and camera orientation.
* [Trimming animated views](algorithms/skin-window.md) - Reduce the area drawn around distant people while preserving the original pose and its perspective sampling.
* [Walking detail under a moving camera](algorithms/skin-crowd.md) - Choose a body representation per observer and adjust optional detail from completed frame times.
* [Adaptive resolution for walking crowds](algorithms/crowd-resolution.md) - Lower drawing resolution after optional geometry runs out and restore it from completed frame times.
* [Per-actor visibility for a walking crowd](algorithms/skin-visibility.md) - Skip whole animated poses outside the observer’s view or fully behind a known solid wall.
* [Vertex daylight for matte scenery](algorithms/vertex-daylight.md) - Approximate physical lighting at the vertices of plain surfaces under ambient, hemisphere and directional lights.
* [Ordered frustum culling for static triangles](algorithms/static-triangles.md) - Skip whole groups of off-camera triangles and update one index suffix per visible surface.
* [Area filtering for odd texture dimensions](algorithms/texture-mip-area.md) - Preserve edge contributions in texture mipmaps.
* [Paris canopy triangle selection](algorithms/paris-canopy-coverage.md) - Choose branch and leaf triangles while preserving whole trunks.
* [Paris canopy delta lanes](algorithms/paris-canopy-lanes.md) - Compress the detailed island trees without changing geometry.
* [Paris terrain pages](modules/paris-terrain.md) - Cook local GeoTIFF windows into indexed elevation meshes.
* [Paris terrain input plan](modules/paris-terrain-plan.md) - Budget native samples and separate catalogued terrain from unverified locations.
* [Paris street replay](modules/paris-city-walk.md) - Check a pinned street chain with the physical visit controller.
* [Replaying Paris street commands against the grid](modules/paris-street-prediction.md) - Compare whole-chain predictions with authoritative grid updates.
* [Paris bollard outbox](modules/paris-bollard-outbox.md) - Recover a committed detachment for independent local recipients.
* [Paris journal lock lifetime](modules/paris-journal-locks.md) - End a lock at its logical boundary across concurrent process launches.
* [Paris shared door outbox](modules/paris-door-outbox.md) - Recover a compact logical state after missed edits and ownership transfers.
* [Paris door delivery](modules/paris-door-delivery.md) - Maintain local projections independently across owner and recipient outages.
* [Paris read-only door replica](modules/paris-door-replica.md) - Serve a projected door to SDK observers from a separate visit.
* [Paris bollard owner recovery](modules/paris-bollard-recovery.md) - Rebuild the private owner file from an anchored snapshot and one authenticated change.
* [Paris resident identities](modules/paris-residents.md) - Recover a stable identity for each authored street patrol.
* [Replaying a group of Paris residents](modules/resident-checkpoints.md) - Recover a short interruption during a detour.
* [Bounded Paris resident checkpoint writer](modules/resident-writer.md) - Limit publication lag during background saves.
* [Paris bollard relay](modules/paris-bollard-relay.md) - Apply a durable event to a neighbouring region and its walking collision mesh.
* [Paris bollard TCP link](modules/paris-bollard-link.md) - Send committed snapshots to local regions without sharing the publication file.
* [Paris street support](modules/paris-street-support.md) - Audit the contact mesh beneath complete survey chains.
* [Paris street directory](modules/paris-streets.md) - Keep exact source endpoints resident and load selected centreline geometry on demand.
* [Paris crossing pages](modules/paris-city-crossing.md) - Load the placed Seine and Bir-Hakeim geometry alongside the skyline.
* [Paris surface audit](modules/paris-city-surface.md) - Measure placed pilot water against the archived shoreline and pilot square.
* [Paris boundary index](modules/paris-city-index.md) - Build and audit the horizontal directory for Paris.
* [osage-world-paris](modules/paris-world.md) - The Paris world — a walk on foot in Amazon Lumberyard's Bistro — its walk grid and walkers, the tiles of light coming into each walker's block, and the server that sends them as each walker's place and speed ask.
* [Paris road queue](modules/paris-road-queue.md) - Advance physical cars through one signal group.
* [Passy regional crossing](modules/passy-drive.md) - Synchronise pedestrian signals with one regional car.
* [Paris suspended chassis and articulated actor](modules/paris-road-impact.md) - Resolve joint and wheel forces in one scene.
* [Paris browser passage acoustics](modules/paris-passage-web.md) - Share the native graph with WebAssembly.
* [Paris acoustic passage](modules/paris-acoustic-passage.md) - Test an impact path against a room aperture and moving leaf.
* [Native Paris walking camera](modules/paris-native-camera.md) - Sweep the first-person and trailing views over the placed street.
* [Native Grenelle vehicle observer](modules/paris-native-ride.md) - Follow the verified vehicle with a read-only onboard or trailing camera.
* [Native Paris recovery camera](modules/paris-recovery-camera.md) - Choose a clear view of a nearby walker getting up.
* [Grenelle browser daylight](modules/grenelle-daylight.md) - Compare the low sun and static bridge shadows at a fixed camera.
* [Viaduct columns and transverse beams](modules/viaduct-profiles.md) - Fit the visible supports to the graded road and rail without changing the contact scene.
* [Grenelle asphalt material](modules/grenelle-road-finish.md) - Share asphalt and concrete maps across the bridge and Passy street materials.
* [Eiffel landmark from Bir-Hakeim](modules/grenelle-eiffel.md) - Pin the tower silhouette and verify its direction.
* [Île aux Cygnes](modules/grenelle-cygnes.md) - Check the island outline and bridge crossing.
* [Cygnes pedestrian link](modules/grenelle-cygnes-access.md) - Walk from the bridge to the island on an experimental incline.
* [Cygnes deck girders](modules/cygnes-girders.md) - Fit iron panels below the island-facing deck edge.
* [Cygnes parapet lanterns](modules/cygnes-lanterns.md) - Light stairs and walkers locally in dry and rainy night views.
* [Cygnes masonry arch](modules/cygnes-arch.md) - Fit the twin portals and provide pedestrian and chassis contacts.
* [Passy avenue](modules/grenelle-passy.md) - Sweep a street along five mapped road features.
* [Passy pedestrian crossing](modules/grenelle-passy-access.md) - Walk from the bridge to the bookshops across the lowered kerbs.
* [Static street barriers](modules/paris-street-barriers.md) - Test Paris pedestrian positions and strides against fixed footprints.
* [Illustrative Passy blocks](modules/grenelle-passy-blocks.md) - Recess windows and fit roofs along the avenue.
* [Passy rain and street lighting](modules/grenelle-passy-weather.md) - Catch rain on roofs and light the fixed street.
* [Cygnes live browser walk](modules/cygnes-browser.md) - Compare headless page frames with live server positions.
* [Grenelle fine detail](modules/grenelle-detail-view.md) - Resolve high-resolution visit frames in linear light.
* [Grenelle river light](modules/grenelle-river-light.md) - Reflect the bridge and banks on the mapped Seine.
* [Grenelle frontage kit](modules/grenelle-frontages.md) - Fit bays and relief to mapped vertical walls.
* [Grenelle browser recovery view](modules/grenelle-recovery-view.md) - Reconstruct the physical walker and frame the rise.
* [Native Paris contact captions](modules/paris-native-contacts.md) - Show replicated vehicle contacts without a playback device.
* [Native Paris road audio](modules/paris-road-native-audio.md) - Place nearby strikes relative to the walking camera.
* [Paris sound captions](modules/paris-sound-cues.md) - Locate nearby footsteps and road contacts with audio disabled.
* [Confirmed municipal footfalls](algorithms/paris-city-footsteps.md) - Play accepted strides with optional material audio.
* [Paris road impacts in Web Audio](modules/paris-road-web-audio.md) - Play nearby chassis contacts on the remote graph.
* [Paris road impact sound](modules/paris-impact-sound.md) - Render one replayable source per vehicle and actor contact episode.
* [Paris physical walker presentation](modules/paris-physical-walker.md) - Override the remote skeleton for the current frame.
* [Paris physical walker replication](modules/paris-impact-replica.md) - Send root and detailed skeleton poses to spatial clients.
* [Paris physical road visit](modules/paris-physical-visit.md) - Run the car and patrol encounter on the fixed walk clock.
* [Paris patrol sweep](modules/paris-patrol-sweep.md) - Choose the next owner of a moving chassis.
* [Paris human motion](modules/paris-human-motion.md) - Transfer walking poses into physics and solved poses back to the skeleton.
* [Paris pedestrian recovery](modules/paris-road-recovery.md) - Return to an upright pose after resting on the road.
* [osage-paris-native](modules/paris-native.md) - The native client of the Paris world — a walk on foot in Bistro, seen from the walker's eyes — drawing the 9 cubes of 3 m around the walker and, beyond them, the light coming into its block, streamed and decoded as it walks.
* [Grenelle riverbank](modules/grenelle-riverbank.md) - Join both levels of the mapped river edge.
* [Grenelle walking camera](modules/grenelle-walk-camera.md) - Sweep the first-person and trailing views against the contact scene.
* [Cygnes photo walk](modules/cygnes-photo-trip.md) - Collect three local postcards from the island to Passy.
* [Grenelle vehicle cameras](modules/paris-road-view.md) - Follow the regional chassis from aboard or behind in the browser.
* [Grenelle browser descent](modules/grenelle-descent.md) - Replay the native fixed-step capsule in a browser against the published city contact mesh.
* [Paris walk selector](modules/walk-selector.md) - Select B walk batches in the reader and replay them against simulated regional service.
* [Paris return camera chord cap](modules/walk-chord-view.md) - Limit travel from the last displayed foot during an open courtyard return.
* [Ville-Paris](modules/ville-paris.md) - An independent city experiment with a portable scene, fixed-tick descents and measured landings on both levels of Pont de Bir-Hakeim.
* [osage-scenario](modules/osage-scenario.md) - Compile a dated brief into a private execution package.
* [osage-run](modules/osage-run.md) - Restore a verified prefix, branch on one decision and compare histories.
* [osage-world-build](modules/osage-world-build.md) - Construct a shared physical graph and place the cast.
* [Scenario host](modules/scenario-host.md) - Advance a scenario from a region and bind player roles.
* [Rust scenario participant](modules/osage-scenario-client.md) - Hear and act as one assigned role through an SDK session.
* [Browser scenario participant](modules/browser-participant.md) - Receive private evidence and send choices through the TypeScript SDK.
* [osage-history](modules/osage-history.md) - Resolve dated claims, alternatives and catalogue revisions.
* [osage-minds](modules/osage-minds.md) - Resolve addressed evidence and propose actions from a person’s own memory.
* [osage-mission](modules/osage-mission.md) - Evaluate ordered commitments and deadlines from accepted events.
* [osage-humans](modules/osage-humans.md) - People from rigged models of the asset manifest, dressed by the joints that move each part of the body, animated from a library on the same skeleton.
* [osage-props](modules/osage-props.md) - Models of the asset manifest placed many times, drawn in batches, each set seen up to its own distance.
* [osage-kart-land](modules/kart-land.md) - The land around the kart circuit as geometry — flat where karts drive, hills beyond, a knoll and a lake inside the loop — for whoever draws, dresses or plants it.
* [osage-kart-roadside](modules/kart-roadside.md) - What stands along the kart circuit when the asset manifest's models are there — tyre walls, grass, wild plants, rocks and pines — placed the same way on every machine.
* [osage-kart-model](modules/kart-model.md) - A racing kart and its driver modelled to scale from simple shapes, in a team's colours, each finish — varnish, satin, rubber, steel, alloy, chrome, cloth, visor — its own material.
* [osage-kart-crowd](modules/kart-crowd.md) - Spectators sitting in a grandstand, sculpted as whole figures in a few poses and shared, for a world to dress in its own clothes.
* [osage-kart-cup](modules/kart-cup.md) - Cups of kart races: points by finishing place, standings between races with their tie-breaks, the podium; the world races a cup or one track, the host choosing and the others voting.
* [osage-kart-ghost](modules/kart-ghost.md) - A kart's run kept to race against — the state it started from and the steps applied in each tick, driven again by the deterministic physics to the same bit — in a plain text file per track, laps and driver; the kart world's time trials are built on it.
* [osage-kart-profile](modules/kart-profile.md) - A kart player's profile kept on their own computer — the driver, kart and paint raced with last, points won in cups, cups raced, won and on the podium — and the special paints those points unlock, cosmetic only.
* [osage-kart-items](modules/kart-items.md) - Paddock objects for the kart world — ten items drawn by place and gap to the leader, some held behind the kart as a shield — and how AI drivers use them; deterministic, run by the world.
* [osage-kart-records](modules/kart-records.md) - A kart world's records — best laps, best races and best time trials per track, one per driver name, the fastest ten — kept by the world in a plain text file that survives a restart, published to clients and agents as kart.records/1.
* [osage-kart-roster](modules/kart-roster.md) - The kart game's drivers (eight, light, medium or heavy) and kart bodies (four), each with the build it gives — top speed, acceleration, handling, grip and weight as shares of the standard kart's — balanced so that every pair laps within a narrow band.
* [osage-kart-tracks](modules/kart-tracks.md) - The kart game's tracks as data: a plain text format (centre line, road and verge widths, crests, start, sky, scenery), checked for crossings, bends too tight and crests in bends, and built into the physics' Track; four tracks come with the game.
* [osage-kart-racecraft](modules/kart-racecraft.md) - How the kart world's AI drivers race — a temperament each, braking for bends, a racing line, overtaking or waiting, defending, steering round things on the road, mistakes and grudges after a knock — deterministic, for the server's bots and the bench.
* [osage-kart-sound](modules/kart-sound.md) - A kart's sound synthesised from its state — a two-stroke engine following the revs and the throttle, tyres squealing as they slide, kerbs drumming, grass, wind, knocks — sample by sample, deterministic.
* [osage-sound](modules/osage-sound.md) - Sound placed in an object tree and carried to a listener's two ears — emitters, surfaces and touches on the tree's nodes, the ways each sound takes, a delay line per emitter so that distance and Doppler need no rule, ears without a measured head, a reverberation tail — at four qualities a device can afford, rendered offline today.
* [osage-sound-voices](modules/osage-sound-voices.md) - The voices osage-sound places in a scene, each synthesised sample by sample from the state of what makes it — a river, cars, a scooter, a rubber-tyred metro and its viaduct, footsteps, the city far off, contacts — with no recording, deterministic.
* [osage-sound-analysis](modules/osage-sound-analysis.md) - What a stereo recording tells of where its sounds are, measured the same way whatever made it — true peak, loudness by BS.1770-4, octaves, level and time differences between the ears, a tone's Doppler shift, a passage.
* [Stereo contact bank](modules/osage-contact-bank.md) - Mix eight independently delayed material voices.
* [osage-sound-web](modules/osage-sound-web.md) - osage-sound in a browser: the engine as WebAssembly with a small C interface, played in an AudioWorklet whose render quantum is its block, each block made when the output needs it with every pose told until then.
* [osage-region-link](modules/region-link.md) - The message contract between the replication gateway and a region server, the same in one process and across machines.
* [Entity ID service](modules/entity-id-service.md) - Allocate durable blocks for local workers with separate directories.
* [osage-gaze](modules/osage-gaze.md) - Where a player looks, or points their head, from an ordinary webcam — features read from face landmarks, a calibration in closed form, a filter with two states, and the bench that measures them.

## Rendering techniques

* [Paris browser memory](techniques/paris-browser-memory.md) - Sample the Chromium process tree during district playback.
* [Sky and sun](techniques/sky-and-sun.md) - A physically based atmosphere and sun whose cost is cut per tier, down to a flat sky with fog.
* [A photographed sky](techniques/panorama.md) - An unclipped HDR photograph of the sky drawn as the sky, lighting the scene with its sun taken out, and calibrated by its own sun so that the sky has its true brightness.
* [Ground that varies](techniques/ground-variation.md) - A ground texture that never repeats — its grain sampled by hexagonal cells shifted and turned by where they are, multiplied by clumps and patches, and on a road by its history along its length (seams, patches, cracks, stains); octaves smaller than a few pixels fade out.
* [Light from the sky](techniques/sky-light.md) - How the sky and the ground light what the sun does not, chosen per tier because lighting from a cubemap costs 2 to 3 ms on an integrated GPU whatever its size.
* [Ray-traced light](techniques/ray-traced-light.md) - At T4, direct and indirect light traced by Bevy Solari on hardware with ray queries, meshes doubled for the rays, hidden ones left out.
* [Traced-light denoising](techniques/traced-light-denoising.md) - At T4, the traced light's grain filtered by an edge-avoiding à-trous wavelet over the light divided by surface colour.
* [Sun shadows](techniques/sun-shadows.md) - Cascaded shadow maps for the sun, with cascades, reach and resolution chosen per tier from measurements.
* [Ambient occlusion](techniques/ambient-occlusion.md) - Screen-space ambient occlusion from T3, kept out of T2 by its measured cost and by a defect on integrated graphics.
* [Post-processing and anti-aliasing](techniques/post-processing.md) - HDR, exposure, the world's look, anti-aliasing and bloom, chosen per tier so that the lower tiers need no depth prepass.
* [Resolution and upscaling](techniques/resolution-and-upscaling.md) - The scene is drawn into a picture whose size the tier decides, then stretched to the window under a sharp interface.
* [Holding a frame rate](techniques/frame-pacing.md) - Given the frame rate a person wants, the picture climbs down a ladder of cheaper pictures until frames come at that rate, and back up when there is room.

## Algorithms

* [Shared indexed draws on the device](algorithms/indexed-upload.md) - Upload nested geometry once and address its local indices from a tracked render pass.
* [Resident geometry per placement](algorithms/resident-detail.md) - Select ranges for a view under a triangle ceiling while sharing uploaded geometry.
* [Device culling of render-only levels](techniques/device-ranges.md) - Route selected static meshes through indirect culling under a resident count and a change budget.
* [Four corners of material noise](algorithms/value-noise.md) - Reuse the two coordinates on each axis for the four values of a lattice cell.
* [Indexed levels for nested procedural surfaces](algorithms/indexed-levels.md) - Share vertices per visible part and local indices per compatible pattern under byte and triangle limits.
* [Shared indices across nested surface levels](algorithms/blood-batch.md) - Keep the finest requested vertices per identity and address them with reusable local index patterns.
* [Projected detail across generators](algorithms/detail-budget.md) - Choose one representation per shared resource under local byte, triangle and texture dimension ceilings.
* [Projected detail for a surface of revolution](algorithms/lathe-detail.md) - Predict the radial error, buffer bytes and triangles of a complete lathe before choosing its sector count.
* [CPU visibility from a fixed scene sample](algorithms/blood-raster.md) - Clip opaque triangles and resolve their visible colours in Blood independently of the world and presentation host.

* [Periodic bark on generated branches](algorithms/bark.md) - Rebuild one square metre of seed-dependent colour, normal and roughness at three resolutions.
* [Filtering dated bark one row at a time](algorithms/bark-mip.md) - Integrate colour, normal and roughness after applying the individual stem history.
* [Bark resolution for a static cell](algorithms/bark-budget.md) - Allocate complete mip chains by projected demand before generating any tree.

* [Exporting procedural trees as GLB](algorithms/tree-export.md) - Freeze a generated tree with its bark and coloured foliage in an instanced or ordinary indexed mesh.

* [Seeded geometry for five leaf shapes](algorithms/species-leaves.md) - Sample a leaf profile at three resolutions with real margins, a curved midrib and raised secondary veins for inspection.

* [Reconstructing a tree and its dated bark](algorithms/tree-assembly.md) - Sweep a stable skeleton, place instanced foliage and project a surface history on one stem.
* [Crown reach by attachment height](algorithms/tree-crown.md) - Vary five widths and local secondary reach while keeping the parent knots and foliage slots of a seeded tree.
* [Maturity and seasonal tree profiles](algorithms/tree-life.md) - Direct existing branch families into a preferred sector and apply one seasonal calendar without changing their supporting knots.
* [Tree height and primary branch placement](algorithms/tree-growth.md) - Place a specified number of primary branches at real stem knots and fit the woody tip without moving dated marks.
* [Terminal crowns with addressed fronds](algorithms/tree-fronds.md) - Sweep a single column and attach paired leaflets, pleated fans or two orders of divided foliage to real knots.
* [Seasonal flowers on persistent shoot addresses](algorithms/tree-bloom.md) - Share insertion slots between leaves and blossoms while keeping leaf fall, flower density and distance selection independent.
* [Fewer branch rings at a bounded centre and taper error](algorithms/branch-rings.md) - Keep the original frames at surviving knots, pin forks and retain every selected organ transform.
* [Affine streams for instanced foliage](algorithms/forest-foliage.md) - Pack translation into the three linear columns and reconstruct the shader inputs of each blade or flower.
* [Visibility of indexed terrain tiles](algorithms/grid-visibility.md) - Cull rectangular portions of a static grid and submit the surviving triangles in one index range.
* [Screen demand for forest projections](algorithms/forest-detail.md) - Keep a base for every visible crown and replace whole triples of higher-resolution views under a fixed layer and upload budget.
* [Mixed resolutions in a shared forest atlas](algorithms/forest-packing.md) - Store two aligned tile sizes, bound the rotated roof and route single projections to a simpler shader.
* [A shared forest atlas for distinct tree profiles](algorithms/tree-forest.md) - Project individual crowns into a paged texture and admit complete or reduced geometry under a global screen-space budget.
* [Separating similar tree silhouettes across seasons](algorithms/tree-diversity.md) - Find overlapping normalized crown masks and adjust a single control on a deterministic subset of profiles while replaying the original planting.
* [Continuous handover between tree cards and streamed meshes](algorithms/tree-continuity.md) - Tilt a shared card across view boundaries and use complementary pixel masks to admit or retire real geometry within a fixed resident count.
* [Directional exposure from canopy insertions](algorithms/canopy-light.md) - Integrate a light-aligned density grid over retained blade and flower origins to tint instanced crowns.
* [Direct generation of a distant tree](algorithms/tree-level.md) - Evaluate only the retained tubes and blade addresses for a single static level.
* [Replacing foliage one shoot at a time](algorithms/tree-transition.md) - Stagger attached foliage changes within the nearer level's triangle budget.

* [Matching a question](algorithms/question-cues.md) - Retrieve candidate sources by declared names and retain all unresolved readings.
* [Dates in a mission question](algorithms/question-dates.md) - Bind a requested civil period to a review while preserving the original dates of its sources.
* [Places and episodes in a mission question](algorithms/question-subjects.md) - Find a complete explanation of overlapping phrases within a single reading.
* [Extracting a draft](algorithms/draft-extraction.md) - Reuse the setting, people and task without changing the historical question.
* [Dated actors in a shared population](algorithms/dated-actors.md) - Resolve each person's position, private profile or absence against the selected history.
* [Generating people on staggered shifts](algorithms/shifted-cohorts.md) - Expand supported groups into individual policies and commitments.
* [Cast placement](algorithms/cast-placement.md) - Reserve eligible positions for a complete cast or explain a capacity shortage.
* [Proximity along two trajectories](algorithms/contact-windows.md) - Find exact ranges on separately rounded paths.
* [Replace an unstarted journey](algorithms/replace-wait.md) - Validate a conditional change before departure and withdraw the old arrival once.
* [Reconsider an intention on new evidence](algorithms/reconsider-wait.md) - Let a person change the destination of the same commitment before departure.
* [Boarding a moving platform](algorithms/boarding.md) - Require contact throughout one authorized crossing.
* [Several openings on one link](algorithms/scheduled-links.md) - Reopen a passage without changing its identity.
* [Admission to shared passages](algorithms/passage-capacity.md) - Book both directions against one limit and allow an earlier detour.
* [Retiring completed bookings](algorithms/booking-retirement.md) - Keep arrival events punctual while sharing the reservation calendar across quiet ticks.
* [Timed routes](algorithms/timed-routes.md) - Check waiting, access and earliest arrival against a deadline.
* [Mission scope](algorithms/mission-scope.md) - Determine required places from timed travel and explicit distant dependencies.
* [Experience library](algorithms/experience-library.md) - Assemble a dated brief from a setting, a population and a mission.
* [Remembering a personal result](algorithms/outcome-memories.md) - Turn a completed or missed commitment into evidence for a later choice or report.
* [Speaking under player control](algorithms/player-statements.md) - Choose whether to tell a known claim while retaining the role.
* [Citing an account when speaking](algorithms/citing-an-account.md) - Choose a named origin from current evidence and keep the citation with the message.
* [Confirming a report before answering](algorithms/confirming-a-report.md) - Let a witness ask someone else and wait for distinct stated origins.
* [Choosing a report that differs from belief](algorithms/alternative-reports.md) - Separate a witness's own evidence from the chosen report and the listener's interpretation.
* [Choosing whom to ask](algorithms/player-questions.md) - Seek a missing account, hear the answer privately and decide whether to act on it.
* [Personal contingencies](algorithms/personal-contingencies.md) - Choose the next errand using a person's own timely success or missed deadline.
* [Choosing whether to wait for an answer](algorithms/awaiting-an-answer.md) - Reconsider a lower priority errand before the expected reply.
* [Asking for an answer](algorithms/asking.md) - Wait for a question to reach a speaker before returning one account.
* [Looking for an answer](algorithms/deliberate-search.md) - Choose one view from private questions, then test visibility.
* [Seeing a person at an anchor](algorithms/named-sight.md) - Check actual presence and visibility before making a report.
* [Event emission windows](algorithms/emission-windows.md) - Match a producer to an objective and check each event against actual attendance.
* [Comparing the inputs of each role](algorithms/observer-comparison.md) - Identify the first different personal observation even when the outcome agrees.
* [Branch continuation](algorithms/branch-continuation.md) - Replace one frame, account for later input and compare at the same cut.
* [Waiting for a late recipient](algorithms/recipient-wait.md) - Stay for first contact and let the carrier see when an offer is actually made.
* [Protecting a more important errand during a meeting](algorithms/priority-wait.md) - Decide when to leave using only the carrier's own evidence and journey estimates.
* [Standing offers](algorithms/standing-offers.md) - Keep possession and a private goal until actual acceptance.
* [Simultaneous commitments](algorithms/simultaneous-commitments.md) - Require earlier phases for ordered prerequisites even within one tick.
* [Dated movement](algorithms/dated-motion.md) - Choose a trajectory for a shared platform and record its effect on perception.
* [Dated barriers](algorithms/dated-barriers.md) - Require evidence for the absence of a manual obstacle.
* [Scheduling private actors](algorithms/scenario-schedule.md) - Visit due actors and preserve state across forks.
* [Decision memory](algorithms/decision-memory.md) - Retain current evidence and expired revision floors in forward-only runs.
* [Room construction](algorithms/room-construction.md) - Derive passages and sight barriers from a dated plan.
* [Clearance for a person and their load](algorithms/load-clearance.md) - Test the person's footprint and height while assigning starts and finding routes.
* [Moving a load through an opening](algorithms/loaded-doorways.md) - Keep a square clear of the jambs and extend the approach where a missed turn could clip a corner.
* [Standing places and clear aisles](algorithms/standing-places.md) - Reserve reachable endpoints and keep a traveller clear of waiting bodies.
* [Walking time through a room](algorithms/door-pace.md) - Apply a person's walking speed to each leg before admitting a trip.
* [Preparing traffic for selected missions](algorithms/traffic-preparation.md) - Reuse the same conflict tables when the mission changes and the trajectories stay the same.
* [Reusing departure windows](algorithms/departure-windows.md) - Reuse the exact conflict delays for longer door courses.
* [Concurrent room crossings](algorithms/concurrent-crossings.md) - Admit overlapping trips when their moving squares stay clear.
* [Visual paths through dated openings](algorithms/doorway-paths.md) - Keep a required door turn through regional interpolation.
* [Resolving a repeated local hour](algorithms/civil-day.md) - Validate the offset and recover elapsed ticks from a pinned civil day.
* [Civil access](algorithms/civil-access.md) - Apply the chosen day's opening hours before placing people.
* [Civil deadlines in an elapsed mission](algorithms/civil-deadlines.md) - Intersect the current dated limit with the mission budget.
* [Relative events](algorithms/relative-events.md) - Resolve a sequence of bells or watches and keep its time bounds and evidence.
* [Evidence lineage](algorithms/evidence-lineage.md) - Check declared documentary families and trace affected claims.
* [Pursuing a personal commitment](algorithms/chosen-commitment.md) - Recheck a player's explicit choice at execution.
* [Current information for a role](algorithms/role-briefing.md) - Pass claims and commitments to one authorized controller.
* [Learning from personal checks](algorithms/personal-checks.md) - Choose between conflicting reports after testing earlier predictions.
* [Waiting to pass a message](algorithms/relay-window.md) - Recheck understanding and contact until a single send or a deadline.
* [Corrections in send order](algorithms/report-revisions.md) - Order updates by the actual send time of a statement.
* [Language contact](algorithms/language-contact.md) - Distinguish the claim a speaker can express from what a listener understands.
* [Learning a word across encounters](algorithms/learned-words.md) - Infer a private reading from what a listener heard and saw together.
* [Private prelude](algorithms/private-prelude.md) - Derive individual memories from earlier observations and admitted encounters.
* [Remembering speech across changes of vocabulary and trust](algorithms/earlier-speech.md) - Reconstruct what a person could understand at the time of an exchange.
* [Retaining speculative states](algorithms/search-state-retention.md) - Transfer a trial state when no sibling can need it.
* [Mission feasibility](algorithms/mission-feasibility.md) - Search a finite set of authorized choices for a replayable witness.
* [Delayed observations](algorithms/delayed-observations.md) - Test player decisions with a fixed delay and search for the largest feasible value.
* [Delay margin](algorithms/strategy-margin.md) - Locate the first action that needs to distinguish two observations.
* [A participant strategy](algorithms/participant-strategy.md) - Decide with a single player's view, briefing, perceptions and travel results.
* [A strategy across possible worlds](algorithms/common-strategy.md) - Test one sequence or a strategy based on the role's observations.
* [Restoring a prefix](algorithms/run-prefix.md) - Verify a deterministic history and preserve one writer.
* [Private scenario archives](algorithms/scenario-archive.md) - Rebuild a committed prefix in a new process.
* [Perceptions between role updates](algorithms/role-perceptions.md) - Revisit only what reached this assignment since the last presentation update.
* [Reading part of a crowded instant](algorithms/perception-batches.md) - Cap addressed inputs per read and resume at the next visible item.
* [Delivering a private role](algorithms/role-delivery.md) - Acknowledge one role's observations over reliable actions and reconcile orders.
* [Waiting for a role change](algorithms/role-watch.md) - Wake the right listeners on a visible change and bound silence in scenario ticks.
* [Keeping the latest scene frame](algorithms/latest-frame.md) - Preserve controls and limit pending scene snapshots while a worker draws.
* [Walking poses from public transforms](algorithms/walking-poses.md) - Interpolate accepted remote roots and advance the animation cycle from confirmed travel across skipped draws.
* [Preparing empty walking batches](algorithms/crowd-preload.md) - Compile shaders, upload pose textures and exercise the colour pass with a zero-area scissor before admission.
* [Shared perception pages](algorithms/shared-perception-pages.md) - Reuse overlapping journal reads while keeping the result specific to each reader.
* [Reuse of committed body positions](algorithms/committed-body-reuse.md) - Recheck the crossing grant while reusing the endpoint on a faster regional clock.
* [Placing bodies on accepted journeys](algorithms/scenario-bodies.md) - Show authorized positions between commitments on the region clock.
* [Position evidence](algorithms/position-audit.md) - Reconstruct both parties' positions at the phase of a sight or exchange.
* [Recorded supports](algorithms/scenario-supports.md) - Follow a committed result back to its observations.
* [Learning a travel budget from completed journeys](algorithms/personal-travel-time.md) - Reconsider a personal deadline after experiencing a delay on a previous trip.
* [Private agenda](algorithms/private-agenda.md) - Choose among private goals using dated evidence and estimated completion times.
* [Moving anchors](algorithms/moving-anchors.md) - Translate several positions in one reference frame at a shared tick.
* [Sight along a finite segment](algorithms/sight-segment.md) - Test an observation against fixed opaque barriers in centimetres.
* [Shared changes in a dated world](algorithms/shared-changes.md) - Resolve simultaneous replacements and reject impossible combinations.
* [Uncertain boundaries in a dated world](algorithms/uncertain-boundaries.md) - Test possible civil intervals and retain approved assumptions.
* [Planning dated interpretations](algorithms/dated-proposals.md) - Generate unapproved readings and keep all date-specific errors.
* [Comparing alternative builds](algorithms/proposal-changes.md) - Inspect changed evidence, movement, knowledge and objectives.
* [Dated terrain](algorithms/dated-terrain.md) - Construct paths and sight barriers from a dated grid.
* [Place binding](algorithms/place-binding.md) - Select a dated local drawing and preserve its position uncertainty.
* [Stated origins](algorithms/stated-origins.md) - Count the distinct accounts disclosed to one person.
* [Objective diagnosis](algorithms/objective-diagnosis.md) - Explain missed opportunities from a private accepted prefix.
* [Paging triangle geometry for a light-field bake](algorithms/paged-light-geometry.md) - Convert glTF models into bounded spatial tiles and trace them on demand.
* [Independent spectator poses in a camera light field](algorithms/kart-spectator-poses.md) - Select the lighting and visibility of 32 independently reacting sections of a stand.
* [Incoming light on kart camera cells](algorithms/kart-boundary-light.md) - Partition the forest for the bake and keep directional light on camera-cell faces.

* [Articulated bodies on streamed terrain](algorithms/paged-ragdolls.md) - Reserves terrain for limbs and preserves their solved contacts and poses across page changes.
* [Loading impact sound geometry](algorithms/paged-impact-sound.md) - Predicts the landing and preserves the receiver clock when acoustic meshes arrive late.

* [Mipmaps for masked surfaces](algorithms/cutout-mipmaps.md) - Keeps the occupied fraction of a texture close to its full-resolution value at smaller levels.
* [Visible mesh selection by projected error](algorithms/projected-mesh-error.md) - Chooses a mesh for each placed part with a geometric error bound in pixels.
* [Surface deviation between visual meshes](algorithms/surface-deviation.md) - Bound both directions of geometric error before choosing a level.
* [Indexed levels of a closed mesh](algorithms/closed-levels.md) - Keep a solid connected and reuse its vertex attributes across successively smaller triangle lists.
* [Offline visual mesh selection](algorithms/offline-mesh-selection.md) - Validate and compare static mesh alternatives before publishing a GLB.
* [Vertex prefixes for shared levels](algorithms/vertex-prefixes.md) - Produce just the vertex samples needed by a set of views.
* [First impact of an articulated body on a supported box](algorithms/supported-box-impact.md) - Predicts the incoming contact with a supported box and refines the solve while the joint tree transfers its load.
* [First impact of a freely translating rigid pair](algorithms/free-pair-impact.md) - Advances a translating capsule or joint tree to its first contact with a free box.
* [Reusing contact geometry on a sleeping rig](algorithms/resting-contact-witnesses.md) - Preserves published witnesses while Rapier advances sleeping bodies.
* [Settling a hanging ragdoll branch](algorithms/hanging-ragdoll-branches.md) - Follows a supported joint tree to damp the relative rotation of a freely hanging limb.
* [Historical visibility in the Paris tag game](algorithms/paris-tag-history.md) - Resolves an avatar selection and course occlusion at one region tick.
* [Advancing independent regions from a shared released tick](algorithms/shared-region-tick.md) - Admit late regions and release every subsequent simulation step.
* [Region heap contraction](algorithms/region-heap-contraction.md) - Request page release after sustained falls in membership and allocator use.
* [Durable region entity ID reservations](algorithms/entity-id-reservations.md) - Disjoint IDs for independent regions, including refill and restart.
* [Preparing the next entity ID block](algorithms/entity-id-prefetch.md) - Overlap a remote reservation with the final quarter of a committed block.
* [Transferring a fixed walker at a shared region tick](algorithms/walker-handoff.md) - Preserve the controlled actor and its accepted walk inputs across two live regions.
* [Resolving regional walker contact](algorithms/regional-walker-contact.md) - Decide geometric entry and exit from two authoritative, contemporaneous body samples.
* [Routing a door action from a stable player session](algorithms/door-action-routing.md) - Deliver a door action and receipt across regions while the walker stays on its home gateway.
* [Persisting the Grenelle bollard](algorithms/mutable-bollard.md) - Commit one detachment and restore its revision, geometry and stable entity ID.
* [Sweeping a walking capsule against a hinged door](algorithms/hinged-door-contact.md) - Clip the same ground proposal at a finite door leaf in native and browser movement.
* [Clearing transient foot height after a full acknowledgement](algorithms/passy-display-clearance.md) - Avoid accumulating local clearance on the Passy approach.
* [Contact with a finite sloping kerb](algorithms/sloping-kerb-contact.md) - Calculate support along a triangular transition.
* [Crossing a raised kerb at Passy](algorithms/passy-kerb-step.md) - Match a rounded foot to the raised pavement edge.
* [Yielding a stationary draw for a door action](algorithms/door-feedback.md) - Test one paint opportunity while waiting for the replicated door.
* [Fencing a shared door by ownership epoch](algorithms/door-ownership.md) - Durable transfer and client retries between two live regions.
* [Reclaiming a local door after owner exit](algorithms/door-failover.md) - Promote a live shadow after the local writer releases its lease.
* [Replaying Paris door decisions](algorithms/paris-door-events.md) - Rebuild door decisions and physical collision releases from ordered inputs.
* [Replaying shared Paris door ownership](algorithms/paris-shared-door-events.md) - Recover transfers, edits and effective collision releases together.
* [Independent component stream](algorithms/independent-component-stream.md) - Deliver selected reliable components against the correct entity admission.
* [Reliable component suffixes](algorithms/reliable-component-suffix.md) - Reconstruct exact session-local bytes after queue purges.
* [Refreshing stationary transforms](algorithms/transform-refresh.md) - Stagger additional position updates without changing simulation ticks or eligibility.
* [Spatial replication membership](algorithms/spatial-membership.md) - Selects the authorized entities each session receives after a world tick.
* [Checking remote walker coordinates at publication](algorithms/remote-translation-check.md) - Certifies translation in a remote State value.
* [Finding a pedestrian route on the walk grid](algorithms/walk-grid-routing.md) - Connects two street positions around static obstacles.
* [Paris walk height blocks](algorithms/paris-height-blocks.md) - Share repeated height samples without expanding the whole grid.
* [Paris capsule sweep covers](algorithms/paris-sweep-cover.md) - Bound continuous travel with static rounded boxes.
* [Paris contact bounds](algorithms/paris-contact-bounds.md) - Prune static queries in source triangle order.
* [Paris swept capsule separation](algorithms/paris-grade-clearance.md) - Compare sloping capsule witnesses and triangle separation.
* [Capsule tracking along street grades](algorithms/paris-capsule-tracking.md) - Compare fixed shape casts, waypoint pursuit and short lookahead.
* [Cygnes uphill prediction](algorithms/cygnes-uphill.md) - Recover horizontal progress on the ramp with a grounded capsule sweep.
* [Cygnes stone courses](algorithms/cygnes-stone.md) - Share one linear tile between paving and wall relief.
* [Seeded material pyramids](algorithms/surface-pyramid.md) - Regenerate a room finish at several resolutions while keeping every shared mip identical.
* [Masked meadow colour in world space](algorithms/meadow.md) - Vary grass on static meshes in metres and fade each scale when the projected pixel grows too large.
* [Seeded relief on static painted metal](algorithms/paint-grain.md) - Vary the shading normal and roughness of painted faces in metres with one filtered 3D field.
* [Specular sky and ground on a standard material](algorithms/sky-gloss.md) - Approximate a rough reflection of two constant hemispheres using the existing physical material response.
* [Directional haze for a gradient sky](algorithms/sky-fog.md) - Match distance fog to the live sky radiance along the ray from each perspective eye.
* [Continuous projection of aggregate](algorithms/aggregate-projection.md) - Vary a repeated grain while sampling colour, roughness and height in the same frame.
* [Seeded aggregate on a continuous surface](algorithms/surface-aggregate.md) - Keep road grain aligned at four resolutions and reduce regular steps between groups of texels.
* [Metric relief for procedural surfaces](algorithms/surface-relief.md) - Use four height samples and surface derivatives in metres to shade seeded finishes at changing resolutions.
* [Directional height filtering with two probes](algorithms/paired-height.md) - Estimate a height on a stretched pixel footprint with two trilinear lookups at a common level.
* [Common filtering of colour and roughness](algorithms/paired-channels.md) - Use the same two sample positions and mip level for the visible channels of a detailed procedural finish.
* [Seeded colour variation for long masonry walls](algorithms/surface-masonry.md) - Vary the colours of individual stones across repeats while preserving the original joints and the distribution of face tints.
* [Projected cell size for static materials](algorithms/projected-cell.md) - Detect a draw whose grid detail has already faded from every visible triangle and reuse a lighter program for that view.
* [Projected area and material program changes](algorithms/material-switch.md) - Accumulate projected area across consecutive unresolved draws to avoid repeatedly switching shader programs for a small view.
* [Filtered colour planes](algorithms/surface-plane.md) - Store two colour components per opaque finish and recover the third after filtering.
* [Seeded material previews](algorithms/surface-preview.md) - Cover a room with a provisional tint and a small shared atlas while exact material mips are still arriving.
* [Progressive surface textures](algorithms/surface-stream.md) - Share a seeded finish across views and change its resident resolution without moving its pattern.
* [A shared byte budget for procedural textures](algorithms/surface-budget.md) - Allocate visible detail across finishes while reserving space for atomic texture replacement.
* [Continuous masonry on an open river bank](algorithms/river-masonry.md) - Sweep a coping over connected wall spans with a shared stone pattern and weathering at the river level.
* [Cygnes stone staircase](algorithms/cygnes-stairs.md) - Fit the visible steps to both contact planes.
* [Cygnes lantern shadows](algorithms/cygnes-lamp-shadows.md) - Project moving bodies onto stone at night.
* [Cygnes stair leg placement](algorithms/cygnes-legs.md) - Fit the local walker to the drawn flight.
* [Local shoe contact shadows](algorithms/local-shoe-contacts.md) - Anchor both shoes to the measured floor or individual stair treads.
* [Cygnes bark](algorithms/cygnes-bark.md) - Project grain onto the eight detailed trunks.
* [Cygnes photo steering](algorithms/cygnes-photo-steering.md) - Turn and walk to the next picture with collision checks.
* [Local bridge promenade](algorithms/bridge-promenade.md) - Animate pedestrians and queues on the local island visit.
* [Cygnes planted verge](algorithms/cygnes-verge.md) - Scatter grass outside the walkway and vary the ground around trunks.
* [Cygnes moving tree detail](algorithms/cygnes-grove.md) - Batch nearby trees while retaining distant cards.
* [Distant bridge trees in daylight](algorithms/grenelle-bridge-trees.md) - Reuse the crown atlas at the Passy turn.
* [Stratified tree transition mask](algorithms/grove-ranks.md) - Vary the pixel pattern and limit shadow refreshes.
* [Predicting encounters between walking pedestrians](algorithms/pedestrian-encounters.md) - Predicts when walkers meet and chooses an avoidance step on the Paris street.
* [Starting street patrols from a timetable](algorithms/cold-patrol.md) - Sample the outgoing leg at region startup.
* [Resident footprint reservations](algorithms/resident-reservations.md) - Check pending and restored bodies during regional startup.
* [Removing unused bones after hair rebinding](algorithms/rebound-hair.md) - Preserves skinned meshes and live joints while reducing scene traversal.
* [Sharing one keyframe interval across joint tracks](algorithms/shared-clip-interval.md) - Samples aligned animation tracks at each character’s own time.
* [Steering a stride while preserving chest orientation](algorithms/stride-heading.md) - Lets a walker travel sideways or diagonally at a fixed body heading.
* [Planting the forefoot during an animated stride](algorithms/forefoot-plant.md) - Holds a low forefoot in place on level ground as the actor advances.
* [Retaining clip time through a reversed crossfade](algorithms/reversible-loop-crossfade.md) - Reuses a live loop clock when the gait request changes again (D-230).
* [Choosing a footprint over an entire stance interval](algorithms/cyclic-foot-contact.md) - Plans a contact from a sampled gait loop and its nominal root travel.
* [Ground clearance of a skinned sole](algorithms/skinned-sole-clearance.md) - Follows foot skin weights and checks overlapping terrain triangles (D-227).
* [Activating a ragdoll from animation](algorithms/animated-ragdoll.md) - Starts each rigid body with its sampled pose and a velocity consistent with its joint anchors.
* [Attributing solved contact impulses](algorithms/contact-impulses.md) - Identifies the actor part and surface for a measured reaction and retains ambiguous contact balances.
* [First contact on a ballistic arc](algorithms/ballistic-impact.md) - Predicts the instant and owner of a capsule contact on fixed geometry.

* [Requesting district LODs from a moving camera](algorithms/paged-lod-requests.md) - Reuses cell visibility and requests the levels of individual source owners.
* [Publishing district LODs when their data becomes available](algorithms/publishing-paged-lods.md) - Updates affected source owners as the reader verifies and releases models and textures.
* [Keeping render entities when neighbouring objects change detail](algorithms/stable-lod-placements.md) - Preserves unaffected placements and measures GPU geometry during movement.
* [Updating the district camera index on page publication](algorithms/resident-visibility-index.md) - Repairs the render lookup only for cells whose geometry changes.
* [Conservative camera visibility during a district descent](algorithms/district-camera-visibility.md) - Filters the main camera at street level and tracks the GPU work saved.
* [Sharing district collision pages between observers](algorithms/physical-page-reservations.md) - Protects current readers when a physical reservation is reused.
* [Sound around a closed convex object](algorithms/exterior-acoustic-edges.md) - Checks both incident surfaces where a sound path follows an exterior corner.
* [Hearing an impact around city obstacles](algorithms/diffracted-city-contacts.md) - Follows the sound through one or two openings to a moving listener.
* [Selecting and releasing acoustic meshes for district rays](algorithms/paged-acoustic-rays.md) - Loads acoustic geometry only for candidate bindings and shares it across ordered queries.
* [Building acoustic triangle indexes on first use](algorithms/acoustic-surface-index.md) - Avoids preparing distant triangles until a resident sound path reaches their surface.
* [Preparing closed acoustic solids near a sound path](algorithms/acoustic-solid-regions.md) - Finds the neighbouring walls needed to certify a crossed obstacle.
* [Acoustic paths through authored rooms](algorithms/acoustic-room-portals.md) - Finds a feasible polyline through named apertures and bounds its geometric error.
* [Paris passage routing](algorithms/paris-passage-routing.md) - Resolve short sounds through several replicated doors.
* [Direct sound through city surfaces](algorithms/direct-sound-transmission.md) - Connects acoustic geometry, material energy fractions and the actual received waveform.
* [Reading a moving sound at a fractional delay](algorithms/moving-sound-delay.md) - Measures Doppler pitch and interpolation images in the rendered wave.
* [Independent footstep paths](algorithms/moving-footsteps.md) - Follow listener movement for each grounded contact.
* [Replicated ground material](algorithms/replicated-footfalls.md) - Resolve support at the regional heel event.
* [Sound from city contacts](algorithms/city-contact-sound.md) - Times an impact at a moving listener and shares the same samples between live and recorded playback.
* [Tyre scrub from lateral work](algorithms/tyre-scrub.md) - Drive one continuous sound from the four wheel contacts.
* [Continuous wall scrape on a vehicle](algorithms/wall-scrape.md) - Sum loaded sliding contacts on one chassis.
* [Lossless storage of the first district scene](algorithms/coarse-district-storage.md) - Reduces coarse geometry transfer while preserving every byte of the initial GLB.
* [Lossless storage of district collision meshes](algorithms/packed-collision-pages.md) - Preserves ordered positions and triangles with compact corner and indexed records.
* [Continuous approach to a moving lift](algorithms/lift-contact-clock.md) - Forecasts the first rig contacts and refines native sampling around their arrival.
* [Articulated joint frame conversion](algorithms/articulated-joint-frames.md) - Resolves endpoint orientation, signed hinge motion and principal swing ranges in a portable frame.
* [Articulated swing envelope](algorithms/articulated-swing-envelope.md) - Bounds diagonal swing and tests the response against a free joint.
* [Load transfer at first contact with a lift](algorithms/lift-contact-response.md) - Samples the loading of a rig for one tick after the first measured impact.
* [Articulated support footprint](algorithms/articulated-support.md) - Measures where the centre of mass projects relative to upward contacts.
* [Finding road axes between a junction and the bridge entrance](algorithms/junction-approaches.md) - Find additional survey links and measure the gaps before the road mesh.
* [Signal reservations for a straight queue](algorithms/road-signal-queue.md) - Check front entry and rear clearance.
* [Convoy promotion on a level approach](algorithms/road-convoy-promotion.md) - Transfer moving cars into the road solver before braking.
* [Sharing a signal with patrols and players](algorithms/road-patrol-crossing.md) - Wait for earlier crossings to clear on the same regional clock.
* [Vertical impulse balance at first chassis contact](algorithms/suspended-impact-balance.md) - Account for the wheel loads and gravity when measuring reaction.
* [Releasing posture motors on impact](algorithms/road-posture-release.md) - Hold sampled joint angles through flight and transfer control to passive joints.
* [Viscous damping at road rig hinges](algorithms/road-hinge-damping.md) - Resist relative rotation independently of posture control.
* [Receiving impact sounds over volatile snapshots](algorithms/road-impact-snapshots.md) - Recover recent nearby contacts without replaying duplicate strikes.
* [Grouping impact contacts](algorithms/road-impact-onset.md) - Keep a single voice through sustained support.
* [Applying a solved skeleton below an interpolated actor](algorithms/road-display-pose.md) - Recover world-space placement under the rendered walker.
* [Seated skin contact during a back rise](algorithms/rise-seat.md) - Fit the seat and lower legs while retaining every mapped joint.
* [Clear curled fingers before a supine palm plant](algorithms/rise-finger-clearance.md) - Lift low wrists on both visible body profiles.
* [Contact shadows for a fallen pedestrian](algorithms/recovery-shadows.md) - Project low capsules into the passer shadow draw.
* [Direct sun shadows during pedestrian recovery](algorithms/recovery-sun.md) - Test physical capsules against sunlight on the road.
* [Dressed walker shadow volumes](algorithms/municipal-walker-sun.md) - Fit the projected dimensions of the municipal rig.
* [Spatial skeleton encoding](algorithms/road-skeleton-replica.md) - Quantise and match body snapshots to a walker and tick.
* [Predicting the first patrol contact](algorithms/road-patrol-sweep.md) - Select a walking actor by continuous time of impact.
* [Starting a patrol after recovery](algorithms/patrol-restart.md) - Limit first steps and turn towards the route after standing.
* [Alternating shoe support after a road rise](algorithms/recovery-pivot.md) - Turn on a level landing before walking.
* [Lateral pressure during a recovery turn](algorithms/pivot-pressure.md) - Fit the pelvis shift across both support changes.
* [Fitting trunk rotation to a four-step pivot](algorithms/pivot-trunk.md) - Check the displayed skeleton against the shoe support polygon.
* [Chassis clearance during recovery](algorithms/recovery-chassis-forecast.md) - Sweep the car against rising and walking actors.
* [Binding a detailed skeleton to a reduced physical rig](algorithms/road-skeleton-binding.md) - Reconstruct anchor positions and local bone transforms.
* [Grounded rise from a solved human pose](algorithms/grounded-rise.md) - Reserve a walking position and keep anchors together through the rise.
* [Right a four-legged machine from a flank](algorithms/quadruped-rise.md) - Fold the legs before pivoting alongside the car.
* [Four-foot crawl from a recovered stance](algorithms/quadruped-stride.md) - Transfer weight and reserve the next step alongside a chassis.
* [Match a settled body to a recovery phase](algorithms/recovery-entry.md) - Align a one-shot rise with the physical pose.
* [Sagittal pressure from moving rigid segments](algorithms/segment-spin-pressure.md) - Include the rotation of each body in an estimate of required ground support.
* [Bounds on hand load during a rise](algorithms/rise-hand-load.md) - Check both horizontal coordinates and bound normal reactions at the hands.
* [Balance and vertical acceleration at foot transfer](algorithms/rise-transfer.md) - Reduce pressure error and limit mass acceleration with fixed foot plants.
* [Hinge alignment during a planted rise](algorithms/rise-hinge.md) - Align knees and elbows and reduce ankle error while keeping the foot planted.
* [Bridge deck intersections along a quay transect](algorithms/quay-deck-spans.md) - Locate stacked floors away from the survey centre.
* [Finite segment intersections and missing physical coverage](algorithms/scene-ray-coverage.md) - Reports source faces across object channels and identifies unobserved static terrain.
* [Sharing triangle indexes across object placements](algorithms/instanced-object-rays.md) - Preserves exact world-space crossings and source owners while reusing a model’s triangle tree.
* [Sharing fixed collision shapes away from a moving body](algorithms/native-static-instances.md) - Preserves source contacts while reusing distant native triangle meshes.
* [Planning district collision reads](algorithms/collision-read-planning.md) - Anticipates physical page arrival along the actor trajectory.
* [District content over HTTP](algorithms/district-http.md) - Streams verified files on demand and reuses them across visits.
* [Moving skyline windows](algorithms/paris-skyline-stream.md) - Reuse overlapping pages and preserve the previous view during loading.
* [Continuous municipal walker input](algorithms/paris-city-steps.md) - Pace held keys independently of camera refreshes.
* [Consecutive unimpeded Paris steps](algorithms/paris-stride-evidence.md) - Reconstruct strides across confirmed reversals.
* [Project shared Paris walker feet into the municipal atlas](algorithms/paris-walker-frame.md) - Convert local walker feet into municipal coordinates.
* [Paris municipal page streaming](algorithms/paris-atlas-stream.md) - Commit district cells with visible geometry.
* [Paris landmark streaming](algorithms/paris-landmark-stream.md) - Select the Eiffel tower independently of local geometry.
* [Paris landmark night lighting](algorithms/paris-landmark-night.md) - Recover face lighting on the streamed Eiffel tower.
* [Paris survey stream](algorithms/paris-survey-stream.md) - Resolve a named route and stream a moving scene by distance.
* [Paris walking window reuse](algorithms/paris-walk-stream.md) - Reuse an exact atlas selection between nearby physical controller positions.
* [Paris walking camera pages](algorithms/paris-walk-views.md) - Include distant visible scene pages in a local walking selection.
* [Paris camera bounds hierarchy](algorithms/paris-camera-index.md) - Reject groups of scene pages while preserving per-view directory order.
* [Paris camera index startup](algorithms/paris-camera-startup.md) - Prepare the camera hierarchy between draws while serving exact flat queries.
* [Paris camera startup groups](algorithms/paris-camera-groups.md) - Cull consecutive page groups while the full camera hierarchy builds.
* [Paris shared camera traversal](algorithms/paris-camera-traversal.md) - Select pages in eye order while sharing branch and page bounds.
* [Paris walking turns during page reads](algorithms/paris-walk-turns.md) - Stage side views and compare pending frames to full residency.
* [Paris encoded page cache](algorithms/paris-page-cache.md) - Reuse verified scene payloads within a reader byte budget.
* [Exposure while entering the Grenelle passage](algorithms/paris-city-exposure.md) - Adapt the municipal camera in stops.
* [Passage daylight on animated visitors](algorithms/paris-passage-skin.md) - Integrate visible aperture arcs after skinning.
* [Grenelle courtyard sky visibility](algorithms/paris-court-sky.md) - Bake first-wall horizons from the roof opening.
* [Daylight at both ends of a covered passage](algorithms/paris-city-passage-light.md) - Reuse the Passy integral for paving, walls and ceiling.
* [Paris courtyard page](algorithms/paris-city-courtyard.md) - Stream paving, passage lining and authored fittings.
* [Paris skyline pages](algorithms/paris-skyline-pages.md) - Preserve building triangles with per-building precision.
* [Shared terrain normals](algorithms/paris-terrain-normals.md) - Match continuous terrain shading across loaded pages.
* [Joining terrain windows](algorithms/paris-terrain-seams.md) - Join native samples across aligned windows before assigning quads to pages.
* [Terrain coverage rectangles](algorithms/paris-terrain-coverage.md) - Merge complete terrain quads before measuring horizontal coverage.
* [Terrain raster blocks](algorithms/paris-terrain-blocks.md) - Stage sparse sample blocks and reconstruct one mesh page with its neighbours.
* [Municipal terrain sample windows](algorithms/paris-terrain-windows.md) - Merge bracketing terrain samples across cells without duplicating raster borders.
* [Terrain catalogue matching](algorithms/paris-terrain-catalogue.md) - Cross-check catalogue tile names, projected polygons and native raster corners before planning.
* [Checking stepped streets in the Paris visit](algorithms/paris-stepped-streets.md) - Validate a complete crossing of measured kerbs separately from continuous grades.
* [Stitching the Passy bridge deck](algorithms/paris-deck-stitch.md) - Close float32 seams while preserving published grid samples.
* [Two-sided bridge patrols](algorithms/paris-bridge-patrols.md) - Compare distributed pavement tracks with the concentrated junction.
* [Paris street fragments](algorithms/paris-street-fragments.md) - Locate and replay partial grades on excluded streets.
* [Grade continuity along a centreline](algorithms/paris-grade-continuity.md) - Follow compatible heights across overlapping support intervals.
* [Resumable street search](algorithms/paris-street-search.md) - Bound work per call while searching documented links or geometric chains.
* [Ordered Paris street neighbourhoods](algorithms/paris-city-itinerary.md) - Link S7 stops through one continuous endpoint chain.
* [Bounded Paris grid replay batches](algorithms/paris-grid-batches.md) - Continue long grid sessions across bounded requests.
* [Paris checkpoint gaps](algorithms/paris-checkpoint-gaps.md) - Measure municipal target distances to street segments and test direct floor connections.
* [Paris endpoint obstruction](algorithms/paris-endpoint-clearance.md) - Detect unreachable capsule poses and replay shorter approaches on a single plane.
* [Continuous approaches to a Paris stop](algorithms/paris-stop-routes.md) - Replay both parts of a street through a turn to a separately tested stopping point.
* [River page clipping](algorithms/paris-river-pages.md) - Partition the Seine while keeping the crossing under one owner.
* [Terrain and water union](algorithms/paris-surface-union.md) - Separate shared and uncovered area per district and cell.
* [Paris Data boundary overlap accounting](algorithms/paris-official-footprint.md) - Count the measured 7/15 overlap once in the official footprint.
* [Paris masonry texture](algorithms/paris-bank-texture.md) - Retain UV seams and verify the streamed masonry against the original PNG.
* [Paris bank colour pages](algorithms/paris-bank-pages.md) - Preserve vertex gradients and vertical faces in whole-object pages.
* [Passy shoreline continuation](algorithms/paris-passy-shore.md) - Join four archived shoreline edges to the illustrative bank.
* [Reuse verified road texture conversions](algorithms/paris-finish-cache.md) - Rebuild changed channels independently of city geometry.
* [Paris pilot layer inventory](algorithms/paris-city-inventory.md) - Measure sparse geometry and shared page bytes by district.
* [Sparse Paris footprint pages](algorithms/paris-city-footprint.md) - Measure how much of each grid cell lies in each district.
* [District paging](algorithms/district-paging.md) - Loads urban geometry by distance and verifies support during a descent.

* [Exact client-side prediction](algorithms/exact-client-prediction.md) - A client predicts its own vehicle with no visible correction, because the server applies exactly the steps the client sent and never makes one up.
* [Bounded WebTransport datagram read-ahead](algorithms/datagram-read-ahead.md) - Keep eight reads outstanding on a browser state lane and process their results in issue order.
* [Alternating volatile transforms under datagram pressure](algorithms/datagram-transform-pressure.md) - Measure savings and transform age when a two-part publication exceeds free space.
* [Deferring repeated walking datagrams](algorithms/walk-repeat-pressure.md) - Use browser writer capacity to skip redundant prefix offers while preserving the next new command.
* [Pacing walking input from regional queue reports](algorithms/walk-queue-pacing.md) - Adjust page or worker deadlines during sustained motion using reported queue depth.
* [Prioritizing walking poses in a split state queue](algorithms/walk-split-queue.md) - Compare transmission order with fixed slots, including displaced components and loss.
* [Replaying encoded walking updates under changing service rates](algorithms/walk-byte-service.md) - Measure the cost of a repeat for other components in a byte queue.
* [Inferring pending payload from datagram queue snapshots](algorithms/datagram-pending-suffix.md) - Test a constant record charge and bound removals between samples.
* [Matching evicted components to later datagram reads](algorithms/datagram-field-replacement.md) - Compare encoded values and browser acceptance after queue eviction.
* [Replaying eviction across split state offers](algorithms/datagram-finite-replay.md) - Trace record identities and components shifted across a split.
* [Scheduling the second walking step](algorithms/walk-second-step.md) - Share a fixed-step clock between the regular walking timer and a timeout or frame callback.
* [Replaying ordered walking service slots](algorithms/walk-service-slots.md) - Bound contiguous gateway coverage and replay both service slots per regional tick.
* [Presenting the first steps after a walking drain](algorithms/walk-restart-view.md) - Pace visible movement while keeping the sender unchanged.
* [Displaying a confirmed walking prefix through a turn](algorithms/walk-turn-prefix.md) - Compare stationary contact and free reversals.
* [Verifying paired replay identities](algorithms/replay-identity.md) - Compare verified workloads and authoritative outcomes across presentation tiers.
* [Attributing presented frames to input](algorithms/frame-events.md) - Correlate player input with reported visible effects while preserving gaps.
* [Reserving visual preparation memory](algorithms/visual-reservations.md) - Bound concurrent preparation bytes and share compatible work.
* [Publishing visual replacements between frames](algorithms/visual-publication.md) - Keep the current drawable while a replacement waits for upload.
* [Verifying visual input before decoding](algorithms/verified-delivery.md) - Bound decoding and deliver only to surviving observers.
* [Acknowledging submitted visual uploads](algorithms/upload-acknowledgements.md) - Keep queued progress separate from completed uploads.
* [Measuring page activity between walking frames](algorithms/walk-frame-gaps.md) - Locate prediction work and replay observed timer opportunities.
* [Bounding event totals under one clock offset](algorithms/clock-window-totals.md) - Sweep shared clock offsets to count events and outstanding promises.
* [Pairing browser and compositor clock intervals](algorithms/paired-clock-cells.md) - Bound stage counts under a shared compositor correction.
* [Linking a walking draw to Chromium presentation feedback](algorithms/walk-presented.md) - Match animation identifiers and measure delay through composition.
* [Deciding on a single projected draw from completed sends](algorithms/walk-projection-timer.md) - Recheck the budget at timer delivery.
* [Fitting extra walking draws before prediction resumes](algorithms/walk-projection-capacity.md) - Intersect page and compositor slots and check camera travel.
* [Bounding camera travel from linked frame times](algorithms/walk-restart-travel-bound.md) - Test whether a peak displacement can cover regional motion within a percentile tolerance.
* [Bounding early walking recovery from the first usable draw](algorithms/walk-early-reach.md) - Separate time lost waiting for confirmation from limited movement after receipt.
* [Estimating walking progress from the admission clock](algorithms/walk-admission-clock.md) - Limit the early target by estimated service and the delivered tail.
* [Estimating walking progress from local receipt](algorithms/walk-receipt-clock.md) - Compare the first delivered update with the regional admission clock under jitter and loss.
* [Repeating the first walking admission](algorithms/walk-admission-repeat.md) - Measure how late a copy can recover a lost update at equal send count.
* [Reserving a walking admission repeat](algorithms/walk-admission-reserve.md) - Recover one send only when a newer cumulative tail covers a waiting update.
* [Tracing a walking notice through the datagram buffer](algorithms/walk-admission-buffer.md) - Bracket packet construction for a first notice and a timed copy, including ordinary state eviction.
* [Publishing a private walking prefix in spatial Paris](algorithms/walk-private-opening.md) - Limit reliable refill evidence to the current controller.
* [Binding a walking advisory to a controlling session](algorithms/walk-private-advisory.md) - Reject private samples after session replacement or authority transfer.
* [Limiting visible prediction after a controller change](algorithms/walk-handoff-display.md) - Compare display response while preserving physical replay and numbered sends.
* [Correcting a predicted remote root](algorithms/remote-root-correction.md) - Reconcile the displayed translation at a packet boundary while preserving absolute samples.
* [Identity defaults in volatile transforms](algorithms/state-identity-defaults.md) - Omit unit scale and identity rotation for opted-in readers and expand them independently on receipt.
* [Lossless transform layouts within a State datagram](algorithms/state-transform-layouts.md) - Reconstruct complete State bytes without previous packets.
* [Transform freshness across periodic loss phases](algorithms/burst-phases.md) - Counts simultaneous stale entities for every burst offset.
* [Ordering independent datagrams across State boundaries](algorithms/datagram-overlap.md) - Minimize shared entities across the next packet boundary.
* [Keeping transforms in the same datagram slots](algorithms/state-packet-slots.md) - Preserves surviving transform slots when packet limits permit.
* [Checking capsule clearance between displayed positions](algorithms/walk-display-sweep.md) - Sweep the display path separately from the physical capsule.
* [Updating one kinematic walker during prediction replay](algorithms/walk-kinematic-replay.md) - Refresh collider positions and scene queries after a swept move.
* [Pairing a private walking sample with a public pose](algorithms/walk-sample-pairing.md) - Apply public acknowledgements independently of private delivery.
* [Committing a walking sample at WebSocket handoff](algorithms/walk-websocket-writer.md) - Recheck the grant after a blocked public write.
* [Rechecking a private walking sample at gateway dispatch](algorithms/walk-advisory-dispatch.md) - Invalidate pending and prepared copies across route changes.
* [Reusing a validated walker transfer history at confirmation](algorithms/walk-confirmation-history.md) - Compare historical scans with checks for the current home leg.
* [Replaying walker saves across two fixed files](algorithms/walk-journal-slots.md) - Test interrupted writes and compare two durable boundaries per tick.
* [Selecting the audience for a walking authority companion](algorithms/walk-authority-audience.md) - Test private membership and replacement while the walker remains public.
* [Reading an opening notice independently of a walking pose](algorithms/walk-opening-notice.md) - Validate a single frozen prefix before pose filtering.
* [Replaying cumulative walking admissions](algorithms/walk-cumulative-admission.md) - Test later FIFO extensions against one consistent notification clock per replay.
* [Separating walking travel limits from admission gaps](algorithms/walk-projection-limits.md) - Compare the same projected displays with instantaneous targets and confirmed paths.
* [Bounding the visible error of historical walking replays](algorithms/walk-replay-floor.md) - Test whether replay prefix selection could meet the moving target.
* [Bounding the time for a walking admission notification](algorithms/walk-notification-budget.md) - Sweep clock alignments across fixed update and presentation opportunities.
* [Bounding the displayed lead on a closed-door approach](algorithms/walk-approach-draws.md) - Rebuild the pending path on recorded draws.
* [Replaying a shared regional admission deadline](algorithms/tag-admission-deadline.md) - Test one release time against two channel sends.
* [Predicting pending steps from an observed opening](algorithms/walk-local-opening.md) - Measure speculative travel against a stationary anchor and recorded restart.
* [Preparing a bounded camera sweep while idle](algorithms/walk-idle-sweep.md) - Rechecks the frozen target and collision state before the next draw.
* [Bounding walking corrections across draws](algorithms/walk-catchup-view.md) - Follow the timed projection and return to ordinary walking under one travel limit.
* [Replaying bounded remote walking motion](algorithms/walk-operator-motion.md) - Compare short horizontal predictions from observed player ticks on a fixed presentation schedule.
* [Showing admitted walking steps during drain](algorithms/walk-drain-view.md) - Limit the presented path by pose age and the confirmed admission tail.
* [Bounding camera lag under a horizontal jump limit](algorithms/camera-jump-bound.md) - Separate ordinary lag from delay forced by a per-draw displacement limit.
* [Projecting admitted walking motion for display](algorithms/admitted-display-projection.md) - Compare short extrapolations with the confirmed foot alone.
* [Replaying walking inputs with elapsed simulation credit](algorithms/walk-service-credit.md) - Compare gateway and regional input timing under a bounded 60 Hz time budget.
* [Bounding walk offers under recorded and simulated feedback](algorithms/walk-offer-replay.md) - Determine the earliest send for each stalled prefix and the deadlines a single packet schedule can meet.
* [Matching receipts to distinct sends](algorithms/distinct-receipts.md) - Check whether every feasible assignment of repeated packets preserves a delivery deadline.
* [Bounding the first walking step after rest](algorithms/bounded-walk-start.md) - Limit elapsed time inherited from a neutral interval when the page begins moving.
* [Arcade kart physics](algorithms/arcade-kart-physics.md) - A small kart model with drifting, three mini-turbo levels, crests and tricks, starts and slipstreams, made of a forward speed, a sideways slide, a heading and a height.
* [Capsule contacts with impulses](algorithms/capsule-contacts.md) - Two bodies in the plane, each a capsule with a mass and a moment of inertia, touch — they are pushed apart and exchange one impulse at the contact point, with restitution and friction, so that a knock pushes, slows and spins each by where it lands.
* [Timedemo bench](algorithms/timedemo-bench.md) - A benchmark that draws the same frames on every machine by stepping a deterministic simulation once per frame and drawing off screen.
* [Land around a track](algorithms/land-around-a-track.md) - Hills generated from noise that stay flat along a circuit and fade out at the edge of the modelled land, with a knoll and a lake placed in the room the circuit leaves inside its loop.
* [Sculpted scenery](algorithms/sculpted-scenery.md) - Static scenery built from simple shapes, painted through vertex colours and merged into one mesh per material and patch of land, so that thousands of objects cost a few dozen draws.
* [Aggregate thinning](algorithms/aggregate-thinning.md) - Draw a crown with fewer, larger leaves as it draws away — in two steps of nested subsets, or piece by piece, so that nothing jumps and as much of the sky stays hidden.
* [Connected pieces in source order](algorithms/piece-labels.md) - Label connected mesh pieces across seams and reuse their bounds at several densities.
* [Light through a leaf](algorithms/leaf-light.md) - Light a leaf by what the side facing the eye reflects and by what comes through from the other side, with a ratio for each colour, so that a crown against the sun is not black.
* [A crown's own shade](algorithms/crown-shade.md) - Tell how much of the sun gets to a leaf inside its crown from four numbers in each cell of a small grid, where shadow maps are too coarse to tell one leaf from the next.
* [Crown pictures](algorithms/crown-pictures.md) - Show a far tree as a picture of itself made at load from 25 sides, that hides as much of the sky and sends as much light as its leaves do, wherever the eye and the sun are.
* [From a crown's leaves to its picture](algorithms/crown-passage.md) - Change a tree from meshes to a picture of itself while its leaves go one by one, with an opacity that keeps the sky it hides the same all the way.
* [Blended solids](algorithms/blended-solids.md) - Organic shapes — a figure, cloth over limbs — made of round cones, ellipsoids and boxes blended by a signed distance field and meshed by surface nets, painted by the piece nearest each point or by paint volumes.
* [Grenelle static tree reduction](algorithms/grenelle-tree-reduction.md) - Select a geometry reduction by projected coverage.
* [Area-stratified foliage on the Grenelle banks](algorithms/grenelle-leaf-patches.md) - Preserve leaf area under a fixed triangle budget.
* [Passy window reflections on wet pavement](algorithms/passy-shop-mirror.md) - Trace the room through the first visible wet reflection aperture.
* [Diffuse light from recessed Passy windows](algorithms/passy-shop-light.md) - Share window irradiance between the recessed sill and both pavement meshes.
* [Interior mapping for Passy shop windows](algorithms/passy-shops.md) - Project the display, pendant and shelves at distinct depths.
* [Upper windows and masonry on the streamed Passy blocks](algorithms/passy-upper-floors.md) - Reconstruct the room and curtain separately behind the glass.
* [Fixed daylight shadows from streamed Passy blocks](algorithms/passy-block-sun.md) - Reuse the building depth projection for the street and vehicles.
* [Passy pedestrian signals](algorithms/passy-signals.md) - Face the standing figures toward the crossing.
* [In-flight motor handoff](algorithms/motor-handoff.md) - Drain pending emissions on a live lane replacement.
* [Passy motor selection](algorithms/passy-motor.md) - Keep two nearby motors audible through a change in distance rank.
* [Passy convoy display](algorithms/passy-convoy.md) - Batch the moving parts of seven regional followers.
* [Passy rear light cues](algorithms/passy-brake-lights.md) - Brighten upper tail lamps during slowing and local yielding.
* [Animated pedestrian clearance](algorithms/passy-clearance.md) - Bound skin separation from each displayed car.
* [Quantized street guidance](algorithms/paris-street-guidance.md) - Compensate float32 drift in offline commands.
* [Foot axis support on the Passy avenue](algorithms/passy-axis-support.md) - Resolve grounded ray misses on flat triangles.
* [Waiting stance at Passy](algorithms/passy-stance.md) - Fit idle passers to the lowered crossing.
* [Passy facade reflections in car glass](algorithms/passy-front-reflections.md) - Intersect reflected rays with the streamed shop fronts.
* [Lighting reflected Passy fronts](algorithms/passy-front-light.md) - Evaluate the wall lighting at the reflected hit.
* [Reflected shops and projecting Passy balconies](algorithms/passy-front-detail.md) - Resolve projecting geometry and continue rays through window openings.
* [Water film on the streamed Passy avenue](algorithms/passy-avenue-film.md) - Reflect shop fronts and sky over wet asphalt and paint.
* [Aggregate and crossing wear on streamed Passy asphalt](algorithms/passy-aggregate.md) - Reuse the bridge colour below paint and rain.
* [Continuous municipal pavement at Passy](algorithms/passy-paving.md) - Keep concrete and drying in phase at the shopfront seam.
* [Wind-driven shelter on municipal Passy paving](algorithms/passy-rain-shadow.md) - Project rain onto both pages from the regional wind.
* [Regional streaks over the municipal Passy street](algorithms/passy-shower.md) - Animate a sheltered field from the replicated tick.
* [Shared overcast sky for municipal Paris](algorithms/paris-overcast.md) - Synchronise the dome, light and reflections with regional cloud cover.
* [Convoy reflections on the wet Passy avenue](algorithms/passy-car-reflections.md) - Test moving bodywork and tyres before the reflected shops.
* [Daylight car glazing](algorithms/road-glass.md) - Reflect the existing daylight sky in the convoy windows.
* [Swept car paint](algorithms/road-paint.md) - Preserve stamped folds and round the sky highlight.
* [Passy roof profiles](algorithms/road-profiles.md) - Select a cabin silhouette per regional slot.
* [Seated Passy driver](algorithms/road-driver.md) - Fit a fixed pose into the shared traffic trim.
* [Tinted Passy cabin](algorithms/road-cabin.md) - Show seats behind daylight glass with a closed interior.
* [Compact hatchback](algorithms/road-body.md) - Sweep body panels around independent wheels.
* [Passy car sun shadows](algorithms/passy-car-sun.md) - Test moving chassis volumes against the direct sun ray.
* [Road vehicle contact shadows](algorithms/road-contacts.md) - Fit a shared tyre and chassis footprint to the local road.
* [Yielding to the island visitor](algorithms/island-traffic.md) - Stop one local car at the bridge crossing and release it after the visitor passes.
* [Rain cover for Grenelle paving](algorithms/grenelle-rain-cover.md) - Retain dry material under the passage ceiling and Passy awnings.
* [Moving Passy street shadows](algorithms/passy-sun.md) - Reproject two batches as the sun moves.
* [Passy trading hours](algorithms/passy-hours.md) - Seek daylight and bookshop shutters from the region clock.
* [Paris regional shower and surface drying](algorithms/paris-weather.md) - Seek weather on the replicated region clock.
* [Grenelle river slopes](algorithms/grenelle-river-slopes.md) - Generate and filter three drifting scales of periodic waves.
* [Seine rain impacts](algorithms/grenelle-river-impacts.md) - Distort water reflections at actual rain hits.
* [Grenelle roof refinement](algorithms/grenelle-roofs.md) - Fit sloped surfaces around courtyards.
* [Tree cards](algorithms/tree-cards.md) - Woods drawn as crossed cards with side views baked from the original geometry and materials.
* [Spatial batches](algorithms/spatial-batches.md) - Split static placements into a bounded number of independently culled meshes while preserving original instance indices.
* [Cutout atlas preparation](algorithms/cutout-atlas.md) - Stream linear tiles into a mip chain and use one selected alpha value to answer repeated coverage tests.
* [Indexed orthographic views](algorithms/indexed-views.md) - Reuse projected vertices or a shorter list of submitted corners while preserving edge, depth and material tests.
* [Filtered cutout coverage](algorithms/filtered-cutout.md) - Calibrate lower alpha levels against the visible fraction of each linearly filtered picture.
* [Particle pool](algorithms/particle-pool.md) - Reuse camera-facing squares and shared materials for sparks, smoke and flames.
* [Particle variation by address](algorithms/particle-variation.md) - Reproduce visual samples for a particle when sibling emissions are reordered or skipped.
* [Far sound field](algorithms/far-sound-field.md) - What is far from a cube heard as an ambisonic field made once at its centre and decoded for each listener through virtual loudspeakers turned with the head, in two bands: the far world costs a listener the same for 32 emitters or 1 024.
* [Measured ears through virtual loudspeakers](algorithms/measured-ears.md) - Headphones through a measured head (SADIE II's KEMAR): each way keeps its own measured time between the ears and is shared among 54 virtual loudspeakers filtered once each, so the cost does not grow with the ways.
* [Sound faces from meshes](algorithms/sound-faces.md) - The faces sound meets from an object's acoustic and collision meshes: triangles paired into quads, faces of one plane that share a side made one sheet (no edge, a reflection that crosses, one scatter), a tree of boxes over them: a surface sounds and costs the same however finely its mesh is cut.
* [Sound ways](algorithms/sound-ways.md) - The ways a sound takes among flat faces — straight, through, round the loudest edge (Maekawa from the Fresnel number, continued into the lit side) or round two, mirrored from an image source and from the image of an image — chosen by what the ways are, so that nothing steps behind an edge and the faces' order changes nothing.
* [Portable sound recipes](algorithms/sound-recipes.md) - Bounded takes on spatial emitters with live note, level and speed control.
* [Recorded voices and their levels of detail](algorithms/recorded-voices.md) - Voices from recordings a world gives — loops following a speed or a load, one-shots drawn for each blow, over a synthesised layer — each clip kept at mipmaps of its rate, the coarsest that holds what the air leaves played from afar, with nothing heard at a change.
* [Sound shared among threads](algorithms/sound-threads.md) - An engine's emitters shared among a pool of threads kept from block to block — ways found by whoever is free, voices and ways carried by fixed groups of emitters into mixes added in order — so that any number of threads gives the same samples.
* [Space decay from rays](algorithms/space-decay-rays.md) - How long the space round a listener rings, found from its faces: rays bounce from face to face until they leave for the sky, and the energy still in flight gives each band's decay, kept up to date a few rays a block.
* [Sound delay lines](algorithms/sound-delay-lines.md) - Each emitter's voice in a ring of its own, each way reading it as far back as it is long, so that delay, Doppler and an echo's own shift need no rule; a moving emitter's trail; ways found in staggered blocks, gliding between, ranked by loudness under a budget.
* [Contact voices](algorithms/contact-voices.md) - Which contacts get one of a few voices — only one that reaches the ears by a real way, and only from a voice heard less — with each contact's strength and grain drawn from whose contact it is.
* [Feedback delay reverberation](algorithms/feedback-delay-reverb.md) - Eight prime-length lines mixed by a Householder matrix, each keeping per turn what a decay at 250 Hz, 1 kHz and 4 kHz asks of its three bands, solved for gently parted bands and capped at twice the longest decay.
* [Loudness mastering](algorithms/loudness-mastering.md) - A render made into a file without falsifying it: faded ends, one gain to a BS.1770 loudness capped by a true-peak ceiling, triangular dither, 16 bits.
* [Closed-form gaze calibration](algorithms/closed-form-gaze-calibration.md) - Fits one person's map from what is read of their eyes to a point of the screen, as a ridge regression solved in one step from a few looks at known targets.
* [Filter with two states](algorithms/fixation-gated-filter.md) - Steadies a stream of gaze points by averaging while the eye rests and forgetting at once when it jumps.

## Oracles

* [Trame workspace checks](oracles/trame-workspace.md) - Compare the Cargo inventory and active tests with a local selection across libraries and executables.

* [Blood procedural parity](oracles/blood-pilot.md) - Check a native and Wasm asset against the production oak and expose any difference in branch arithmetic.

* [Bridge albedo error by distance](oracles/paris-road-codecs.md) - Compare the rendered road against a lossless colour reference.
* [Passy inventory reproducibility](oracles/paris-city-rebuild.md) - Check mixed material edits against independent cold builds.

* [Stream the Passy avenue and bookshops](oracles/paris-city-passy.md) - Check street geometry, displays and eviction.
* [Animated outfit comparison](oracles/passy-walker-sun.md) - Compare shadows with the skinned mesh over two strides.
* [Replace a resident Paris skyline page](oracles/paris-skyline-reload.md) - Compare a roof edit with a fresh Three.js load.

* [Checking hair hierarchy removal in Chromium](oracles/passer-hair.md) - Compares transforms, submitted meshes and pixels in a shared scene.
* [WebTransport datagram packetization](oracles/datagram-packetization.md) - Bounds the time a state fragment spends waiting for QUIC packet construction.
* [Dating a Paris history eviction](oracles/tag-live-age.md) - Join two SDK sessions to gateway ingress, regional captures and durable outcomes.
* [Measuring a shared minimum wait in Paris](oracles/tag-paced-wait.md) - Pair regional publication and the following tick under two admission schedules.
* [Paris reader circuit](oracles/paris-reader-circuit.md) - Compare streamable bytes at equal active sets for two simulated hours.
* [Paris continuous run memory](oracles/paris-run-memory.md) - Check settled frames and process coverage across the outbound run.
* [Paris four-worker convergence](oracles/paris-district-load.md) - Recompute update latency, recovery and traffic as 64 players gather and disperse.
* [Paris district endurance](oracles/paris-district-endurance.md) - Compare repeated concentrations on four persistent workers.
* [Paris four-worker restart](oracles/paris-district-restart.md) - Compare a replaced district with three uninterrupted districts and 128 SDK players.
* [Walking crowd in a browser](oracles/walking-crowd.md) - Measure skin displacement, image differences and time to act alongside 512 animated characters.
* [Native playout of a crowded Paris visit](oracles/paris-district-playout.md) - Measure freezes and position errors across recorded and impaired State arrivals.
* [Repeating a walking pose in encoded Paris state](oracles/walk-split-budget.md) - Measure bytes, slots and duplicate receipts with the server splitter.
* [Timing a reserved walking admission](oracles/walk-admission-dispatch.md) - Compare recorded offers, local timer delivery and encoded bytes.
* [Measuring datagram construction during a walking restart](oracles/walk-datagram-clock.md) - Bound counter increases by the admission deadline with a periodic sampler and matched offer-only controls.
* [Replaying a walking admission timer at the gateway outbox](oracles/walk-admission-outbox.md) - Pair state delivery and queue delay with a timed copy.
* [Walking samples on three loopback WebTransport connections](oracles/walk-quic-loopback.md) - Follow controller replacement with the original socket and observer still connected.
* [Numbered walking steps from Chromium to Paris and back](oracles/walk-browser-loopback.md) - Compare both regional links during one live browser exchange per direction.
* [Replicated Grenelle door during walking recovery](oracles/door-recovery.md) - Check scope loss, obsolete snapshots and reopening on the page and Worker.
* [Single-region control for a transferred walker](oracles/threshold-control.md) - Replay the recorded strides and door edits with one writer.
* [Door crossing and first presentation after network restoration](oracles/door-crossing-return.md) - Join both door crossings to acknowledged positions and presented frames.
* [Paced camera clearance](oracles/paced-camera-clearance.md) - Sweep recorded and paced camera segments through drain release.
* [Replaying private walking samples in the browser sender](oracles/walk-private-feedback.md) - Check command retention and retries after delayed feedback and grant replacement.
* [Walking through an interrupted simulated transport](oracles/walk-transport.md) - Recompute offers, pose receipts and recovery with a shared virtual clock.
* [Aligning walking frames to Chromium tasks and displays](oracles/walk-display-timeline.md) - Compare recorded and held feet under bounded clock offsets.
* [Measuring extra walking draws on opening and pose receipt](oracles/walk-draw-trigger.md) - Check promoted callbacks, visible response and main-thread work.
* [Walking deadlines in the authority queue](oracles/walk-authority-credit.md) - Check occupancy and movement times against captured input packets.
* [Walking recovery after input saturation](oracles/walk-resumption.md) - Reconstruct the input window, check regional admission and compare the two feet by time and by command.
* [Scoring walking notice corrections across draws](oracles/walk-notice-draws.md) - Compare draw starts, rendering completion and bounded travel.
* [Replaying fractional walking starts](oracles/walk-starts.md) - Compare both walking clocks on the same captured callbacks through 50 cm.
* [Walking acknowledgements after deferred service](oracles/walk-feedback.md) - Locate the first changed sender prefix and the first changed drain decision.
* [Regional score publication](oracles/regional-score-publication.md) - Pairs durable score revisions, gateway enqueue times and observations on individual public SDK connections.
* [Shooter transform freshness at browser frames](oracles/shooter-draws.md) - Compares SDK poses at fixed callback boundaries with and without transform projection.
* [WebTransport State packet replay](oracles/state-packets.md) - Checks split boundaries and reliable fallback under simulated loss.
* [Prepared State over local WebTransport](oracles/state-loopback.md) - Compares local datagrams and stream frames with offline packet boundaries and SDK poses.
* [Sender CPU for State grouping and encoding](oracles/state-sender-cpu.md) - Compares split costs and final encoding over identical batches.
* [Replaying Rust State packets in Chromium](oracles/state-browser.md) - Compares decoded bytes, SDK events, sampled poses and elapsed time across both orders.

* [The render bench](oracles/render-bench.md) - Proves that a fidelity tier holds its frame-time budget on a machine, and records what was drawn.
* [Paired S6 city evidence](oracles/paris-s6-evidence.md) - Recheck two visits, registered camera paths and nine paired views.
* [Draw intervals on the live S6 walk](oracles/paris-s6-draw.md) - Locate slow frames on the traveller and witness pages.
* [Grenelle local footstep replay](oracles/paris-s6-footsteps.md) - Recompute the route cadence and compare worklet attacks with a material control.
* [Live Grenelle material crossings](oracles/paris-live-materials.md) - Recheck recorded PCM and software timing on both browser predictors.
* [Grenelle route geometry](oracles/grenelle-route-geometry.md) - Locates playable surfaces, bank crossings and mapped courtyard boundaries.
* [Viaduct detail in motion](oracles/viaduct-motion.md) - Isolate model changes during a camera turn and approach at two resolutions.
* [Surface budgets](oracles/surface-budgets.md) - Check the material pyramid, its worker transfer and reversible shading on the graded river bank.
* [Browser rendering checks](oracles/render-modules.md) - Compare relief, foliage, depth and resolution changes on synthetic charts.
* [Grenelle quay delivery](oracles/grenelle-quay-delivery.md) - Checks pavement widths and slopes along each southern bank level.
* [Grenelle quay access](oracles/grenelle-quay-access.md) - Replays both approaches with the browser capsule and checks return clearance.
* [Directed road and tunnel portal stations](oracles/paris-road-stations.md) - Pin a measured road axis and two independently supplied portal sections.
* [Grenelle junction and bridge approach evidence](oracles/grenelle-junction-traffic.md) - Check road endpoints and direction evidence at both junctions.
* [Grenelle road braking](oracles/grenelle-road-braking.md) - Measures a four-wheel chassis on the verified bridge triangles with dry and wet tyre calibrations.
* [Grenelle visible wheel contacts](oracles/grenelle-wheel-view.md) - Checks the four suspension rays against the bridge tarmac and renders their contact points.
* [Paris tunnel drive](oracles/paris-tunnel-drive.md) - Compares a finite cover with the same open road on a shared vehicle clock.
* [Pedestrian impact](oracles/pedestrian-impact.md) - Measures contact time, penetration and rebound on a moving or stationary bonnet.
* [Quadruped side contacts](oracles/quadruped-side.md) - Check both flanks of the suspended vehicle on 100 approaches.
* [Quadruped replay](oracles/quadruped-replay.md) - Render the contact, roll and continuous crawl on the 60 Hz road clock.
* [Physics golden file](oracles/physics-golden.md) - Proves that the kart physics gives the same bits natively and in WebAssembly, which exact prediction relies on.
* [Soundscape verify](oracles/soundscape-verify.md) - Proves that a render of a scene is reproducible, does not clip, is as loud as asked, keeps a side source on its side and swaps it when the head turns, and hears the train come, pass on the right and go.
* [Sound against another engine](oracles/sound-against-reference.md) - Measures osage's sound beside another engine's captures of the same controlled scenes, figure for figure, and judges both by a blind listening test fixed before it runs.
* [The gaze bench](oracles/gaze-bench.md) - Measures how well each gaze estimator finds where a person looks on a dot-target task, and checks itself against a simulated person whose gaze is known.

## Elsewhere in the repository

Decisions, design notes and research surveys are in `design/` and `research/` at the root of the repository; they join this bundle in a later version of the profile.
* [Cygnes fixed sun casters](algorithms/cygnes-casters.md) - Cache detailed tree shadows independently of camera distance.
* [Streamed Bir-Hakeim shadow](algorithms/paris-bridge-shadow.md) - Refresh a stationary depth map only when a new bridge mesh enters the city replay.
* [Cygnes filtered path shadows](algorithms/cygnes-pcf.md) - Integrate detailed crown shadows over the stone path.
* [Cygnes distant tree cards](algorithms/cygnes-cards.md) - Reuse the bank tree silhouette at distant island roots.
* [Planting the upstream Eiffel bank](algorithms/eiffel-bank-trees.md) - Frame the tower from the island crossing with the existing crown views.
* [Cygnes crown preparation](algorithms/cygnes-crown-preparation.md) - Generate distant tree views in a worker on lighting selector intent.
* [Grenelle opaque draw order](algorithms/grenelle-opaque-order.md) - Reject hidden sky and river samples with ordinary scene depth.
* [Seine mirror reuse during a short step](algorithms/grenelle-river-motion.md) - Reproject distant night reflections during small horizontal steps.
