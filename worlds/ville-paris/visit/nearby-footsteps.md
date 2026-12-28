<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Nearby player footsteps

`check-courtyard-door.py --nearby-audio` runs two authenticated visitors in an isolated Grenelle region. It starts two separate headless Chromium instances so both pages remain visible and focused while one visitor walks. The stationary reader enables **Son des pas**; the writer moves with W for 1.8 seconds and then stops. The listener's ordinary remote-footstep worklet output is copied to a silent parallel tap while its production destination remains connected.

The tap pairs an accepted ground start with its command by generation and voice ID. It records the regional sequence and material. A zero-speed path update or a rejected start does not count as another attack. The idle and halt checks convert the context clock to WAV offsets using the frame of the first captured chunk.

The [regional replay](../../../knowledge/oracles/pedestrian-impact.md#regional-footfalls) checks the same tap against the Chromium destination on a fixed software clock. It can run without the authenticated visit.

Run the compact trial with the built server and the Grenelle manifest:

```sh
built=../osage
bench="$built/bench/out/agent-roadmap"
python3 worlds/ville-paris/check-courtyard-door.py "$built" \
  "$bench/grenelle-admission-hint/paris-server-final" \
  "$bench/grenelle-door-acoustics/store/manifests/2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432.json" \
  "$bench/grenelle-nearby-audio/trial" --nearby-audio
```

The run writes `nearby-audio.json`, `nearby-remote.wav`, and `nearby-served.ndjson`. The receipt records both distinct actor/session identities, listener focus and visibility, the writer's applied pose and distance, the remote worklet strike frames, continuous WAV frame count, attack windows, the exact manifest and digests of served scripts. Assertions require silence during the stationary interval, one PCM attack shortly after each remote strike, and a return to silence after the walker halts and the voice tail decays. Chromium's software output graph is measured; this is not a physical loudspeaker measurement.

At runtime, each newly received player pose updates that actor's horizontal travel accumulator. Crossing 0.75 m creates an immediate strike only if that actor is within 12 m of the listener at that callback; an out-of-range step is discarded and cannot be replayed by a later passer update. Large pose discontinuities and tick gaps reset the accumulator silently, while hide/restore resets it as well. This deliberately avoids a crowd-wide search on every passer update, but it can sound more than one nearby player if several are walking.

In the Grenelle visit, the player foot position is the source and the camera is the listener. The replicated door state and published acoustic recipe attenuate paths crossing the measured doorway while the leaf is closed; an open leaf restores direct transmission. Same-cell paths and paths outside the two published cells remain direct. The two-cell recipe models one doorway only; it does not model general wall occlusion, reflections, or diffraction.

`route/measure-mobile-door-pcm.mjs` renders a matched remote step through the real path function and local WebAssembly renderer for closed, open, reclosed, and same-side control poses. It reports RMS level relative to the same step rendered directly. This is a deterministic renderer measurement, separate from the authenticated nearby-pose browser trial.

Using the Grenelle recipe manifest `2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432` and local renderer `../osage/target/wasm32-unknown-unknown/release/osage_sound_web.wasm`, the matched 16,384-frame PCM gave `-7.09 dB` with the leaf closed and reclosed, `0.00 dB` open, and `0.00 dB` for the same-side control. The closed and open cases used one foot source at 0.18 m and one eye at 1.65 m across the threshold, with identical strike ID and speed. The report is retained as `bench/out/agent-roadmap/grenelle-door-acoustics/mobile-pcm.json` beside the recipe store.

The authenticated direct-path regression then captured three real remote strikes during 2.39 m of authoritative travel. All reported energies were `[1, 1, 1]`; the 48 kHz PCM tap found three attacks with peaks `0.244`, `0.144`, and `0.121`, within 7.3 ms of their worklet receipts. The listener drifted 0 m. Receipt and PCM tap timing can have a fixed graph offset, so the oracle checks per-run strike spacing. Receipt and WAV are in `bench/out/agent-roadmap/grenelle-door-acoustics/nearby-audio-regression-final3/`.

One captured run on Chromium 155.0.8059.84 produced three remote strikes during a 2 m walk. The listener and walker remained visible and focused; the writer reached applied pose 805. Its 48 kHz WAV contained attacks at frames 323868, 349487, and 377183, each within 7 ms of the corresponding worklet event. Peak amplitudes were 0.244, 0.145, and 0.130. The WAV SHA-256 was `ddd5ff6fa22b184ac3a86c66aebac51f57c9d0a8406b69df2bddaa739d586828`. The PCM, receipt, and 210 served-source rows are retained under `bench/out/agent-roadmap/grenelle-nearby-audio/final/`.
