---
type: Module
title: osage-render
description: Rendering techniques as independent Bevy plugins, each configured for the fidelity tier the application runs at.
resource: https://github.com/smichea/osage/tree/main/crates/osage-render
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [rendering, tiers, bevy]
generated: { by: "OpenAI/Codex", at: "2027-01-02T12:32:50Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Let many people improve rendering in parallel: one technique is one plugin, and no technique needs another's source. Let the same world run from an old integrated GPU to a ray-tracing card: every technique is configured per tier.

# Concepts

- **Tier** (`T1`…`T4`): a class of hardware with a frame-time budget and a resolution. T1 old integrated GPUs, T2 current integrated GPUs, T3 discrete GPUs, T4 ray tracing.
- **Technique:** one way of producing part of the picture. One module, one plugin, settings per tier.
- **Look:** how a world wants its picture to look (tonemapper, saturation, exposure offset). The engine gives the means; the look is the world's.
- **Markers:** the application marks its main camera `OsageCamera` and its sun `Sun`; techniques configure what is marked. `OsageCamera` carries Bevy's `ShadowLodOrigin`: shadows take the levels of detail that are seen from it. Left to choose, Bevy 0.20.1 takes a camera that draws to the window, which here is the interface's ([Bevy issue 27204](https://github.com/bevyengine/bevy/issues/27204)).
- **Picture:** the image the scene is drawn into before it is shown.
- **Particle variation** uses [stable sample addresses](/algorithms/particle-variation.md). An `Emitter` identifies the source. Its `at(step)` method selects a logical step. The caller chooses families, outlet numbers, ordinals and presentation budgets.

# Architecture

`OsageRenderPlugin { tier, without }` inserts the tier and adds one plugin per technique not listed in `without`. Each technique plugin is a few systems that react to a newly marked camera or sun and insert Bevy components on it, chosen by tier. Techniques do not call each other; where one constrains another (ambient occlusion needs multisampling off), the constraint is written in both cards.

The [frame pacing plugin](../techniques/frame-pacing.md) applies
the current effect budget to cameras added during a reduction.
When the sky returns, it restores lighting in Update before the
sky light producer runs. Panorama preparation also precedes that
producer. This ordering lets one frame use the same photograph
for the sky and its lighting after a change of quality.

The [resolution plugin](../techniques/resolution-and-upscaling.md)
directs a marked camera on the primary window to the scene picture.
It updates the projection on target changes or a picture resize
before Bevy computes the view. The interface keeps the full window.
An optional [area filter](../algorithms/area-reconstruction.md)
enlarges the opaque picture in the same interface node using
the current texture alone.

The optional [shared draw consumer](../algorithms/indexed-upload.md)
uses the current device and a caller-owned tracked pass. It requires
no global plugin or change to the default material pipeline.
For [per-placement detail](../algorithms/resident-detail.md), project
each local `DetailBox` with the actual clip matrix and viewport.
Keep the visible instance records in order for `draw_choices`.

The [device culling option](../techniques/device-ranges.md) can
delegate fixed distance levels in a single indirect raster view.
It requires explicit render-only markers and a budget. Keep CPU
visibility for picking and other per-view consumers.

# Interfaces

- [Replay identity](/algorithms/replay-identity.md) compares verified
  workloads. [Frame events](/algorithms/frame-events.md) attribute
  visible effects to input only with presentation evidence. The Paris
  walk trace uses `RunClock` for local observation times.
- [Reservations](/algorithms/visual-reservations.md) account for
  preparation memory. [Verified delivery](/algorithms/verified-delivery.md)
  gates decoding. [Publication](/algorithms/visual-publication.md) and
  [upload acknowledgements](/algorithms/upload-acknowledgements.md)
  separate a submitted upload from a drawable replacement. These are
  opt-in interfaces. A renderer must still supply completion feedback.

- `ranges::{DeviceRangePlugin, DeviceRange, DeviceRangeBudget}` control optional culling independently of tier.

- `indexed::GpuIndexedBatch` owns vertex and index buffers and the ordered CPU draw descriptors.

- `OsageRenderPlugin`, `Tier`, `Technique`, `Look`, `OsageCamera`, `Sun`.
- `pace::{FrameTarget, Pace, LADDER, Governor}`: the frame rate wanted, and where the picture is on the ladder. The [governor](../techniques/frame-pacing.md) reacts to a slow median and tests whether reducing quality helps recurring misses. Calling `Governor::suspend` discards the timing history and rolls back an unproven reduction.
- `resolution::Output` (follow the window, or a fixed size) and `resolution::Picture` (the image and its size).
- `resolution::AreaUpscalingPlugin` selects the eight-read filter alongside `OsageRenderPlugin`. Omitting `Technique::Upscaling` restores the standard image node.
- `Tier::budget_ms`, `Tier::bench_resolution`, `Tier::max_height`, `Tier::render_scale`.
- `ground::{GroundMaterial, Ground}`: a standard material extended for ground that varies, registered at every tier for worlds to use.
- `osage_render::value_noise` supplies the [material noise](../algorithms/value-noise.md) shader functions registered with the ground plugin.
- `osage_props::{Leaf, Pictures}` select [light through a leaf](/algorithms/leaf-light.md) and [pictures of far trees](/algorithms/crown-pictures.md) on participating scatters. On T1–T3 the renderer adds `LeafPlugin`, which registers the materials of both. At T4 or under traced light it requests `LeafLighting::Standard`, which rules both: nothing is prepared for them, and fallback and traced scenes keep standard materials and meshes.

# Invariants

- A lower tier never depends on a higher one.
- A tier's set of techniques fits its budget on the reference hardware, as measured by [the bench](/oracles/render-bench.md); a change that breaks this is not accepted.
- The sun has its physical brightness at every tier, and the camera the exposure of a sunny day: materials look the same across tiers.

# Knowledge

- Techniques: [sky and sun](/techniques/sky-and-sun.md), [a photographed sky](/techniques/panorama.md), [light from the sky](/techniques/sky-light.md), [sun shadows](/techniques/sun-shadows.md), [ambient occlusion](/techniques/ambient-occlusion.md), [post-processing](/techniques/post-processing.md), [resolution and upscaling](/techniques/resolution-and-upscaling.md), [holding a frame rate](/techniques/frame-pacing.md), [ground that varies](/techniques/ground-variation.md).
- Oracle: [the render bench](/oracles/render-bench.md).

# Reuse

The plugins are thin: most of their value is the table of what each tier can afford, and how it was measured. That table transfers to any engine; see each technique's `# Settings per tier` and `# Cost`.

# Limits

Global illumination, reflections, weather and temporal upscaling remain open in the [rendering programme](https://github.com/smichea/osage/blob/main/design/03-rendering.md). The optional area filter has no frame-time qualification on the reference tiers.

With two marked cameras, as on a split screen, Bevy 0.20.1 measures the shadows of both views from one of them: the first in its order of entities, normally the last spawned. In the other view, a crown that [thins piece by piece](/algorithms/aggregate-thinning.md) casts the shadow of another share of its leaves. Where Bevy culls on the device, a level that only the other eye sees can lack its shadow.
