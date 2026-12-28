<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# S1 local descent on the Grenelle bridge and roof

The stepped Grenelle visit now runs three native Rapier capsule trajectories through one mapped GLB. The paged reader loads the full collision geometry before each first contact. The historical metre-scale Bir-Hakeim scene supplies a separate replay and rendering control. The two-camera replay below exercises simultaneous views of the same mapped district. S1 still needs the surrounding district, scale workload and mapped skyline. Gate 2 remains a maintainer decision. [S1 criteria](../../../design/07-city-scale-quality.md) · [Local replay](../check-s1-local.py)

## Mapped first contacts

The source is the verified visual object in manifest `c255457cb0728d08563b6dcaf666d93bc765f092bfa600e4e7534dede62ec51c`. X points east, Y up and Z south from longitude 2.28755943222°, latitude 48.8557191467°, local Y = 0 at 36.78 m NGF-IGN69. The rail release starts over BDTOPO water feature `SURF_EAU0000000000144775`, at the cached metro-55 sample (X/Z 37.35538, 57.05177 m). Ground there is 26.81 m NGF-IGN69. The release foot is at 626.81 m, 600 m above that local terrain sample. The roof route flies from the same release to X/Z 168.2067, 108.5693 m on building `BATIMENT0000000241922974`. The lower route enters beneath the rail from the side at the surveyed road cross-section. Its 44-tick horizontal approach was calibrated to the bridge contact. [Bridge, road and roof source records](export-block.md#bridge-cross-section-and-building-roof-checks)

| Route | First contact, local X/Y/Z in metres | Tick | Collision page ready | Lead at 60 Hz | Highest recorded speed |
| --- | --- | ---: | ---: | ---: | ---: |
| Rail from above | 37.35538, 5.88000, 57.05177 | 818 | 759 | 59 ticks | 53.80 m/s |
| Road from side | 37.35674, −0.75406, 57.05343 | 45 | 13 | 32 ticks | 12.77 m/s |
| MCJP roof across the district | 168.19861, 22.46000, 108.55492 | 799 | 736 | 63 ticks | 54.83 m/s |

The bridge first contacts differ horizontally by 0.00215 m and vertically by 6.63406 m. The roof first contact is 0.01650 m from its target. The fully resident native Rapier input replay passed the normal trace verifier. At 200 ms simulated request latency and 20 Mbit/s per channel, the paged Rapier result agreed within 1 cm and on the exact tick, surface and visual source owner in all three cases. After first contact the falling capsule can slide or bounce afterwards. The rail model warps an authored bridge cross-section onto the mapped footprint using IGN LiDAR surface patches. The lower road beneath track is reconstructed from adjacent road observations. The difference at this X/Z does not measure physical clearance or a surveyed railhead. The five-level roof is an exterior model fitted to the same LiDAR acquisition. The landing site helped fit it. [Native and paged contact inputs](route/build_route.py) · [Held-out height tests](export-block.md#bridge-cross-section-and-building-roof-checks)

## Hosted browser descent

Use a checkout with the JavaScript dependencies installed and the TypeScript SDK built. Cook the native replay alongside the same mapped visit and build the Ville-Paris capsule for the browser. The replay is an optional role in the immutable manifest. Visits without that role retain their existing content identity.

```sh
cargo build --locked --release --target wasm32-unknown-unknown -p osage-grenelle-descent
manifest=$(python3 worlds/ville-paris/visit_bundle.py "$route_dir" "$store" --descent-replay "$native_replay")
python3 worlds/ville-paris/serve-visit.py --port 8765 --content-dir "$store"
```

Open `/route.html?manifest=/manifests/<digest>.json` and choose the descent link. Select the rail, road or roof to replay it. The native Rapier implementation advances locally in WebAssembly. The three.js WebGL2 viewer draws the recorded camera path and capsule over the full verified GLB. For the two-origin check, supply the native dynamics report produced alongside its CSV and the mapped S1 summary from this benchmark.

```sh
python3 worlds/ville-paris/visit/route/check-web-descent.py \
  "$manifest" "$native_dir/dynamics.json" "$s1_dir/s1-local.json" "$out"
```

A fresh Chromium 155 profile fetched four immutable resources from the content origin: the manifest, replay, collision mesh and GLB. The page and Wasm came from the application origin. There was no gateway connection. The three runs finished at ticks 900, 140 and 900 with the native final camera keys. The maximum difference between the observed contact and the stored native witness was 1.85 micrometres, including decimal rounding of the reference.

| Route | First tick, native and browser | Browser-to-reference contact distance | WebGL2 frame interval p95 on SwiftShader | Intervals |
|---|---:|---:|---:|---:|
| Rail from above | 818 | 1.02 µm | 183.3 ms | 143 |
| Road from the side | 45 | 0.49 µm | 283.3 ms | 18 |
| Roof | 799 | 1.84 µm | 200.1 ms | 128 |

The harness fixed the drawing buffer to 1280 × 720 at DPR 1. All three final frames were distinct. The software renderer exceeded the 33.3 ms browser target on every route at p95. Qualification on the T1 hardware, WebGPU and the district-scale S1 workload remains open. The local receipt is `bench/out/agent-roadmap/q17-web-descent/browser/receipt.json`, SHA-256 `62fad3d16be07a5d813dd289d9d375847f8c3000de4086df66746b716b7e1468`. It records executable and content digests, first contacts, screenshots and requests. [Browser physics and limitations](../../../knowledge/modules/grenelle-descent.md)

### Streaming the visual district in Chromium

The optional page index in the descent URL selects the same mapped visual source as the collision file. The browser checks its source digest before drawing the coarse scene. Fine pages within 90 m of the capsule foot or camera replace the corresponding coarse placements. Four loads may be outstanding. The reader cancels requests that leave demand and returns to coarse geometry when a resident tile moves more than another half tile out of range. The walk-in entry preserves the page index when opening the descent.

```sh
python3 worlds/ville-paris/publish-visual-pages.py "$native_pages" "$visual_store"
python3 worlds/ville-paris/serve-visit.py --content-dir "$store" --visual-pages "$visual_store" --port 8765
```

Append `&pages=/pages/<index-digest>.json` to the manifest-based walking or descent URL. To reproduce the two-origin visual and network check, pass `--pages "$visual_index" --resident "$resident_run"` to the browser checker above. Its optional `--native-pages "$prefix"` compares final tile coordinates with three headless runs from the native paging command:

```sh
for route in rail road roof; do
  "$ville_paris" --paging --pages "$native_pages" --replay "$native_replay" \
    --route "$route" --visual-radius 90 --delay-ms 0 --mbps-per-kind 10000 --out "$prefix-$route.json"
done
```

In a fresh Chromium 155 profile the three routes shared 10 distinct fine pages out of the district's 290. The application fetched 13 visual resources (index, parent, 10 fine pages and one atlas), plus the visit manifest, replay and collision file. The visual bodies totalled 1,368,386 bytes versus 1,486,092 bytes for the resident GLB. Chromium served four subsequent fine-page reads and one atlas read from disk. Peak concurrency was three fine HTTP requests. Across 218 observed renders the checker found every coarse placement or its detailed replacement exactly once. The three native contact ticks and final fine tile sets matched. Physics still uses the complete contact mesh.

| Final image at 1280 × 720 | Fine tiles / hidden coarse placements | Pixels differing from the resident image | Mean absolute RGB difference, 0–255 | Frame interval p95, software WebGL2 |
|---|---:|---:|---:|---:|
| Rail | 5 / 60 | 0.0760% | 0.0157 | 366.6 ms |
| Road | 7 / 64 | 0.0559% | 0.0122 | 466.6 ms |
| Roof | 7 / 79 | 0.2286% | 0.0627 | 283.2 ms |

The result covers final images and per-render placement ownership. The road had just 13 scored frame intervals. These paired paths used a shared laptop and software rendering. The T1 33.3 ms target remains open. The local receipt is `bench/out/agent-roadmap/q17-web-descent/browser-paged/receipt.json`, SHA-256 `81cc940049949b377a1996b933fce1a6d15249eed9d5a72bc7d1cb6d1360254a`.

The paged browser check also clicks the descent link on the walking page with a manifest and page index on a second origin. It pauses the rail approach’s first fine HTTP responses after the server has returned headers. With all four responses held, all 379 coarse placements remained visible. Selecting the roof with the keyboard cancelled the four rail responses in Chromium. Every placement had one visible representation throughout 222 observed draws in the first run and 185 in a fresh repeat. At the roof, seven fine tiles replaced 79 coarse placements and the 1280 × 720 screenshot matched the uninterrupted roof replay byte for byte. The navigation run disables the browser cache and runs after the cold-transfer accounting. The combined receipt is `bench/out/agent-roadmap/q17-descent-navigation-integrated/receipt.json`, SHA-256 `f918bb4bc95be504d4e4a5530e9d7ea54cd994841bf1fac3ac9572252063adda`.

### Direct and indirect WebGPU draws

Add `renderer=webgpu` to the walking or descent URL for the optional WebGPU path. The district, camera, page requests and capsule replay are the same as for WebGL2. Eligible static triangle meshes use one indexed or non-indexed indirect command per draw. Instanced meshes, groups and custom draw ranges retain the library’s direct path. Use `renderer=webgpu-direct` as a control for the graphics backend. The reader keeps WebGL2 as its default and reports when it falls back.

Chromium 155 on SwiftShader presented all three mapped descents at 1280 × 720. The final direct and indirect WebGPU images matched on all 921,600 pixels on every route. A browser API probe counted 6,422 cumulative indirect commands at the end of the rail route, 7,273 at the road and 14,899 at the roof. The direct control issued zero indirect commands. Both paths selected the native fine tile sets and reached the native contacts. Removing the WebGPU API before opening the visit displayed the WebGL2 fallback and reproduced the three WebGL2 control images byte for byte.

Compared with the resident WebGL2 scene, 7.13%, 8.18% and 4.94% of pixels differed by at least one channel level on the rail, road and roof. Mean absolute RGB differences on the 0–255 scale were 0.116, 0.141 and 0.215. These cross-backend measurements include the change from resident to paged geometry. The controls ran concurrently on a shared CPU. The indirect frame interval p95 exceeded two seconds on every route. Reference laptop timing, full district coverage and public hosting remain open.

Use the arguments from the streamed Chromium check with `--renderer webgpu-direct` for the control. Repeat with `--renderer webgpu --direct-reference "$direct_output" --device-loss` to compare the decoded compositor images and exercise recovery. `--renderer webgpu-fallback` tests the missing-adapter path. The software check uses the Chromium SwiftShader Vulkan adapter with surface presentation enabled. On the reference laptop, pass `--graphics hardware` to run the locally configured Chromium driver and record the selected adapter. The checker rejects known WebGL software renderers and a fallback WebGPU adapter. An independent, sequential direct/indirect run also included real device loss on the rail and roof. Its receipt is `bench/out/agent-roadmap/q17-web-descent/paired-indirect/receipt.json`, SHA-256 `5c4ac527b9e8959f4110082b2da110d9ab19a8ce03706cad101457d5b7007e3a`. The initial indirect review receipt is `bench/out/agent-roadmap/q17-web-descent/final-webgpu/receipt.json` (SHA-256 `9e95b79ba1f7a99b651a9bf297b15772f3e21fa758f52a5c5bf39f2176394c4d`).

### Recovering a running descent after WebGPU device loss

The device-loss oracle starts the rail and roof descents on the indirect WebGPU renderer, lets the real capsule advance at least 180 ticks, then destroys the device through Chromium DevTools. The ordinary viewer receives the device’s `lost` promise and continues on WebGL2. The oracle counts the calls to the underlying Wasm exports and checks for one instance, one trajectory start and all 900 simulation steps. It compares the first contact tick, surface and point, the final camera, the triangle count and the compositor PNG against a fresh WebGL2-only run on the same browser. When the visit includes district pages it also compares the final detailed tiles and checks for loader errors.

Run the standalone probe against the two local origins and Chromium debugger used by the hosted descent check. Pass the immutable manifest URL and the native `references.json` from that check. SwiftShader needs Vulkan surface presentation for the compositor capture.

```sh
node worlds/ville-paris/visit/route/check-descent-device-loss.mjs \
  "$debug_url" "$site_origin" "$manifest_url" "$references" "$out"
```

## Scene coverage and render workload

| Metric | Historical procedural fixture | Mapped Grenelle GLB | Full S1 |
| --- | ---: | ---: | ---: |
| Placed source nodes with meshes | 2,088 | 58 | Report separately |
| Distinct source triangles by position/index stream | 1,404 | 11,773 | ≥1,000,000 |
| Triangles counting each used mesh once, including material variants | 4,308 | 11,773 | Report separately |
| Source triangles after instancing | 616,476 | 11,773 | ≥30,000,000 |
| Published visual triangles after tile clipping | 642,824 | 17,059 | Count separately from source triangles |
| Directory tiles with geometry | 323 | 290 | 2 × 2 km of mapped district |

The historical builder authored two decks at Y = 8 and 16 m, neighbourhood volumes, banks, trees and a tower. Its bounds span about 2.05 × 2.30 km in X/Z. Fresh resident and paged replays touched rail at tick 807, road at 66 and roof at 789. The paged landing files were ready 57, 53 and 57 ticks in advance. These routes read negative tile coordinates. The saved historical visibility experiment contains high, approach, street and descent frames. Withholding building 1077 changed 48,302 pixels on the open street and zero in the occluded view. This measures visibility in the authored scene. [Fixture generator](../fixtures/make_sector.py) · [Visibility oracle](../check-descent-visibility.py)

The [pilot extent](reference/pilot-crop.json) fixes a 2,000 × 2,000 m square aligned with Lambert-93 grid east and north (EPSG:2154, RGF93 v1). Its centre is the arithmetic mean of the four distinct projected vertices of the 2015 Bir-Hakeim footprint, rounded to the centimetre. The southwest corner is (646729.10, 6860972.39) m and the northeast corner (648729.10, 6862972.39) m. The source's longitude and latitude use the conventional geographic equivalence with WGS 84 for this planning extent. EPSG assigns the datum operation a 1 m accuracy. The centimetre rounding specifies grid reproducibility. The existing visit retains its own vertical reference. [IGN numerical projection controls, pp. 32–33](https://fiches-geodesie.ign.fr/contenu/fichiers/documentation/representations-planes_v3-0.pdf#page=33) · [EPSG geographic operation 1671](https://epsg.io/1671)

Run `python3 worlds/ville-paris/pilot_crop.py --geojson pilot.geojson` to verify the source and export the district boundary and each historical request window as geographic polygons for GIS. The 73 road axes and one water feature come from identical request windows of 147,922 m² (3.698% of the pilot). The 39 buildings and one retained POI come from windows of 23,866 m² (0.597%). The percentages describe where features were requested. The four windows overlap.

### Convert Lambert-93 and the cooked scene

The visit manifest fixes the local origin and the axes used by the GLB. The horizontal bridge between frames first inverts Lambert-93 to longitude and latitude, then applies the same WGS84 ellipsoid scales at that origin as the visit exporter. The reverse operation undoes that local linearization and projects to Lambert-93. Supply a local content-addressed manifest to convert one pair of metres or check the visual asset.

```sh
python3 worlds/ville-paris/pilot_scene.py "$manifest" --to-scene 647665.00 6862058.40
python3 worlds/ville-paris/pilot_scene.py "$manifest" --to-lambert -61.12373 -79.69237
python3 worlds/ville-paris/pilot_scene.py "$manifest" --check
```

In the Grenelle manifest `27dcb01d…`, local X is east and local Z is south. The scene origin projects to E 647725.395, N 6861978.168 m. The crop centre falls at scene X 3.758, Z 5.745 m. At the origin, true north has a clockwise bearing of +0.516952° from Lambert grid north. Simply subtracting projected eastings and northings would rotate the placement. Future city tiles defined in grid axes will need to preserve this distinction when showing an existing visit.

The check runs the IGN numerical examples for the forward and inverse Lambert-93 projection. It then reads the immutable visual GLB, applies its node transforms, and compares two outer-ring vertices of IGN BD TOPO Seine feature `SURF_EAU0000000000144775` in both directions. Each vertex is identified by its ring index and the closest shoreline point to an endpoint of a named road in the archived extract.

| Bank and road | Ring vertex | Lambert E, N (m) | Scene X, Z (m) |
| --- | ---: | ---: | ---: |
| Passy, Avenue du Président Kennedy | 70 | 647665.000, 6862058.400 | −61.124, −79.692 |
| Grenelle, Quai de Grenelle | 18 | 647774.500, 6861878.999 | 50.003, 98.732 |

For this GLB, both forward and reverse residuals are below 0.000002 m. Round trips on the perimeter of the 2 km square stay below 0.000001 m. These residuals measure numerical agreement between the archived geometry and its rendering. The scene and these points share source geometry. Independent surveyed control, source positional accuracy, the precise WGS84/RGF93 realization and epoch, and the vertical datum transformation remain open. The converter only takes X/Z or E/N. [Coordinate tool](../pilot_scene.py) · [Data attribution](reference/block.geojson.license)

### Collision coverage

Features can extend beyond their request windows, particularly the Seine polygon. On the frozen Lambert-93 grid, 9 of 1,600 sample centres at 50 m spacing intersect the horizontal projection of a published collision triangle in manifest `c255457c…`. The historical local east/north grid counted 8 centres on the same mesh. Grid orientation changes which centres fall inside a triangle. The sample is a coverage indicator, not a precise surface area or a navigation test. This package has no mapped Eiffel Tower mesh. Its three approach traces load nonnegative visual tile keys. The camera-cut replay below also exercises two requests west of the local origin. The two-camera run below reads two negative-X visual tiles. An actor route traversing negative tile coordinates remains open. A conservative next integration is to extend the same page/source-ID check to a surveyed adjacent tile and then a mapped sightline to the tower once the required district sources have been approved and frozen. [Local feature inventory](reference/block.geojson) · [Bridge footprint](reference/bridge.geojson)

## Visual page repair and views

Six mapped building meshes were compact enough for a single visual placement but had collision triangles assigned to neighbouring tiles. The native reader rejected the old pages with `collision owner has no matching visual piece`. The cooker now fragments the visual geometry for such legacy collision owners. All six original source IDs remain present in their physical tiles. Their 3,652 source triangles produced 3,972 clipped triangles with zero duplicate faces. The audit matched 166 boundary vertices across adjacent tiles after rounding positions to 0.1 mm. Maximum relative surface-area error was 5.81 × 10⁻⁸ and maximum area-weighted centroid shift was 1.01 × 10⁻⁶ m. The entire historical GLB recooked identically before and after the repair, including all 556 files and directory SHA-256 `3fa60181499cda98151e08374c2c2acd1b03d794aa78c89c54dca330079193c2`. Synthetic positive and negative boundary crossings also pass. [Seam and owner audit](../check-page-owner-seams.py) · [Regression fixture](../test_paging_owner_seams.py)

Four 1280 × 720 native views on Intel Iris Xe Vulkan compare the original GLB and all-resident paged geometry at the same pose. Respectively for the river release, rail, road and roof, 7, 2, 8 and 16 pixels differed by over 12 channel levels out of 921,600 per image. The rooftop and deck pictures show actual simplified geometry. These comparisons concern single-camera geometry publication, not frame rate or geographic skyline fidelity.

## One-tick camera cut from the bridge to the MCJP roof

The normal paged renderer follows the same falling rail capsule while its camera looks at the bridge until tick 35. At tick 36 the eye moves 240.46 m to a pose looking back toward the mapped MCJP roof. The sight direction changes by 146.44° in one 60 Hz tick. The normal render-world trace contains every integer tick from 0 through 61 in one process. Independent replays ending at 35 and 36 reproduce that same prefix for capture. The visual radius is 90 m, the transfer latency is a simulated 200 ms, and each channel carries 20 Mbit/s. The cook, source geometry, starting body state and physical route are unchanged across controls. [Frozen camera-cut oracle](../check-s1-camera-cut.py)

| Camera state | Fine pages / coarse instances resident | Meshes visible to render camera, streamed / all resident | Pixels differing from original GLB, streamed / all resident |
| --- | ---: | ---: | ---: |
| Bridge, tick 35 | 1 / 374 | 221 / 250 | 12,316 / 1 |
| Roof, cut tick 36 | 0 / 379 | 77 / 104 | 1,861 / 3 |
| Roof, destination pages ready at tick 61 | 6 / 307 | 92 / 104 | 990 / 3 |

Each image has 921,600 pixels. A pixel counts when any 8-bit RGB channel differs by more than 12. On the cut tick the camera draws the coarse scene while its destination pages load. Comparing this image to the former bridge view changes 723,928 pixels. Between ticks 36 and 61 all four newly requested destination tiles publish, the first at tick 49 and the last 25 ticks after the cut (417 ms simulated). The other two fine pages still relevant to the new view were already requested before the cut. The reader evicts (0, 0), cancels queued tile (−1, 1), and discards obsolete in-flight tiles (0, 1) and (−1, 0) before simulated disk read. Total fine-page bytes read by the visual lane rise from 52,908 to 157,844. The 900-tick cut and uncut replays produce identical physical page events, first rail contact at tick 818 (source node 44, face 29), and final foot position.

The all-resident control uses 290 pages. The source control opens the original manifest GLB in the native viewer at the same tick and pose. At tick 61 the selected 90 m radius still leaves distant fine detail out of the published scene. The primary trace samples the render world immediately after each update. Each PNG reads back the terminal pose with the replay paused while the screenshot service completes. This does not measure first-scanout pixels or display timing. The automatic optional building occlusion pass was inactive at both poses. The two rendered views confirm normal frustum reselection and coarser geometry during publication. The check does not exercise temporal occlusion history, a surveyed skyline, two simultaneous views or Gate 2. [Render and screenshot sampling](../src/paging/live.rs)

Run the local descent oracle below to create its deterministic replay and page directory. The camera-cut check requires the same local manifest, ffmpeg and a native display.

```sh
python3 worlds/ville-paris/check-s1-camera-cut.py --binary "$binary" --manifest "$manifest" \
  --pages "$out/mapped-pages" --replay "$out/mapped-replay.json" --out "$out/camera-cut"
```

The cut replay SHA-256 is `544a57a97c03e169689d706fc3fb9ab8008114d000e54988dfeeff0647b283de`. The local review copy in `bench/out/agent-roadmap/s1-camera-cut/` contains the replay, receipt, six-view comparison and their checksums. The receipt SHA-256 is `74175bde29bd208dfc0795e6d5f65f803b68aefb06d75435ae7a9badda9eafc3` and the comparison sheet SHA-256 is `2e1633f7bd325a3a6c56b2d9a823b88f4ef72c280a46d66542601e3733e28902`. The raw native and GPU receipts and lossless images remain in the oracle output directory.

## Two simultaneous native cameras

The paged loader accepts a second camera track from the same replay with `--second-camera ROUTE`. Both cameras render in the same Bevy application and GPU update, into distinct full-size colour images. Their views share the capsule, visual file queue, resident tile geometry, source entities, materials and mesh uploads. Each camera has its own transform, frustum, visibility selection and colour target. The optional `--second-shot` captures its colour image alongside the primary `--shot` during the same paused update. The second route supplies only camera keys. Its body motion is never simulated. [Paged replay and visual requests](../src/paging/mod.rs) · [Native render targets and frame sampling](../src/paging/live.rs)

| Native run at tick 90 | Visual tiles read and resident | Fine-page payload bytes | Fine triangles in the shared scene | Visible meshes by camera |
| --- | ---: | ---: | ---: | --- |
| Bridge alone | 6 | 156,613 | 10,035 | 239 |
| MCJP roof alone | 6 | 104,936 | 6,482 | 92 |
| Simultaneous bridge and roof | 10 | 184,496 | 11,494 | 241 and 98 |
| Two coincident bridge views | 6 | 156,613 | 10,035 | 239 and 239 |

The single-camera sets have four exclusive tiles apiece and share (1, 0) and (1, 1). Their exact union is ten tiles. The shared reader saves 77,053 visual payload bytes (29.5%) compared with the sum from the two independent readers. The bridge view also loads (−1, 0) and (−1, 1). These byte counts exclude the index, coarse parent, physical files and GPU storage. The mapped block uses fixed-detail visual pages. Per-owner adaptive detail has its own two-camera fixture with distinct visual mesh and texture references. [Adaptive two-camera measurements](s1-adaptive-cameras.md) The actor's physical requests, bytes and final foot position are identical in every control.

The frozen cameras look toward the bridge rail and MCJP roof from eyes 240.46 m apart with sight directions differing by 146.44°. Each target has 1,280 × 720 pixels. The simultaneous render differs from the original source GLB in 1 pixel on the bridge and 127 on the roof at a threshold of 12/255 in any RGB channel. The roof camera alone differs in 990 pixels. The additional fine detail loaded for the bridge improves that roof view. The simultaneous pair differs from one another in 723,869 pixels. Two coincident cameras differ in zero pixels at this threshold. The GPU receipt records each eye, direction and viewport from Bevy’s extracted render world on the same tick. A separate run starts both cameras at the bridge, keeps the first still, and moves the second to the roof from ticks 15 to 45. At tick 30 its extracted eye is halfway between the two poses and its frustum contains 17 meshes, while the primary view still contains 218. Both views have ten resident fine pages by tick 75.

Reproduce after cooking the local descent below. The oracle requires ffmpeg and a native GPU setup. It renders both endpoints, a coincident-camera control and the separating trajectory against the same frozen page index. It also renders the original unsplit GLB independently at the two final poses. The timing and bytes use the simulated 200 ms request latency and 20 Mbit/s per channel. The image comparison is against the local model. The experiment does not measure display scanout, frame cadence, a surveyed skyline, city-wide density or Gate 2.

```sh
python3 worlds/ville-paris/check-s1-camera-pair.py --binary "$binary" --manifest "$manifest" \
  --pages "$out/mapped-pages" --replay "$out/mapped-replay.json" --out "$out/camera-pair"
```

The review directory `bench/out/agent-roadmap/s1-camera-pair/` holds the replay, receipt and four-image comparison. Its SHA-256 sums are listed in `SHA256SUMS`. The receipt is `0861f699ddb64f40f574d718b59b9f4fc4b1cbe4d7182f8ced9335936ff092f6` and the sheet is `2036827a1c2067f39f4e8cb324ba3eed0895f3ec0c46d3fd4b6cb0c22852e04e`. The native binary was an offline Cargo dev build, SHA-256 `41318a9d11f3a974fe98763f3a15344310609d7dcc1bf2ac11695652d7ac88e3`, on Intel Iris Xe with Mesa 26.2.5 Vulkan.

### Single-camera regression and Kart T2 control

Replaying the earlier one-tick cut on the new native build reproduces all nine frozen PNGs byte for byte. All fields in its receipt agree except the executable SHA-256. The local `osage-ville-paris` binary suite passed 84 tests with four opt-in measurement tests ignored, including a new regression for visual union, coincident views and independent physical demand. The focused Clippy run passed with warnings denied.

The separate Kart T2 control repeated the stock 2,400-frame `paddock` race on the same laptop, after the concurrent S5/CPU campaigns finished. Both runs used the Iris Xe, Mesa 26.2.5 Vulkan, 1,920 × 1,080 output and 1,632 × 918 internal rendering. The archived control is `bench/out/T2-20261210-smoke/report.json`. The repeat ran the existing release Kart executable (SHA-256 `a5d8f41b52a82030ab2eb970d211729f91a13649f4b655176a54ae5dabae2bf8`) with `--bench --tier T2 --headless`. Both report content manifest `b0f80b1d9fb59ec08136866c9131d903a629a497dcdfcf93cc0ada388b755f3f`. The repeat selected the manifest stored at `ae8a4b3:assets/manifest.toml` and the locally retained assets. The historical receipt identifies its checkout but does not record an executable SHA.

| Kart run | Timed frames | Mean | p95 | p99 |
| --- | ---: | ---: | ---: | ---: |
| Historical control | 2,265 | 31.19 ms | 46.31 ms | 65.62 ms |
| Repeat | 2,264 | 29.71 ms | 38.12 ms | 43.17 ms |

Both races finish with digest `2a62476cae77818b`. Three of four captures match exactly. At frame 300, 1,904 pixels differ, with a maximum channel change of 9/255. No capture exceeds the 12-level threshold. In the repeat, 99.6% of frames exceed the T2 budget of 16.67 ms. A single pair on this shared machine cannot attribute changes in Kart timing to Grenelle or measure the cadence of its two cameras. The lightweight review directory also contains both Kart reports and `kart-comparison.json` with the four RGB comparisons.

The 2026-12-11 browser integration rechecked both archived Iris Xe reports and all eight images. A new full-resolution Kart T2 control with the frozen native executable and Chromium’s SwiftShader Vulkan ICD consumed 2,545 CPU seconds in 1,043 elapsed seconds before it was stopped. It had produced no scheduled screenshot or timing report. A separate procedural control at 320 × 180 output produced a verified 272 × 153 image. The commands, archive comparison and measured limits are in `bench/out/agent-roadmap/q17-kart-control/`.

### Consecutive GPU frame completions on the mapped routes

The cadence trial renders every simulation tick. It runs the bridge and roof cameras separately and the bridge with a second camera moving to the roof. Every view has its own 1,280 × 720 offscreen colour target. One warm-up round runs all three cases, followed by five rounds in rotating order. Each process renders 270 consecutive frames. Ticks 90–269 contribute 180 intervals per process and 900 per route across the five scored rounds. The reader checks final foot position, six fine pages per single view and ten in the pair. Both extracted camera poses and colour targets are checked on each paired frame.

The measured interval begins immediately after waiting for the previous GPU frame to complete and ends immediately after the corresponding wait for the current frame. It includes CPU work between the two renders, GPU work and host scheduling. The separate render-to-fence interval starts at the renderer update. The first frame has no preceding completion. The results describe serial offscreen rendering on the recorded adapter. Desktop presentation cadence requires a separate measurement.

```sh
cargo build --locked --release -p osage-ville-paris --bin ville-paris
python3 worlds/ville-paris/check-s1-camera-pacing.py --binary target/release/ville-paris \
  --manifest "$manifest" --pages "$out/mapped-pages" --replay "$out/mapped-replay.json" \
  --out "$out/camera-pacing"
```

The runner writes the profile's executable digest, individual frame traces, page-reader receipts and per-round percentiles. The summary gives each route's median of the five round percentiles, the worst steady interval and the number exceeding the 60 Hz budget. The source manifest, replay and page index are pinned to the local descent above.

On Intel Iris Xe with Mesa 26.2.5 Vulkan, the Cargo dev build produced the following steady-state completion intervals. Other builds shared the host. Each row covers 900 intervals and exceeded 16.67 ms in all 900. The frame-time budget remains open.

| Route | p50 | p95 | p99 | Worst single interval | Range of the five p95 values |
| --- | ---: | ---: | ---: | ---: | ---: |
| Bridge | 53.74 ms | 84.89 ms | 133.04 ms | 166.72 ms | 69.98–114.19 ms |
| Roof | 54.22 ms | 83.20 ms | 107.36 ms | 197.04 ms | 68.49–103.13 ms |
| Two cameras | 86.59 ms | 131.38 ms | 168.37 ms | 248.34 ms | 107.03–183.81 ms |

The executable SHA-256 was `816e7c7d1cc6b6ff63db90e46c1e6f230b79adec0405f21a5e05314a6f558a60`. The stored receipt `bench/out/agent-roadmap/s1-pacing/dev-series/summary.json` has SHA-256 `46ba02632df92f940d819ca66506525067ff8be61437ea56bf45a749328c988e`. The mapped pages kept their fixed object representations throughout.

The Cargo release build ran the same five scored rounds on the same adapter, replay and page index. All 2,700 steady intervals exceeded 16.67 ms. The final foot position and page counts matched dev in every round.

| Route | Release p50 | Release p95 | Release p99 | Worst single interval | Range of the five release p95 values |
| --- | ---: | ---: | ---: | ---: | ---: |
| Bridge | 32.75 ms | 44.63 ms | 58.53 ms | 82.53 ms | 32.92–59.05 ms |
| Roof | 29.55 ms | 39.96 ms | 50.10 ms | 57.64 ms | 33.68–46.08 ms |
| Two cameras | 40.89 ms | 52.62 ms | 57.29 ms | 95.66 ms | 47.53–61.59 ms |

The paired p95 fell from 131.38 ms in dev to 52.62 ms in release, still 35.95 ms above the 60 Hz budget. Within the release run the paired render-to-fence p95 was 51.59 ms. This interval includes the renderer’s CPU work and the wait for GPU completion. Profiling that interval on an idle host is the next step.

The release renderer ran at nice 0 with access to all 12 logical CPUs on an Intel Core i5-1335U. The CPU governor read `powersave`. Across the warm-up and measured rounds, 76 samples taken approximately three seconds apart recorded median host CPU utilization of 72.7% (47.0–91.1%). Build processes consumed a median 2.97 logical CPUs. Host load varied between the dev and release runs, so the observed difference includes scheduling effects.

The release executable SHA-256 is `c23e73f335db06d3f32d801647adba19190a0219f14f8074ea40015883da3255`. The release receipt at `bench/out/agent-roadmap/s1-pacing/release/summary.json` has SHA-256 `3eb5e312587c8b945d3ea3372da2e20ccb14a4c557081e7277318e85183f5e1f`. From `bench/out/agent-roadmap/s1-pacing/`, run `sha256sum -c SHA256SUMS` to check both binaries, the two summaries, both replays, all 72 traces and reader receipts, and the release CPU samples.

### How frame cost changes with target resolution

On the same frozen release binary, each camera rendered at 1280 × 720, 960 × 540 and 640 × 360. Only the replay’s viewport changed. Each of five scored blocks interleaved all nine route/size combinations after an unscored block. The 60 Hz reference remains 16.67 ms at 1280 × 720. Each row contains 900 steady intervals from ticks 90–269.

| Route | Target per camera | Completion p50 | Completion p95 | Render-to-fence p50 | Render-to-fence p95 |
| --- | --- | ---: | ---: | ---: | ---: |
| Bridge | 1280 × 720 | 35.09 ms | 52.55 ms | 34.22 ms | 51.59 ms |
| Bridge | 960 × 540 | 33.67 ms | 55.44 ms | 32.71 ms | 54.24 ms |
| Bridge | 640 × 360 | 30.59 ms | 42.43 ms | 29.60 ms | 41.54 ms |
| Roof | 1280 × 720 | 32.11 ms | 38.68 ms | 31.36 ms | 37.97 ms |
| Roof | 960 × 540 | 33.55 ms | 55.53 ms | 32.70 ms | 54.92 ms |
| Roof | 640 × 360 | 29.25 ms | 36.28 ms | 28.46 ms | 35.38 ms |
| Two cameras | 1280 × 720 | 44.83 ms | 56.94 ms | 43.87 ms | 55.85 ms |
| Two cameras | 960 × 540 | 50.33 ms | 78.18 ms | 49.40 ms | 77.07 ms |
| Two cameras | 640 × 360 | 41.03 ms | 63.51 ms | 40.14 ms | 62.49 ms |

All 8,100 completion intervals exceeded the budget. Removing three quarters of the paired output pixels reduced the median render-to-fence time by 3.73 ms. A straight line through the two endpoint medians gives a 38.89 ms intercept and a 4.98 ms native pixel term. The intermediate pair took 7.71 ms longer than this line predicts. The endpoint model also underestimates the intermediate bridge and roof by 1.19 and 3.03 ms. Each intercept extrapolates renderer CPU work, GPU work and scheduling delays to a zero-sized target outside the measured range.

Across the 45 measured processes, median host CPU utilization was 81.2% (47.7–98.2%) on the same 12 logical CPUs. A Chromium control started and stopped during the final block’s intermediate roof and native bridge runs. Both runs are included. Four full blocks also have Intel i915 counters. For the paired native, intermediate and smallest targets, the renderer’s render engine was active for 34.4%, 31.4% and 28.7% of the middle half of process wall time at the median. The i915 counter covers process render-engine activity across frames. Individual graphics pass durations require separate instrumentation.

All 270 ticks per run retained the same camera poses, visible mesh counts and page events for a given route across all target sizes. The bridge read six pages and finished with 239 visible meshes, the roof six pages and 92 meshes. The moving pair read ten pages and finished with 241 and 98 meshes. At tick 269 each paired bridge image matched its single bridge rendering at the 12/255 channel threshold. Compared with the unsplit source rendered at each target’s own size, at most 0.12% of pixels exceeded that threshold across all single and paired views.

A separate control kept both cameras on the bridge, with the same six pages and visible meshes as the single bridge. Three interleaved scored rounds measured a median additional render-to-fence p50 of 21.17 ms at 1280 × 720 (12.91–28.71 ms across rounds) and 11.35 ms at 640 × 360 (7.73–22.47 ms). At both sizes the single image and the two coincident images were byte-identical. The two distinct views in the mapped pair differ in more than 78% of pixels at every size, so sharing a finished picture cannot recover this cost in the scored route. An idle-host trace of renderer CPU submission, graphics passes and waits can localize the remaining time before a change to the renderer.

The review copy in `bench/out/agent-roadmap/s1-target-resolution/` contains `summary.json` (SHA-256 `26d296b1fb8511739653f2906f178b39ad48d4be641a82ede740141e96910f4e`) and `target-resolution.tar.zst`. The archive contains all 70 runs, 24 PNGs, per-process CPU records and the sampled i915 counters. Both the review directory and expanded archive contain a `SHA256SUMS` file.

Run the resolution trial with the release executable and the mapped inputs from the cadence trial. The script records the target dimensions, decoded images, CPU conditions and individual frame timings. The final check can also read an existing result directory with `--summarise-only`.

```sh
python3 worlds/ville-paris/check-s1-target-resolution.py --binary "$binary" \
  --manifest "$manifest" --pages "$out/mapped-pages" --replay "$out/mapped-replay.json" \
  --out "$out/target-resolution"
```

## Reproduce

Supply the local binary, stepped manifest, archived height receipt and historical page directory. The `--shots` option also requires ffmpeg and a configured display. It writes both images and decoded RGB hashes. Omitting it runs the headless replay.

```sh
python3 worlds/ville-paris/check-s1-local.py --binary "$binary" --manifest "$manifest" \
  --heights "$archive/grenelle-route/heights.json" \
  --historical-pages "$archive/ville-paris/first-frame/pages" --out "$out" --shots
python3 worlds/ville-paris/check-page-owner-seams.py "$visual_glb" "$out/mapped-pages" "$out/seams.json"
python3 -m unittest discover -s worlds/ville-paris -p 'test_paging*.py'
```

The frozen native binary was `980ed2366366246a74d727bf38e9f2de5bd7d71d3eea160a3d736a773d744f68`. The height receipt was `6e66edb5640014eb9567008c0ad52dd5c5a3a3b3f854f5b16d9ca9c3021daec0`. The mapped full-physics trace SHA-256 was `a0bad5bed2d2b4ad71d9a9c80ca1611e86a84c358f664e1df455d42ef29f241f`. The report records individual scene and page-directory digests, source and post-cook triangle counts, first-contact positions, page lead and image comparisons.

The maintainer's main checkout also keeps the review copy under `bench/out/agent-roadmap/s1-local/`. It contains the lightweight JSON receipt, the generated replay, the seam measurements and the four-view sheet. The receipt SHA-256 is `449bf485817430693c3ac3fbf024d98c2b16f5263643560ba5308246962b1dfc`. The sheet SHA-256 is `6811b60b5216f182bc25fb93eff9d47f7fb353b56452100d21f644c256579425`. Run `sha256sum -c SHA256SUMS` in that directory to verify all four review files.
