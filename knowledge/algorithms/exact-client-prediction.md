---
type: Algorithm
title: Exact client-side prediction
description: A client predicts its own vehicle with no visible correction, because the server applies exactly the steps the client sent and never makes one up.
resource: https://github.com/smichea/osage/blob/main/worlds/kart/native/src/predict.rs
licence: MIT OR Apache-2.0
status: draft
tags: [netcode, prediction, determinism]
sources:
  - id: fiedler
    resource: https://gafferongames.com/post/networked_physics_2004
    title: "Glenn Fiedler, Networked Physics, 2004"
  - id: gambetta
    resource: https://www.gabrielgambetta.com/client-side-prediction-server-reconciliation.html
    title: "Gabriel Gambetta, Client-Side Prediction and Server Reconciliation"
  - id: own
    resource: "osage's own design and measurements, 2026-11-09 and 2026-11-10"
    title: osage design
generated: { by: "OpenAI/Codex", at: "2026-12-15T03:52:43Z" }
---

# Problem

The server decides where every kart is, so that nobody can cheat. But a driver who waited for the server's answer before seeing the kart turn would feel the network's delay in the steering.

# Idea

Classic prediction and reconciliation[^fiedler][^gambetta]: the client applies its own controls at once, and replays the unconfirmed ones on top of each state the server sends back. What makes it **exact** here is three additions:

1. The server and the client run the **same physics, bit for bit** ([osage-kart-physics](/modules/kart-physics.md)).
2. Controls are **numbered steps** of one sixtieth of a second, not a stream of "current input".
3. The server applies those steps in order and **never makes one up**[^own].

# Method

Client, every physics step:
1. Read the controls; give the step the next sequence number.
2. Apply it to the predicted kart; keep it in a list of pending steps.

Client, every frame: send **one message** with the steps taken this frame plus the three before them (at most 24). The message is a datagram; repeating recent steps covers a lost one.

Server, every tick, for each human's kart:
1. Add one unit of credit, up to 8.
2. If more than 6 steps are waiting, take two this tick; else one. Each step taken costs one credit.
3. Apply the steps taken, in sequence order, and record the last sequence applied.
4. If no step is waiting, apply **nothing**: the kart keeps its state. After 8 ticks without one, the driver is taken to be gone and the kart coasts.

Server state sent to the client: the kart's physics state and the last sequence applied.

Client, on each state for its own kart:
1. Drop pending steps up to that sequence.
2. Start from the server's state and re-apply the pending steps.
3. The difference between what was shown and the new prediction is not snapped: it is kept as a visual offset that fades in about a quarter of a second. Beyond 4 m, snap.

Drawing: between two physics steps, draw the kart part of the way from the previous predicted state to the present one, so that display rates other than 60 Hz stay smooth.

# Invariants

- If no other kart touches the player's, the replayed prediction equals the previous one exactly: the correction is zero.
- A client cannot go faster than 60 steps a second however many it sends: the credit bounds catching up.
- A step is applied at most once, in order.

# Cost

One physics step per pending step on each server state: about 15 steps in play. Negligible.

# Failure modes

- **Repeating the last controls when a step is late** (what the first version did): every late step becomes a misprediction, seen as a correction of up to a metre.
- **One datagram per step:** a browser may send only about one datagram per rendered frame; the server then sees a fraction of the steps and falls seconds behind. Measured: 90 m behind after 8 s.
- **Contact with other karts** is predicted in the native client since D-076: each kart's state carries the controls of its last step; the client steps the others on with them, held, by as many steps as it is ahead, and knocks its own kart into them there at every step (replayed ones too). It is exact only while the others hold their controls and are not knocked themselves: what is left is a correction, faded. The browser client does not predict contacts.

# Alternatives

Rollback of the whole world on the client (as SuperTuxKart does) predicts contacts too, at the cost of simulating every kart on every client. Input delay avoids prediction but is felt.

# Oracle

`a_client_predicts_its_kart_exactly` in the kart world's tests: 600 steps with a drift and a wall, then server and client states compared for equality. Run by `cargo test -p osage-world-kart`.

Paris applies the same rule to its walk grid. The client retains up to 48 steps and integrates movement at 60 Hz. Its default send starts with the oldest unacknowledged input and includes at most 24 steps. In the browser's experimental `walk-send=two-packets` mode, both predictors also offer the remainder of the queue in a second packet of up to 24 steps. A partial acknowledgement shifts both ranges. Both optional modes send the oldest range first so that the region can fill a missing prefix. With `walk-send=paced-suffix`, a new or shifted second range is offered immediately. Its immutable sequence endpoints identify duplicates. The page and worker retry an unchanged suffix on the first send at least 100 ms after its previous offer, using the monotonic clock of the predictor. A full drain or a new actor discards this timing history. The queue still drains at 48. [Packet-window regression](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-walk-send-window.mjs) At capacity the Rust predictor holds its predicted feet, continues retransmitting the oldest batch and reconciles partial acknowledgements. It resumes numbering new input only after the authority acknowledges the final retained sequence. The normal Paris authority retains elapsed-time credit up to the history bound and spends at most four steps per 30 Hz region tick to catch up after an interruption. The visit’s optional fixed clock always advances the controlled body in two 60 Hz steps per region tick. A missing input stalls the queue. A mismatch corrects the capsule on the receiving frame, then the camera offset decays at 12 per second, snapping for offsets greater than a metre. Run `cargo test -p osage-world-paris walk_steps` for the deterministic delayed-collider trial and see the [Paris native client](/modules/paris-native.md) for the WebSocket and WebTransport oracle.

The opt-in Paris sender `walk-send=paced-full-prefix` sends the oldest 24 steps immediately when the history first reaches 48. While the same 48 pending inputs stall further movement it offers that same prefix at most once every 50 ms. A cumulative ACK that advances the head immediately resumes the usual prefix sends. If an offer is lost, retry requires a subsequent send call. Each predictor starts its own retry clock.

With `walk-clock=paced`, the page can [trim one interval before numbering commands](walk-queue-pacing.md) during continued movement when an advancing pose reports at least four queued commands. Measure travel time as well as positional error.

The Paris page can [bound the time carried into movement](bounded-walk-start.md) with `walk-clock=bounded`. A transition from a zero movement vector to a nonzero vector keeps at most one interval of prior time. With `walk-clock=wake` the page also checks for a due step immediately. The next timer callback uses the remaining elapsed time. With `walk-clock=deadline` a [one-shot timeout](walk-second-step.md) can also check for the second step. With `walk-clock=frame` the page checks the same deadline at frame entry and after drawing. The `walk-clock=partial` mode also checks for the first step if only a fraction of an interval was available at the key. The worker and default page clock are unchanged.

The page can [defer repeated walking datagrams](walk-repeat-pressure.md) when the writer reports backpressure. Every newly exposed command still receives a first offer. With the optional `walk-resume=24`, a saturated predictor resumes sampling on an accepted pose leaving at most 24 pending inputs. The full pending history still has a hard limit of 48. [Saturation and restart oracle](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#resuming-after-saturation)

The Paris visit also offers `walk-send=admitted-prefix` for a local fixed region that publishes its consecutive FIFO tail in `WalkPose.admitted_through`. At saturation the predictor alternates a packet starting after the tail with the ordinary oldest prefix. The main-thread visit binds a sampled tail to the current walk grant. Changing grants before send clears the tail and retry phase. Within a visit, an explicit newer regional decision also clears sampled pacing depth. Only a matching home epoch may supply a regional hint. Removal of the active companion clears the cursor even when its revocation was purged. After a scope exit, a newer snapshot of the same companion may restore the same epoch only when the effective tick and home flag match. Permission loss requires a higher epoch. Bind changes, leaves and samples to the entry object captured on receipt so delayed callbacks cannot affect a later entry. The shared visit rotates its grant on every controller loss and reacquisition, including the same actor on the same connection. Its optional authority reader accepts only a reliable entry for the current actor and session. The live world does not publish these decisions yet. Only the cumulative applied pose removes pending commands and advances the replay base. The [private feedback replay](../oracles/walk-private-feedback.md) checks both grant changes and late samples. [Packet sequence and outage evidence](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#live-fifo-hints-on-the-mapped-courtyard)

The [courtyard recovery replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#page-webtransport-from-refill-to-agreement) aligns alternating and ordinary senders at the first executed input after an empty queue. It compares every original predicted foot with the physical step for that sequence, including steps skipped by cumulative acknowledgements. The peak through the first sustained agreement ACK can grow even when that ACK arrives sooner. Measure both the number of stale predictions and elapsed time. The longest empty interval also carries clock bounds for the previous ACK and next prediction. An absent ACK leaves its timing unknown.

For a [page WebTransport capture](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#joining-regional-state-to-page-reconciliation), match the actor's pose to the state actually dispatched during reconciliation. Join the state tick, preparation timestamp and session to the gateway queue. A repeated applied sequence alone cannot identify a publication. The browser timestamps the read that completed the envelope, SDK dispatch and reconciliation. The writer can dequeue before the enqueue call returns. Measure from the start of the offer to avoid imposing a false ordering.

A Paris region replay with a crossing passer shows the limit of correcting only the controlled actor. Assigning even one empty physical slot to past movement changed a passer pose that the region had published, while the same wire input could also come from a producer pause. Replaying all affected actors from a prior region state recovered the original trajectory when the missing input placement was known. [Numbered walk and contact replay](https://github.com/smichea/osage/blob/main/design/q14-region-interest.md#reassigning-empty-slots-with-interacting-passers).

# Reuse

Any server-authoritative game with a deterministic simulation can use it. The rule that transfers: **the server waits rather than guesses**.

[^fiedler]: Networked Physics
[^gambetta]: Client-Side Prediction and Server Reconciliation
[^own]: osage design


The Paris browser offers a measured opt-in policy for a confirmed standstill. It numbers the stop and each new heading. Once the stop is acknowledged and a Rapier support sweep shows grounded movement under 1 mm, the producer suspends identical neutral commands and keeps retransmitting the outstanding suffix. An authoritative correction rechecks support. Resumed movement takes the next contiguous number. The measured benefit concerns starting from rest on the fixed clock. [Start, stop and restart trial](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/prediction.md#numbering-input-at-a-confirmed-standstill)


A paired S5 trial tested a deadline-based browser input clock during continuous Paris walking. Even at 1.4 m/s with only 2–4% batched callbacks, the first WT trial retained 67–101 ms median server queue wait. The region applied all 7,912 observed pre-cut commands at their earliest FIFO-compatible tick. The study records the service bound, real speeds and the producer prototype used for reproduction. [Fixed-clock measurements](https://github.com/smichea/osage/blob/main/design/q14-region-interest.md#browser-input-deadlines-during-continuous-fixed-clock-walking)

Two reversed S5 pairs compared the same browser on relative and absolute server deadlines. Absolute pacing sustained 29.97–30.04 Hz across the eight continuous walking windows. At 59.6 and 59.8 numbered inputs/s, two WT windows still waited 68 and 131 ms at the median inside the server queue. All eight sessions acknowledged their final input. The 10 cm simultaneous p95 target remains open before and after the network interruption. [Server pacing and recovery trial](https://github.com/smichea/osage/blob/main/design/q14-region-interest.md#region-deadlines-during-continuous-fixed-clock-walking)

A replay of the 9,043 fixed-walk inputs found five elapsed stationary slots eligible to acknowledge an equivalent neutral command. The potential gain on moving inputs was zero in both continuous walking and fresh post-cut movement. [Elapsed stationary substeps](https://github.com/smichea/osage/blob/main/design/q14-region-interest.md#reassigning-elapsed-stationary-substeps)

On two straight Grenelle legs per S5 session, the 3-D residual after subtracting the outstanding input displacement was 0.39 cm at p95. Raw error at the region timestamp was 32.51 cm p95, and same-input error was 0.26 cm p95, with a 39.67 cm historical outlier. Matching sequence numbers diagnoses simulation divergence. Simultaneous comparisons measure the effect of outstanding movement as well. [Time, queue and historical pose comparison](https://github.com/smichea/osage/blob/main/design/q14-region-interest.md#physical-lag-and-historical-reconciliation-on-straight-walking-legs)

The Grenelle historical outlier was reproduced on one real road triangle. A completely stalled Rapier sweep now retries along walkable contact, with the same obstacle checks. Replaying all eight sessions reduced maximum same-input error from 39.67 to 0.81 cm while preserving the separate 32.51 cm simultaneous p95. [Reconciliation and controller regression](https://github.com/smichea/osage/blob/main/design/q14-region-interest.md#reproducing-the-3967-cm-historical-ws-correction)

The [short send-buffer trials](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#two-send-buffer-pairs-in-opposite-orders) distinguish time before the first offer of a missing input from time waiting for its first possible arrival. When the input FIFO empties, a browser head 24 commands ahead can lead a stationary region by 56 cm at 1.4 m/s. Count the replayed head against the executed regional sequence at the same instant. An earlier acknowledgement alone does not ensure the region receives the next pending batch promptly.

The Paris page can also [stop numbering before acknowledgement](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#one-neutral-command-per-stable-stop). With confirmed idle and deferred repeats enabled, `single-neutral=1` retains the first neutral command in the normal pending history. Suppress identical steps once the support sweep is stable and grounded. Resend the pending prefix as usual and keep numbering while falling. A direction, heading or run change starts new input. The experiment leaves the default predictor and worker unchanged.

The Paris page can opt into [closed sweep reuse](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#callback-dispatch-and-closed-sweep-reuse). Give each synchronous suffix replay a fresh scratch object and discard it even if a sweep fails. Continue to invoke every numbered move against its original panel. The walker may return a copy of the preceding contact only at a grounded fixed point of the closed leaf with identical displacement and unchanged reset state. Never share results across acknowledgements or with fresh prediction.
