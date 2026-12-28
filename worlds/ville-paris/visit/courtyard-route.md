<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Walking from the Grenelle courtyard to Passy

Join the populated bridge visit and detach the cast-iron bollard near the starting position. The page gives a direction relative to the camera and the distance to the next turn. Follow **Cour de Grenelle** off the bridge to the modelled entrance, walk into the open courtyard, then follow **Retour vers le pont**. Cross Bir-Hakeim to **Rive de Passy** and follow **Retour à la borne**. A second authenticated visitor can stay by the post and watch its state while the traveller leaves its interest area. The return ends at the departure point beside the fallen post.

## Build and replay locally

The input is the populated Grenelle bollard visit, including its content-addressed objects. The bridge expansion retains its 32 patrols, starting position, furniture roles and original quarter-metre cells. The courtyard cook uses the local building and road extract, the original scene and the geographic Python environment used for the Grenelle roof cook (including NumPy, SciPy, OpenCV and Shapely 2.1 or newer).

```sh
world=worlds/ville-paris
out=bench/out/agent-roadmap/grenelle-two-client
bridge=$(python3 "$world/bundle-bridge-walk.py" "$BOLLARD_MANIFEST" "$out/store")
court=$(python3 "$world/visit/route/build_courtyard.py" "$bridge" "$out/courtyard-open")
dressed=$(python3 "$world/visit/route/build_courtyard.py" "$bridge" "$out/courtyard-dressed" --dressed)
python3 "$world/check-s6-route-geometry.py" --expect courtyard "$court"
python3 "$world/check-courtyard-motion.py" "$PWD" "$court" "$out/plain-views" --views
python3 "$world/check-courtyard-motion.py" "$PWD" "$dressed" "$out/dressed-views" --views
python3 "$world/check-courtyard-dressing.py" "$court" "$dressed"
python3 "$world/check-courtyard-pair.py" "$court" "$dressed" "$out/plain-views" "$out/dressed-views"
python3 "$world/check-bollard-scope.py" "$PWD" target/debug/paris-server "$court" "$out/two-pages" --courtyard-and-passy
```

The last command runs two independent Chromium processes on loopback. The normal page takes keyboard input and displays the replicated post. For an interactive visit, serve the directory containing `manifests/` and `objects/` with `serve-visit.py --content-dir`, start the region with the same manifest and a persistent ID ledger and bollard journal, then open `/route.html?world=ws://127.0.0.1:7878`. [Two-client setup and measurements](bollard-two-client.md) · [Regional IDs](region-ids.md)

## Both banks on the same walk

Use the dressed courtyard above as the input for the full street and
river scene. The builder checks the input digest. Keep the two versions
in separate directories. The paired checker uses Shapely and ImageMagick.
Run the two live trials sequentially for comparable machine load.

```sh
city=$(python3 "$world/visit/route/build_riverbank.py" "$dressed" "$out/city" --s6)
python3 "$world/check-s6-route-geometry.py" --expect courtyard "$city"
for camera in eyes follow; do
  python3 "$world/check-s6-camera.py" "$court" "$out/$camera-base.json" --camera "$camera"
  python3 "$world/check-s6-camera.py" "$city" "$out/$camera-city.json" --camera "$camera" --reference "$out/$camera-base.json"
done
python3 "$world/check-bollard-scope.py" "$PWD" target/debug/paris-server "$city" "$out/city-pages" --courtyard-and-passy
python3 "$world/check-district-lod.py" "$court" "$PWD" "$out/views-plain" --mode s6-views
python3 "$world/check-district-lod.py" "$city" "$PWD" "$out/views-city" --mode s6-views
python3 "$world/check-s6-city.py" "$court" "$city" --live "$out/two-pages" "$out/city-pages" --views "$out/views-plain" "$out/views-city"
```

The two live receipts cover the moving visitor and a stationary witness.
The nine paired views use fixed cameras separately from the walking test.
The island is visible. Its experimental ramp would change the shared
walking grid and is omitted.

### Optional approach to the avenue

Use the graded city as the image control. The link narrows the sidewalk
near the street and carries the road up to the existing avenue. The
physical turn remains on the bridge.

```sh
linked=$(python3 "$world/visit/route/build_riverbank.py" "$dressed" "$out/linked" --s6-link)
python3 "$world/check-district-lod.py" "$linked" "$PWD" "$out/views-linked" --mode s6-views
python3 "$world/check-bollard-scope.py" "$PWD" target/debug/paris-server "$linked" "$out/linked-pages" --courtyard-and-passy
python3 "$world/check-s6-city.py" "$court" "$linked" --live "$out/two-pages" "$out/linked-pages" --grade-control "$city" --views "$out/views-city" "$out/views-linked"
```

### Walk to the Passy shops

Build from the linked S6 control above. The mixed materials require
the local registered CC0 asphalt and concrete maps. Run the wire check
in a fresh directory with the Paris server built for the visit.

```sh
r="$world/visit/route"
control=$(python3 "$r/passy_access.py" --barriers "$linked" "$out/passy-control")
walk=$(python3 "$r/passy_access.py" --kerbs "$linked" "$out/passy-walk")
shops=$(python3 "$world/bundle-asphalt.py" --passy "$walk" "$out/passy-finished")
node "$r/check-passy-access.mjs" "$shops" "$control"
cargo build -p osage-world-paris --example trace_walk_grid
node "$r/check-passy-kerbs.mjs" "$shops" target/debug/examples/trace_walk_grid
node "$r/check-passy-posts.mjs" "$shops" target/debug/examples/trace_walk_grid
PASSY_MANIFEST="$shops" cargo test -p osage-world-paris --lib walk::street -- --include-ignored --nocapture
node "$r/check-passy-start.mjs" "$shops" "$out" --kerbs
node "$r/check-cygnes-wire.mjs" target/debug/paris-server "$shops" "$out/passy-wire"
node "$r/check-cygnes-wire.mjs" target/debug/paris-server "$shops" "$out/passy-run" --run --kerbs
node --test "$r/check-walk-send-window.mjs"
echo "http://127.0.0.1:8765/route.html?manifest=/manifests/$(basename "$shops")&depart=passy&condition=night-rain"
python3 "$world/serve-visit.py" --content-dir "$out/passy-finished"
```

Use `condition=late-rain` to see the same street after the bookshops
close, or `condition=late` for dry pavement. The two **Fin de nuit**
entries in the conditions menu also select these local presets.

On a shared visit with a regional clock, select **Heure simulée** or
use `condition=hours`. One fictional day lasts 24 simulated minutes.
The bookshops open from 08:00 to 21:00. Lighting fades from 06:30
to 07:00 and from 18:30 to 19:00. The sun moves from east to west
and reaches its highest point at 12:45. This dry mode follows the
region tick and is independent of the **Météo du monde** shower.

The optional second manifest checks the grid against the unpadded
D-368 control. Use `--slide` instead of `--kerbs` for the older D-369 fixture.
Omit the kerb probes in that case. No flags produces the D-367
height-only server control.

Open the printed URL in a browser. Use the arrow keys to walk,
hold Shift to run at 4 m/s,
drag to look around and select **Départ à Grenelle** for the full
route. In a regional session the guest starts on the bridge.
After the courtyard return, the guide leads across the level deck,
down the left approach and across the marked crossing, then back.
The optional circuit has [separate checks](../../../knowledge/oracles/grenelle-route-geometry.md#passy-pedestrian-crossing).

### Sun and shadow comparison

Choose **Soleil haut** in the visit menu or open the route with
`condition=sun`. This uses a static shadow map. **Jour** restores
the cheaper unshadowed setting. On the linked bundle, compare the
court, Passy and the aerial view with the exact same sun and a
zero-strength shadow control.

```sh
python3 "$world/check-district-lod.py" "$linked" "$PWD" "$out/sun" --mode s6-sun
```

## Geography and authored content

IGN building `BATIMENT0000000241922939` has a 30.58 m² inner ring. The destination lies 1.84 m inside that ring. The approach branches off the existing walk at regional X/Z (83.033, 111.825) and follows the mapped street `TRONROUT0000000330588197` towards the southwest side of the footprint. A 74.06 m walk from that junction reaches the interior. The pavement, two-metre opening, limewashed passage with 2.75 m headroom and courtyard floor are authored. Their positions and heights beyond the original quay are design choices. The opposite-bank station is on the bridge deck, 11.30 m beyond the northwestern water boundary in the local IGN extract. The arrival and return stem from the bridge-side spawn. [Source geometry and geographic oracle](../../../knowledge/oracles/grenelle-route-geometry.md)

The original populated manifest rasterized 261 × 205 walking cells. The extended bridge uses 821 × 950 and the courtyard uses 880 × 1,083. The court's uncompressed height object is 3,812,160 bytes. The region samples this grid, while the browser's local capsule also collides against walls and the passage ceiling. A trial with a surface spanning the entrance demonstrated the difference: the server admitted the traveller, but the browser capsule stopped at the entrance. The corrected cook leaves both ends open. In the repeatable negative controls, reintroducing the obstruction stops the traveller and removing the floor loses support. [Physical replay and controls](../../../knowledge/oracles/grenelle-route-geometry.md)


## Walking and appearance

The Grenelle browser visit has an optional **Alléger le rendu en mouvement** checkbox beside the visual conditions. It is off by default. When enabled, measured camera translation above 1.5 cm or rotation above 0.002 radians lowers only the WebGL drawing buffer to 65% of the capped device pixel ratio; the canvas CSS size and DOM controls stay unchanged. After 500 ms without another camera change it restores the original ratio. Unchecking, hiding the page or losing the graphics context restores it immediately. Resizes retain the current ratio, and audit mode hides the option. In an isolated Chromium SwiftShader visit at 1,000 × 800 CSS pixels and device scale 1.5, the route canvas measured 905 × 560 CSS pixels and 1,357 × 840 buffer pixels with the option off. During camera translation and rotation it measured 882 × 546 buffer pixels; its CSS dimensions stayed 905 × 560. Buffer pixel count fell from 1,139,880 to 481,572 (42.25%); it returned to 1,357 × 840 after 650 ms of stillness and immediately on unchecking. This is a software-rendered buffer measurement, not a frame-rate claim.

On 2026-12-12, a single temporary headless Chromium process repeated an 8.5 s W/KeyW bridge walk in ABBA order at 1,280 × 800 viewport CSS pixels, DPR 1. Each passage moved 14 m according to the page's rounded distance display. Full-resolution A passages averaged 9.90 and 9.50 rAF intervals per second; reduced-resolution B passages averaged 15.99 and 16.19. The B canvas changed from 1,163 × 560 to 755 × 364 backing pixels after 72.0 and 63.2 ms, then returned to full size 433.4 and 483.3 ms after key release. Per-segment rAF fps mean / max and rAF interval p95 were A1 9.90 / 60.24 fps, 116.7 ms; B1 15.99 / 60.24 fps, 66.8 ms; B2 16.19 / 60.24 fps, 83.4 ms; A2 9.50 / 59.88 fps, 133.4 ms. The longest intervals were A1 166.6 ms (zero-based interval 82, ending 8,470.7 ms after the segment began), B1 233.4 ms (interval 1, ending at 305.4 ms), B2 216.7 ms (interval 1, ending at 279.9 ms) and A2 200.0 ms (interval 60, ending at 6,600.7 ms). In both B passages interval 0 contains the resolution change and the longest interval is the following interval 1; these are timing observations only. No long frames were filtered. The queue-tail intervals and maximums show substantial jitter despite the higher average cadence at reduced resolution. This does not predict performance on a user's GPU. The reproducible controller is [bench-motion-resolution.mjs](route/bench-motion-resolution.mjs); raw per-rAF samples are in `../osage/bench/out/agent-roadmap/motion-resolution-ab/receipt.json`.

### Fixed drawing buffer trial

On 2026-12-12 the Chromium 155 SwiftShader benchmark repeated the same local bridge walk after the complete GLB loaded. It tested two counterbalanced pairs (resize then viewport, viewport then resize), bracketed by full-resolution controls. Every pass covered 14 m in about 8.5 s of measured key hold, with a 1,163 × 560 backing store at rest and a 1,162.625 × 560 CSS canvas. In the installed Three.js, `setPixelRatio` calls `setSize` once. That call assigns both backing dimensions and updates the viewport. The prototype left those dimensions alone during both transitions. It used a lower-left WebGL viewport and scissor over 755 × 364 pixels during movement, then used CSS `object-view-box` to fill the same canvas box from that region.

| Pass | Worst rAF interval in first 500 ms | Walking mean rAF fps | Walking rAF interval p95 | Worst rAF interval after release | Full resolution after release |
| --- | ---: | ---: | ---: | ---: | ---: |
| Full control 1 | 116.7 ms | 12.05 | 100.0 ms | 183.4 ms | Already full |
| Resize 1 | 200.0 ms | 21.52 | 50.1 ms | 100.0 ms | 481.0 ms |
| Viewport 1 | 100.0 ms | 17.66 | 66.8 ms | 133.4 ms | 520.7 ms |
| Viewport 2 | 100.0 ms | 17.46 | 83.3 ms | 100.1 ms | 495.9 ms |
| Resize 2 | 183.3 ms | 19.07 | 66.7 ms | 116.7 ms | 492.7 ms |
| Full control 2 | 100.0 ms | 11.53 | 100.0 ms | 83.4 ms | Already full |

The prototype cut the onset peak in both pairs. Its walking fps was lower and its walking p95 was higher in both pairs. After the first 500 ms it still averaged 17.76 and 17.80 fps, versus 22.08 and 19.34 fps for the resized canvas. The checkbox keeps the drawing-buffer resize. The measurements cover Chromium SwiftShader on this machine.

Fixed-camera captures at DPR 1 and 1.5 kept the bridge centered and filled the canvas through both transitions. The pixel comparison found identical before-and-after full-resolution captures within each implementation. The prototype's full-resolution viewport at DPR 1.5 was one pixel narrower than the baseline viewport because the prototype used the floored backing width and Three.js rounded the baseline viewport width. With a viewport resize during the reduced phase, the scissor and viewport moved together to 864 × 505 in a 1,330 × 777 backing store. In audit mode both clients kept the checkbox hidden and the full backing size across a 2 m replay.

The [benchmark](route/bench-motion-resolution.mjs) captures trusted keydown and keyup timestamps, continuous rAF samples across both transitions, and the first-half-second, steady-walk and post-release intervals. Its default run uses full-resolution and resize passes. Give it a prototype route client as the third argument for the counterbalanced comparison. It serves each measured client only to its own browser via CDP. The prototype source, captures, and per-frame receipt are in `bench/out/agent-roadmap/motion-fixed-buffer/`.

```sh
out=bench/out/agent-roadmap/motion-fixed-buffer
node worlds/ville-paris/visit/route/bench-motion-resolution.mjs \
  'http://127.0.0.1:18765/route.html?frame-stats=1' \
  "$out/repeat.json" "$out/client-viewport.js"
```

The structural and dressed versions cook independently to `ceb4c074…` and `a71b45c2…`. The latter adds authored shutters and window boxes, paving, entrance lanterns and a brick lining. Its scene occupies 2,580,044 bytes, an increase of 1,081,880 bytes over the structural model. Four 927 × 538 daytime captures use the same first-person cameras. At the street entrance, 126,199 pixels change by at least eight levels on one RGB channel. The floor, all 39 collision shapes, and the physical approach and return are identical across the pair. [Appearance and physical controls](../../../knowledge/oracles/grenelle-route-geometry.md)

The full physical outing through both riverbank stations measures 658.70 m. At 60 Hz the 28,402 eye positions have identical hashes in both variants. Accounting for travel between samples and the whole 16:9 near plane leaves at least 0.791 m to the static dressed geometry, including the entrance decorations. This trial covers the registered path. Dynamic pedestrian contacts and free exploration require their own measurements. [Camera clearance](s6-camera-clearance.md)

In Chromium the final worker bundle `d8334645…` moved 2.060 m outbound and 2.093 m inbound during 90 isolated inputs each at the measured road seam. The test ran the original bundled controller in a module worker with an appended test message handler and no network reconciliation. The main-thread check repeated the two approaches and stopped at a one-metre barrier both when it formed part of the road mesh and when supplied separately. [Worker observation](route/check-courtyard-views.mjs) · [Main-thread wall controls](route/check-bridge-diagonal.mjs)

## A pedestrian inside the courtyard

The optional patrol variant keeps the dressed visit's geometry, appearance catalog, furniture, grid and ordering of all 32 regional pedestrians. It assigns the last patrol the 14.40 m segment from the street-side approach to the courtyard interior. The ordinary Paris region computes the path, avoidance and reversals. To observe a complete excursion, start a fresh region through the public WebSocket census example. The geometry check uses Shapely from the courtyard cook environment.

```sh
world=worlds/ville-paris
out=bench/out/agent-roadmap/s6-courtyard-pedestrians
patrol=$(python3 "$world/bundle-courtyard-patrol.py" "$dressed" "$out/dressed")
cargo build --offline -p osage-paris-server --example district_population
probe=${CARGO_TARGET_DIR:-target}/debug/examples/district_population
"$probe" "$dressed" > "$out/control.json"
"$probe" "$patrol" --track-patrol 31 23 > "$out/trace.json"
python3 "$world/check-courtyard-patrol.py" "$patrol" "$dressed" "$out/control.json" "$out/trace.json" > "$out/patrol.json"
```

A public observer received the same 32 walker IDs, appearance seeds, body radii and content references in the two fresh regions. On `ecd13b19…` it saw actor 33 traverse the exterior footprint at tick 33 and enter the mapped inner ring at tick 237. After turning inside, the actor left the ring at tick 380 and returned to the street at tick 584. The 688 consecutive 30 Hz poses crossed the flat courtyard floor. Accounting for the whole 0.20 m radius and an extra 0.0477 m for travel between samples left at least 0.751 m to the support edge and 0.751 m to colliders in the 1.75 m body-height slab. These observations used an empty passage with an observer. The simulation may yield or steer around other people.

Applying the same patrol recipe to the original sealed entrance `efa73dc0…` yields `a333df82…`. The region still moves the walker across the interior grid and the SDK still observes both crossings. Running the final check against this input rejects the excursion because its swept body intersects a wall (−0.248 m). Both source manifests remain available independently.

## Foot-contact materials

Pass `--footstep-materials` to `visit/route/build_courtyard.py` when cooking the courtyard from the bridge. To upgrade an existing courtyard, run the following command with its source manifest and a destination directory.

```sh
python3 worlds/ville-paris/bundle-footstep-materials.py "$source_manifest" "$store"
```

Both recipes read the active visual mesh. Every primitive of `collider/road` must have the tarmac finish and every primitive of `collider/courtyard-floor` must have the authored limestone finish. Their exported contact shapes gain `footstepMaterial` values of `asphalt` and `paving` respectively. The quay's visual material is labelled as a path, so it retains the default footstep. The other 37 shapes and the walk grid retain their geometry. The bollard now references the new contact hash.

The dressed courtyard built from the bridge and the upgraded dressed courtyard both produced manifest `422bb39f…`. Upgrading the populated variant `ecd13b19…` produced `d5a57cb2…`, including its original pedestrian routes. A second upgrade returned the same manifest. [Browser recordings on both sides of each crossing](footstep-materials.md)

### From the island to Passy

Use the linked S6 manifest and the finished Passy control above.
The optional circuit visits the courtyard, goes down the staircase to
the end of the island path, doubles back and visits the shops.
The local shortcut starts on the allée facing the staircase and guides
the visitor back to the bridge, then to Passy. Select **Départ à
Grenelle** for the whole circuit. Regional guests start on the bridge.

```sh
both=$(python3 "$r/passy_access.py" --island "$linked" "$out/island-walk")
visit=$(python3 "$world/bundle-asphalt.py" --passy "$both" "$out/island-finished")
node "$r/check-passy-access.mjs" "$visit" "$shops"
node "$r/check-passy-start.mjs" "$visit" "$out" --kerbs --island
node "$r/check-cygnes-wire.mjs" target/debug/paris-server "$visit" "$out/island-wire" --run --kerbs
echo "http://127.0.0.1:8765/route.html?manifest=/manifests/$(basename "$visit")&depart=cygnes&condition=sun"
python3 "$world/serve-visit.py" --content-dir "$out/island-finished"
```

The island link opens in high sun. Movement follows a smooth incline beneath the illustrative 32 steps. To check the six presets from
the same position, start with plain daylight and return to it after
night. Keep the seven screenshots for inspection.

```sh
mkdir -p "$out/island-weather"
node "$r/check-road-finish.mjs" "$visit"
node "$r/check-cygnes-stone.mjs"
node "$r/check-cygnes-verge.mjs" "$visit"
node "$r/check-island-weather.mjs" "$visit" "$out/island-weather"
```

### Central masonry arch

From the finished island visit above, publish the optional paired
portals and four pedestrian barriers. Keep the previous manifest
for the grid and contact comparison. The landing camera is an
inspection view at eye height above the top step. When serving this
manifest with --visit-fixed-walk and --visit-road-vehicle, the
[regional chassis](../../../knowledge/oracles/grenelle-road-braking.md#island-arch)
also collides with the portal mesh.

```sh
arch=$(python3 "$r/cygnes_arch.py" "$visit" "$out/arch")
node "$r/check-cygnes-arch.mjs" "$arch" target/debug/examples/trace_walk_grid
node "$r/check-passy-access.mjs" "$arch" "$visit"
node "$r/check-cygnes-wire.mjs" target/debug/paris-server "$arch" "$out/arch-wire" --run --kerbs
mkdir -p "$out/arch-views"
node "$r/check-island-weather.mjs" "$arch" "$out/arch-views" --arch
node "$r/check-island-weather.mjs" "$arch" "$out/arch-views" --arch --landing
echo "http://127.0.0.1:8765/route.html?manifest=/manifests/$(basename "$arch")&depart=cygnes&condition=sun"
python3 "$world/serve-visit.py" --content-dir "$out/arch"
```

### Local third-person walk

On the island variant, select **Caméra en retrait** or append
`&vue=personnage` to the local island URL above. Click the scene to
focus the walking controls. Hold Z to move towards the stairway.
Hold Shift while moving to jog. Clear the checkbox to return to the
first-person camera. The [stair trial](../../../knowledge/oracles/grenelle-route-geometry.md#local-stair-walker)
uses the same district assets as the regional renderer. The preview
does not create a regional player.
