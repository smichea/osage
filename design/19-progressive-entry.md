<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Play first, refine while playing

**Engine requirement, 2 January 2027.** [D-1327](decisions.md#d-1327--enter-a-playable-world-before-downloading-optional-detail)
applies to every experience, client and content update. Each client
should reach the shared world quickly, then improve what the player
can perceive while they play. A longer stay in one place should let
useful detail converge to the best sustainable local quality.

## What a player gets

A driver joins a race with a readable road, barriers, opponents,
working steering and the same grip and clock as everyone else. Simple
trees already cover the hillside. Nearby crowns, better ground detail
and richer sound can arrive during the first lap. A return visit can
reuse them. A device that can only use the simple trees never asks
for the high-detail crowns. A device that can use just two levels of
a texture fetches just those levels and their required dependencies.

This is a target for the shared engine. The
[current Kart updater](../worlds/kart/server/src/update.rs) can still
require a whole content archive before play. Its incremental patches
save bytes on updates and leave the cold-start problem open.

## The path to control

1. **Start the clock at the player's action.** Record launch or opening
   a link, world selection, session admission, first usable frame, first
   input, its visible effect, corresponding authoritative outcome and
   first successful refinement. Include launcher, version checks,
   redirects, downloads, decoding, shader work and joins in the
   applicable intervals. Report install or initial page transfer and
   human wait separately. Keep an end-to-end trace starting at launch
   even when a menu delays world selection.
2. **Fetch only the playable minimum.** Resolve a small versioned
   directory for the selected world, entry point and client. Load
   required code, permissions, compatible state, collision and other
   interaction data within the initial reachable area, controls, camera
   and intelligible representations of nearby hazards, players and
   cues. Use built-in or procedural substitutes wherever possible.
   A headless client can omit presentation entirely. A world declares
   what must remain perceptible for play and accessibility.
3. **Demonstrate control.** Once admitted, render the supported scene
   from a valid camera and accept input. The probe acts immediately,
   sees the expected response and checks the authoritative result.
   A menu, loading screen, detached camera or predicted motion later
   rejected by the world cannot pass. Offline play uses the local
   simulation as authority. If essential data is missing, keep the
   player safe and show a bounded retry or recovery path. Never
   improvise collision or silently advance into missing world state.
4. **Refine concurrently with play.** Optional resources cannot block
   entry, a tick or an input. Keep the minimum usable with the optional
   origin unavailable for the entire session. Give control traffic,
   reliable state and imminent interaction data precedence over
   visual and audio improvements.

## Select before transferring bytes

- Publish the common base and independently verifiable increments.
  Each choice needs its revision and integrity data, dependencies,
  meaningful use, supported formats, encoded size and conservative
  decode, upload and residency costs. Separate essential simulation
  data from optional presentation even if both describe one object.
  Page large directories. Keep unrelated worlds and regions out of
  the launch path.
- Filter locally by supported features, formats, decoder, dimensions,
  selected quality, accessibility and current memory, processor,
  network and frame budgets. Tier names are starting estimates.
  Account for the whole dependency chain and already shared copies.
  Unknown or unaffordable optional costs defer the request. Reassess
  when demand or capacity changes.
- Request only useful, decodable units. Examples include a coarse mip
  chain, mesh refinement, animation track, audio segment or view block.
  Reserve capacity **before** the request. If the origin can only
  return an oversized full file, cancel the body and keep the cheaper
  representation. A full download followed by local downsampling
  fails this rule. Integrity must hold for the selected part.
- Rank eligible improvements by visible or audible benefit, proximity,
  impending use, age and cost. Limit concurrent requests, bytes in
  flight, decoder scratch, queued uploads, retained content and work
  per frame. Count both representations during handoff. Age useful
  requests so repeatedly arriving small work cannot indefinitely
  starve a feasible improvement. Pause speculative work first under
  pressure. Reprioritise or cancel on a turn, teleport or world change.
- Verify revision, integrity and current interest again on completion.
  Switch only when the replacement can actually serve the affected
  area or cue. Preserve silhouettes, depth, contact, shadows and sound
  continuity through promotion, failure and eviction. Keep or restore
  a valid cheaper representation before releasing its replacement.
  Bound retries and reject stale completions. Cache only verified data
  with bounded retention and correct access scope. Do not refetch a
  valid, available, unchanged increment on a warm visit.

## Acceptance evidence

Use the [existing budgets and S5 link profiles](07-city-scale-quality.md#targets-and-evidence)
and the [walking readiness precedent](../worlds/ville-paris/visit/join-readiness.md).
The common initial target from **Join** to a visible response to the
first valid input is **p95 at most 5 s cold and 2 s warm**. A direct
launch into a world starts at launch. Keep the earlier supported-frame
time and the later authority check separate so an old measurement
cannot silently stand in for this stronger test.

| Trial | Required observation |
| --- | --- |
| Same build, route and inputs on each supported device class, native and browser separately | 40 cold and 40 warm entries per profile. Report successes, failures, timeouts, p50, p95, worst time, bytes through first input and first response, first useful refinement and time to the sustainable target. Include failures in the verdict. |
| Ordinary link and S5 without its cut, then the fault run separately | Apply the entry targets before the cut. During contention record input latency, p95 and p99 frame times, worst gap, missed deadlines, queue and memory peaks. Preserve authority, interactions and the existing tier budgets. |
| No optional origin, corrupt segment, ignored range, late reply after a turn, pressure and recovery | No holes, unsafe motion, stale replacements, unbounded retries or reset of the session. After recovery, eligible visible detail progresses without another join. |
| Headless, missing decoder, limited texture size, low memory and forced lower quality | Audit requests **and actual response bytes** by resource, dependency, revision and reason. Zero requests for known unusable optional payloads. In the partial case verify the exact useful subset. Count wasted in-flight bytes after a demand change separately. |
| Stationary and moving views, return trips, unchanged and updated caches | Compare declared eligible detail against actual presentation over time, including deferred and starved work. Verify cache reuse, bounded residency, continuity at handoffs and the same simulation trace across quality levels. |

Compare the same route with optional delivery disabled, enabled and
stalled. A client that never refines can pass the blocked-origin
control only. A fast replay with preinstalled assets gives no cold
entry evidence. Missing measurements leave the corresponding claim
open.

## Starting points

Build on the [first-frame district package](decisions.md#d-202--package-a-districts-first-frame-with-its-visual-directory),
[verified district reads](../knowledge/algorithms/district-http.md)
and [forest handoff budget](decisions.md#d-1294--hand-off-coverage-inside-the-forest-residency-budget).
Retain the [content update mechanism](../knowledge/modules/osage-update.md)
for compatible base updates and explicit offline packages. For normal
online launches, remove the mandatory full optional archive from the
critical path. These requirements leave the wire encoding, scheduling
algorithm and world-specific content choices open.
