<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Photo-textured glass on the Grenelle block

The quay-side curtain wall of the Maison de la culture du Japon crosses three adjoining IGN building volumes. The test adds a visual mesh to the existing native block and keeps its collision geometry. Two panoramas of the 29 July 2025 bicycle pass supply the geometry and texture observations. The third station is reserved for evaluation. Photographs by benoît c mdp, Panoramax, Licence Ouverte 2.0. [First photograph](https://api.panoramax.xyz/api/collections/9d9f36f9-f6fd-4411-8806-a3c8900f102e/items/040436c2-25e4-4294-a769-87a73fa8bb8f) · [Second photograph](https://api.panoramax.xyz/api/collections/9d9f36f9-f6fd-4411-8806-a3c8900f102e/items/036454d5-cc24-4880-bbe3-759e2b58f83b)

Prepare the [native block](../export-block.md), then the camera calibration. From the repository root run the following command in a Python environment with NumPy, SciPy and OpenCV. The generator reads only the first two RGB images and poses from the camera directory.

```sh
python worlds/ville-paris/visit/facade/build_facade.py \
    bench/out/bir-hakeim-visit/native-block/grenelle.glb \
    bench/out/mcjp-facade/cameras \
    bench/out/mcjp-facade
```

SIFT matches in the annotated glass region are filtered by descriptor distinctiveness in both directions, distance between the two viewing rays and agreement with the manually identified construction joints. A smooth horizontal profile follows the triangulated observations. Each vertical strip ends at the parapet traced in the first training panorama. The far tangent return and the partly hidden entrance offer too little evidence for reconstruction. The retained surface spans about 32 m horizontally under the assumed camera registration. The median distance between paired rays on its 35 accepted automatic correspondences is 1.02 m. Dimensions and small depth offsets remain estimates.

The atlas has 32 texels per model metre. A projected texel must fall within annotated glass boundaries and retain at least eight original image pixels per metre along its worst-sampled direction. A separate lower boundary excludes the bus in the first panorama. The red panel uses one exposure to preserve fine lettering, and the straight side wing uses the second view. The neutral region at the base marks unavailable detail. The texture includes the original window reflections and lighting. A change in lighting, viewpoint or glass reflectance can therefore produce visible discrepancies. The mesh requests `KHR_materials_unlit`.

A deterministic ray fan from each training station finds coarse triangles blocking the replacement. A fully masked material hides them visually. The collider still receives the triangles in their original order. In the December 2026 run all 2,292 collision triangles from 34 building volumes retained their original coordinates and order. A seeded sample of 6,000 surface points at each training station found zero points hidden by remaining coarse surfaces.

The generator emits `facade.glb`, a JPEG preview of its embedded lossless texture and `facade-build.json`. The receipt identifies both source photographs, the original block, the output digests, estimated profile and source coverage. Under the December 2026 frozen calibration, the 50-triangle visual addition used a 1027 × 820 atlas with accepted source data on 93.22% of the retained model surface. This fraction measures the extraction mask on that surface. The reserved view measures image agreement separately.

## Three-station calibration and independent street view

The follow-up uses stations 1, 2 and 4 from the same bicycle pass. The fourth camera adds a side view of the red sign and the adjoining stone facade. The initial test crop (station 3) is a historical control. Station 5, a further 6.6 m along the quay from station 4 by GPS, supplies a new facade comparison. Panoramax reports 4 m horizontal GPS accuracy. The experiment uses relative geometry and the original map tie. The independent photograph from 17 July illustrates changing reflections and occlusion across dates. [Input identities, licences and roles](recalage/inputs.py) · [Reference crops and reproduction commands](recalage/reference_images.py)

Background image matches constrain the relative training cameras. The fitting process estimates camera inclination from vertical features, then anchors the result in the district frame using the previously mapped stone junction and the straight wing. For each test panorama a separate localization excludes a 110° sector centred on the building. One fifth of the remaining matched tracks are reserved to check the angular residual of the camera. Both the new camera and the new facade are evaluated against the same frozen perspective photograph. The native renderer captures the extra margin needed to reproduce sensor roll and the evaluation resamples the render onto this photograph's pixel grid. [Training cameras](recalage/fit_cameras.py) · [Test localization](recalage/eval_pose.py) · [Native capture](recalage/eval_render.py)

To replay the follow-up with the original camera directory, native block and Ville-Paris binary available, run the sequence below from the repository root. On the first run, pass `--download` to the two image staging commands to populate missing source files. The photograph crops, fitted poses, scene and evaluation receipts are written to the output directory.

```sh
src=worlds/ville-paris/visit/facade/recalage
out=bench/out/mcjp-recalage
previous=bench/out/mcjp-facade
python "$src/inputs.py" "$out" "$previous/cameras" --initial-views
python "$src/reference_images.py" "$out"
python "$src/fit_cameras.py" "$out"
python "$src/fit_facade.py" "$out"
python "$src/eval_pose.py" "$out" "$out/training-poses.json"
python "$src/eval_render.py" "$out" "$previous" target/debug/ville-paris
python "$src/eval_metrics.py" "$out"
python "$src/compare.py" "$out" --finding "Sur la nouvelle vue témoin, l’enseigne passe de 59 à 4 pixels d’écart."
```

The three-view fit uses the sign corners, the junction with the neighbouring building and the parapet. The horizontal scale still depends on the first two GPS positions. On the new held-out photograph the centre of the red panel falls 4 px from its measured position. The glass/stone border is displaced 15–17 px to the right. The lowest edge of the projection represents the sampled texture and cannot establish an entrance shape or a physical contact at the foot of the wall. [Numerical comparison](../../../../research/13-aholo3d.md#grenelle-facade-recalibration-7-december-2026)
