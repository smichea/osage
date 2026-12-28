---
type: Module
title: Browser scenario participant
description: Receive private evidence and send choices through the TypeScript SDK.
resource: https://github.com/smichea/osage/blob/main/packages/sdk-ts/src/scenario.ts
licence: MIT OR Apache-2.0
status: draft
tags: [missions, sdk, privacy, communication]
sources:
  - id: source
    title: TC39 JSON source text
    resource: https://github.com/tc39/proposal-json-parse-with-source
generated: { by: "OpenAI/Codex", at: "2026-12-21T02:47:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Purpose

Allow a browser to participate as one character in a world offering
[scenario actions](scenario-host.md). The same evidence and orders
apply to the [Rust reader](osage-scenario-client.md).

# Concepts

The host assigns the person. A receipt refers to that assignment and
one accepted page. A current situation can outlive a reported event.
Keep all observations of a tick together, including questions, reports
and utterances whose meaning was unavailable to this listener.

# Architecture

The [wire decoder](https://github.com/smichea/osage/blob/main/packages/sdk-ts/src/scenario-wire.ts)
checks the 64 KiB limit, UTF-8, nested shapes, enum variants, byte
assignment and unsigned widths. Read the original numeric token
from the JSON reviver[^source] before converting to bigint. A Number
can already have lost low bits. Emit decimal integers only from
checked values. Keep the 32-bit comparison counters as numbers.

The reader checks the addressed result, receipt sequence and chronology
before advancing. Split the new page at its unfinished suffix. If the
entire page extends the same instant, append it to the retained
observations. Work is amortized linear in the incoming bytes. An
earlier partial tick never needs rescanning.
The [local observation limit](https://github.com/smichea/osage/blob/main/design/adr/966-simultaneous-observations.md)
counts every tick on the page, adding the retained length only to the
first. A complete tick can use the full allowance. An unfinished one
must leave room for at least one more observation.

# Interfaces

* Use `new scenario.Reader({ maxObservationsPerTick: 512 })` to set a
  local allowance, or `new scenario.Reader()` for the original unbounded
  behaviour. The option accepts unsigned 32-bit integers. Zero permits
  only pages without observations.
* On a supporting host add `meetings: true` to the reader options
  for the whole assignment. A [carrier](../algorithms/recipient-wait.md)
  can inspect `current.meeting` for the item, goal, recipient and
  offer stage. The decoder rejects unknown meeting fields. Only
  the offer stage is a boolean. Identifiers remain bigint.
* On a supporting host request [cited names](../algorithms/citing-an-account.md)
  with `citations: true` for the whole assignment. An optional
  `cited_origin` bigint accompanies a received claim, understood
  speech or current account. A sight cannot carry this field.
* `poll(id)` and `watch(id)` return messages for
  `Session.send`. Process one read at a time with `accept(id, result)`.
  An empty update can still need another read. Check `finished` after
  a watch. Send `choose(id, choice)` after the first receipt.
  Where enabled, [tell another role](../algorithms/player-statements.md)
  with `tell(id, { recipient, topic, value })`. Each field is a bigint.
  A world permitting [alternative reports](../algorithms/alternative-reports.md)
  can also accept `contradict(id, { recipient, topic, believed, said })`
  with bigint values. The last two must differ.
  To [ask a question](../algorithms/player-questions.md) use
  `ask(id, { recipient, topic, commitment })`. Omit the last
  field for a general question. Only the attempt is acknowledged.
  The role may still go unheard.
* `scenario.follow(session, nextId, update, failed, options)` drives the
  [watch](../algorithms/role-watch.md) for a continuous assignment.
  The optional fifth argument takes the same options as the reader.
  Supply short synchronous handlers and allocate IDs across the entire
  session. Each of `choose(choice)`, `ask(question)`, `tell(claim)`
  and `contradict(claim)` sends once and returns the request ID.
  Observe the matching action result on the session independently.
* Call `stop()` on release or disconnect and clear private UI state.
  A terminal page or read error also stops renewal. A local stop
  leaves release of the character to the host. A fresh occupant
  needs a fresh reader and distinct request IDs.

# Invariants

A bad reply cannot acknowledge or publish a partial tick. Assignment
bytes stay internal. A command never names the controlled person. An
accepted order can still lead to an expired objective. A presentation
queue may discard a redundant drawing of the scene. The reader delivers
every observation in order.

Exceeding the limit throws a `RangeError` before advancing the receipt,
publishing any complete ticks or changing the final flag. A standalone
reader can accept a valid replacement for the same page. The watch
helper unsubscribes, stops renewal and calls `failed` once. It does
not deliver the rejected page or process late replies.

# Knowledge

[Reader tests](https://github.com/smichea/osage/blob/main/packages/sdk-ts/test/scenario.test.ts)
exercise all input and advice variants, full-width integers, failed
replies between pages, 512 simultaneous questions, a limit reached
across 512 pages, a refused transition between ticks, stale occupants and
orders during an outstanding watch. The [browser comparison](../algorithms/latest-frame.md)
checks a real region, a software canvas and a deadline.

# Reuse

Keep role prompts and controls on the page. Hand off only complete
replaceable scene snapshots to a worker. See the
[integration guide](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#participate-through-the-typescript-sdk).

# Limits

Use a runtime supporting the JSON reviver source context. Decoding
fails on runtimes without it. The limit covers observations within one
tick. Separately bound any presentation queue. A host may repeat a
cached oversized page indefinitely. Stop reading in that case.
No resumption after a lost assignment.

[^source]: [TC39 JSON source text](https://github.com/tc39/proposal-json-parse-with-source).
