<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Listening across the courtyard door in the ordinary visit

The visit has two independent sound controls. **Son des pas** follows the visitor's grounded movement. **Écouter les pas dans le passage** plays a stationary synthetic source on the street side of the threshold. This source plays continuously while the listener is inside the authored acoustic cells. Its position is fixed in the manifest. It is distinct from the animated people walking on the mapped route.

The ordinary visit's **Son des pas proches** control keeps local footsteps and opts into a separate binaural voice for a remote player whose newly received pose crosses a 0.75 m horizontal travel threshold within 12 m of the listener. The event is checked and emitted in that pose callback, using the listener camera pose at that time; this avoids depending on render-frame cadence. Out-of-range steps are discarded immediately, and a later passer callback cannot replay them. Large pose jumps, long tick gaps, idle movement, removals and re-admissions stay silent. Multiple thresholds within one pose update coalesce to one strike. Hiding the page or losing its graphics context discards accumulated travel. This first pass uses direct sound with distance and stereo panning; it does not model walls, doors or general occlusion. The fixed passage source remains independently available under its own control.

The browser trial admits a writer and a passive reader over local authenticated WebSockets. The writer walks from the bridge to the street side of the threshold by keyboard, opens the door (revision 1), enables both sound controls, crosses and closes the door (2). From the courtyard, the writer listens while the door is closed, open (3) and reclosed (4). Finally the writer opens the door again (5), crosses back into the source's room and closes it (6) before measuring the direct sound. Both clients observe all seven states of the same entity. The same-side acoustic control therefore uses a closed leaf after a physical crossing through the open doorway.

```sh
built=../osage
bench="$built/bench/out/agent-roadmap"
python3 worlds/ville-paris/check-courtyard-door.py "$built" \
  "$built/target/debug/paris-server" \
  "$bench/grenelle-door-acoustics/store/manifests/2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432.json" \
  "$bench/grenelle-live-door-audio/visit-repeat" --live-audio
```

Each real worklet stays connected to its production output. A silent parallel tap copies both channels, including silence, to a 48 kHz float32 stereo WAV per worklet. The tracks have independent audio clocks. For a remote strike, subtract `tracks.remote.firstFrame` from its absolute emission `frame` to find the start of the corresponding WAV window. The finite-speed arrival may follow the emission by several milliseconds. For each phase `live-audio.json` includes independently measured region feet, rendered ear position and camera quaternion, the received door revision, source vector, strike IDs and the audio frames that belong to that stationary observation.

Each captured 16,384-frame stereo window (341.33 ms) is compared with two Wasm renders at the same ID, speed and relative source/listener vector. The first uses the material energy for the observed door state; the second uses unit transmission on all three bands. The ratio against that direct reference removes inter-strike variation and distance/pan differences. The local voice is checked from the first captured frame to the last, on both channels, by replaying the actual emitted stride sequence on the dry ABI at its original frames, IDs, speeds and support materials. This also checks overlapping observation windows and silent intervals. PCM is captured on the ordinary browser audio graph before software output buffering; this procedure does not measure a physical loudspeaker, building or recording.

The HTTP host logs the digest of each served worklet module. The writer's browser independently supplies the fetched Wasm and ordinary page scripts through the Chrome DevTools Protocol. The receipt binds these bytes to both PCM captures and the manifest. The following command rechecks both WAVs and measures the stereo response at the three declared material frequencies. An optional second argument selects a frozen copy of the application Wasm with the recorded digest.

```sh
node worlds/ville-paris/visit/route/live-door-audio.mjs \
  "$bench/grenelle-live-door-audio/visit-repeat"
```

The native room renderer supplies an independent comparison using the actual world-space ear and source positions. [Native replay and yaw compensation](courtyard-door.md#listening-during-the-browser-visit)

## Historical recording before walking collision

Chromium 155.0.8059.84 used SwiftShader with both `--mute-audio` and `--disable-audio-output`. Authenticated sessions 1 and 2 observed door entity 1035. Five complete remote attacks were recorded at each of four stationary observations.

| Listener and regional door state | Revision | Full-band level against the direct reference | 250 Hz | 1 kHz | 4 kHz |
| --- | ---: | ---: | ---: | ---: | ---: |
| Courtyard, closed | 0 | −6.625 dB | −6.04 dB | −13.95 dB | −25.93 dB |
| Courtyard, open | 1 | 0 dB | 0 dB | 0 dB | 0 dB |
| Courtyard, reclosed | 2 | −6.583 dB | −6.04 dB | −13.95 dB | −25.93 dB |
| Street side with the source, still closed | 2 | 0 dB | 0 dB | 0 dB | 0 dB |

The remote signal crossed an absolute amplitude of `1e-6` within 5.52–5.56 ms of the emission frame across the threshold, and 1.00 ms on the source side. Six local limestone footsteps occurred during the keyboard walk. The two independent channels of the local WAV matched the dry voice sample for sample over all 1,452,032 frames, including silence during the four listening windows.

The recordings, served-source digests, spectrum, two login sessions' network states, final journal and door images are in `bench/out/agent-roadmap/grenelle-live-door-audio/final-route-2/`. The application Wasm SHA-256 was `dacb0bf5391019a45ea36e6af725b53195e1c51caf50de63b058e721135c6a2b` and the regional server was `810211ce4b7e7c82f82198c3da43f358d902d9c413578f41332612b9e60dd23d`. The SHA-256 of `live-audio.json` is `2f650da84865155432b27165fb1929846bf00768eab3faa800cd974e6a44679e`; it identifies each raw WAV by digest. `live-bands.json` has SHA-256 `386c2edbc1bcf443252d94a20913013ff0b8918030b0b4d9789c493e884a0db9`.

## Recording with the colliding panel

Both sockets observed the same stable entity 1035 through the six accepted door operations. The ear was 1.340 m into the courtyard during the first three stationary measurements. After opening and crossing, the listener stood 0.686 m on the street side and closed the door. Five remote attacks in each phase gave median full-band levels of −6.628 dB (closed, revision 2), 0 dB (open, 3), −6.584 dB (reclosed, 4) and 0 dB (same side, closed, 6). The inferred response at 250 Hz, 1 kHz and 4 kHz was −6.04, −13.95 and −25.93 dB for both occluded poses. The six local walking sounds matched the entire independently replayed dry track on both channels.

The recordings, stationary listener poses, network history, final journal and door images are in `bench/out/agent-roadmap/grenelle-door-collision/live-audio/`. The SHA-256 of `live-audio.json` is `ee0993cae3eaeee3543b42f4bf21b8da7e48ea571a13be5c061371ce6091e1d0`. [Predicted and regional capsule contact](door-contact.md)

The independent native replay matched all 20 remote strikes from this crossing. The largest relative stereo RMS error was 0.00121% and the largest level error was 0.000048 dB. The browser and native renderer used the observed revisions 2, 3, 4 and 6. The per-strike positions, arrival frames, panel intersections and errors are in `bench/out/agent-roadmap/grenelle-door-collision/live-native-replay.json`. [Replay command](courtyard-door.md#listening-during-the-browser-visit)
