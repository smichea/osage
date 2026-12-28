---
type: Module
title: Bounded Paris resident checkpoint writer
description: Limit the gap between a visible release and its last confirmed group save.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/passers/roster/writer.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, pedestrians, persistence]
sources:
  - id: checkpoint
    title: Group capture and publication
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/passers/roster/checkpoint.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T13:34:38Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Let a region continue steering autonomous walkers while a dedicated
thread saves the previous [group checkpoint](resident-checkpoints.md).

# Concepts

The last submitted release sets the next capture deadline. Only a
successful file replacement and directory sync advance the confirmed
release. These two releases can differ.

# Architecture

Startup and replay save synchronously before admission. The simulation
then captures and clones each complete roster [^checkpoint]. One thread
holds a clone of the journal handle, computes the digest and saves in
submission order. It sends back each completed release or the first
error. Dropping the sender closes the queue and joins the thread.
Shutdown failures are logged.

# Interfaces

Select `--visit-resident-async` with fixed walking, a dedicated roster
and a shared tick file. Keep the same mode and clock on restart.

# Invariants

Before publishing release T, drain replies and wait until the confirmed
release is at least T minus 30. A full four-slot queue also blocks
submission. A failed save stops the writer. The simulation fails when
it observes an error or disconnection.

# Knowledge

Run `cargo test -p osage-world-paris --lib roster::writer` for blocked
storage, ordered drain and a failed save. The [district load oracle](../oracles/paris-district-load.md)
checks every release and matches completions to submissions.

# Reuse

Budget for four queued copies, one in progress and an incoming copy in
addition to live state. Completion time starts at submission and includes
queueing. The main thread still captures routes and copies refuge paths.

# Limits

A permanent storage stall can halt publication and shutdown. A crash
can lose pending arrivals. The replay window covers autonomous movement
on an unchanged street and includes any coordinator advance during
downtime. Select synchronous checkpoints when arrivals must be durable
before publication.

[^checkpoint]: [Group capture](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/passers/roster/checkpoint.rs).
