---
type: Algorithm
title: Paging triangle geometry for a light-field bake
description: Prepare spatial tiles from external-buffer glTF and bound the number of decoded triangles while tracing camera and illumination rays.
resource: https://github.com/smichea/osage/tree/main/worlds/kart/components/boundary-light
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, geometry, kart, light-field]
sources:
  - id: regions
    title: Regions and the light between them
    resource: https://github.com/smichea/osage/blob/main/design/05-regions-and-light.md
generated: { by: "OpenAI/Codex", at: "2026-11-29T13:40:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A track camera sees a limited part of its surroundings. Keeping every source vertex and every triangle acceleration structure resident makes memory cost grow with the complete scene.

# Idea

Keep the spatial bounds of every placed tile in memory. Read the geometry of a candidate only when a primary ray, an illumination ray or a camera-clearance query reaches it. Instances share that geometry.

# Method

The converter reads indexed triangles, positions, normals and texture coordinates through 64 KiB accessor windows. An oversized primitive is divided along its longest spatial axes into up to 64 buckets. Each triangle's centroid chooses a bucket. Triangle index records are spooled to temporary files. The writer drains a bucket in bounded batches, remaps the vertex indices, copies the referenced attributes and computes new position bounds. Images and material descriptions are shared by the output tiles. The source remains available throughout the conversion.

The baker implements the region-based transport design.[^regions] It reads the catalogue and tile headers to build its placement hierarchy and [light transport regions](/algorithms/kart-boundary-light.md). A cache miss evicts least recently used tiles until there is capacity for the candidate. A write lock serialises misses and a read lock pins a loaded mesh during intersection. A texture stays decoded while a resident tile references it. Each tile builds its triangle hierarchy when loaded. Vertex differences and triangle edge tests use double precision before the intersection is converted to the field's 32-bit representation.

# Invariants

Each tile fits both the spatial job budget and the resident triangle budget. Tile root translations are applied to placements so narrow-phase intersections run in tile coordinates. The baker records a missing or invalid page as a failure and discards the staged field. Source headers and buffers must describe the same immutable geometry. The cache limit counts triangles. Attributes, textures, placement hierarchies, temporary decode buffers and allocator overhead also contribute to process memory.

# Cost

The synthetic surface contains 2,048 tiles of 524,288 triangles each. Its 1,073,741,824 triangles belong to one model, placed once. The tiles share an index pattern and store their own vertex heights. The external glTF files contain approximately 6.0 GiB of vertex positions. CPU measurements on two camera cubes near opposite ends of the surface used two samples per spatial axis and eight per angular axis on each face.

| Address space limit | Triangle cache limit | Tile loads / evictions | Process peak RSS | End-to-end time |
| --- | ---: | ---: | ---: | ---: |
| 1 GiB | 4,194,304 | 51 / 43 | 614 MiB | 35.2 s |
| 2 GiB | 16,777,216 | 25 / 0 | 1,491 MiB | 16.3 s |

The source generator took 22.7 s in a separate run. Counts and times depend on ray order and concurrent work. These views access a subset of the model. This is a bound on work for the measured views. Complete coverage, high angular resolution and scenes with heavy spatial overlap have different costs.

A second surface contained 2,147,483,648 distinct triangles in 4,096 tiles (128 columns, 32 rows, 512 quads per tile side). Five camera cells at (4,0,4), (508,0,252), (1020,0,508), (1532,0,128) and (2036,0,500) used two spatial positions and six angular samples per axis. With a 1.5 GiB address-space limit and 8,388,608 cached triangles, the bake took 56.7 s and peaked at 1.09 GiB RSS. It performed 86 tile loads and 70 evictions. Direct grid intersections agreed on all 4,320 visibility outcomes, including 1,539 terrain hits. Maximum depth error was 0.00000190 m. Generating this surface took 81.2 s separately. Other work ran on the same machine during these measurements.

Adding two independently moving spectator meshes by the first of those five cubes exercises paging and pose decisions together. With a 4,194,304-triangle cache, a 1.5 GiB process address-space limit and two malloc arenas, building the five fields took 168.5 s at 674.2 MiB peak RSS, with 240 tile loads in total. Other builds and software rendering were running concurrently. Seven of the 864 light samples in the first cube change with pose. The other four cubes store only a twelve-byte decision header each, and all 24 of their faces match the earlier terrain-only bake byte for byte. An initial run with an 8,388,608-triangle cache and the allocator's default arena count exhausted the same address-space limit.

Combining the 1,073,741,824-triangle surface with the complete 96-person stand used 212 static geometry regions and 32 moving sections. The surface was translated by (−16, 5.95, −16) metres relative to the stand. The same camera cube as the stand test, with three positions and 48 directions per axis, required 124,416 stored direction/position samples. Wall time was 214.1 s including initialisation at 2.12 GiB peak RSS. Its 16,777,216-triangle cache made 413 tile loads and 381 evictions. The baker evaluated 149,388 sample paths including alternative poses, and stored decisions for 9,300 changed samples in 717,612 bytes. A separate bake with all 96 seated figures placed directly in the static hierarchy took 40.7 s (63 loads). All six faces of the seated base matched byte for byte. Finding the first moving occluder before tracing static geometry reduced loads to 359 and end-to-end time to 175.0 s. The six base faces still matched. Of 9,300 changing samples, 69 had a different tree structure. Exhaustively checking their local pose combinations confirmed equivalent light and depth for every group mask. These timings include concurrent work on the same machine. This measures one view of a synthetically tessellated terrain under a static sky. Geometry in other parts of the course may have very different visibility and cache reuse.

### Building smaller tile hierarchies

A demand-loaded tile builds one BVH leaf per 16 consecutive triangles by default. The leaf stores their enclosing box. A ray reaching the box tests every triangle in that leaf against the current closest distance. The camera-clearance test likewise checks the constituent triangles. Vertices, material cutouts, triangle intersection and shading keep their original precision. `--tile-leaf-triangles 1` requests a triangle per leaf. Resident meshes retain that layout. On a shared edge, equally distant triangles in the same mesh fragment resolve to the lower triangle index. The box traversal leaves a small allowance for rounding, while the surface tests enforce the actual distance limit.

On the billion-triangle terrain with 32 moving sections, one triangle per leaf took 199.6 s and 2.22 GiB RSS. Sixteen per leaf took 28.7 s and 588 MiB at the same 16,777,216-triangle cache budget. The two runs produced identical face data and pose trees for all 124,416 samples. The independent seated-geometry control also matched all six faces. Introducing deterministic edge ownership changed colour on 64 samples relative to the older arbitrary tie order, with identical visibility and depth throughout. The separate terrain oracle still agreed on all 3,072 intersections to within 0.00000190 m, and all six starting-cube faces of the tiled Pinewood forest agreed with the resident source.

### A detailed camera cube with 2.15 billion triangles and a moving stand

On 29 November 2026 the same i5-1335U baked the 96-person stand against 2,147,483,648 distinct terrain triangles in 4,096 glTF tiles. The 436 static regions distributed the work. One 0.5 m camera cube sampled three positions and 192 directions on each axis. Its 1,990,656 texels required 2,512,935 complete path evaluations across the 32 independently moving sections. End-to-end CPU bake time was 321.3 s at 1.16 GiB peak RSS. Generating the tiled source took a separate 49.1 s. A 33,554,432-triangle cache with 16 triangles per leaf performed 3,878 loads and 3,814 evictions.

An independent static bake placed all 96 seated meshes directly into the geometry. That run took 120.6 s, and its six complete face files matched the seated base byte for byte. The six seated faces use 16,035,936 bytes on disk. Only 149,062 texels need pose decisions, stored in another 11,500,020 bytes. Together these occupy 26.26 MiB. The decoded page uses nine RGBA32F layers, or 45.56 MiB. An offscreen 132-frame Pinewood race loaded this page on SwiftShader. The 32-bit pose mask changed 45 times, reached all sections raised, and returned to all seated. The game selects the pose of every section from that resident page. The cube covers a viewpoint next to the stand, and the 315-cube lap measurements use lower angular resolution.

To reproduce the geometry, use `tiled_surface NEW_TERRAIN_DIRECTORY 128 32 512` and the [stand exporter](/algorithms/kart-spectator-poses.md). In a common asset directory, reference the stand's `step.gltf` and add `terrain/surface.tiles.json` to the stand chunk with one placement `[-16,5.95,-16,0,0,0,1,1]`. The bake used cell minimum `0.75,1.15,-0.25`, a 16,000,000-triangle job budget, `--cache-triangles 33554432` and the exporter's `--zone-groups` list. The process used two malloc arenas and a 4 GiB address-space limit.

# Failure modes

Decoding a recently evicted tile rebuilds its acceleration structure. Broad overlapping crowns can force nearly all variants into use from one camera position. Small triangles near a shared edge can lose a hit when the triangle predicates use single precision. A regression exercises a ray that reaches a tile corner from over 9 m away. The packer accepts indexed, dense triangle primitives with float3 positions, external buffers and external material images. Each scene root is one mesh variant as in the Pinewood source. Rigged animation, embedded images and sparse accessors need another input path.

# Alternatives

The existing resident path builds each source hierarchy once. It is useful when a small number of repeated variants provides most of the visible geometry.

# Oracle

All twelve face files from the two cache sizes matched byte for byte. An independent intersection check visits candidate squares in the surface's two-centimetre height interval, constructs the two triangles of each square from its grid coordinates, and intersects in double precision without reading the glTF, the tile bounds or the acceleration hierarchy. On all 3,072 primary rays it found 906 surface hits, zero disagreements on visibility and a maximum depth difference of 0.00000190 m. A separate integration test compares all colour and depth values on two coloured meshes and forces eviction and a missing tile.

The three original Pinewood glTF files exported 108 tiles with a 500,000-triangle limit in 27.0 s at 81.4 MiB peak RSS. The starting cube at two positions and sixteen angular samples per axis produced six identical faces with original and tiled inputs. The resident run took 48.7 s and the tiled run 42.7 s, excluding conversion. Both runs accessed all seven variants. A 32-million-triangle cache kept the 25,237,402 referenced unique triangles resident, illustrating why the model and view matter.

# Reuse

`kart-light-bake --tile-model INPUT.gltf NEW_DIR 500000` writes `NEW_DIR/model.tiles.json`. Use that relative catalogue path in the chunk's model entry. Its version is 1 and its `variants` array holds an array of relative tile filenames for each original variant. A run can mix resident glTF models with tiled models.

The following reproduces the large surface and its independent check from the workspace root. Set the process memory limit separately when measuring it.

```sh
cargo build --release -p osage-kart-boundary-light --features bake --bin kart-light-bake --example tiled_surface
target/release/examples/tiled_surface /tmp/surface 64 32 512
printf '%s\n' '[[4,0,4],[1012,0,500]]' > /tmp/two-cubes.json
target/release/kart-light-bake /tmp/surface /tmp/surface /tmp/field @/tmp/two-cubes.json 2 2 8 16000000 1,-0.4,1 --atlas-only --cache-triangles 4194304
target/release/examples/tiled_surface --check /tmp/field 64 32 512
```


[^regions]: [Regions and the light between them](https://github.com/smichea/osage/blob/main/design/05-regions-and-light.md).
