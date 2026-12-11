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
