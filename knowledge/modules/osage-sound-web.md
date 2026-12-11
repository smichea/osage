---
type: Module
title: osage-sound-web
description: osage-sound in a browser — the engine built as WebAssembly with a handful of functions over numbers and memory, played in an AudioWorklet whose 128-frame render quantum is the engine's block, so that each block is made when the output needs it, with every pose told until then.
resource: https://github.com/smichea/osage/tree/main/crates/osage-sound-web
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [sound, webassembly, audioworklet, browser]
generated: { by: "claude-code/claude-opus-5-5", at: "2026-11-24T12:00:00Z" }
---

# Purpose

Play [osage-sound](/modules/osage-sound.md) in a browser client (issue #16): the same engine, the same scene, the same samples as natively, heard as the player moves. The voices are generators, so nothing but the scene is fetched for sound.

# Concepts

- **The module:** `osage_sound_web.wasm`, built for `wasm32-unknown-unknown`; it imports nothing and exports its memory, the scene API, the local footstep API and a separate spatialised footstep source.
- **The worklet:** an `AudioWorkletProcessor` named `osage-sound` that opens the engine on a scene and makes one block in each call of `process()`. The context must run at 48 kHz, the engine's rate.
- **A pose:** a node's placement in its parent and its velocity, posted to the worklet's port; it is given to the engine before the next block (`Engine::drive`).

# Architecture

There is no thread and no queue. The browser's audio thread calls `process()` for each render quantum of 128 frames, which is the engine's block: the processor calls `sound_render()`, which places the tree, finds the ways that are due, makes the voices and carries them, and copies the 128 left and 128 right samples into the two output channels. A pose posted to the port is handled before the next call. So a pose is heard within one block, plus the output's own buffer, which is the context's `baseLatency` and `outputLatency`.

Opening the engine makes the sound already on its way (three seconds of blocks, as an offline render does before its first sample): it happens in the processor's constructor, before the first quantum is due.

The interface (`src/lib.rs`), in the style of `osage-kart-physics`'s WebAssembly interface:

| Function | Does |
|---|---|
| `sound_text(len) → address` | room for `len` bytes, where the caller writes a scene or a node's path |
| `sound_open(quality, headphones, start) → 1 or 0` | the engine on the scene written: quality 0 to 3 (low to reference), headphones 1 or loudspeakers 0, from the instant `start` |
| `sound_error() → address`, `sound_error_len()` | why a scene did not open |
| `sound_node(len) → index or −1`, `sound_listener()` | a node by its path (identifiers joined by ` / `), the listener's node |
| `sound_drive(node, x, y, z, qx, qy, qz, qw, vx, vy, vz)` | a node placed and going on at a velocity, from the next block |
| `sound_render() → address` | the next block: 128 samples of the left ear, then 128 of the right |
| `sound_rate()`, `sound_block()` | 48 000 and 128 |

The engine's tally reads no clock on this target (`wasm32-unknown-unknown` has none).

`web/osage-sound.js` wraps the module in a class (`Sound`: `node`, `listener`, `drive`, `render`) used alike by a page and by the worklet; `web/osage-sound-worklet.js` is the processor. An AudioWorklet has no `TextEncoder`, so text is encoded to UTF-8 by hand. The processor times each block on the best clock it has (`performance.now` where it exists, `Date.now` in Chromium's worklet) and answers `{cost: true}` on its port with the blocks made, their mean and worst time and how many were certainly over their budget.

# Interfaces

The exported functions above; `osage_sound_web::open(scene, quality, listening, start)` for Rust callers; `Sound` and `QUALITIES` in `web/osage-sound.js`; the processor `osage-sound` (options `module`, `scene`, `quality`, `headphones`, `start`; port messages `drive`, `node`, `cost`).

## Event-driven footfalls on the Paris walk

The optional ordinary visit sound uses the same seeded asphalt heel, scuff and delayed sole as the ambient footsteps voice. Each accepted distance crossing starts exactly one explicit strike. Its tail renders at zero driving speed, so the audio clock cannot start another heel. The generic scene API retains its continuous footstep voice. [Voice](https://github.com/smichea/osage/blob/main/crates/osage-sound-voices/src/ambient.rs) · [Wasm bank](https://github.com/smichea/osage/blob/main/crates/osage-sound-web/src/footsteps.rs)

The browser adapter accepts a user gesture in `activate()`, creates a 48 kHz interactive context and loads the worklet and Wasm from the same origin. `strike(id, speed, material = "asphalt")` accepts strictly increasing nonnegative safe-integer IDs, positive finite float32 speed and at most 32 outstanding events. It returns whether the page admitted this strike. The worklet tries one queued strike per 128-sample quantum, with up to eight simultaneously decaying voices. The same mono waveform feeds the two channels. `reset()` advances the generation and clears queued strikes and ongoing tails when the worklet receives it. `dispose()` closes the audio context. Each optional `onStrike` receipt includes the event ID, generation, context frame, sample rate and first nonzero frame of the individual synthesized strike before mixing. A render-frame receipt does not measure a physical speaker delay. [Adapter](https://github.com/smichea/osage/blob/main/crates/osage-sound-web/web/footsteps.js) · [Worklet](https://github.com/smichea/osage/blob/main/crates/osage-sound-web/web/footsteps-worklet.js)

Build from the repository root with the installed offline target and dependencies:

```sh
cargo build --locked --offline --release --target wasm32-unknown-unknown -p osage-sound-web
node crates/osage-sound-web/web/check-footsteps.mjs target/wasm32-unknown-unknown/release/osage_sound_web.wasm
```

The normal Paris HTTP host serves `/sound/osage_sound_web.wasm` from the build root alongside its two JS modules. All three use the engine's AGPL licence with the repository's additional permissions. No recording or third-party sound asset is needed. The offline worklet test checks duplicate and stale IDs, first PCM onset, bounded queue pressure, deterministic restart and uninterrupted silence after reset. [HTTP host](https://github.com/smichea/osage/blob/main/worlds/ville-paris/serve-visit.py) · [Worklet test](https://github.com/smichea/osage/blob/main/crates/osage-sound-web/web/check-footsteps.mjs)

With worker prediction, `workerPort(workerGeneration)` transfers a private message channel to the ready worklet and returns its other end for the walking worker. Each audio generation has exactly one producer. The page control port orders reset before installation of a new worker endpoint. Reset closes the preceding endpoint and erases its queued events and tails. An already-dispatched callback additionally checks the identity of its endpoint. The worker receives each rendered ID directly as credit for its bounded window of 32 strikes. Simulation and PCM can therefore continue when the main thread is busy. Suspending the audio context or stopping the simulation still stops progress. A front-end reset takes effect when delivered to the worklet; samples already rendered cannot be withdrawn.

The normal receipt records the producer's original wall-clock timestamp, the worklet frame when it accepted the strike and its first nonzero PCM frame. Receipt delivery to the UI may be late. To exercise the production adapter, transferable ports, worklet and Wasm with the main thread blocked, run `node crates/osage-sound-web/web/check-footstep-port.mjs target/wasm32-unknown-unknown/release/osage_sound_web.wasm`. Two actual worker threads act as the producer and the render clock. Eight rendered IDs reached the producer while the main thread was still blocked. The same oracle verifies revocation, stale IDs and switching back to page prediction. [Threaded port check](https://github.com/smichea/osage/blob/main/crates/osage-sound-web/web/check-footstep-port.mjs)

The Linux native and browser builds can also be driven through the same four numeric exports. Build the shared library, then compare the actual float32 PCM from both targets:

```sh
cargo build --locked --offline -p osage-sound-web --lib
python3 tools/paris-soundscape/web/check-footstep-pcm.py \
  target/debug/libosage_sound_web.so target/wasm32-unknown-unknown/release/osage_sound_web.wasm
```

The local comparison covered 373,504 samples across strides, stops, reset and overlapping tails. All measured onset offsets agreed. The maximum absolute float difference was 1.1921 × 10⁻⁷. [Native/Wasm waveform comparison](https://github.com/smichea/osage/blob/main/tools/paris-soundscape/web/check-footstep-pcm.py)

### Asphalt and courtyard paving

Both the walking worker and the page can attach `material: "paving"` to a numbered strike. The worklet captures the material with that heel. Its delayed sole sounds on the same surface even if a subsequent strike lands elsewhere. The ordinary PCM receipt reports the material actually rendered. Missing or unknown labels, and hosts with the earlier Wasm module, produce asphalt. The existing `footsteps_strike(id, speed)` ABI also preserves asphalt. `footsteps_strike_material(id, speed, code)` understands code 1 as limestone paving and defaults every other code to asphalt.

The paving preset uses the existing slab modes of `Matter::LIMESTONE` (540 Hz fundamental, 35 ms decay) driven by the softer leather sole. Heel and sole excite the same stone with their respective strengths and arrival times. The preset retains 55% of the original shoe scuff. The material identity comes from the authored courtyard surface. These acoustic parameters are synthesis choices. [Contact voice and material definitions](https://github.com/smichea/osage/blob/main/crates/osage-sound-voices/src/contact.rs)

To generate three mono 48 kHz PCM WAV files at one common gain, add `--materials DIRECTORY` to the native/Wasm comparison above. The files are `asphalt.wav`, `paving.wav` and the consecutive comparison `asphalt-then-paving.wav`. To check historical PCM byte for byte, add `--legacy-wasm PATH_TO_PRE_MATERIALS_WASM`. The comparison uses eight alternating feet at 1.5625 m/s, one strike every 480 ms. The local comparison with the previous Wasm (SHA-256 beginning `0e65d2da9f14`) found exact asphalt output over 195,840 float32 samples. At the same IDs and speed, maximum native/Wasm error was zero for asphalt and 6.71 × 10⁻⁸ for paving. Between the two materials, normalized waveform correlations across the eight strikes ranged from 0.943 to 0.969 over the first 80 ms of the heel and from 0.872 to 0.923 over the 90–240 ms sole window. Each WAV lasts 4.08 seconds. This measures synthesized PCM before the user's speakers. The mapped Grenelle walking trial also compares the actual browser PCM against the triangle beneath each numbered strike on both prediction paths. [Browser walking trial](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/footstep-materials.md)

# Invariants

- Opened on a scene, its blocks are those of an offline render of the same scene and quality, sample for sample (a test of the crate, natively).
- In Chromium, two seconds of the bridge rendered through the worklet in an `OfflineAudioContext` are the samples of the same module called directly, at low and medium (`tools/paris-soundscape/web/live.py check`, run by continuous integration).
- A node is found by its path; a scene that does not open says why. Tested.

# Knowledge

- Measured with `tools/paris-soundscape/web/live.py play`: the bridge for 45 s in a headless Chromium 155, the listener walked by a pose sixty times a second, on the Intel Core i5-1335U while other sessions loaded it (load 6 to 7), 2026-11-24. At low, 0.35 ms a block on average (13 % of the 2.67 ms budget) and no block over its budget; at medium, 0.74 ms (28 %) and 4 blocks of 17 132 over it, the worst 5 ms, which the context's 10.7 ms buffer can absorb. A headless browser plays to a fake output on its own clock: this says whether the engine keeps up, not what a sound card adds.
- Chromium 155 exposes neither `AudioContext.renderCapacity` nor `playoutStats`, even with its experimental features: the page reports them where a browser has them.
- The native counterpart is `osage_sound::live`, a thread a few blocks ahead of the output.

## Listening through the Grenelle door

A walker's own footfalls are rendered dry. An opt-in `osage-remote-footsteps` worklet has a separate Wasm instance and event sequence for a fixed source of limestone footsteps in the passage. It receives band energies and the source position in listener coordinates. The remote renderer delays the mono voice by the rounded travel time at 343 m/s, runs the same three-band transmission filter as the native room renderer and applies distance gain and equal-power stereo pan. It interpolates a change in the delay taps, pan or filter over a 128-frame block. Reset clears the delay and the voices. [Remote rendering and state](https://github.com/smichea/osage/blob/main/crates/osage-sound-web/src/remote.rs) · [Shared transmission filter](https://github.com/smichea/osage/blob/main/crates/osage-sound-voices/src/transmission.rs)

The browser checks the listener position against the two authored cells, the finite portal and the pose of the replicated leaf. It sends a dry path when there is a clear line of sight and resets the remote branch when the geometry or door state no longer defines a path. One strike sequence belongs to this authored cue. It is independent of the visitor's steps and of regional pedestrian motion. [Browser path selection](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/courtyard-audio.js) · [Replay from captured browser poses](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-live-door-replay.py)

# Reuse

Any engine written in Rust can be played in an AudioWorklet this way: a block of 128 frames, a C interface over numbers and memory, the compiled module sent to the worklet in its options.

# Limits

- One engine per module instance; the worklet makes it on the audio thread, where a block that takes longer than its budget is a glitch.
- No shared memory: poses travel by the port's messages, which the browser delivers between quanta.
- Built and checked in Chromium only; other browsers' AudioWorklets are untested.
- The voices use Rust's own sine and exponential in WebAssembly: the samples differ in their last bits from a native render (but not from the same module called directly).
