<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Authoring the courtyard door for an acoustic comparison

Run the recipe from the repository root. It resolves the original objects locally, verifies their content hashes, and writes both the input and output manifests to the destination store. The populated input has 53 roles. The new manifest replaces the `door` role and adds `doorAcoustics`, `doorAcousticsClosed` and `doorAcousticsOpen`.

```sh
bench=bench/out/agent-roadmap
python3 worlds/ville-paris/bundle-door-acoustics.py \
  "$bench"/grenelle-footstep-materials/dressed/manifests/d5a57cb274a5d18ca8a1fe611bbdcb57329c36cda3b9f68c4ff6d559eb0ea452.json \
  "$bench"/grenelle-door-acoustics/store
```

The resulting manifest is `2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432`. Its `doorAcoustics` JSON links the input manifest, contact, visual, courtyard and door hashes, plus the replacement door hash. Its `profiles` entries name manifest roles containing glTF binary objects. The regional door keeps its logical ID `grenelle-door`. Run each visit with its own manifest-bound journal.

## Measured fit and authored choices

Building `BATIMENT0000000241922939` contains the visit's authored street-to-court passage. The final route segment gives its direction. The bottom edges of both full-height sidewalls in `collider/courtyard-passage` give the inner width, lowest common longitudinal station, and headroom. The threshold is 1.60 m inward from the start of the common wall run, leaving space for the two 1.50 m deep measurement volumes. They span the 2.00 m width and 2.75 m height of the passage. These volumes describe the local comparison inside the passage. Their dimensions do not model the entire courtyard or street. [Mapped courtyard and route](../../../knowledge/oracles/grenelle-route-geometry.md)

The cook supplies a timber panel 1.910 m wide, 2.693 m high and 45 mm thick on the visual door. Local +X follows the closed leaf and +Z points into the court. The pivot is at (126.350, 0.132, 151.042) m, with a frame yaw of 138.581°. Opening rotates the leaf −90° about local Y. The panel, frame, pivot and material coefficients are authored additions. The visit collision mesh for walking retains its original hash.

## Direct-path comparison

The source and listener are 1.50 m above the floor and 1.05 m on each side of the shared room face. In both native object profiles, the room graph connects them through `grenelle-passage-portal`. The closed panel contributes a single two-triangle sheet at 1.05 m along the path. The open panel clears it. One acoustic surface represents transmission through the full thickness of the visual timber. A hard graph closure would instead eliminate the direct path and preclude a finite closed-door level.

| Frequency | Authored energy transmission | Expected closed attenuation |
| --- | ---: | ---: |
| 250 Hz | 0.25 | 6.02 dB |
| 1,000 Hz | 0.04 | 13.98 dB |
| 4,000 Hz | 0.0025 | 26.02 dB |

These are scene reference coefficients. No field recording or measurement of an actual timber panel enters the recipe. To inspect the intersection, run the native visitor on each profile from the output store.

```sh
store="$bench"/grenelle-door-acoustics/store
for profile in 9792c7f8fabd54457a9fde43c98e5a1b9391c14afcec925c38478203157c0e63 \
               a856b0e9b091ed2e7ef9b6c8d4b460cd6f9b2b9903686f45b14c5aa320d2c207
do
  target/release/ville-paris --scene "$store/objects/$profile.glb" --inspect-object \
    --ray 124.939206,1.62,151.197501 126.328483,1.62,149.622728
done
```

Both profiles return a connected 2.100 m room path. The first returns `grenelle-door-panel` in `ray.acoustic`, and the second returns an empty array.

## Connected courtyard arrival

Pass `--connected-court` to the same cook to carry sound to the mapped
arrival. This retains the threshold, the physical door, the two microphone
points and the original contact mesh. The far room continues to the end of
the common wall run, 7.875817 m from the hinge plane. An unobstructed
opening spans the full cross-section there. A third volume extends the
passage width to 0.25 m beyond the arrival. This approximates the centre
strip of the court. It does not model its entire footprint.

Both object profiles include the extra room and portal. The JSON uses
`exit.room`, `exit.portal` and `exit.listener_m`. The latter is the
courtyard arrival at 1.50 m above the support. The stationary browser
source continues through the second aperture for a direct ray. Nearby
contacts on a physical road visit use the replicated graph.
[Regional and client replay](../../../knowledge/oracles/pedestrian-impact.md#connected-courtyard-arrival)

## Listening during a shared visit

**Écouter les pas dans le passage** activates a stationary paved-footstep source at `source_m`. The separate **Son des pas** control follows the player's own walking motion. The stationary source takes one step every 0.536 seconds while a path exists. The listener follows the displayed walker's eye at 1.65 m above the feet. Turning or pitching the camera changes the source direction in the listener's head frame.

On the source side the sound travels directly. Across the threshold the source-to-eye segment must cross the finite rectangular aperture. If it intersects the panel in its replicated pose, the three material transmission coefficients filter the sound. This also covers a listener standing behind the rotated open panel. Leaving all authored volumes, hiding the tab, losing graphics or dropping the connection clears the remote audio tail. Entering a valid volume begins a fresh interval. A door action receipt alone cannot change the acoustic pose.

Run the geometry and audio-control checks against the cooked manifest with Node. They cover a turned head, an open leaf still intercepting an oblique path, a ray outside the jamb, an undefined pose, re-entry, and worklet failure.

```sh
node worlds/ville-paris/visit/route/check-courtyard-audio.mjs \
  "$store/manifests/2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432.json"
```

## Returning with the browser's Back button

Leaving the route closes the visit socket and both active audio contexts. When Back restores a document from the browser's memory cache, the route detects the completed cleanup and reloads the join form. The user can rejoin with the same identity and enable either voice again. A normal fresh document starts directly at the form.

The following check uses ordinary HTTP headers, SwiftShader, a software audio sink, an ephemeral regional journal and an isolated loopback network. It performs a real history traversal before admission and another with the public WebSocket and both audio contexts running. It records the browser's cache decision for each document. It also dispatches the persisted lifecycle events on an active visit to cover browsers that exclude WebSocket documents from this cache.

```sh
built=../osage
bench="$built/bench/out/agent-roadmap"
python3 worlds/ville-paris/check-visit-history.py "$built" \
  "$bench/grenelle-bollard-browser-scope/paris-server-shared" \
  "$bench/grenelle-door-acoustics/store/manifests/2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432.json" \
  "$bench/grenelle-live-door-audio/history-repeat"
```
