<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Which observations constrain the MCJP roof?

The retained Grenelle roof reaches 8 of 11 window medians and 68 of 99 individual surface returns within 0.50 m. Adding 81 eligible, spatially supported observations from older local archives to the five-level partition produced **exactly the same height at all 99 positions**. The extra geometry gives no measured advantage for this release.

## Local observations

Coordinates are east and south in metres from the route origin. Heights are metres NGF-IGN69. Each reserved square is 5 × 5 m. Its nine validation readings span 1.5 × 1.5 m. The diagnostic lists the actual central reading separately from the median of those nine.

| Local X, Z | Current centre | Central return | Window median | Window range | Individual probes within 0.50 m |
|---|---:|---:|---:|---:|---:|
| 147, 111 | 60.41 | 63.89 | 63.96 | 0.25 | 3/9 |
| 159, 111 | 43.51 | 48.77 | 44.18 | 12.43 | 5/9 |
| 177, 117 | 55.99 | 59.28 | 56.72 | 11.22 | 5/9 |

At (147, 111), the training grid establishes that the 64.03 m surface exists nearby. Of the 24 grid returns on the first complete perimeter, five are within 0.50 m of 64.03, nine of 60.41 and six of 59.24. The four remaining returns are between levels. The high segment appears along the west and south edges of the gap. Multiple continuations through the gap preserve every exterior measurement while placing the centre on different surfaces. The upper surface's boundary through this square is the missing observation.

At (159, 111), the perimeter includes 12 returns near 43.51 and nine near 55.99. At (177, 117), it includes five near 43.51, four near 55.99, nine near 59.24 and three near 60.41. The large spreads inside both validation windows confirm a change in the highest visible surface. They do not identify whether the intermediate returns are an inclined surface, equipment, a parapet, or a sampled edge. Inserting either window median as a horizontal terrace would put the new terrace 4.59 m or 2.56 m away from that window's central measurement. Even with free choice of the five existing levels, the upper bounds against this reference are 9/11 centre medians and 84/99 probes.

The 814 training points were verified against 14 retained responses. The older checkerboard contributes 126 archived returns. Its 25 returns inside a currently reserved square were discarded by location before inspecting their height. Of the other 101, 14 coincide with coordinates on the training grid. The original route supplied nine roof returns, two of which fell in reserved squares. The eligible historical checkerboard comes no closer than 3.75 m to any of the three residual centres. The historical grid and route use the same IGN surface product. Geographic separation supplies a spatial control and does not provide an independent acquisition.

The BD TOPO outline of building `BATIMENT0000000241922974` has 17 distinct perimeter vertices, all at 59.10 m. Its metadata declares 3 m horizontal and 2.5 m vertical accuracy. The independently reconstructed street-side façade roof profile comes within 14.83, 15.41 and 27.18 m of the respective centres. Neither source locates an interior step in these windows. The local `mcjp-facade/quai.ply` contains 39,523 Gaussian splats trained on two street views. Its rendering receipt supplies no surveyed roof-interior elevations.

## Two checks using exterior evidence

1. The geometry experiment kept the five fitted levels. It added each archived, off-grid exterior observation within 0.50 m of a level when at least one coherent original seed of the same level existed within 2.1 m. This added 26, 15, 29, eight and three seeds at ascending heights. It then rebuilt the production partition and welded envelope using the ordinary builder functions. All 99 retained predictions reproduced the corresponding GLB ray heights within 1 mm. The alternative produced 2,892 triangles and 1,447 welded vertices, versus 2,836 and 1,419. Both meshes passed the envelope checks with the same reported exception of one balanced four-way vertical edge. The audited GLB, contact and route hashes match the retained publication receipt. The candidate was evaluated before export. The existing 3,399-step route replay applies to the published bytes. No route or native rendering run used the candidate.
2. The local 600 × 450 IGN orthophoto covers 96 × 72 m (0.16 m/pixel). We tested whether patch colour helps recover measured heights. Each of the 14 older checkerboard windows in turn had a closed 5 m square removed from the training grid, with all current exclusions still active. Each eligible historical probe received the median height of its nearest five remaining training points within 8 m. A second version used colour in the distance metric, scaling mean RGB differences over 5 × 5 px patches by the median difference between adjacent training grid cells. The same source observations and split were used for both predictions. Of 101 eligible probes, the spatial rule passed 65 at 0.50 m, the colour-guided rule 64. Six improved to within tolerance and seven left tolerance. Median absolute errors were 0.06 and 0.05 m. A single rectified image supplies appearance and planimetric clues. Its local metadata contains no independent height or capture epoch. This test covers one simple colour rule and 14 correlated windows.

The validation returns entered only the evaluation stage of this audit. These same windows informed earlier design reviews, so their scores describe this building and acquisition.

## Observation needed for the next correction

Across (147, 111), obtain the plan location of the upper step and surveyed heights on either side. Across (159, 111) and (177, 117), obtain sections perpendicular to the actual edge, including samples of the upper and lower faces and any parapet or roof plant. For an inclined patch measure at least three non-collinear points on the same identifiable surface. Record acquisition date, horizontal registration and vertical uncertainty in Lambert-93 / IGN69. Differences of 0.67 and 0.73 m leave little margin at a 0.50 m threshold.

A local tile catalogue identifies mission `22LHDKE` of 3 March 2023 and classified point file `LHD_FXX_0647_6862_PTS_LAMB93_IGN69.copc.laz`. The archived tile record contains the footprint, metadata and remote file reference. The point file and georeferenced elevation raster were absent from the reviewed Osage bench outputs. With acquisition approval, the classified returns and scan geometry could distinguish edge mixing from an actual elevated object. They share the mission that generated the current raster. A separately dated, registered roof survey or stereo survey with identifiable interior breaklines would provide independent validation. If the original reserved windows are opened for fitting, reserve new spatially disjoint test sections before using the new data.

## Local replay

Run in the existing roof geometry environment with NumPy, SciPy, Shapely, OpenCV and Pillow. The audit reads the original Grenelle route, its two roof studies, the façade profile, the orthophoto and the corrected publication under `bench/out/`. It uses one CPU thread and needs no network or GPU.

```sh
OPENBLAS_NUM_THREADS=1 python worlds/ville-paris/visit/route/audit_roof_sources.py bench/out > roof-observations.json
```

The maintainer copy of the output is `bench/out/agent-roadmap/mcjp-roof-observations/summary.json`, SHA-256 `3384eab42e6462b3cd2c724b735096feec45dd2630e7567b021771e16d262381`. The receipt includes all 11 windows, exterior source checksums, the upper-surface predictions and the published geometry, contact and route identities. [Audit](route/audit_roof_sources.py) · [Retained publication and route checks](export-block.md#local-coverage-within-the-roof-windows)
