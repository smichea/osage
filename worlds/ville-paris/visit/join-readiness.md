<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Authenticated walking readiness at Bir-Hakeim

The S5 streaming target starts at join. This probe starts its clock on the ordinary page's trusted form submission and exercises one named player on the mapped bridge. The local region uses its fixed walking clock. A new headless Chromium process opens each visit. The two visits for one transport share an HTTP disk cache and have separate browser profiles. Each transport starts with its own empty cache. [Streaming targets](../../../design/07-city-scale-quality.md) · [Normal page](route/client.js)

## What a visit certifies

- **Supported frame.** The active controlled actor's predicted foot reports a grounded Rapier contact with `collider/road`. The camera eye coincides with that foot plus 1.65 m. Its foot agrees within 5 cm with the regional position immediately before walking. The original renderer returns with submitted triangles and a finite camera projection. A WebGL2 pixel-pack buffer and fence read a sample of the rendered pixels asynchronously and require multiple colours.
- **Walking input.** CDP sends a trusted W keydown to the focused canvas after observing the supported frame. The normal predictor appends its first forward command. The probe finds its sequence in an actual WebSocket send or WebTransport datagram. The region logs its own substep and horizontal displacement. The page receives a matching cumulative acknowledgement and pose. A second frame independently checks that the camera still follows the same grounded actor after the acknowledgement.
- **Detailed frame.** The same renderer submits primitives belonging to the visible district GLB, identified by its georeferenced scene root. Its pixels pass the same check. The page has verified the visual file against the route's scene digest. The probe independently hashes the actual browser response for the manifest, route, contact mesh, door and visual GLB.
- **Cache and bytes.** Each of those five objects must come from the origin in the cold process and from Chromium disk cache in the returning process, with zero encoded transfer bytes for each warm object. Access logs independently corroborate the five origin counts. Other resources may still be in flight or need a second GET on the warm join. HTTP (including page code), WebSocket and WebTransport have separate bidirectional Linux queue counters. Sampling either side of submission and each milestone bounds transferred bytes, including partial objects, headers and retransmissions. Browser/host round trips bound the conversion to the regional log clock. All milestones and per-lane bounds are in the receipt.

The observer installed before navigation has no browser imports. Three.js, Rapier and the route's static modules load as usual before the form is visible. The hook on the already loaded predictor reuses that same module URL. The probe checks that installing it caused zero further module requests, and checks the full network trace for SDK, shared-session and content requests before submission. The client Hello starts after submission. Timings exclude navigation to the form and typing the credential. The application origin sends scripts with `Cache-Control: no-store`. The immutable content cache can therefore shorten only part of a returning join. [Page probe](route/check-join-readiness.mjs) · [Host](../serve-visit.py)

## Recorded software visits

On 12 December 2026 Chromium 155.0.8059.84 on Arch Linux used SwiftShader with a 574 × 275 drawing buffer on a shared development host. There was one final visit per cell. The first supported frame exceeded the 5 s cold or 2 s warm target on all four observations. Each supported frame showed the interim road mesh, with 43–47 sampled colours. The first detailed frame submitted 82 draws from the 2,580,044-byte district GLB and produced 122–130 sampled colours.

The first SDK request started 0.19–0.26 s after submission in these four traces. The client sent its Hello at 3.40–3.78 s and first requested the content manifest at 3.67–5.40 s. On each visit the page host recorded 75 distinct successful SDK or Protobuf module GETs (9 SDK and 66 Protobuf), including both warm visits. Even the earliest Hello came after the 2 s warm target. The next comparison should serve the same module graph as a bundle and measure submission → Hello, Hello → manifest and manifest → first supported frame separately. The intervals include connection setup and work on the client, so the request count alone cannot predict the saving.

| Transport / disk cache | Supported frame (s) | First moving offer (s) | Region applies (s) | ACK at page (s) | Supported frame after ACK (s) | Detailed frame (s) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| WebSocket cold | 11.309 | 11.476 | 11.558–11.562 | 11.736 | 11.874 | 15.716 |
| WebSocket warm | 8.877 | 10.262 | 10.381–10.385 | 10.809 | 10.987 | 12.014 |
| WebTransport cold | 12.106 | 12.377 | 12.429–12.433 | 12.681 | 12.960 | 17.360 |
| WebTransport warm | 10.035 | 10.717 | 10.782–10.786 | 11.656 | 11.736 | 15.277 |

| Transport / disk cache | Bidirectional bytes from submit to first moving offer | Offer payload bytes¹ | Moving sequence / ACK | Origin GETs for the five checked objects | All immutable origin HTTP 200s through shutdown |
| --- | ---: | ---: | --- | ---: | ---: |
| WebSocket cold | 8,250,054–8,254,338 | 148 | 15 / 16 | 5 | 32 |
| WebSocket warm | 6,878,722–7,080,916 | 174 | 34 / 34 | 0 | 9 |
| WebTransport cold | 8,358,475–8,520,130 | 160 | 13 / 14 | 5 | 33 |
| WebTransport warm | 3,681,412–3,686,388 | 129 | 17 / 18 | 0 | 14 |

¹ Bytes in the browser transport write containing that command. The offer can repeat pending substeps. The byte ranges in the previous column sum all three S5 queues, including concurrent district traffic. The five verified objects accounted for 3,127,406 encoded HTTP response bytes per cold visit and zero per warm visit. Other immutable objects include models and textures for district characters. The first SDK module request began 190–258 ms after submission.

The recorded receipt is `bench/out/agent-roadmap/grenelle-join-readiness-v5/receipt.json`, SHA-256 `323a193258c31c2f87bcbd919e18f49c487cc8e2239f38d223e24ce3cd9b1d39`. Its region log has SHA-256 `0375bd475d3142aef8119ba5d356c69db0a9e57708464286db480ddba8037e93`. All four visits used regional binary SHA-256 `f40c8e5464e7fc5846d9eca716840f2dfebfecf1f6d4183b253a462ae8db998a`. Replaying the four raw browser observations against the saved regional trace and queue samples reproduced their times and byte bounds. Changing the controlled surface, acknowledged position or principal caused each replay to fail.

Frame times use the return from the original Three.js draw. The receipt also records asynchronous pixel-readback completion. The input gap includes CDP polling, focus and dispatch. The first supported frame can precede a validated input. The first post-acknowledgement frame includes the return trip. A visible district draw proves detail from the local GLB. Citywide skyline coverage, visible-pixel coverage for every distant object, physical scanout, ordinary-link refinement deadlines, release p95 and reference hardware remain open.

## Reproduction

Use a Linux checkout with built SDK/modules, Chromium, the Paris fixed-walk server, the development credential issuer and the existing Grenelle content store. The runner starts one browser at a time inside a disposable unprivileged network namespace. It applies the S5 queues to both directions of page/content HTTP, WebSocket and WebTransport, with 40 ± 10 ms one-way delay, a 20 Mbit/s HTTP cap and 2% packet loss on QUIC. The two-second cut is disabled. The seed is 42. The four visits run in WS cold/warm then WT cold/warm order. [Runner](route/check-join-readiness.py) · [S5 queues](route/check-s5.py)

```sh
built=/path/to/built/osage
bench="$built/bench/out/agent-roadmap"
digest=2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432
python3 worlds/ville-paris/visit/route/check-join-readiness.py "$built" \
  "$bench/grenelle-door-acoustics/store/manifests/$digest.json" \
  "$bench/grenelle-admission-hint/paris-server-final" \
  "$built/target/debug/osage-dev-credential" "$bench/new-join-run"
```

The output directory must be new. It retains browser observations, byte-counter time series, page and asset logs, the region log and a combined receipt with SHA-256 identities for the inputs and probes. The `complete` flag becomes true only when all four visits pass.
