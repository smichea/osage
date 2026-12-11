<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Hearing the change from the Grenelle road to courtyard paving

The ordinary visitor walks from the mapped spawn to the end of the bridge. Seven metres before the quay junction the probe enables **Son des pas** and records the next outward and return legs. The route crosses the authored tarmac, a short quay strip, and the limestone approach to the courtyard. The quay has no authored acoustic material and uses the asphalt fallback. The visitor stops on the paving, then crosses both boundaries in reverse. The exercise uses Chromium's normal page, real key input and authenticated region poses. The turning point lies 6.5 m along the courtyard approach.

```sh
built=../osage
bench="$built/bench/out/agent-roadmap"
server="$bench/grenelle-bollard-browser-scope/paris-server-shared"
store="$bench/grenelle-footstep-materials/dressed"
manifest="$store/manifests/d5a57cb274a5d18ca8a1fe611bbdcb57329c36cda3b9f68c4ff6d559eb0ea452.json"
for mode in main worker; do
  python3 worlds/ville-paris/check-footstep-page.py "$built" "$server" "$manifest" \
    "$bench/grenelle-footstep-materials/$mode-trial" --mode "$mode" --materials
done
```

For each 0.75 m crossing, the oracle records the foot position, actual Rapier support and walking speed at that substep. The worker probe samples those variables with a non-pausing CDP conditional breakpoint at the actual strike, then observes its outgoing MessagePort. The worker script is served unchanged. An independent vertical intersection checks the foot against a triangle of the reported support in the hashed contact recipe, including elevation. The recipe supplies the expected acoustic material.

A parallel tap records the actual stereo worklet output and checks channel agreement. The oracle detects separate attacks in this continuous PCM independently of the messages. For every strike it runs both timbres against a separate instance of the served Wasm, reusing the exact ID and speed. It compares the first 16,384 PCM samples (341.33 ms, including the delayed sole) at the independently verified attack and requires a sample-exact match with the expected voice and measurable disagreement with the opposite voice. Both output channels are covered by their equality check. The silent stop and sequential IDs guard against extra steps at a boundary. The WAV, positions, support triangle indices, contact and Wasm hashes, RMS errors against the other material and per-stride PCM hashes are retained with the receipt.

To exercise old content, pass the original populated `ecd13b190dbf48730345e70a6d575c9355176815a7dc5cfb8e0c36b3d5e39b00` manifest from `s6-courtyard-pedestrians/dressed` to the same command. Its unannotated roadway, quay and court keep the original voice while travelling over the same mapped surfaces.


## Observed strokes

The two populated, annotated runs used server `810211ce4b7e7c82f82198c3da43f358d902d9c413578f41332612b9e60dd23d`, sound Wasm `0c4b32a153479d83819aca56dcf5ec4a8a9d9f7cee4e361ec340b5f43e64fc62` and contact `5875a6201abdeb73849b3c03baee77a2922e9eebcb97edb4017abae697db7909`. Each waveform contained 41 distinct attacks. The applied regional poses measured 31.16 m of round-trip travel on the page and 31.37 m in worker mode after sound activation.

| Predictor | Strikes on roadway / unlabelled quay / limestone | First paving ID / first returning asphalt ID | Median asphalt / paving speed |
|---|---:|---:|---:|
| Main | 18 / 5 / 18 | 12 / 30 | 1.3998 / 1.3960 m/s |
| Worker | 17 / 7 / 17 | 13 / 30 | 1.3998 / 1.3998 m/s |

Across the 82 recorded attacks, all 1,343,488 samples in the comparison windows matched their expected voice exactly. The smallest per-stride RMS difference from the opposite voice was 0.00970 on the normalised PCM scale. The maximum distance from the sampled foot to its supporting triangle, measured vertically, was 3.81 mm. `main-1` and `worker-1` contain the captured WAVs and the first 4,096-sample checks. To reproduce the longer heel-and-sole comparison on those same recordings:

```sh
node worlds/ville-paris/visit/route/footstep-materials.mjs "$bench/grenelle-footstep-materials/worker-1" "$built"
```

This verifies the original manifest, voice Wasm, WAV and stride receipt hashes before writing `material-waveform-check.json`. The timbres describe authored digital surfaces. These measurements were taken in software and make no claim about the acoustic response of the physical bridge or paving.

The historical-manifest control ran the same round trip on both predictors (`legacy-main-1`, `legacy-worker-1`). Each recorded 41 separate asphalt attacks, including 17 on the geometrically unchanged courtyard floor, six on the quay and 18 on the roadway. All four WAVs therefore account for 164 attacks and 2,686,976 samples checked against the expected material.
