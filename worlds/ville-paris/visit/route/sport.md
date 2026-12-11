<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Sporting visit in the browser

Open the shared route, join with a player credential and point the centre of the view at another player. Click **Marquer** or focus the canvas and press **Space**. The route shows a pending tag at the next animation frame. The server decides whether the tag reached a player, hit a course gate or missed. The received-tag counter is the controlling player's reliable replica. A shared interaction door can operate alongside this game. A visit offering only the game also works.

The course advertises `paris.tag_player/1` and `paris.tag_gate/1`. The browser reads their types and the two action messages from Welcome's descriptors. Each render places visible gates at their replicated transform and size and shows remote sporting players as capsules. Each new action targets the local actor with the epoch, tick and ray from the last rendered camera. A delayed frame, including a slow software render, can legitimately fall outside the server's historical window. The UI reports the server's decision or refusal.

Before sending, the browser saves the sequence, original target and encoded arguments under the gateway, principal and manifest in session storage. One tag can be outstanding per tab. A matching request ID confirms it. The UI keeps an unconfirmed operation across disconnect and page reload. After reauthentication, **Vérifier mon dernier tag** resends the original bytes and actor. A returned rejection is terminal. An unknown result or failed write remains available for explicit verification. Clearing tab storage discards the local operation. Server-side retention bounds how long an old operation can yield its original reply.

## Chromium oracle

Build the browser SDK and serve a cooked Grenelle visit. Put the sporting `paris-server` and `osage-dev-credential` in one directory. Supply a course bound to that manifest with an open line between the two spawn points. The fixture used a single moving gate at `[57,1,67]`, half extents `[0.2,1.7,0.4]`, travel `[0,0,0.5]` and period 80 ticks. Run from the repository root.

```sh
python3 worlds/ville-paris/visit/route/check-s5.py --source . \
  --manifest "$manifest" --bin-dir "$binaries" --tag-course "$course" \
  --output bench/out/browser-tag
```

The test runs WebSocket and WebTransport on separate Chromium profiles over the disposable S5 network. A trusted mouse click exercises the normal route button. The probe inserts an unrelated reply, holds the genuine SDK reply another 300 ms and samples the pending text on the next frame. A second authenticated SDK player tags the first. The test checks the received count and revision after rejoining and the presence of the corresponding course and player meshes. It then initiates another action at a render boundary and disconnects before its successful reply reaches the application. Following a reload, the user-triggered verification must send the same bytes and return the original commit tick, revision and target. Requests refused for an expired view during setup are separately counted.

The receipt gives click-to-send, click-to-next-frame and send-to-SDK-reply times for one trusted click per transport. The injected 300 ms applies after SDK receipt. Chromium uses SwiftShader and a 420 × 360 viewport. The measurements describe this host and do not establish a latency percentile. The loss hook models an absent result at the application boundary on a live connection. It leaves the impaired gateway and region running throughout both cells.

## Integrated sporting gateway

Chromium on the shared laptop ran the committed visit with the sporting server that enables immediate WebSocket sends. Each transport used an independent profile, one course gate and two players. At the first trusted click, the actual displayed view had expired in both runs. The measured values below include that correlated rejection. The test then acquired a live tag from the other player and replayed a separate committed action after a lost application reply. New scores and original result bytes survived reload on both transports.

| One trusted click per transport | WebSocket | WebTransport |
| --- | ---: | ---: |
| Click to local send | 2.3 ms | 3.5 ms |
| Click to first frame with pending status | 7.0 ms | 312.2 ms |
| Send to actual SDK reply | 100.5 ms | 100.4 ms |

The additional 300 ms test delay takes effect after SDK receipt. Both first frames displayed pending before the application delivered that reply. One sample on SwiftShader at 420 × 360 measures neither the distribution nor desktop presentation. The 312.2 ms wait for a frame and the two expired views remain visible in the receipt. A run without the rendering loop measures the gateway and region separately. [Three-client wire distributions](../../../../design/q15-sporting-network.md)

The captured UI source was `117c11c`, with the ordinary sporting server SHA-256 `29d49c2e8c7c5db92cc73e3f33f17931025daf8d79e135d4f3a6ac24c6747320`. The local log and receipt are under `bench/out/agent-roadmap/s4-ws-pacing/ui/`. The receipt SHA-256 is `c9286edf1c7a42c59057f93c9be7ea93269ff17810dbcc22863e4333acbd3732`.
