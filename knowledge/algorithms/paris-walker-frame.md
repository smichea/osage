---
type: Algorithm
title: Project shared Paris walker feet into the municipal atlas
description: Bind a verified ground visit to the atlas and map its local feet into Lambert-93 with NGF-IGN69 height.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, geometry]
sources:
  - id: scene
    title: Visit tangent frame
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/pilot_scene.py
  - id: projection
    title: IGN forward and inverse projection controls
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/pilot_crop.py
  - id: check
    title: Loopback SDK and trace comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-city-walker.py
generated: { by: "OpenAI/Codex", at: "2026-12-19T01:05:58Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [shared world](../modules/paris-world.md) reports feet in a
local tangent plane. The [atlas](paris-atlas-stream.md) uses grid
east and south relative to a projected origin.

# Idea

Bind both views to the same visit and apply the trace publisher's
coordinate conversion to incoming poses.

# Method

Call `const {project,route} = await atlas.bindWalker(content)` using the
verified content handle from the session descriptor. Check the
route datum once. Prepare the ellipsoid scales at the visit
origin[^scene]. Recover longitude and latitude from local X and
southward Z. Use the IGN working constants[^projection] to compute
Lambert-93 easting and northing. Subtract the atlas easting and
subtract the projected northing from the atlas northing. Return
`{xz,feet}` with the local Y added to the visit height.

# Invariants

Keep binary64 arithmetic until projecting into a render batch.
Heights stay in NGF-IGN69. Never mix scene revisions.

# Cost

One verified route read at setup. Each sample takes constant work
including trigonometry and an exponential. A Node run took 138 ms
for 46,334 samples including both controls and error checks.

# Failure modes

Reject mismatched digests, missing frames, nonfinite coordinates
and out-of-domain projection. A projected point alone establishes
neither walkability nor municipal coverage.

# Alternatives

One translation missed the reference by up to 1.554 m on 4–35.
A central-difference affine map at the visit origin reduced this
to 2.566 mm. Full projection agreed within 4 nanometres. These
are numerical comparisons with the cooker, independent of the
accuracy of the map.

# Oracle

From worlds/ville-paris run the loopback check[^check] with the
built Paris server and a raw D-671 trace.

```sh
python3 check-city-walker.py "$SERVER" "$INVENTORY" "$MANIFEST" "$TRACE"
```

The Python inverse supplies local controls for every point. The
SDK also joins a temporary region, issues 24 fixed steps and checks
the destination has bridge geometry and a boundary record. Compare
each received position with the Python forward conversion. Require
less than one micrometre horizontal error and 1e-10 m vertical error.

# Reuse

Prepare once per visit and atlas pair. The check uses Node and a
real WebSocket session. It does not render the walker in Chromium.

[^scene]: The visit frame uses the export's metres per degree.
[^projection]: IGN, Les représentations planes, pages 32–33.
[^check]: The test creates a temporary door store and uses loopback only.
