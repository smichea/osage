---
type: Module
title: osage-content
description: Content from the asset manifest made ready to draw — textures with full mipmaps and filtering, photographs of the sky decoded to linear light.
resource: https://github.com/smichea/osage/tree/main/crates/osage-content
licence: MIT OR Apache-2.0
status: draft
tags: [content, textures, hdr, manifest]
generated: { by: "OpenAI/Codex", at: "2026-12-20T06:31:27Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Find the asset manifest's content wherever it was fetched, and turn its files into what a renderer needs: repeating textures that do not shimmer at grazing angles, and panoramas of the sky in linear light. A world runs without the content; with it, it gets real surfaces and a real sky.

# Concepts

- **Root:** the folder holding `manifest.toml` and the fetched files: `OSAGE_ASSETS` if set (`none` to do without), else `assets/` here or next to the build; always absolute.
- **Surface:** a Poly Haven texture set — colour, normal map, occlusion-roughness-metal — at the best resolution there is (2k, then 1k).
- **Grain:** a colour texture reduced to its light and dark around a fixed mean, so that what is painted under it keeps its colour and gains the surface's texture.
- **Equirect:** a panorama in linear light, row by row from straight up.

# Architecture

Textures are decoded on the processor (JPEG) and given their whole chain of mipmaps there: colours averaged in linear light, normals renormalised, data averaged as it is. They repeat, with anisotropic filtering. Panoramas are decoded from Radiance HDR (RGBE, flat or run-length encoded).

# Interfaces

The default `materials` feature exposes the Bevy surface and texture APIs. Headless consumers can disable default features to locate the asset root and decode panoramas without linking the renderer.

`root()`, `Surface::{load, load_grain, material}`, `tiled`, `Kind`, `GRAIN`, `panorama::{load, decode, Equirect}`.

`Surface::load_with_limit`, `Surface::load_grain_with_limit` and
`tiled_with_limit` take a final `NonZeroUsize` limiting the longest
edge in pixels. The caller chooses this limit. Each map starts at
the first mip level whose width and height fit. The original APIs
continue to keep all levels.

# Invariants

- Capping a texture preserves every retained byte, including normal
  renormalization and the result of grading or extracting grain from
  the full source. No larger RGBA levels enter the Bevy image.

- Mipmaps of colours are averaged in linear light: a black and white checker fades to the grey of half the light, not to a darker one.
- Normals stay unit vectors down the levels.
- sRGB bytes survive the trip through linear light unchanged.
- What is not a Radiance HDR image is refused.

# Knowledge

The [area filter](../algorithms/texture-mip-area.md) handles odd and singleton axes without losing edge samples.

- Used by [osage-kart-native](/modules/kart-native.md); its panoramas by [a photographed sky](/techniques/panorama.md).
- Oracle: the crate's tests, and an ignored test that decodes the manifest's sky (`cargo test -p osage-content --release -- --ignored`).

## Resolution limits

Run `cargo test -p osage-content limited_textures_keep_exact_mip_bytes`.
The oracle checks 180 combinations of map kind, extent and limit,
including odd dimensions and single-pixel axes. For registered
asphalt_02 content, run from the repository root

```sh
OSAGE_ASSETS="$PWD/assets" cargo test -p osage-content capped_surface_upload_bytes -- --ignored --nocapture
```

On 2026-12-20 the three 2048-square asphalt maps retained 67,108,860 RGBA
bytes at full resolution and 4,194,300 bytes at a 512-pixel cap.
This deterministic reduction of 60 MiB affects the image payload.
It does not measure device allocations, frame pacing or total memory.

# Reuse

No dependency but Bevy and a JPEG decoder; the HDR decoder has none. Permissive licence.

# Limits

Even capped textures still decode and filter the full source in linear memory. Removing the highest levels reduces close-up detail. Textures are decoded at start-up on the main thread, without compression on the GPU (KTX2 and streaming are workstream R14).
