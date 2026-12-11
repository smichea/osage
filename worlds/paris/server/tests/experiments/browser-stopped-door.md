<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# A door receipt and a stalled rendered scene

Run the public Grenelle route against two Paris processes and a Chromium software renderer. Build `paris-server`, `osage-dev-credential`, the TypeScript SDK and ordinary route dependencies beforehand. Supply the content-addressed visit manifest with its adjacent objects directory. The runner needs Linux user and network namespaces, readable `/proc/locks`, pidfds, a C compiler, `protoc`, Node, Chromium and a writable new output directory. It serves existing local content in an isolated loopback namespace.

```sh
for transport in websocket webtransport; do
  python3 worlds/ville-paris/visit/route/check-stopped-door-page.py \
    --server "$bin/paris-server" --issuer "$bin/osage-dev-credential" \
    --manifest "$manifest" --sdk-root "$built_repo" --transport "$transport" \
    --out "$new_output/$transport"
done
```

The shared door starts on B. The identified traveller joins through A, another identified player joins through B and a third page observes B. The operator moves the traveller A→B→A while preserving the home socket. After the return to A has been confirmed, the controller briefly pauses B at a completed tick, releases one tick and stops A immediately after its successful exclusive acquisition of the walker transaction. B resumes before the measured requests. The kernel must report the same device, inode, PID and holder descriptor for A before and after the browser observation. B must be listed as a waiter and the nonblocking operator status must report contention.

The page records human-visible door state and the durable acknowledgement separately while the walker checkpoint stays byte-identical. The controller reads the independent door journal after the page observation and confirms its new revision. It then resumes A and the shared clock, waits for the pages to observe the replicated door and checks the traveller's authoritative checkpoint, session, generation and owner. Each run preserves the journals at suspension and recovery, WebSocket or WebTransport selection, browser observations and the input hashes. Local browser timing includes scheduling and software rendering.

## Observed on the local Grenelle bridge

Paths are relative to `bench/out/agent-roadmap/regional-browser-delivery/`. Both runs used Paris server `5ba54bba…2459`, SDK session module `7d6f86f6…3812` and Grenelle manifest `27dcb01d…922`.

| Transport and receipt | Verified hold, at least | Confirmed traveller tick / input during hold | Same actor after resume, tick / input | Observed position change |
| --- | ---: | --- | --- | ---: |
| WebSocket, `ws-2/receipt.json` | 702.082 ms | 389 / 6 | 426 / 25 | 0.163 m |
| WebTransport, `wt-1/receipt.json` | 879.006 ms | 297 / 2 | 331 / 14 | 0.140 m |

Both writers received one durable OK for door 1002, revision 1. Their DOM reported a confirmed open operation and a scene still at revision 0. The writer and observer rendered a closed hinge with angle zero. Once the walker owner resumed, all three original sessions observed scene revision 1 and a hinge angle of −74 degrees. Traveller 1258 retained its identity and home session. A fresh numbered walking input was sent while its authority was stopped. Its confirmed pose stayed fixed during the hold, then the input was applied after resumption. Dropping obsolete movement inputs is a separate behavior. These two receipts measure the hinge after the ordinary Three.js render call; their probe did not sample framebuffer pixels. The hold durations include browser interactions and kernel checks.

The earlier client failed the independent action/replication ordering check in `door-state-control.log`, advancing the projected revision to 3 when only the receipt had arrived and the last published revision was 2. The current client passed the same check in `door-state-check.log`.


## Ordinary-camera pixel control

Add `--pixels` to a run to walk the player on B to a mapped bridge station using trusted Chromium pointer and key events. The SDK must acknowledge arrival within two metres of that station. The same input controls turn the ordinary camera toward the authored door. Its matrix at WebGL float32 precision and its projection must be identical in the before, held and resumed captures.

For each capture the probe reads the real WebGL framebuffer after a normal render. Within the same frame it hides only the moving door leaf, draws the same scene and camera again, and restores and redraws the leaf. Restoration must reproduce the original RGB bytes for every pixel. The mask includes pixels that differ from the ablated image by at least 12 counts in one RGB channel. Their coordinates and PNGs are saved. A separate Chromium `Page.captureScreenshot` must match the ordinary leaf colours within four counts, differ from the ablated colour by at least eight, and confirm at least 16 pixels and 70% of the in-viewport mask. The closed mask and image must remain identical through the hold. Opening must move at least 16 silhouette pixels. Removing the leaf must reproduce exactly the same background in all three frames. This isolates the leaf from an unrelated canvas or DOM change.

| Receipt | Writer displacement from spawn | Verified lock hold, at least | Leaf pixels before / held / after | Matches in composed browser screenshots | Changed silhouette pixels |
| --- | ---: | ---: | --- | --- | ---: |
| `pixel-websocket/receipt.json` | 52.25 m | 3,336.619 ms | 197 / 197 / 338 | 162 / 162 / 307 | 141 |
| `pixel-webtransport/receipt.json` | 52.29 m | 3,374.827 ms | 198 / 198 / 338 | 156 / 156 / 307 | 140 |

The writer stayed at the bridge station for all three captures. The complete closed-door framebuffer was identical before and during each hold. In each trial the background PNG after hiding the leaf was identical across all three captures. The three world-to-camera matrices also matched exactly after inversion and conversion to float32 on the installed Three.js version. Maximum differences between CPU camera matrix coefficients were 4.2 × 10⁻¹³ and 7.0 × 10⁻¹², respectively. The preliminary run in `pixels-ws-1/` preserved its captures but rejected sub-float32 CPU differences and is excluded from the table.

The full ordinary browser view is in `before-screen.png`, `held-screen.png` and `after-screen.png` within each cell. The same directories contain the original/ablated framebuffer PNGs and top-left-origin pixel coordinates. The mask counts describe the moving leaf at this camera and viewport; portions of its frame and pixels below the declared colour threshold are excluded.

## A new session before the scene catches up

Use `--rejoin` with the same command and a fresh output directory per transport. After the authenticated B writer receives its first OK but still sees a closed door, the probe closes the actual native WebSocket or WebTransport and waits for the old SDK to observe closure. It navigates that tab to a blank document, opens the ordinary route again and submits the same credential. A fourth page submits a different player's credential. Session storage persists within the returning tab. Its JavaScript heap and SDK are recreated. The old observer and the traveller on A retain their sockets.

The operator holds the real walker transaction throughout both admissions. The probe samples each new document after both join submissions. A subscribed SDK session supplies the Welcome's regional session ID and principal; the door entity, revision, button and receipt are independently read from the DOM. The snapshots taken under the lock and after resumption are retained in `rejoin-held.json` and `rejoin-after.json`. The controller requires that the complete door journal after both clients have recovered equals its contents immediately after the first commit.

| Receipt relative to `bench/out/agent-roadmap/regional-door-rejoin/` | Verified hold, at least | Time from both join submissions to held sample, at least | Returning / new session on B | Door revision after resume |
| --- | ---: | ---: | --- | ---: |
| `websocket-final/receipt.json` | 5,632.134 ms | 1,500 ms | 4 / 3 | 1 |
| `webtransport-final/receipt.json` | 3,725.448 ms | 1,500 ms | 4 / 3 | 1 |

On both transports the two new sessions had received their Welcomes at the held sample. Both buttons were disabled, neither page had a door entity or scene revision, and the returning tab still held its original saved receipt. When the world tick finished, all four pages saw the same open door 1002. The returning writer displayed that saved receipt at revision 1 and could act again. The newly admitted visitor saw the same door without a private receipt. Neither new session sent a door request or received a new action result. The journal contained exactly one accepted open from revision 0 under B's epoch 1. The returning player obtained a new local walker (1006, previously 1003). The separately transferred traveller remained actor 1258 on its home connection.

An earlier pair in `websocket-2/` and `webtransport-2/` recovered the correct receipt but labelled the writable player read-only when the door snapshot preceded the world manifest. The final runs verify both the displayed status and the enabled action button in that ordering. The deterministic SDK test is recorded in `door-first-test.log`, alongside the failing pre-fix control in `door-first-control.log`. The first WebSocket fixture attempt omitted the gateway URL's trailing slash when looking up the tab's journal and was excluded. These runs exercise a native transport close and same-tab reauthentication. They do not measure physical packet loss or cross-device receipt recovery.

## Losing a committed OK before application delivery

Use `--lost-receipt` in place of `--rejoin` for the complementary case. It shares the one-shot delivery interception with `check-shared-live.mjs`, previously exercised both on a single region and through the home gateway of a routed door. The earlier recovery runs allowed the world to proceed during reconnection. [Routed retry procedure](../../../../ville-paris/visit/region-ids.md) In the two-region run the transport has decoded the genuine OK, but the test withholds it before the normal SDK delivery method and visit listener. The kernel-verified stop still holds. Before closing the writer's native connection the operator reads the committed door journal, checks the original writer incarnation and operation sequence and records its bytes. The old page must still have its pending operation and have seen no result.

A fresh document on the same tab and a fresh visitor on B then attempt to join while the world is held. The pending record must survive untouched. When the first real door snapshot arrives after release, the original writer must present the explicit verification button. The test clicks it through Chromium, compares the complete serialized action request with the original and compares the returned OK with the discarded result. The pending record must clear only after that reply. The door journal must remain byte-identical from the first confirmed write, through reconnection and after replay. The late visitor obtains the open door without another player's pending command or receipt. The page records the decoded protobuf messages reserialized with the same SDK schema; it does not claim transport packet loss.

| Receipt relative to `bench/out/agent-roadmap/regional-door-rejoin/` | Verified lock hold, at least | Held sample after both join submissions | Returning / new session on B | Request / OK protobuf bytes |
| --- | ---: | ---: | --- | ---: |
| `lost-websocket/receipt.json` | 7,613.373 ms | 1,509.326 ms | 4 / 3 | 84 / 30 |
| `lost-webtransport/receipt.json` | 4,918.007 ms | 1,513.673 ms | 4 / 3 | 84 / 30 |

In each run the first accepted operation opened door 1002 under B's epoch 1, from revision 0 to 1. At the held sample both Welcomes had arrived. Neither new page had a manifest, a door entity or an enabled button. The returning writer's pending operation was still present in session storage. After its scene arrived, the writer displayed the pending operation and the verification button. A single click resubmitted the original 84-byte request, including sequence 1 and the same writer incarnation. The original and recovered 30-byte results were identical within each run. Four public views converged on the open door at revision 1. Only the writer displayed a private receipt.

Within each run, `door-before-disconnect.json`, `door-during.json` and `door-after.json` have identical bytes. The actual journal retained its inode, size and nanosecond modification time through the retry. `page-lost.json` records the suppressed OK, `rejoin-held.json` the saved pending data and both Welcomes, and `before-replay.json` the restored pending action before its trusted click. The new visitor's isolated tab and the returning writer's existing tab distinguish public scene recovery from per-tab receipt recovery.
