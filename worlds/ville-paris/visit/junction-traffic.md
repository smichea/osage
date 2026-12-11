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
