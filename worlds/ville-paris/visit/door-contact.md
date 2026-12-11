<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Walking against the courtyard door

The live trial uses the populated courtyard manifest and the fixed-step Paris region. A signed-in visitor walks from the bridge to the passage using the ordinary keyboard controls. A second signed-in visitor observes the same panel and its revisions. Run each movement predictor against a fresh region and journal.

```sh
built=../osage
bench="$built/bench/out/agent-roadmap"
manifest="$bench/grenelle-door-acoustics/store/manifests/2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432.json"
for mode in page worker; do
  python3 worlds/ville-paris/check-courtyard-door.py "$built" \
    "$built/target/debug/paris-server" "$manifest" \
    "$bench/grenelle-door-collision/$mode" --collision "$mode"
done
```

The probe derives the horizontal axes from the four corners of each authored door pose. Across the interior of a panel face the centre of a visitor with a 0.30 m capsule should stop 0.3225 m from the centre plane of the 0.045 m leaf. The test pairs each dated regional acknowledgement with the position the predictor actually produced for that sequence, before reconciliation. For the worker it observes the running production bundle through the debugger, then removes its breakpoint before recording. No replacement worker or simulated network messages are used.

The visitor pushes toward the closed street face, opens the door and crosses the threshold. From inside, the visitor pushes sideways onto the open leaf, returns to the middle of the passage, closes the door and pushes back toward the street. In the final stage the visitor reopens the door, stops inside the future closing volume and closes it. The probe records the stationary position across the state change and requires a keyboard step out to free space on both the predictor and the authority. The authenticated reader independently confirms revisions 0 through 4. The final journal records exactly four accepted requests from one writer.

`door-contact.json` preserves the matched sequence numbers, raw three-dimensional predicted and confirmed positions, distances in the panel's horizontal basis and the stationary/escape samples. `door-states.json` binds the observations to the durable journal, manifest, actual movement Wasm and parsed prediction script. The scope is a rigid leaf at its two authored endpoint poses. The measurements concern the visitor's capsule in an authenticated shared visit. [Live audio during opening, crossing and closing](live-courtyard-audio.md)
