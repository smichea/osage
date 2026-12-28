---
type: Algorithm
title: Terrain raster blocks
description: Stage sparse sample blocks and reconstruct one mesh page with its neighbours.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_terrain.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, geometry, terrain]
sources:
  - id: mesh
    title: Terrain cooker
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_terrain.py
  - id: oracle
    title: Terrain comparisons
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/test_city_terrain.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T18:32:56Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [catalogue join](paris-terrain-seams.md) needs complete sample neighbourhoods. Holding every height, quad and vertex in Python collections makes the full mosaic expensive.

# Idea

Stage the merged heights on disk. A mesh page needs only local heights and a border of adjacent samples for its [normal corrections](paris-terrain-normals.md).

# Method

Partition the common pixel lattice into 162 by 162 blocks. Assign each occupied block the next free offset in one temporary file. Decode each verified image once. Update intersecting blocks in canonical input order. Each cell has a tag for absent, NoData, integer or floating point and an eight-byte value. This preserves first-writer numeric representation and exact overlap checks[^mesh].

For each possible 81 m owner, load a 167 by 167 sample window. A quad owned at the last column can use the next column of vertices. Those vertices need incident quads stretching one further column. Include the same border southward, one predecessor to the west and north, and rounding slack. Group complete quads by the original owner calculation and emit only the current owner's page. Adjacent groups contribute to shared vertex detection.

# Invariants

Only the ingestion pass counts unique pixels, invalid pixels and matching duplicates. The local window includes every quad incident on an emitted vertex, including diagonal neighbours. Missing pixels never create faces. Page order, elevation types, shared normals and directory digests match the reference.

# Cost

Scratch space is 236,196 bytes per occupied block, independent of gaps. Memory includes input metadata, the largest raster and its encoded bytes, block offsets, page descriptors and a bounded mesh neighbourhood. Repeated reads of overlapping windows and block writes cost time.

# Failure modes

A nearly empty block costs the same space as a dense one. Ensure free space in the output filesystem, including for overlapping inputs. The temporary file closes on exceptions. A filesystem backed by RAM can still consume memory. The final directory is written only after all pages succeed.

# Alternatives

D-575 retains the in-memory D-574 reference for comparison. Separate mesh runs omit connecting faces. Computing normals without the border can yield different lighting at seams.

# Oracle

Run `python3 -m unittest test_city_terrain` with Pillow and the Grenelle plan. The fixtures[^oracle] compare the directory digest for integer and floating-point heights, negative page coordinates, sparse gaps, holes, overlap and a four-way junction.

To repeat the Linux measurement from `worlds/ville-paris`, use an empty working directory in `$OUT` and run the following with Pillow available.

```sh
python3 - "$OUT" <<'PY'
from test_city_terrain import catalogue_piece, terrain, Path
import subprocess, sys
root = Path(sys.argv[1])
plan, receipt = catalogue_piece(root/"input", 0, 0, size=648, hole=(166,166))
file = root/"plan.json"
file.write_bytes(terrain.encode(plan))
for memory in (False, True, True, False, False, True):
    args = [sys.executable, "city_terrain.py", file, receipt, root/"run"]
    if memory:
        args.append("--in-memory")
    subprocess.run([sys.executable, "-c", """
import json, resource, subprocess, sys, time
start = time.monotonic()
report = json.loads(subprocess.check_output(sys.argv[1:]))
print(sys.argv[-1], report["manifest"], time.monotonic()-start,
      resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss)
""", *args], check=True)
PY
```

Three runs per mode including CLI page verification produced identical directory digests. Peak RSS ranged from 220,240 to 220,752 KiB in memory and 64,088 to 64,836 KiB with blocks. Medians were 220,280 and 64,340 KiB. Sixteen blocks took 3,779,136 temporary bytes. Wall times ranged from 12.03 to 17.82 s and 11.86 to 14.02 s respectively on a shared machine. These overlapping ranges establish no speed advantage. A separate cook-only pair took 9.06 and 9.97 s respectively.

# Reuse

Use the default [terrain cooker](../modules/paris-terrain.md) for multi-tile input batches.

[^mesh]: Both paths reuse the same page writer and source checks.
[^oracle]: The unit tests build synthetic georeferenced inputs without a provider request.
