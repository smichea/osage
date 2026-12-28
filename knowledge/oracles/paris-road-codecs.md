---
type: Attested Computation
title: Bridge albedo error by distance
description: Measure visible road RGB error for still image encoders in two material budgets.
status: draft
tags: [oracle, paris, rendering, materials]
runtime: shell
parameters:
  - { name: server, type: path, required: true }
  - { name: inventory, type: path, required: true }
  - { name: manifest, type: path, required: true }
  - { name: compare-asphalt, type: path, required: false }
  - { name: trial-codec, type: string, required: false }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-city-walker.py
  receipt: [quality, updates, live_error_m, applied]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-asphalt.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-19T04:00:09Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Inputs

Use the connected D-709 bridge spawn, the D-735 inventory with
the default road maps, and a [D-737 colour edit](../modules/paris-city-finish.md#interfaces)
at JPEG quantizer 5. From worlds/ville-paris run

```sh
for full in 0 1
do
  export OSAGE_CITY_FULL_FINISH="$full"
  python3 check-city-walker.py --browser --compare-asphalt "$EDIT" "$SERVER" "$INVENTORY" "$MANIFEST"
  for codec in webp avif
  do
    python3 check-city-walker.py --browser --trial-codec "$codec" "$SERVER" "$INVENTORY" "$MANIFEST"
  done
done
```

# Computation

Check the visit, inventory and colour object hashes. Require the
edited JPEG inventory to match outside the colour role. Recreate
the area-filtered 1024-square full-range 4:4:4 source before JPEG
quantization, converted to RGB and transferred losslessly as PNG.
The temporary WebP and AVIF candidates start from this RGB image.
Conversion and browser decoding differences contribute to the score.

Use the actual initial bridge mesh, shadow and lighting. Pitch a
copy of the camera down 15 degrees. Render control, reference,
candidate and control again. Reject any control drift. Two opposite
flat-colour masks encode the length of the view-space surface
position below 4 m, from 4 to below 12 m and beyond. Keep only
fully covered fragments with complementary endpoint codes in all
three channels. For each band compute 10 log10 of 255 squared
divided by mean squared RGB code error. Reject a band with fewer
than 256 pixels. The comparison reports a negative verdict as
data. It requires at least 20% colour byte savings and no drop
above 0.5 dB in any band to pass.

# Results

2026-12-19, Core i5-1335U, Chromium 155 SwiftShader, 640 by 304.
The three masks contain 56,577, 49,578 and 8,583 pixels. The table
gives PSNR differences in dB relative to the 424,108-byte q3 JPEG.

| Encoder | Bytes | Colour only, near / middle / far | All maps, near / middle / far |
| --- | ---: | --- | --- |
| MJPEG q5 | 310,253 | −2.37 / −1.55 / −1.36 | −2.34 / −1.53 / −1.41 |
| libwebp quality 77 | 332,544 | −2.72 / −1.96 / +2.68 | −2.69 / −1.94 / +2.61 |
| libaom AVIF CRF 26 | 333,151 | −3.01 / −3.94 / −4.39 | −2.99 / −3.92 / −4.38 |

The WebP size screen used qualities 64, 70, 74, 76 to 78, 80,
82, 86, 90, 93, 95 and 97. AVIF used CRF 8, 12, 16, 20, 24, 26
to 28, 30 and 32. Each selected file was the largest tested under
339,286 bytes. No candidate passed. Far-field errors can be as
small as one code, so a change of several dB need not be visible.
The reference shares the JPEG preprocessing. This tests the local
pipeline at one pose, without measuring general codec quality,
motion, network overhead, decode latency or device performance.
