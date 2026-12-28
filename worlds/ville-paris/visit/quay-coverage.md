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

## Offline acquisition package for the two proposed levels

The four [search polygons](reference/quay-search.geojson) can be supplied directly to a GIS. Each includes EPSG:2154 WKT and an easting/northing bounding box in metres. The GeoJSON geometry itself uses longitude and latitude. The two floor windows enclose all 101 existing 50 m search transects on their respective road axes. The two access windows connect the initial transect with the nearest horizontal point of the existing `collider/quay` footprint and the nearest point of the published walking polyline. A 5 m search margin surrounds each of those last two points. The convex hulls and margin define requested survey coverage, not a path, a sidewalk width, or ownership of a strip.

| Alignment and acquisition | EPSG:2154 bbox (min E, min N, max E, max N), rounded metres | Polygon area |
| --- | --- | ---: |
| Upper Quai de Grenelle, two edges and floor | 647721.29, 6861743.00, 647825.82, 6861850.18 | 5,042 m² |
| Upper access to cooked quay and published walk | 647787.38, 6861818.22, 647825.82, 6861870.61 | 895 m² |
| Lower Port de Grenelle, two edges and floor | 647701.93, 6861776.73, 647805.71, 6861884.83 | 5,019 m² |
| Lower access to cooked quay and published walk | 647769.69, 6861850.17, 647809.12, 6861884.83 | 624 m² |

Every upper station references `TRONROUT0000000000194810`; the second named upper road segment starts beyond the first 100 m. Every lower station references `TRONROUT0000000230101731`. All 202 stations and their 404 transect endpoints lie inside the polygon of catalogue feature `metadata.11258`, mission `22LHDKE`, acquired 2023-03-03 and published 2025-06-06. Its archived record gives the classified cloud `LHD_FXX_0647_6862_PTS_LAMB93_IGN69.copc.laz` and a 0.5 m MNT raster for tile 0647-6862, in LAMB93/IGN69. The record contains the original locations for acquiring both products. Within the cache, the closest **terrain sample to any point of a finite transect** is still 23.62 m away on the upper alignment and 11.24 m away on the lower one. The local ground data do not establish a floor on either alignment. Lower stations 0–6 fall beneath the cooked road in plan. [Original candidate layers and licences](#locating-the-bank-survey)

### Local material checked

The 11 December 2026 inventory compared content hashes in the tracked reference extract, the local Osage workspaces and likely off-repository source locations. No new source was fetched.

| Material inspected | Evidence and scope |
| --- | --- |
| IGN BD TOPO block, regional bridge footprint, generated survey and district layers | The named southern axes have two coordinates per vertex. Building heights, the bridge footprint and the diagram of transects supply no southern pavement edges. The regional bridge source and IGN extract are separately attributed. |
| Four observation-cache directories of the canonical checkout | 1,198 distinct MNT locations, the same query locations for MNS, two 3D road-axis vertices on the bridge, municipal level labels and separate pavement mark locations. An MNS return measures the uppermost surface. The original datum/date of individual municipal marks is unspecified. The orthophoto footprint misses the southern stations. |
| 89 registered Osage workspaces, including 45 existing bench output trees | Checked source/reference, data, asset and output directories. Matched five distinct vector/GIS file digests, including this generated search layer, and 41 distinct recognized height/orthophoto JSON digests. No matching classified .laz/.las, terrain TIFF or municipal pavement GeoPackage/Shapefile was located. |
| Project-named temporary directories near the workspace | Two distinct vector digests and 19 recognized height/orthophoto JSON digests, all duplicates of the workspace inputs. This includes the before-fill and Voronoi roof caches. |
| Local Downloads, Documents and the two locally mounted candidate directories | No matching standalone GIS source. The 18 ZIP directories listed in the two inboxes held no recognized geographic layer; none of the 17 decoded small JSON documents there had GeoJSON or elevation-response structure. Only source-type matches were retained. |

This was a bounded search by file type, usual source/cache names and common archive member extensions. It cannot identify an arbitrary renamed dataset, an opaque archive with unrecognized members or a source elsewhere on the host. Presence in a cache does not convey publication rights. Retain original source URI, edition, acquisition date, licence/attribution, source identifiers, horizontal realization and normal-height datum before accepting a new source.

### Station delivery and acceptance

Generate the request geometry and station worksheet from the same immutable visit used by the coverage oracle. The command requires the existing local caches and writes `acquisition.json`, `search.geojson` and `transects.geojson`. The station worksheet records both transect endpoints, the road-axis centre, source-axis and catalogue identifiers, deck overlap, the nearest cached terrain reading with its digest, and separate access anchors. The direct source locations in the metadata are retained for later acquisition.

```sh
python3 worlds/ville-paris/quay_acquisition.py "$manifest" "$cache" "$out"
python3 worlds/ville-paris/quay_delivery.py "$out/acquisition.json" delivery/index.json "$out/station-result.json"
OSAGE_QUAY_MANIFEST="$manifest" OSAGE_QUAY_CACHE="$cache" python3 -m unittest discover \
  -s worlds/ville-paris -p test_quay_acquisition.py -v
```

For the receiving command, prepare local GeoJSON FeatureCollections with 2D CRS84 coordinates. Keep geometry and original survey records together as provenance. The index contains `visit_manifest_sha256` and a `datasets` array. Each entry gives `file` relative to the index, its `sha256`, `role` (`pavement` or `height`), `source`, `edition`, `licence` and `horizontal: "OGC:CRS84"`. Height datasets also need `vertical: "NGF-IGN69"`. The operator must verify the provider's declared datum and transformations before setting these labels. Use an empty array to obtain a missing-evidence report.

- **Pavement.** Supply a stable string feature ID, a Polygon or MultiPolygon including any holes, a source-supported `pedestrian_access: true`, and the appropriate `alignment` (`upper_quai_de_grenelle` or `lower_port_de_grenelle`). The finite transect must actually cross both edges. More than one eligible interval, including one split by a hole, requires resolution before choosing a walkway.
- **Height.** Supply a Point with a stable string ID, `alignment`, `surface_id`, `surface_sha256` (the referenced pavement dataset), `height_m` and `method` (`surveyed-floor`, `classified-floor` or `raster-MNT`). At the seven road centre crossings and on pavement intervals intersecting the projected deck, only surveyed or classified floor observations with a nonempty `level_reference` are counted. Preserve the return/class or surveyed level record behind that reference for inspection. A catalogue polygon or a height on the bridge above cannot fill a gap.
- **Section.** The report retains both source-polygon edges, their midpoint, qualified observation IDs, normal heights and distances. The default 0.5 m search radius is a matching radius and may be set with `--radius-m`. A single height gives partial floor evidence. A crossfall estimate requires distinct measured positions in transect order near the first edge, midpoint and second edge. Its sign follows the transect from first to second edge; it uses the measured projected separation. Disagreeing heights at identical XY prevent that estimate. Geometric matches alone do not validate a dataset's quality or its declared access rights.
- **Width.** Each candidate records `transect_width_m` between its two polygon crossings. This apparent width depends on the transect angle. Obstructions and kerbs can reduce usable clearance.
- **Longitudinal slope.** Read `longitudinal_from_previous` on the arrival station. The first row of each alignment has no predecessor. Consecutive one-metre stations need unique three-point sections on the same polygon of the same source feature. The measured midpoint chord must advance in the direction of the target midpoints and avoid all boundary contact, including holes. Divide the signed IGN69 rise by the observed horizontal distance in EPSG:2154. A negative value descends away from the bridge. The result describes a chord, which can include lateral displacement. It cannot resolve a step between observations. The empty delivery leaves 202 stations without edges and 200 intervals without a slope.
- **Access.** Check all 101 station outcomes for each proposed alignment. Inspect source accuracy, dates, continuity between stations, kerbs, stairs, changes of level and the connection back to the cooked visit. The upper start lies 28.18 m from existing quay support; the lower start lies 16.47 m away. Certify this intervening path at the correct level with its own source IDs before changing collision, navigation or the 100 m sporting target. The station checker does not certify a longitudinal slope or an access transition.

### Deck intersections away from the road centre

Run the acquisition command above to regenerate the worksheet before
assessing heights. Use `deck-overlaps.geojson` alongside `transects.geojson`
in a GIS. Each feature marks a closed intersection with the published
road footprint. The layer carries hashes of the visit, contact file
and transect layer. The pavement search polygons are unchanged.

The lower port centre intersects the model at stations 0 through 6.
The entire transect intersects it at stations 0 through 8. No upper
transect intersects it. Distances below follow the transect from
its first endpoint in Lambert-93.

| Lower station (m) | Start (m) | End (m) | Projected overlap (m) |
| ---: | ---: | ---: | ---: |
| 7 | 16.288 | 20.957 | 4.669 |
| 8 | 16.534 | 16.889 | 0.355 |

The worksheet stores the 248 nondegenerate projected road triangles
in `road_deck_faces_en_m`. Clip each transect against the closed
triangles and merge overlapping intervals. Tiny seams at stations
0 through 3 leave two intervals each, yielding 13 features in total.
Use those seams only to diagnose the mesh. The survey must establish
the actual surface and level. The independent control checks 201
points on each of the first ten lower transects in the original scene.

The station flag `road_deck_overlap` still describes the centre.
Read `road_deck_spans_m` for the whole transect. The MNT reader
passes these spans through, with null for older worksheets.
On each pavement candidate the span origin moves to its first
crossing. Inspect `level_reference_required` and the selected
observations. Outside the seven centre crossings an unrelated
pavement on the same line can remain clear. A height on the deck
footprint still needs level evidence even when its nearest transect
misses the deck. Check the chords between observations too. An
unidentified crossing prevents the corresponding grade. All access
profiles already require identified levels throughout.

### Published access anchors

Regenerate the worksheet with `quay_acquisition.py` above. Under each
`transitions` entry, `model_access` traces a direct chord from the
nearest published walk point to the nearest quay triangle point. Both
points are selected relative to station zero. The remaining distance
from that triangle to the road axis is a separate survey gap.

| Target alignment | Chord length | Quay projection on open chord | Road projection | Server grid |
| --- | ---: | --- | --- | --- |
| Upper street | 3.329 m | Entire | None | Clear 3×3 through 2.749 m, finite centre through 3.263 m, then missing |
| Lower port | 10.248 m | None | Entire | Clear 3×3 throughout |

At the upper target, three triangles meet at a modelled height of
36.601 m. The final 66 mm of the chord have no finite server cell.
Choose a survey tie within the clear region and inspect the grid edge
before extending the walk. At the lower target, the grid reports
36.591 m. The upward road face reaches 36.592 m and the quay reaches
36.593 m. The downward road face at 34.992 m belongs to the underside
of the bridge. The lower port still needs its own floor and descent
observations.

These heights use the manifest's 36.78 m NGF-IGN69 origin. They describe
the cooked geometry. The worksheet records contact and grid digests,
triangle indices, winding and separate endpoint grid heights. Interval
classification uses open spans between projected triangle edges or grid
lines. It does not test a swept capsule or demonstrate that another
approach is impossible.

### Reversible capsule approaches

With the same expanded bridge manifest, cached survey inputs and local
Node dependencies, use a fresh output directory.

```sh
python3 worlds/ville-paris/quay_acquisition.py "$manifest" "$cache" "$out" --walk-access
```

Read `transitions[alignment].capsule` in the resulting worksheet. The
static Rapier 0.12.0 replay starts at the published walk anchor with
the server cell height and one settling step. Hold a fixed heading for
the whole number of 1.4 m/s steps fitting the chord at 60 Hz. In the
steered control, aim at the destination each tick until within one
stride (23.33 mm), allowing up to twice the nominal step count.

Check grounded road or quay support and 3×3 grid clearance at every
sample. Trace each horizontal segment through the grid as well. If the
check fails, turn at the preceding sample. Otherwise require arrival
within one stride. Reproduce the outbound samples exactly and walk
backwards without resetting. Keep a model tie only after a clear
return within one stride of the published start.

| Alignment and steering | Turn tick | Distance to quay anchor | Return error | Model tie (EPSG:2154 east, north in m) |
| --- | ---: | ---: | ---: | --- |
| Upper fixed | 117 | 599 mm | 5.9 mm | 647806.754, 6861862.962 |
| Upper steered | 117 | 599 mm | 23.2 mm | 647806.755, 6861862.961 |
| Lower fixed | 439 | 134 mm | 128.5 mm | Rejected |
| Lower steered | 444 | 13 mm | 15.3 mm | 647804.120, 6861866.327 |

Both upper runs remain grounded on the quay at tick 118, when the
centre cell alone is finite or its neighbourhood fails clearance.
The lower steered turn remains on the road collider. Use the fixed
upper turn and steered road turn as references for the survey. The
coordinates describe simulated positions. The bank edges, descent
and access rights still need independent evidence.

### Surveyed access profiles

Generate the worksheet with `--walk-access` and run the station delivery
command above. For each alignment, mark the ordered approach points in
the original height FeatureCollection with integer `access_order` values
starting at zero. Omit the field on other points. Use a single sequence
per alignment in each delivery. Keep alternative approaches in separate
deliveries. Order the points from the model tie to the measured midpoint
of station zero, including that exact height feature as the last point.

Read `access_transitions` by alignment. A profile requires at least two
points with consecutive unique orders, surveyed or classified heights,
and a nonempty `level_reference` on each point. Preserve the source
reference for every change in level. The checker reports the first
unsupported chord and its starting order. It conservatively handles one
pavement polygon per profile. A seam between separately identified
pavements requires further evidence. Chords touching a hole or exterior
ring, conflicting heights at one location and vertical-only steps stop
the calculation.

For `profile-for-review`, inspect every grade, the longest unobserved
span between shots, and the horizontal and vertical differences at each
candidate model tie. At least one tie must be within the horizontal
search radius. The model height is the manifest origin plus the simulated
foot height less its measured clearance above the supporting mesh.
A positive difference places the observed floor above that model
surface. No automatic vertical tolerance is applied. A bridge-level
match in plan can still have a large vertical difference. Neither the
chord spacing nor a plausible grade proves passability between points.

With the empty delivery and both replayed approaches, both alignments
report `missing-access-observations`. The two upper candidates and the
one lower candidate remain available for comparison with future surveys.

### Preparing and checking the MNT raster locally

`quay_mnt.py` reads the MNT GetMap template from the archived IGN catalogue. Its preparation mode writes four URLs and their native tile offsets without opening a connection. It retains the WMS 1.3.0 layer, EPSG:2154 and GeoTIFF format and snaps each box outward on the catalogue's 0.5 m grid. The tile's northwest pixel **corner** is E 646999.75, N 6862000.25 m. A point exactly on an east or south cell boundary belongs to the following cell. Four small rectangular cuts suffice.

| Window | Width × height (pixels) |
| --- | ---: |
| Upper pavement and floor | 210 × 215 |
| Upper access | 78 × 106 |
| Lower pavement and floor | 208 × 218 |
| Lower access | 80 × 71 |

```sh
python3 worlds/ville-paris/quay_mnt.py "$out/acquisition.json" --requests "$out/mnt-requests.json"
python3 worlds/ville-paris/quay_mnt.py "$out/acquisition.json" \
  --responses local/response-index.json --out "$out/terrain-observations.json"
```

The second command uses Pillow from the existing imagery environment and reads local files only. Its index records `data_kind` (`provider-response` or `georeferenced-fixture`) and a `responses` array. For each response supply the exact prepared `window` and `requested_url`, the local `file` relative to the index, and the SHA-256 of those bytes in `sha256`. Keep the original acquisition receipt and applicable licence with any provider response. The verifier compares the URL and digest, band, CRS, units, dimensions, tiepoint, pixel scale, raster registration and outer bounds. It reports any missing window. It supports unrotated single-band signed or float GeoTIFFs with explicit NoData and metre-valued samples. An RGB rendering, contradictory declared vertical CRS, unknown NoData or unexpected georeferencing requires investigation.

For each station the output retains the containing cell for the BD TOPO road centre and both **search** endpoints. It also samples the two anchors in each access window. Each result includes raw pixel value, pixel centre, source column and row within the clip and catalogue tile, and the raster's digest. No neighbour enters the computation. Non-finite or explicitly missing values have no sample height. The catalogue's IGN69 attribution is recorded separately from a vertical CRS encoded in the TIFF; the latter can be absent. Matching the requested grid does not reveal the provider's upstream interpolation or supply evidence of the lower floor beneath the bridge.

The offline control writes four actual DEFLATE-compressed, georeferenced float TIFFs on the requested extents, using synthetic values and both PixelIsArea and PixelIsPoint registration. There are 610 probes; the station-0 road-axis cell in each floor window is marked NoData, and both stay missing. Separate pixel controls exercise a NaN, an exact cell edge and a valid zero. No IGN raster was acquired for this control.

```sh
OSAGE_QUAY_PLAN="$out/acquisition.json" OSAGE_QUAY_MNT_FIXTURE_OUT="$out/geotiff-fixture" \
  python3 -m unittest discover -s worlds/ville-paris -p test_quay_mnt.py -v
```
