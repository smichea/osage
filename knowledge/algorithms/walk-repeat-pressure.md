---
type: Algorithm
title: Deferring repeated walking datagrams
description: Use browser writer capacity to skip redundant prefix offers while preserving the next new command.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/prediction.js
licence: MIT OR Apache-2.0
status: draft
tags: [webtransport, datagrams, prediction, walking]
sources:
  - id: pressure
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Browser write pressure during a courtyard outage
generated: { by: "OpenAI/Codex", at: "2026-12-14T04:41:02Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

During a network outage, walking can keep offering the same pending commands to a full WebTransport writer. One courtyard trace recorded 43 such offers covering the command that would refill the region's input queue[^pressure].

# Idea

Remember the last sequence number offered. On each send call use the browser's current writer capacity to decide whether to repeat the offer.

# Method

Take the oldest 24 pending commands or the whole pending list if shorter. Compute the last sequence number before copying the packet. Skip the write only if the predictor already offered that end on this session and the writer reports zero or negative capacity. Otherwise offer the packet and remember its end unless the session declined it. Check again on the next send call.

The opt-in `walk-retry=250` variant samples the page clock at each send. Start timing at the first deferred call for an unchanged prefix when all 48 commands are pending. With capacity exactly zero after at least 250 ms, allow one extra copy of the oldest 24 commands. Keep suppressing repeats until capacity becomes positive, the prefix end or session changes, or the pending window shrinks. Negative capacity prevents the extra copy. This variant schedules no additional timers.

# Invariants

The applied sequence advances monotonically. An unchanged end therefore identifies a prefix already offered in full or its remaining suffix after a partial acknowledgement. New sequence numbers always get a first offer. Only an authoritative pose removes pending commands.

# Cost

One session reference, one sequence number and constant work per decision. Skipped calls avoid packet allocation and encoding.

# Failure modes

A promise can fulfill before the datagram arrives. Loss can leave the region waiting for a retry until the writer recovers. A missing or null capacity signal permits the usual retries. Each grant starts a fresh predictor. A bounded retry can compete with the next changed prefix for queue space. Capacity between sampled calls is unknown.

# Alternatives

A fixed retry interval bounds the number of repeated offers even with spare writer capacity. A second packet can expose more pending commands on each call and consumes additional bandwidth.

# Oracle

The [sender tests](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-walk-drain-view.mjs) cover the 250 ms boundary and a changed prefix. The [page checks](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-shared.mjs) cover partial acknowledgements, a declined offer, session changes and a full pending window. The [wire audit](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-walk-bytes.py) joins every observed send call to native writes and reconstructs the previous end even when recording begins mid-walk.

The [paired replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#repeated-writes-in-opposite-orders) checks the original writer samples, every movement through the regional FIFO and the split-state deadlines. In two local pairs the deferred sender used 80–84% fewer walking bytes during the outage. Its simultaneous foot error at p95 remained above 10 cm.

# Reuse

Select `walk-pressure=defer` on the Paris page with the ordinary sender. The [SDK](https://github.com/smichea/osage/blob/main/packages/sdk-ts/src/session.ts) exposes the current capacity as `Session.datagramDesiredSize`. The selection leaves the Worker unchanged.

Add `walk-send-on-pose=1` without bounded retry to move a changed offer into reconciliation. Require a full 48-command window before acknowledgement, forward progress, a later offered end and the same session and grant. Only an accepted write can suppress the next timer offer, and only with matching session, grant, applied sequence and prefix length.

With a verified private opening and frame draws, `walk-suffix=opening` can replace one writable repeat per frozen head. Require a previously offered full prefix, more than 24 pending commands and a matching grant, panel and applied cursor. Send up to 24 commands immediately beyond the reported tail. Keep the ordinary offered end and pending queue intact even if the writer declines. The next ordinary attempt starts at the first unapplied command. The byte audit checks the private receipt, actual interval, regional admission and eventual application. See the [live measurement](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#one-repeated-offer-replaced-after-admission).

[^pressure]: [Browser write pressure](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#browser-write-pressure).
