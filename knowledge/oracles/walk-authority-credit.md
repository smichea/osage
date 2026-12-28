---
type: Attested Computation
title: Walking deadlines in the authority queue
description: Check the real input FIFO against exact movement deadlines and occupancy under elapsed simulation credit.
status: draft
tags: [oracle, walking, timing, replication]
runtime: shell
parameters:
  - { name: OSAGE_CREDIT_RUNS, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/walk_steps/credit.rs
  receipt: [peaks]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/summarize-door-admission.py
generated: { by: "OpenAI/Codex", at: "2026-12-13T16:11:39Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Use the [six local visits](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#checking-the-rust-authority-queue) and their credit reports. The regular unit test checks an idle burst, overlap, a tie and an exclusive stop without external data. Select the ignored capture test explicitly with the absolute path to the recordings.

Verify the trace hash and reconstruct the numbered strides before replaying both endpoint bounds for each delay. Initialize the captured pending queue with the original commands. Keep a single next deadline in sixtieths of a microsecond. At a receipt, service due work first and clamp the deadline to at least one period before the receipt. Each application increments the deadline by one period. This independently checks the [elapsed budget](../algorithms/walk-service-credit.md) which accumulates unused time.

Compare depth before admission, the accepted tail, every application time and the heading of each consumed command. Report peak occupancy immediately after admission. The grid is flat to isolate FIFO behavior. Use the [contact replay](walk-starts.md) for geometry and the [sender replay](walk-feedback.md) for the first changed offer. A passing result says nothing about actual wakeup delays on a running region.
