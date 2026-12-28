<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Sporting tag in the Paris visit

The Paris region offers the optional `paris.tag/1` game action when the operator supplies both a course and a journal. Clients discover it through the advertised `paris.tag_player/1` component. The ordinary shared visit and its door can run independently or with the game.

Sporting visits enable TCP_NODELAY on accepted WebSocket sessions. The WebSocket ABBA trial on the mapped quay measured 115.5 ms p95 for the 48 sporting requests with immediate sends and 218.9 ms with the ordinary TCP policy. The server sent 36.17 versus 11.47 data segments per second on the acting player's connection, carrying 5,276 versus 5,252 TCP payload bytes per second. Other visits inherit the gateway default. [Timing, retransmissions and packet counts](../../../design/q15-sporting-network.md)

```sh
paris-server --visit-manifest "$manifest" --content-url "$content_url" \
  --visit-tag-course "$course" --visit-tag-store "$private_dir/tag.json"
```

The course is a local JSON description of the playing area in the visit's coordinates. Set `manifest_sha256` to the SHA-256 of the exact manifest. Each gate has a centre and three positive half extents in metres. Optional `travel` and `period_ticks` move its centre to the other endpoint at half a period and return it at a full period. For example, a virtual gate at `[5, 1, 0]` with `half_extents` of `[0.25, 1, 1]` can move 3 m along Z over a 60-tick period by adding `"travel": [0, 0, 3], "period_ticks": 60`. An explicitly empty `gates` array defines an open course. The authority records the gate and player shapes on every region tick. The rule uses these authored game volumes; an occluding building in the rendered city must be represented in the course to participate. Gates replicate their bounds and current transform.

In a single region, bind the journal to one manifest and one exact course file. The process locks the file for a single writer, allocates a new epoch on every open and fails startup if the stored course differs. Players' scores and action revisions survive a restart. The private JSON store rewrites the journal on the region thread. The number of distinct players determines its long-term size.

Send `paris.v1.TagAttempt` as the arguments of a reliable `ActionRequest`, with the sender's controlled avatar in `target`. Supply its published epoch, an increasing action sequence within this incarnation, the tick of the displayed view, the origin and a unit direction. Each transport attempt gets its own nonzero request ID. A new operation requires an identified human player, ownership of the current avatar and a view within the 200 ms history window. Its declared origin must agree with the avatar's historic eyes. There is a three-region-tick cooldown between accepted actions on an avatar. A tagged, blocked or missed outcome has a durable revision and commit tick. The recipient sees its score and latest tag revision on the reliable component, and the sender sees its latest action revision. The ordinary spatial replication rules determine which observers receive each player's component.

Retry the original epoch, avatar, sequence and arguments after a lost reply. The journal retains the last 64 decided operations per authenticated principal. A duplicate replays the saved bytes, even if the old avatar has left or its numeric ID now denotes another player after restart. Reusing that key with different arguments is rejected. An expired incarnation cannot create a new outcome. A write failure leaves the live score and operation uncommitted.

```sh
cargo test --locked -p osage-world-paris --lib tag_geometry
cargo test --locked -p osage-paris-server --test tag --test door
```

The region harness includes a synthetic 100 m court with two controlled clients and an observer. On the mapped Grenelle bridge the full-support visit reached 99.976 m between players over both transports. The default route crop remains 261 × 205 cells. A course entirely on the quay needs additional quay coverage. [Bridge procedure and results](../../../design/q15-sporting-network.md#100-m-on-the-mapped-bridge) · [Region integration cases](tests/tag.rs) · [Roadmap acceptance](../../../design/07-city-scale-quality.md#q15--one-authoritative-answer-to-a-shared-interaction)

## Two-region sporting visit

Use two local Paris processes, one cooked manifest and one fixed 30 Hz clock. Give the processes distinct listen addresses and the same initialized entity-ID ledger. Use the same absolute paths for the score, geometry history and course. Both processes specify the region that simulates the moving gate. For an A/B visit with the gate on B, pass the following options to each standard visit command.

```sh
--visit-fixed-walk --region-tick-file "$clock" --entity-id-ledger "$ledger" \
  --visit-tag-course "$course" --visit-tag-store "$score" --visit-tag-history "$history" \
  --visit-tag-region "$region" --visit-tag-peer "$peer" --visit-tag-gate-region B
```

Use A and B as the values of `region` and `peer` on the first process, and B and A on the second. To transfer a player during the game, enable the [walker coordinator](../../ville-paris/visit/walker-handoff.md) with the same logical region labels. The geometry and score journals are distinct files. Each records the path of its counterpart. Both members must agree on the course bytes, gate assignment, membership, clock and allocator.

The action on the shooter's gateway requires its authenticated player and current control of the actor. The decision reads body and obstacle poses for the displayed tick. A transferred body contributes the end of the actual simulator's last movement substep. A potential hit checks that the exact target ID and principal still exist at the adjudication tick. This second lookup can wait up to two region ticks for the other simulator to publish its current frame. The original displayed frame determines the intersection. A player who leaves and rejoins with a new avatar keeps their prior score. A confirmed hit carries the target's per-world principal into the single score transaction. The gateway returns the ordinary tag result to the shooter. The target's gateway publishes the score on its replicated player component. A region that already ran its update can publish that change on the next tick. An authenticated player can retrieve an existing receipt through the surviving gateway after losing their connection.

| Mapped bridge check | Observation |
| --- | --- |
| Clear view | After 1,491 numbered target steps, the horizontal separation was 100.000 m. A's shot used view 851. By its commit at 855 the gate had closed and the target had moved 0.400 m laterally. The regional result and control both awarded the point. |
| Obstructed view | View 875 produced a blocked result at 877 on both deployments. The action revision advanced to two and the target kept one point. |
| Lost or unavailable evidence | Replaying the clear shot returned its original receipt. The expired shot and the shot with a missing neighbour frame were rejected. A killed shooter process left zero points before commit and exactly one after commit. |
| Transfer at 100 m | B handed target 1035 to A at tick 892 with one point. The original socket on B kept driving the target. For view 900 it again moved 0.400 m before the decision at 904. Revision three awarded its second point. Both players' regional views of the transferred actor, the observer on B and the control agreed. The first hit still replayed with its original commit tick 855. |
| Late spectator after transfer | On the mapped bridge, a new unscoped observer joined B with target 1035 already on A. Its first snapshots included both players, the gate and the scene at tick 901, including the target’s first point. It then observed revision three and the same target pose as the single-region control. The generated court also passed. |
| Shooter transfer | After walker 1002 moved from A to B, its original SDK connection on A obtained the same result as the single-region control at tick 107. |

Run the [SDK trial](tests/support/tag_regional.rs) on the content-addressed bridge by setting `OSAGE_ID_TEST_MANIFEST` to its manifest. Leave it unset for the generated flat 100 m court.

```sh
cargo test --locked -p osage-paris-server --test visit_region_ids regional_tag -- --nocapture
```

### Display on the two gateways

The regional options above enable `paris.tag_display/1` in Welcome. Connect the ordinary shared visit page to either gateway. On a complete tick its Paris world entity carries `TagDisplay { tick, complete: true }`. Every player and gate visible to that client carries a value with the same tick and a full pose. An absent scale resets all axes to one, including when the previous pose had a non-unit scale. The client waits for matching values before drawing a selectable frame and submits the tick of the frame it drew. A remote player has its public walker appearance and score under the same entity ID as its simulator. The gate has the same ID, bounds and orientation on both gateways.

With `--visit-spatial-interest`, the gate and the world marker are global. Local and remote walkers enter and leave each player's three-by-three neighbourhood of 32 m cells. An observer without a player anchor sees the gate and world marker. Use an unscoped deployment when the acceptance test calls for observing both players from 100 m away.

If a neighbour is still finishing the tick, the gateway can wait up to two nominal ticks for its poses. Once the neighbour has also missed the preceding tick, the gateway continues immediately. An unavailable frame produces `complete: false` and withdraws the remote display entities. A restarted neighbour must publish fresh objects under its new generation. Existing scores and committed receipts keep their normal recovery semantics.

The SDK trial uses real loopback connections and a trusted shared filesystem. Its display checks cover cell membership, restart and a prolonged pause of the other process. The browser runner accepts `--regional --route-view` to exercise the same feature through the ordinary visit page. [SDK display checks](tests/support/tag_regional_display.rs) · [Browser runner](../../ville-paris/check-tag-wire.py)

### Reading a shared score while both regions are running

Each region refreshes its score once per tick. Periodic readers and [receipt lookups](../../../knowledge/algorithms/paris-tag-history.md#contention-on-a-repeated-action) share the existing transaction file. A periodic reader encountering a writer keeps the preceding validated score for that tick. A receipt lookup can retry for 100 ms at two-millisecond intervals. It releases the read lock before adjudication. Membership changes and journal replacement take an exclusive lock. Under this lock the writer validates membership and checks the operation again, then keeps the lock through directory sync.

Six S5 cells ran with six players and an observer on Grenelle. Each cell recorded 96 ordinary actions with 48 target points, plus a recovered point during the separate lost-reply check. Both regional processes traced their lock attempts on one Linux host. In the original implementation, 51 of 54 failed B attempts after a measured point fell strictly inside an interval in which A held the lock to read that same revision. The original writer and both readers used exclusive locks. The intermediate build reused unchanged validated bytes under the existing lock. The final build in that series also let two periodic readers hold the lock together. Those measurements precede D-361 and used exclusive receipt lookups.

| Reader | Transport | B attempts blocked after a point | Commit to B reading, p95 (ms) | Commit to last of three SDK readers, p95 (ms) |
|---|---|---:|---:|---:|
| Original | WebSocket | 29 | 95.16 | 173.68–175.68 |
| Cached, exclusive | WebSocket | 3 | 57.19 | 114.24–116.24 |
| Cached, shared | WebSocket | 0 | 31.30 | 89.77–91.77 |
| Original | WebTransport | 25 | 118.40 | 224.98–226.98 |
| Cached, exclusive | WebTransport | 1 | 32.53 | 172.71–174.71 |
| Cached, shared | WebTransport | 0 | 31.20 | 180.41–182.41 |

Across the full final runs, at least 298 successful read intervals on B overlapped a successful read on A over WebSocket, and 336 over WebTransport. The last-reader p95 on the final transport-quiet target points was 89.10–91.10 ms (30 WebSocket points) and 106.83–108.83 ms (25 WebTransport points). For the separate submission-to-reply measure, all 88 eligible WebSocket actions and 57 eligible WebTransport actions finished within their measured RTT plus two ticks. These distributions describe one local instrumented run per transport and build. A writer can still defer a periodic read. [Transport and clock definitions](../../../design/q15-sporting-network.md#journal-and-router-stages-under-matched-tracing-modes) · [Reader cost and durability checks](../../../knowledge/algorithms/paris-tag-history.md#oracle)

To reproduce, use the regional bridge wire probe with `--score-stage-trace deferred --score-both-readers --quic-trace --score-background-players 4 --score-rounds 96`. The saved `score-stages.json` includes the failed ticks and any provable conflicting read. The six local receipts are in `bench/out/agent-roadmap/regional-score-stages/locks-*`; the comparison digest is `870c85db86c496cf8abf073edf49fc11ebc0baa535999c3b0cd63aa29cf182c3`.
