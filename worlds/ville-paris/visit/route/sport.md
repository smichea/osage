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
