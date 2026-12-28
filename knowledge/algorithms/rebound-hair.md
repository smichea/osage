---
type: Algorithm
title: Removing unused bones after hair rebinding
description: Avoid world matrix updates on redundant hair skeletons while preserving attached meshes and active skinning joints.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/district-walkers.js
licence: MIT OR Apache-2.0
status: draft
tags: [walking, animation, skinning]
sources:
  - id: skeleton
    title: Three.js Skeleton update and texture allocation
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/Skeleton.js
  - id: replay
    title: District walker rig comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-passer-detail.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-20T03:28:52Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A cloned hairstyle carries a second hierarchy of bones. Once the
hair skin uses the body joints, the scene still updates the old
hierarchy on every world transform pass. Even after detachment,
the rebound skeleton can still compute products for unused joints.

# Idea

Detach unused bone branches once from the private clone when the
[shared joint player](shared-clip-interval.md) binds successfully.

# Method

Rebind every hair skin to body bones by name, retaining the inverse
bind transforms. Before constructing the rebound skeleton,
scan the four skin indices at each vertex, including lanes with
zero weight since the shader fetches them. Retain the joint and
inverse bind arrays through the largest index, inclusive. Cache
the length by immutable attribute identity. Keep both detail
levels on the same vertex data. This part also applies to the
ordinary mixer and the local player.

Collect bones used by the current hair skins and
candidate roots with non-bone parents. Finish traversing before
removing anything. Keep an entire branch if any descendant is a
non-bone or a used joint. Detach other roots from their parents.

# Invariants

Keep the hair meshes, their ancestor transforms, their binding to
body bones and all body joints. Leave source assets and animation
sampling unchanged.

# Cost

For a simple bone forest the admission scan is linear in nodes and
skin references. Nested accessory branches can cause repeated scans.
Each detached node saves one traversal per forced world update.
The one-time scan is linear in vertex count. All five styles use
indices up to six. Three.js[^skeleton] computes seven matrix
products per hairstyle and allocates an 8 by 8 RGBA32F texture
in place of 65 products and a 20 by 20 texture.

# Failure modes

External references and animation bindings outside the hair clone
are invisible to this test. Only use it on private, fully rebound
attachments with no other consumers of the original joints.

# Alternatives

Keeping the original hierarchy is the control. Hiding a mesh alone
does not remove its descendants from a forced world update.

# Oracle

The rig comparison[^replay] checks meshes, inverse binds and
skinning matrices against the mixer. Keep synthetic branches with
an accessory or an active joint. Use `--time-crowd TRACE INDEX
--time-trees` to compare forced updates on matched clones. The [browser comparison](../oracles/passer-hair.md)
restores branches in the same scene and checks rendered pixels.

# Reuse

Check ownership and binding completeness before applying the same
pruning rule to a different accessory. Recompute the palette
length if indices can change in place. A high index can require
the entire original palette.

[^skeleton]: [Three.js Skeleton](https://github.com/mrdoob/three.js/blob/r187/src/objects/Skeleton.js).

[^replay]: [District walker rig comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-passer-detail.mjs).
