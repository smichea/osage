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

## A rendered game across two regions

Open the ordinary route on gateway A with a player credential. The operator configures both named regions against the same visit, course, ID ledger, clock, geometry history and score journal. B owns the moving course gate in this trial. A displays the target and gate under B's original entity IDs. The shooter's page needs just its connection to A. [Regional server setup](../../../paris/server/sporting-visit.md)

Regional sessions advertise `paris.tag_display/1`. Each visible sporting entity supplies a reliable pose stamped with its simulation tick. After admission, the browser waits for the first reliable world-marker update and matching poses for all sporting entities currently in its replica. It draws the gate, the other players and the local player's eyes from that completed view. An independent transform datagram can arrive earlier or later. A click uses the assembly time of the frame actually drawn. It remains selectable for less than 200 ms, even if newer poses have arrived since the last draw. At 200 ms the client refuses a new tag from that frame. An incomplete world marker or a membership change retires the frame immediately. Once authority returns, the next draw supplies the new selectable frame. The server checks its own 200 ms rewind window at adjudication, so an image can still expire in transit. Replaying a pending operation uses the original stored bytes. [Frame assembly](tag.js) · [Three.js presentation and input](tag-view.js)

A camera cut takes effect on the first drawn frame with the new camera. In a 128 × 96 Chromium/SwiftShader fixture, a reused gate first occupied a horizontal 48 × 12 pixel rectangle at a quarter turn. A new absolute pose with its rotation omitted restored a vertical 12 × 48 rectangle. All 576 gate pixels and the background matched the explicit identity-quaternion control. The earlier renderer kept the horizontal image. The current server publishes absolute orientations for v1 readers. [Drawn pose](check-tag-frames.mjs) · [Input through the camera cut](check-tag-selection.mjs)

The trial used public replication on the mapped Bir-Hakeim bridge. A second authenticated SDK session moved the target on B. On A, the probe watched actual Three.js draw calls for the target and gate, checked the target's projection inside the camera frustum and compared the rendered poses, eye, direction and tick against the action sent by the production button and Space key. Each fresh gateway pair returned one credited touch followed by a blocked result. B reported one received tag at revision 1. [Chromium probe](check-regional-tag-view.mjs)

| S5 Chromium transport | Horizontal distance | Clear view → commit | Clear send → reply | Blocked view → commit | Blocked send → reply |
| --- | ---: | ---: | ---: | ---: | ---: |
| WebTransport | 99.975 m | 1261 → 1266 | 79.5 ms | 1285 → 1290 | 106.5 ms |
| WebSocket | 99.975 m | 1264 → 1268 | 115.8 ms | 1285 → 1290 | 103.8 ms |

These are four inputs on one SwiftShader host. The separate WebSocket loopback control refused one expired selection before accepting its clear and blocked views. Spatial replication retains its configured audience and range. At 100 m it excludes an ordinary nearby-only player from the shooter's view, while a global course gate remains eligible. This bridge measurement covers public replication. [Paris interest policy](../../../paris/world/src/spatial.rs)

With a built browser SDK, a sporting server, its development issuer and the full-support bridge manifest, run the following from the repository root. The network runner measures both gateway links inside its disposable S5 network namespace. Add `--local` with a separate output directory for the loopback control.

```sh
node worlds/ville-paris/visit/route/check-tag-frames.mjs
node worlds/ville-paris/visit/route/check-tag-selection.mjs
python3 worlds/ville-paris/check-tag-wire.py "$manifest" "$server" "$issuer" "$out" \
  --sdk-root "$built_checkout" --regional --route-view --bridge-100m \
  --transports webtransport websocket
```

The measured manifest is `27dcb01df65a83672865ba3ef61cc3d04d7cef980a24ed232efe6c82453be922`. The S5 server SHA-256 is `8c9ef2dec693d3ca1f434a2426cfc9698f145b4baac995fa3370ceef86868dfe`. The receipt at `bench/out/agent-roadmap/s5-regional-page/bridge-s5/receipt.json` has SHA-256 `6a50dbdf89e3816421798fb1b7acd5d625f03a8d490a869fc542031bc35105f3`.

## A displayed tag across a target handoff

Add `--target-handoff` to the two-region bridge command above. A hosts the shooter's browser and B admits the target. After the target walks 100 m and the clear and blocked controls complete, its original B connection submits two numbered neutral inputs. Both Paris processes use their shared walker journal and clock. The operator holds B's final tick with the gate clear, and Chromium sends a genuine Space press on the rendered target. After A acknowledges the checkpoint, the runner commits the transfer and releases the clock. The tag uses the displayed B geometry and checks the target's continuing identity on A at adjudication. [Operator and browser handoff probe](tag-view-handoff.mjs)

The runner asks `walker-owner-at` for the exact rendered and credited ticks, checks the original actor and both gateway session IDs, and compares the last stationary capsule on B with the first one drawn under A. The target's original socket then sends two numbered steps towards the shooter. A second rendered hit must credit the same target after that movement. The source region's capture, target acknowledgement, first executed tick, actual draw ticks, rays, results, score and numbered input acknowledgement are recorded in the receipt.

| S5 Chromium | Distance at the crossover click | Last drawn source tick, B epoch 1 | First executed tick on A, epoch 2 | Crossover credit tick on A | First tick drawn under A | View → credit after movement |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| WebSocket | 99.978 m | 1368 | 1369 | 1369 | 1369 | 1377 → 1383 |
| WebTransport | 99.979 m | 1368 | 1369 | 1369 | 1370 | 1405 → 1409 |

Both trials kept actor 1259 and session 1 on each original gateway, recorded less than 0.01 mm of positional difference for the stationary handoff, acknowledged input 4 after 13.33 cm of movement, and ended with three received tags. The WebSocket course also registered a blocked selection before its clear control, bringing the last revision to 5. WebTransport rejected one expired post-transfer view before the next fresh click succeeded at revision 4. These trials deliberately hold the cutover clock and establish ordering and identity. The ordinary continuously running course provides the latency measurements.

The repeated S5 run used server SHA-256 `f09b61800910ee221f2cfaf90239832c43f893ae08cc46c14bd9cbabda812577`. Its receipt at `bench/out/agent-roadmap/regional-score-and-handoff/page-s5-verified/receipt.json` has SHA-256 `c67a2b100e9924b10b07711d357b192e9e0959bf6b6176d34a65e9ef686977bc`.

With the compact pose encoding, Chromium hit actor 1259 across the same handoff at 99.979 m on WebSocket (B tick 1464 to A tick 1465) and 99.974 m on WebTransport (1368 to 1369). Both transports credited the crossover on A's first executed tick and kept the original target session through 13.33 cm of subsequent movement. Both finished with three received tags at revision 4. WebTransport also refused two expired views. The server SHA-256 was `8d160fed307c23d3d120551f43020d49e5cabe9340ffed444d183765937b89be`. The receipt at `bench/out/agent-roadmap/regional-sport-load/page-compact-handoff/receipt.json` has SHA-256 `b5e9cd555fb7ecf7664e4853672c103d6db0f14936409f2d79cd4d04709e29bd`.

## Walking across a bridge boundary while the decision is delayed

Run the regional bridge page command with `--boundary-handoff`. The shooter's Chromium page on A walks forward using W. The probe requests A→B only after consecutive drawn poses cross a fixed plane in the mapped bridge coordinates. Its horizontal normal follows the course axis and it passes through (52.3671, 65.6429) m. This test defines the line, and both engines use their ordinary movement and ownership schedules. The target stays about 100 m away on B. After B acknowledges the checkpoint, the operator lets the shared clock advance while withholding the decision. [Boundary and browser probe](tag-view-boundary.mjs)

| S5 transport | Draw ticks before → beyond the line | Clock ticks past the boundary before commit | Last source draw to first blank sporting frame | First tick owned by B | Next credited view → adjudication |
| --- | ---: | ---: | ---: | ---: | ---: |
| WebSocket | 1365 → 1367 | 21 | 176.9 ms | 1385 | 1503 → 1509 |
| WebTransport | 1313 → 1314 | 20 | 168.6 ms | 1330 | 1361 → 1367 |

In both runs the target and gate disappeared from the sporting layer, the button became disabled and pressing Space sent zero requests. The city remained loaded and both original sockets stayed connected. After the decision, shooter 1002 hit target 1259 at 99.00 m on WebSocket and 99.02 m on WebTransport. The target's received count rose from one to two at revision 3 in both cases. With Rust compilation running on the host, ten WebSocket attempts across the course reached the server after their view expired. WebTransport completed its three actions on the first attempt. Each transport qualified by preserving the order of the transfer, suppressing actions during the blank frame and crediting a fresh selection after the decision.

The frame interval starts at Chromium's first draw of the last visible source tick and ends at the first observed blank sporting draw. The 200 ms input deadline starts earlier, when the SDK assembles the image. A loaded control skipped the boundary draw entirely, so the probe measures the last tick actually drawn. The table uses client `8722e05`, which also withdraws a frame when a body loses its pose, and server SHA-256 `80c0c606986c252b9135c680b4f304dd2206f83d7a32741cc1af9ec9cfd03e23`. The full receipt at `bench/out/agent-roadmap/regional-sport-load/page-boundary-withdrawn/receipt.json` has SHA-256 `700c5a430c14c53923887a0aff1dd1daf91f2db4998f082f0f5054e7d0e43e5e`. The previous run with client `743850d` is preserved in the adjacent `page-boundary-selected/receipt.json` (SHA-256 `8a02812a7e717e2c2e6d2255c6182835227f8993b2ff6baf264ef68612671dbd`).

## The target walks across the boundary

Use `--target-boundary-handoff` with the regional bridge page command to open two ordinary route pages in Chromium. The target page connects to B in a visible frame alongside the shooter's page on A. Two trusted S-key presses on the target canvas drive its normal numbered walking inputs. The first takes the target about 90 m along the bridge, where the shooter scores a clear tag. The second carries it across a plane 95 m along the mapped bridge axis, through local (1.1526, −13.7757) m. The shooter and its camera stay in place. Its WebGL frames locate the moving target independently of the acknowledged foot positions read on the target's original connection. [Target page input and observation](tag-target-page.mjs) · [Transfer and image checks](tag-view-boundary.mjs)

| S5 transport | Target's acknowledged inputs across the line | Shooter's crossing draw ticks | Hit range before / after | First tick simulated by A | Last draw to blank sporting layer |
| --- | --- | --- | --- | ---: | ---: |
| WebSocket | 4197 → 4199 | 2655 → 2657 | 90.51 / 95.55 m | 2675 | 186.3 ms |
| WebTransport | 4240 → 4242 | 2700 → 2703 | 90.37 / 95.53 m | 2721 | 242.9 ms |

The target's two acknowledged foot positions went from 2.54 cm before the plane to 2.13 cm beyond it on both transports. The operator withheld the B→A decision for 19 clock ticks past the final source tick. The shooter lost the visible target and gate, the city remained loaded, and a trusted Space press while the button was disabled sent zero requests. On resumption, the first retained hit used the same target X/Z as the shooter's last pre-transfer draw. Both original connections stayed open. Shooter 1002 hit target 1259 again and the target's page showed two received tags at revision 3 on each transport. Five WebSocket attempts and three WebTransport attempts expired across the full course. The blank-frame times measure the interval between observed draws.

The complete receipt at `bench/out/agent-roadmap/regional-sport-load/target-pages-boundary-1/receipt.json` has SHA-256 `eda80f2dba6ea08d3e1e5d0d80fa9d33a95a34c4bbcdf349eee68418866633e3`. Both cells used the same server SHA-256 `80c0c606986c252b9135c680b4f304dd2206f83d7a32741cc1af9ec9cfd03e23` and probe revision `9f11ddb`.

### Suspending the incoming simulator before its first confirmed pose

Add `--suspend-incoming-target` to `--target-boundary-handoff`. The target walks across the same 95 m plane on the B page. Once A acknowledges the checkpoint, the probe uses Linux process signals on the two Paris processes it launched. B briefly stops so it cannot seal the next input batch before the operator commits B→A and stops A. B immediately resumes, seals that batch and waits for its answer. Throughout this window the external 30 Hz clock advances. The journal names A as the incoming owner, while `walker-owner-at` for the first scheduled tick still reports no confirmed execution. The receipt records both PIDs, each observed kernel state and the journal ticks. [Process and checkpoint probe](tag-incoming-suspension.mjs)

A hosts both the shooter's gateway and the incoming simulator. Suspending A stalls both in that process. Chromium continues drawing, ages the last sporting frame and disables the tag button. The probe presses Space on the shooter canvas, checks that the SDK sent zero tag requests and checks that both original browser sessions survive. B briefly stops a second time to keep the first resumed checkpoint available for inspection. Once A confirms it, the probe reads its tick, actor, applied walking input and 3D feet and computes the SHA-256 of its encoded bytes. Both processes then run freely. The first fresh frame drawn by the shooter may arrive later than that first confirmed tick. The probe compares their horizontal positions and verifies a fresh credited shot on the same two connections. [Two-page crossing checks](tag-view-boundary.mjs)

| S5 transport | Last source draw | A alone suspended | Clock at commit → check while A stopped | Last draw to first blank draw | First confirmed / first drawn A tick | Credited range / target score on B |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| WebSocket | 2720 | 676.5 ms | 2721 → 2741 | 217.9 ms | 2721 / 2722 | 95.41 m / 2 at revision 4 |
| WebTransport | 2723 | 693.9 ms | 2725 → 2745 | 201.9 ms | 2725 / 2726 | 95.58 m / 2 at revision 3 |

Actor 1259 crossed from −2.54 cm to +2.13 cm relative to the plane on each target page. In the outage window, A's kernel state was stopped, B had sealed that exact first input batch and both scores stayed unchanged. The first A checkpoints carried applied input 4269 on WebSocket and 4303 on WebTransport. Their horizontal positions matched the first A frames drawn on the shooter's page within 1 mm. Each original target page showed “Tags reçus : 2” after the fresh shot by actor 1002.

The complete receipt at `bench/out/agent-roadmap/regional-score-receivers/suspended-target/receipt.json` has SHA-256 `fb0c3d2b594395c38a602b9a9722428a368e08cf8c3eb4d3c19edd0e8da09424`. It records the first checkpoint byte hashes and all six kernel state observations per transport. Both cells used probe revision `645bfdd`, server SHA-256 `c976100784cf72afed044a96ae3eac64d3159b03496923d337e6b89124a0695f` and SDK session module SHA-256 `8957cb6d9c084689fb292637f304128d73d4bf8877525b01e93e62ddd26949a0`.

### Two pages with different reliable pose formats

Set `tag-display=suffix` in the shared route page URL to offer `paris.tag_display/1` on that connection. The gateway lists the selected component ID in its Welcome. The ordinary URL offers no compact component. A gateway that declines the offer continues sending absolute poses. [Visit handshake](shared.js)

To repeat the two-page suspension from the preceding section, add `--page-suffix-reader A` for a compact shooter or `--page-suffix-reader B` for a compact target. The other page uses the ordinary URL. The probe counts the actual reliable envelopes received on each existing session, then examines the absolute component bytes delivered to the application's listener. A real Space key on the focused shooter canvas records whether its button was disabled and whether a selectable target was present while A was suspended. The target page also records the text and revision of its displayed score. [Mixed-page probe](tag-page-format.mjs)

After SIGCONT, the probe records the first coherent render on each page. A renders the remote target as a capsule and records the centre and quaternion from the mesh submitted to Three.js. Its centre is 0.925 m above the authoritative feet. B represents its own target with a first-person camera 1.65 m above those feet and retains the body's quaternion in its received component. The probe compares the two receivers' reconstructed bytes at both observed ticks, including when their render loops select different ticks. These observations cover WebGL submission and DOM state. Pixel readback and physical display time are outside this measurement.

The first unguarded WebTransport trial observed A stopped, then the status command timed out after five seconds. The kernel lock owner was not recorded, so the trial does not identify which process held the transaction. If a process freezes while holding that shared file lock, another region or the status command can wait until the holder resumes. The completed trials below isolate suspension between transactions. For each SIGSTOP, the probe takes the same stable walker transaction lock, waits for the kernel to report the managed PID stopped, then releases the lock. B stays runnable through the measured incoming-owner outage and seals the first input batch. The operator clock continues advancing. [Transaction guard](tag-stop-between-transactions.py)

| S5 transport | Compact page | Target suffixes received there | First A checkpoint | First coherent draw, shooter / target | A alone stopped | Last draw to blank | Hit range |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| WebSocket | A, shooter | 2,249 | 2668 | 2670 / 2670 | 814.9 ms | 236.5 ms | 95.48 m |
| WebSocket | B, target | 2,347 | 2724 | 2724 / 2724 | 786.6 ms | 234.7 ms | 95.60 m |
| WebTransport | A, shooter | 2,231 | 2667 | 2669 / 2669 | 745.5 ms | 189.3 ms | 95.48 m |
| WebTransport | B, target | 2,275 | 2714 | 2714 / 2714 | 760.3 ms | 183.3 ms | 95.58 m |

In all four runs the target pose used for the first coherent draw was a real suffix on the compact connection and an absolute component change on the other. The absolute connection received zero suffixes. Both delivered exactly the same component bytes. All three coordinates and four quaternion components matched the resumed target checkpoint, including its non-identity rotation `[0, −0.9592729211, 0, 0.2824809551]` (rounded here). The twelve operator lock acquisitions took 0.15–0.38 ms to acquire and held the lock for 0.35–4.95 ms. The clock advanced 23–24 ticks during the observed outage. Pressing Space on the last withdrawn selection sent zero requests. Shooter 1002 then earned a new hit on target 1259. The same B page displayed “Tags reçus : 2” at revision 3 in every cell.

The four raw S5 receipts, input fingerprints, per-page pose hashes, first checkpoint and camera/mesh samples are indexed by `bench/out/agent-roadmap/regional-mixed-transport/mixed-page-results.json` (SHA-256 `423d2688b24ed99ac2680120a221c0d9410aa99a658f730ee739e83bcd4e67af`). The guarded probe is revision `925f987`, with server SHA-256 `b94e45ea3bc0a92f9caf064095d114f4c75f4629725c0c596b8d9050a4eed0e2`. The two preliminary WebSocket runs are preserved in `page-A-ws` and `page-B-ws`. The original WebTransport timeout and process logs are in `page-A-wt`.

### Frame intervals on two live sporting pages at 100 m

Run the regional 100 m route-view probe with WebTransport under S5 and add `--page-frame-window absolute` or `--page-frame-window compact-target`. A normal keyboard walk places the target 99.8–100 m from the shooter. The shooter clicks through the open gate and presses Space behind the closed gate. A third SDK session on B observes the credited revision. In compact mode only the target negotiates reliable display suffixes. The shooter and observer continue receiving absolute updates.

Chromium displayed both 1280 × 720 canvases side by side on SwiftShader. The probe saved a 2560 × 720 screenshot and recorded eight seconds of completed Three.js render calls on both pages. Intervals use consecutive render start timestamps from the same page. Each row below gives the shooter first and target second. Percentiles are nearest rank within that run. Raw rows also record sporting tick, visibility, camera, calls and triangles. [Render instrumentation](sport-frame-window.mjs)

| Target encoding | Distance (m) | Frames | Interval p50 (ms) | Interval p95 (ms) | Intervals over 33.3 ms |
|---|---:|---:|---:|---:|---:|
| absolute-1 | 99.869 | 23 / 23 | 295.8 / 295.7 | 487.4 / 486.6 | 22 / 22 |
| compact-1 | 99.892 | 24 / 24 | 319.0 / 318.2 | 541.0 / 542.7 | 23 / 23 |
| compact-2 | 99.916 | 25 / 25 | 295.5 / 295.6 | 501.4 / 501.9 | 23 / 23 |
| absolute-2 | 99.916 | 26 / 26 | 280.2 / 286.6 | 544.2 / 529.3 | 25 / 25 |

All sampled renders contained a sporting tick. The median scene submitted 12 draws and 6,580 triangles on A, and 71 draws and 11,805 triangles on B. The 96 successfully served asset paths and their hashes matched across runs, as did the server, SDK, course and Chromium version. Each page received its negotiated wire format during the measurement window. The observer continued receiving new complete ticks on the same session.

The compact target did not establish a consistent frame-time saving. Both encodings exceeded the 33.3 ms comparison on this shared host with two software-rendered views. A hardware GPU, the full district population and physical presentation timing remain unmeasured. The next rendering trial should instrument a single viewport on the reference laptop, then add the planned scene population with identical cameras and assets.

The four original receipts, screenshots and independent interval replay are indexed in `bench/out/agent-roadmap/regional-render-window/comparison.json` (SHA-256 `089dbc2d61bedfd5e74cd1bb97c8189e0f6733bbf21834796da55d34ffae11ce`).

### One visible sporting viewport, renderer thread and GPU timers

Run the regional 100 m route-view probe with WebTransport on the S5 profile. For a four-cell comparison use `--page-frame-window single-absolute`, then `single-compact` twice, then `single-absolute` again. The shooter uses the ordinary route page. Only this connection negotiates the compact display in the middle cells. The controlled target on B moves to the station through its own SDK session. The independent observer and the target use separate documents with no canvas. Both receive absolute values. The experiment checks their sessions, the trusted clear and blocked shots, the score revision and the negotiated updates during each eight-second window.

One 1280 × 720 canvas faced the target from the same point across all four runs. The sightlines matched exactly within each absolute/compact pair. The second pair turned 0.18° horizontally relative to the first. The median scene submission had 12 draw calls and 6,580 triangles. This is the mapped bridge with two players and the moving gate. All 96 successfully served asset paths matched by hash in the local replay. Each row below is one cell. CPU submission is elapsed time inside the instrumented Three.js render call. GPU time uses asynchronous WebGL2 elapsed queries inside that call. The renderer thread CPU column reports the cumulative CDP thread-time delta bracketing the window. These three clocks measure overlapping work. [Viewport instrumentation](sport-viewport-profile.mjs) · [Independent replay](../../check-sport-viewport.py)

| Shooter encoding | Renders | Frame interval p50 / p95 (ms) | Render call p95 (ms) | SwiftShader query p95 (ms) | Renderer thread CPU (ms) |
|---|---:|---:|---:|---:|---:|
| absolute-1 | 65 | 123.2 / 196.6 | 1.2 | 141.2 | 1206 |
| compact-1 | 64 | 121.5 / 147.6 | 1.2 | 130.9 | 1206 |
| compact-2 | 56 | 141.8 / 247.4 | 1.6 | 163.3 | 1182 |
| absolute-2 | 47 | 159.2 / 295.0 | 2.2 | 190.9 | 1153 |

All 232 timed draws returned a GPU sample. Both compact trials had a lower frame-interval p95 than their paired absolute trials (49.0 and 47.6 ms lower). All four exceeded the 33.3 ms comparison. Two observations per encoding on this shared software renderer leave the size and repeatability of this effect open. SwiftShader took much longer to execute the measured draws than the browser took to submit them. This software backend cannot establish performance on Iris Xe or assign all frame-interval time to the GPU. The preceding two-page trial also had a second live camera and its own input path, so the change in frame counts between the campaigns does not isolate the second camera's cost.

For the reference machine use the single-page modes with `--page-gpu system`. The probe records the renderer string and rejects a software fallback. Check the reported device against the reference and report unavailable/disjoint queries separately. To replay the four receipts run `python3 worlds/ville-paris/check-sport-viewport.py ROOT/absolute-1 ROOT/compact-1 ROOT/compact-2 ROOT/absolute-2`. The comparison at `bench/out/agent-roadmap/regional-single-viewport/comparison.json` has SHA-256 `1f467eeab7cf4e5a952232f5a4bac5b77609a20524cc7cbe80910518d525f993`. The per-path asset hashes are in `asset-hashes.json` (SHA-256 `6fafbe5ce24aa87cc69c5d79a534bfd955b52d268abf3b6555bb67f902b43979`).

### Experimental distant passer skeleton cadence

Append `?walker-animation=far-20hz` to the ordinary Grenelle route to opt in. A newly displayed passer keeps full cadence through 40 m. Beyond that, a stable clip speed is evaluated at most every 50 ms; full cadence resumes inside 32 m. Root transforms still follow every rendered frame, player rigs are always evaluated, and clip or speed changes evaluate immediately. Pending elapsed time is advanced using the speed that applied to each interval.

To compare the ordinary route on a foreground PC, add `frame-stats=1`, with or without `walker-animation=far-20hz`. The small on-canvas readout reports average callback rate (FPS), p95 between consecutive animation-frame callbacks, and the worst such interval over the recent 10 seconds. It begins after the first draw. Hidden tabs and graphics context loss clear the sample; a pause longer than one second starts a fresh sample. This is a browser animation-loop timing indicator, not a measurement of physical display presentation.

The deterministic Three.js rig replay uses the checked Grenelle asset manifest and verifies variable frame intervals, a clip change, same-clip speed changes, foreground return and a full-cadence player witness. It also replays an identical 20 m camera view in control and offscreen modes, turns the camera away for eight 16 ms steps, then turns back and checks the calf quaternion against the full-cadence witness. A second view puts the passer silhouette at the horizontal frustum edge:

```sh
node worlds/ville-paris/visit/route/check-passer-detail.mjs \
  ../osage/bench/out/agent-roadmap/district-walker-lod/final/manifests/6bd693ba2c9f9affcef0840fc25048010b841a2a9e51ffb52abcd90930b43f3a.json
```

On this rig replay, the original ten-frame distant interval made five mixer evaluations and accumulated 236 ms; the player made ten evaluations. With the camera turned away at 20 m, the offscreen mode made two evaluations over eight hidden frames, against eight in the full-cadence control. The first return draw evaluated once and produced the same calf quaternion as the control (component delta below 1e-8). At the frustum edge, the full silhouette bound kept the rig active and evaluated it once. Variable same-clip speeds yielded a 29.417773 ms action-time delta against an integrated 29.417773 ms. These deterministic calls measure rig work and pose correctness, not interactive frame time or FPS. A headless SwiftShader check rendered all 32 passers; its 623–625 ms observation windows reported no animation-frame callbacks and do not establish an FPS benefit.

The additional `?walker-animation=far-20hz-offscreen` mode combines the same temporal cadence with a conservative 1.25 m sphere around each passer's full height. A rig outside the camera frustum accumulates elapsed animation time; it is evaluated on the first draw after its silhouette re-enters. The test includes margin around the silhouette so a passer at a frustum edge remains active. Player rigs and audio updates keep their existing paths. This is experimental and has not established an FPS benefit.

When a speed change follows deferred frames within the same clip,
evaluate the pose once at the time-weighted mean playback speed.
For pending duration p at scale a and current duration d at scale b,
the mixer advances by p + d and the action advances by p a + d b.
Restore scale b after the update. On a clip change after a deferral,
stop the old action first and advance the empty mixer by the pending duration before activating the next
action. This preserves the mixer clock and the new clip's phase
without evaluating an invisible pose. The rig replay uses a 19 ms deferred
interval and a 27 ms interval at the new speed. It compares mixer
time, action time and calf rotation against a player with the same
clip history evaluated every draw (absolute tolerance 1e-8).

Use the same injected clock for the receipt of motion and the draw.
The earlier replay paired real receipt timestamps with simulated
draw times, so it could retain stale speed. Two fresh displacements
at 96 and 156 ms now keep the jog active in the moving case. The
distant passer evaluates four poses in ten draws, advancing its
mixer by 236 ms. The final 16 ms are carried to the foreground
return. The player evaluates all ten poses. With no refresh, the
actors still jog at 100 ms and return to idle at 116 ms. The passer
then evaluates five poses over ten draws and advances by 252 ms.
Check the position, rotation and scale of each joint against the
player after the initial jog, the transition to walking and the
speed change following a deferral. Advancing an empty mixer clock
counts as zero pose evaluations.

For an immediate clip change, activate the next action before stopping
the old one. The mixer retains their common joint bindings. No mixer
update runs between these operations. The two clips therefore do not
blend, and shared joints never return to their rest transforms during
the change. The replay counts quaternion writes on both skeletons at
the transition to walking and rejects a second write to any joint.
A comparison with the previous order gave 128 writes instead of 258
in each of four cases (with and without motion refresh, each with
and without offscreen deferral). The position, quaternion and scale
arrays of all 130 joints matched on each of 112 sampled draws.

### One interval search per pose

The offline sampler in `passer-pose.js` validates that every track
in a clip has the same strictly increasing key times. It samples
vectors and rotations into a caller-owned buffer. The
[walking trial](../door-fifo-wait.md#exact-pose-matches-in-one-draw)
found few opportunities to reuse whole poses across characters.
This experiment preserves the action time of each character.

Run the checked rig replay with the local manifest and optional
timing flag. The regular replay always checks the component values.

```sh
node worlds/ville-paris/visit/route/check-passer-detail.mjs "$manifest" --time-poses
```

On 2026-12-16, Node 26.12.0 on an Intel Core i5-1335U sampled
195 tracks per clip. The idle, walking and jogging clips had
76, 41 and 29 keys respectively. The maximum absolute component
difference from the individual Three.js interpolants was zero
across 1162 probes, including reverse traversal and end clamping.
The table reports median wall milliseconds per 2048 poses. Both
paths write to a packed Float64 buffer. Alternate evaluation order
across eight paired batches and discard the first two pairs.
Steady playback advances by 1/60 s and wraps at clip duration.
Shuffled playback visits a permutation of 2048 evenly spaced times.

| Clip | Steady individual | Steady shared | Shuffled individual | Shuffled shared |
| --- | ---: | ---: | ---: | ---: |
| Idle | 27.473 | 15.165 | 61.983 | 15.356 |
| Walk | 45.236 | 30.764 | 61.540 | 16.371 |
| Jog | 29.324 | 17.039 | 113.186 | 37.950 |

These CPU measurements exclude joint binding, matrix updates and
rendering. The host was shared. Keep the live mixer unchanged until
the joint application path has passed the same pose checks and
its cost is included in the comparison.

### Applying poses to the skeleton

Run the same manifest with `--time-joints` for the application
comparison. The untimed checks use both district body variants.
On 2026-12-16, 135 paired draws matched exactly across idle, jog
and walk transitions, speed changes, missed draws and foreground
return. Compare local translation, quaternion, scale, skinning
matrices, action time, mixer time and evaluation deltas after
loading. A further 180 steps with zero deltas and jumps across
multiple loops also had zero peak error.

The table reports median microseconds per pose on the same host
and Node version as above. Each batch begins with a fresh clone
and 96 untimed steps. Alternate the order, discard two rounds
and retain seven rounds of 1024 steps each. The switching case
changes clip every 16 steps. Matrix rows include world transforms
and skeleton updates. Loading, binding and rendering are excluded.

| Work | Mixer wall | Shared wall | Mixer thread CPU | Shared thread CPU |
| --- | ---: | ---: | ---: | ---: |
| Walk | 79.906 | 38.903 | 78.316 | 38.014 |
| Walk with matrices | 100.715 | 99.197 | 97.836 | 97.134 |
| Switch | 48.385 | 42.684 | 46.692 | 39.612 |
| Switch with matrices | 172.449 | 133.236 | 168.637 | 131.645 |

The steady walk with matrices was nearly tied. Earlier wall-time
runs reversed the ordering for steady walking on this shared host.
Keep the mixer as the default. The private WebTransport frame
experiment can set `OSAGE_DOOR_POSES=shared` to request
`walker-poses=shared` on the walker. Only passers with complete,
unambiguous joint bindings use it. Players keep their mixer.
Check `shared_evaluations` and `mixer_passers` in the rig report
before interpreting any timing differences.

### Direct joint writes for a recorded crowd

The shared player groups the three channels by bone and computes
the interval once per actor. It writes the two vectors in place
and uses four scratch doubles for quaternion interpolation. Each
bone still receives its quaternion change notification and its
world matrix update flag. The player mixer and scheduling rules
are unchanged.

```sh
trace=bench/out/agent-roadmap/walk-presentation-aCnsAJ/trial/network-trace.json
node worlds/ville-paris/visit/route/check-passer-detail.mjs "$manifest" --time-crowd "$trace" 156
```

The check uses two independent clones per recorded passer. It
starts both paths at the recorded action time on the indicated
body and clip. Compare each component and clock exactly on entry
and after each batch of 128 advances at 60 Hz. Keep clips fixed.
This models subsequent fresh updates at unit speed. It does not
reconstruct subsequent network commands. The buffered reference
samples the complete pose then writes all tracks in order.
It knows its clip in advance. The direct player performs its
ordinary action lookup and input checks.

Alternate the order on each of twelve rounds, discard two warmup
rounds and report the median time per group. Measure sampling
alone and reapplying one sampled buffer in separate batches.
Those medians cannot be added to predict the paired result.
Loading, binding, world matrix calculation, skinning, rendering
and browser scheduling are outside the timed region.

### Rotation writes and hair hierarchy

The same crowd command precomputes 128 consecutive poses per
actor starting from the recorded clocks, with the first sample
one step later. Count adjacent rotations whose four components
match exactly, including signed zero. Measure vector writes,
bone quaternion writes with their matrix flag, standalone
quaternion writes and standalone writes with Euler conversion.
Rotate the starting path each round, discard four warmup rounds
and retain twelve. Verify the last components and Euler angles
of each batch. Independent quaternions are timing controls only.

After successful shared binding each hair mesh follows body joints.
Detach a private hair bone branch only when it contains exclusively
bones and none are still referenced by a hair skin. Preserve
branches with attachments, all body bones and player hierarchies.
The asset replay covers five hair styles across the two body types
using appearances with embedded textures. It checks mesh transforms,
inverse bind matrices, joint components and skinning matrices.

Add `--time-trees` to the crowd command to compare complete
hierarchies with trimmed clones. Use one hair style per body
because the trace records body IDs without hair IDs. Move each
actor root and force a world update on each of 128 steps per
batch. Use the same alternating rounds as the buffered comparison.
Verify mesh transforms and skinning matrices outside the timing
window. No animation sampling or GPU execution is timed here.

### Hair branches in software Chromium

Run the following with the same local Grenelle manifest cooked
with detail levels. The script starts a temporary loopback visit
server and a fresh headless Chromium profile. It requires the
SwiftShader renderer and a 1280 × 720 drawing surface.

```sh
node worlds/ville-paris/visit/route/check-passer-hair.mjs "$manifest"
```

The 32 passers use look seeds 0 through 31 and the shared joint
player. A player behind the group camera uses the ordinary mixer.
Capture the hair bone roots before binding. Compare the production
scene with those same roots attached again. Each pair uses a
single animation time, camera and set of mesh instances. Reverse
the order for the close view. Compare the exact submitted mesh
list, draw counts, triangles, transforms, skinning matrices, RGBA
bytes and compositor screenshots. Hide the hair meshes as a
sensitivity check in both forward views. The reverse view shows
only the player. A submitted mesh can still be occluded.

In the reverse view, alternate full and trimmed hierarchies. For
forced scene updates, discard four warmup pairs and time ten
pairs of batches of 24. For renderer submission, discard eight
warmup pairs and time twenty pairs of individual render calls.
Read one pixel after each timed call to drain prior work. Include
Three.js scene updates, frustum traversal and WebGL submission
inside the renderer interval. The paired median is computed from
the individual differences. Keep the two measurements separate
because submission already includes scene updates.

### Hair branches with the Grenelle district

Pass the archived trace and draw index after the manifest. Keep
the matching `page-states.json` beside the trace. The fixture
expects an open door, one visible idle player, 32 sampled passers
and the ordinary low-power WebGL context without antialiasing.

```sh
trace=bench/out/agent-roadmap/walk-presentation-aCnsAJ/trial/network-trace.json
node worlds/ville-paris/visit/route/check-passer-hair.mjs "$manifest" "$trace" 156
```

Load the checked district GLB, daylight conditions and door.
Restore the camera projection, rotation, eye and drawing buffer.
Check the open leaf endpoint. The active session supplies the
player look seed. Apply the recorded player foot, root rotation,
clip and action time. Match each passer body and sample its clip
at its recorded action time. Offscreen locations and hair seeds
are unavailable. Use distinct matching body seeds behind the
camera, one inside the 35 m contact shadow radius. This fixture
was chosen to match the recorded draw counts. It cannot verify
the original offscreen placements.

Require that hiding the district changes the framebuffer. Compare
the restored and trimmed hierarchies at one fixed pose, including
the visible meshes, skinning, browser screenshot and framebuffer.
Require the recorded call and triangle counts on every draw.

Render on 56 consecutive animation callbacks in repeated full,
trimmed, trimmed, full order. Switch branches before starting the
renderer timer. Keep WebGL readbacks outside this series. Mark
each renderer return and use the [walking presentation join](walk-presented.mjs)
to identify fully presented frames. Leave missing links explicit.
Discard eight warmup draws, pair adjacent draws and subtract
trimmed from full. Use every pair for renderer cost and only
complete pairs for presentation. Add the page-clock render duration
to the trace-clock interval from the mark to presentation to
estimate render entry to feedback. Positive savings favour trimming.
Individual stage medians need not sum to the total median.

### Charging a camera sweep to the trimmed hierarchy

The optional sweep uses the guarded slot in the
[projection capacity report](../door-fifo-wait.md#passer-pose-reuse-on-inserted-projections).
Use the same archive, manifest and locally built motion kernel
for both commands.

```sh
root=bench/out/agent-roadmap/walk-presentation-aCnsAJ
wasm=target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm
python3 worlds/ville-paris/check-door-notice-draws.py --travel-limits \
  "$root/trial" "$manifest" "$wasm" "$root/control" > "$root/capacity.json"
node worlds/ville-paris/visit/route/check-passer-hair.mjs "$manifest" \
  "$root/trial/network-trace.json" 156 --sweep "$root/capacity.json"
```

Check the proposed start with the full fresh-pose window against
the original callback schedule. Rebuild the path from acknowledged
motion and pending inputs in Node. Require agreement with the saved
collision replay including the final gaps. In Chromium verify the
served walker, view, Rapier and motion kernel hashes against the
receipt. Use the already calculated path endpoint for this draw.
Seed an independent camera capsule at the recorded foot and apply
the normal four-step limit against the open panel. Keep vertical
eye offset and orientation unchanged.

The full hierarchy draws the precomputed destination. The trimmed
hierarchy pays for constructing the camera view, seeding the prior
foot, sweeping, checking the result within one micrometre and
applying it. Require matching transforms and pixels between arms,
and different pixels from the preceding camera. Repeat the same
transition from the same foot every time. No input, actor clock
or network state advances between trials.

`renderMs` excludes camera work. `workMs` includes it, as do
`workSavingMs`, `submitSavingMs` and `totalSavingMs`. The two
0.721 ms counts report render-only and combined savings. The
guarded start sets the simulation interval. The browser does not
attempt to schedule inside the historical gap.

### Idle camera preparation

Use `--idle-sweep` in place of `--sweep` with the same capacity
report. Request one real Chromium idle callback before the next
trimmed draw. No timeout or artificial pause forces the callback
to run. Allow preparation only with at least 6 ms remaining.
Count a late callback when it has not started before the draw,
and a short callback when its budget falls below the threshold.
Measure idle work separately. The draw interval includes the
synchronous sweep on a miss. Keep the same four-step replay and
projected pixel comparison.

The private walker accepts `walk-sweep=idle` with
`walk-opening=frame` and either `walk-path=prefix` or
`walk-path=idle`. Only a projected animation draw can request
preparation. Keep the animation clock, independent prefix walker
and input stream unchanged. A different target, grant, predictor,
panel, collision context or travel limit discards the pending
result. A late draw uses its actual timestamp.

Use `walk-opening=frame&walk-path=idle&walk-sweep=prefix` on
the private walker to request one admitted chunk after a projected
draw instead of recursive preparation on acknowledgements. With
at least 6 ms left after the chunk, prepare the camera sweep in
the same callback. The next draw can reuse the path alone.

For a recorded exact prediction, pass the next draw index and
`--prefix-sweep CAPACITY` to `check-passer-hair.mjs`. Supply the
notice report with travel limits and preparation replay. Both
arms pay for extending the path. Only the trimmed arm requests
idle time before drawing.

Use `walk-opening=frame&walk-path=ack` to charge one admitted
input to each accepted pose. This private moving-visit experiment
uses its own collision walker and excludes idle preparation.
Keep the same frozen input sequence. Measure the extra work
between reconciliation and the next draw with `--path-slots`.
Compare against `walk-path=prefix` with `--compare-path`.

Use `walk-opening=frame&walk-path=posted` to post one background
task after the first accepted private notice. The independent
walker builds at most four additional admitted points before the
next draw. A missing scheduler leaves synchronous construction
unchanged. Check `noticeTasks` and `openingPaths` together using
`--path-slots TRIAL MANIFEST WASM [CONTROL]`.

Use `walk-opening=frame&walk-path=direct` to update the dedicated
path capsule after each open-panel sweep without stepping the
whole world. Only the single-body path walker is eligible.
Check cumulative updates on every extension with `--path-slots`.
Run `check-walk-starts.mjs MANIFEST WASM TRIAL --opening-commits`
to compare complete contacts and paired construction times.
