---
type: Algorithm
title: Rechecking a private walking sample at gateway dispatch
description: Keep one advisory outside a public or scoped outbox and reject a prepared copy after authority replacement.
resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/outbox/advisory.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [walking, replication, timing]
sources:
  - id: fixture
    resource: https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#private-walking-advisory-fixture
    title: Private walking advisory fixture
generated: { by: "OpenAI/Codex", at: "2026-12-15T05:27:06Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Closing a gateway route can leave a public State in its receiver. A private [walking sample](walk-private-advisory.md) waiting alongside it may already be obsolete[^fixture].

# Idea

Pass only ordinary State through the real region router and outbox. In a separate test slot retain one private candidate and the highest accepted generation. Check both the surviving sample and the grant again before committing any private bytes.

# Method

Use a separate slot per actor. Installing a higher generation replaces the session binding and clears pending and prepared work. Revoke the exact active grant or advance the generation floor on a newer revocation, even if its installation has yet to arrive. Ignore events for a different actor and older generations.

For the [walker handoff](walker-handoff.md) replay, obtain the current operation and the execution proof for its latest checkpoint under one journal lock. Require a live operation, unchanged home membership, matching original session and local simulation. The execution proof must name the current home owner and epoch. Use that epoch as the grant generation within this actor's lifetime. A busy journal yields no proof.

In the separate coordinator experiment, compare the prepared binding with this proof and record a synchronous write before releasing the transaction. Probe exclusion with a second nonblocking status request during the write. Discard a sample on contention. Never fall back to the cached grant.

When the home coordinator itself saves a confirmation, the test can check the saved record directly. Run the observer only after the save including directory sync succeeds and before dropping the transaction. Ignore unchanged records and failed mutations. The observer has no return channel to change the outcome of the durable update. Any proof error must suppress the optional write. Never wait for a transport in this callback.

Reject a duplicate or older tick. An empty confirmation for this grant advances the latest tick and clears both pending and prepared work before public delivery. Match an automatic State by session, actor, tick, preparation timestamp, component type and pose bytes. A newer State for this writer invalidates an older candidate even if coalescing removed the original pose.

Move a matched candidate to the writer. Under the same mutex used for revocation, check the grant, destination and still-ready tick, consume the ready marker and append once to the test sink. All asynchronous waits finish before taking that lock.

# Invariants

No advisory enters the broadcast or public component map. A stale release cannot clear a successor. Returning to the original actor and session still requires a higher generation.

# Cost

One pending candidate and one ready marker per actor. Comparing a State scans its surviving components. The coordinator experiment uses the home coordinator's existing journal handle, tries the transaction once and reads a single record for both current membership and historical proof. Proof validation still decodes the checkpoint and scans the receipt history under that lock. A busy transaction skips all three operations. The separate [history replay](walk-confirmation-history.md) validates receipts once per return outside the save lock and checks only the latest confirmation under that lock.

# Failure modes

The offline fixture replays a coordinator trace. A cache-only writer can suppress only the revocations it has already learned about. A historical execution proof alone cannot show that the actor is still present or the original session still owns it. Bytes already accepted by a transport cannot be withdrawn. A stream writer that waits after the final check needs separate treatment.

# Alternatives

Removing the recipient from the [router](../modules/region-link.md) stops future dispatches but leaves queued work. Scoped coalescing may remove an old pose without an authority change.

# Oracle

Run `cargo test --offline -p osage-server --lib outbox::advisory`. The tests cover closure, writer suspension, transfer and return, duplicates, supersession, and exact matching. They use in-memory writers and open no sockets.

On Unix the ignored test `approval_crosses_home_exit` starts the Paris world test executable from `OSAGE_PARIS_WORLD_TEST`. A shared-journal verdict carries the SHA-256 digest computed inside the home dispatch transaction. The digest covers the journal hash followed by the payload hash. The latter covers the little-endian component type (u32), pose length (u64), public pose and private sample. Verify the staged bytes against the verdict and the held copy against the staged hash. Require 32 bytes before clearing the wait for this grant and tick. Reset the version on each staging and consume it once. A blocking worker reads the journal in 8 KiB chunks outside the slot and transaction. A matching digest pins the open file only if the grant and tick are still current. At commit take a nonblocking shared transaction, compare the device and inode of the current path with the verified handle and check the live lease. Hold the transaction through the synchronous handoff. The journal writer must replace files by rename. A byte-identical rewrite before the worker opens the file is eligible. A rename after verification discards the sample. This costs a full journal read at each end and cannot prevent a process exit after the final lease check.

Check that the public WebSocket frame arrives before releasing the held private sample. Exercise both the synchronous callback and the WebSocket writer with an immediate duplicate attempt. Across the two links and two verdict orders, only the unchanged and byte-identical cases may write privately. Exit, controller replacement, contention and both next-tick saves must suppress the private sample at tick 17.

Contention and stale bytes consume the sample. Require a later tick and its own positive verdict before another private handoff. At ticks 18 and 19 park the reader before file access, acquire the writer transaction and receive the public WebSocket frame before releasing the reader. Reject the old verdict and the old prepared copy. On recovery the empty queue at tick 20 must publish only the public pose and reject a held tick 19 copy. Tick 21 requires a fresh verdict. In the unchanged control retire the grant during the last read and require the completed worker to discard its result.

For the coordinator replay, capture the first test's output and pass its absolute path to the server test.

```sh
export OSAGE_PARIS_WORLD_TEST=$(cargo test --offline -p osage-world-paris --lib --no-run --message-format=json |
  python3 -c 'import json,sys; print(next(m["executable"] for m in map(json.loads,sys.stdin) if m.get("executable") and m["target"]["name"] == "osage_world_paris"))')
test -x "$OSAGE_PARIS_WORLD_TEST" || exit 1
trace=$(mktemp)
cargo test --offline -p osage-world-paris --lib advisory -- --nocapture --test-threads=1 >"$trace" &&
OSAGE_ADVISORY_TRACE="$trace" cargo test --offline -p osage-server --lib outbox::advisory -- --ignored --nocapture
```

The [coordinator fixture](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/handoff/tests.rs) stages synthetic checkpoints and uses the ordinary request, commit and departure code. Each order of the four events must select the latest observed decision after every prefix. At the end, previously prepared copies cannot commit. Check for 48 orders across the two outboxes. The same trace supplies five [pre-notification cases](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#dispatch-before-gateway-notification) per outbox. The cached gateway writes in all five. Only the unchanged case should record a tick under the journal transaction. On Unix the [background preparation](walk-confirmation-history.md) trace must deliver 70 unchanged public States per outbox and private samples only at ticks 88, 89 and 90.

The Unix `advisory-retired` rows describe a surviving mirror at the loss of the home process. Replay each retirement across both outboxes with a private candidate either staged or prepared. Exercise both the former controller and the successor. Apply retirement before late grants and check that neither candidate can commit. The regional verdict trial replays each case over both in-process and loopback TCP links. In regional mode each staged sample needs a positive verdict matching actor, session, generation and tick before commit. Expiry or channel closure revokes the outstanding grant. A delayed retirement still raises the generation floor. The dedicated test receiver consumes the control before routing. No public client sees this envelope.

The Unix `advisory-controller` trace contains the initial controller, a temporary controller, the returning session and its first successful worker write. In both outboxes, delay or deliver the intermediate decision. Prepare the returning write before trying the original held copy and late revocations. Only the generation 5 copy may commit.

The [confirmed queue replay](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#confirmed-queue-and-surviving-public-poses) also reads two movement traces with actual component types and pose bytes. Drain every one, two or four States. Require six, two or zero private writes respectively for each outbox and acknowledgement mode. Compare every surviving State byte for byte with both the player and spectator deliveries.

The [private feedback oracle](../oracles/walk-private-feedback.md) consumes a second trace of addressed companion controls on the in-process and loopback region links. Route closure leaves already queued controls readable. A scoped companion leave purges unread changes. Both require explicit invalidation at the reader.

For the [contention experiment](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#journal-contention-at-dispatch), set `TMPDIR` to an existing directory on the filesystem of interest. Run the following separately from other tests.

```sh
cargo test --offline -p osage-world-paris --lib advisory_journal_cost -- --ignored --nocapture --test-threads=1
```

Check for 500 successful idle reads, then 450 attempts split between successful reads and busy transactions. Each attempt races a separate save of the unchanged decision. The offset rows report elapsed time from the peer's signal to the attempt. The accepted and busy rows report the cost of the attempt itself. Timing and drop counts depend on the filesystem and scheduler.

For the [comparison after save](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#dispatch-after-a-durable-confirmation), run the same command with `advisory_save_cost` as the filter. Each path must accept 300 distinct confirmations. Compare time spent checking inside the original transaction with the cost of a new transaction and compare total update times separately. The ordinary `advisory_only_after_successful_save_under_lock` test also checks failure before rename, an unchanged record, a rejected change and an obsolete candidate.

# Reuse

For optional data attached to a public sample, when declining to send is safe and the writer can make one synchronous commitment.

[^fixture]: [Private walking advisory fixture](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#private-walking-advisory-fixture).
