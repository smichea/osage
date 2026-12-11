<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Serving the mapped Grenelle visual pages

Publish the output directory of the native v4 cooker. The tool writes checked objects first and prints the immutable index filename last. Serve the output as one HTTP directory. With a separate content origin, allow the viewer origin to read these objects with CORS. Relative object names resolve against the index URL. A secure context or loopback origin supplies the Web Crypto digest verifier.

```sh
python3 worlds/ville-paris/publish-visual-pages.py "$NATIVE_PAGES" "$HTTP_PAGES"
node worlds/ville-paris/visit/route/check-visual-pages.mjs "$HTTP_PAGES/$INDEX" node_modules/three
```

`openVisualPages(indexURL, {signal})` verifies the index against its URL and returns the native index and four methods. The caller checks `index.source_sha256` against its expected source GLB. Await `loadParent({signal})` or `loadTile(tile, {signal})` for a Three.js group. Pass the tile object from `index.tiles`. Coarse children are ordered by native placement. Once the fine geometry is ready, its corresponding coarse range starts at `tile.parent_first` and spans `tile.parent_count` children. Demotion can restore that range before calling `release(fineGroup)`. Calling `dispose()` cancels outstanding reads and releases every remaining group. A caller can abort one load while a second subscriber continues to receive the same checked HTTP body. Each parse owns its Three.js resources and object URLs. [Page reader](route/visual-pages.js)

The mapped cook uses local OVP1 meshes, a single externally pinned PNG, and an OVC2 coarse model. The publisher re-encodes that model as OVC1 on the existing native GLB, increasing compressed size from 139,621 to 222,762 bytes. The decoded 1,456,220 bytes agree exactly. Cooking directly with `--coarse-storage ovc1` keeps the original index and parent bytes. The reader restores a missing `extensionsUsed` declaration for native materials that specify `KHR_materials_unlit` before passing them to GLTFLoader. The shader selection then follows the material and the published files keep their hashes. Districts with external model variants require an additional model decoder. The browser profile here covers the local mesh placements in mapped Grenelle.

## Chromium check

For source `c5c5819ad581a1e8431bdaaf2494a391b9c80e528d298e093e5891955769c237`, the published index is `a645f618b64d244d2feaa90550b3659eb1d3d491535a35e37399b7fb3e4fdc70.json` (108,783 bytes). The oracle loads all 290 fine pages, 402 placements, 17,059 triangles and the shared PNG through HTTP. It checks every fine triangle count and source owner against its coarse placement range among 379 parent placements. Every min/max XYZ coordinate computed from decoded vertices equals the index coordinate rounded to float32. The largest difference from unrounded cooker bounds was 0.243 mm. The oracle also corrupts one body, cancels one of two concurrent reads, verifies disposal and checks that the shared HTTP read completes once. [Chromium oracle](route/check-visual-pages.mjs)

| Visible set | Fine pages | Fine mesh bytes | Fine triangles | Cold visual body bytes |
| --- | ---: | ---: | ---: | ---: |
| Bridge | 6 | 156,613 | 10,035 | 1,340,503 |
| Roof | 6 | 104,936 | 6,482 | 1,288,826 |
| Pair, distinct content | 10 | 184,496 | 11,494 | 1,368,386 |

Cold visual body bytes include the index, the coarse parent and one 852,345-byte PNG shared by both selections. The full fine mesh payload occupies 413,312 bytes. Fetching, inflating, parsing, checking and releasing every fine page sequentially in headless Chromium took about 6 seconds on loopback during the recorded run. The oracle uses no renderer and measures neither interactive frame time nor transfer on a remote network.
