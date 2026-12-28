---
type: Module
title: Paris bollard owner recovery
description: Rebuild the private winner and the public event from an anchored snapshot and a committed change.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/bollard/recovery.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, persistence, recovery]
sources:
  - id: restart
    title: Private owner replay and authenticated SDK checks
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/bollard.rs
  - id: cli
    title: Visit recovery commands
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/src/main.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T12:40:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Rebuild the owner journal of a [detached bollard](../algorithms/mutable-bollard.md) on an empty local store. Preserve the original player's right to retry an acknowledged operation.

# Concepts

The revision-zero snapshot binds the ID to an existing ledger, store path and visit. A private delta retains the winning operation and the [outbox event](paris-bollard-outbox.md) with its tick. Keep the delta with private owner backups. Recipients receive only the public event.

# Architecture

The offline exporter holds the journal's exclusive writer lock and checks canonical bytes, winner, version and event integrity. It returns the SHA-256 of the entire committed journal separately. The command creates a new file, requests owner-only permissions on Unix, syncs the file and parent directory and prints the digest.[^cli]

At startup, combine the immutable snapshot fields with the private change. Reject inconsistent bindings, revision or checksum and compare the reconstructed bytes with the independently supplied digest. An existing exact match needs no write. Defer installation until the allocator confirms the original namespace and previous reservation range. Use the existing atomic journal save before publishing the entity, event or collision state.

# Interfaces

Use `paris-server export-bollard-change OWNER PRIVATE_OUTPUT` after stopping the writer. Add `--visit-bollard-replay SNAPSHOT PRIVATE_OUTPUT STATE_SHA256` alongside the ordinary visit owner arguments on recovery. Use an original, byte-exact anchored snapshot saved before the change.

# Invariants

Only the original location, an existing matching anchor or an already matching commit can participate. An unrelated commit survives even when the candidate digest is internally consistent. The public event cannot reconstruct an authenticated winner. Normal startup does not need the recovery files.

# Knowledge

D-523 uses the single irreversible change as the entire owner event history. The integration test[^restart] compares the bytes after recovering from an absent owner file, advancing a matching snapshot and repeating delivery with the staging path blocked. An unrelated authenticated player must fail to repeat the operation. A new door mutation measures whether the restarted visit accepts new work.

Five isolated release runs on 2026-12-18 took 162999, 131023, 160920, 156058, 160011 microseconds in run order. The first run used entity 1002, original tick 6 and revision one. Its SHA-256 values below identify this run. Subsequent runs have independent ledger namespaces and temporary paths. These private digests are never needed by neighbouring workers.

| Input or result | SHA-256 |
| --- | --- |
| snapshot | `9a578a9a18f0f6373c635d7c67bdff09315cf06ef908db850ed758c265d836ec` |
| change | `8c8e92eb67f96adaed563779a014dfb04197378dc0b32bd3fd6b0a70d64b1b15` |
| state | `a89a64271b944bdf553911425cadb44a6234f85e4020a3dcf6d9203980182b51` |

Separate checks rejected a live export, replacement of an existing backup, the public event alone, an incorrect pin, a changed winner, a conflicting valid commit and a relocated store.

# Reuse

```sh
OSAGE_Q20_REQUIRE_RECOVERY=1 cargo test --release --offline -p osage-paris-server --test visit_region_ids clean_bollard_replay -- --nocapture --test-threads=1
```

The optional time gate includes killing the live process, moving the temporary fixture's owner file aside, restoring the replacement server, receiving revision one, retrying and opening the door. Archive preparation is outside the timed interval.

# Limits

The original ledger, deployment paths and static content must survive. Keep the expected digest independently trusted. A checksum alone cannot authenticate a backup. This is offline recovery for one committed event. Automatic archival, ownership migration and a district-wide ordered history remain open.

[^cli]: The offline export is a separate command from the visit process.
[^restart]: The test uses an isolated temporary directory and loopback SDK clients.
