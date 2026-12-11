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

Both writers received one durable OK for door 1002, revision 1. Their DOM reported a confirmed open operation and a scene still at revision 0. The writer and observer rendered a closed hinge with angle zero. Once the walker owner resumed, all three original sessions observed scene revision 1 and a hinge angle of −74 degrees. Traveller 1258 retained its identity and home session. These two receipts measure the hinge after the ordinary Three.js render call; their probe did not sample framebuffer pixels. The hold durations include browser interactions and kernel checks.

The earlier client failed the independent action/replication ordering check in `door-state-control.log`, advancing the projected revision to 3 when only the receipt had arrived and the last published revision was 2. The current client passed the same check in `door-state-check.log`.
