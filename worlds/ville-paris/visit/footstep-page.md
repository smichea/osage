<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Measuring footsteps on the Grenelle visit

The ordinary route page plays one footfall for every 0.75 m of grounded, commanded horizontal travel. The browser trial joins through WebSocket, clicks **Son des pas** using a trusted mouse event, and moves with the W key on the ordinary canvas. Run it once for each predictor. Each invocation creates a separate loopback namespace, an authenticated Paris visit with a real ledger, and a Chromium profile using SwiftShader and software audio.

```sh
built=../osage
bench="$built/bench/out/agent-roadmap"
server="$bench/grenelle-bollard-browser-scope/paris-server-shared"
manifest="$bench/s6-courtyard-pedestrians/dressed/manifests/ecd13b190dbf48730345e70a6d575c9355176815a7dc5cfb8e0c36b3d5e39b00.json"
for mode in main worker; do
  python3 worlds/ville-paris/check-footstep-page.py "$built" "$server" "$manifest" \
    "$bench/grenelle-footsteps/$mode-trial" --mode "$mode"
done
```

The first walk covers at least 7.5 m, stops, then resumes. Authoritative applied walk poses supply the odometer and prove that both horizontal coordinates remain fixed during the stop. Chromium records every two-channel output block of the actual production voice through a parallel Web Audio connection. Its silent tap leaves the production node connected to the original destination. The tap checks that the stereo channels agree and saves one channel as continuous 48 kHz float32 WAV, including the idle intervals. The analysis finds attacks from PCM amplitude alone, then matches each attack to one physical step and one voice receipt. It also compares consecutive PCM attack intervals to the corresponding movement-event intervals, excluding the interval that crosses the deliberate stop. An ID repeated in one generation, a timestamp absent from the PCM, dropped capture blocks, a stroke during idle, or a stride shared between documents fails the trial.

For the main predictor the probe observes the return from the normal grounded movement accumulator. For the worker it uses a CDP binding on the sending worker's actual MessagePort. That binding copies the ID, speed, generation and movement timestamp before the original postMessage. The recorder requires the worker's own input port to drive the synthesis, without a strike submitted by the UI thread. A second navigation opens a fresh document, context, actor and session. The first partial stride must remain silent, then its continuation must deliver exactly one audible attack.

Each run writes `receipt.json`, per-document movement and event traces, `fresh.wav`, `rejoined.wav` and hashes of the delivered JS and Wasm bytes. `eventToPcmMs` maps the first independently detected sample to the graph clock. `eventToSoftwareOutputMs` uses Chromium's `AudioContext.getOutputTimestamp()` mapping to its software output timeline. Browser scheduling, buffering and timestamp quantisation affect these measurements. They do not measure propagation to a physical speaker or listener.

## Mapped receipts

Chromium 155.0.8059.84 ran both modes against manifest `ecd13b190dbf48730345e70a6d575c9355176815a7dc5cfb8e0c36b3d5e39b00` and Paris server `810211ce4b7e7c82f82198c3da43f358d902d9c413578f41332612b9e60dd23d`. The served client was `029e60a9f428531da7816db2bd93cd4bf2648c84be1b9e18227adf6daa128533`, the worker bundle `6933da9189d18eb3946b0be14372e6b329ee4e4f69ac1f554bffdb7ae10ab054` and the sound Wasm `0e65d2da9f14f176b1772ebcd2de7d102a2170b8ffdb454d805c8f9fe9b4dc46`. Both fresh sessions used actor 1035 and their second documents used actor 1036 in a new session.

| Predictor | First halt / PCM attacks | After resume / total attacks | Fresh document partial, then total / attacks | Threshold to software output, first walk + resume (p50 / p95) |
|---|---:|---:|---:|---:|
| Main | 7.699 m / 10 | 10.009 m / 13 | 0.350 m, then 0.980 m / 0, then 1 | 35.2 / 40.3 ms |
| Worker | 7.629 m / 10 | 9.939 m / 13 | 0.233 m, then 0.910 m / 0, then 1 | 39.1 / 42.0 ms |

The first stop lasted 1.053 s on each audio graph, with constant region coordinates and silent samples throughout. Each worker receipt's first nonzero sample was exactly one frame after worklet admission (0.021 ms). The worker's callback-based graph-time estimate ranged from −6.5 to +2.4 ms because the UI samples a quantised, buffered graph clock. The software output timeline is the comparator in the table. Raw receipts and WAVs are under `bench/out/agent-roadmap/grenelle-footsteps/{main-direct-1,worker-direct-1}`.

An earlier fixture started walking while the GLB still loaded. With the previous worker→page→worklet route, the first eight commands waited 638–4,333 ms for the UI, then entered the graph within 72 ms. The 13 correctly spaced movement events yielded only five separable PCM envelopes (`worker-2/fresh.json` and `worker-2/fresh.wav`). That observation prompted the direct worker-to-worklet route.

## Reconnecting inside the same document

Add `--reconnect` to each invocation to destroy the admitted loopback TCP tuple after a partial stride. The route reconnects as the same principal: session 1 becomes session 2, and actor 1035 becomes 1036. The button stays active in the original document and the same single audio context. In the main predictor the first actor covered 0.443 m and the new actor covered 0.560 m in silence. Only the new actor's own 0.767 m crossing triggered a PCM onset. The worker recorded separate silent fragments of 0.397 and 0.513 m, then one onset bracketed by worker positions at 0.741 and 0.764 m. Each complete WAV had exactly one audible attack. The measured sockets, poses, thresholds and PCM are in `grenelle-footsteps/reconnect-{main,worker}-direct`.

The mapped roadway, quay and limestone crossing has a separate [material and waveform trial](footstep-materials.md).

## Browser follow-up after the shoe-contact synthesis change

Chromium 155.0.8059.84 ran the ordinary start, walk, stop and resume route against server SHA-256 `f40c8e5464e7fc5846d9eca716840f2dfebfecf1f6d4183b253a462ae8db998a` and manifest `2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432`. The updated button accepted a trusted click and stayed pressed after activation. Both predictor modes produced 10 attacks by the first stop at 7.65–7.72 m, then 13 total attacks by 9.94–9.99 m. The fresh document's partial 0.23–0.33 m stride remained silent and its resumed crossing produced one attack. PCM attack counts matched all movement events and render receipts; the pause had no audio and fixed coordinates.

| Predictor | Event to software-output delay (p50 / p95) | PCM interval (p50, range) | Simulated travel interval (range) | Real event interval minus simulated interval (range) | PCM minus movement-event interval (range) |
|---|---:|---:|---:|---:|---:|
| Main | 36.9 / 39.8 ms | 541 / 491–571 ms | 535–588 ms | −51 to +37 ms | −7.8 to +8.1 ms |
| Worker | 37.1 / 40.6 ms | 531 / 531–552 ms | 532–550 ms | −3.9 to +4.5 ms | −5.4 to +4.0 ms |

Intervals crossing the intentional stop are excluded. Simulated travel interval is the observed distance between consecutive movement crossings divided by their movement speed; movement-event interval is elapsed wall time. The main run therefore showed up to 51 ms less wall time than the estimated simulated travel interval, while the worker stayed within about 5 ms. The oracle checks PCM interval alignment to actual movement-event intervals (±35 ms), not a machine-independent cadence limit. A valid prior worker receipt was replayed offline against this assertion and passed with at most 5.5 ms difference. A later worker recapture had a missing audio-tap block and failed the unchanged continuity assertion; it is excluded from these results, not counted as a pass. Software-output delay uses Chromium's output timestamp mapping and is not a physical speaker measurement. No attack was missing, bunched after a stall, or deferred into a startup burst in the valid runs.

A second authenticated browser exercised the remote-player worklet while the listener stood still: 2.366 m of authoritative walker travel yielded three remote worklet receipts and three independent PCM attacks, with no capture errors and zero listener drift. This confirms the local tap and the separate remote-footsteps tap can coexist in the ordinary visit. The browser-only captures do not characterize physical speakers or GPU hardware. Receipts, WAVs and delivered-source hashes are under `../osage/bench/out/agent-roadmap/grenelle-footsteps-v2/browser-{main,worker,remote-worklet}`.
