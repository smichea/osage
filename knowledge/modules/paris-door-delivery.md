---
type: Module
title: Paris door delivery
description: Follow a private shared door journal and maintain independent local projections across process restarts.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/src/door_delivery.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, persistence, replication]
sources:
  - id: journal
    title: Atomic owner and recipient file replacement
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/journal.rs
  - id: network
    title: Independent recipient and publisher replacement trial
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/door_transfer.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T18:02:35Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Keep a local copy per consumer of the [compacted door outbox](paris-door-outbox.md)
when a recipient cannot write or the authority restarts.

# Concepts

The publisher has an independent process lifetime. Its one trusted
input binding applies to every delivery. Each recipient file is its
own receipt. A [read-only visit](paris-door-replica.md) can serve
that state without opening the private journal.

# Architecture

Every 100 ms the input loop opens the source. On Unix it compares
device and inode with a retained descriptor from the previous successful
export. The journal always replaces by rename.[^journal] The candidate
descriptor opens before validation, so a concurrent rename causes at
most a redundant export. On other platforms each poll revalidates.

Publish an immutable projection and its encoded bytes in one Tokio
watch channel. Each destination thread copies the latest reference
before any file operation. It checks every 100 ms and retries against
the latest state. After successful application an exact byte match
skips further writes. A deleted file triggers reinstallation.

# Interfaces

Use `paris-server follow-door JOURNAL STREAM RECIPIENT...` for one
through 32 recipients. The one-shot `project-door` command uses the
same binding and destination validation. See the [operator guide](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/region-ids.md).

# Invariants

A failed export leaves the last validated state available. A failed
delivery does not consume any other destination's update. A stale
delivery cannot overwrite a more recent durable state. Unchanged
inputs require one export across the Unix source test's 11 polls.

# Knowledge

D-569 combines the polling period of the [bollard relay](paris-bollard-relay.md)
with the bounded latest-value fan-out of the [bollard link](paris-bollard-link.md).
There is one thread per recipient plus the source loop. Memory holds
the latest version and at most one retained delivery per thread.
Ordinary polls read the complete small destination file.

# Reuse

Run the source cache and process tests[^network] from the workspace root.

```sh
cargo test --locked --offline -p osage-paris-server --bin paris-server door_delivery
cargo test --locked --offline -p osage-paris-server --test visit_region_ids door_delivery -- --nocapture
```

Three runs on 2026-12-18 timed the healthy neighbour while the other
recipient's pending file was blocked by a directory. The first two
columns start at the writer's opening reply. SDK observation follows
the file check in the same test. Retry starts on removal of the
obstruction. Restart spans publisher launch through both updated files
after the two original regions exit. Times are local milliseconds.

| Run | Neighbour file | Neighbour SDK | Retry | Restart |
| --- | ---: | ---: | ---: | ---: |
| 1 | 170.17 | 189.75 | 77.71 | 113.57 |
| 2 | 147.70 | 178.95 | 67.35 | 114.85 |
| 3 | 149.25 | 175.70 | 78.71 | 116.17 |

# Limits

Use trusted local directories, distinct file families and atomic
replacement. The source optimisation assumes no in-place edits.
Persistent conflicts require operator repair. Intermediate decisions
may be skipped. The publisher needs a supervisor for automatic process
restart. No cross-host transport is provided.

[^journal]: A retained descriptor prevents inode reuse during comparison.
[^network]: One destination cannot prepare a replacement while the other advances.
