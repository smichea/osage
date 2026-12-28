---
type: Algorithm
title: Displaying a confirmed walking prefix through a turn
description: Measure the cost of hiding pending steps when a walker releases input or reverses against a door.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/replay-walk-turns.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing]
sources:
  - id: turns
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Uninterrupted contact, release and reversal
generated: { by: "OpenAI/Codex", at: "2026-12-13T19:38:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A four-step reserve reduces visible lead but postpones stopping and turning[^turns].

# Idea

Skip hidden steps on reversal only if every intermediate foot coincides with the displayed one. Catch up gradually at release.

# Method

On each draw rebuild pending inputs from the newest authoritative foot in an independent capsule. Show at least the first step, the previously displayed sequence and the applied sequence. Otherwise hide up to the selected reserve of one to four steps. At the first backward input, compare the path from the previous visible sequence or newer acknowledgement through the last forward input against the previous displayed foot. If all horizontal distances are below one millimetre, show the first backward command and rebuild the reserve by one step every two command periods. The adaptive variant starts at three steps and rebuilds to four only after this stationary reversal. After input ends advance at least two steps per draw when available. Elapsed time or an acknowledgement can force a larger advance.

# Invariants

Never display beyond the last sampled command. Verify the replay endpoint against the predictor, preserve the original packet sequence and check final agreement after all commands drain.

# Cost

Each draw takes linear time and space in pending commands. All views share the replay.

# Failure modes

A free turn retains the reserve. Contact can still occur late. An acknowledgement can force a larger jump. The regular control assumes one command per active draw. With irregular draws, scan only up to the last forward command and count elapsed command periods since reversal. If that tail has already been acknowledged and no samples remain to test, keep the ordinary reserve.

# Alternatives

Compare immediate prediction, fixed delay and a full flush at each transition.

# Oracle

Use the [transport replay](../oracles/walk-transport.md) and [boundary tests](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-walk-restart.mjs).

The [irregular draw experiment](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#holding-the-last-foot-between-irregular-draws) samples the held foot every millisecond as well as at draw starts. The region can advance several times while the screen retains a single foot.

# Reuse

Check the collision geometry and sampling cadence before transferring the stationary test to another path.

[^turns]: [Uninterrupted paths](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#uninterrupted-contact-release-and-reversal).
