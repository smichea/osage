<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->
# GNM-1 static export oracle

First slice of [GNM-1](../../design/gnm-human-programme.md). No weights are committed or fetched. The responsible person must approve the exact archive, licence, digest and source axis convention before a real run. In a Python 3.12+ environment with the pinned upstream GNM Shape NumPy backend installed:

    python tools/gnm/gnm_static_glb.py local-body.npz neutral.glb --sha256 APPROVED_DIGEST --source-up y

Use the verified source axis (y or z), not an assumption. Output is a neutral static mesh with area-weighted normals, indexed triangles and archive provenance. It is not a rigged avatar. No UVs, textures, morph targets, skin, animation or material segmentation yet. Verify orientation, height, face winding, glTF validation and loading in both clients before promoting the result. Synthetic buffer-layout oracle (no third-party dependencies):

    python -m unittest discover -s tools/gnm -p 'test_*.py'

Upstream API: https://github.com/google/GNM/blob/main/gnm/shape/README_BODY.md

## Approved reference (28 December 2026)

Body v4.0, Apache-2.0, SHA-256 `262c7a3ff1a3b28926b3b251324a58c465eace7a8d1950c9da28f41db3556353`. The asset manifest records the official source. The upstream implementation is pinned to `69a73d4e70c0daacdb2af9e71cc8e52260868781`. The dedicated [qualification workflow](../../.github/workflows/gnm.yml) downloads and verifies only this asset, runs the synthetic oracle and generates the real neutral GLB and receipt. Automatic up-axis inference checks the documented upright height and ground position; facing direction and renderer parity still require inspection. The qualification is not a full glTF validator or a rig test. Local download was blocked by network DNS; CI results remain to be checked.
