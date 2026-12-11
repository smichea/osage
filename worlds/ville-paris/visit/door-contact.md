<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Walking against the courtyard door

For movement under latency and packet loss, the [two-visitor S5 trial](door-network.md) pairs pre-correction positions with both the regional substeps and the acknowledgements each browser actually receives.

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

The visitor pushes toward the closed street face, opens the door and crosses the threshold. From inside, the visitor pushes sideways onto the open leaf, returns to the middle of the passage, closes the door and pushes back toward the street. In the final stage the visitor reopens the door, stops inside the future closing volume and closes it. Before closing, the probe releases the controls and waits for a real region acknowledgement of four new zero-input steps. It records the stationary position across the state change and requires a keyboard step out to free space on both the predictor and the authority. The authenticated reader independently confirms revisions 0 through 4. The final journal records exactly four accepted requests from one writer.

`door-contact.json` preserves the matched sequence numbers, raw three-dimensional predicted and confirmed positions, distances in the panel's horizontal basis and the stationary/escape samples. `door-states.json` binds the observations to the durable journal, manifest, actual movement Wasm and parsed prediction script. The scope is a rigid leaf at its two authored endpoint poses. The measurements concern the visitor's capsule in an authenticated shared visit. [Live audio during opening, crossing and closing](live-courtyard-audio.md)

## First regional build

| Prediction path | Matched input/ACK pairs, street / open leaf / court | Terminal centre-to-plane distance, same order | Greatest horizontal difference over the three approaches |
| --- | ---: | --- | ---: |
| Page | 60 / 60 / 60 | 0.322502 / 0.322499 / 0.322501 m | 1.31 mm |
| Worker | 60 / 61 / 61 | 0.322502 / 0.322505 / 0.322501 m | 4.09 mm |

The last predicted and acknowledged coordinates agreed in each pair of terminal observations. Closing on a stationary actor at 0.086396 m (page) or 0.089213 m (worker) from the plane preserved its position. Keyboard movement then reached 0.692944 m and 0.719091 m on that same side. Each run had two authenticated sessions and the same logical door across all five revisions. On the earlier regional binary the visitor continued from −0.648 m to +2.176 m during the closed-door push; the oracle rejected that control.

The three trials are in `bench/out/agent-roadmap/grenelle-door-collision/`, under `browser-page/`, `browser-worker-final/` and `prior-region-page/`. Both positive trials used regional binary SHA-256 `7b7dcc5d149c1f2c993102bbbc90d6d025e92bfefe6c44b38e4edcd6ff729920` and movement Wasm `3a0565ad67af6b887bbf473f1166d15c91e32ba43b65fe684b8a87016ec506b6`. The running worker's script matched the HTTP body's SHA-256 `776d9878894fa7016a796c4136ccbbb3081d29fa9f9773002bb6c661e81826ff`. The `door-states.json` digests were `d348d965619b9d7586a9e364fac6079714134aae9ef607b492a62ec6b1ea28ef` for the page and `200c22bb3f44dc5ba949348aa805681e1c2038fb21ac640d46cf804bb5d0c97d` for the worker.

## Qualified regional build

After the regional journal and contention fixes, the same browser steps ran on the frozen `paris-door-qualified` binary, SHA-256 `b45129f4ab3132ef9fc2d302908cb7378104fd5dcc17ca7fd313d97a262fa23f`. Both positive runs used the same movement Wasm and parsed prediction scripts as the first build. An independent reader received revisions 0 through 4, and each final journal contained the four operations.

| Prediction path | Matched input/ACK pairs, street / open leaf / court | Terminal distance, same order | Greatest horizontal difference |
| --- | ---: | --- | ---: |
| Page | 60 / 56 / 61 | 0.322495 / 0.322504 / 0.322497 m | 3.19 mm |
| Worker | 61 / 60 / 60 | 0.322499 / 0.322499 / 0.322498 m | 6.23 mm |

Closing on the resting actor preserved its position 0.093230 m (page) and 0.109722 m (worker) from the plane. Voluntary movement away from the sheet reached 0.746436 m and 0.646284 m. The receipts in `bench/out/agent-roadmap/grenelle-door-collision/qual-page/` and `qual-worker-2/` have `door-states.json` SHA-256 digests `b45dcecf8ac1d04e0e36993a74c36b99cefc3c90fb809343b6754e58f4457100` and `31d49c60cdbc2d1e7d4960af3277096bf89a9ec8311b3845218b20e8f7839ee4`.

The diagnostic in `qual-worker/` completed all three wall pushes. It correctly refused to certify the stationary close. The probe had started its observation while the final key release was still in flight: the regional response for earlier inputs 7033–7035 advanced the actor by 0.070 m, while the predictor's idle steps 7054 onward already stood at the destination. The repeat records an acknowledged idle sequence before issuing the close. The separate live audio measurements used the first regional binary, as identified in their own receipt.
