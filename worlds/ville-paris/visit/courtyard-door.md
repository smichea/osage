<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Opening the courtyard door from a shared visit

For a first visit from a clean checkout, open the procedural Bir-Hakeim door in two tabs or run the regional SDK ownership test. Both use fixtures available in Git. [Local shared-door walkthrough](local-shared-door.md)

## See the same door change in two tabs

Join the mapped visit in one tab with an empty credential to observe. The door status shows **Lecture seule**. Leave that tab at the threshold. Open the same URL in a second tab and enter a development player credential before selecting **Rejoindre la visite**. With a local region running with `--trust-dev-issuer`, generate one from the repository root using `target/debug/osage-dev-credential grenelle-player A1 osage-paris 30`. The last argument is the lifetime in minutes. The gateway accepts a maximum of 60.

Select **Ouvrir la porte** in the player tab. The observer should see the same door swing open and its revision advance. The action also works from the bridge, so only one visitor needs to walk to the threshold. The threshold cue follows the replicated door and the visitor's position. In a read-only tab, **Rejoindre en joueur** returns to the credential form. If the gateway rejects a credential, **Saisir un autre justificatif** opens the form again.

The optional courtyard acoustic variant places the visit's single authored door inside the passage. Its `door` role supplies the regional hinge and visible meshes. `frame_yaw_deg` rotates the entire frame about its local Y axis, and an open `paris.door/1` state rotates the leaf inside that frame. Omitting the frame angle keeps the original fixed orientation of historical quay visits. The shared entity is identified by the manifest digest, its stable replicated entity, logical ID, owner and epoch. Sharing the literal `grenelle-door` ID between visits does not identify a physical opening by itself.

The browser trial admits two distinct authenticated clients through their normal route forms to one public region and its durable door journal. The reader stays at the bridge. The writer walks by keyboard from the spawn through the mapped approach to the viewing point at the threshold, then presses the ordinary door button to open and close it. Each client observes each reliable component update. Only the writer receives action receipts.

```sh
built=../osage
bench="$built/bench/out/agent-roadmap"
store="$bench/grenelle-door-acoustics/store"
python3 worlds/ville-paris/check-courtyard-door.py "$built" \
  "$bench/grenelle-bollard-browser-scope/paris-server-shared" \
  "$store/manifests/2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432.json" \
  "$bench/grenelle-door-acoustics/browser-repeat"
node worlds/ville-paris/visit/route/check-door-frame.mjs "$built"
```

The oracle compares the actual regional transform with the authored hinge, and the four corners of the panel submitted to Three.js with the open and closed acoustic planes. It records the browser image and a same-frame comparison with just the moving leaf hidden, so stationary jambs and the mapped entrance remain visible in both images. The socket state, stable identity, revision, writer pose, mesh and image measurements are saved in `door-states.json`. The initial `EntityEnter` includes a snapshot tick. Subsequent `ComponentChanged` messages carry the revision but no tick. `observed_world_tick` records the client's latest received simulation tick at delivery.

At the doorway, the guidance keeps its arrow and distance while changing its label to “Franchissez la porte partagée”. It continues to point at the existing waypoint just inside the leaf until the server confirms admission. The dedicated browser mode follows only that displayed arrow, opens the door with its visible button, then stops on “Cour rejointe”. A pointer click on the door button returns focus to the walking canvas; keyboard activation keeps focus on the button for accessibility.

Reproduce the one-visitor arrow walk with the local server and manifest above:

```sh
python3 worlds/ville-paris/check-courtyard-door.py "$built" \
  "$bench/grenelle-admission-hint/paris-server-final" \
  "$store/manifests/2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432.json" \
  "$bench/grenelle-arrow-guidance/browser-controls-final" --browser-guidance
```

The isolated Chromium run took 93.8 seconds from spawn to admission. Its `courtyard-arrow.json` records 35 trusted keyboard events, the accepted visible door action, continued keyboard input immediately after that click (trusted-key count 30 to 31), and the final “Cour rejointe” cue. The movement stops at the first observed admission cue. This is a single local software-rendering run; it does not measure other browser input latency or network conditions.

The visitor's proximity is measured by this trial. The door action uses the existing authenticated write rules. The original visual trial predates walking contact. The current region and browser clip each proposed ground step against the same moving leaf. [Walking contact procedure](door-contact.md) Audio propagation is measured separately by the acoustic replay using the same manifest and state receipt.

The browser trial also checks the visit guidance in its ordinary local mode. The observer approaches the threshold first and sees **Rejoindre en joueur** there while the door action stays disabled. The player sees the enabled door action in the threshold cue. Both tabs receive the closed, open and reclosed revisions, with the same cue text and the correct access state. The trial then selects **Rejoindre en joueur** in the observer tab, submits an invalid credential in a fresh tab, returns to the credential form, and authenticates with a valid player credential. The form and retry retain the same visit URL; the valid session sees the already reclosed door at revision 2. These checks run only in the ordinary local trial, so network, contact and live-audio modes keep their existing behavior and deadlines.

Reproduce the usual local browser trial with the same command above, choosing a fresh output directory. The completed isolated Chromium software-rendering run is `../osage/bench/out/agent-roadmap/grenelle-door-guidance.u9lua3jy/trial-2/`. Its `page-states.json` records eight guidance observations, two accepted actions, and matching observer/player door history at revisions 0, 1 and 2. It records the invalid-credential recovery label **Saisir un autre justificatif**, a returned empty form, and successful player access at revision 2. `trial-2.log` reports “Two clients confirmed door 1035 through closed revision 2.” The earlier `trial-1` receipt predates the final same-threshold and recovery assertions and is not the completion record.

On manifest `2c4c9aab…`, the owner was region `courtyard` at epoch 1. The reader's session 1 and writer's session 2 observed entity 1035 at closed revision 0, open revision 1 and closed revision 2. The writer remained 1.887 m horizontally from the centre of the leaf. Removing only the leaf changed 48,044 framebuffer pixels while closed, 10,684 after opening it −90°, and 48,002 after closing again. Both clicks returned OK. The final journal contained exactly the two accepted operations from the writer's incarnation. The three screenshots, paired frames, journal and network receipt are in `bench/out/agent-roadmap/grenelle-door-acoustics/browser-final/`. The SHA-256 of `door-states.json` is `42f388115e924ea3b51be0d8656457e5b987ad62a5af4809142e2146f732e18f`.

## Timing the door button

The player sees **Confirmation en attente…** on the disabled button
after sending a request. The next available action follows the receipt
or the replicated door state. A disconnected request can still require
**Vérifier la dernière action**. The moving panel continues to follow
the replicated scene.

The ordinary two-tab command above also writes `door-timing.json`. The
writer records trusted click timestamps and visible text reported by
Chromium Element Timing. The `responses` array in `door-states.json`
gives milliseconds from each click to the first painted button label,
the action result decoded by the SDK and the painted next action.
If Chromium combines the two labels in one visual update, the next
action is the first reported label. A fast receipt can precede either
paint. Use the [timing oracle](../../../knowledge/oracles/door-recovery.md#door-action-timing-plan-2026-12-16)
for the scope of these measurements.

Add `--button-timing` to the ordinary command to follow the two
framebuffer trials with 40 balanced clicks on the same connection.
The writer and observer finish at closed revision 42. The
[comparison](../../../knowledge/oracles/door-recovery.md#rendering-the-pending-action)
reports all assigned clicks, including changes that cancel a deferred
draw. In `door-states.json`, `button_summary` compares the two groups.
`panelSubmittedMs` measures submission of the changed scene. Only the
button text has an observed paint timestamp.

## What the listener hears across the threshold

The stereo recordings replay the states in the signed-in clients' receipt through the native room renderer. The source and listener are 1.50 m above the floor and 2.10 m apart. Twelve independent rays from the source, threshold midpoint and listener found the original sidewalls, ceiling and floor within 0.002 mm of the acoustic cell faces. The sound ray passes through the finite portal and intersects the closed panel once. Opening the panel by 90° clears that ray.

| Frequency | Authored attenuation | Measured attenuation |
| ---: | ---: | ---: |
| 250 Hz | 6.021 dB | 6.041 dB |
| 1,000 Hz | 13.979 dB | 13.954 dB |
| 4,000 Hz | 26.021 dB | 25.946 dB |

The independent measurement uses both channels of each untouched PCM16 WAV, from 0.5 to 1.5 seconds. It checks the tone frequency and measures the pressure ratio with `20 log10(RMS closed / RMS open)`. The table reports attenuation as positive loss. The largest deviation is 0.075 dB against a ±3 dB tolerance. All three recordings from the reclosed door are byte-identical to the initial closed pose. Disconnecting the portal yields all-zero samples for the full two seconds at each frequency.

```sh
world=worlds/ville-paris
out="$bench/grenelle-door-acoustics"
source_manifest="$bench/grenelle-footstep-materials/dressed/manifests/d5a57cb274a5d18ca8a1fe611bbdcb57329c36cda3b9f68c4ff6d559eb0ea452.json"
manifest="$out/store/manifests/2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432.json"
python3 "$world/check-courtyard-door-geometry.py" "$manifest" "$source_manifest"
python3 "$world/check-visit-door-audio.py" "$built/target/debug/ville-paris" "$manifest" "$out/browser-final/door-states.json" "$out/wav"
python3 "$world/check-courtyard-door-levels.py" "$manifest" "$out/wav"
```

A separate listening example applies the same unscaled render to eight limestone footsteps. `listening/footsteps-open-then-closed.wav` places the open passage first and the reclosed passage second, separated by 250 ms. Integrated stereo energy decreases by 6.47 dB for that source. These native outputs measure authored direct transmission. Browser sound for a moving listener, reflections and device latency remain separate measurements. [How the acoustic profiles are cooked](courtyard-door-authoring.md)

## Listening during the browser visit

**Écouter les pas dans le passage** enables a fixed sound source inside the acoustic cells. **Son des pas** independently enables the visitor's own grounded steps. The visitor listens across the threshold from the courtyard, opens the door, walks back into the source's cell and closes the door for the same-side recording. The client uses the observed door state and the actual camera position and orientation to update the remote worklet. [Visit procedure, state observations and stereo capture](live-courtyard-audio.md)

The independent replay starts with the dry limestone voice in a native library. For every stationary strike it renders the exact ID and speed using the native room query at the ear position measured by Chromium. The room query independently finds the portal and tests the actual door sheet. The CLI listener faces world −Z, so the comparison removes its equal-power pan and reapplies the recorded camera heading before comparing both browser channels. The output window starts at the browser's emission frame and includes the physical delay and the heel and sole. Both the latency and relative stereo levels therefore affect the result. Swapping the channels of a native control preserves energy and fails the waveform comparison.

```sh
python3 worlds/ville-paris/check-live-door-replay.py \
  "$built/target/debug/ville-paris" "$built/target/debug/libosage_sound_web.so" \
  "$manifest" "$trial"
```

Here `trial` is the browser output directory containing `live-audio.json` and `live-remote.wav`. On the recording made before walking collision was introduced, all 20 strikes agreed with independent native stereo renders to a relative RMS error below 0.001% over 16,384 frames per strike. The largest absolute level error was 0.000055 dB. The recorded comparison used the reference binaries from the preceding native milestone, retained in `bench/out/agent-roadmap/grenelle-live-door-audio/reference/`. The refactored native renderer also reproduced all twelve original calibration WAVs byte for byte. The synthetic source uses the page timer to issue individual strikes. It skips missed deadlines when the page is busy. This trial measures software PCM in two authored cells.
