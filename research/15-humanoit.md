<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Humanoit as a reference for shared character support

GitHub review, 2026-12-20. No executable, model, solver or asset package
was installed. The findings concern the published workflow and test code.
No actual Humanoit export has been imported into Osage.

## What to compare

[Humanoit](https://github.com/azakhary/humanoit) provides a character
authoring workflow. Its [editor guide](https://github.com/azakhary/humanoit/blob/main/docs/editor.md)
separates posed clothing fit from neutral animation export. The latter
offers four weights per vertex. A garment's fitted geometry alone does
not reproduce the editor's cloth simulation. Treat a still pose, an
animated body and animated clothing as three separate acceptance tests.
Compare movements under changes in proportions before assuming Osage's
named Quaternius bones, foot constraints or hair attachments transfer.

The [export check](https://github.com/azakhary/humanoit/blob/main/scripts/qa/exports.mjs)
reloads a rigged model, checks the first skin for 342 joints and checks
finite normalized weights and joint references. That is one fixture,
not a schema requirement. Four weights limit influences per vertex.
They do not limit distinct matrices across a draw. Test the latter
independently, including sparse influences above joint 255.

## Portable rendering

Bevy 0.20.1's [loader](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_gltf/src/loader/mod.rs)
warns beyond 256 entries. Its [shader](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_pbr/src/render/skinning.wesl)
has separate storage and uniform paths, including previous-frame transforms.
The [uniform structure](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_pbr/src/render/mesh_types.wesl)
uses 256 matrices. The [binding](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_pbr/src/render/mesh_bindings.rs)
uses a fixed size only for uniforms. Each mat4 occupies 64 bytes.
A 512-entry uniform would consume 32 KiB, above the 16 KiB downlevel
limit in the pinned wgpu-types. A storage path with dynamically sized
arrays is a candidate for wider draws. Source inspection cannot certify
its operation on a given device. Keep the 256-entry fallback and test
both current and previous deformations before proposing an upstream change.

## Provenance

Review [LICENSES.md](https://github.com/azakhary/humanoit/blob/main/LICENSES.md)
per input. The original software's MIT terms do not cover the entire
character library. Third-party components, character packages and private
inputs have separate terms. Use synthetic data for engine tests until
a specific export and its component provenance have been approved.

## Osage CPU evidence

[The shared palette planner](../knowledge/algorithms/skin-draw-palettes.md)
preserves every active influence and returns per-draw vertex and joint
maps. On a synthetic skin with 342 declared joints but just two active
indices, a single draw used two slots. On a 512-joint strip, one draw
at 512 slots became three draws at 256 slots, with four duplicated
vertices among 128. Two disjoint groups used two draws. The tests
verify source triangle order and evaluate two frames of weighted
translations. They exercise CPU data preparation only.

A smaller matrix budget can increase draw calls. Keep the full
authoritative motion and test visual simplification separately. A
low-end evaluation needs input-to-display latency and frame-time tails
on the same motion and contacts as the high-end evaluation. Automatic
renderer integration, real Humanoit content, animated bounds, morph
deltas and device timings remain unverified.
