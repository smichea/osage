---
type: Algorithm
title: Exporting procedural trees as GLB
description: Freeze a generated tree with its bark and coloured foliage in an instanced or ordinary indexed mesh.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/tree-export.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [procedural, gltf, foliage, rendering]
sources:
  - id: writer
    title: Three.js r187 binary glTF writer
    resource: https://github.com/mrdoob/three.js/blob/r187/examples/jsm/exporters/GLTFExporter.js
  - id: reader
    title: Three.js r187 glTF reader
    resource: https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/GLTFLoader.js
  - id: comparison
    title: Comparison and checks of the two tree encodings
    resource: https://github.com/smichea/osage/blob/main/research/trees-glb.md
generated: { by: "OpenAI/Codex", at: "2026-12-29T11:35:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A crown can contain over a hundred thousand copies of one blade.
Losing the instance transforms collapses them onto one point.
Dropping the tint can turn a crown white. A raw pixel buffer also
fails the image merge step in a browser canvas.

# Idea

Export a snapshot of the three named parts. Preserve instance
transforms where the reader supports them.[^writer] Provide the
same visible geometry with the transforms applied to the vertices
for readers that only understand core glTF.

# Method

1. Select the trunk, branches, foliage and optional
   [flowers](tree-bloom.md) from one generated group. Omit empty
   seasonal foliage from flowering or [seasonal](tree-life.md) trees
   because glTF requires positive accessor counts.
   Process each remaining instance batch independently.
   Reject [transition views](tree-transition.md) containing several
   foliage batches. Each prefix alone could omit part of the crown.
   Include the crown even when hidden for inspection. Keep transforms
   in metres and the same orientation as the original.
2. Embed base colour, tangent normal and roughness as six PNGs in
   the binary file. With zero metallic factor use the same texture
   for roughness and metalness. Green already holds roughness.
   On wood without explicit tangents, invert the normal's green
   channel in a copy and negate the Y scale for the writer. This
   matches the reader's derivative tangent convention.[^reader]
3. In each linear RGB channel find the maximum instance tint. Multiply
   the shared blade by this value and divide each tint by it. Use a
   zero tint for a black channel. Reject products outside [0, 1].
4. In compact mode write one blade and a translation, quaternion,
   scale and custom `_COLOR_0` for each copy. Require
   `EXT_mesh_gpu_instancing` if any batch has instances.
5. In portable mode transform each vertex by its instance matrix
   and its normal by the normalised inverse transpose. Copy the UV,
   multiply the two colours and offset the triangle indices by the
   number of vertices already written.

# Invariants

The live tree keeps its original visibility, colours and material
maps. Each mode preserves the summed triangle count and linear colour
products. No camera, ground or light accompanies the tree.

# Cost

For N instances of a blade with V vertices and I indices, the
compact instance attributes occupy 52 N bytes in addition to the
shared mesh. The portable crown needs N (44 V + 4 I) bytes.
Both modes also store wood and six images. The writer builds the
whole file in memory and needs extra working copies.

# Failure modes

Readers that only implement the standard instance transforms retain
the blade tint and lose per-instance variation. A reader without
instancing support needs the portable file. Dense portable crowns
can take hundreds of megabytes. This mechanism assumes positive
scales without shear and the workshop's opaque RGBA8 bark maps.

# Alternatives

The local comparison covers the unmodified writer, extension support
in Bevy and ordinary mesh export.[^comparison] Expanding each blade
into a scene node would leave individual tints unresolved.

# Oracle

Run `node --test tools/asset-studio/trees/glb.test.mjs`. For the
wounded birch at seed 1253 and detail 0, Three r187 read all 15,960
placements and both sets of wood maps. The compact and portable
fixtures were 7,104,784 and 13,040,376 bytes respectively. The
[comparison](https://github.com/smichea/osage/blob/main/research/trees-glb.md)
records the Node PNG fixture and component error bounds. Browser
PNG compression and other readers require their own checks.

# Reuse

Call `treeGLB(group, mode)` with a trusted generated tree and
`compact` or `portable`. The promise resolves to an ArrayBuffer.
For a reduced tree, [generate a single level](tree-level.md)
to omit unused branch vertices. A complete `lod.levels[i].object`
from the [static builder](tree-assembly.md) also works but the
shared branch arrays can increase the file size.
For reduced maps, the [bark filter](bark-mip.md) runs before PNG
encoding. The level's nonzero `reduction.textureMip` survives readback.
Keep an editable recipe separately for later regeneration.

[^writer]: [GLTFExporter](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/exporters/GLTFExporter.js).
[^reader]: [GLTFLoader](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/GLTFLoader.js).
[^comparison]: [Source review](https://github.com/smichea/osage/blob/main/research/trees-glb.md).
