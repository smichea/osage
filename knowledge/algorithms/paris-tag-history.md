---
type: Algorithm
title: Historical visibility in the Paris tag game
description: Resolves a sporting tag against player avatars and course volumes at the actual region tick displayed by the client.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/tag_geometry.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, region, world-action, history]
sources:
  - id: q15
    title: Q15 — One authoritative answer to a shared interaction
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md
generated: { by: "OpenAI/Codex", at: "2026-12-14T20:31:41Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A player selects another avatar while a course obstacle is moving. The region may receive the action after both players and the obstacle have moved.[^q15]

# Idea

Keep completed region poses in a short, tick-indexed history. Reconstruct all participants in one coordinate frame at one instant.

# Method

The optional Paris plugin records each player avatar's replicated ID, owner session and feet after the region's walking systems. Register a static or moving course box with its half extents and a root transform. Update moving volumes before `TagGeometrySet`. The snapshot copies box centres, orientations and scaled extents. Each frame receives Bevy's elapsed real time sampled at the beginning of the update. This clock captures inter-update stalls. It cannot distinguish two times inside a single update. The region harness advances that same clock by a manual duration.

A request names an exact recorded tick. Its session must have owned its actor at that tick, and the supplied origin must lie within 0.25 m of the actor's eyes. The query starts at those historic eyes and uses a finite direction of length 1 ± 0.001. A player is selectable within a game box of width 0.40 m and height 1.85 m measured from its feet. Select the nearest eligible surface within 100 m, excluding the player who acted. At equal distance choose the smaller replicated avatar ID. An opaque course volume at or before that surface gives a blocked result. With no visible avatar and no intervening course volume the result is a miss.

In a two-region sporting visit each simulator publishes a numbered snapshot under its process generation, course digest, allocator namespace and clock. Capture fixed walkers after the second movement substep, before handoff systems convert a simulated body to its outgoing replica. Capture the moving obstacle after its course system runs. On a request, check the age of the displayed tick in the receiving gateway's own history. Read both members' slots for that exact tick and validate their generations and distinct body IDs. Authenticate the historical acting body by its stable ID and per-world principal. Read the recipient principal from the same snapshot as the intersected body. At the adjudication tick, verify that the same entity ID and principal are still present. A short rendezvous allows the other region to finish publishing that tick. The score transaction can then credit that player across a change of simulator. A departure followed by a new admission cannot credit the replacement avatar.

## Drawing the selectable frame

Each gateway reads the same two sealed slots to publish the sporting scene. On the local Paris world entity, `paris.tag_display/1` carries the tick and a completion flag. Each visible player and gate carries a reliable value of that type with its own tick, translation, rotation and scale. The display encoder omits an exact unit scale. Receivers replace the previous pose. An absent scale restores unit scale, and an absent rotation restores identity even on a reused mesh. A camera cut changes the submitted ray on the first draw with the new camera. The server assembles the objects by replicated ID. It publishes a distant player with its public appearance and current score, and a gate with its authored bounds. Spatial replication applies to each object. The world marker contains no roster or coordinates. The page records the assembly time and authority generation of the image it draws. A new click requires that drawn image to be less than 200 ms old and still in the current generation. An incomplete world marker or a change to the visible roster advances the generation. [Regional display implementation](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/tag_geometry/display.rs)

The ordinary visit page discovers this component in Welcome. It waits for a complete world marker and matching poses for every sporting object in its current membership. The marker and pose changes can arrive in either order. A membership change or an explicit incomplete marker invalidates the assembled view. When the player acts, the page submits the tick of the frame it actually drew. The receiving gateway applies the 200 ms history check independently. [Browser frame assembly](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/tag.js)

# Invariants

Every pose and volume in one selection comes from the same exact tick. A view 200 ms old remains eligible. An older view expires. A future or unavailable frame cannot select an avatar. A client origin within tolerance never shifts the actual selection line. A regional snapshot includes simulated player bodies with a controller identity, including a transferred actor without a local session. Departures take effect in their published tick even though the region physically despawns their entities in its later replication phase.

# Cost

Memory scales with the number of sampled actors and volumes times the number of ticks in 200 ms. A secondary cap retains at most 64 snapshots. A selection scans one frame's avatars and blockers. The shared deployment retains 64 on-disk slots per region and atomically replaces one slot per tick. A regional query reads both slots. Each complete display tick also sends one reliable pose per sporting object admitted to that session and a world marker. The cost grows with the visible population and the update rate.

Each periodic score refresh acquires a nonblocking shared lock on the journal’s transaction file. Both regions can refresh concurrently. Receipt lookup uses a bounded shared lock. Membership updates and score commits take an exclusive lock. A lookup miss releases its guard before adjudication. Commit checks the operation key and arguments again under the writer lock. A commit holds it through synchronization of the replacement record and its parent directory. A busy refresh keeps the last visible revision. A region retains the last validated record up to 1 MiB and compares the current bytes before deserializing. Identical bytes preserve the previously validated binding, membership generation and score. A changed record is decoded and validated. Larger files use the streaming decoder. An action or receipt lookup invalidates the retained bytes. The cache saves decoding work while the region still reads the file and respects a busy writer.

# Failure modes

The world author supplies root-space game volumes and must schedule their movement before capture. Visual scenery and decorative passers have no implicit tag volume. A malformed registered box invalidates the frame's geometry. A restart advances regional membership and invalidates frames written by its predecessor. Missing history, mismatched generations and duplicate simulated IDs prevent a definitive geometric decision. The two processes require a trusted shared filesystem. A live peer that sealed the previous tick gets up to two nominal region ticks to publish the current display frame. If its preceding frame is already missing, the gateway publishes an incomplete marker immediately and withdraws its display replicas. The local walkers continue stepping. Current-target verification during adjudication has its own two-tick bound.

# Alternatives

A larger virtual course could index its shapes spatially. An interaction requiring fractional-tick client poses would require a separate interpolation and time contract.

# Oracle

`cargo test -p osage-world-paris --lib tag_geometry` runs a synthetic, asset-free 100 m course. It checks the first avatar, an occluder, a translated and rotated occluder, moving players, invalid origins and directions, disconnection, range, time boundaries and deterministic ties. The integration test `cargo test -p osage-paris-server --test tag_history` admits two players with the real region harness, positions their avatars on a synthetic 100 m strip, then resolves the open, obscured and departed cases at ticks read from the observing player’s SDK replica.

The live three-session [S5 wire oracle](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md) records the replicated gate and both avatars at one tick, then checks the real action, repeat and lost-reply recovery on the published Grenelle visit. Its optional WebTransport trace pairs a selection with the QUIC packet carrying its request, the corresponding ACK and the send-side STREAM ranges at both endpoints. The receipt identifies intervals suitable for the RTT-plus-two-ticks comparison. The synthetic playground runs the same sessions with a stationary or moving player and compares exact-tick replicated poses at the three clients.

A [three-process regional trial](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/tag_regional.rs) compares the clear and blocked 100 m attempts with an independent single-region game. A moving target and gate make the historic and current rays yield different outcomes. [Recovery oracles](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/tag_regional_faults.rs) stop or kill a process and verify the public score and receipt.

The [regional display tests](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/tag_regional_display.rs) exercise spatial exit and re-entry, process loss and a held neighbour. The world tests also check that an imported movement checkpoint takes over the existing display entity with one replicated ID.

The paired release check generated 0, 64 and 384 retained receipts from real score commits by six principals. Each population included 384 unchanged calls and 24 first reads per implementation. Both readers saw the same file and contents with warm filesystem pages and no competing writer. At 384 receipts (93,150 bytes), the original cache experiment used an exclusive lock for both readers. The unchanged-read p95 was 1,826 µs for full decoding and 57 µs for the cached reader. The first read after a commit took 1,553 and 1,208 µs respectively at p95.

A second run paired the same exclusive full-decoding reference with the production cached reader under a shared lock. At 384 receipts the unchanged-read p95 was 2,757 µs for the reference and 118 µs for the production reader. After the next commit the respective p95s were 2,660 and 2,121 µs. The reference timings changed between runs. These paired measurements show the cost per refresh on warm pages. Reader contention is measured separately in the [two-region S5 score campaign](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md). Run `cargo test --release -p osage-world-paris --lib regional_score_refresh_cost -- --ignored --nocapture`. [Reader, baseline and equality checks](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/tag/store/tests.rs)

## Trace the actual 200 ms decision

Enable `RUST_LOG=info,osage_action_timing=trace,osage_tag_timing=trace` on the shooter's gateway and region. Gateway ingress starts when the authenticated connection task dequeues a decoded action for forwarding. Region ingress ends when the admitted session's request enters the world action queue for that Update. The two stages record Unix microseconds and process-local monotonic microseconds. Compare monotonic values only in the same process. These boundaries exclude the client's send and the transport's earlier receive/decode work. The reply timestamp marks the world's reply submission.

The [gateway](https://github.com/smichea/osage/blob/main/crates/osage-server/src/gateway.rs) samples `unix_us` immediately before sending into the region link and `sent_us` after success. It emits the event after the send. Sort by the sampled clocks, since the regional trace can appear first. Only the local in-process link bounds insertion into the receiver's own inbox this way. For a remote link these samples cover the local handoff only. Use the [crossed comparison](../oracles/tag-live-age.md#crossed-dispatch) to compare the bounds with each regional poll.

The handler compares Bevy `Time<Real>::elapsed()` at adjudication with the value at capture of the *requested* geometry tick. The deadline is capture + 200,000,000 ns. The age test is strictly greater than 200 ms. The file-driven region advances this clock by one configured period per released tick. The trace records eviction and whether age, the 64-frame capacity, or both were reached. A `geometry` event follows successful retrieval of the local or regional geometry. A retry answered from a previous operation can skip lookup entirely. The durable outcome uses authenticated principal, incarnation, actor and input sequence. The reader checks the serialized attempt's view tick and ties result or rejection to that key. Ambiguous request IDs, missing samples and incomplete evidence fail the reduction.

A local Grenelle WebSocket trial used real A/B regions and a single-region control. The SDK held the file clock for 250 ms after confirming gateway receipt of its numbered shot. The shooter then reused the identical view for a new sequence after eight additional released ticks. Both SDK replies matched the journal.

| Request / sequence | View → decision tick | Gateway → region (monotonic ms) | Region → lookup (same host wall ms) | Age on decision clock (ms) | Geometry retrieved | Result |
| --- | --- | ---: | ---: | ---: | --- | --- |
| 501 / 1 | 107 → 108 | 272.157 | 13.700 | 33.333333 | 107 | Tagged actor 1035 |
| 502 / 2 | 107 → 117 | 7.535 | 17.552 | 333.333330 | None | View tick expired |

For both requests the capture clock was 233,333,331 ns and the deadline 433,333,331 ns. The region evicted 107 at tick 114 because of its age. These controlled trials separate waiting at ingress from ageing of a captured frame. Previously collected seed-73 traces have no corresponding ingress or adjudication timestamps.

```sh
# Use an empty output directory and select just this test when emitting raw traces.
mkdir "$OUT"
OSAGE_TAG_TIMING_DIR="$OUT" OSAGE_ID_TEST_MANIFEST="$MANIFEST" cargo test --offline \
  -p osage-paris-server --test visit_region_ids \
  walker_handoff::regional_tag::tag_age_uses_the_frame_clock_across_a_controlled_gateway_wait -- --exact --nocapture
python3 worlds/ville-paris/check-tag-action-clock.py "$OUT/A.log" "$OUT/score.json" \
  --sdk "$OUT/sdk.json" --output "$OUT/clocks.json"
```

For a live sporting campaign run the same reader with the shooter's region trace and the saved score, omitting `--sdk`. Supply `--gateway-log` if the forwarding gateway ran separately. The reader expects a single process incarnation, a recorded geometry capture and an outcome still retained for each evaluated shot. The raw captures, binary, fixture, hashes and report for this trial are in `bench/out/agent-roadmap/regional-tag-expiry/grenelle/`. [Clock and journal reducer](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-tag-action-clock.py)

## Queue depth at the history boundary

The [same-tick queue test](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/tag_regional.rs) compares one and four prior expired requests before the last request. Use two adjacent complete SDK views. The regional clock releases a single tick for the whole batch. In the 30 Hz fixture, check 233,333,331 ns for each expired view and 199,999,998 ns for the last view. Require age eviction, a matching journal entry and SDK response for each rejection. Measure the last request from region ingress to lookup separately from the wall time to the client's read. [Results and reproduction](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#queued-decisions-at-fixed-view-age)

## Free-running view age

The [independent player oracle](../oracles/tag-live-age.md) compares one and two concurrent senders without stepping the clock. Compute elapsed time from the recorded frame times. Six intervals can fall on either side of the 200 ms limit. Count completed captures between gateway ingress and lookup separately from the wall time spent waiting for earlier requests.

## Linked inboxes

The [paced comparison](../oracles/tag-live-age.md#linked-comparison) feeds the same SDK view to two independent scores under one operator clock. The final empty inbox poll precedes geometry capture. Bound the poll separately in each process before comparing decision ticks. Equal logical frame times do not guarantee simultaneous admission.

The [paced trial](../oracles/tag-paced-wait.md) traces presence and display assembly separately after capture. Both include journal work.

The [linked S5 audit](../oracles/tag-live-age.md#linked-s5-polls) compares one actual enqueue to the polls of both regions. Only the receiving region contributes a decision.

The [stage audit](../oracles/tag-live-age.md#inside-a-regional-update) times the regional record separately from geometry construction, display assembly and installation.

With `osage_update_stages` enabled, the region timestamps membership and namespace checks, slot access, prior snapshot read and validation with copying. The journal samples the supplied clock after temporary file creation, serialization and flush, file synchronization, rename and directory synchronization. Ordinary saves supply a no-op callback. The region emits the record event only after the directory sync succeeds.

The [regional decision checks](../oracles/tag-live-age.md#regional-decision-checks) distinguish two paths to `view tick unavailable`. The historical lookup can fail before the regional geometry event. A complete historical view can also select an avatar whose current presence cannot be established while the peer is paused. The test `retained_view_can_resolve_while_current_presence_is_unavailable` holds B at tick 325, resolves 320 on A and requires a failed presence check at 326 until B publishes it.

# Reuse

Install `TagGeometry` with the sporting action, and read `TagHistory` from a handler ordered after `TagGeometrySet` in the world phase. Persistent outcomes, replay suppression and network delivery belong to the caller.

[^q15]: Osage, [Q15 and the S4 sporting scenario](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q15--one-authoritative-answer-to-a-shared-interaction).

## Contention on a repeated action

Reviewed 2026-12-17 against [Rust File::try_lock_shared](https://doc.rust-lang.org/std/fs/struct.File.html#method.try_lock_shared)
(local toolchain 1.99.0) and [SQLite version 3 locking](https://www.sqlite.org/lockingv3.html).
SQLite permits concurrent readers and reserves later phases for a
writer. Paris already uses the corresponding shared mode for periodic
refresh. Receipt lookup still takes the same exclusive transaction as
a commit, despite reading only. A replay immediately after a hit can
therefore compete with the other region's first refresh after commit.
The observed stale score at request 415 has no lock trace, so this is
a candidate explanation.

Compare the existing exclusive lookup and a bounded shared lookup
while a second region holds a periodic read. Require exact replay of
an earlier rejection, the following hit at revision one and an absent
operation, with unchanged durable bytes. Preserve the existing deadline
against writers and nonblocking refresh. Never upgrade in place. The
commit must read again under exclusive access and check membership and
operation identity. This targets reader contention only. SQLite's
writer queue and recovery protocol are outside this comparison.

The store regression `replay_after_a_hit_can_overlap_the_recipient_refresh`
returned WouldBlock on the first lookup with the exclusive reader.
With D-361 it replayed both receipts and returned no result for the
third key. The recipient then saw one point at revision one in the
same protected read. The separate rename-before-sync control kept
both lookup and refresh out while a writer held the file. The
[on-wire replay](../oracles/tag-live-age.md) verifies the public
score with a reader held open through the retry.
