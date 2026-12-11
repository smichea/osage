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

## Geography and authored content

IGN building `BATIMENT0000000241922939` has a 30.58 m² inner ring. The destination lies 1.84 m inside that ring. The approach branches off the existing walk at regional X/Z (83.033, 111.825) and follows the mapped street `TRONROUT0000000330588197` towards the southwest side of the footprint. A 74.06 m walk from that junction reaches the interior. The pavement, two-metre opening, limewashed passage with 2.75 m headroom and courtyard floor are authored. Their positions and heights beyond the original quay are design choices. The opposite-bank station is on the bridge deck, 11.30 m beyond the northwestern water boundary in the local IGN extract. The arrival and return stem from the bridge-side spawn. [Source geometry and geographic oracle](../../../knowledge/oracles/grenelle-route-geometry.md)

The original populated manifest rasterized 261 × 205 walking cells. The extended bridge uses 821 × 950 and the courtyard uses 880 × 1,083. The court's uncompressed height object is 3,812,160 bytes. The region samples this grid, while the browser's local capsule also collides against walls and the passage ceiling. A trial with a surface spanning the entrance demonstrated the difference: the server admitted the traveller, but the browser capsule stopped at the entrance. The corrected cook leaves both ends open. In the repeatable negative controls, reintroducing the obstruction stops the traveller and removing the floor loses support. [Physical replay and controls](../../../knowledge/oracles/grenelle-route-geometry.md)


## Walking and appearance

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
