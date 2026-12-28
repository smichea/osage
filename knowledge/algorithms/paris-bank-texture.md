---
type: Algorithm
title: Paris masonry texture
description: Preserve the mapped Grenelle quay and compare its software WebGL output with the original PNG.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_crossing.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, rendering]
sources:
  - id: generator
    title: Original quay courses
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/build_riverbank.py
  - id: client
    title: Three.js bank page reader
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
  - id: oracle
    title: Software WebGL comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-city-masonry.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T16:03:46Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [version two bank pass](paris-bank-pages.md) dropped the Grenelle
base colour map on 660 triangles. Merging coincident corners can also
lose texture seams.

# Idea

Bind a lossless copy of the grayscale masonry to just its own range,
sharing the page digest and lifetime.

# Method

Require the exact generator PNG digest, untransformed first UV set
and default sampler. The original[^generator] has one compressed image
chunk, unfiltered scanlines and equal RGB channels. Encode one channel
as base64 inside the compressed page. Index each textured corner by
position, palette entry and UV. Append UVs and grayscale data to the
version three row. The reader[^client] expands bytes to opaque RGBA,
uses sRGB, repeat wrapping, trilinear minification and no vertical flip.
One material group binds the map while other ranges use the caller's
unlit vertex colour material. Dispose the clone and texture on eviction
or cancelled loads.

# Invariants

Retain negative and repeated UVs. Never change the caller's material.
Only the Grenelle page carries this image. Read older directories
without allocating UV buffers or textures.

# Cost

The page grew from 38,482 to 45,319 bytes including coordinates and
the map. The original PNG alone uses 4,553 bytes. All six pages cost
214,399 bytes plus a 5,302-byte crossing directory. The Eiffel point
still selects 2,230 bank bytes. Resident typed arrays add 19,584 UV
bytes and 262,144 pixel bytes. These counts exclude GPU mip storage,
temporary decoding buffers and driver overhead.

# Failure modes

Other images, samplers and transforms need a different decoder.
One software view cannot establish lighting quality or device speed.

# Alternatives

The district cooker retains the PNG directly. A separate texture
object could reduce duplication for repeated images. This map has one
owner. D-553 targets fidelity and deterministic offline decoding.

# Oracle

From worlds/ville-paris with the approved boundary and local visit,
use an empty output directory and installed Chromium and Three.js.

```sh
python3 -m unittest test_city_crossing
python3 city_inventory.py "$OSAGE_SKYLINE_VISIT" "$OUTPUT"
python3 check-city-masonry.py "$OSAGE_SKYLINE_VISIT" "$OUTPUT"/*.json
```

The Python and Node tests compare the source channels, UVs and map
lifetime. The offline test[^oracle] aims an orthographic camera at a
large textured face. Software WebGL produced zero different RGB pixels
against the original PNG on the same geometry. Removing the texture
changed 55,552 of 65,536 pixels.

# Reuse

Use the render comparison for other coarse material passes with a
known source texture and a visible control region.

[^generator]: The masonry function generates eight courses over 2.56 metres.
[^client]: The moving window owns each textured bank clone.
[^oracle]: The test embeds local modules and page bytes in a temporary document.
