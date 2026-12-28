<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Vehicle movements at the Grenelle end of Pont de Bir-Hakeim

The local IGN extract establishes two junction nodes. Each touches five road axes. One axis, `TRONROUT0000000000193944`, connects them, giving nine distinct incident features. The earlier pedestrian check chose three branches at each node. Enumerating all incident endpoints also identifies the shared connector and one further unnamed axis at each node. The source names are the address-side street names. Coordinate order alone supplies no driving direction. [Retained IGN geometry](reference/block.geojson) · [Extract provenance](reference/block.geojson.license) · [Pedestrian check](../check-junction.py)

| Node (longitude, latitude) | Incident features | Road-supported centreline stations |
| --- | ---: | ---: |
| Quai Jacques Chirac (2.28884935, 48.85458222) | 5 | 0 / 781 |
| Quai de Grenelle (2.28868378, 48.85443105) | 5 | 0 / 733 |

At the first node the named approaches are Pont de Bir-Hakeim, Quai Jacques Chirac and Boulevard de Grenelle. At the second they are Pont de Bir-Hakeim, Quai de Grenelle and Boulevard de Grenelle. The receipt lists every feature ID and endpoint independently. On **all nine** incident features, lane count, carriageway width, traffic direction and light-vehicle access are absent from the supplied records. The checked-in extract deliberately removes those attributes. A record of the original WFS response digest survives. No source used here assigns lanes to outgoing movements, identifies which turns are permitted or relates stop lines and signal groups to a sequence of phases. A green cycle and an eligible exit therefore cannot be selected for the S3 trial from these inputs.

There is positive direction evidence on the **separate bridge-deck segment** `TRONROUT0000002005284711`. Its locally cached IGN record gives two lanes, a 5 m carriageway, light-vehicle access `Libre` and direction `Sens inverse`. The raw feature ID and original vertex order match the retained line. The historical walking-route fixture starts 79.21 m from its first vertex and points in the digitised direction (dot product +1). Its measured movement runs opposite to the source traffic direction on this segment. The current vehicle cook preserves that spawn and follows the documented direction. Its dry and wet replays retained all four wheel contacts through braking, stopping and restarting. [Directional braking](../../../knowledge/oracles/grenelle-road-braking.md#travel-in-the-documented-traffic-direction) The record gives no lane-by-lane turning allocation at either junction.

The probe samples up to 20 m outwards along each incident polyline at intervals of at most 0.125 m. Only the published `collider/road` is tested. All ten approach probes and both endpoints missed. A positive control at 75% of the documented bridge-deck segment hit the same road mesh. These point samples identify missing support for the mapped centrelines. A four-wheel swept-path test still requires lane geometry, including the approaches, movements and exits.

```sh
python3 worlds/ville-paris/check-junction-traffic.py "$VEHICLE_MANIFEST" \
  bench/out/grenelle-route/heights.json > junction-traffic.json
```

The selected populated visit (`8254377b…`) and original S4 visit (`27dcb01d…`) produced identical junction tables. Both use road collision object `70e0bdf7…`. The offline checker verifies the source response against the digest in the local altimetry receipt and checks the manifest and collision bytes. If the original block-wide WFS road response is recovered, pass `--original-roads FILE` to verify its digest (`648530f8…`), feature IDs and ordered coordinates before attaching road attributes. The currently available distinct single-segment WFS response (`12b2d3b7…`) cannot stand in for that response. [Offline checker](../check-junction-traffic.py)

## Receiving a later IGN snapshot

Request the nine retained IDs together. This is the exact WFS 2.0.0 GET URL derived from the incident endpoints, using the same GeoPF layer and longitude/latitude request as the archived deck control.

```text
https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=BDTOPO_V3%3Atroncon_de_route&SRSNAME=CRS%3A84&CQL_FILTER=cleabs+IN+%28%27TRONROUT0000000000193944%27%2C%27TRONROUT0000000000193945%27%2C%27TRONROUT0000000000193951%27%2C%27TRONROUT0000000000194804%27%2C%27TRONROUT0000000000194806%27%2C%27TRONROUT0000000000194810%27%2C%27TRONROUT0000000330588197%27%2C%27TRONROUT0000000330588199%27%2C%27TRONROUT0000002203983064%27%29&COUNT=9&OUTPUTFORMAT=application%2Fjson
```

At acquisition, retain the original response bytes, URL, UTC retrieval time, response headers and SHA-256 alongside the source attribution (IGN BD TOPO, Licence Ouverte 2.0). The offline checker takes the raw bytes and the digest recorded by the retriever. It reports the expected request URL, the WFS service timestamp and each returned feature’s service ID, creation and modification times and lifecycle state where supplied. The checksum identifies the retained response. Its origin is established by the acquisition record.

```sh
python3 worlds/ville-paris/check-junction-traffic.py "$VEHICLE_MANIFEST" \
  bench/out/grenelle-route/heights.json --recent-roads "$RESPONSE" \
  --recent-sha256 "$ACQUISITION_SHA256" > junction-with-recent.json
python3 worlds/ville-paris/test_junction_traffic.py
```

The additional `recent_wfs` table preserves the newer source attributes. It compares the complete ordered XY polyline with the historical extract, which omits height. For an exact reversal it translates the newer direction into the historical coordinate order. Any other geometry change leaves that translation unknown, even when the feature ID survives. An omitted ID is reported separately and does not prove deletion. Missing keys, explicit nulls and unrecognised direction values remain visible. Foreign IDs, repeated IDs, count mismatches, projected coordinates identified by a different CRS and wrong response digests invalidate the comparison. No later record establishes historical traffic attributes or assigns a turn, signal phase or lane to the current simulation. The unmodified single-feature bridge response exercises the parser offline. Mutated copies cover reversal, changed geometry, incomplete data and invalid provenance.

## From the junctions to the bridge entrance

The nine incident features stop short of the entrance used by the
[100 m vehicle control](../../../knowledge/oracles/grenelle-road-braking.md#a-continuous-100-m-drive-on-the-documented-deck).
The source direction on the deck runs from the last stored vertex
(2.28851673, 48.85488693) to the first. Measure towards this entrance
from each junction. For this survey screen, join only equal endpoint
coordinates, exclude the deck itself and keep the other junction out
of each search. Minimise the sum of full polyline lengths in horizontal
visit coordinates. Traversing an axis backwards is allowed in the
geometric search. Its legality remains unknown.

| Starting junction | Links | Axis length to entrance | Initial length outside the road projection |
| --- | ---: | ---: | ---: |
| Quai Jacques Chirac | 3 | 41.788 m | 20.592 m |
| Quai de Grenelle | 4 | 58.485 m | 37.289 m |

Jacques Chirac starts along `TRONROUT0000002203983064` in stored
order. Grenelle starts against the order of `TRONROUT0000000000193951`
and continues along `TRONROUT0000002203983082`. Both chains then follow
`TRONROUT0000000000193956` and reverse `TRONROUT0000000230101770`.
These last two axes and the link ending in 3082 extend the acquisition
list from nine IDs to twelve. Neither chain establishes a directed
lane or a permitted movement.

The projection test intersects every segment with the closed horizontal
triangles of `collider/road`. Read `road_projection_m` and
`missing_projection_m` as distances from that junction. Both chains
overlap the same final 21.196 m of axis apart from a submicrometre
difference at the deck endpoint. The report retains this difference.
Geometry at that scale cannot establish a physical break. Even where
the axis overlaps a triangle, elevation and four-wheel support still
need independent checks.

The original S4, populated vehicle and dry and wet crossing manifests
gave the same approach measurements. The `deck_departure` fields
measure against documented travel. The old vehicle fixture faces the
opposite way at 26.806 m. Both crossing controls face along traffic at
2.750 m. Rechecking the archived crossing traces preserved the dry
and wet distances after holding. No vehicle was driven over the missing
sections.

### Preparing the expanded request offline

Use the same manifest and heights receipt as above. The map contains
one feature per traversal, with the two shared links present on both
chains. Coordinates follow the candidate traversal. The original IGN
ID and required direction are retained in the properties.

```sh
w=worlds/ville-paris
heights=bench/out/grenelle-route/heights.json
python3 "$w/check-junction-traffic.py" "$VEHICLE_MANIFEST" "$heights" \
  --approach-map "$out/approaches.geojson" > "$out/coverage.json"
python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["bridge_approaches"]["request_url"])' "$out/coverage.json"
OSAGE_TRAFFIC_MANIFEST="$VEHICLE_MANIFEST" OSAGE_HEIGHT_RECEIPT="$heights" \
  python3 "$w/test_junction_traffic.py" -v
```

The command prints the expanded URL without contacting the service.
For a separately acquired twelve-feature response, retain its acquisition
record as above and supply `--include-connectors` with `--recent-roads`
and `--recent-sha256`. The default still checks the nine incident IDs.
Inspect `recent_wfs.junction_axis_roles` for the direction at each end
of an incident axis. The two ends of a one-way connector have opposite
roles. On each approach link, `recent_direction` compares the required
direction with the later record after translating coordinate order.
Missing IDs, changed geometry and unknown directions remain unknown.
A consistent direction says nothing about light-vehicle access,
lane assignments, stop lines, turn restrictions or signal phases.
Only synthetic data exercised the expanded response format.

## Straight signal control

On 16 December 2026 a synthetic road exercised the Q13 queue separately
from the two surveyed junctions. Reproduce from the repository root with

```sh
cargo test --offline --release -p osage-world-paris --test road_queue -- --test-threads=4 --nocapture
```

Eight stationary chassis start 6.5 m apart centre to centre on a flat
road. The first front bumper starts 0.5 m before the line. The exit lies
10 m beyond it. At 60 Hz each cycle begins with 3 s of red followed by
16 s of green. New reservations close for the last 1.5 s of green.
The speed target is capped at 6 m/s. Only the head of the queue may
reserve the crossing. An accepted offer lasts until the rear clears.

| Surface | Cars remaining after cycles 1 and 2 | Last rear exit step | Minimum gap (m) | Wheel load range (N) | Peak absolute pitch / roll (rad) |
| --- | --- | ---: | ---: | ---: | ---: |
| Dry | 4 then 0 | 2202 | 1.976 | 2272.4–3854.1 | 0.015985 / 2.09e-8 |
| Wet | 4 then 0 | 2199 | 1.970 | 2278.6–3848.0 | 0.015938 / 1.77e-8 |

Independent corner projections checked the signal on entry, occupancy
and rear clearance over 2280 steps. Both runs fell slightly below the
2 m target gap. No hulls overlapped. Separate tests held the exit closed,
withdrew an offer after acceptance, reopened inside the margin, switched
to red during traversal and detected a green too short for entry.

Each vehicle has an independent road solver. This test assumes one
permitted through movement with no competing traffic. It establishes
neither lane permissions at Grenelle nor the full S3 mixed traffic trial.

## Moving approach with 32 vehicles

The same test command runs the moving convoy. The first eight centres
start 30 to 170 m upstream at 20 m intervals and the remaining 24 start
500 to 960 m upstream at the same spacing. All start at 6 m/s. Red lasts
10 s here so the head can approach and stop before the first green.
Each green still lasts 16 s. Two full cycles take 3120 steps.

The first physical step was 96 on both surfaces. Every transition kept
the queue index and the 60 Hz clock. At the first solved step the tests
require a centre displacement within 0.1 mm of the expected 100 mm and
root and suspension mount velocities within 0.0001 m/s of cruise. Rolling
rates follow mount velocity and a 0.30 m radius. A separate reverse-lane
run compares the transition with a chassis simulated from the start.

| Surface | Near cars still waiting or crossing after each cycle | Last near rear exit step | Minimum physical gap (m) |
| --- | --- | ---: | ---: |
| Dry | 4 then 0 | 3042 | 1.978 |
| Wet | 4 then 0 | 3039 | 1.972 |

All 24 distant cars continued for 312 m without acquiring solver bodies.
Their positions remain observable at every step. This control uses an
explicitly level synthetic approach, equal cruise speeds and a single
lane. The switch anticipates the line and a preceding car. Arbitrary
lateral contacts, independent wheel spin dynamics and mixed users at the
mapped junction remain outside this result.

## Autonomous walkers and vehicles on one clock

The regional mixed trial on 16 December 2026 runs the Paris patrol
system and the signal queue together under FixedParisWalk. Run from the
repository root with

```sh
cargo test --offline --release -p osage-world-paris --test road_queue crossing:: -- --test-threads=4 --nocapture
```

The trial seeds 128 autonomous pedestrians and 32 moving vehicles.
Thirty-two parallel walking routes cross the lane, with the remaining
96 routes entirely to one side. The eight nearest cars approach at
6 m/s. The other 24 continue upstream without entering the junction.
The crossing covers 1.5 m either side of the lane centre from the stop
line to the exit 26 m ahead. The wider junction accommodates the 32
routes at 0.75 m spacing. This synthetic plan allows 10 s of red and
29 s of green per cycle. Its throughput cannot be compared directly
with the shorter junction above.

Each of the 2340 regional updates delivered two walking and driving steps.
The observer checked all 128 walker identities, their displacement and
the simulation time for all vehicles after each step. Swept pedestrian
discs on the crossing routes were checked against both reservations and
independently projected chassis extents. All 32 crossed and waited on
the return leg while entry was closed.

| Road | First vehicle green | Last occupied step of first crossing | First release | Cars clear after each cycle | Eighth rear exit |
| --- | ---: | ---: | ---: | --- | ---: |
| Dry | 601 | 716 | 717 | 4 then 8 | 4032 |
| Wet | 601 | 716 | 717 | 4 then 8 | 4032 |

The delayed pedestrian started 15 m from the lane centre. The extra
116 steps of waiting at green amount to 1.93 s. A separate 100-step
green leaves the first chassis in the junction at red. A waiting patrol
enters only after rear clearance. With no patrols present, withholding
the downstream offer through step 620 defers release to step 621. A
rotated and translated approach releases at step 717 on the same level
as the walker and at step 601 with the road elevated by 4 m.

This opt-in experiment schedules autonomous patrols only. It does not
gate human-controlled players, replicate the vehicle queue, model
physical impacts or introduce animals. The test geometry and timings
carry no evidence about the real Grenelle crossings.
