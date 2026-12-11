<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Q14 — region interest and permissions

Implementation proposal against `fc453bb` and the reliable snapshot change `52bd5c1`. The first acceptance scene can use two cells, two players, one observer, one global entity and one entity whose permission is revoked while visible. The public demo and Kart should keep their existing delivery policy.

## Where to implement it

Today a join in `receive` sends every indexed entity. The replication phase broadcasts new entities, removals, discrete changes and both ordinary and periodic volatile state. The region accepts `Subscribe` and `Unsubscribe` envelopes through the link but the dispatcher has no handler for them. WebTransport decides whether a server message travels by datagram from its `State` variant. A message addressed to one session can still travel by datagram. [Region](../crates/osage-server/src/region.rs) · [Gateway writer](../crates/osage-server/src/webtransport.rs) · [Wire schema](../spec/proto/osage/v0/protocol.proto)

1. **World policy.** Add a default `WorldModule::interest` method returning a public-region mode. A spatial world opts in with a cell width and a maximum radius in cells. World systems supply a replicated entity's audience and whether it is global or spatial. Default a missing audience in the opt-in mode to hidden. Start with whole-entity visibility. A world that needs public and private components on one logical object must separate those projections or implement per-component projection, including snapshot and removal semantics. Reuse authenticated member identity, role and session ownership. Keep action authorization in the world's handler. [World interface](../crates/osage-world-module-api/src/lib.rs)
2. **Anchor and subscriptions.** Let the world designate one controlled avatar as a player's anchor. For a headless observer, use a world-approved vantage point or an explicitly permitted followed entity. For the Paris ground pilot an unanchored visitor can receive its public world descriptor and follow the public door if permitted. An empty anchor yields no spatial cells. Resolve the anchor to the region's current transform. Never take the centre of a visibility region from an unchecked client coordinate. A small explicit-subscription grammar can start with `entity/<replicated-id>`. Keep a bounded map by subscription ID per session, replace that ID on resubscribe and remove it on unsubscribe. Evaluate permission both when a subscription arrives and when policy changes. A subscription selects among authorized entities; it cannot grant visibility. [Region membership](../crates/osage-region-link/src/lib.rs) · [Existing subscription contract](adr/0002-protocol-v0.md)
3. **Region membership.** Index spatial entities by integer cells using floor division on local X/Z, including negative coordinates. On the final simulation state of each tick update changed, newly spawned and retired IDs. Build the candidate set from nearby cells, authorized subscriptions, the controlled actor and required global entities; apply the world's audience predicate to every candidate. Keep previous membership per session. Stable order by entity ID makes receipts deterministic. For a newly joined session start with empty membership and defer its first snapshot until this phase. For entities that become visible send a complete `EntityEnter` at tick N. For entities that disappear send `EntityLeave` with the appropriate destroyed, permission or out-of-scope reason to their former viewers. Send discrete changes and volatile data only to currently entitled sessions, skipping redundant changes already contained in an enter. The existing region-wide broadcast path remains available to the public mode.
4. **Effective revocation.** Process permission and anchor changes before the membership comparison. Filter every delivery path including initial join, camera/follow changes, newly spawned or despawned entities, reliable updates and removals, the once-per-second volatile refresh, and oversize datagrams sent via the reliable stream. Device and world action handlers have separate permission checks. A shared object ID is sufficient to address an action; knowing it cannot authorize the action. Avoid exposing hidden target details in a result. Check that pending/coalesced state is scoped to the current membership generation; discard it when the entity leaves. An observer can already possess information which arrived while authorized. Record the tick at which revocation becomes effective.
5. **Legacy transport.** Extend the internal route metadata so the writer knows whether a state's delivery must be ordered. Preserve `ServerMessage::State` and its simulation tick on the client wire. For the first spatial pilot put all volatile updates of a legacy session on the reliable stream, ordered with its enters and leaves. In opt-in sessions keep WebTransport datagrams and the inclusive snapshot floor. WebSocket already sends both message kinds in order. Scope the delivery change to worlds that select spatial interest. Pass the negotiated client capability into the region's joined-member information, including TCP encoding. A scoped region and gateway must agree that the internal link carries this delivery metadata before admitting scoped sessions. An old region can still serve a public world through a new gateway.
6. **Slow sessions.** Current outboxes are unbounded. Budget discrete lifecycle events and coalesce volatile state by entity and type. Under pressure retain the newest eligible volatile value while preserving the ordering of enter, updates and leave on the reliable path. Bound storage in bytes and use the existing overload disconnect reason when a reliable backlog exceeds the bound. Include queue size, oldest age, flushed stale values, and per-session visible entities in a deterministic overload receipt.

## Acceptance order

- Exercise a mixed legacy/opt-in pair, initially visible global state and the local actor, signed cell boundaries, a stationary entity moving into scope, and an anchor that moves while the entity stays still. Verify a new or rejoining observer receives only its current authorized set.
- Advance the test region across ordinary frames and the periodic keyframe. Revoke an observed entity, issue an explicit subscription while permission is absent, then grant access and re-enter using the same ID. Capture every envelope addressed to each test session. After revocation its only permitted reference to the former entity is the reliable leave until a new grant. Verify hidden components cannot appear in the fallback for an oversized payload.
- Replay the resulting lifecycle on Rust and TypeScript with a delayed previous-incarnation datagram, two current components arriving in different orders, and a real disconnection. Verify final decoded state. For legacy WebTransport inspect the actual stream/datagram path. Measure peak queue bytes and progress of a fast peer alongside a slow peer.
- Run S3 and S5 under WebTransport and WebSocket. Record relevant populations, bandwidth, tick time and observer lifecycles. Character prediction and the 10 cm p95 target need the character controller and their own replay evidence. [Q14 acceptance criteria](07-city-scale-quality.md#q14--interest-snapshots-and-prediction)


## Populated quay baseline, 11 December 2026

Two anonymous SDK players and an unanchored observer shared the release Paris server at 30 Hz. The S3 check admitted all 32 bidirectional passers through the mapped bridge-to-quay bend, and zero through the incomplete road junction. The measurement replaces only the selected walk header's patrol list with the same seeded endpoints and radius. The region contained 36 replicated entities on every measured tick (32 passers, two players, scene and door). Each trial warmed up for three seconds after the last join, held both players still for 20 seconds, then sent ordinary Paris running intents along the route for 20 seconds. Both players moved 59.46–59.97 m net. The host was a shared 12-logical-CPU i5-1335U. Each link/transport/policy cell ran once.

The two values in each flow cell are the stationary and moving phases in bytes per second. Session rates count decoded protobuf envelopes. The last column takes the larger of the two players’ p95 state-envelope rates over 20 one-second receive windows per phase. Reliable lifecycle envelopes added up to 816 bytes per session per phase. Player input used 244–245 bytes/s while running. Content transfer, transport framing and handshakes are outside these phase rates.

| Link | Transport | Policy | Player 1 B/s | Player 2 B/s | Observer B/s | Worst player state p95 B/s |
|---|---|---|---:|---:|---:|---:|
| local | WS | public | 56815 → 56560 | 56815 → 56560 | 56815 → 56560 | 57357 → 57657 |
| local | WS | spatial | 53512 → 56593 | 53512 → 56593 | 101 → 101 | 57357 → 57632 |
| local | WT | public | 57470 → 57808 | 57470 → 57808 | 57470 → 57808 | 57807 → 58107 |
| local | WT | spatial | 54486 → 56925 | 54486 → 56925 | 101 → 96 | 57807 → 58107 |
| s5 | WS | public | 56741 → 57405 | 56264 → 57787 | 56741 → 57309 | 61175 → 59451 |
| s5 | WS | spatial | 53735 → 56900 | 53651 → 56984 | 101 → 101 | 61170 → 61495 |
| s5 | WT | public | 56114 → 55380 | 56503 → 56421 | 56560 → 56721 | 57807 → 66978 |
| s5 | WT | spatial | 53521 → 54692 | 53714 → 56260 | 101 → 101 | 57807 → 60530 |

The public region delivered all 36 entities to each peer. Scoped players saw 26–36, depending on the patrol positions and their own progress. The scoped observer retained the two global entities throughout. S5 imposed 40 ± 10 ms delay per direction and configured 2% random UDP loss, seed 42. No blackout was scheduled. The S5 UDP qdisc recorded 186 drops in the public trial and 123 in the scoped trial. Both scoped players coalesced 34 queued values on S5/WT. The other scoped trials recorded zero, and all scoped queues recorded zero purges and zero admission drops, with a peak charge of 42,988 bytes per peer over the entire session, including the welcome.

| Link | Transport | Policy | Ticks, plateau → moving | Plateau p95 / p99 ms | Moving p95 / p99 ms |
|---|---|---|---:|---:|---:|
| local | WS | public | 595 → 589 | 7.31 / 17.10 | 13.70 / 24.98 |
| local | WS | spatial | 591 → 598 | 9.13 / 24.90 | 3.65 / 6.51 |
| local | WT | public | 597 → 597 | 4.29 / 7.40 | 5.55 / 12.38 |
| local | WT | spatial | 598 → 595 | 2.38 / 4.13 | 11.02 / 15.53 |
| s5 | WS | public | 594 → 597 | 6.10 / 14.63 | 2.58 / 4.22 |
| s5 | WS | spatial | 598 → 594 | 3.52 / 5.72 | 7.29 / 12.48 |
| s5 | WT | public | 596 → 596 | 5.04 / 7.88 | 5.11 / 9.04 |
| s5 | WT | spatial | 595 → 595 | 6.08 / 12.76 | 6.12 / 12.43 |

The clock spans Bevy First through Last on the region thread and excludes the sleep between updates. The 128 kbit/s volatile budget is 16,000 bytes/s. Every player exceeded it in both phases and on both transports. The observer stayed below it with spatial interest. The full acceptance fixture still requires 32 simulated clients on four dedicated vCPUs and two 60 Hz substeps. The baseline records no per-passer transform cadence.

The release executable was built at `85041b2` (SHA-256 `766285e20530e0dc7e90426f375f82c7683e8632660c13a8731f66dc5241325a`).
The original manifest was `c255457cb0728d08563b6dcaf666d93bc765f092bfa600e4e7534dede62ec51c`, the derived manifest `2e338cb7cfcc581cd64336d48a63a4aeb119b6b7a614db62d224bcbcc4aa5dbc`, and the complete `run.json` SHA-256 `3ff8b7b61b40e4d935b08ce3f1dd7dfd28d1227625df5895ba2dcad7d2b0c9bc`. Build and replay from the repository root with a cached bundle and its S3 receipt.

```sh
cargo build --release -p osage-paris-server --example corridor_replication
python worlds/ville-paris/check-replication.py "$visit_manifest" "$junction_receipt" \
    target/release/examples/corridor_replication bench/out/corridor-baseline
```


## Scoped state scheduling at 16,000 B/s

The following four spatial trials ran on the same route and machine, with the same durations, 32 passers and three sessions. The Paris region used the scheduler from `27f7c68` at 16,000 B/s. Percentiles still refer to received state envelopes. Transform cadence counts distinct state ticks applied by the SDK to each passer’s transform and divides the total by the sum of actual visible times. The receipt retains per-passer counts and visible times, including passers with zero updates.

| Link | Transport | Player 1 B/s | Player 2 B/s | Player 1 p95 state B/s | Player 2 p95 state B/s | Player 1 passer Hz | Player 2 passer Hz |
|---|---|---:|---:|---:|---:|---:|---:|
| local | WS | 15015 → 15275 | 15018 → 15275 | 15355 → 15545 | 15355 → 15545 | 7.30 → 7.26 | 7.30 → 7.26 |
| local | WT | 15280 → 15411 | 15280 → 15410 | 15360 → 15545 | 15360 → 15545 | 7.49 → 7.28 | 7.49 → 7.28 |
| s5 | WS | 15245 → 15206 | 15245 → 15181 | 15869 → 15545 | 16383 → 15545 | 7.54 → 7.14 | 7.53 → 7.13 |
| s5 | WT | 14529 → 14630 | 14427 → 14632 | 15345 → 15545 | 15355 → 15545 | 7.26 → 6.78 | 7.21 → 6.78 |

Fifteen of the sixteen player-phase p95 values met 16,000 B/s. On S5/WS, the second stationary player received 16,383 B/s at p95, 2.4% over budget. The moving players received 14.6–15.4 kB/s and travelled 59.61–59.94 m net. The observer retained the two global entities, recorded 101 B/s p95 in every phase and received zero passer updates. Eight values coalesced across all 12 scoped queues, with zero purges and zero queue drops. The S5/WT qdisc recorded 94 drops.

| Link | Transport | Ticks, plateau → moving | Plateau p95 / p99 ms | Moving p95 / p99 ms |
|---|---|---:|---:|---:|
| local | WS | 586 → 589 | 14.60 / 31.70 | 13.55 / 31.79 |
| local | WT | 596 → 595 | 6.50 / 15.22 | 10.16 / 23.75 |
| s5 | WS | 595 → 586 | 6.22 / 10.38 | 10.48 / 22.34 |
| s5 | WT | 577 → 578 | 19.68 / 48.66 | 14.85 / 36.33 |

The local WS and S5/WT trials exceeded the 25 ms tick target at p99. The trials used three clients and shared CPUs, and provide no qualification for the four-dedicated-vCPU fixture. The candidate executable was built at `3f02589` (SHA-256 `4cc205934d57be3bbf065e9de1bdc72e4b24cd4a9efb727621989ab38dadd90a`). The complete comparative receipt has SHA-256 `18f1dd4bfeca2fb68794b82ab92a57a55d0cb467c3ef9296d9063dee9065cc9a`.


A separate local WT spatial trial instrumented the pre-budget code with the identical cadence counter. Both players received 29.69 then 29.85 accepted transforms per visible passer-second. The 16,000 B/s scheduler yielded 7.49 then 7.28 on this cell. The historical trial ran after all four 16,000 B/s cells, used executable SHA-256 `7308671b598e2bd15323dd54f520da3626251a70e128d352f5b3abd6dc853135`, and produced receipt SHA-256 `213a4c5f1fba467eba5aa45a4f71a2236d2ae18ad138602d28ed341b7eb3684f`.

## Thirty-two sessions with arrival headroom

The region allowed 14,400 volatile protobuf bytes per simulation second. Two players plus an observer on S5 received at most 14,596 B/s at p95 across both transports and both phases. The larger cohort used 31 independent SDK player sessions and one observer, on release binary `3355956144fda06457e2b68eca5a48b301b0e73ccbe48218d2acc3ce89f40446` built from `2ec3d03`. The same 32 bidirectional quay patrols ran on the same manifest. The 31 players had distinct controlled actors, travelled on the mapped route and kept 65 replicated entities in the authority at each sampled tick.

Each table row covers two 20-second phases. The bandwidth figure is the largest player's p95 across one-second receive windows. Region time is the p99 from the beginning to the end of a Bevy tick. Both columns give stationary / moving values.

| Link | Transport | Worst player state p95 (B/s) | Region tick p99 (ms) |
|---|---|---:|---:|
| local | WS | 13,344 / 13,865 | 19.24 / 13.91 |
| local | WT | 13,359 / 13,865 | 15.01 / 8.83 |
| s5 | WS | 14,142 / 15,254 | 24.71 / 19.91 |
| s5 | WT | 13,654 / 13,865 | 25.18 / 20.88 |

All 248 player/phase/transport/profile measurements stayed within 16,000 B/s in this run. The scoped observer retained two global entities in each phase. Each player applied approximately 3.2–3.4 transform updates per visible passer per second. The S5 WebTransport stationary phase reached 25.175 ms at p99 against a 25 ms reference. The laptop shared CPU time with other builds. The reference uses four dedicated vCPUs and the full S3 population, including vehicles and animals. This run measures the populated quay corridor.

Reproduce with the corridor runner above using `--players 31 --policy spatial`. The SHA-256 receipts are `65ec50f63c428e3c9c95cb458b3b026ddc43a1d677428a46289ce7b7f328512e` for local and `3b23c50bada15b8ca7661af46ea619e585b3c879adb9962447c2239015a3431c` for S5. The separate three-client S5 receipt is `93d9f331dab0e9eb1a5c540be764db77acade402c2bb67305ca756a63ebd00ae`.

## Remote pedestrians in the 32-session corridor

Two independent S5 captures per transport ran the populated ground bundle with 31 players and one unanchored observer. The capture records accepted passer updates and reliable entries and exits at the first ordinary player. It also records replicated root positions at the end of each authoritative tick on the same host. One series used a local release probe relinked against the Cargo libraries. The repeat used the ordinary Cargo release build. The observed player received 3.22–3.38 updates per visible passer per second across the eight 20-second phases.

The native replay applies the captured messages at the next display frame and samples the same position buffer used by the Paris client. For a given presentation time the reference interpolates between the surrounding region ticks. A frozen frame moves the displayed root by less than 0.01 mm while the reference speed at that time exceeds 0.2 m/s. Measurements pool actor-frames while visible. The replay measures the distance to authority at the chosen presentation time and at the current frame time. Added presentation delay can bring the first error down and the second up.

The repeat capture gave the following results at 60 display Hz. Each pair shows the fixed 100 ms buffer followed by the adaptive buffer. The previous and new paths extrapolate position for at most 100 ms and 0.5 m and hold the latest heading. A confirmed stop provides zero velocity; a silent stop can leave a bounded offset until the next update. Leaving visibility discards the interval history.

| Transport and phase | Moving actor-frames frozen | p95 error at presentation | p95 distance from current authority |
|---|---:|---:|---:|
| WebSocket, plateau | 45.8% / 1.3% | 21.2 / 4.4 cm | 39.7 / 50.0 cm |
| WebSocket, movement | 46.8% / 0.1% | 22.1 / 4.2 cm | 40.5 / 50.1 cm |
| WebTransport, plateau | 33.3% / 2.6% | 15.5 / 5.5 cm | 33.5 / 49.7 cm |
| WebTransport, movement | 33.5% / 0.8% | 14.9 / 4.3 cm | 33.1 / 49.5 cm |

At 24 Hz in that capture, frozen-frame fractions ranged from 23.9–37.9% with the fixed delay and 0.0–2.2% with adaptation. Across both capture series, at 24 and 60 Hz every phase passed the replay gate. When the previous buffer freezes over 10% of moving frames, this gate requires at least a twofold reduction in freezes and equal or better p95 error at presentation. This measures root movement for one player's view. The display frames are simulated, so native GPU cadence and foot motion under these load conditions remain unmeasured.

To produce the per-cell trace, use the populated-corridor command above with the following options, then replay one of the emitted files. A replay with a different display rate uses the same captured traffic. [Pose recorder](../worlds/paris/server/examples/support/passer_poses.rs) · [Native buffer](../worlds/paris/native/src/remote_motion.rs) · [Replay and error calculation](../worlds/paris/native/src/remote_motion/replay.rs)

```sh
OSAGE_PASSER_TRACE=1 python3 worlds/ville-paris/check-replication.py "$manifest" "$junction" \
    target/release/examples/corridor_replication bench/out/passer-32 \
    --policy spatial --profile s5 --transport both --players 31 --seconds 20
OSAGE_PASSER_HZ=60 OSAGE_PASSER_REPLAY=bench/out/passer-32/s5-wt-spatial.poses.json \
    cargo test -p osage-paris-native --bin paris corridor_pose_replay -- --ignored --nocapture
```


## S5/WT tick CPU and scheduling on four logical CPUs

A matched unpinned control and five fixed-affinity trials used the same release executable, 31 independent player sessions, one observer and 32 moving passers. The region held 65 replicated entities throughout every measured tick. Each run used a fresh S5 network namespace, three seconds of warm-up after the last join, then two 20-second phases. Pose tracing was disabled. The two figures in each table cell refer to the stationary and moving phases, respectively.

| Trial | Observed ticks/s | Step wall p95 ms | Step wall p99 ms | Region and Bevy CPU p99 ms | Tick completion interval p99 ms |
|---|---:|---:|---:|---:|---:|
| Unpinned | 29.80 / 29.65 | 16.11 / 19.00 | 26.64 / 29.57 | 6.28 / 8.46 | 49.18 / 49.24 |
| Fixed 1 | 29.85 / 29.75 | 14.44 / 16.47 | 21.25 / 25.40 | 5.94 / 6.68 | 47.20 / 50.85 |
| Fixed 2 | 29.80 / 29.80 | 15.04 / 17.41 | 27.19 / 27.02 | 7.09 / 6.70 | 49.16 / 51.77 |
| Fixed 3 | 29.85 / 29.65 | 13.63 / 15.59 | 20.24 / 22.20 | 5.88 / 6.62 | 44.21 / 47.54 |
| Fixed 4 | 29.60 / 29.40 | 19.84 / 26.06 | 34.31 / 38.90 | 6.66 / 7.03 | 51.87 / 58.87 |
| Fixed 5 | 29.75 / 29.60 | 19.18 / 21.98 | 30.46 / 39.74 | 6.31 / 6.40 | 50.59 / 56.76 |

The fixed runs placed the region coordinator, four Bevy pool threads, gateway and four Tokio workers on CPUs 4–7 of a shared i5-1335U. The generator ran its 32 SDK sessions on a single event loop restricted to 0–3 and 8–11. The masks have no common physical core or SMT sibling. Across 430 inspections after admission, every observed kernel affinity and last-executed CPU matched its role. Linux exposed a 400–900 MHz powersave range on the four selected cores. Other users and host processes retained access to those cores.

The region was configured for 30 Hz. The wall clock spans Bevy First to Last and excludes the pacing sleep. Tick completion intervals include this sleep and host scheduling. Linux per-thread `schedstat` deltas measure execution and runnable wait on the region coordinator and Bevy pools. Summed worker CPU can run in parallel, and summed worker waits can overlap each other and the coordinator. The gateway uses the server mask and is outside the Bevy CPU total. For each tick the receipt retains all counters together, including wall time spent reading them. The largest phase p99 for the reads was 0.28 ms.

Of 5,941 fixed-affinity ticks, 106 took more than 25 ms. The wall p99 exceeded 25 ms in 7 of the ten phases. Taking the specific tick at the wall p99 of each phase, coordinator runnable wait was 1.35–16.44 ms and summed Bevy worker runnable wait was 17.23–54.43 ms. In the highest-p99 phase (fixed 5, movement), the 39.74 ms tick used 0.73 ms of coordinator CPU and 5.58 ms of worker CPU. Its coordinator accumulated 5.03 ms of runnable wait and the workers accumulated 54.43 ms in total. The remaining coordinator wall time includes blocking for worker completion. The four-dedicated-vCPU qualification with two 60 Hz physics substeps remains open.

Reproduce both conditions with the same populated-corridor command and executable. Run an unpinned control with `--policy spatial --profile s5 --transport wt --players 31 --seconds 20 --profile-ticks`. For the repeated fixed trial add `--server-cpus 4-7 --client-cpus 0-3,8-11 --repetitions 5`. Use masks matching the host topology. The generator verifies every reported mask before saving a cell. The measured source is `55d00a7` and the executable SHA-256 is `ea992ccfddfd3b18e8e0856edee1beb72305235fe07c01039828ec697d157589`. Control receipt SHA-256 `ba84be96de802349b5f09146a22d4e8e938a304bed04fe760b829f4268ca94f5`. Fixed receipt SHA-256 `fa24c8800f4784ef3a9c9aac6fabd75a0fa1799abb86dbfcb22237540c634d45`.


A separate five-second-per-phase S5/WT compatibility run enabled both CPU placement and pose recording. It verified 32 sessions, checked thread masks 39 times, and retained 1,148 authoritative ticks and 1,142 received envelopes for the first player, including 4,718 accepted passer transforms. The observer had zero foreign references. The older two-player command form also ran with both features, and the pre-scheduling executable at `85041b2` worked with the updated driver on both spatial and public WebSocket trials. The combined run receipt has SHA-256 `87ea361c3f8f720a9eecd13b53d83d13fb02147e92e6fb66b7d1a7e812794d46`, and its pose trace has SHA-256 `613bd18c5aa4729291d75ebd97df063e6cebffff424e5bd5534b3ece6a220287`.

## Two 60 Hz walker substeps on the populated quay

The original corridor clients send `paris.stroll/1`. In the original Paris schedule, each 30 Hz region tick ran the controlled walkers' height-grid collision and the autonomous passers' avoidance once using the elapsed Bevy frame time. The 60 Hz input prediction path only served clients that sent numbered inputs. The visit server now offers `--visit-fixed-walk`. The matching corridor driver flag `--fixed-walk` runs two interleaved 1/60 s steps of the actual walkers and passers before each replication. This is Paris kinematic collision on the height grid. Rigid-body contacts and the mapped boulevard junction require separate fixtures.

One S5/WebTransport trial used the same 31 player sessions, unanchored observer and 32 quay passers. All 65 replicated entities were present on every measured tick. The server coordinator, Bevy pool and gateway used CPUs 4–7; the load generator used CPUs 0–3 and 8–11. The driver audited the thread placement 86 times. The shared laptop had concurrent builds, with one-minute load averages of 31.47 at entry and 25.01 at exit. This trial measures the workload and its clock on this host. The four-dedicated-vCPU gate remains open.

| 20 s phase | Region ticks / actual substeps | Simulated seconds | Player / passer body steps | Distance travelled by all players / passers (m) | Observed ticks/s | Tick wall p95 / p99 (ms) | Region + Bevy CPU p99 (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|
| Stationary players | 595 / 1,190 | 19.833 | 36,890 / 38,080 | 0.00 / 840.39 | 29.75 | 22.17 / 30.09 | 7.56 |
| Moving players | 560 / 1,120 | 18.667 | 34,720 / 35,840 | 2,306.58 / 798.28 | 28.00 | 44.55 / 67.26 | 7.94 |

Every measured tick reported two completed substeps, 1/30 s simulated, 62 controlled-walker steps and 64 passer steps. The driver counts the body steps and distances inside the two movement systems. Fixed time advances with completed ticks, including on a late host. Over the 40 s of observation, the region advanced 38.5 s of simulation. The 25 ms wall budget was exceeded on 20 stationary and 85 moving ticks. During the moving tick at the wall p99, the coordinator ran for 0.90 ms and spent 15.98 ms runnable, and the Bevy workers used 5.70 ms of CPU and accumulated 87.40 ms of overlapping runnable waits. The worst player received 13,694 / 13,865 state B/s at p95 across one-second windows; the observer received zero foreign entity references.

Add `--fixed-walk --policy spatial --profile s5 --transport wt --players 31 --seconds 20 --server-cpus 4-7 --client-cpus 0-3,8-11` to the populated-corridor command above on this host. Source revision `09dc5b0`, release executable SHA-256 `d4157e7166970a2bfb58004e3316846e1af765f8104c67726d333b8e69b27495`, JSON receipt SHA-256 `70a5ba4acc647b6f49e4cef5019823572b4d38cbf7f5dc4ea656489f594d29a4`.

### Recovery of numbered player inputs

The quay profile above uses ordinary velocity intents. A separate region-harness regression runs the production `Prediction` and numbered `paris.walk_steps/1` inputs on a flat grid at walking speed (1.4 m/s). After ten warmup ticks, the harness drops every input for two seconds and then immediately delivers input and snapshots for three seconds. The client continues generating 60 inputs per second. Both schedules reach the bounded history of 48 unacknowledged commands during the loss.

The original scheduler can spend stored credit on four commands per region tick. It returned to its pre-cut lag of one command after 23 ticks (0.767 s); the final predicted-to-authoritative distance was 0.02333 m. The fixed scheduler consumed two commands per tick during recovery while the player generated two more. It still had 46 outstanding after three seconds, representing 0.767 s and 1.07334 m on the straight route. Fixed walk remains opt-in. Qualifying numbered players for the 0.10 m prediction target and post-outage recovery requires a way to drain or reconcile this backlog plus a new transport trial. Reproduce this pre-drain control at revision `10ba183` with `cargo test -p osage-paris-server --test fixed_walk -- --nocapture`.

### Draining a saturated Rust walk predictor

The Rust producer integrates and numbers the 48th input, then waits for the last sequence in that history to be acknowledged. During this pause it keeps sampling the controls, retransmitting the oldest batch of up to 24 inputs, applying newer authority and replaying the outstanding suffix. The next 60 Hz sample after the full acknowledgement uses the current controls. Time spent waiting produces no new numbered inputs. The server continues its existing physical substeps throughout. The history holds at most 48 commands. Elapsed time until the final acknowledgement depends on transport delivery.

In the controlled two-second outage above, the fixed region acknowledged all 48 in 24 ticks (800 ms) after input delivery resumed. Its predicted pose stayed still for 60 ticks (2 s including the outage), and the final gap on continued input was zero. With the original region scheduler, draining took 12 ticks (400 ms), and the longest pose hold lasted 48 ticks (1.6 s). The test checks every retained sequence against distance travelled and forbids new sequence allocation until the saturated prefix is acknowledged.

The live Rust gateway oracle then ran one player with a partial client collider on its synthetic street. Each S5 run dropped all traffic for just over two seconds. The player kept walking away from the wall through the loss and recovery. The recovery column requires both two metres travelled by authority and at most 12 commands outstanding. Both acknowledgement and recovery times are measured from the start of the cut trial. The visible pose hold uses the predicted feet plus camera correction sampled at the client clock. The post-recovery error compares predicted and authoritative feet at the server timestamp during a further two seconds of continuous walking after the recovery condition.

| Fixed region trial | Cut (s) | All 48 acknowledged (s) | Longest visible pose hold (s) | Recovered (s) | Ordinary / post-recovery simultaneous p95 (m) |
|---|---:|---:|---:|---:|---:|
| WS 1 | 2.025 | 3.033 | 2.400 | 3.984 | 0.09333 / 0.09333 |
| WT 1 | 2.028 | 4.634 | 4.032 | 5.567 | 0.16333 / 0.11667 |
| WS 2 | 2.031 | 3.401 | 2.766 | 4.367 | 0.11667 / 0.14000 |
| WT 2 | 2.019 | 6.034 | 5.416 | 6.967 | 0.11667 / 0.11667 |

All four fixed trials acknowledged the saturated history, reached a zero final gap and agreed to the reporting precision at the same input sequence. Three of four failed the 0.10 m simultaneous p95 target before and after the cut. Draining resolves the persistent queue with a visible pause. Timely prediction on the fixed region remains open. The single-player headless trials measure controller samples and exclude GPU presentation. They also use a different street and population from the 31-player quay trial. Separate controls on the ordinary Paris region passed the existing S5 oracle on WS and WT. Ordinary motion p95 measured 0.07000 and 0.09333 m, and both ended with a zero gap.

Reproduce with `python3 worlds/paris/server/tests/check-walk-s5.py --fixed-walk`, or pass `--binary PATH` to reuse a built Rust test executable. The measured release executable has SHA-256 `7aba85c28aa7fb3d259d0374fdc73a04f56241a8b0907235cb615113b8ffa2f1`. The ordinary Paris region remains selectable by omitting `--fixed-walk`.

### Where the pre-cut fixed-clock delay accumulates

Two matched pairs ran the same browser, public manifest, split content origin, spatial interest, S5 configuration and release server on a shared host. The first pair ran the ordinary clock before fixed walk, the second reversed the order. Each server ran WS and WT. Only the region clock flag changed. The browser sent numbered neutral input while stationary for about 2.6 s before the first forward input. None of the following intervals includes the network blackout.

The probe joins each numbered input to its first SDK submission, first gateway dispatch, acceptance by the Paris controller and actual application on the height grid. Submission to gateway includes browser transport, the S5 network and gateway decoding. Gateway to queue includes waiting for the region input poll. Queue wait ends as the controller finishes applying the input. For the subset of sequence numbers published in a state, the browser also records the region's emission timestamp before return transport. All clocks ran on the same machine. Fixed walk can publish the second substep's sequence without ever sending a state at the first one's sequence.

| Clock and pair | Link | Commands ahead at first movement | First moving command age at application (ms) | First command queue wait (ms) | Median commands ahead during last 0.5 s idle / steady walk |
|---|---|---:|---:|---:|---:|
| Ordinary 1 | WS | 0 | 55.0 | 0.2 | 1 / 1 |
| Ordinary 1 | WT | 0 | 68.0 | 0.2 | 2 / 1 |
| Fixed 1 | WS | 4 | 122.8 | 57.4 | 4 / 7 |
| Fixed 1 | WT | 2 | 98.8 | 34.6 | 4 / 4 |
| Fixed 2 | WS | 7 | 144.5 | 100.4 | 8 / 5 |
| Fixed 2 | WT | 3 | 94.0 | 32.6 | 6 / 5 |
| Ordinary 2 | WS | 0 | 105.3 | 0.1 | 2 / 1 |
| Ordinary 2 | WT | 1 | 56.5 | 0.1 | 2 / 1 |

Steady walking begins 0.5 s after the first moving input and ends at the cut. Latencies below are milliseconds. Individual stages use all matched commands (97–123 per cell). The last column uses the 40–58 published endpoint sequences. Medians of different stages and populations need not add.

| Clock and pair | Link | SDK to gateway p50 | Gateway to queue p50 | Queue to application p50 | Application to state stamp p50 | SDK to state stamp p50 / p95 |
|---|---|---:|---:|---:|---:|---:|
| Ordinary 1 | WS | 41.4 | 16.3 | 0.1 | 0.4 | 52.0 / 80.3 |
| Ordinary 1 | WT | 41.5 | 16.0 | 0.2 | 0.5 | 57.6 / 82.8 |
| Fixed 1 | WS | 41.0 | 14.3 | 102.1 | 0.7 | 161.8 / 180.0 |
| Fixed 1 | WT | 43.2 | 17.5 | 67.2 | 0.5 | 116.5 / 135.1 |
| Fixed 2 | WS | 42.2 | 19.6 | 67.1 | 0.3 | 130.6 / 181.3 |
| Fixed 2 | WT | 41.2 | 18.7 | 67.4 | 0.3 | 122.6 / 158.5 |
| Ordinary 2 | WS | 43.8 | 16.9 | 0.1 | 0.5 | 60.9 / 87.3 |
| Ordinary 2 | WT | 41.9 | 17.1 | 0.2 | 0.7 | 65.1 / 78.3 |

The region received bursts of four to seven numbered neutral samples in one tick before movement. The four fixed cells still had three to seven pending at the final sampled tick before keydown. Every fixed tick in the measured service windows ran the controller twice and could consume at most two commands, even while local input continued at 60 Hz. The steady region rate was 29.36–29.76 ticks/s in the fixed cells. Input jitter, prior unused slots and differences between production and consumption rates can therefore leave several old commands ahead of the first moving one. The ordinary region used up to four accumulated credits and exceeded two commands on 9–27 ticks per steady window. All eight browsers finished within 1 mm of authority after key release. These measurements isolate controller delay for one walking browser. They do not qualify GPU presentation, the 32-session fixture or the 10 cm prediction target.

A deterministic test removes the transport and host scheduling from this comparison. After three ticks without deliveries, six neutral inputs arrive together and then two moving inputs arrive every tick for a second. The fixed controller retains four queued inputs throughout that second and starts moving two region ticks later than the ordinary controller. Both apply all 66 inputs in sequence and finish at the same position. Reproduce with `cargo test -p osage-world-paris --lib an_idle_input_burst`.

Set `RUST_LOG=info,osage_input_timing=trace` when running the browser `check-s5.py --prediction --split-content-origin --spatial-interest` command, once with `--fixed-walk` and once without it. Run `python3 worlds/ville-paris/visit/route/check-walk-queue.py OUTPUT` in each output directory. The diagnostic logs only numerical session, actor, tick and queue information. It does not change input acceptance, ordering or physics.

Measured source `c72597c`, release server SHA-256 `227a288247929598f1f0c7c605bf331f5f21e8af1a896cba8cabbd4b8558f39c`. Raw receipt SHA-256 in run order: ordinary 1 `14a527d2cd4802a9a9ee57237484ba70d22f6d0417669b04d1997c68e4f67d18`, fixed 1 `8613a863e72d6301dd4af233c76692c48028c7372335f19668452a31b3958803`, fixed 2 `2918ed6374510291d9fcc0125e5ebe5120d063db1905c8141ae2841efba5cccc`, ordinary 2 `00bfb44adccb4ce2c438be1127c7bfdab26e62c42373877332b50c0e9ab5c6bb`.

### Browser input deadlines during continuous fixed-clock walking

One producer hypothesis was tested: wake at the next 1/60 s deadline, preserving elapsed simulation time after late callbacks. The ordinary browser uses a repeating timer and caps an individual elapsed interval at 100 ms. The candidate scheduled its next timeout from the clock's remaining fraction and sampled any due steps before a control change. Both used confirmed idle, the same bounded sequenced input history, identical collision/replication and two real server substeps per tick. They used the same instrumented release region, manifest, split content origin and S5 traffic configuration. Each trial included two eight-second walks, separated by a stop and stationary turn, then a network outage, sustained recovery and final release. The experiment ran control, candidate, candidate, control on the shared host.

Each pair of values gives the first / second walk. Statistics use an interior wall-time window starting 0.5 s into each walk and ending 0.3 s before its end. A batch is the number of newly numbered steps submitted on one browser clock callback. Horizontal speeds below derive from physical coordinates, including the effect of corrections.

| Timer trial | Link | Numbered steps/s | Multi-step callbacks | Local speed (m/s) | Region speed (m/s) | Input queue p50 (ms) | Submission to region state p50 (ms) |
|---|---|---:|---:|---:|---:|---:|---:|
| Interval 1 | WS | 60.20 / 59.45 | 25% / 32% | 1.418 / 1.390 | 1.374 / 1.372 | 138 / 112 | 197 / 171 |
| Interval 1 | WT | 58.01 / 56.91 | 37% / 37% | 1.359 / 1.328 | 1.332 / 1.326 | 132 / 101 | 177 / 158 |
| Deadline 1 | WS | 54.21 / 60.11 | 23% / 27% | 1.295 / 1.400 | 1.236 / 1.367 | 104 / 124 | 161 / 175 |
| Deadline 1 | WT | 59.93 / 60.04 | 2% / 4% | 1.404 / 1.400 | 1.389 / 1.379 | 67 / 101 | 120 / 152 |
| Deadline 2 | WS | 60.11 / 60.12 | 32% / 22% | 1.400 / 1.401 | 1.333 / 1.361 | 201 / 166 | 252 / 213 |
| Deadline 2 | WT | 59.95 / 59.92 | 17% / 5% | 1.399 / 1.401 | 1.368 / 1.383 | 100 / 100 | 155 / 143 |
| Interval 2 | WS | 59.28 / 60.46 | 32% / 21% | 1.389 / 1.412 | 1.370 / 1.386 | 101 / 69 | 159 / 126 |
| Interval 2 | WT | 60.56 / 59.95 | 16% / 14% | 1.417 / 1.400 | 1.377 / 1.388 | 103 / 67 | 162 / 118 |

The candidate demonstrably smoothed the first WT trial at full walking speed. Its queue still waited 67–101 ms at p50. The first deadline WS walk saturated the 48-command history before the outage. Its next 48 moving samples went unnumbered while draining. The resulting 54.21 commands/s and 1.295 m/s exclude that walk as evidence of an improvement at normal speed. Three submitted commands across the two deadline WS trials were still unobserved at the pre-cut boundary at ages of at least 302 ms. The queue percentiles omit those three right-censored commands. Every trial ultimately acknowledged its last numbered command, preserved contiguous numbering and replicated the stationary turn. One deadline WS repeat was still retransmitting an outstanding prefix during the final half-second before restart (29 sends, no new numbers). No steady walking window met the 10 cm simultaneous p95 target. The timer change was reverted in `bfc39a0`.

**Observed service bound.** For an accepted sequence number `n`, let `A(n)` be the region tick that first queued it and `T(n)` the earliest tick that can apply it in order on the two-slot FIFO. With no predecessor constraint for the first two inputs, `T(n) = max(A(n), T(n−2) + 1)`. The predicted tick equalled the actual application tick for all **7,912** inputs observed in complete pre-cut ticks. The trace also checked that every included tick ran both walker substeps. A cut between two substeps excludes that boundary tick.

In the first 7.187 s measurement window of the second deadline WS trial, the client numbered 432 moving inputs while maintaining 1.400 m/s. The region completed 209 ticks. Even with every slot occupied, it could apply at most 418 inputs, so the total number issued but not yet applied had to grow by at least 14. It grew by 22 as eight slots went unused. The authority advanced at 1.333 m/s. The first deadline WT window used all 430 available slots and still produced 432 inputs. Delaying submission can relocate outstanding work to the client. It cannot recover service slots under the same arrival and tick history. This bound concerns the observed host schedule and leaves the dedicated 30 Hz reference measurement open.

To repeat the experiment, select a browser checkout at `16cd4f3` with the usual local SDK and Chromium dependencies. Run the browser S5 driver with `RUST_LOG=info,osage_input_timing=trace`, that checkout in `--source`, the local manifest and instrumented server, plus `--prediction --sustained-recovery --walk-start-stop --long-walk --confirmed-idle --fixed-walk --split-content-origin --spatial-interest`. Add `--deadline-clock` for the candidate. Run `python3 worlds/ville-paris/visit/route/check-walk-clock.py OUTPUT` on each completed receipt. The release server SHA-256 was `227a288247929598f1f0c7c605bf331f5f21e8af1a896cba8cabbd4b8558f39c`.

| Matched receipt | SHA-256 |
|---|---|
| Interval 1 | `69cb93211bfcbd80e4232f6eef60ce3f5d28b3aac89c2bc161500ede1abe1c94` |
| Deadline 1 | `6504e0813562f650d9f91e383a091964f4328870cd63b67252e73f0bd189bbc2` |
| Deadline 2 | `93246f450954911915d69a82b17c39e60b0079e0d59ef7f99b7199cafe346e43` |
| Interval 2 | `69ef56c0cba13c318b6b9aa6c0265cdaaab330c0bddf5281c33334720b571209` |

### Region deadlines during continuous fixed-clock walking

This comparison changes the server's wall-clock pacing and keeps the browser's ordinary interval timer. The release executable and browser checkout were identical across all cells. Both region modes used two real 1/60 s walker substeps per update. The existing runner targeted each iteration separately. The experimental runner targeted a monotonic series of deadlines, repaying sub-period lateness and resetting its schedule after a full missed period. Both received the same S5 traffic rules, manifest, confirmed-idle browser mode, stop/turn/restart script and sustained recovery after a two-second cut. Trials ran serially in relative, absolute, absolute, relative order. Each ran WS then WT. The local host was shared, and build activity could overlap the experiment.

Intervals below use the end of the controlled actor's second physics substep. They include scheduler, logging and application timing variation. For each walking leg we measured from 500 ms after movement started until 300 ms before its stop or cut. The server cadence window starts from the input key marker, and the pre-cut command latency window starts from the first forward physics sample. Queue time begins with the first acceptance into the region FIFO. State latency runs from first browser submission to the region timestamp of a returned state bearing that number. Post-cut timings use the browser's explicit restore marker and group moving commands by when they were first numbered locally. Commands applied after a phase boundary still contribute to the latency of their issuance phase.

In this table each cell gives the first / second walking leg. Region speed is horizontal displacement per wall second.

| Region trial | Link | Region Hz | Tick interval p99 (ms) | Issued inputs/s | Region speed (m/s) | Queue p50 (ms) | Send to region state p50 (ms) | Simultaneous error p95 (cm) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| relative-1 | WS | 29.36 / 29.56 | 44.1 / 46.2 | 59.8 / 60.2 | 1.371 / 1.373 | 104 / 112 | 164 / 169 | 30 / 30 |
| relative-1 | WT | 29.69 / 29.66 | 40.6 / 46.1 | 59.7 / 59.9 | 1.372 / 1.374 | 200 / 101 | 240 / 152 | 37 / 28 |
| absolute-1 | WS | 29.98 / 30.00 | 47.2 / 51.6 | 58.8 / 52.0 | 1.369 / 1.213 | 67 / 67 | 122 / 116 | 23 / 21 |
| absolute-1 | WT | 30.00 / 30.04 | 45.5 / 44.5 | 59.6 / 48.6 | 1.394 / 1.102 | 68 / 67 | 135 / 141 | 19 / 28 |
| absolute-2 | WS | 30.01 / 30.00 | 44.0 / 47.1 | 49.5 / 58.8 | 1.142 / 1.361 | 67 / 67 | 132 / 124 | 19 / 21 |
| absolute-2 | WT | 29.97 / 30.00 | 46.5 / 40.5 | 55.8 / 59.8 | 1.286 / 1.377 | 134 / 131 | 190 / 177 | 33 / 28 |
| relative-2 | WS | 28.62 / 29.64 | 71.5 / 53.0 | 43.4 / 57.6 | 1.018 / 1.325 | 68 / 71 | 129 / 134 | 28 / 23 |
| relative-2 | WT | 29.60 / 29.43 | 50.7 / 48.5 | 54.0 / 54.5 | 1.238 / 1.283 | 101 / 134 | 158 / 195 | 39 / 30 |

Absolute pacing maintained 29.97–30.04 Hz across eight walking windows, compared with 28.62–29.69 Hz for the relative runner. Individual absolute intervals still reached 40.5–51.6 ms at p99. First browser submission to gateway dispatch took 41–46 ms at p50 across both modes. From gateway dispatch to the region's input poll took 16–19 ms. Median depth at admission ranged from four to nine preceding commands with absolute pacing and from five to twelve with relative pacing. In the first WT walk, nearly equal browser production (59.6 versus 59.7/s) accompanied 68 versus 200 ms of median queue wait. In the other absolute WT trial's second walk, a 59.8/s producer still encountered 131 ms of median queue wait. Several windows fell below the nominal production rate in both modes. Their actual walking speeds are reported alongside latency because slower movement changes the queue and pose error.

| Region trial | Link | Recovery Hz | Restore to newly numbered movement (ms) | Recovery queue p50 (ms) | Recovery simultaneous error p95 (cm) | Final acknowledged input |
|---|---|---:|---:|---:|---:|---:|
| relative-1 | WS | 29.78 | 1096 | 33 | 56 | 1202 |
| relative-1 | WT | 29.22 | 1898 | 68 | 60 | 1186 |
| absolute-1 | WS | 29.50 | 1147 | 48 | 65 | 1145 |
| absolute-1 | WT | 29.87 | 2058 | 42 | 67 | 1098 |
| absolute-2 | WS | 30.00 | 1297 | 67 | 67 | 1111 |
| absolute-2 | WT | 29.98 | 1512 | 67 | 60 | 1156 |
| relative-2 | WS | 29.30 | 1137 | 79 | 58 | 1034 |
| relative-2 | WT | 29.78 | 1401 | 33 | 74 | 1111 |

Across the eight sessions, the server applied all 9,043 numbered inputs in order (4,533 relative, 4,510 absolute), and the browser received the final cumulative acknowledgement in every session. Every logged walker tick ran both real substeps. Every stationary turn replicated, the stopped body remained within 1 mm and the final capsule error was below 1 μm. During the network cut itself, relative pacing delivered 28.58–29.72 Hz and absolute pacing 30.00–30.06 Hz. After link restoration, the full-history drain still took 1.15–2.06 s before the first fresh moving input on absolute pacing and 1.10–1.90 s on relative pacing. The absolute runner's p95 simultaneous error was 19–33 cm on the walking windows and 60–67 cm during recovery. Neither pacing mode met the 10 cm target on any measured walking window. The results support the experimental cadence control on this machine. Calibration on a dedicated host and improvement in post-cut movement remain open.

The recovery interval above starts at link restoration, while the browser can still be holding its last numbered input. Restricting the same trace to moving server poses after numbering actually resumed gives p95 of 23.2 / 23.2 cm (WS / WT, 72 / 67 samples) in absolute run 1 and 18.5 / 18.6 cm (65 / 64) in absolute run 2. The relative controls measured 11.5 / 23.2 cm (63 / 64) and 20.8 / 13.9 cm (64 / 66). All eight resumed-motion windows still exceeded 10 cm. Use `python3 worlds/ville-paris/visit/route/check-walk-recovery.py OUTPUT` for the two transports of one drained run.

Use the S5 prediction command from the browser-clock trial with the ordinary browser at `2d8a808` and server `f5d8977`, SHA-256 `23865fdce30f9c66143e76191cd0199d0c119ad7a814ed0cf06fb2ac28b0c8d4`. Retain `--confirmed-idle`, `--long-walk` and `--fixed-walk` for both runs. Add only `--absolute-region-deadlines` to select the candidate. Run `check-walk-clock.py OUTPUT` and `check-region-clock.py OUTPUT` on each receipt for the walking windows and complete server/cut traces, respectively. The receipt carries route and browser trace hashes. The phase report also hashes the gateway log used to reconstruct every substep.

| Region trial | Receipt SHA-256 |
|---|---|
| relative-1 | `9334d98ca9c9e11f67a7a7c254cee5a1fc8c6f0b62baa12310d76c3cf99083c0` |
| absolute-1 | `d7e5d3837e7dd00ee328aa7b08dc33844e970eede576b52081002917a1dfd9fe` |
| absolute-2 | `5d7900922ffa9d9a4fc4bc0376728341ae2c668de2c11ed1b15556df91223689` |
| relative-2 | `3fda655cfa3552572aa34fa3019ab7eaff8ecdd58234c7c0164aa2702cd1420b` |

### Absolute deadlines on the fixed Paris region

Use `--visit-fixed-walk --visit-absolute-deadlines` to select the experimental server clock. The CLI rejects this clock for a non-fixed visit and rejects a fixed tick rate other than 30 Hz. The existing relative clock remains the default. Both modes use Bevy's standard ScheduleRunnerPlugin to complete plugin loading, perform startup, update the region and return its requested exit status. The absolute mode disables the runner's relative wait and sleeps on the region thread before `First`. The First-through-Last timers therefore measure the region work with the same boundaries in either mode.

After each scheduled wake, the next deadline advances by a 30 Hz period on the monotonic clock. A short delay shortens the following wait. A full missed period resets the next deadline to one period after the current time. If the operating system suspended a region that was already waiting, the outstanding tick and at most one immediately following update can run on resumption. Elapsed wall time never becomes an unbounded run of simulation updates. Both modes call the same fixed region systems and run exactly two 60 Hz substeps per update.

The same release server started in one process and with separate gateway and region processes. The deterministic tests introduce two milliseconds of lateness, a large overrun and a 290 ms oversleep. A Bevy test verifies a single startup and propagation of an explicitly requested exit after three updates. The existing fixed Paris tests validate cumulative input acknowledgements, physical substeps and saturated recovery.

Two control and two candidate runs used the existing corridor executable, ordinary local WebSocket, 32 passers, two players and one observer. Both phases lasted eight seconds. The region and client shared logical CPUs 4–7 on the i5-1335U. The profiler used Linux thread scheduling counters between the existing First and Last systems. The table gives the measured rate between the first and last tick endpoints and the p95 combined region and worker CPU time. The runs took place in the order shown.

| Run | Player plateau (Hz) | Movement (Hz) | Movement substeps | Movement CPU p95 (ms) |
|---|---:|---:|---:|---:|
| Relative 1 | 29.845 | 29.791 | 476 | 3.173 |
| Absolute 1 | 29.994 | 30.003 | 480 | 3.213 |
| Absolute 2 | 29.981 | 30.005 | 480 | 3.172 |
| Relative 2 | 29.876 | 29.843 | 476 | 3.156 |

All eight phases executed two physical substeps for every completed region tick. Over an eight-second phase, the elapsed time between the first and last tick endpoints exceeded the nominal duration of those intervals by 32.8–55.4 ms under the relative clock. The signed range under absolute deadlines was −1.4 to +5.1 ms. Each moving player travelled 4.00004 m per simulated second under the absolute clock and 4.00007–4.00008 m under the relative clock. The two CPU observations per mode are too few to establish a performance equivalence margin.

A separate absolute-clock run suspended the entire process for 1,000.258 ms with SIGSTOP/SIGCONT. The region logged tick 268 at 3.467 ms after SIGCONT and the full trace had consecutive tick numbers. The tick-end interval spanning the suspension was 1,013.061 ms. One 2.760 ms interval followed, then 33.955, 33.460, 34.403 and 32.278 ms. Network delivery and simulated time can still lag real time after a suspension.

To reproduce, build `paris-server` and the `corridor_replication` example in release. Use the seeded 32-passer bundle and route from the corridor baseline. Run the command below first with `OSAGE_CORRIDOR_ABSOLUTE_DEADLINES` unset and then with it set to 1. The measured production binary has SHA-256 `23865fdce30f9c66143e76191cd0199d0c119ad7a814ed0cf06fb2ac28b0c8d4`.

```sh
OSAGE_CORRIDOR_PROFILE_TICKS=1 OSAGE_CORRIDOR_FIXED_WALK=1 OSAGE_CORRIDOR_SERVER_CPUS=4-7 \
  taskset -c 4-7 target/release/examples/corridor_replication "$seeded_manifest" "$player_route" spatial ws 8 2
```

### Reassigning elapsed stationary substeps

An offline replay used both reversed region-clock pairs above, with the same eight browser and gateway traces, all admission times and the actual order of all substeps. A FIFO replay reproduced the observed applied sequence after every substep across 9,043 numbered inputs. The alternative assigned at most one empty slot from the immediately preceding tick to an admitted, neutral, unchanged-heading input. Every intervening step must have held the same player stationary. Applying another input invalidates the donor. The ordinary current substep could then process one command. The study assumes the hold is physically idempotent, an optimistic bound on eligibility. These runs used forward walking and an explicit stationary turn. Original admission and browser traces are held fixed, so results predict server application times only.

| Trial | Link | Empty substeps during cut | Eligible neutral donors | Inputs applied earlier, entire session | Greatest application gain (ms) |
|---|---|---:|---:|---:|---:|
| relative-1 | WS | 111 | 1 | 8 | 32.95 |
| relative-1 | WT | 112 | 0 | 0 | 0.00 |
| absolute-1 | WS | 120 | 1 | 9 | 35.89 |
| absolute-1 | WT | 119 | 0 | 0 | 0.00 |
| absolute-2 | WS | 117 | 0 | 0 | 0.00 |
| absolute-2 | WT | 118 | 1 | 6 | 33.26 |
| relative-2 | WS | 119 | 0 | 0 | 0.00 |
| relative-2 | WT | 118 | 2 | 15 | 35.98 |

The five eligible donors represent 83.3 ms of simulated time across eight sessions. Three came from initial rest, one from the stationary turn interval and one from final rest. They were 12.4–44.2 ms old in wall time when reused. Each neutral had already been issued locally 20.7–47.3 ms before its donor, and none had reached the gateway at the donor instant. In the cut there were 111–120 empty slots per session (1,850–2,000 ms of simulated time), but none could pay for an eligible neutral. In 180 other opportunities the next input actually moved the player; in eight it changed heading. Only four of the 180 moving inputs had even reached the gateway when the donor held the player stationary. Backdating any such move changes the pose available to observers and potentially to passer avoidance.

All 6,445 interior walking inputs and all 1,101 fresh walking inputs after numbering resumed had **zero application-time gain**. The full history's last numbered command during the outage had zero gain in every session. The original final acknowledgement arrived 318–801 ms after release and final capsule error was below 1 μm in every session. Candidate application of the final number advanced by at most 0.095 ms. The traces support closing this neutral-only candidate without a live trial. They cannot predict a fresh feedback loop under a policy which actually changes moving input times.

Run `python3 worlds/ville-paris/visit/route/check-elapsed-walk.py OUTPUT` against each of the four region-clock trial directories. It validates the raw trace hashes and reports each potential donor, its origin, wall-clock age, timing relative to input issuance and gateway dispatch, plus per-phase application deltas.

### Physical lag and historical reconciliation on straight walking legs

The eight region-clock sessions provided 3,152 distinct published poses across 16 interior walking windows. Each comparison checks that every numbered input from the reported authoritative sequence through browser receipt was forward at the same heading. All 3,152 passed, including after the intermediate stationary turn. Each forward step requests 1.4/60 m. For every published pose we reconstructed the displacement of the locally issued but unrepresented steps along that heading, then subtracted that vector from the measured 3-D displacement. This accounts for the actual number of steps during timer stalls. The elapsed-wall alternative multiplies the age of the published input at the region timestamp by 1.4 m/s.

The table gives p95 in centimetres, first / second leg. Historical error compares the raw local pose when the published input was first numbered against its later authoritative pose. Receipt-time error compares the same authoritative pose with the physical sample current when the browser received it.

| Region trial | Link | At region stamp | From numbered steps | Vector residual | At browser receipt | Same numbered input |
|---|---|---:|---:|---:|---:|---:|
| relative-1 | WS | 30.17 / 30.11 | 30.33 / 30.33 | 0.38 / 0.44 | 46.49 / 46.43 | 0.25 / 0.29 |
| relative-1 | WT | 37.17 / 27.82 | 37.33 / 28.00 | 0.47 / 0.40 | 44.17 / 34.81 | 0.33 / 0.28 |
| absolute-1 | WS | 23.18 / 20.86 | 23.33 / 21.00 | 0.31 / 0.40 | 39.51 / 41.76 | 0.23 / 0.24 |
| absolute-1 | WT | 18.58 / 27.83 | 18.67 / 28.00 | 0.35 / 0.35 | 27.90 / 44.13 | 0.25 / 0.27 |
| absolute-2 | WS | 18.59 / 20.81 | 18.67 / 21.00 | 0.28 / 0.30 | 41.84 / 39.50 | 0.21 / 0.22 |
| absolute-2 | WT | 32.52 / 27.85 | 32.67 / 28.00 | 0.36 / 0.42 | 39.53 / 37.21 | 0.25 / 0.25 |
| relative-2 | WS | 27.83 / 23.15 | 28.00 / 23.33 | 0.30 / 0.32 | 48.81 / 41.81 | 0.22 / 0.26 |
| relative-2 | WT | 39.49 / 30.15 | 39.67 / 30.33 | 0.37 / 0.48 | 46.50 / 46.42 | 0.28 / 0.30 |

Pooled p95 simultaneous error was **32.51 cm**. Outstanding forward steps predicted **32.67 cm** at p95. The p95 of the individual 3-D vector residuals was **0.39 cm**, and on 95% of comparisons that residual was at most **2.61%** of the observed error. Using wall time alone predicted 34.21 cm at p95, with 11.61 cm p95 absolute per-pose error. The local sample was 13.0 ms old at the median and 82.9 ms old at p95 at the region's timestamp. Using the latest physical *or reconciliation* sample at that timestamp gave the same pooled p95. Moving the comparison to browser receipt raised p95 to **44.13 cm**, with 84.8 ms median and 224.7 ms p95 between the region stamp and receipt. Matching the original local pose by authoritative sequence instead gave **0.26 cm** p95.

For 6,445 moving inputs over those windows, first local numbering to first send took **0.20 / 8.20 ms** (p50/p95), first send to gateway dispatch **42.57 / 59.70 ms**, gateway dispatch to regional admission **17.28 / 32.34 ms**, and admission to application **99.65 / 199.33 ms**. In the 158 snapshots at or above pooled p95, the measured error averaged **34.99 cm**. Classifying the outstanding commands at each actual region timestamp gave mean displacement contributions of **0.28 cm** before first send, **6.37 cm** in transit to the gateway, **0.21 cm** awaiting the region poll, and **28.30 cm** admitted but awaiting application. No later applied input preceded those particular stamps. The queue accounted for 80.5% of the modelled tail displacement and network transit for 18.1%. These are joint contributions on the same high-error poses. Poll occupancy is low specifically at the post-poll observation point even though individual inputs waited a median 17.28 ms for the poll.

Five snapshots exceeded 3 cm in at least one of the vector-residual or historical tests. All came from the second absolute-1 WS leg, at authoritative sequences 763, 765, 767, 769 and 771. The raw browser trace contains a backward correction, repeated local positions during newly numbered steps, then a forward correction. Both maximum vector residual and maximum historical error reached 39.67 cm. This episode remains in all statistics. Reconciliation keyed by applied input can distinguish physical divergence from unapplied movement and expose episodes like this one. A successful same-sequence check alone cannot establish a 10 cm current-time bound for local or remote observers. The traces model the cooperative, static walkway and measured browser, without retiming authoritative movement or replaying interactions with other actors.

Run `python3 worlds/ville-paris/visit/route/check-walk-lag.py RELATIVE_1 ABSOLUTE_1 ABSOLUTE_2 RELATIVE_2` against the four receipt directories. It verifies the input and pose hashes and retains command-delay distributions, comparison-time quantiles, signed projections, and the stage breakdown for each walking window and the pooled tail.

### Reassigning empty slots with interacting passers

A fixed region can observe the same numbered commands in the same packets at the same arrival ticks under two histories. In the first, the player kept walking and the network delayed the remaining packets by one tick. In the second, the producer left that tick empty and then generated the same commands. Neither sequence numbers nor the region's idle duration identify the original placement of the missing input.

The release regression fed all 506 numbered commands from a Chromium WebSocket run through SDK intents, the Paris authority and its two 60 Hz world substeps. The keys produced a walk, a stop, a 0.08 rad turn while stationary, another walk and a release. Sequence order and float32 headings come from the preserved keyboard trace (SHA-256 `b9292b98c6e5dbb8ba2df7ee16a2e33db030c543641bc591a59a0947cb4266e8`). The test uses nominal input slots, a synthetic static wall and two real Paris patrol actors. One crosses the player and one walks on a separate lane. It sweeps all 53 whole ticks strictly inside the first walking spell.

| Empty physical slots | Ticks with a changed published crossing passer | Passer change in missing tick / following tick at peak | Player-only correction in the following tick |
|---:|---:|---:|---:|
| 1 | 20 of 53 | 1.208 / 1.792 cm | 7.000 cm |
| 2 | 21 of 53 | 2.407 / 2.973 cm | 9.333 cm |

The table counts displacements above one micrometre and selects each peak by the next tick's passer displacement. A regular tick permits 4.667 cm of player travel. The second passer stayed on its original path through the entire two-slot peak trial. Both histories finished at sequence 506 and the same position after 6.817 m of total movement. Equal terminal distance therefore misses the transient change to the crossing passer. The minimum separation between capsule surfaces at sampled region tick ends remained positive. At the first tick after the two-slot gap, correcting only the player's position would give 57.33 cm of separation, while restoring the whole region gave 60.02 cm.

The stop and turn controls distinguish physically different empty slots. Omitting the last forward sample before stopping changed the published position by 2.33 cm. Omitting two settled neutral samples preserved both positions and headings. Omitting the stationary turn preserved the player's feet and changed its heading by 0.08 rad. With the same controls the wall limited final Z to 3.789 m, compared with 9.401 m on the open grid.

For the two-slot peak, the test retained an actual region at the common checkpoint reconstructed from the observed prefix. Replaying the received suffix from that checkpoint with the original slot placement reproduced the observed player position, heading, acknowledged input, movement totals and both passer poses exactly over all 254 measured ticks. Choosing that placement requires information beyond the observed packet stream. A production rollback would also need to reconcile states already sent to other observers and any dependent events. The fixed server retains causal input order. The [neutral-only counterfactual](#reassigning-elapsed-stationary-substeps) measures the separate case in which the already executed neutral action is unchanged.

Reproduce with `cargo test --locked --release -p osage-paris-server --test walk_slot_replay -- --nocapture`. The `SLOT_REPLAY` row reports every tested gap, both control actors, stop, turn, wall, clearance and reconstruction results.

### Reproducing the 39.67 cm historical WS correction

In the absolute-1 WS capture, sequence 753 (region tick 1054) carried feet at (60.593418, −0.764009, 80.725945). The region stamped it at 32,385.96 ms on the browser clock, the independent SDK replica recorded it at 32,510.20 ms, and the prediction hook recorded the completed reconciliation at 32,530.10 ms. Thirteen inputs remained. The first replayed step advanced 2.32 cm, then the remaining twelve and fresh inputs 767–771 stayed on the identical physical coordinates. Reconciliation therefore moved the predicted capsule backwards 27.85 cm. At tick 1055, sequence 755 restored the capsule beyond the blockage, and replaying sixteen inputs moved it forward 39.50 cm. The original local pose for 771 was 39.67 cm from its eventually published pose. These numbers compare actual body positions obtained from Rapier. Replaying the received poses and inputs in order reproduces them independently of network and browser timing.

The reproduction needs just triangle 241 (zero-based) of the published road collision mesh. The primary Rapier sweep returned exactly zero displacement after twenty contacts on this single walkable face. The world-space contact normals had upward components near 0.99997. The fix retries a completely stalled, grounded translation along the first contact's tangent when every reported collision is walkable. The retry uses the ordinary collision sweep, and the body and world still advance exactly once. The CI exercise drives the recorded sequence through the normal prediction and capsule implementation, then tests the capsule against a solid vertical wall. The one-triangle case failed with the preceding walker, and both fixtures passed in Node and Chromium with Rapier 0.12.0.

Across eight recorded sessions, an offline replay reproduced the command counts and outstanding queue lengths for 13,060 physical samples. Five physical samples and one reconciled pose changed by more than 1 mm, all in the identified episode. The corrected local pose for 771 was 0.18 cm from its authoritative pose.

| Comparison over the same 3,152 walking poses | Recorded p95 / maximum | Corrected replay p95 / maximum |
|---|---:|---:|
| First local pose for the same numbered input | 0.260 / 39.67 cm | 0.259 / 0.81 cm |
| Latest local physical sample at the original region timestamp | 32.51 / 39.51 cm | 32.51 / 39.51 cm |

Run `node worlds/ville-paris/visit/route/check-capsule-replay.mjs MANIFEST RELATIVE_1 ABSOLUTE_1 ABSOLUTE_2 RELATIVE_2`. The verifier checks the manifest, static contact assets and raw pose hashes and replays recorded client inputs, authoritative poses and reconciliation order against their original timestamp cut-offs. This proves the controller repair against the captured workload. A new live timing distribution would require a separate capture.

A separate live S5 smoke ran WS then WT with the corrected browser at `061d97d`, the same pinned absolute/fixed region and a fresh two-second cut per transport. WebSocket acknowledged its last input 1,113 and WebTransport 1,164. Full stage logs accounted for all 2,277 numbers. The ordinary live oracle measured same-input p95 of 0.26 / 0.28 cm, simultaneous pre-cut p95 of 23.18 / 27.78 cm and simultaneous recovery p95 of 69.59 / 83.53 cm (WS / WT). The largest historical errors in the two interior walking windows were 0.34 / 0.49 cm per transport. Both final physical errors were below 1 μm. The receipt SHA-256 is `d22ca0491a80e01f0892fe09cec0e4f3bd1cdc7e02ad17cccb9ae0c19d98e808`. One session per transport checks the live entry points. Repeatability requires further sessions. The synthetic obstruction check also holds the grounded capsule before a 76-degree rising face after two seconds of input.
