---
type: Module
title: osage-paris-native
description: The native client of the Paris world — a walk on foot in Bistro, seen from the walker's eyes — drawing the 9 cubes of 3 m around the walker and, beyond them, the light coming into its block, streamed and decoded as it walks.
resource: https://github.com/smichea/osage/tree/main/worlds/paris/native
licence: MIT OR Apache-2.0
status: draft
tags: [paris, client, bevy, light]
generated: { by: "OpenAI/Codex", at: "2026-12-16T13:29:09Z" }
---

# Purpose

Walk in a street of Paris as real as its photographs, the client drawing in 3D only the walker's surroundings and the rest from the light coming in (D-136).

# Concepts

- **The block's faces:** six quads on the outer surface of the walker's block, facing in; the street's meshes inside the block hide them where they stand, and they hide everything beyond.
- **Incoming light material:** on each face, for each pixel, the ray from the eye leaves the block there; marching out along it in the probes of the four nearest tiles (fisheyes over 200 degrees, with distances), each finds where the ray first goes behind what it saw, halving the last step until the place is known; those that saw the ray's point itself there (not something nearer hiding it) give its radiance, the more the more their look at the point is like the eye's; where none did, what a probe saw just beside and behind the thing hiding the point fills the hole. The faces are drawn after the opaque pass (alpha blended, opaque), so that traced light's denoiser leaves them.
- **Probes inside the cube (D-137):** the light comes from the five full spheres taken inside the walker's cube (`tools/bistro/cube-probes.py`, equirectangular), each with where it stands (its `meta.json`, fetched with it), drawn as soon as the centre's has come and again once all have; where they are not baked, from the block's 30 surface tiles. While the next cube's light is on its way and the eyes are still inside the block drawn, that block stays, its faces, light and meshes. `--cube-probes N` takes N of them, 0 the surface tiles only. A trial, `--block-probes`: the block drawn from the centre probes of its nine cubes instead, one probe a cube shared by the blocks it is in, the nearest thing any probe met along the eye's ray taken (27.6 dB against the five's 28.0, blurred near the block). Another, `--ring`: the street's meshes round the block, out to 13.5 m, drawn with the light the probes saw of each point, without a march (28.0 dB, 33 ms a frame against 57).
- **Traced block (D-138):** at T4 the rays see the walker's block alone — each mesh of the street that reaches out of it cut at its surface (`clip`, its attributes interpolated along the cuts) — under a dome of 40 m radius round it, facing in, shining what the cube's centre probe saw come in from each direction: a ray leaving the block takes the light that came in from its own direction.
- **Look:** radiance is shown through Blender's own AgX, the view transform Cycles' pictures are seen through: a table of it (`tools/bistro/agx-lut.py`, under the asset content as `blender/agx-64.bin`) put where Bevy reads its Blender Filmic table. Bevy's AgX is Sobotka's first, brighter in the mid-tones by about a fifth.

# Architecture

`street` loads the street's glTF (from `tools/bistro/export.py`), places each mesh, and shows only those whose box reaches into the walker's block; it lights them by the sky's photograph at the bake's strength, as an environment light. `light` asks the world's server of light, a few times a second and one question at a time on a thread of its own, what the walker needs (or, walking alone, works it out from the street's folder), fetches and decodes the probes and tiles on four threads of their own, at a lower priority than the frame's: what is on the walker's way first, then the tiles of probes where it looks, then what is beside its way, as the main thread tells them again four times a second (D-142: what the walker no longer needs is never fetched). The probes' light goes into two texture arrays of six layers made once (radiance 10 bits a band, distance as floats; made anew for each cube, 320 MiB, the picture stopped for seconds each time the walker entered one): a layer is lent to each probe of the cube the eyes are in and to the centre of each of the first two cubes on the walker's way (standing, of those it faces), written before it gets there, and a cube left keeps its layers until another probe needs them, the farthest behind first. Each probe, as it comes, is written into its layer by the render world straight from its decoded light, 16 MiB a frame in bands of rows, and shown once whole — the walker's previous block drawn until the centre's is (stacking the probes again into new arrays on the main thread held frames up to 0.9 s). A block lit by its surface tiles stacks them into two arrays as before. Then `light` moves and tells the faces (`IncomingLight`, `light.wesl`). The block is lit by its own light: when the walker enters it, what its tiles saw come in from each direction, seen from its centre, is made into the camera's environment light on a thread (lit by the whole sky instead, a street's floor came out 2.5 times too bright). osage-render's sky, sky light and screen-space ambient occlusion are left out: over the light coming in, already shaded by the street, SSAO darkened the cobbles by a quarter against Cycles. `look` puts Blender's AgX in place. At T4 (`raytracing` feature), `street` cuts the meshes reaching out of the block to it, for the rays (and the eye, to whom the faces hide what is cut), and `light` puts the dome round the block once its centre probe has come, its picture made on the environment's thread; a block lit by its surface tiles has its faces as lamps of their tiles' mean light for the rays instead (`Emitter`). `walker` takes the keys and the mouse, steps the walker with the world's walk grid at once and puts the camera at its eyes; `net` sends its strolls, takes the server's place when it parts from the client's, learns the server of light from `paris.world/1`, and draws the other walkers as people. Units: the renderer's radiance (1 the white of Cycles' picture) times `NITS` is luminance under osage's sunny exposure. The walker sets out from `--at` (its eyes), facing `--heading`, or from the start of the street's walk; `--shot` draws one picture from there once the block's light has come and lights it, and times the frames before it; `--film` walks (`--run`: runs) straight ahead from there, a second after the street is there, saves every third picture, and tells the time from each frame to the next and how long after the eyes entered each cube its light showed; without a window a frame waits for the GPU to have drawn the one two before it, as showing it would (`hud::pace`); a probe packed as tiles (D-141) is drawn first from its half, doubled into its layer on a thread of its own, and its tiles, fetched whole, are decoded four at a time on the light threads from where the walker looks outwards — running, the middle of the view (35°); walking, all of it (70°); standing, all round — then those of the centres of the cubes it goes to, each written over the half into its layer once the half is (`Layer::at`) and kept no longer; the tiles decoded for cubes left behind go; `--shot` waits for every tile; `--plain` shows radiance without tonemapping or bloom and `--whole` draws the whole street from its model, for measures against Cycles.

# Interfaces

The interactive [walking camera](paris-native-camera.md) sweeps the original placed triangles. Pass `--follow` for a damped view behind the walker. The displayed eye selects the lighting block and the audio listener.

The optional road-animation feature applies [remote physical poses](paris-physical-walker.md) to the dressed skeleton before transform propagation.

The program `paris` (`[ws://HOST:7878] [--tier T1..T4] [--street DIR] [--offline] [--follow] [--fov DEGREES] [--at X,Y,Z] [--heading DEGREES] [--shot FILE] [--film DIR SECONDS] [--plain] [--whole] [--cube-probes N]`), built with `--features raytracing` to trace the block at T4. `look::TABLE`, the table of Blender's AgX it reads. The program `paris-update` and the launchers `worlds/paris/release/{windows/walk.bat, macos/walk.command}` (`paris --offline --ring --block-probes`), packed by the `release-paris` workflow for `paris-v…` releases; what they download is `osage-paris-street.zip` (the scene) and `osage-paris-light.zip` (the baked light), made by `tools/bistro/content-zip.sh` (D-143).

The native client keeps up to 32 accepted transforms per remote walker. Position and rotation are sampled between server timestamps. The presentation delay starts at 100 ms. For each walker the buffer takes the median of up to five recent sample intervals between 5 and 750 ms. After three intervals it targets the median minus 25 ms, bounded to 100–340 ms. Delay changes by at most 250 ms per second. A new tick over 100 ms late relative to the least delayed arrival temporarily steers existing buffers toward 340 ms for one second. An outage longer than 750 ms contributes no interval to the estimate. For timing, each received state supplies a candidate server-to-local offset. The client uses the least delayed observation from this session. A reliable entry supplies a simulation tick and pose. Until its first timed update it can already be displayed. After the last sample, the client holds the latest heading and limits travel to the lesser of 100 ms at the last measured velocity and 0.5 m. After a gap over 340 ms it distributes this travel over 200 ms with uniform deceleration. Otherwise it stops after 100 ms at constant velocity. The [remote root correction](../algorithms/remote-root-correction.md) settles small differences immediately and fades larger prediction residuals over 50 ms. If a walker stops silently, the displayed pose can stay ahead within that allowance until the next authoritative update. Leaving scope discards history and despawns the person, including when the same ID returns in the same frame. Animation pace and direction follow the distance the interpolated root actually travels. [Snapshot buffer](https://github.com/smichea/osage/blob/main/worlds/paris/native/src/remote_motion.rs) · [Replication and presentation](https://github.com/smichea/osage/blob/main/worlds/paris/native/src/net.rs) The [crowd playout oracle](../oracles/paris-district-playout.md) compares this buffer to fixed and previous adaptive delays on all 64 packed observers with and without added packet loss.

With [certified remote coordinates](../algorithms/remote-translation-check.md), the client uses a [separate translation track](../algorithms/remote-root-correction.md) only after accepting a marked State value. Full transforms always supply rotation, scale and the sampling clock. The local predictor ignores this presentation path.

Run `cargo test -p osage-paris-native --bin paris -- --nocapture` to replay the native systems. At a 30 Hz send rate, a 1.4 m/s walk with 13–58 ms modelled transit and a dropped transform gave peak speed errors of 0.604, 0.735 and 0.704 m/s with the previous latest-target filter at 30, 60 and 120 display Hz. Timestamp sampling gave 0.000030, 0.000030 and 0.000070 m/s on the same frames after the first half-second. Other checks hold a long outage, confirm a stop, cap a fast movement, and apply reliable leave and re-entry with a stale datagram. The headless numbers describe the displayed root on a constant-velocity trajectory with the presentation delay. Live transport, screen cadence and foot contact require their own measurements. [Bevy replay](https://github.com/smichea/osage/blob/main/worlds/paris/native/src/net/remote_replay.rs)

Replicated walkers request `PlannedHumanSteps` when the current camera resolves the difference at the feet. Paris uses the [object projection](/algorithms/projected-mesh-error.md) with an empirical 0.20 m displacement allowance, enabling correction above two pixels and keeping it down to one pixel. The four-metre neighbourhood around the eye keeps its contacts through a turn. When the view is unavailable Paris keeps full correction. The world still supplies heading, smoothed world travel and clip pace. The [human module](/modules/osage-humans.md) provides each body's sole geometry and reads the live animation player's phase.

The headless crowd replay uses both Quaternius bodies in 24 instances, walks and jogs them across repeated raised strips, and turns the observer after 120 of 240 frames. From the repository root with the human assets installed, the following commands check ground work, phase, restoration and projected foot displacement. Timed runs omit the counters. Linux also reports process CPU time summed over the workers. The clock covers the animation update and the placement of the walkers; rendering and asset preparation are outside it.

```sh
cargo build --release -p osage-paris-native --example pedestrian_crowd
out=bench/out/paris-crowd
mkdir -p "$out"
for mode in full view clip; do
    target/release/examples/pedestrian_crowd "$mode" --count > "$out/$mode-count.csv"
    target/release/examples/pedestrian_crowd "$mode" > "$out/$mode-time-1.csv"
done
python3 tools/animation/pedestrian-crowd.py "$out"
```

## Mapped bridge and quay

The [native vehicle observer](paris-native-ride.md) accepts `--ride MANIFEST` with this street. It requests a read-only session. Add `--follow` to watch from behind the car.

For a repeatable mapped receipt, build `cargo build -p osage-paris-server --bin paris-server --example walk_controller` and `cargo build -p osage-paris-native --bin paris`. The runner stages the visual and walk objects from the specified manifest after checking their SHA-256 digests. On Linux it creates an isolated S5 network namespace for each trial. The two clients join the ordinary gateway and independently use the same walk grid as the server.

```bash
runner=worlds/paris/server/tests/check-grenelle-walk.py
python3 "$runner" --manifest "$manifest" --transport ws --mode headless \
    --server target/debug/paris-server --client target/debug/examples/walk_controller --out "$receipt/headless-ws-1"
c++ worlds/paris/server/tests/walk-key.cpp -lXtst -lX11 -o "$receipt/walk-key"
# Run on a dedicated X display with XTest enabled.
python3 "$runner" --manifest "$manifest" --transport wt --mode window --key "$receipt/walk-key" \
    --server target/debug/paris-server --client target/debug/paris --out "$receipt/window-wt-1" --screenshot
```

The stepped Grenelle manifest `c255457cb0728d08563b6dcaf666d93bc765f092bfa600e4e7534dede62ec51c` uses visual `c5c5819a…`, walk header `e7a06e81…` and heights `463cc8b9…`. The approach runs from the gateway spawn. Ordinary walking begins at route distance 47 m, crosses the tablier/quay handoff at 52.937 m, stops near 54.06 m, then walks back across the handoff to 50.4 m. The receipt compares authoritative feet with the latest client frame at or before each server timestamp on the same host. It records both streams, the four phase markers and the qdisc counters. The phase p95 excludes the first 200 ms after each input change. At 60 Hz, three headless controller trials per transport gave 7.00–9.34 cm p95 during either moving phase and zero steady-state error at both stops. This SDK example supplies programmatic strides. Window trials send key events through XTest to the process owning the mapped window and capture the ordinary Bevy controller.

In the first six native window trials, the forward and return p95 in centimetres were 7.00/7.00, 7.00/7.00, 9.34/9.34 over WebSocket, and 9.34/9.34, 7.00/7.00, **11.67**/9.34 over WebTransport. Steady stops had zero error. The failing outward phase ran at 24.2 frames/s, had a 68.7 ms p95 frame interval and five 60 Hz inputs of p95 lead. Nine of 107 samples exceeded 10 cm. All 93 matching input sequences had identical feet. The other WebTransport runs averaged 29.9 and 68.3 frames/s in this phase. An optional `--render-hz 24` limits the native frame rate during reproduction. The predicate also checks whole-phase p95 including the 200 ms transition window.

The mapped native controller advances on the network thread with a monotonic 60 Hz clock. Each render samples the current arrows and heading, then reads the most recent predicted feet for the camera. An incoming authority pose reconciles the bounded history immediately. Each deadline advances a whole input substep, with at most six elapsed substeps recovered after a late wake. The trace records `controller` independently of `frame` and `server`. Offline movement and gateways announcing only legacy strolls use the original frame path.

With the same capped-render receipt at 24 frames/s on the Iris Xe, all six frame-driven reference runs exceeded 10 cm. The three WebSocket outward/return p95 pairs in cm were 11.67/18.67, 14.00/16.34 and 11.67/11.67. The three WebTransport pairs were 11.67/11.67, 11.67/7.00 and 11.67/9.34. Actual outward frame rates were 13.8–23.8 on this shared machine. After moving the controller to its own fixed clock, all six runs passed on the same route and transports. Actual outward rendering was 22.4–23.9 frames/s. Across the two moving phases, whole-phase frame p95 was 6.67–7.00 cm, and controller p95 was 7.00–9.34 cm. All settled stops held their authoritative position. These figures include each input transition and use the last available position at each server timestamp. A preceding network-clock prototype still reached 14.0 cm controller p95 in a forward phase at 13.4 rendered frames/s; the raw trace remains in the receipt.

Without the render cap, the three further WebSocket and three WebTransport window trials all passed. Outward frame rates ranged from 50.8 to 69.2 frames/s. The largest whole-phase p95 among the six runs was **9.34 cm at the render frame and 9.34 cm at the independent controller**. The largest p95 over all four phases in each run was 7.00, 7.00 and 9.34 cm on WebSocket and 9.34, 9.34 and 7.00 cm on WebTransport for both series. The six stopped authorities remained stationary after settling. This qualifies the mapped corridor, private X11 input and S5 under the recorded load. The `--plain` captures use the shared HDR sky; they verify the loaded street and walker rather than the visit renderer’s daylight appearance.

The ordinary Cargo dev binary on integration commit `e41603c` also completed a separate WT S5 native-window trial. The outward render rate was 22.43 frames/s under the 24 frames/s cap, and the independent controller sampled at 60.01 Hz. Across the four phases (139, 43, 81 and 28 authority samples) the maximum whole-phase p95 was 7.00 cm in both series. Both stops held. The 400 × 225 X11 capture showed the loaded Grenelle/Bir-Hakeim scene. The earlier ordinary Cargo build at `88338d0` likewise passed its own WT trial. These two integration receipts supplement the twelve repeated trials above.

# Invariants

For a local player the announced `paris.walk_steps/1` and `paris.walk_pose/1` types enable fixed 60 Hz prediction. The native client replays unacknowledged strolls against the authoritative capsule and fades the resulting camera offset. Reaching 48 outstanding numbered steps suspends new predictions until the retained inputs are all acknowledged. The input clock continues retransmitting the oldest outstanding batch during that pause. An older server uses the existing 20 Hz stroll sender and metre-distance correction. The Rust SDK disables Nagle on the WebSocket input connection so a previous small frame's acknowledgement does not hold up the next step. [Prediction](/algorithms/exact-client-prediction.md)

Run `python3 worlds/paris/server/tests/check-walk-s5.py` from a Linux checkout with user namespaces, nftables, iproute2 and the Rust dependencies installed. It builds the live test, then runs one walk per transport in a separate network namespace using the shared visit's S5 traffic-control profile. A headless SDK session uses the native predictor through the Paris gateway. The harness compares feet at the server's emission timestamp on the same host and at the acknowledged input sequence. A 500 ms delay in installing the client's wall collider exercises visual convergence separately. After the wall trial, a two-second link cut tests the capped input window and the return to walking on the same session. The synthetic straight street measures the walking controller; the full S3 population and the rendered native viewer have their own tests.

On the i5-1335U in December 2026, the 60 Hz walk produced 148 WebSocket samples and 147 WebTransport samples during unobstructed movement. At the same host timestamp the p95 capsule error was 0.0933 m on both transports. At the same input sequence both were within 0.00001 m. The delayed-wall case produced maximum immediate corrections of 0.2567 m on WebSocket and 0.1400 m on WebTransport. The visual returned to within 0.01 m of the stopped authoritative capsule 815 ms and 803 ms after detecting contact. Both input histories saturated at 48 during the two-second outage. By 3.45 s on WebSocket and 6.02 s on WebTransport, measured from the start of the cut, both walkers had travelled at least 2 m and regained a lead of at most 12 inputs. Each finished within 0.00001 m of the authority. Individual 30 Hz WebSocket trials had reached 0.1400 m p95. Each estimate describes its own run.

- Remote walkers choose between idle, walk and jog from the horizontal distance actually advanced on the rendered frame. Walk and jog scale their playback by the nominal speed of the clip supplied by [osage-humans](/modules/osage-humans.md). Forward and backward travel retain the same absolute cadence. A negative projection onto the displayed body’s +Z axis reverses the loop. Within 15% of speed on either side of a perpendicular heading the previous sign carries through. The [stride heading](/algorithms/stride-heading.md) turns the legs into lateral and diagonal travel while the upper chest retains the heading from the world (D-255). Snapshot spacing and vertical corrections do not directly set the cadence (D-222, D-254).
- Nothing beyond the walker's block is drawn from the model: a mesh is shown only while its box reaches into the block, and the faces hide the rest. Traced, nothing beyond it is in the rays' scene either: what reaches out is cut at its surface, and the dome shines in its place.
- Measured (research 10), from the scene camera's place against Cycles through the same AgX: with the 384 px tiles, 22.4 dB over the picture (19.6 before the exact march, Blender's AgX and SSAO left out); with 2048 px tiles, 26.2 dB; with five probes inside the cube, 28.4 dB, the part of the picture no probe sees down from 3.8 % to 0.04 %. Every region within 10 % of Cycles' brightness; 12–25 ms a frame at T3 1280 × 720 on an Iris Xe, 5–10 ms at T4 on an L4. Traced under the dome and cut to the block (L4): 28.1 dB, the block's floor at 0.88 of Cycles (27.3 and 0.71 with the faces as lamps; T3 28.5 and 0.99). The whole street drawn from its model at T3 instead: 13.7 dB.

# Knowledge

- Replicated walkers use [forefoot planting](/algorithms/forefoot-plant.md) with the raw cell height from the same walk grid used by the movement controller (D-223, D-224).

- Decisions: D-136, D-143 (the release). World and server: [osage-world-paris](/modules/paris-world.md); transport and decoding: [osage-hologram-stream](/modules/osage-hologram-stream.md); rendering by tier: [osage-render](/modules/osage-render.md).

The road-animation feature includes [step and impact captions](paris-native-contacts.md). The optional road-audio feature and --road-audio flag enable [nearby steps and road contacts](paris-road-native-audio.md) in interactive connected visits.

# Reuse

The incoming light material and its arrays serve any world drawn as a block in 3D inside light that comes in through its surface.

## Native window during a two-second S5 outage

The Cargo-built Paris client at `4bcb416` instruments the camera and packet ranges on integrated revision `6d913cc`. An XTest press held the Up arrow continuously on the stepped Grenelle bridge while nftables dropped the gateway traffic. The client loaded all 68 street meshes and the matching walk grid. Two X11 screenshots were taken 1.30 and 1.75 seconds into each cut. The window ran on the Intel Iris Xe at 400×225 with a 24 Hz render ceiling.

The table reports one complete traversal per transport and authoritative scheduler. Times start when the test requests the cut. Resume is the first newly numbered local input after full acknowledgement of the saturated prefix. Recovery requires two metres of authoritative progress and a pending history of at most 12. The p95 columns cover every authoritative sample in the following two seconds of continuous walking, paired with the most recent native camera or controller sample at the same host timestamp.

| Server | Transport | Dropped packets | Camera hold (s) | Resume / recovery (s) | Camera / controller p95 (cm) | Audited inputs |
|---|---|---:|---:|---:|---:|---:|
| Ordinary | WS | 22 | 2.135 | 2.821 / 3.599 | 4.67 / 7.00 | 520 |
| Ordinary | WT | 27 | 4.272 | 4.972 / 5.652 | 7.00 / 7.00 | 517 |
| Fixed | WS | 22 | 2.366 | 3.046 / 3.786 | 11.67 / 14.00 | 517 |
| Fixed | WT | 24 | 4.426 | 4.879 / 5.563 | 9.34 / 9.34 | 516 |

The audit starts with the next numbered input at the cut and ends 200 ms after the final key release. Each sequence was present in an outgoing packet and subsequently covered by the contiguous authoritative acknowledgement. Snapshots can acknowledge several steps at once. Time spent holding the key after the 48-entry history filled generated no additional numbered commands. Across the four trials the repeated screenshots had zero differing RGB pixels, every matched command agreed with authority within 1 mm, and the final predicted feet coincided with authority.

The ordinary server kept both post-recovery p95 measurements below 10 cm. The fixed server stayed below 10 cm on WT and exceeded it on WS. Each cell is a single traversal. The full phase distributions, including the cut, are retained separately from the ordinary no-cut gate. The first fixed WT client exited before joining because its private X display could not open. The archive includes this launch failure and the completed retry on a fresh display.

The four fixed-region Rust gateway trials used a synthetic collider and sampled the predicted pose without a window. Their pose holds lasted 2.40–5.42 s and their post-recovery controller p95 ranged from 9.33 to 14.00 cm. [Headless S5 measurements](https://github.com/smichea/osage/blob/main/design/q14-region-interest.md#draining-a-saturated-rust-walk-predictor).

Reproduce by adding `--blackout --screenshot --render-hz 24` to the mapped window command above. Add `--fixed-walk` for the fixed server. The native client binary SHA-256 is `8028e813ef591cecdb867578e00196692e50a4eadb1b85d696b04eb4a0a3b3c0`, and the release server is `efad3b794b433e378faeaeee88636dde482f833f4e382761ee423a433234faa3`.

## Planted shoes on the Grenelle approach

Two remote Paris passers patrolled parallel ten-metre lanes on the stepped Grenelle walk grid. The staged scene retains the source GLB and height field from manifest `c255457c…` and changes only the patrol endpoints in its header. The resulting visit manifest is `8d32da6c9f3c6f4253da2b88424959619bc8329d2337bbf8256d61816bd11ad0`. A real native T1 window connected to the ordinary region on local WebSocket. Both runs used the same camera, two installed human rigs, visible body meshes and 400×225 viewport on the Iris Xe.

The opt-in `--passer-trace` records the final propagated Bevy joint transforms. At touchdown it selects a drawn, skinned shoe vertex within 5 mm of the lowest shoe height, choosing the one nearest the forefoot horizontally. It follows that same vertex until the anchor releases. The classifier uses the solver's contact state and clip ownership independently of the resulting displacement. An eligible stance has an observed out-of-contact sample before and after, one uninterrupted walk clip and a forefoot in the camera viewport throughout. The maximum horizontal distance from touchdown measures excursion. Summing the distances between samples measures path length. Every percentile uses nearest rank over complete stances, treating each stance equally.

| Window run | Complete walk stances | At clip or detail boundary / cut by trace | Shoe excursion p95 | Shoe path p95 / max | Body path p95 |
|---|---:|---:|---:|---:|---:|
| Plain (clipped), 20 s after first contact | 20 | 120 / 2 | 1.108 cm | 1.164 / 1.289 cm | 63.97 cm |
| Tonemapped, 35 s after first contact | 9 | 251 / 3 | 1.214 cm | 1.264 / 1.264 cm | 64.87 cm |

The first run meets the replay's minimum of 20 stances from two actors and the Q11 distance target of 3 cm. The second has too few uninterrupted stances for that sample-size check. Its p95 equals its largest observation. In both runs the positive control follows the body over the same samples and travels more than 60 cm at p95. An independent synthetic shoe with a 5 cm slip and return scores 5 cm excursion and 10 cm total path. The forefoot joint's p95 path was only 0.0073 and 0.0095 cm, respectively. Using the joint alone would understate the shoe's movement.

The footage shows the passer bodies and the mapped street. The deck and HUD obscure the lower legs in the two captured views. The trace qualifies engine-visible body meshes and viewport inclusion. Per-pixel shoe visibility, contact through animation blends, gait promotion and the populated S3 district remain unmeasured. The raw files retain the transitions and all recorded samples.

Reproduce on a private X display with the asset manifest installed. Set `OSAGE_ASSETS`, `source_manifest`, `client` and `server` to the asset directory, original visit manifest and the two Cargo binaries. The `record` command stops the children it starts and writes the screenshot, logs, frame trace and scores. Add `--plain` to reproduce the first rendering mode.

```sh
runner=worlds/paris/server/tests/check-passer-feet.py
python3 "$runner" stage "$source_manifest" "$receipt/fixture"
c++ worlds/paris/server/tests/walk-key.cpp -lX11 -lXtst -o "$receipt/walk-key"
python3 "$runner" record --manifest "$receipt"/fixture/manifests/*.json --server "$server" \
  --client "$client" --key "$receipt/walk-key" --out "$receipt/plain" --plain --seconds 20
python3 "$runner" score "$receipt/plain/feet.jsonl" --check
```

# Limits

The block is rasterised at T1–T3; at T4 it is traced under the dome, its floor still 11 % darker than T3's under the same light: about 8 from Solari's realtime estimator (its reference path tracer, `OSAGE_PATHTRACE=1`, comes to 0.95 of T3), the rest the model (not the denoiser), and the dome is the centre probe's light wherever in the block a ray leaves it from. Solari traces the street's alpha-masked materials opaque. Beyond the block the picture is as sharp as the tiles: at 384 px over 200 degrees, nine times coarser than the picture; at 2048 px, near the picture's. Near the block, surface tiles leave holes where the eye sees behind an object no probe sees past; probes inside the cube close them, but only walking alone so far. Its environment light is seen from the block's centre: no shadow of a single thing outside falls inside it. Each block's arrays are made again when the walker enters it; decoding runs on the CPU.
