---
type: Attested Computation
title: Paris road audio through two tunnel portals
description: Drive a suspended car through a finite cover and compare the recording with the same street in the open.
status: draft
tags: [oracle, paris, audio, physics]
runtime: shell
parameters:
  - { name: manifest, type: path, required: true }
  - { name: output, type: path, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/tests/road_tunnel.rs
  receipt: [entry, exit, clearance, windows, rolling]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-tunnel-drive.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-16T21:17:04Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Review on 2026-12-16. [Pyroomacoustics 0.10](https://pyroomacoustics.readthedocs.io/en/pypi-release/pyroomacoustics.room.html)
models rooms with image sources and optional ray tracing. A fixed room
impulse response alone cannot follow two moving endpoints past finite
walls. Reuse the [Osage image paths](../algorithms/sound-ways.md) and
[moving delay lines](../algorithms/moving-sound-delay.md) with the
[existing car voice](../modules/osage-sound-voices.md). Moving source
and listener share the measured speed. A constant gain and seed permit
sample subtraction against the identical open road. Keep the floor
reflection in both runs. Compare with reference quality, preserving the
direct signal across the two portals. Target at least 1 dB additional
interior energy with residual pressure at least 20 dB weaker on each
open approach than inside. Check the first and last sustained changes
against the covered interval within the travel time of the source to
listener separation plus 100 ms. Keep all four wheels supported and
the camera sphere clear. This tests a moving geometry transition.
The comparison cannot establish absolute accuracy against field data.

The [city bulletin, page 906](https://cdn.paris.fr/paris/2020/02/26/1e400fbbd4bc793d04354f2aab79b5f7.pdf)
names the Alma underpass on an event route. It does not supply the two
surveyed portal positions and lane permission needed for S2. Use an
authored straight test street for Q18. Its dimensions are test inputs.

The fixed late field (650, 550 and 400 ms band decays) left a residual
until 9.50 s against the target of 9.46 s. Attenuating the tail by
111 dB gave a 9.30 s release. The fixed decay is also applied outside.
Compare it with [decay estimated from the surrounding faces](../algorithms/space-decay-rays.md)
on the same motion and materials. Prefer the moving estimate for the
recording if it retains the energy contrast. Report the same portal
timing even if the late tail still misses it.

The unbounded moving estimate gained 1.46 dB inside but left only
15.58 dB of residual contrast on exit. Its last affected bin ended at
11.25 s. [Steam Audio's C API guide](https://valvesoftware.github.io/steam-audio/doc/capi/guide.html)
describes listener-local probes for reverb. For a single known room
try an analytic listener weight in place of baking probes. Give the
late return a world-space box matching the walls and portals. Fade
from zero at the boundary to full level one metre inside, using a
smoothstep and a ramp between audio blocks. Keep the network running,
including outside, so changing the listener's mix cannot reset the
room. Preserve the existing direct and reflected paths. Compare with
both unbounded runs and the same open street, using the original
thresholds. Check scenes without a box for sample compatibility.

## Reproduction

Run at repository root with the installed visit server, Chromium,
Three.js, FFmpeg and ffprobe. Use any populated visit manifest to
start the local module server. The scenery is generated from the
trace. No mapped road content is read from the manifest.

```sh
mkdir -p "$OUT"
cargo test --release -p osage-sound-voices rolling_gain -- --nocapture
cargo build --release -p paris-soundscape
OSAGE_TUNNEL_DRIVE="$OUT/drive.json" cargo test --release -p osage-world-paris --test road_tunnel -- --nocapture
node worlds/ville-paris/visit/route/check-tunnel-drive.mjs "$MANIFEST" "$OUT"
```

The car settles for 120 steps, then coasts at 15 m/s for 12 seconds.
The roof and sides are fixed collision boxes between z = 45 and 135 m.
The floor supports the tyres in both runs. The 60 Hz simulation supplies
every other state to the 30 Hz recording. The rigid observation point
is 5.4 m behind and 2.33 m above the chassis. Check 33 samples along
the view segment per frame against the floor and collision boxes.
The same camera offset, heading and pitch drive the audio listener.

Render one powertrain and tyre emitter with paris-soundscape at
reference quality, seed 18 and 0 dB gain. Compare equal-length stereo
windows at 1–2.5, 4–8.5 and 10–11.5 s. Report covered to open energy
ratios in dB. Subtract the open samples from the covered samples,
compute RMS in 50 ms bins and select a continuous interval above a
tenth of the interior residual RMS. The 460 ms allowance includes the
360 ms between the car and the camera crossing each boundary. In the
room test the outdoor control has no enclosure and its late return is
attenuated by 120 dB. Verify the presentation timestamps and decode the
ALAC stream back to the original stereo PCM.

## Results on 2026-12-16

The 720 steps crossed the portals at indices 180 and 540 with all four
wheels loaded. Peak single-axis disagreement between the acoustic track
and simulated chassis was 0.015 mm. The minimum view segment clearance
was 1.438 m. The 360 video timestamps matched the requested 30 Hz
sequence within one microsecond and all 576,000 stereo frames decoded
exactly.

| Late field | Interior gain (dB) | First bin start (s) | Last bin end (s) | Approach / departure residual relative to interior (dB) |
| --- | ---: | ---: | ---: | ---: |
| Fixed decay | 1.19 | 2.95 | 9.50 | −31.77 / −31.62 |
| Late return at −120 dB | 1.31 | 3.20 | 9.30 | −102.64 / −101.47 |
| Estimated from faces | 1.46 | 2.80 | 11.25 | −23.50 / −15.58 |
| Estimated with listener room | 1.58 | 3.20 | 9.35 | −98.36 / −99.45 |

The last row supplies the recorded soundtrack. Very low residuals
outside are close to cancellation of two seeded renders. They are
not an estimate of real-world sound insulation. Six control WAVs
without room bounds retained their SHA-256 across the engine change.
The recorded run reported one voice per block and at most 13 sound
paths. This does not measure a crowded T1 scene. The camera is a
rigid chase mount. This trial covers neither the live camera sweeps
on S6 nor end-to-end playback latency. The enclosure is a single
static room. A graph of connected rooms remains open.

## Wet asphalt comparison plan, 2026-12-16

[Freitas et al. (2009)](https://researchportal.ulisboa.pt/en/publications/traffic-noise-changes-due-to-water-on-porous-and-dense-asphalt-su/)
report an overall traffic shift of about 4 dB(A) with water on asphalt.
Their traffic measurement cannot identify a universal single-car
rolling correction. Use +4 dB on tyre pressure as an explicit Paris
pilot calibration. The [open road voice](../modules/osage-sound-voices.md)
already separates CNOSSOS-EU rolling and propulsion spectra. Keep its
per-speed curves, seeds, moving filters and near and far branches.
Changing emitter gain would also amplify the engine. A tone change
alone is normalised at 30 km/h. Compare dry and wet asphalt at the
same speed and geometry, using the existing dry rendering as control.

Require the rolling component to gain 4 dB within 0.01 dB at both
detail levels, identical stationary engine samples, unchanged default
dry output and no extra emitter. Verify support and motion separately
on wet asphalt. Measure the combined stereo level in each of the
three windows with the room active and check for clipping. Report
unweighted changes separately from the study's A-weighted result.

## Matched rolling noise recordings

The commands above generate `drive.json` and `drive.wet.json` from the
same passenger car on dry and wet asphalt. The same RoadSurface supplies
friction (0.85 or 0.48) and the separate tyre correction (0 or +4 dB).
Render the two room scenes at fixed gain. Check equal poses before
reusing the video stream for `tunnel.mp4` and `tunnel-wet.mp4`. Both
recordings show the same road. No visual weather effect is applied.

On 2026-12-16 all 720 chassis poses agreed exactly in the coasting
test. In the 20 km/h tyre isolation test both detail levels measured
+4.0000 dB. The idling combustion engine was sample identical.
The eight dry control WAVs remained byte identical to the earlier
recordings. With propulsion and reflections present at 54 km/h,
the wet recording used one voice and reached −22.0 LUFS versus
−24.8 LUFS dry. Neither render held a sample at the output limit.

| Window | Wet relative to dry, stereo energy (dB) |
| --- | ---: |
| 1 to 2.5 s, approach | +2.14 |
| 4 to 8.5 s, under cover | +2.61 |
| 10 to 11.5 s, departure | +1.58 |

The dry room WAV SHA-256 was
`f02310079c647ec22ac7f86b230bca389494c46a9261158e4011f6656b2624c6`
and the wet WAV SHA-256 was
`1d9859b54de5ea896132a3b4978f5f4b2f5cc813553e6a62f9587d2d750b5379`.
The parameter is fixed when the voice starts. The comparison covers
one steady speed on each road and leaves transitions between surfaces,
water depth and sliding contacts open.

## Lateral tyre scrub comparison plan, 2026-12-16

[FoleyAutomatic](https://doi.org/10.1145/383259.383322) relates
sliding excitation to contact dynamics. The open [kart voice](../modules/kart-sound.md)
already filters noise through a resonant band and gates the level
with speed and a slip control. Its controller does not know the
four Paris contact forces. Keep a single seeded resonant layer but
derive its target squared pressure from the positive power removed
by each clamped lateral force. Compare against the D-282 car voice
on identical steering traces at both friction coefficients. No new
voice slot, no dry PCM change at zero slip, no excitation from pure
rolling or straight braking. Check the first steered step against
an independent friction-limited calculation. A fourfold power change
should give 6.02 dB more isolated RMS before limiting. Check release,
repeatability and rendering in unequal chunks. This does not predict
the measured pitch of a real tyre or wheel lock.

## Steering on dry and wet asphalt

Run the following at repository root with a fresh output directory.
This separate manoeuvre uses a flat open pad to isolate lateral
work. The [scrub layer](../algorithms/tyre-scrub.md) shares the
powertrain and rolling source. The comparison uses the identical
poses and seed with only lateral power zeroed.

```sh
mkdir -p "$OUT"
cargo test --release -p osage-sound-voices lateral_power -- --nocapture
cargo test --release -p osage-world-paris --features road-impact --lib road_vehicle::tests
OSAGE_TYRE_SCRUB="$OUT" cargo test --release -p osage-world-paris --features road-impact --test road_tunnel -- --nocapture
for road in DryAsphalt WetAsphalt; do
  ffmpeg -nostdin -f f32le -ar 48000 -ac 1 -i "$OUT/$road.f32" -c:a pcm_f32le "$OUT/$road.wav"
done
```

Settle the suspension for two seconds. From 15 m/s coast straight for
one second, steer both front wheels by 0.5 rad for 18 steps and
release. On the first steered step the two front patches saturate.
Expected lateral power equals half the vehicle weight times friction
times 15 sin(0.5). Require agreement within one watt and zero rear
power. Sum the four dissipated powers over each 1/60 s step for the
work figure. Measure the RMS of the difference from the control over
the steering interval and last half second. Check release separately
with a forced zero input.

| Road | First power (W) | Work over 4 s (J) | Difference RMS during steering | Final RMS |
| --- | ---: | ---: | ---: | ---: |
| Dry asphalt | 37,478.3 | 12,521.32 | 0.08900 | 0.00000101 |
| Wet asphalt | 21,164.2 | 6,687.75 | 0.06664 | 0.00000036 |

On 2026-12-16 both recordings first exceeded 0.0001 absolute difference
at sample 48,007, seven samples after steering began. Each WAV decoded
to all 192,000 original mono samples. In isolation 2 to 8 kW gave
+6.0206 dB with byte-identical results at 73 and 128 samples per call.
The sources have different rolling levels and different trajectories
after steering. The difference RMS compares each recording to its own
control. This test precedes propagation and device scheduling.

Rebuilding paris-soundscape with the scrub layer and rendering the
same two room scenes again at reference quality and 0 dB gain gave
byte-identical dry and wet WAVs when no lateral input was supplied.
The straight braking test kept lateral power below 0.001 W for
30 steps on each surface with more than 1 kN total tyre force.

## S2 stationing comparison plan, 2026-12-16

The [IGN junction audit](grenelle-junction-traffic.md) already verifies
a WFS response, interprets both digitisation directions and joins exact
endpoints. Its shortest geometric chain can traverse a one-way link
backwards. For S2 use a pinned ordered list of directed axes and check
each against the source before measuring length. Retain the common
local projection. Reuse the [S6 segment geometry](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-s6-route-geometry.py)
with finite portal sections. A segment below grade may be an open cut.
Require separate portal evidence. Reject ambiguous intersections,
touches, missing endpoints and incompatible traffic direction. Compare
stations against hand-computed distances on a bent road and a known
reverse-digitised IGN deck. Keep the 2 km target independent of actual
length. This checks axis direction. Lane markings and turns need their
own evidence.

The [directed axis and portal checks](paris-road-stations.md) measured
both existing recordings. The listener crossed each portal 360 ms
after the source. The projection and direction control uses the archived
Bir-Hakeim road. No surveyed Alma crossing is claimed.

## Sliding along a finite wall

The [contact method and comparison](../algorithms/wall-scrape.md)
use the actual solved state twice at every tick. Silence only the wall
input on the second voice. Keep the surface, seed 18, tyre scrub,
speed and acceleration identical. A settled vehicle coasts at 15 m/s
on heading (0.08, 1) against a wall at x = 1.7 m from z = 3 to 25 m.
A second run places the same wall at x = 10 m. Run four seconds on
dry and wet asphalt. The near runs optionally write two 48 kHz mono
little-endian float32 recordings per surface.

```sh
mkdir -p "$OUT"
OSAGE_SCRAPE_OUT="$OUT" cargo test --release -p osage-world-paris --features road-animation --test road_tunnel finite_wall -- --nocapture
cargo test --release -p osage-paris-server --features road-animation --test impact_replica car_replica_reports_wall_slide_and_release -- --ignored --nocapture
```

The distant wall contributed zero samples. The table gives zero-based
step indices after settlement. The work estimate assumes sliding at
the friction limit. The peak is the maximum absolute difference in
normalised PCM between the paired voices.

| Surface | First / last loaded step | Loaded steps | Estimated work (J) | Peak |
| --- | ---: | ---: | ---: | ---: |
| Dry asphalt | 34 / 83 | 20 | 16,601.55 | 0.11576 |
| Wet asphalt | 34 / 65 | 21 | 14,682.36 | 0.10204 |

On both surfaces the first changed sample was 27,200 (step 34). The last
changed sample was 74,814 on the dry pass and 60,489 on the wet pass.
The independent render preserves the engine and tyre samples after the
envelope decays. Compare the dry control, dry scrape, wet control and
wet scrape in four consecutive four-second intervals.

```sh
cat "$OUT"/DryAsphalt-{control,wall}.f32 "$OUT"/WetAsphalt-{control,wall}.f32 |
  ffmpeg -f f32le -ar 48000 -ac 1 -i pipe:0 -c:a pcm_f32le "$OUT/comparaison.wav"
```

In a separate in-process region the SDK player saw 220 controls per
drive. With the wall it received 15 positive samples from solver tick
260 through 288 and then zero. Without the wall every sample was zero.
The patrol started outside the drive and no actor strike fired. This
trial uses the regional controller and heading (0.06, 1). Its trajectory
differs from the constant-speed sound comparison above.

The [native and Web Audio trial](pedestrian-impact.md#continuous-car-in-web-audio)
uses constant controls to isolate agreement between renderers. The finite wall belongs to the physics fixture. The visit loader also accepts [mapped building surfaces](grenelle-road-braking.md#building-surfaces) for the same sliding control.
