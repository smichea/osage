<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# A self-contained GLB for one generated tree

27 December 2026. Comparison before implementation. Export the entire
selected [tree](../assets/procedural/trees/web/tree.mjs) in metres,
including its current bark, from any view of the workshop. Keep the
editable recipe separate. Hold one tree and one level of detail fixed
when comparing encodings.

## Local references

[GLTFExporter r187](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/exporters/GLTFExporter.js#L3548-L3600)
is the strongest local baseline. Its binary writer embeds images and
buffers in one file. It already decomposes instance transforms, saves
the custom linear colour attribute `_COLOR_0` and marks
[EXT_mesh_gpu_instancing](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Vendor/EXT_mesh_gpu_instancing)
as required. [GLTFLoader r187](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/GLTFLoader.js#L1810-L1854)
reconstructs both transforms and colours. Other readers can support
the transforms and ignore custom colours. A white material with pale
vertex multipliers would then lose the species tint.

The [local block exporter](../worlds/ville-paris/visit/export-block.mjs)
uses the same binary writer on ordinary meshes. [Bevy 0.20.1](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_gltf/src/lib.rs#L125)
lists no support for the instancing extension. Offer a second encoding
with each leaf transformed into the crown mesh. Apply the inverse
transpose to normals for non-uniform scales. Combine linear vertex and
instance colours as one vertex attribute. This spends storage and
temporary memory on compatibility. Both representations must preserve
the same crown. A node per blade would still need a means to encode
the individual tints and could create over a hundred thousand nodes.

## Texture and colour constraints

The [wood materials](../crates/osage-procedural/web/arbor.mjs) carry
opaque RGBA8 data textures and no tangent attribute. The Three writer
can [copy raw RGBA](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/exporters/GLTFExporter.js#L1471-L1498)
into PNGs. Its [roughness merge and normal inversion](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/exporters/GLTFExporter.js#L944-L1098)
call canvas `drawImage`, which cannot draw a plain data record.
Use the direct path for all six images. Bind the existing roughness
map to both slots with metallic factor zero. On a private copy invert
green once and supply negative Y scale, matching the [derivative
tangent convention](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/exporters/GLTFExporter.js#L1738-L1787)
and the [loader](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/GLTFLoader.js#L3642-L3647).
Keep the UVs and image rows in their original order.

Some [vertex multipliers](../assets/procedural/trees/web/leaves.mjs)
exceed one. For each channel put the maximum instance tint into the
blade colour and divide each instance by that maximum. A black channel
stays black. The product should stay unchanged, the exported
[vertex colours](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#meshes-overview)
should fit the unit interval and the shared blade should stay green
when a reader ignores the custom attribute.

## Predeclared check

Read both files back independently of the writer. Compare instance
translations, orientations and non-uniform scales to the source with
absolute component error below 0.00001. Require linear colour products
within 0.000001, unit normals, matching triangle and placement counts
and byte agreement on image channels after undoing the green inversion.
Check the normal scales and the roughness and metallic factors. Require
only three mesh nodes, no lights, camera or external URIs. Export while
the crown is hidden and leave the live model untouched. Compare file
sizes for the same tree. Report loader limitations and distinguish
tests of the data supplied to the PNG encoder from tests of browser
output. No new dependency, network access or extra rendering pass.

## Result on 27 December 2026

Run `node --test tools/asset-studio/trees/glb.test.mjs` from the
repository root. Node 26.12.0 and Three r187 ran on an i5-1335U.
The [test](../tools/asset-studio/trees/glb.test.mjs) supplies the
browser image interfaces with an RGBA8 PNG fixture using Node zlib
and unfiltered scanlines. The real Three writer and reader handle
the GLB, materials, nodes, meshes and accessors. No viewport or
graphics device participates.

Select the birch with seed 1253 at detail 0 and expose the injury at
year 1. Hide the crown before export. The reader reconstructed all
15,960 blades in each file. All three mesh nodes, indices, wood
attributes, normal strengths, material channels and six embedded PNGs
passed. The comparison includes every instance and every blade vertex.
The spatial error is the largest of the transform component error,
vertex or normal distance and departure from unit normal length.

| Encoding | Bytes | Maximum spatial error | Maximum linear colour error |
|---|---:|---:|---:|
| Compact | 7,104,784 | 4.77 × 10⁻⁷ | 4.36 × 10⁻⁸ |
| Portable | 13,040,376 | 4.93 × 10⁻⁷ | 6.17 × 10⁻⁸ |

These are fixture sizes. Browser PNG encoders use different filters.
The numbers exclude peak working memory and import time. The portable
crown stores 44 bytes per vertex and four per index for each instance.
For a fine blade with 30 vertices and 96 indices that is 1,704 bytes
per instance, compared with 52 bytes per compact instance plus one
shared blade. A large portable export can temporarily require several
copies of the encoded buffers. The test does not establish support
in any other reader.
