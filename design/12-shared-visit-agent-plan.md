<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Bir-Hakeim shared visit — agent study and development plan

The shared ground visit is integrated on local main. Cold and warm visits on WebSocket and WebTransport carry the same manifest, object ID, door revision and 3,399-step contact trace across a browser, native watcher and delegated agent. The original review below records the starting point at `3601393`. The execution receipts follow the plan.

## Current assignments

| Owner | Evidence that determines the next step | Deliverable |
|---|---|---|
| Region replication | With 31 players and one observer on the populated quay, all 248 player measurements stayed within 16,000 B/s. With the server pinned to four shared laptop cores and the generator on other cores, the tick p99 exceeded 25 ms in seven of ten phases. A further S5/WT trial with two verified 60 Hz walker substeps per region tick measured p99 of 30.09 ms stationary and 67.26 ms moving on the shared host. | Repeat the two-substep fixture on four dedicated vCPUs. Measure how to bound queue residence during continuous movement on the fixed region. Suppressing confirmed idle browser inputs empties the queue at restart, but the fixed queue can again add 100.5 ms in motion. Both experimental options remain opt-in. Run the full S3 population once the junction ground surface is ready. [CPU and scheduling measurements](q14-region-interest.md#s5wt-tick-cpu-and-scheduling-on-four-logical-cpus) · [Two-substep trial](q14-region-interest.md#two-60-hz-walker-substeps-on-the-populated-quay) |
| Walking and rendering | Six native trials at 24 frames/s passed with the 60 Hz input clock. The shared browser now moves the region's controlled actor and reconciles the Rapier capsule with numbered input acknowledgements. At the same server timestamp the browser exceeded 10 cm at p95 in some S5 trials. Iris Xe presented 28.7 frames/s on the shared headless host. | Repeat the post-recovery motion trial after the next queue change. In the integrated confirmed-idle run, browser p95 error after resuming was 18.56 cm on WebSocket and 11.61 cm on WebTransport against the 10 cm goal. Repeat the frame trial with a desktop compositor on an idle host and measure native pedestrian foot motion. [Browser prediction](../worlds/ville-paris/visit/route/prediction.md) · [Browser presentation](../worlds/ville-paris/visit/export-block.md#webgl2-presentation-on-the-interactive-ground-visit) · [Remote pedestrian measurements](q14-region-interest.md#remote-pedestrians-in-the-32-session-corridor) |
| Ground and city production | The bridge-to-quay patrol admits 32 of 32. The mapped boulevard admits zero. Recolouring one panel publishes 2,269 bytes. A 10 cm change to one ground reference updates 1,361 grid cells and publishes 1,883,847 bytes. | Obtain the approved junction measurements before extending collision. For Q19, record authoring hours and transferred bytes for the first measured geometry edit on the next block. [Junction and production evidence](#junction-coverage-and-the-next-content-dependency) |
| Integration and review | On the ground route, Chromium recovered the other player's door edit after WebGL context loss. Replacing the manifest cancelled the old visual download and reloading joined the new region on both S5 transports. Replaying the pinned static scene without a gateway reproduced the live 3,399-step input and contact trace. Three of eleven roof window centres remain outside the 0.50 m band. | Keep the three-client outage regression and review the three roof outliers. Gate 2 remains with the maintainer. [Browser and gate measurements](../worlds/ville-paris/visit/export-block.md) |
| District paging and descent | Paged and resident Rapier agree within 1 cm and on the exact tick for three mapped first contacts. Two trajectories start 600 m above local terrain. The side approach reaches the lower deck within 2.2 mm horizontally of the upper-deck contact. Only 8 of 1,600 sampled points in the 2 × 2 km district have mapped collision. | Extend the source and collision checks to the adjacent surveyed tile once its inputs are approved. The mapped skyline, camera cut, two simultaneous cameras and full triangle workload remain open. [S1 replay and four views](../worlds/ville-paris/visit/s1-local.md) |

## Initial project review at 3601393

| Area | Evidence and consequence |
|---|---|
| Engine and controls | The Rust server, world-module interface and SDK, TypeScript SDK, three.js clients, agent delegation and device bridge already exist. Kart provides deterministic physics and a frame bench. Bistro provides a lighting control. Give the mapped Bir-Hakeim route its own scene ID and receipt. [Workspace](../Cargo.toml) · [Kart bench](../bench/README.md) · [Delivery order](11-roadmap-review.md) |
| Geography and contact | The route study reports 93.46 m, 3,399 supported steps and the same trajectory with the detailed visual delayed until 79.53 m. D-249 supersedes the earlier roof figures. Median absolute error is 0.06 m, maximum 3.55 m, and 8 of 11 window centres are within 0.50 m. The maintainer owns Gate 2. The ground route can support development while the reviewer considers the roof. [Route study](11-roadmap-review.md) · [Decision history](decisions.md) |
| Interaction | The browser prototype at / polls the Python HTTP service, which owns and persists the door revision. The native HTTP module exists in source but its binary does not wire it in. The ground route at /route.html also needs the door. The gateway now announces the configured URL and Paris origin. Orientation and the identity of the content manifest remain open in D-250. The HTTP fixture and gateway test exercise different contracts. [Service](../worlds/ville-paris/serve-visit.py) · [Native client](../worlds/ville-paris/src/visit.rs) · [Browser](../worlds/ville-paris/visit/visit.js) · [Gateway test](../crates/osage-server/tests/end_to_end.rs) |
| Verification and handoff | Local checks on the inspected working tree passed concurrent HTTP retries, invalid input, restart and reconnect, and found zero issues across 122 knowledge cards. The PR workflow lists selected crates and client tests. The shared-visit scenario needs its own end-to-end check. Two inputs cited by the earlier review, design/10-road-to-the-bar.md and research/13-aholo3d.md, are absent from this checkout. Confirm their provenance before using their estimates. [HTTP check](../worlds/ville-paris/check-visit.py) · [CI jobs](../.github/workflows/ci.yml) |

## First iteration

Deliver one repeatable visit. A person opens grenelle-door from one client. A second client and a delegated read-only observer see the same object ID, revision and state. Reconnecting during the operation converges to the committed result. Use the existing door fixture and the cooked ground route. Record which scene and content revision each client actually loaded.

| Owner | Study first | Development deliverable and acceptance |
|---|---|---|
| A — evidence and integration | Inventory the tracked inputs and locally cooked files. Identify regeneration steps and missing sources. Replay the route on a named machine. Assemble Gate 1 images, Gate 2 per-window residuals and Gate 3 support traces for the maintainer. | Own scenario runner and CI selection. Produce one receipt per revision with content hashes, client versions, cache condition, network profile, join time, transferred bytes and contact trace. A second worktree can reproduce the HTTP control and the shared event. |
| B — content and coordinates | Trace the exported block origin and axes through the Paris server, Welcome and both SDKs. Establish the vertical datum and define the quaternion convention against known local points. Identify which manifest names the geometry and contact files. | Own the content descriptor, fixture and compatibility test. Both SDKs resolve the same manifest and place the same landmarks. Test a changed digest, an absent optional field and a basic v0 join. Record actual position errors. [Descriptor](../spec/proto/osage/v0/protocol.proto) · [Export](../worlds/ville-paris/visit/export-block.md) |
| C — authoritative interaction | Follow the existing HTTP fixture, Paris world and reliable request/result path. Write down the actor, sequence, state revision, permission and reconnect semantics for this one object. | Own the world action, persistence and server tests. Duplicate delivery, including a retry after commit and before reply, produces one transition. A read-only observer sees the outcome. Two clients rejoining see the same authoritative revision. [Q15](07-city-scale-quality.md#q15--one-authoritative-answer-to-a-shared-interaction) |
| D — native, web and headless clients | Trace the ordinary launch path of each viewer. Identify where it acquires content, subscribes to state and discards stale replies. Capture a baseline using the existing HTTP fixture. | Own client integration. On the shared route, show pending and confirmed state, start either viewer first, reconnect each, and compare their logs with the observer. Exercise WebTransport and WebSocket fallback. Keep the delayed-visual contact control. [Visit UI](../worlds/ville-paris/visit/visit.js) · [Route oracle](../worlds/ville-paris/visit/route/check-walk.mjs) |

**Order and dependencies.** Start all four studies together. A publishes the baseline and missing-input list. B and C agree a short example of the descriptor, stable door ID and action/result with D. B owns changes to the shared descriptor and SDK representation, C owns world-action semantics. D can implement against that example while the two providers finish. Integrate the descriptor first, then one successful action, then retry and reconnect. A runs the same scenario under S5 with the prescribed seed, 20 Mbit/s, 80 ms RTT, jitter and loss, recording the two-second disconnect separately. Compare cold and warm joins on the same revision. Each handoff includes a command, its result and any missing fixture. [S5 and qualification programme](07-city-scale-quality.md)

**Review and next decision.** The maintainer records the Gate 2 disposition separately from acceptance of the shared visit. The first iteration proves one interaction across clients. Full spatial interest and prediction (Q14), the complete Q15 sporting scenario and two-region handoff (Q16) each retain their own acceptance tests. After the visit, measure one populated junction and the cost of rebuilding a block after a door change. Use those receipts to size the next rendering, simulation, audio and city-production assignments. Keep the existing gaze, Kart lighting and pedestrian work on their own review paths. Re-estimate effort after reproducing the route from a clean checkout and measuring the first cross-client join.

**Review scope.** This is a repository and contract review. The full Rust and npm suites, dependency audit, GPU benchmarks and impaired-network client runs were outside the checks executed here. Report their results on the integration revision when implementing the corresponding changes.

## Future study

Review [zhoujingyu.com](https://zhoujingyu.com/) for work relevant to Osage.

## First study results, 11 December 2026

Four studies ran on 3601393. The evidence lane used an i5-1335U on Linux, headless Chromium 155 with SwiftShader, Node 26 and the local dependency cache. The service test passed in two independent worktrees. The browser walked 93.46 m in 3,399 steps with zero unsupported steps. Withholding the visual GLB until 79.53 m gave an identical physical trace. Removing the quay collider caused loss of support at 53.30 m.

The cached reference GLB has SHA-256 629d36e53241dacec67abc095f3a6fee5ee3a6e02c4b953fa97fbcbb145e5132. Rebuilding the route from the tracked fixture and map sources with locally staged facade.glb, eval-poses.json and heights.json produced c38b21a3db9a823d03eb7f687bb5b6e77c3110ec672a66e844396c4c18f330c4. The rebuilt GLB contains three additional visual road nodes. Comparing both route and collision JSON files as data found only the scene digest changed. The replay passed on both content revisions. Preserve both content hashes in comparisons.

| Workstream | Finding and first implementation step |
|---|---|
| B, scene identity | The default Paris server loads Bistro walking data and announces Grenelle coordinates. Select the simulated scene and content together. Use two local landmark controls and verify the vertical conversion before populating an ellipsoidal height. Carry the immutable manifest digest in the Paris world component. [Content contract proposal](shared-visit-content-study.md) |
| C, authority | The region rejects an unknown world action. A delayed repeat of an old HTTP opening after a close and restart reopens the door at revision 3. In the proposed protocol the duplicate receives its original result, and the live state remains closed at revision 2. [Action contract and five acceptance cases](shared-visit-door-study.md) |
| D, clients | Wire the module into the ordinary native binary and attach the door to /route.html. On disconnect, invalidate the headless observer's cached replica until the new session delivers state. Test a disconnect after server commit and before the reply, through WebTransport and WebSocket, and compare object ID, content digest and revision across all three clients. [Native entry point](../worlds/ville-paris/src/main.rs) · [Route client](../worlds/ville-paris/visit/route/client.js) · [Observer](../crates/osage-agent/src/lib.rs) |

The first integration test should start the selected Grenelle scene, resolve its manifest, then observe one reliable door transition from each client. Keep the HTTP retry witness and delayed-visual replay as independent regression tests.

## Integrated pilot, 11 December 2026

The shared scene now starts from a verified manifest and a region-owned door at the mapped hinge. The first addressed gateway test and browser trials use the ground route. The nominal browser trial dropped the first action receipt after the server commit. The browser read the new state on reconnect, sent no automatic retry and recovered the original result on an explicit request. The WebSocket trial advanced revision 0 to 1, the subsequent WebTransport trial advanced 1 to 2, and both ended on the quay after 3,399 steps. The delegated MCP observer reported the same closed door at revision 2 and the mapped hinge (112.875, 0.100926, 88.875) m. [Reproduction and client entry points](../worlds/ville-paris/visit/export-block.md)

Separate Chromium 155 cold/warm profiles used one run per cell on the same i5-1335U. Times below run from form submission until the visual is ready. Transfer sizes cover the manifest and objects as reported by Resource Timing. These observations establish functioning paths and cache reuse. They do not estimate tail latency.

| Link and content | WebSocket cold / warm | WebTransport cold / warm | Cold / warm content bytes |
|---|---|---|---|
| Loopback, original ground bundle | 997 / 1,038 ms | 1,091 / 1,042 ms | 1,668,733 / 0 |
| S5 impairment, stepped-roof bundle | 4,011 / 1,465 ms | 3,946 / 2,193 ms | 2,008,704 / 0 |

S5 here covers the ground route in an isolated network namespace. Each trial crossed a two-second interruption and recovered the committed revision. The stepped-roof bundle uses regenerated contact data. Roof approval, the full S1/S4 programme and the ellipsoidal origin remain separate decisions. Two visible building vertices agree between the native glTF reader and Three.js to within 9 micrometres of the cooked reference. That figure measures coordinate transfer through the file. [Coordinate controls and source data](../worlds/ville-paris/visit/reference/frame-controls.json)

### Cost of a door edit in the published block

On revision `9854e28`, five runs on the i5-1335U repackaged the original ground bundle from its locally exported inputs. Each run started with an empty output directory and HTTP object cache. The OS page cache was retained, and a native build was running on the machine. The edit changed one colour channel on the moving panel. The HTTP check fetched the new manifest and door by digest and verified the previous revision was still readable.

| Build | New file payload | HTTP body bytes | Median cook time |
|---|---:|---:|---:|
| Initial | 1,881,394 B | 1,881,394 B | 517 ms |
| Same inputs | 0 B | 0 B | 515 ms |
| Edited panel | 2,269 B | 2,269 B | 515 ms |

The new manifest accounts for 1,373 B and the door for 896 B. Geometry, route and contacts kept their original hashes. These timings cover the packaging subprocess. Geometry authoring and export happen upstream. Reproduce from the repository root with `python3 worlds/ville-paris/visit/route/check-block-cook.py --route bench/out/grenelle-route --output bench/out/block-cook.json`. The JSON records input hashes, all five timing triplets and per-file byte counts. [Cook and HTTP oracle](../worlds/ville-paris/visit/route/check-block-cook.py)

#### From staged sources to a published revision

At `9ff1725` the source trial read the façade GLB, calibrated poses, Bir-Hakeim fixture, bridge and block GeoJSON and sampled heights. Together they occupied 1,389,535 B. Five independent assemblies on Linux produced the same 1,363,020 B district GLB (`c38b21a3db9a823d03eb7f687bb5b6e77c3110ec672a66e844396c4c18f330c4`), 5,522 B route and 299,014 B contact export with 37 shapes and 2,474 triangles. The inputs start after photographic calibration, façade construction and elevation acquisition. Historical authoring and repair hours are unknown.

| Command or phase | Median subprocess wall time | Observed logical content reads | Published payload / HTTP body | Grid builds |
|---|---:|---:|---:|---:|
| Assemble route from six inputs | 3,096 ms | 4,040,075 B | — | — |
| Export contact from assembled route | 371 ms | 1,368,542 B | — | — |
| Package into empty store | 291 ms | 1,972,985 B | 1,883,986 B / 1,883,986 B | 1 |
| Edit panel colour, package | 280 ms | 3,854,702 B | 2,269 B / 2,269 B | 1 |
| Package edited sources again | 289 ms | 3,856,971 B | 0 B / 0 B | 1 |

The median sum of the three initial commands within each trial was **3.670 s** including interpreter startup, on the i5-1335U with the OS page cache retained. Rust compilation was active on the same host. The benchmark invoked only the packaging command after editing the moving panel's red channel in a scratch copy of `visit/door.json` (39 → 99). The edit preserved the authored ID `grenelle-door` and the hinge at (112.875, 0.101, 88.875) m. It changed the 896 B door object and the 1,373 B manifest. Five other content addresses stayed identical. These trials did not start a simulation server or issue an open-door command. Live opening advances the replicated state revision.

The separate instrumented replay followed the same manifest sequence. It counted complete data-file reads through pathlib and bytes consumed by file hashing. These are logical payload bytes and exclude interpreter and library loading, filesystem metadata and HTTP verification. The counts do not measure physical disk traffic. Assembly read all six inputs and hashed the façade, bridge fixture and resulting GLB. On the panel edit the packager read the visual, route, contact and door sources, decoded route and contact from the store, and read 1,881,717 B to verify the five existing files. It recalculated the 261 × 205 ground grid. The next call verified all seven existing files and calculated the grid again. Q19 therefore has evidence for selective publication of this door edit. Selective computation still needs a dependency key for the grid, its placement result and its generating code, tested against changes in supporting geometry, route data and cooker version. The operator chose which upstream commands to rerun in this trial.

With the local geometry Python environment (NumPy, SciPy and OpenCV), use the command below. The work directory must be new. It retains the independently assembled routes, both published generations and the per-stage traces. The JSON includes input and output hashes, each subprocess timing, HTTP body counts and individual logical reads.

```sh
python worlds/ville-paris/visit/route/check-block-cook.py \
    --rebuild-from bench/out/mcjp-recalage bench/out/grenelle-route/heights.json \
    --output bench/out/q19/source-cook.json --keep-work bench/out/q19/source-trials
```

#### Reusing the verified walk grid

Six trials per cooker repeated the source command above, with groups of three run in the order baseline, cache, cache, baseline. The baseline packager was byte-identical to `4abf28c`. The same i5-1335U and local geometry environment assembled each trial from scratch. The OS page cache was retained and other builds shared the CPU. The two versions produced identical route, collision, grid, door and manifest bytes in every trial. Both published `9a8e177d3b7d53dbfd3bac7f6244bfdd45cf713fc4e1f03c7acc475849affecb` initially and `0a49aca3569bf430baf130f29499458ea763a5c2f6b86d8ae0cc35907547d8ec` after the panel edit.

| Packaging step | Grid builds before / after | Logical bytes read before / after | Median wall before / after | New public bytes |
|---|---:|---:|---:|---:|
| First publication | 1 / 1 | 1,972,985 / 1,668,449 | 353 / 387 ms | 1,883,986 |
| Edit panel colour | 1 / 0 | 3,854,702 / 3,550,531 | 344 / 166 ms | 2,269 |
| Repeat edited input | 1 / 0 | 3,856,971 / 3,552,800 | 280 / 143 ms | 0 |

On a hit the packaging process reads a 365 B private record and verifies the two grid files against their SHA-256 hashes. It still reads all three staged files and verifies existing public content. Initial publication avoids rereading the route and contact JSON from the public store. Median CPU times for initial, edited and repeated packaging were 326 / 360 ms, 333 / 161 ms and 273 / 139 ms before / after. Counting initial assembly and contact export, the median sum was 3.592 / 3.556 s. Initial timings varied under concurrent compilation. The measured improvement concerns a content edit that leaves street geometry unchanged.

The local cache lives beside its output store in `.<store-name>-walk-cache/`. Its key covers the visual, route, collision export, loaded cooker code and Python/platform identity. Changing any of them triggers a fresh rasterization. A checkout move may also invalidate the key. A checksummed record binds the key to the two object digests and the door hinge. The cache uses the same local trust boundary as the cooker. Publishing checks each referenced object and repairs a missing or corrupt grid by rebuilding from source. Atomic replacements allow simultaneous cooks to publish identical output, although workers can duplicate work on a cold miss. A read-only cache or missing index still permits a cold cook. The ordinary HTTP manifest and object paths are unchanged. Run `python3 -m unittest discover -s worlds/ville-paris -p test_visit_bundle.py` for same-size corruption, source and recipe invalidation, and concurrent full builds. [Cooker](../worlds/ville-paris/visit_bundle.py) · [Integrity tests](../worlds/ville-paris/test_visit_bundle.py)

A separate invalidation control raised `patches.wp-8.MNS.median_m` in a scratch copy of `heights.json` from 36.88 to 36.98 m and reran route assembly and contact export. In the populated store, the cook rebuilt the grid once. It changed 1,361 cell heights by up to 0.1000 m, with the same supported cells, and lifted the hinge from 0.10093 to 0.20085 m. The edited manifest matched an empty-store cook byte for byte. A repeat in the populated store performed zero grid builds. This is a synthetic perturbation of the study input for testing dependencies.

Six packaging trials used those original and edited exports as inputs. An existing client fetched six new files totalling 1,883,847 B after the height edit. The 141 B walk-grid header was the only reusable file. A fresh client fetched 1,883,988 B and received the same edited manifest. Repeating the edited cook wrote and transferred zero payload bytes. Median packaging CPU times for the edit, repeat and fresh control were 459, 266 and 443 ms on the shared laptop. These measurements start after route assembly and contact export. To repeat, run `python3 worlds/ville-paris/visit/route/check-block-cook.py --route "$original_export" --geometry-variant "$edited_export" --trials 6 --output "$receipt"`.

### Provenance of the two planning inputs

The branch consolidation at `ff30aca` includes all nine remote branch tips and all local development branches. The local archive `backup/ville-paris-before-publication` preserves one historical commit, `a6e7f68`. The publication in `da28bd2` already reproduced 338 of the archive's 348 changed paths exactly. Review of the ten remaining versions found their code in the current tree or its history. The six paths now absent belonged to the earlier standalone object-check workspace, whose test moved into [paris-soundscape](../tools/paris-soundscape/tests/object_format.rs). A trial merge into main reported 28 conflicts. Keep the archive for provenance.

The local pre-merge backup's untracked-files commit `dcf53cf` contains both documents cited in the original review. In the maintainer's checkout, use `git show dcf53cf:design/10-road-to-the-bar.md` for the horizon proposal and `git show dcf53cf:research/13-aholo3d.md` for the Gaia and Grenelle studies. Their blob IDs are `f5a7ea9e25646204f26a699bcb66552f617253fb` and `34498afd6fe262729018e64388f090e653e7db6e`, respectively. A fresh clone of the public branches needs a separately supplied copy. The horizon document identifies itself as a proposal dated 29 November. Its trial numbers and estimates need their own receipts or maintainer decisions. For the current network assignment the implementable contract and acceptance sequence are in the [Q14 region interest study](q14-region-interest.md).

### Reconnect while the gateway still holds the previous identity

At `9854e28`, three S5 trials completed and the warm WebTransport trial stopped after the browser received `DUPLICATE_SESSION`. The gateway released the old session about seven seconds after refusing the new one. In `401b332` the browser allows up to 30 seconds for this refusal to clear. It keeps the action pending for explicit confirmation. An authentication refusal still ends the join. The browser fixture forces both refusal cases and checks the submitted action count and request identity.

A subsequent S5 run at `401b332` completed all four cold/warm WebSocket and WebTransport trials. Each trial crossed a separately measured 2.02–2.03 s outage. The browser saw the same replicated entity 2 before and after reconnect, advanced the door by exactly one revision, and reached the quay after 3,399 steps. Cold trials transferred 2,008,704 content bytes each, warm trials zero. This run exercised transport recovery; its gateway did not produce a duplicate-session refusal. [Network runner](../worlds/ville-paris/visit/route/check-s5.py) · [Forced refusal regression](../worlds/ville-paris/visit/route/check-shared.mjs)

A second four-trial S5 run used `OSAGE_VISIT_RELOAD=1`. All four tabs reauthenticated, recovered the same entity and request, and finished at revisions 1 through 4. A separate loopback trial kept a WebSocket writer connected while a second browser attempted WebTransport with the same identity. The gateway refused the duplicate. Closing the first tab released ownership, the second browser joined, and the door advanced from revision 0 to 1. This trial confirms recovery from a real duplicate refusal.

### Junction coverage and the next content dependency

Running the Paris patrol simulation on the stepped bundle at `6d83afa` gave two repeatable controls. All 32 walkers crossed the bridge gate. On the published turn from the bridge to the quay, 16 walkers in each direction crossed the gate at route metre 60. Neither group recorded a pause of five seconds. At the mapped boulevard junction the grid admitted zero of the 32 requested patrols. Both controls use the ordinary Paris world simulation and 1,800 fixed ticks. [Patrol oracle and reproduction](../worlds/ville-paris/visit/export-block.md)

The two local junction nodes have no terrain samples within 10 m in the inventoried data. The cached road axes are two-dimensional. Extending the walk grid now requires elevations and the positions of the carriageways, footways and kerbs at both nodes. The proposed collection window is 80 × 75 m in the local frame, from (55, 95) to (135, 170) m. Keep the route and the two passing pedestrian controls as regressions when evaluating a new surface. The full S3 workload adds vehicles, signals and animals after those crossings have a supported ground surface.

### Native window and three clients under S5

The ordinary `ville-paris --visit-world` window ran on Intel Iris Xe Vulkan. The build began at `fc453bb`, and the captured executable had SHA-256 `89d713bdce6a1351e05718c728c540c5ebe022bf380003e235023604795bff09`. Input moved the camera from 0 to 1.70 m, framed the door at 93.46 m, then returned via 91.37 m to the starting point. Five images captured the displayed window. The surrounding buildings are simple volumes in this bundle.

On loopback the browser, native watch mode and delegated MCP observer agreed at revisions 1 and 2. The public-region S5 suite on harness revision `145be6b` kept the same two observer processes alive across four browser visits. The cold/warm WebSocket runs observed revisions 1 and 2, and the cold/warm WebTransport runs observed revisions 3 and 4. For every transition the oracle compared the manifest, door ID, replicated entity 2 and open state. Each browser reached the quay after 93.46 m and crossed a 2.02–2.04 s service interruption. Cold content transferred 2,008,704 bytes on each transport and warm content transferred zero. These measurements used the public Paris gateway. The optional spatial replication mode requires its own server binary and run. [Three-client reproduction](../worlds/ville-paris/visit/export-block.md)

### Spatial replication, walking and daylight

The same four S5 visits completed with the optional spatial gateway built from `a07c9f8` (binary SHA-256 `efaf58f23d8cf0384e9cfb0c19935439799c3d41b323101465700be5f00c96cc`). The two continuous observers agreed with the browser on entity 2 and revisions 1 through 4. The scoped gateway's tests also exercised a remote region, late snapshots, permission changes, and a peer whose writer stalls. [Replication policy and tests](../knowledge/algorithms/spatial-membership.md)

The native walking controller now uses sequenced 60 Hz steps against a 30 Hz Paris region. On a synthetic street under S5, ordinary walking gave a simultaneous position error of 9.33 cm at p95 on each transport, and zero error when comparing the same input sequence. After a 2 s interruption, the predictor retained at most 48 inputs. The buffer returned to 12 or fewer pending inputs after at least 2 m of progress at 3.45 s for WebSocket and 6.02 s for WebTransport, measured from the start of the interruption. This exercise covers a synthetic street; the mapped junction still needs a supported surface. [Walking oracle](../worlds/paris/server/tests/check-walk-s5.py)

The native window now uses the browser's daylight sky. On matched cameras, all 54,526 compared sky pixels changed from native RGB (43, 44, 47) to the browser's (175, 196, 211). Differences in the ground and façade lighting remain visible. The two independent Kart T2 control runs on Iris Xe missed their frame-time budget during concurrent compilation. [Camera comparison and frame times](../worlds/ville-paris/visit/export-block.md)

The three-client S5 runner now compares the browser’s input and contact traces across transports and cache states. All four scoped runs on the 93.46 m route produced the same contact trace (SHA-256 `374e5e80c1eb3e97d9ca7b87036afd2b2cc64f582ff00e3181fe894c0721400b`). The controller kept ground contact for all 3,399 ticks. The largest horizontal deviation was 3.04 mm and the largest foot clearance was 7.36 mm. The standalone browser test produced matching physics with ordinary and delayed visual loading. These measurements cover the bridge-to-quay walk. [Trace reduction and ground checks](../worlds/ville-paris/visit/route/walk-trace.mjs)
