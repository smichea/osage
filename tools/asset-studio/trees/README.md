<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Tree workshop

This browser experiment tests the reusable geometry, bark, history projection
and GLB exporter in osage-procedural. The five source assets supply the
species rules. No scan or texture file is needed to draw a specimen.
The UI is in French. It requires WebGL 2 and runs entirely on the client.

## Reproduce

From the repository root with the locked npm dependencies installed, run

```sh
node --test crates/osage-procedural/web/bark.test.mjs assets/procedural/trees/web/*.test.mjs tools/asset-studio/trees/glb.test.mjs
node tools/asset-studio/trees/build.mjs
xdg-open "$PWD/bench/out/asset-studio/arbres-osage.html"
```

The build produces a self-contained HTML page. The source UI imports
Three.js, OrbitControls and GLTFExporter from the locked Three package.
The bundle carries the Three licence. The engine sources and assets carry
their individual SPDX licences.

The default subject is a silver birch with seed 1253. Use **Tronc** for a
dated wound in the bark. The three views use the same event list and query
different years. The **Feuille** view is a high-detail specimen of one blade
or needle. Camera controls affect the preview only.

* **JSON** retains the versioned workshop recipe, including the preview
  settings and the example event. **Ouvrir** reads only this recipe format.
* **GLB** exports the complete current tree in metres, including its
  bark maps and canopy, even while the preview shows only a leaf or wood.
  **Compact** requires EXT_mesh_gpu_instancing and uses per-instance tint.
  **Sans extension** writes individual triangles for readers without
  instancing support. Start with **Léger** for this larger export.
* The generated model has no wind, collisions, growth schedule or runtime
  attachment addresses. The wound is a visual approximation on a fixed
  stem. The closure interval is an illustrative parameter.

See the [engine card](../../../knowledge/algorithms/tree-assembly.md)
and [GLB comparison](../../../research/trees-glb.md).
