---
type: Algorithm
title: Preparing empty walking batches
description: Compile shaders, upload pose textures and exercise the colour pass with a zero-area scissor before admission.
resource: https://github.com/smichea/osage/blob/main/packages/client-three/src/skin-crowd.ts
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [animation, rendering, browser, performance]
sources:
  - id: three
    title: Three.js WebGLRenderer
    resource: https://threejs.org/docs/pages/WebGLRenderer.html
  - id: parallel
    title: KHR parallel shader compile
    resource: https://developer.mozilla.org/en-US/docs/Web/API/KHR_parallel_shader_compile
  - id: drei
    title: Drei Preload
    resource: https://drei.docs.pmnd.rs/performances/preload
  - id: godot
    title: Godot reducing stutter from shader compilation
    resource: https://docs.godotengine.org/en/stable/tutorials/performance/pipeline_compilations.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T18:52:09Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A replicated crowd must initially be empty. Preparing shaders only
when the first actors enter can delay the first complete view, a cost
missing from measurements of the gap between completed frames.

# Idea

Compile for the intended lighting before the first frame[^drei].
Prepare batch textures in parallel. On renderers that still defer
work until drawing, request an optional loading pass with the real
materials and framebuffer format and an empty write region.

# Method

With an unstarted [crowd](skin-crowd.md), start Three.js
`compileAsync` for its group, camera and target scene[^three].
The renderer can poll program completion asynchronously where
supported[^parallel]. Call `initTexture` on every full and reduced
[instance atlas](skin-instances.md). The sheet already resides in a
render target from capture.

With the optional pass, check that admission has not started while
waiting. Save the renderer's scissor and test flag. Set a zero-area
scissor, enable it and temporarily submit one valid pose to each batch
near the view centre. This exercises the real draw path including
deferred backend work[^godot]. The scissor permits no framebuffer
writes. In a finally block restore both scissor settings and empty
all batches. No application IDs enter the detail history.

# Invariants

Use the original capture renderer. Prepare only during loading.
The optional pass requires an attached group directly in the target
scene, the default framebuffer, no shadow map, XR presentation or
override material. Keep the scene free of custom passes or callbacks
that change the target or reset scissoring. The preparation step
must finish before connecting the application to a live display.
An active or disposed crowd refuses preparation.

# Cost

The extra pass submits the loading scene once. Atlas data and shaders
are needed for later frames anyway. Earlier upload changes when that
cost occurs. Empty scissoring does not eliminate vertex work. The
first visible frame can still be slow. Measure through the complete
loading interval as well as after the participant joins.

# Failure modes

A later change of lights, target format or material features can
require other programs. A backend can drop all draws under an empty
scissor. Callbacks run during the pass and draw statistics change.
Do not enable it in a scene with side effects.

# Alternatives

Prepare shaders and data without an extra draw or defer all work
until the first real use. Compare both on each target renderer.

# Oracle

The [startup and regional controls](../oracles/walking-crowd.md#regional-walkers-20-december-2026)
check images, an interrupted pass, the first populated frame and
subsequent completion intervals alongside private actions.

# Reuse

Before the first `present`, await
`crowd.preload(renderer, scene, camera)` for shader and atlas
preparation. Supply `true` as a fourth argument to also run the
empty-scissor pass in a suitable loading scene.

[^three]: [Three.js WebGLRenderer](https://threejs.org/docs/pages/WebGLRenderer.html).
[^parallel]: [KHR parallel shader compile](https://developer.mozilla.org/en-US/docs/Web/API/KHR_parallel_shader_compile).
[^drei]: [Drei Preload](https://drei.docs.pmnd.rs/performances/preload).
[^godot]: [Godot reducing stutter from shader compilation](https://docs.godotengine.org/en/stable/tutorials/performance/pipeline_compilations.html).
