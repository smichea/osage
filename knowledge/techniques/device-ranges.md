---
type: Technique
title: Device culling of render-only levels
description: Route selected static meshes through indirect culling under a resident count and a change budget.
resource: https://github.com/smichea/osage/blob/main/crates/osage-render/src/ranges.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
tiers: [T1, T2, T3]
status: draft
tags: [rendering, visibility, lod, bevy]
sources:
  - id: design
    title: D-1280 device culling
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1280--budget-device-culling-for-render-only-distance-levels
  - id: cpu
    title: Bevy CPU distance tests
    resource: https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_camera/src/visibility/range.rs
  - id: indirect
    title: Bevy mesh preprocessing
    resource: https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_pbr/src/render/mesh_preprocess.wesl
  - id: study
    title: Populated view measurements and limits
    resource: https://github.com/smichea/osage/blob/main/research/27-frame-costs.md
  - id: origin
    title: "Bevy, Directional light shadows resolve VisibilityRange from the wrong camera, 2026-12-25"
    resource: https://github.com/bevyengine/bevy/issues/27204
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-29T13:24:41Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# What it does

A placement can have several overlapping levels. Checking every
mesh against every view and rebuilding CPU-visible lists takes
time even when few models reach the screen.[^cpu]

Use the distance and frustum tests already present in the indirect
mesh pass for explicitly selected render-only meshes.[^indirect]
Bound the number considered by the device and spread voluntary
changes across updates.[^design]

# How

Register `DeviceRangePlugin` after the renderer. Insert a
`DeviceRangeBudget` and mark eligible static mesh entities with
`DeviceRange`. At plugin finish check both culling support and the
mesh instance builder. Before visibility, check the device, view,
lights and materials. Track ownership of the `NoCpuCulling` flags
added by this plugin. Reclaim incompatible meshes immediately.
Apply the requested rate to remaining admissions or returns.

Keep the range, geometry, material, transform, inherited visibility
and shared timing. The caller retains pre-existing culling flags.
Never depend on per-view CPU visibility for delegated meshes.
They leave CPU lists and their main-world visibility follows
inherited visibility. A mismatch in image or shadow is a failure.

# Settings per tier

Opt-in only on T1 to T3. The actual driver and the active 3D view
must both support culling. T4 keeps CPU selection even when tracing
is off. No target count or admission rate is inferred from the tier.

# Cost

The [comparison](https://github.com/smichea/osage/blob/main/research/27-frame-costs.md)
measures the benefit and the cost of the checks. With 45,325
eligible levels, median main-world update time fell from 7.80
to 4.37 ms in a synthetic scene. With a target of 8,192, only
half the trials improved. Each delegated mesh becomes a device
candidate in every applicable view. The complete Lavapipe test
slowed from 67.28 to 101.75 ms at median. In the 128×72 native
probe on Iris Xe on 28 December 2026, the total median was
33.50 ms on CPU and 33.69 ms guarded. The guarded median was
lower in two of four paired observations. Keep CPU selection
as the default.[^study]

# Limits

A forced return of 45,325 meshes took 49.09 ms at median on the
test machine. Set the target to zero with a positive rate before a
planned change of view layout. Removing the budget forces an
immediate return. Avoid this technique when views change frequently.
Use a bounded set of fixed distances within Bevy's range table.
Bevy can lose a layer after the camera mask changes and shadow
results can differ with two eyes. The plugin keeps the CPU path
in both situations.

The shadow of a delegated mesh is chosen from `ShadowLodOrigin`
alone. For other meshes Bevy 0.20.1 first asks the processor
which level the eye sees. A delegated one skips that test. In
shadow views the device measures its distance from the marked
entity, else from a camera that draws to the window.[^origin]
Measured from anywhere but the eye, a level that nobody sees
may cast a shadow, and the one that is seen may cast none.
`OsageCamera` carries the marker. Any other camera that uses
this option beside an interface's needs it too.

Leaves and pictures of [osage-props](../modules/osage-props.md)
cannot be delegated, nor can the wood of a scatter beside a
`Leaf`: their materials are not the standard one. They keep CPU
visibility.

As an alternative, keep all meshes on CPU visibility. For generated content
with resident index ranges, [choose detail per placement](../algorithms/resident-detail.md)
before drawing when a triangle ceiling is required.

# Oracle

Unit tests exercise budgets, materials, component loss and fallback.
The ignored `ranges` integration test compares the first and repeated
readbacks to the CPU route on Vulkan CPU adapters. Include a device
with culling support and a preprocessing-only device. The test's
scene has a second camera, aimed at the window as an interface's
is. The eye's camera carries `ShadowLodOrigin`. The synthetic
native probe compared twelve separate image pairs after timing.
Every pair matched in RGB.

# Reuse

Select static, bounded `Mesh3d` entities with `VisibilityRange` and
opaque or masked standard materials in a single unlayered indirect
raster view. Keep this option independent of tier defaults. Profile
a representative scene before enabling it.

[^design]: D-1280 limits the scope to render-only placements.
[^cpu]: The CPU range table also serves other visibility consumers.
[^indirect]: The device checks the same half-open range.
[^study]: The main-world results exclude rendering.
[^origin]: Bevy's issue 27204 tells which point shadows are measured from.
