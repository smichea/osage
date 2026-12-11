<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Can the Grenelle pedestrian surface extend 100 metres along the bank?

The local data locate two plausible 100 m alignments south of Pont de Bir-Hakeim. Neither has evidence for a continuous pedestrian floor. The IGN BD TOPO road centreline named **Quai de Grenelle** follows the upper street for 232.79 m across features `TRONROUT0000000000194810` and `TRONROUT0000000000194811`. **Port de Grenelle** follows the lower bank for 212.32 m on `TRONROUT0000000230101731`. The local extraction preserves their XY geometry. It supplies neither a named continuous sidewalk nor its elevation profile. The mapped Port de Suffren extends north of the bridge. [Local extract and source hashes](reference/block.geojson) · [Licence and removed attributes](reference/block.geojson.license)

The table starts at the bridge end of each named alignment and measures 101 stations at one-metre intervals, including both endpoints. The bridge control uses the first 100 m of the 106.02 m BD TOPO road-deck axis `TRONROUT0000002005284711`. Distances are horizontal distances to the nearest cached observation. The support test intersects the supplied collision triangles in plan view and separately checks the finite server-grid cell. At a crossing this projection can pick up the deck above the port.

| First 100 m | Nearest IGN terrain sample across stations | Nearest Paris height label | Stations on quay mesh | Stations on road deck / finite grid |
|---|---:|---:|---:|---:|
| Upper Quai de Grenelle, south | 30.67–124.49 m | 76.06–144.11 m | 0/101 | 0 / 0 |
| Lower Port de Grenelle, south | 17.89–111.91 m | 37.81–118.10 m | 0/101 | 7 / 7 |
| Port de Suffren, north | 3.29–82.47 m | 29.35–87.84 m | 0/101 | 4 / 4 |
| Bir-Hakeim bridge road deck | 0.12–30.77 m | 3.40–52.41 m | 0/101 | 101 / 101 |

Across the full lengths of both southern axes, **zero stations lie within 10 m of an IGN terrain sample**. The preserved IGN LiDAR HD responses contain 1,198 distinct XY query positions in a bounding rectangle of local X 22.11–194.00 m, Z 30.00–127.00 m, with gaps inside. The MNT ground model and MNS upper-surface model use the same query positions. Their nominal 0.5 m raster spacing describes the source grid. The cached catalogue entry for tile 0647-6862 identifies the March 2023 acquisition and IGN69 datum. The local samples cover only the queried positions within that tile. The 14 City of Paris level-label positions have no per-mark observation date or identified original datum. The two height-bearing road-axis vertices belong to the bridge. The retained roof orthophoto spans X 116–212 m, Z 72–144 m and covers zero stations in either southern 100 m window. [Height survey and provenance](route/height_controls.py) · [Municipal control and uncertainty](route/independent_heights.py) · [Local imagery limits](roof-observations.md)

The published Grenelle visit traces 93.46 m in total, including 52.94 m before the bridge handoff and 40.52 m of approach towards the Maison de la culture du Japon. Its 4.8 m pedestrian width is authored. To extend an identified bank level, the missing observations are the walkway's two edges and navigable width, longitudinal and cross-slope heights tied to a vertical datum, transitions at kerbs or ramps, and the connection to the existing floor. Where a bridge overlaps the lower path, the ground underneath and the deck require separate observations. The two façade camera stations do not supply that corridor survey. [Route construction](route/build_route.py) · [Photographic registration](facade/surface.md)

## Reproduce from the local caches

Supply the expanded bridge-grid manifest `27dcb01df65a83672865ba3ef61cc3d04d7cef980a24ed232efe6c82453be922` and the existing cache directory containing `grenelle-route`, `grenelle-correction` and `grenelle-niveaux`. The script uses the project frame and checks the manifest and selected content hashes. Its JSON includes the 34 source-file digests, control coordinates at 25 m intervals, nearest-observation distances and counts over each full axis. It reads files locally.

```sh
python3 worlds/ville-paris/check-quay-coverage.py "$manifest" "$cache" > quay-coverage.json
```

The receipt produced on 11 December 2026 has SHA-256 `915c0fbe383ef0fa4552ffd9c6089d7cd0fcc3cba687fda271802337577b6cad`.

## Locating the bank survey

Add `--survey-window quay-survey-window.geojson` to the command above to generate a WGS84 layer for a GIS. It includes the published walk, each source road axis clipped at 100 m and a 50 m cross-section centred on every one-metre station on each axis. The cross-sections delimit a search area for the pavement edges. Their lengths convey no observed pedestrian width. The combined layer spans **2.287260–2.289089° E, 48.853607–48.855125° N** (rounded). The upper and lower alignments have separate identifiers throughout.

| Distance from the station centre to the nearest published pedestrian quay triangle in plan | 0 m | 25 m | 50 m | 75 m | 100 m |
|---|---:|---:|---:|---:|---:|
| Upper Quai de Grenelle | 28.18 m | 49.98 m | 73.54 m | 97.81 m | 122.38 m |
| Lower Port de Grenelle | 16.47 m | 37.59 m | 61.51 m | 85.73 m | 110.31 m |

These distances measure the gap to the current collision geometry. Connecting either axis to the existing route also requires evidence of a walkable transition at the correct level. Seven lower-axis stations project onto the road deck at the crossing. A level observation or a classified 3D point is necessary to distinguish the floor below the deck there.

The City of Paris pavement polygons are a candidate source for the two horizontal edges. The City describes the open extract as a reprojected planning map with incomplete updates. Each matched polygon still needs checking against its level and continuity. The IGN classified point cloud is a candidate for height at crossings. Its gridded terrain product derives from ground, water and virtual points. Record which heights have direct support, the vertical datum and any gaps under the deck. [City pavement footprints and source limitations](https://www.data.gouv.fr/datasets/plan-de-voirie-trottoirs-emprises) · [IGN classified points](https://www.data.gouv.fr/datasets/nuages-de-points-lidar-hd) · [IGN terrain model](https://www.data.gouv.fr/datasets/mnt-lidar-hd)
