---
type: Module
title: Paris journal lock lifetime
description: Release transactions, writers and regional leases at their application boundaries even during child process launches.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/journal.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, storage, concurrency]
sources:
  - id: slots
    title: Explicit release in the walker slot experiment
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/handoff/tests/slots.rs
  - id: history
    title: History worker and immediate grant checks
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/handoff/tests/history.rs
generated: { by: "OpenAI/Codex", at: "2026-12-21T00:29:58Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

End journal and regional locks at the intended application boundary. A concurrent child launch can temporarily duplicate a file
descriptor and delay release when the last application handle closes.

# Concepts

The lifetime lock on the journal's lock file excludes incompatible
store modes. Shared stores coordinate reads and writes through a
separate transaction file. Each acquisition opens an independent file.
Application clones share one lifetime guard.

# Architecture

Create JournalGuard only after successful acquisition. Dropping it
calls File::unlock while the descriptor remains valid. The descriptor
then closes normally. The writer holds the guard behind Arc. The last
clone releases the lock. A transaction guard has one owner. The slot
experiment can consume it to observe unlock errors explicitly.[^slots]

Under [D-1009](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1009--end-regional-membership-at-the-last-logical-owner),
the same guard holds a door member's lease through retirement or
the last clone. A walker coordinator shares its lease until its
last clone drops. A door relay removes the socket path before
releasing its lock. An ordinary departure can therefore end
membership even if another process briefly has a duplicate.
See the [Rust locking contract](https://doc.rust-lang.org/std/fs/struct.File.html#method.try_lock)
and [Linux file lock semantics](https://man7.org/linux/man-pages/man2/flock.2.html).

# Interfaces

JournalFile::open requests exclusive use. JournalFile::shared admits
other shared stores. Retain the returned transaction guard for the
entire protected operation. The try variants make one attempt. Routed
calls retain their existing 100 ms acquisition deadline.

JournalGuard::try_exclusive makes one nonblocking attempt. Retain
a successful vacancy probe for the whole protected operation.
On contention, the caller gets its independently opened file back
for a possible acknowledgement read. No guard is created on error.

# Invariants

An unsuccessful acquisition cannot release a live holder. Each
independent reader must finish before an exclusive acquisition.
Dropping an unrelated duplicate after another writer acquires the lock
must leave that new writer protected. The explicit release adds one
unlock call per guard and changes no persisted data.

# Knowledge

D-572 compared repeated immediate acquisition under simultaneous
process launches with close-only release. In two 100,000-attempt
Linux probes, close alone produced 21,821 and 20,029 busy results.
Explicit release produced zero in two runs. No launch competition
produced zero for both variants. These counts describe the local
probe and depend on scheduling.

Before D-572 only one of four full parallel Paris world runs passed.
All three controls excluding the seven active process-launch tests
passed with 177 active tests. After explicit release and restoration
of the immediate history checks, all four complete runs passed with
185 active tests including the new guard test. Elapsed times were
15.72, 15.96, 15.32 and 15.91 seconds with four test threads.
These are correctness checks. They do not measure production tick cost.

A later parallel suite failed when a door member tried to rejoin.
All 25 isolated attempts passed. On Linux, keeping a duplicate open
with File::try_clone reproduced three failures under close alone.
It blocked immediate re-entry, allowed transfer to a departed door
member and made a walker region appear ready after departure.
Explicit release passes all three controls and a fourth that rebinds
a local relay. A replacement must remain protected when the old
duplicate closes. The tests establish a sufficient cause without
identifying the descriptor responsible for the original failure.

The workspace rerun passed, including the original transfer across
compaction. Three further Paris runs with four test threads each
passed 197 tests with 22 ignored per run. These exercise the door,
relay and walker coordinator changes. The separate contact and tag
stores retain their existing membership handling.

# Reuse

Run the deterministic Linux duplicate-descriptor check and the complete
world suite, including the process-launching tests.[^history]

```sh
cargo test --locked --offline -p osage-world-paris --lib journal_guards_release
cargo test --locked --offline -p osage-world-paris --lib regional_lease
cargo test --locked --offline -p osage-world-paris --lib -- --test-threads=4
```

# Limits

The guard assumes sole logical control of its open file description.
Never delegate ownership to a duplicate. Process termination can bypass
Drop. On an unlock error, normal close remains the fallback. A hung
owner can retain its lock. A successful readiness check cannot
prevent departure immediately afterwards. Network filesystems
remain untested.

[^slots]: The slot oracle also uses lock metadata to bind receipts.
[^history]: Its immediate probes must still reject a genuinely busy transaction.
