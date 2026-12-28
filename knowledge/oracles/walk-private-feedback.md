---
type: Attested Computation
title: Replaying private walking samples in the browser sender
description: Compare command selection with applied-only feedback after gateway coalescing, advisory loss, reordering and grant replacement.
status: draft
tags: [oracle, walking, replication, timing]
runtime: shell
parameters:
  - { name: OSAGE_PARIS_WORLD_TEST, type: string, required: true }
  - { name: OSAGE_ADVISORY_TRACE, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/outbox/advisory.rs
  receipt: [folded, scoped, delay, actor, session, generation, delivered, decisions, returned, tcp, disconnected, removed, successor, schedules, publicTicks, privateTicks, frames, returnFrames]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-private-walk-feedback.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-15T05:27:06Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

In the same-session return trace the history worker has already joined.
D-571 temporarily bounded the wait for stationary observations. D-572
restored the original immediate grant checks after changing the
[journal lock lifetime](../modules/paris-journal-locks.md). The dispatch
path and explicit busy probes also retain a single nonblocking attempt.

On Unix, run the [coordinator and outbox fixtures](../algorithms/walk-advisory-dispatch.md#oracle) in order. The sender consumes the outbox log. Require the four [loopback QUIC results](walk-quic-loopback.md) and their four replacement receipts from the same confirmed queue test. Each delivered row contains a tick, shared pose bytes and the committed private bytes or null. Run test output serially to keep each record on one line.

The second log supplies the 28 `walk-live` WebSocket schedules from Paris child processes. If both receipt types are in one log, pass it once. Check all 84 public poses and 48 private confirmations. Keep a predictor through each recovery, including the 12 empty queues. At tick 20 require an empty history, no private cursor and no command offer. At tick 21 require a new confirmation. Probe a separate full history at each pose to check that only a matching confirmation permits skipping the admitted pair.

```sh
export OSAGE_PARIS_WORLD_TEST=$(cargo test --offline -p osage-world-paris --lib --no-run --message-format=json |
  python3 -c 'import json,sys; print(next(m["executable"] for m in map(json.loads,sys.stdin) if m.get("executable") and m["target"]["name"] == "osage_world_paris"))')
test -x "$OSAGE_PARIS_WORLD_TEST" || exit 1
trace=$(mktemp)
sender=$(mktemp)
live=$(mktemp)
accepted=$(mktemp)
cargo test --offline -p osage-world-paris --lib advisory -- --nocapture --test-threads=1 >"$trace" &&
OSAGE_ADVISORY_TRACE="$trace" cargo test --offline -p osage-server --lib outbox::advisory -- --ignored --nocapture --test-threads=1 >"$live" &&
OSAGE_WALK_ADMITTED="$live" cargo test --offline -p osage-world-paris --lib advisory_history_worker_preserves_home_motion_and_folded_marks -- --nocapture --test-threads=1 >"$accepted" &&
OSAGE_ADVISORY_TRACE="$accepted" cargo test --offline -p osage-server --lib confirmed_queue_follows_the_surviving_home_pose -- --ignored --nocapture --test-threads=1 >"$sender" &&
node worlds/ville-paris/visit/route/check-private-walk-feedback.mjs "$sender" "$live" &&
node --test worlds/ville-paris/visit/route/check-walk-send-window.mjs
```

Check both acknowledgement paths, both outboxes and three read schedules. Match each [advisory](../algorithms/walk-private-advisory.md) to the current actor, session, generation, public tick and applied sequence before presenting it to the [sender](../algorithms/exact-client-prediction.md). Reject any admission field in the shared pose. The receiver adapter is local. The coordinator supplies the epochs and the test keeps a separate visit token.

Keep an applied-only sender and an advisory sender alive through each sequence using the same numbered commands. Reconstruct the short queue from the fixture's four-tick cycle. Compare retained commands, applied count and the packet offered on every surviving pose. Geometry is held fixed.

For each pose separately, fill a synthetic 48-command history. Drop all hints, then test matching samples, reversed arrival order, a delay of one surviving pose and a return with both IDs unchanged. Also change the grant between observation and send. Verify actual packet slices and numbering. The first targeted packet is treated as lost. Repeating the observation must allow an unconditional oldest-prefix retry. Only applied feedback can retire commands.

The [reference run](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#private-feedback-at-the-browser-sender) covers 12 schedules, 152 public poses and 32 matching samples. It measures packet choice, with no inference about delivery time or movement under congestion.


The [same-session return](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#regional-authority-within-one-visit) adds a separate tick 39 delivery to each schedule. Apply the departure and return decisions in both orders to each earlier matching hint before sending. Require 128 trials across both region links with unchanged command history until public acknowledgement, no revival on a stale decision and a usable epoch 5 sample after return.


The [spatial publisher](../algorithms/walk-authority-audience.md) supplies the original controller’s entry, two changes and permission leave. Select the private component by type alongside the transform. The [authority fixture](https://github.com/smichea/osage/blob/main/crates/osage-server/src/outbox/advisory/authority.rs) runs the existing [region link](../modules/region-link.md) in process and over loopback TCP. Each trace also contains the private companion controls for normal delivery, disconnection and removal. Decode the envelopes with the SDK before replaying decisions. For the original controller’s decisions, require empty spectator and replacement outboxes, an old route holding only the entry and departure after disconnect, and a scoped leave that purges both unread changes. Check that the [removed companion](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#addressed-authority-decisions-on-the-region-link) cannot accept a delayed change without a newer entry.

For immediate reads, apply the six `successor` envelopes to a separate SDK World using a fixture descriptor. Expect entries at ticks 40, 42 and 47, two scope exits and one visible change. The first return retains epoch 6. The second reflects a hidden change to epoch 8. Replay stale callbacks with their original entry object and require a fresh matching sample before skipping two commands.

For each of eight link, folding and queue configurations, read the 32 rows in `schedules`. Row number is a five-bit mask. Bit zero requests a drain after the first envelope and bit four after the fifth. Always drain after the sixth. Each row lists zero-based indices into `successor` in delivery order. Compare each row with a separate model that discards unread entries and changes on scoped leave and retains every leave. Replay each row from an empty World. Require 160 purged controls, 96 leaves without an SDK event and 256 recoveries of epoch 8 with 48 commands retained.

Compare the queued `publicTicks` and `privateTicks` for each mask. The ordinary queue retains all three public probes. A scoped queue keeps a pose if drained before the next pose replaces it. The private probe at tick 41 requires a drain after the first entry and the probe at 43 requires a drain after the second. Every schedule must deliver tick 48. Expect 384 ordinary and 336 scoped public poses and 512 private samples overall. The Rust writer also sends an early public copy before each queued entry and checks it carries no private frame. These early copies are excluded from the queued counts.

Run `node worlds/ville-paris/visit/route/check-shared.mjs DESCRIPTOR_SET --require-admission` with the Paris and math descriptors. The [shared visit](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/shared.js) accepts an optional authority descriptor and callbacks. The test socket advertises the matching type and assigns each connection a session ID. Check the first numbered command in decoded intents after a scope exit, return and reconnect. Require no packet without a controller, a new grant on reacquisition and no reuse of the previous companion. Inject a tick 55 datagram before a tick 45 entry. The accepted decision must come from the reliable entry even when the SDK preserves the newer volatile value in its replica.

Add `--sender-log="$sender"` to the shared client command to exercise [sample pairing](../algorithms/walk-sample-pairing.md). Replay each of the twelve schedules in both arrival orders. Read the binary State envelopes captured by the [WebSocket writer](../algorithms/walk-websocket-writer.md) from `frames` and `returnFrames`. Require 304 encoded intents and 64 matches during the initial drain, then 24 more intents and matches after return. Expect command 35 and 14 steps on each return. Check an ordinary walking intent when the gateway advertises neither optional type.

The same command compares twelve `advisory-datagrams` rows against the WebSocket rows. Use the SDK WebTransport reader with independent in-memory streams. Run each schedule with private data before entry, both copies duplicated, private loss, private first and public loss. Repeat with [read-ahead](../algorithms/datagram-read-ahead.md). Each mode must produce 728 movement intents and 124 accepted samples including the 60 returns. Require 32 cases each of early arrival, duplicate pairs, missing public poses and missing private samples per mode. Check that the first public acknowledgement after loss retires the accumulated prefix. Run `cargo test --offline -p osage-server --lib datagrams_require_written_membership_and_a_current_grant` on Unix for the packet size boundary and revocation during dispatch. The independent saturation fixture checks that a matching tail shifts the first command from 10 to 12, and that twelve public acknowledgements retire exactly twelve commands under loss and invalid samples.

Compare all four replacement traces byte for byte. Decode the nine changing poses and require the applied command to advance from 36 to 52 by twos. Seed the successor predictor with commands 37 through 54. Reconcile each public pose and check the first retained command and retry batch. The private tails at ticks 43 and 48 must be 44 and 54 respectively and match only the successor’s session and epoch.

The first server pass emits four `walk-admitted` rows. Each must contain eight intents addressed to actor 2 from session 10, including the repeated sequence 44. Feed these receipts back through the Paris simulation and repeat the three-client replay on the resulting poses. This exercises the region inbox in process. The competing inputs originate in a fixture and do not traverse the gateway.

Require eight `walk-cutoff` rows, covering both arrival orders, both switch times and both acknowledgement modes. Each carries the order flag, late switch flag, session and encoded intent. Replay each on its own copy of the tick 39 checkpoint. Compare the full tick 40 snapshot with the reference, allowing the four pending successor steps only for the early switch. The ordinary unit test `owner_change_after_receive_preserves_only_the_accepted_prefix` also exercises an overlapping stale packet without external logs.

Use the early switch receipt as the first successor packet in the movement replay. Its four commands are repeated at tick 41. Compare the checkpoint and local samples at tick 40, after 35 and 36 execute. The queue ends at 40 and the shared pose acknowledges 36. The companion entry still prevents private delivery on its snapshot tick.
