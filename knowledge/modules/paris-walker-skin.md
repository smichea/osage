---
type: Module
title: District walker skin validation
description: Check the four packed vertex influences and named hair bindings before publishing Paris pedestrians.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/walker_skin.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, animation, pedestrians, skinning]
sources:
  - id: three
    title: Three.js SkinnedMesh
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/SkinnedMesh.js
  - id: loader
    title: Three.js GLTFLoader
    resource: https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/GLTFLoader.js
  - id: lod
    title: Paris district LOD cooker
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/cluster-walker-lod.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-20T03:23:07Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Find bad weights before the loader rescales them or replaces a
zero vector[^three]. Apply the same checks to both paths through
the [pedestrian catalogue](../algorithms/pedestrian-encounters.md).

# Concepts

An influence pairs a joint index with a weight. Every joint lane
must address the model's skin, including lanes with zero weight.
The browser rebinds each hair skeleton by name on either body.

# Architecture

The bundler pairs each archived glTF document with the bytes of its
verified external buffer. Iterate the packed attributes through
memory views before optional simplification[^lod]. After processing
the models compare each hair name set with both body name sets.
A failure prevents publication of the manifest. Earlier immutable
objects may already exist in the store.

# Interfaces

`validate_skin(doc, data)` returns a set of unique joint names.
`validate_bindings(skins, bodies, hair)` checks the ten combinations.
Both are called by bundle_district_walkers.py.

After validating skin references, `validate_geometry(doc, data, hair=...)`
returns model extrema and the largest absolute element error across
all rest products. Scan packed positions independently of the bounds
used by the loader[^loader]. Compose local translation, quaternion
rotation and scale down the scene tree. Multiply each joint's world
matrix by its own inverse bind in column-major order.

# Invariants

Require a single skin with named joints, every mesh bound, one
four-lane influence set per primitive and one row per position.
Allow packed unsigned bytes or shorts for joints and float32
weights in [0, 1]. Reject repeated active joints, nonfinite
values and weight sums farther than 0.000001 from one.

Require finite position extrema equal to the declarations rounded to
float32. For these two standing bodies require 1.65 to 1.95 m height,
feet within 3 cm of the origin and 1.5 to 2 m arm span. Check hair
in head space above 1.4 m with each extent between 10 and 40 cm.
Require unit scales, identity mesh transforms and rest products
within 0.00001 per element.

# Knowledge

Run `python3 -m unittest -v test_walker_skin` in worlds/ville-paris.
The local seven-model test requires the installed Quaternius files
and archives. On 2026-12-20 the 25,597 vertices had a maximum sum
error below 1.39e-7. Rebuilding the quay from its original six roles
reproduced the 40017c26 and 6bd693ba manifests and every referenced
object with and without the optional simplification.

The body heights were 1.81959 and 1.77505 m. For the seven models,
the largest rest product error was 1.197e-6 or less. The maxima
from Python and the installed Three.js Matrix4 implementation agreed
within 1e-14 per model. The same two historical catalogues and all
referenced files survived the added geometry checks.

# Reuse

Keep the checks on archive-verified bytes. Visiting each vertex
takes linear time with constant additional vertex storage. Rest transforms use one matrix per node.

# Limits

This profile excludes sparse and interleaved data, quantized
weights and multiple skins. The dimensions are specific
to the archived standing poses. Checks cover original rest transforms.
They do not measure retargeted hair alignment, animation tracks or
the visual quality of the weights.

[^three]: [SkinnedMesh normalization](https://github.com/mrdoob/three.js/blob/r187/src/objects/SkinnedMesh.js).
[^loader]: [GLTFLoader bounds](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/GLTFLoader.js).
[^lod]: [Optional simplification](https://github.com/smichea/osage/blob/main/worlds/ville-paris/cluster-walker-lod.mjs).
