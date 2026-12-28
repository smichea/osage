---
type: Module
title: Paris municipal replay
description: Display pinned pedestrian traces on the visit host or a static HTTP origin.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-replay.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, geometry]
sources:
  - id: host
    title: Local visit host
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/serve-visit.py
  - id: check
    title: Headless HTTP replay comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-replay.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-20T05:50:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Exercise the [city atlas](paris-skyline.md) with actual loopback transfers, verified page decoding, camera motion and WebGL rendering on a static origin or the visit host[^host].

# Concepts

The recorded [street replay](paris-city-walk.md) supplies physical positions, directions and foot elevations in the municipal frame. This separate view avoids overlaying the projected scene on the detailed visit in its local tangent frame.

# Architecture

The host checks digest-named roots and registers the requested pair, three layer directories, their listed payload paths and the derived [controller trace pages](../algorithms/paris-trace-pages.md). The browser verifies the inventory and sample directory, checks their join and loads the first block before opening an atlas. Each animation callback samples a recorded tick using elapsed time and aims along up to three neighbouring ticks on either side. Use the 1.65 m eye offset, 64 degree vertical lens, 70 m local half-width, 8 KiB encoded cache and [60 degree side views](../algorithms/paris-walk-turns.md). Display only the centre camera. Flat Lambert lighting uses face normals on the indexed geometry.

D-693 shares the camera and rendering path with the
[live player](paris-city-live.md). In live mode the host supplies
no recorded route and the renderer retains zero sample blocks.

# Interfaces

The optional [fitted bays](../algorithms/paris-wall-bays.md) use
`facades=bays` on city.html. Page buffer counts include the extra
wall corners and the per-vertex bay attribute.

From worlds/ville-paris supply a version three inventory and either a matching digest-named version two controller trace or its [prepared directory JSON](paris-trace-publisher.md). With prepared pages the server reads only the directory and file metadata at registration and checks each block digest on request.

```sh
python3 serve-visit.py --city-replay "$INVENTORY" "$TRACE"
```

The optional page is at /city.html on that loopback host. The direction selector starts a run at tick zero. Playback starts paused. The slider seeks in recorded ticks. Hiding the tab pauses playback. The canvas data attributes give pending draw count, active pages, cumulative reader calls, rendered triangles and animation callback statistics.

During playback the [trace reader](../algorithms/paris-trace-pages.md)
can stage one successor during the final half second of a block.
Paused seeks use demand reads. The traceBuffer counter includes
the active and ready staged views at paint time. Pausing or scrubbing
cancels the staged request. Position, bearing and district still come
from the selected tick.

An inventory cooked with `--asphalt` enables the [streamed bridge finish](paris-city-finish.md).
The checker compares the lit and shaded patches for texture variation
and counts the three map requests. Without the field the
bridge requests no finish objects. The live [Passy walk](paris-city-live.md)
can also load the finish module for a visit-supplied pavement colour.

Choose `?bridge-finish=albedo` for a single verified colour map
on an asphalt inventory. The optional [daylight cook](paris-city-daylight.md)
adds a separate camera-centred sky and aligns the direct light.
The browser test checks its single transfer separately from material
and atlas bytes.

D-680 adds [river reflections](paris-city-water.md) on daylight
inventories via `?river=sky`. Set `OSAGE_RIVER_SKY=1` for the
matching grid check. When the canvas has keyboard focus, the
left and right arrows turn the view by a quarter turn relative
to the recorded bearing. The up arrow restores the forward view.
Camera orientation does not alter the route or sample time.

D-682 adds `?river=mirror` for one shared reflection of resident
geometry per visible river frame. Set `OSAGE_RIVER_MIRROR=1` to
check the tower contribution and compare mirror passes with paints.

D-683 supplies the atlas render revision to the mirror. The grid
check repeats a seek and requires a new paint with no mirror pass
and exactly the same river strip. It moves the camera before
removing the tower from the reflected scene to force a fresh view.

D-684 limits the [panorama](paris-city-daylight.md) to visible
latitudes. The mirror probe checks both sky draw ranges on each
side of the nested render.

D-686 handles WebGL loss by disabling playback controls, cancelling
read-ahead and invalidating pending draws. The replay keeps CPU
assets and waits for browser restoration. It redraws the displayed
tick with fresh shadow and reflection targets. Playback stays
paused until the user resumes. A permanent context loss requires
a reload.

Set `OSAGE_RESTORE_REPLAY=1` for the grid oracle. The checker
clears the temporary profile cache and loses WebGL at tick 11,910.
It checks frame identity, disabled controls, target refreshes, zero
new requests and a seek across the district line. A second loss
during playback checks that the displayed tick survives and the
player can continue.

D-687 adds a third loss when the next block has been requested
but has yet to arrive. During playback cancel that outstanding
pose demand and freeze the displayed tick. A paused explicit seek
retains its requested destination. The test holds the successor,
loses WebGL on demand, then rejects the read after cancellation.
The restored view must still show tick 11,999 in district 16.
An explicit seek to tick 12,020 must issue one fresh request
and display district 15.

## Static site

D-688 exports the same registry from a prepared directory without
starting a server. Use a new destination. Serve its contents at an
origin root with JavaScript MIME types for both JS and MJS. Serve
Z files as raw bytes. The browser handles their internal deflate
stream. Use HTTPS away from loopback for Web Crypto. Keep the
HTML, scripts and `city.json` together for each release. Only
digest-named city objects may be cached as immutable.

```sh
python3 serve-visit.py --city-replay "$INVENTORY" "$DIRECTORY" --export-city "$SITE"
OSAGE_STATIC_CITY="$SITE" OSAGE_RESTORE_REPLAY=1 OSAGE_BRIDGE_SHADOW=1 OSAGE_BRIDGE_ALBEDO=1 OSAGE_RIVER_MIRROR=1 node visit/route/check-city-replay.mjs "$INVENTORY" "$TRACE" "$DIRECTORY"
```

The check uses a generic loopback file server. It verifies requested
paths against `city-files.json`, which lists payload sizes and SHA-256
digests excluding itself. The exporter checks every numbered payload
before renaming the staged tree. Pass the original trace only to
the oracle. Neither the raw trace nor the street graph is exported.
Prepared sample pages still reveal the whole recorded walk. Review
content rights and disclosure before distribution.

## Separate data origin

D-689 adds `--city-origin https://data.example.org` to the export
command. This changes only `city.json` and its receipt entry. Place
`city/` on the data origin at the root and keep the descriptor,
HTML, scripts and notices on the player origin. Set
`Access-Control-Allow-Origin` and `Timing-Allow-Origin` for the
data responses to the exact player origin, including any nondefault
port. The player reads the origin from the descriptor only, omits
credentials and rejects redirects for data requests. Omitting the
field selects the player origin.

Replace `OSAGE_STATIC_CITY="$SITE"` with `OSAGE_SPLIT_CITY=1` in
the grid check to build a temporary export on two loopback origins.
A browser fetch of the inventory must fail without permission.
After enabling the headers, every city payload must use the data
origin, scripts must remain on the player origin and the sample
block must expose its response start time. The oracle checks
request routing even though the export contains all the files.

# Invariants

Use [district changes](../algorithms/paris-trace-districts.md) at the displayed tick for both the pending and committed draw. Outside positions, raw traces and legacy directories without district metadata display no district.

Inventory and trace must match by visit, municipal footprint and street root. The trace step must be 1/60 s. The reader retains the previous committed group while loading. Only the latest draw request can repaint after asynchronous completion. Closing the page aborts reads and releases the reader, renderer and materials.

# Knowledge

D-591 adds a real-time comparison to the deterministic [delayed page oracle](../algorithms/paris-walk-turns.md). Run the headless test[^check] with the four Bir-Hakeim pilot runs.

```sh
node visit/route/check-city-replay.mjs "$INVENTORY" "$TRACE"
python3 -m unittest test_city_trace test_visit_wasm_http test_visit_bundle
```

The test rejects a rehashed trace from an unrelated visit, checks all three layer request paths and verifies that no GLB was requested. At the first window expansion after 90 ticks, tick 9,039 on the pinned long forward run, one boundary page arrived over HTTP. The reverse turn changed the submitted triangle count from 18,544 to 23,803. The starting canvas PNG matched exactly after rapid seeks and a direction change. Set OSAGE_CITY_CAPTURE to an unused PNG path to retain the initial browser screenshot.

D-673 through D-675 exercise the D-671 mixed grid 4–35 replay.
Build the inventory on the D-660 visit using `--passy-shore --canopy`.
Pass the raw trace and prepared directory from the same receipt.
The checker opens headless Chromium with SwiftShader. The browser
loads only prepared blocks. The grid selector distinguishes walking
and running in each direction.

```sh
node visit/route/check-city-replay.mjs "$INVENTORY" "$TRACE" "$DIRECTORY"
OSAGE_BRIDGE_SHADOW=1 node visit/route/check-city-replay.mjs "$INVENTORY" "$TRACE" "$DIRECTORY"
```

The optional [bridge shadow](../algorithms/paris-bridge-shadow.md)
is selected by `?bridge-shadow=1`. The control and shadow checks
measure the same patches at tick 11,910. Set `OSAGE_CITY_CAPTURE`
to a new PNG path for the full 640 by 480 frame. On five control
runs the response for tick 12,000 arrived 485–609 ms before the
first canvas update across that boundary. The district changes at
tick 12,020. The oracle checks both sides of each of four crossings.
Mutation times measure submitted updates, not physical scanout.

D-685 enables `?measure-frames=1` for the grid oracle. It records
the first pose demand after each distinct tick, the resolution of
the accepted pose and the canvas mutation. Each interval includes
any scheduling delay in that phase. The submission phase includes
atlas selection and rendering commands. The first interval can
include browser rendering work for the previous frame. None of
these clocks measure GPU duration. Report the first new block,
first new district and longest gap independently.

Add `OSAGE_DELAY_TRACE=1` to hold the target response until 250 ms
after demand. The test requires at least 245 ms in the pose phase
even if newer ticks supersede pending requests. Only the test
retains a history and installs the delivery delay.

## Settled replay memory

The [continuous run](../oracles/paris-run-memory.md) checks the outbound grid run without seeks.

See [browser memory](../techniques/paris-browser-memory.md) for continuous playback and Linux process totals.

Run `OSAGE_CITY_RESIDENCY=1 node check-city-replay.mjs INVENTORY TRACE DIRECTORY`
from the route directory with the D-837 grid files. This replaces
the boundary timing test. The browser only collects visible hashes
and Three.js object counts under `?measure-residency=1`. The host
checks five evenly spaced ticks on each walking leg, including both
endpoints, and compares sorted page identities and trace block keys.
Retain the cold circuit separately. The next circuit supplies the
reference for ten comparisons after returning from the opposite view.
At each stop allow up to 5% growth in the sum of the skyline ledger,
encoded cache and decoded trace buffers, and no increase in WebGLInfo
geometry or texture counts. Object counts are independent of byte
totals. The cache may contain different entries for the same view.

These seeks bypass continuous playback and prefetch. They exclude
directory storage, transient work, renderer copies and browser RSS.
A stable sample does not establish a bound on total memory.

# Reuse

The [island canopy](paris-city-canopy.md) uses the crossing reader. Set OSAGE_TURN_CAPTURE to an unused PNG path to compare the first reverse run at tick 180. The replay exposes draw calls, triangle counts, cumulative page bytes read and tracked decoded bytes. Geometry counters exclude directories, the trace and the inventory. Separate traceBytes and traceBuffer counters track the sample directory plus completed block reads and the active and staged decoded blocks respectively. When the inventory advertises the separate coarse page the browser test requires its request at startup and defers the complete page until later in the route.

The optional `city_inventory.py --passy-shore` cook adds the [archived Passy shoreline](../algorithms/paris-passy-shore.md) to the illustrative bank page of the pinned pilot. The original GLB and collision scene stay unchanged.

Keep the inventory beside its buildings, crossing and footprint subdirectories. The trace can live separately. The existing walking client remains independent of this opt-in route.

# Limits

The pilot uses simplified surfaces and illustrative banks. The initial view shows a water-edge gap. On one local 640 by 480 SwiftShader run the forward boundary crossing and reverse turn recorded p95 callback intervals of 83.4 and 50.0 ms over 46 and 82 intervals. These include browser scheduling. The reverse turn needed no new HTTP transfer. The scene lacks citywide detail and the recorded trajectories do not provide live player control.

[^host]: The loopback server enables the replay only with the explicit inventory and trace pair.
[^check]: The isolated Chromium profile uses software WebGL and a temporary loopback host.
