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

In the native capsule trial on the stepped scene, eight of 11 roof drops settled within 10 cm horizontally of their release coordinates. Two settled after lateral movement of 33 cm and 45 cm. One was still moving after 5 s and drifted 75 cm. The ground-level walk and a drop into an arbitrary roof edge therefore have separate acceptance outcomes. [Native release and settlement probe](route/check_roof_landing.py)
