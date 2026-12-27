<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# GNM-1 static export oracle

First slice of [GNM-1](../../design/gnm-human-programme.md). No weights are committed or fetched. The responsible person must approve the exact archive, licence, digest and source axis convention before a real run. In a Python 3.12+ environment with the pinned upstream GNM Shape NumPy backend installed:

    python tools/gnm/gnm_static_glb.py local-body.npz neutral.glb --sha256 APPROVED_DIGEST --source-up y

Use the verified source axis (y or z), not an assumption. Output is a neutral static mesh with area-weighted normals, indexed triangles and archive provenance. It is not a rigged avatar. No UVs, textures, morph targets, skin, animation or material segmentation yet. Verify orientation, height, face winding, glTF validation and loading in both clients before promoting the result. Synthetic buffer-layout oracle (no third-party dependencies):

    python -m unittest discover -s tools/gnm -p 'test_*.py'

Upstream API: https://github.com/google/GNM/blob/main/gnm/shape/README_BODY.md
