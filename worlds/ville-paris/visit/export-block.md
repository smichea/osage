<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Load the mapped Grenelle block in Ville-Paris

From the repository root, with the locked Three.js package installed, run these commands. The exporter reads the bundled map extracts locally. Node 22 or later supplies the binary APIs it uses.

```sh
out=bench/out/bir-hakeim-visit/native-block
node worlds/ville-paris/visit/export-block.mjs "$out"
cargo run -p osage-ville-paris -- --scene "$out/grenelle.glb" --replay "$out/grenelle-replay.json" --physics rapier --actor capsule --bench "$out/rapier"
cargo run -p osage-ville-paris -- --scene "$out/grenelle.glb" --replay "$out/grenelle-replay.json" --physics rapier --actor capsule --verify "$out/rapier"
cargo run -p osage-ville-paris -- --scene "$out/grenelle.glb" --replay "$out/grenelle-replay.json" --physics rapier --actor capsule
```

The GLB has one embedded buffer and a flat list of indexed triangle meshes. Each building keeps its IGN identifier and source attributes in its node extras. The local origin is 2.28755943222° E, 48.8557191467° N. X is east, Y is up and Z is south. The mapped view and the export use the same local tangent-plane scale.

Of 39 building contours, 34 have a reported positive height. Extruding them from a common horizontal ground plane produces flat roofs and triangle colliders named `collider/<IGN identifier>`. Courtyards follow the source polygon holes. The other five retain a visual footprint at ground level. The bridge outline, shoreline and ground backdrop supply context. The source gives no surveyed deck levels for this export. The cartographic browser also shows street centrelines.

The 180-tick replay drops a capsule 12 m above the building containing the IGN cultural-site marker for the Maison de la Culture du Japon. It expects contact with `BATIMENT0000000241922974`. IGN reports a building height of 24.1 m, obtained by interpolation, with a stated altimetric precision of 2.5 m. This test checks contact with the generated roof at its modelled height. Ground elevation, roof shape and façade appearance require independent evidence. [IGN BD TOPO features and query hashes](reference/block.geojson) · [Institut Paris Region bridge footprint](reference/bridge.geojson)

## Walk from the road deck to the quay

The 93.46 m route starts on the lower deck, leaves the mapped bridge and approaches the Maison de la culture du Japon at street level. The bridge structure comes from the Osage fixture. The footprint, local road axes and building volumes come from the block sources above. The 4.8 m width of the quay walkway is an authoring assumption. Two stations from the calibrated bicycle pass provide the photographic comparisons. The native camera film and the browser's free walk share the same district GLB. [Photographic surface](facade/surface.md) · [Route builder](route/build_route.py)

The local zero is 36.78 m NGF-IGN69 at the first photographic stop. Four LiDAR cross-sections and points along the walk supply the road and viaduct profiles. The modeller interpolates between observations. The walk rises 0.97 m. Three additional cross-sections at different positions gave maximum absolute differences of 3.3 cm for the exposed roadway and 8 cm for the observed upper surface. These are comparisons against sampled 0.5 m surface raster cells. Under the viaduct, six municipal level marks place the modelled ground 18–22 cm too low. The comparison of the marked ground and the exposed upper surface at the same coordinates gives 6.39–6.54 m. Structural clearance requires the underside elevation. At the separately tested roof point the model is 1.63 m above the LiDAR surface. The covered roadway and roof remain open for geographic acceptance. [IGN LiDAR HD, Licence Ouverte 2.0](https://www.data.gouv.fr/datasets/mns-lidar-hd) · [City of Paris level marks, ODbL 1.0](https://opendata.paris.fr/explore/dataset/plan-de-voirie-points-de-nivellement-reperes/) · [City of Paris height labels, ODbL 1.0](https://opendata.paris.fr/explore/dataset/plan-de-voirie-points-de-nivellement-etiquettes/)

On Adrien's machine, Microsoft Edge ran a Rapier capsule for 3,399 fixed steps on the GLB with SHA-256 `629d36e53241dacec67abc095f3a6fee5ee3a6e02c4b953fa97fbcbb145e5132`. The browser loaded 37 collision meshes first. In one run it withheld the request for the detailed visual to 79.53 m, beyond the bridge exit. The two runs produced identical position and contact traces, including support throughout the 35 cm overlap between road and quay. Permanently removing the quay collision caused loss of support at 53.30 m. A separate manual-input test moved the capsule 5 m on the real page. These results concern the browser walk. The film uses a native camera replay with two stops for photographs. [Walker and controls](route/client.js) · [Contact and delayed-load test](route/check-walk.mjs) · [Native film](route/film.py)

The commands below use the preceding native block and the locally staged MCJP panoramas. Install the repository's npm dependencies first. The image and geometry tools use NumPy, SciPy, OpenCV and Pillow. The optional final video compression uses FFmpeg with VP9. Fetching with the height scripts stages the public source responses with their hashes. Subsequent runs use the cache.

```sh
src=worlds/ville-paris/visit/route
out=bench/out/grenelle-route
mcjp=bench/out/mcjp-recalage
python "$src/height_controls.py" "$out/altimetry" --fetch
python "$src/build_route.py" "$out" "$mcjp/facade.glb" "$mcjp/eval-poses.json" \
    worlds/ville-paris/fixtures/bir-hakeim.glb worlds/ville-paris/visit/reference "$out/heights.json"
python "$src/height_controls.py" "$out/altimetry"
python "$src/independent_heights.py" "$out/altimetry" --fetch
python "$src/pack_contact.py" "$out"
python "$src/film.py" "$out" "$mcjp/cameras" target/debug/ville-paris --ffmpeg ffmpeg
python worlds/ville-paris/serve-visit.py --port 18977
```

Open `http://127.0.0.1:18977/route.html` for the interactive walk. With Chromium's local debugging endpoint on port 18978 and the visit server running, execute the following in another terminal to capture the paired walk and generate the offline review.

```sh
src=worlds/ville-paris/visit/route
out=bench/out/grenelle-route
node "$src/check-walk.mjs" http://127.0.0.1:18978 http://127.0.0.1:18977 "$out/walk-physics.json"
python "$src/review.py" "$out" --play-url http://127.0.0.1:18977/route.html
```

## Bridge cross-section and building roof checks

The initial street route and each correction have separate output directories. The road correction lifts the middle of the carriageway by about 20.6 cm and tapers into the existing lane and approach geometry. Four Paris levelling marks on the outer two surveyed cross-sections determine the height. The middle cross-section's two marks are reserved for the correction check. Their signed errors go from −20.3 cm to +0.3 cm each. These two marks are close together and the comparison measures agreement at those sites. [Correction recipe](route/correct_surfaces.py) · [Level marks and held-out observations](route/check_correction.py)

The first roof correction moved the flat top of the MCJP volume down 1.63 m to 59.25 m NGF-IGN69. A native capsule landed at that elevation. Four of 14 other roof patches had a surface at about 43.5 m, leaving a 15.75 m discrepancy with the flat top. This first diagnostic motivated a second experiment on the same building. The second experiment reserved 11 different roof locations before sampling the model's inputs. It excluded a 5 m square around each location. The comparison reports signed model-minus-observed errors, errors in the local relief and the nine sampled heights per location. All samples come from the same IGN acquisition. [Training input and exclusion mask](route/sample_roof.py) · [Independent checks for the three scenes](route/check_levels.py)

The following commands prepare the first correction and the disjoint control and fitting samples for the second experiment. Raw responses are cached on an initial run with `--fetch`.

```sh
src=worlds/ville-paris/visit/route
original=bench/out/grenelle-route
flat=bench/out/grenelle-correction
levels=bench/out/grenelle-niveaux
python "$src/correct_surfaces.py" "$original" "$flat"
python "$src/check_correction.py" "$original" "$flat" --fetch
python "$src/check_levels.py" "$original" "$flat" "$levels" --stage-only --fetch
```

For the five-level model, install Shapely 2.1.2 in the geometry environment in addition to NumPy and SciPy. The training set contains 814 returns from a 1 m grid. The builder used 650 spatially consistent observations of elevated surfaces and left 36.5 m² around ambiguous returns without a modelled roof. This is an exterior collision experiment. Real access, parapets and safe walking routes across these surfaces have not been established. [Model construction](route/build_roof_levels.py)

```sh
python "$src/sample_roof.py" "$original/altimetry/roof-footprint.json" "$levels" --fetch
python "$src/build_roof_levels.py" "$flat" "$levels"
python "$src/check_levels.py" "$original" "$flat" "$levels"
python "$src/pack_contact.py" "$levels"
python "$src/check_roof_landing.py" "$flat" "$levels" bench/out/bir-hakeim-visit/native-block/grenelle-replay.json \
    target/debug/ville-paris --heights "$original/heights.json" --surface-check "$levels/surface-check.json"
python "$src/roof_ortho.py" "$levels" --fetch
python "$src/capture_roof.py" "$original" "$levels" target/debug/ville-paris original
python "$src/capture_roof.py" "$flat" "$levels" target/debug/ville-paris before
python "$src/capture_roof.py" "$levels" "$levels" target/debug/ville-paris after
python "$src/review_correction.py" "$levels" --finding "Toiture et chaussée de Grenelle"
python worlds/ville-paris/serve-visit.py --port 18987 --route-dir "$levels"
```

On the same 11 held-out roof windows the median absolute error was 3.08 m for the original extrusion, 2.53 m for the shifted flat roof, and 0.06 m for the stepped model. The stepped model now scores 0.06 m median, 0.49 m mean and 3.55 m maximum absolute error, eight of 11 centre heights within 0.50 m of their window's LiDAR median. The initial misplaced terrace edge at local (153, 105) — model 43.51 m against a 56.15 m reference — was corrected by bounding the terrace with the convex hull of its measured support. The two residuals left under the stepped model — local (159, 111), 55.99 m against a 44.18 m reference (+11.81 m), and local (177, 117), 59.24 m against a 56.72 m reference (+2.52 m) — are resolved by giving each reserved window's centre sub-cell the median of its four corner sub-cell levels, rounded to the nearest standard level: (159, 111) now reads 43.51 m (−0.67 m) and (177, 117) reads 55.99 m (−0.73 m). One window moved the other way under the same rule: (147, 111) went from +0.07 m to −3.55 m against a 63.96 m reference. The two covered-road checks retain their +0.003 m residuals. The 93.46 m browser walk has support throughout and identical trajectories with and without delayed visual delivery. [Held-out measurements](route/check_levels.py) · [Visual evidence and source provenance](route/roof_ortho.py)

### Local coverage within the roof windows

The 11 reserved windows each contain nine checked positions. The earlier builder used the last Voronoi cell from its construction loop to assign noncentral sub-cells in every window. The corrected builder measures overlap at each sub-cell's own clipped polygon. The centre uses the median of four supported corner levels as in D-249. If a corner lacks a height, the centre uses its own overlap. A synthetic regression exchanges the order of two distant windows at different elevations. [Builder](route/build_roof_levels.py) · [Regression tests](route/test_roof_windows.py)

| Roof measurement on the same cached LiDAR returns | Earlier stepped model | Local coverage |
|---|---:|---:|
| Sample positions within 0.50 m | 24 / 99 | 68 / 99 |
| Median absolute error across positions | 3.28 m | 0.06 m |
| Mean / maximum absolute error across positions | 4.148 / 12.53 m | 1.125 / 12.48 m |
| Mean absolute error in height range per window | 4.179 m | 1.864 m |
| Centres within 0.50 m of their window median | 8 / 11 | 8 / 11 |

Even if every sample could select its best height independently, the five fitted levels could put at most 84 of 99 positions and 9 of 11 window centres within 0.50 m. At (147, 111), the 64.03 m level lies 0.07 m from the reference. At (159, 111) and (177, 117), the closest available levels miss by 0.67 and 0.73 m. Moving boundaries alone cannot resolve those two centres with this height set. The nine positions per window are correlated. These measurements reuse the same 2023 acquisition and the windows reviewed in D-249. At the three outlying centres, the new native Rapier capsule settled on the roof at −3.55, −0.67 and −0.73 m from the corresponding reference medians. All eleven roof drops and both covered-road drops settled on their requested support at the probe X/Z. The corrected roof has 2,836 triangles and one vertical edge at which four triangles meet with balanced orientations. Its receipt reports that exception explicitly.

The verifier checked the requested coordinates and both fitting elevations for all 814 rows against the 14 cached source responses. The geometry recooked from those returns with NumPy 2.5.5, SciPy 1.18.1 and Shapely 2.2.0. The earlier cooker reproduced the archived visual SHA-256 byte for byte. The corrected visual is `ca4dfdc4bc2889411c65460ba8cc4da1f2b397074b9a55d7d7510c1ebb4a484d`, in candidate manifest `c7458fad2b6457a5263d6ffd33f16fdee8d04c0639392ce13c6922b896447355`. On this manifest the ground replay kept all 3,399 supported steps and its existing input and contact hashes. The paged and resident 600 m descent replay reproduced the rail, road and roof contacts at ticks 818, 45 and 799. Across four cold and warm live browser visits, the native observer and delegated agent confirmed door revisions 1 through 4 on that manifest. The browser transferred 1,985,645 B cold on each transport and zero bytes warm. The maintainer's checkout has the before/after receipts and the 99-point comparison under `bench/out/agent-roadmap/roof-coverage/`. Gate 2 remains open for maintainer review. The subsequent local source audit tested 81 additional exterior seeds and the roof orthophoto, and identified the interior breaklines needed for the three remaining discrepancies. [Roof observations and replay](roof-observations.md)


In the native capsule trial on the stepped scene, eight of 11 roof drops settled within 10 cm horizontally of their release coordinates. Two settled after lateral movement of 33 cm and 45 cm. One was still moving after 5 s and drifted 75 cm. The ground-level walk and a drop into an arbitrary roof edge therefore have separate acceptance outcomes. [Native release and settlement probe](route/check_roof_landing.py)


## Shared ground visit bundle

From the repository root, select a cooked route directory with `route.glb` and `route-path.json`. Generate the contact export after every change of geometry. The bundler checks that the visual, path and contact describe one revision.

```sh
python3 worlds/ville-paris/visit/route/pack_contact.py "$route_dir"
manifest=$(python3 worlds/ville-paris/visit_bundle.py "$route_dir" bench/out/visit-bundle)
python3 worlds/ville-paris/serve-visit.py --content-dir bench/out/visit-bundle --route-dir "$route_dir"
# In a second shell, set manifest to the path printed by visit_bundle.py.
cargo run -p osage-paris-server -- --visit-manifest "$manifest" --content-url http://127.0.0.1:8765/ \
    --visit-door-store bench/out/visit-state/grenelle.json --trust-dev-issuer
```

The manifest binds six immutable files, covering the visual, route, contact, authored door and the simulation grid header and heights. The server grid samples the declared road and quay supports at 25 cm cell centres inside the route bounds. Vertically stacked railway geometry remains in the visual and full contact file. The door is placed on a supported cell between 0.5 and 2 m from the last route point. Its hinge and camera coordinates are in mapped scene metres. This placement is authored for the shared interaction. The static host serves immutable paths under `manifests/` and `objects/`; the gateway announces its HTTP root. Re-running the cooker with identical inputs yields the same digest.

To include the existing road and quay beyond the route, pass `--full-walk-support` to the same cooker. This preserves the 25 cm grid alignment and samples the declared ground triangles over their full bounds. Cells without a triangle retain the missing-height value. On Grenelle the height file grows from 214,020 to 3,119,800 bytes. All 53,505 cells in the original window are byte-identical, including unsupported cells. The scene, contacts, route and door keep their content hashes. [100 m bridge course](../../../design/q15-sporting-network.md#100-m-on-the-mapped-bridge)


The page and the immutable files can use separate origins. For example, serve the page on port 8765, run `python3 worlds/ville-paris/serve-visit.py --port 8766 --content-dir "$store" --allow-content-origin http://127.0.0.1:8765` for the assets and start the region with `--content-url http://127.0.0.1:8766/`. A static host can serve the same files by setting `Access-Control-Allow-Origin` and `Timing-Allow-Origin` to the page's origin on the immutable manifests and objects. The browser reads the files without credentials and checks their SHA-256 digests. The gateway handles session credentials.

Run `check-s5.py` with `--split-content-origin --observers` to exercise this layout in private loopback. Chromium fetched five immutable resources from the asset origin on the first visit over each transport, measuring 2,008,704 transfer bytes. Its warm visits recorded zero transfer bytes. The browser, native observer and delegated agent agreed on four consecutive door revisions across an outage per visit. The browser also checked that the asset host's demo state was unreadable from the visit page and that a different page origin could not read the manifest.

For a static visit, open `/route.html?manifest=<encoded-manifest-URL>` with the URL of the published `manifests/<sha256>.json`. Relative URLs resolve against the page. The browser verifies the manifest and four scene objects, shows the door in its authored position, and accepts ordinary walking controls. For the region-backed visit, use `?world=…` as above.

The `--static-replay` mode needs the source tree, manifest and output directory. With `--split-content-origin`, the captured browser traffic showed five immutable resources, zero gateway connections and zero requests to legacy route files. The 93.46 m walk maintained support for all 3,399 steps. Its input and contact trace hashes matched all four live S5 visits. A keyboard walk on the ordinary page also advanced on the road deck. Reproduce both hosting arrangements with the same manifest.

```sh
python3 worlds/ville-paris/visit/route/check-s5.py --source . --manifest "$manifest" \
    --static-replay --split-content-origin --output "$out/static"
```

## Join the shared ground route

From the repository root, build the browser SDK with `npm run build -w @osage/sdk`. Start the content server after the build so it can serve the SDK modules alongside Three.js. With a cooked route under `bench/out/grenelle-route`, prepare a local pilot:

```sh
python3 worlds/ville-paris/visit_bundle.py bench/out/grenelle-route bench/out/visit-content
python3 worlds/ville-paris/serve-visit.py --port 8765 --content-dir bench/out/visit-content
```

In a second terminal start `paris-server` with `--visit-manifest` pointing to the generated JSON file under `bench/out/visit-content/manifests`, `--content-url http://127.0.0.1:8765/` and `--visit-door-store bench/out/visit-state/door.json`. For local development credentials, also pass `--trust-dev-issuer`.

Open `http://127.0.0.1:8765/route.html?world=ws://127.0.0.1:7878`. Join with an empty credential to observe or enter a player credential for the `osage-paris` world with level A1 or higher to operate the door. The route reads its manifest digest from the replicated world and verifies each file before using it. The window shows the replicated door revision and connection transport. The writer also sees its last durable receipt. When this revision is ahead of the scene, the hinge keeps its replicated angle and the button can request the inverse change against the confirmed revision. After a disconnect during a change, wait for the new snapshot and select *Vérifier la dernière action* to recover the original result. Append `&transport=websocket` or `&transport=webtransport` to exercise a particular transport. Opening `/route.html` directly runs the local route control.


The native observer starts with `cargo run -p osage-ville-paris -- --visit-world ws://127.0.0.1:7878`. Use the up and down arrows to follow the verified ground route and F to frame the door. The camera follows the cooked profile. It loads the district and the door model by the world-announced content digest and renders the replicated state. Use `--visit-watch` in place of `--visit-world` to print the same verified scene digest, entity, revision and transport as JSON lines. An offline line invalidates the previous state. Both modes start a new session after a disconnect.

The MCP observer joins with a Paris delegation. For the local development issuer, generate a credential with world argument `osage-paris` and request its delegation from the same gateway. After a disconnect, the next MCP observation rejoins with the original delegation and reads a fresh replica. An unexpired delegation and a server that still trusts its issuer are required.

### Daylight in the two visit clients

The native visit clears its camera background to the same sRGB sky colour as the WebGL ground route. The registered comparison used manifest `4ca084934e7b653bdbdc19655453e2076e704918e31838cb47be6919f95056dd` and the original ground GLB. Resize the actual native window and WebGL drawing buffer to 800 × 450. At the first route point the native eye is (52.638062, 0.780000, 66.063118) m, looking along (0.553709, 0, 0.832710) with +Y up and a 45° vertical field of view. Render the loaded browser scene at that pose for the comparison. Its normal walking camera uses a 64° vertical field of view and a slight upward pitch.

In the Iris Xe Vulkan and Chromium WebGL2 captures, 54,526 pixels in the old native frame and the web frame both showed a uniform background. Native RGB was (43, 44, 47) and web was (175, 196, 211). After setting the native clear colour, all 54,526 pixels matched the web value exactly. At 95% of comparable foreground pixels, the largest native before/after difference among the three channels was zero. The browser uses a warm directional light and a hemisphere light. The native visit uses a 13,000-lux directional light with Bevy's ambient lighting. For example, the building face at pixel (180, 180) reads (123, 115, 94) in native and (154, 140, 107) in web. The sky comparison checks the background separately from surface lighting. [Native setup](../../ville-paris/src/visit/window.rs) · [Web setup](route/client.js)

For a timing control on the actual visit scene, a temporary system measured monotonic time between the ends of consecutive Bevy main schedules in one process. The fixed camera saw 74 mesh entities. After 120 warm-up frames the system alternated the old and daylight clears across eight blocks (old, daylight, daylight, old, daylight, old, old, daylight). Each block kept 80 intervals after 16 settling frames. Across 320 samples per colour, median / p95 / p99 were 27.36 / 73.20 / 85.21 ms for the old clear and 26.25 / 71.34 / 82.34 ms for daylight. Block p95 ranges overlapped (65.18–75.28 ms and 58.87–76.06 ms). This measures application cadence in a debug window under concurrent compilation. It provides neither isolated GPU-pass time nor a tier qualification.

The separate Kart T2 control ran the same release executable twice on Iris Xe at 1920 × 1080 with 2,400 frames, identical assets and race hash `2a62476cae77818b`. The median frame times were 45.42 and 45.01 ms, p95 was 109.36 and 125.07 ms, and p99 was 191.76 and 202.98 ms. Concurrent Rust compilation was active. Both controls exceeded the 16.7 ms budget. The Kart scene does not load the Grenelle visit window. These runs record host conditions alongside the image comparison.

### WebGL2 presentation on the interactive ground visit

Chromium 155.0.8059.84 loaded the shared manifest `4ca084934e7b653bdbdc19655453e2076e704918e31838cb47be6919f95056dd` on loopback, replicated door entity 2 and rendered the detailed GLB `629d36e53241dacec67abc095f3a6fee5ee3a6e02c4b953fa97fbcbb145e5132`. The ordinary page ran Three 0.187.0 with antialiasing and the Rapier walking controller. The test sends a W key press through Chromium, measures the straight section from 1 to 8 m, releases the key and checks for support on the road deck. It also samples the stationary start for at least 3 seconds and 36 animation callbacks. The canvas drawing buffer and screenshots are 1280 × 720 at device pixel ratio 1.

| WebGL2 backend | Phase | Frames presented over three runs | Pooled frames/s | Pooled p95 interval | Per-run p95 range |
|---|---|---:|---:|---:|---:|
| Intel Iris Xe, ANGLE Vulkan | Standing | 277 | 30.3 | 53.5 ms | 43.3–56.2 ms |
| Intel Iris Xe, ANGLE Vulkan | Walking | 365 | 28.7 | 54.0 ms | 53.5–54.2 ms |
| SwiftShader, ANGLE Vulkan | Standing | 105 | 2.6 | 565.3 ms | 466.8–753.4 ms |
| SwiftShader, ANGLE Vulkan | Walking | 88 | 2.9 | 623.2 ms | 561.7–651.4 ms |

The six trials were ordered Intel, software, software, Intel, Intel, software. The p95 is the nearest-rank 95th percentile of consecutive `Display::FrameDisplayed` intervals wholly inside each phase. Intervals between runs are excluded. The raw receipt keeps these timestamps, the independent animation callback times, renderer frame numbers and camera positions. For example, the first Intel walking run produced 121 presentation events and advanced the renderer's frame number by 120 between the first and last sampled callbacks. The software walking simulation takes longer in wall time because the ordinary controller caps accumulated time on a stalled frame.

At the starting eye (52.638062, 0.788000, 66.063118) m and 64° vertical field of view, both backends submitted 72 draw calls and 8,647 triangles. Their first screenshots agreed exactly at 883,609 of 921,600 pixels. The maximum channel difference was zero at the 95th percentile and one at the 99th. The starting camera quaternion matched in all runs. Each receipt includes start and end images, hashes, and its actual positions at the measured boundaries.

The i5-1335U host exposed 12 logical CPUs. One-minute load at the start of these trials was 23.51–27.86. Mesa 26.2.5 and ANGLE reported Intel device `0xa7a1`. Across each Intel measurement window the render-engine counters of Chromium's GPU process accumulated 6.8–7.5% of elapsed wall time. Chromium composited the Intel headless output in software after readback. SwiftShader reported device `0xc0de` and exposed no Intel render-engine counter in its GPU process. These presentation events belong to Chromium's virtual display. The measurements exclude physical panel scan-out and provide neither isolated GPU pass timings nor a causal breakdown of the host load.

The Intel browser also created a non-fallback WebGPU device with architecture `gen-12lp`; the measured visit used WebGL2. The Q17 target is 33.3 ms p95 for the complete S1 route on the reference laptop, with S4 served remotely. This local bridge segment on a shared machine exceeded that threshold with both backends. External hosting, the remainder of S1 and WebGPU scene rendering remain unmeasured. [Q17 acceptance](../../../design/07-city-scale-quality.md#q17--browser-city-client-and-remotely-hosted-content) · [Browser oracle](route/check-web-cadence.mjs)

Run the ordinary visit and content servers as described above, serving the selected route under `/route/data/` and the same visual by manifest digest. Use a private Chromium profile and debugging endpoint for each backend with a single visible page. The example below uses the local content and gateway ports from the measurement. Omit the gateway to run the local walking control. The oracle sets the browser viewport to 1440 × 1000 and sizes the canvas independently.

```sh
node worlds/ville-paris/visit/route/check-web-cadence.mjs \
    http://127.0.0.1:19418 http://127.0.0.1:19427 bench/out/q17/intel ws://127.0.0.1:19428
```

Both dedicated Chromium processes used `--headless=new --ozone-platform=headless --enable-gpu --use-gl=angle --force-device-scale-factor=1 --window-size=1440,1000`, with distinct `--user-data-dir` and `--remote-debugging-port`. The Intel process selected the installed Mesa ICD via `VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/intel_icd.json` and used `--use-angle=vulkan --enable-features=Vulkan --disable-vulkan-surface --ignore-gpu-blocklist --disable-software-rasterizer`. The software control used `--use-angle=swiftshader --enable-unsafe-swiftshader`. Check the renderer string in each receipt before combining samples.

### Coordinate evidence

Run the two readers against the same bundle. The JavaScript reader checks the manifest and visual hashes, loads the scene with Three.js and compares two vertices of building BATIMENT0000000316902557 with the block's recorded longitude and latitude. The Rust reader uses the native glTF library against the visual named by that manifest. Both check the three local axes against the east/north/up rotation. They check active scene nodes and include local height. The first point sits on the display ground and the second is at the building's 11.7 m extrusion height.

```sh
node worlds/ville-paris/visit/route/check-frame.mjs "$manifest"
OSAGE_VISIT_GLB=$(python3 -c 'import json,pathlib,sys; p=pathlib.Path(sys.argv[1]); print(p.parent.parent/json.loads(p.read_bytes())["files"]["visual"]["path"])' "$manifest") \
  cargo test -p osage-ville-paris --test visit_frame -- --ignored --nocapture
```

The original and stepped-roof route bundles gave vertex errors of 0.000008689 m and 0.000004014 m in both readers. Those figures measure transfer through the cooker and f32 vertex stream. The independently measured road and roof elevations retain their own error figures. The numerical local-to-ENU rotation uses the cooker's east, up and south axes. An ellipsoidal height for publication needs a traceable vertical transformation.

With `OSAGE_VISIT_CREDENTIAL` and `OSAGE_DELEGATION` from the local world, run `python3 worlds/ville-paris/check-shared-clients.py CDP_BASE VISIT_BASE GATEWAY --binary-dir target/debug` to compare the browser receipt, native observer and delegated MCP observer across both transports. Run on a disposable door store. The check changes the door twice.

On Linux with Chromium, iproute2 (netem with seeded loss), nftables and unprivileged user/network namespaces, the S5 oracle runs all traffic on a private loopback. Supply the local binary directory and the content-addressed manifest from the bundle build.

```sh
python3 worlds/ville-paris/visit/route/check-s5.py --source . --manifest "$manifest" --bin-dir target/debug --output bench/out/s5
python3 worlds/ville-paris/visit/route/check-s5.py --source . --manifest "$manifest" --bin-dir target/debug --spatial-interest --output bench/out/s5-spatial
python3 worlds/ville-paris/visit/route/check-s5.py --source . --manifest "$manifest" --bin-dir target/debug --content-only --output bench/out/s5-content
python3 worlds/ville-paris/visit/route/check-s5.py --source . --manifest "$manifest" --bin-dir target/debug --observers --output bench/out/s5-observers
```

The first command records cold and warm visits over both transports with a two-second service interruption. The content-only trial delays the first collision response and alters a byte in a separate run. A passing delay trial starts the walk after validation. A corrupted response leaves the walk disabled. QUIC packet loss applies to UDP carrying datagrams and streams. This route covers the ground visit portion of the S5 programme.

Pass `--graphics` to the same S5 runner to open two ordinary playable Chromium tabs. The runner loses the viewer’s WebGL2 context, changes the door from the other tab and restores graphics. It checks that the first tab presents the new panel orientation, that held input stays cleared and that fresh input moves the walker. It compares canvas screenshots at the same camera. It also evicts the browser’s HTTP cache before restoration and rejoins from the same tab afterwards.

On Chromium 155 using SwiftShader in the private S5 namespace, both WebSocket and WebTransport restored without a new manifest or scene object request. The subsequent visit fetched 2,008,704 content transfer bytes on each transport. The viewer recovered revisions 1 and 2 respectively. In each 573 × 275 canvas image 1.87% of pixels changed by more than 12 channel levels after the remote edit. This measures context recovery on the shared ground route. The T1 hardware frame-time gate and the full S1 descent require separate measurements.

The S5 runner takes temporary copies of the executables it uses and hashes those copies. A concurrent build can replace the supplied region executable while a test is running. Both region restarts then launch the original measured bytes. The receipt records the checkout revision and dirty status at entry and exit.

Run the same harness with `--replace-with OTHER_MANIFEST` to interrupt an old visual before it reaches the renderer. The runner serves both locally verified revisions, pauses the first visual at an HTTP 200 response in Chromium, and restarts the Paris region with the other manifest. The client aborts the old fetch, disables the stale view and offers a reload. After rejoining, the normal scene renders the replacement revision and the door accepts input again. The S5 trial replaced `c255457c…` with `4ca08493…` over WebSocket and reversed the transition over WebTransport. A separate Node HTTP control sends four bytes of an object before cancellation and checks that the unfinished response stream closes.

The observer trial requires the `ville-paris` and `osage-agent-mcp` binaries in the same directory as `paris-server` and `osage-dev-credential`. It requests a fresh delegation from the disposable gateway and keeps the same two observer processes running across all four browser actions. The selected transport applies to the browser. Each row records the door revision observed by all three clients after the interruption, along with the native client's negotiated transport.

### Revisit with one missing HTTP cache entry

Two S5 runs use the ordinary interactive browser in five successive Chromium processes. The page and SDK come from one loopback origin and the immutable content comes from a different port on the same site. The region connection uses WebSocket in one run and WebTransport in the other. HTTP carries the content in both. The actual page and its client module return `Cache-Control: no-store`. The manifest and its four browser objects return `public, max-age=31536000, immutable`, with CORS and Timing-Allow-Origin set to the page origin.

| Visit in each run | Immutable GETs at origin | Response body bytes fetched | Chromium Resource Timing transferSize | CDP encodedDataLength |
|---|---:|---:|---:|---:|
| Reader, fresh private profile | 5 | 1,984,145 | 1,985,645 | 1,985,620 |
| Reader, restarted with warm cache | 0 | 0 | 0 | 0 |
| Different authenticated writer, same profile | 0 | 0 | 0 | 0 |
| Reader, after loss of the detailed visual | 1 | 1,477,164 | 1,477,464 | 1,477,462 |
| Reader, after the visual was restored | 0 | 0 | 0 | 0 |

After a normal Chromium shutdown, the driver opens the private Linux Simple Cache v5 file headers, finds the exact partitioned keys for the five URLs and moves the file for the GLB into a temporary quarantine. The file occupied 1,477,772 bytes including Chromium metadata. The index and the other entries stay in place. A new Chromium process then handles the missing backing file without access to a previous renderer or memory cache. This models selective loss of one stored response. Eviction decisions under natural pressure, other browser cache formats and storage partitioning across different sites require independent tests. [Cache driver](route/check-partial-cache.py)

The new visit fetched only the detailed visual. The 1,373-byte manifest, 5,732-byte route, 498,980-byte contact body and 896-byte door definition all had zero encoded transfer and a CDP disk-cache hit. For every object in every visit, the probe reads the browser response via CDP and independently checks its length and SHA-256 against the selected content. The ordinary client also performs its own content verification before reporting that the district is ready. Counts at the separate content origin corroborate the browser measurements. The table covers the five immutable HTTP resources. The HTML, modules, live region traffic and network framing are outside these totals. [Browser probe](route/check-partial-cache.mjs)

The reader first joined with door entity 2, ID `grenelle-door`, closed at revision 0. Once that reader had left, another authenticated account opened it. On both subsequent joins the reader saw the same entity and manifest, open at revision 1. The region journal independently matched the reopened state. The manifest SHA-256 was `c7458fad2b6457a5263d6ffd33f16fdee8d04c0639392ce13c6922b896447355` and the restored GLB was `ca4dfdc4bc2889411c65460ba8cc4da1f2b397074b9a55d7d7510c1ebb4a484d`. The two reference runs used Chromium 155 with software WebGL on a shared laptop. Frame cadence, external CDN routing and GPU hardware performance are separate measurements.

```sh
python3 worlds/ville-paris/visit/route/check-partial-cache.py "$manifest" "$paris_server" \
  "$credential_issuer" "$out/ws" --source "$built_checkout"
python3 worlds/ville-paris/visit/route/check-partial-cache.py "$manifest" "$paris_server" \
  "$credential_issuer" "$out/wt" --source "$built_checkout" --transport webtransport
python3 worlds/ville-paris/visit/route/test_partial_cache.py
```

The maintainer's receipts are `bench/out/agent-roadmap/q17-partial/ws-final/receipt.json` (SHA-256 `741aa59c61c0af1f74004a63b8599fd1007be532856555bef05fae6fff0f036d`) and `q17-partial/wt/receipt.json` under the same roadmap directory (`6dd1f1329cc64fd827728a42b75aa13470aa46520c2fcfa6d415c5a4ecce697e`).

### Coverage of the Grenelle junction for the S3 crowd trial

From the repository root, supply a cooked ground-visit manifest. The coverage check projects the surveyed road axes into the declared east/up/south frame, samples the selected road and quay collision triangles and reads the corresponding quarter-metre server grid cells. The Rust example uses the ordinary Paris world module, its routing and its pedestrian avoidance. Seed 17 selects the start order of 32 walkers of radius 0.20 m. Each walker follows its authored endpoints for 1,800 simulation ticks at 30 Hz. A crossing counts when a pedestrian trajectory intersects the finite 4.8 m gate. The receipt separates admission failures, walkers without a crossing and pauses of five seconds or more.

```sh
cargo build --locked -p osage-paris-server --example junction_patrol
python3 worlds/ville-paris/check-junction.py "$manifest" target/debug/examples/junction_patrol > junction.json
```

For the stepped-roof manifest `c255457cb0728d08563b6dcaf666d93bc765f092bfa600e4e7534dede62ec51c`, the north road node is at local X/Z (94.658, 126.434) m and the opposite carriageway node at (82.508, 143.245) m. Both are outside the server grid, which ends at Z = 114.50 m. Starting at the north node, six of 136 points along the bridge axis had collision and grid support. The first supported sample was 16.16 m from the node. The quay had zero of 138 supported points over 17.04 m and the boulevard zero of 161 over 20 m. Axis samples are spaced at most 0.125 m apart. The reference lines identify road centres. They do not establish zebra-stripe locations, kerb heights or footway widths.

On the mapped bridge control all 32 walkers crossed the gate within 60 simulated seconds, with a longest individual pause of 0.77 s. The proposed boulevard endpoint admitted zero walkers. Two runs on the i5-1335U produced identical traces, with control hash `4f6f0cfd6bb7a254d0b93c5b8d0ba882af2b87e287224c366777a5b696c6ecb4`. The two control runs took 8.04 and 6.03 s of wall time in the development build during concurrent compilation. These are whole-loop observations. Add `--require-junction` to make missing crossings at the mapped node fail the qualification. The S3 vehicle, animal and signal trials require supported lanes, kerbs and traffic geometry. [Local road axes](reference/block.geojson) · [Coverage check](../check-junction.py) · [Rust patrol simulation](../../paris/server/examples/junction_patrol.rs)

A second control routes 16 walkers in each direction through the turn from the bridge to the quay. Their endpoints lie at path distances 35–44.75 m and 66–75.75 m, spaced by 0.65 m. The gate cuts the quay at path distance 60 m (local X/Z 87.394, 109.251 m). All 32 crossed on both the original and stepped-roof ground bundles. The longest pause was 2.57 s. Both runs produced trace `86f637a206272a28c4ef4d9c50aba244da5a060eea66b038961b5b38cd273683`. Their loops took 9.92 and 7.31 s respectively for 60 simulated seconds on the same machine with compilation active.

The local block GeoJSON contains 73 road centrelines, 39 buildings, one hydrographic feature and one point of interest. Its source notice records removal of Z values. Across the four cached height directories below, 34 source files yielded 1,198 distinct LiDAR terrain sample positions, 14 city levelling positions and two height-bearing road-axis vertices. The nearest terrain readings to the two junction nodes were 36.61 m at 17.62 m distance and 36.59 m at 30.67 m. Neither node has a terrain reading within 10 m. The nearest city marks were 68.65 m and 76.06 m away. The cached roof orthophoto starts at local X = 116 m, east of both nodes. Extending the contact surface needs measurements covering the junction approaches, carriageway edges and kerbs. The nearby elevations cannot determine the grade or usable width at either crossing.

To inspect the local evidence, append the following options to the check. Each node's receipt then includes the source path and hash, coordinates, height and distance of the closest observation by kind, and counts within 10 m and 20 m. The directories come from the height and roof studies above.

```sh
--altimetry bench/out/grenelle-route/altimetry \
--altimetry bench/out/grenelle-correction/altimetry \
--altimetry bench/out/grenelle-niveaux/reserved-altimetry \
--altimetry bench/out/grenelle-niveaux/mns-samples
```
