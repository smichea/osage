---
type: Attested Computation
title: Stream the Passy avenue and bookshops
description: Verify streamed street geometry, daylight displays and eviction in the municipal walk.
status: draft
tags: [oracle, paris, streaming]
runtime: shell
parameters:
  - { name: inventory, type: path, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-passy.mjs
  receipt: [triangles, maxError, disposed]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-passy.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-20T03:05:30Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Inputs

Run `node visit/route/check-city-passy.mjs INVENTORY` from
`worlds/ville-paris` with a D-742 inventory. For the source comparison
set `OSAGE_PASSY_INVENTORY` to that file and `OSAGE_SKYLINE_VISIT`
to its published visit, then run
`python3 -m unittest test_city_inventory.Inventory.test_passy_walk`.

# Computation

Reject a different visit, reversed pages and a corrupted second
payload. Check that the failed load leaves no street buffers.
Compare every index, position and colour, evict both pages and
return. Expand the blocks into independent quads and compare every
triangle corner again. Require 59 displays and 12 doors. On eviction
check the material release and removal of the local shop attribute.

The D-742 fixture has 22,274 triangles. Maximum position error
was below 0.006 mm. In D-742 the additional geometry and one RGBA label
canvas cost 1,494,296 bytes, including 217,992 bytes of local
coordinates. This excludes GPU overhead. The Node canvas stub
cannot establish that labels or interiors are visible.


D-743 keeps the same inventory. Require the normalised RGB8 values
to round back to the original float32 palette for every corner. Fill
the stub canvas with a known alpha pattern. Verify all red texels,
the mip and flip settings, mask disposal and a maximum of 60% of
the D-742 increase. The measured delta was 774,092 bytes. RGB8
saves 326,988 bytes. Single-channel coverage saves 393,216 bytes.
The browser still needs a temporary 512 × 256 canvas and a 524,288-byte
RGBA readback at load time. The metric excludes mip levels.

For the arrival capture set `OSAGE_CITY_PASSY=1`,
`OSAGE_CITY_SHOPS=1` and `OSAGE_CITY_SHOP_CAPTURE` to a PNG path
when invoking `check-city-walker.py --browser SERVER INVENTORY VISIT`
in the world directory. The loopback server grants the walker at the
bridge. Compare the enabled, disabled and restored frames at the
same accepted pose. The browser uses software WebGL.

At the identical D-742 and D-743 shop arrival, decoding the two PNGs
to RGB24 gave zero differences over 185,600 pixels. Both views took
seven draws. This comparison covers one software renderer and pose.

Supply the visit manifest as the second positional argument of
`check-city-passy.mjs` to run the D-744 signal trial. The browser
receives the original indexed avenue and applies the daylight
finish. Aim a 2.1 degree camera at each upper lens from 7.7 m away.
Require both fronts to face across the street. At 256 square pixels
the red minus green samples were 209 at head, chest and both legs,
and 5 between them and at the corners, for each signal. Each street
view took one draw. The Node check compares every triangle corner,
counts both inward masks and the red surround, and verifies eviction.
The 7,516-byte signal increment is separate from the shop delta.

# Regional convoy

Use the original S6 visit
`a58bc4c921999f12e92a20b3c43e2b79934608b69777613d3f02ded293478297`
for both sides of this test. The D-709 manifest is for the shop
round trip. It has different kerbs and collision geometry. Set
`S6` to the absolute path of the original combined bundle root.

```sh
export PASSY_MANIFEST="$S6/manifests/a58bc4c921999f12e92a20b3c43e2b79934608b69777613d3f02ded293478297.json"
OUT=$(mktemp -d)
cargo test -p osage-world-paris --test road_queue -- passy_ --ignored --nocapture
cargo build -p osage-paris-server --bin paris-server
cd worlds/ville-paris
python3 city_inventory.py "$PASSY_MANIFEST" "$OUT" --passy-shore --skyline-cells --passy-walk
OSAGE_CITY_CONVOY=1 python3 check-city-walker.py --browser ../../target/debug/paris-server "$OUT"/*.json "$PASSY_MANIFEST"
```

For the D-749 and D-750 comparison also set `OSAGE_CITY_CONVOY_AUDIO=1` on the last
command with the release sound Wasm available. Check deferred
loading, activate audio at the kerb using a silent sink, capture at
least 48,000 stereo frames from the remote worklet and mute again.
The [motor selector](../algorithms/passy-motor.md) must supply two
distinct cars and include a score at least half the maximum. At
the D-750 kerb the probe captured 53,248 stereo frames with
nonzero energy, 90 motor commands, two starts and no steps.
Slots seven and six were 13.1 and 18.4 m from the listener.
This checks parked cars. The moving encounter uses synthetic
positions and the same worklet in check-road-audio.mjs.

Choose an empty output directory. The inventory file is the only
JSON file at its root. Start the server with spatial interest, the
fixed walk and the regional convoy. Use P and approach the first
kerb from the bridge. Hold the same accepted input sequence while
observing the signal uniform. Require three consecutive states
including both stop and walk. Check the lead and seven followers.
Turn the camera towards the parked lead and render with the cars
visible, hidden and restored. Check repeatability and count green
channel differences of at least two levels.

Before D-746 only the seven followers remained in scope at the
kerb. The lead parked beyond the nearby cells and the indication
stayed at stop. The spatial queue test now requires one global
signal carrier and seven nearby followers. Across 3,480 simulation
steps the minimum sampled pedestrian clearance was 0.533 m. The
interval check bounded separation at 0.484 m over 27,832 pairs.
These are patrol results. The stationary browser test stops at the kerb.

## Guided crossing

For D-781 add `OSAGE_CITY_PASSY=1` alongside `OSAGE_CITY_CONVOY=1`
in the browser command above. This variant follows the guide to
the shops and back. On a wait cue, keep the same acknowledged
sequence until the cue changes. Check every waypoint in both
directions against the visit and compare local to municipal feet.
Run `node visit/route/check-passy-access.mjs "$PASSY_MANIFEST"`
to switch to red 1 cm on either side of the entry boundary in each
direction. Run `node visit/route/check-road-view.mjs` to check
the paint result on eviction, reload and idle expiry.

On the combined S6 bundle the local Chromium run waited at
observations 178 and 209. Both directions produced eleven crossing
cues. The outward sequence switched from Traversez to Continuez at
182, the return at 211. All 17 stops matched in order across 399
observations and 9,552 inputs. The shops were reached at observation
199 within 0.200 m, and the bridge at 398 within 0.208 m.
The horizontal chords totalled 543.199 m. These cars had time to
park before the visitor arrived. The run exercises the signal and
guidance. See the [server test](../algorithms/road-patrol-crossing.md)
for occupancy during vehicle release.

## Moving encounter

Set `OSAGE_CITY_ENCOUNTER=1` in addition to the two guided crossing
flags. The [encounter plan](../modules/passy-drive.md) defers vehicle
releases until a player approaches. Wait through a pedestrian green.
At red, send five running batches of 24 numbered steps. The fifth
must be acknowledged without movement. Wait for pedestrian green
and continue to the shops and back.

Observe the eight body panel matrices after each main paint from
the near kerb through arrival at the far kerb. Match slots by body
colour. Use the accepted feet after the canvas update. Project a
0.20 m disc against each 0.98 by 2.05 m half-extent oriented box.
Require a positive [interval bound](../algorithms/road-patrol-crossing.md)
for every adjacent pair. Count a pass when the visitor moves from
ahead of the front to behind the rear in the car frame.

Four cars passed. Over 988 main paints the smallest sampled gap
was 0.523 m. The lower bound across 7,896 intervals was 0.319 m
rounded down. This measures displayed instances, including those
outside the camera frustum. It assumes straight relative motion
and shortest yaw between observations.

With the same manifest, the Rust `passy_encounter` test starts
the controller exactly at the kerb after a patrol-only cycle.
It checks the same five batches against the actual queue, holds
until the phase change and crosses. The minimum sampled gap was
0.587 m across 1,534 solver steps. The lower bound across 12,264
intervals was 0.537 m rounded down. These runs differ in starting
offset, input timing and vehicle smoothing. Their difference does
not isolate display error.

## Regional grip

With D-783 the mapped `passy_encounter` test installs the manifest
digest and checks eight decoded RoadSound components after each
of 3,600 region ticks. Expect wet on ticks 981 through 2,600
inclusive, even after rain ends at 1,650. Require a chassis stamp
twice the region tick. All 28,800 controls matched. In the first
1,534 measured substeps the minimum gap was 0.587 m and the lower
bound across 12,264 intervals was 0.537 m rounded down. The queue
cleared during the cycle. The dry platoon control still uses a
fixture without a weather descriptor.

On the first untimed run the eight vehicles supplied 7,498 wet
and 8,356 dry samples with no disagreement. Of those, 4,322 were
wet with zero rain. None of the wet samples exceeded 1 m/s.

Add `OSAGE_CITY_WEATHER=1` to the moving browser encounter.
D-784 holds the visitor within 6 m of the kerb, outside the
one-metre trigger, until seconds 16 to 20 of the replicated cycle.
This targets the next traffic phase which begins at second 32.
Require at least one wet sample above 1 m/s while rain is falling.
Intercept the SDK in the test tab and sample the received World
weather curve at the region tick corresponding to each distinct
RoadSound step. Check both presets and residual water with no
active precipitation. This checks control delivery. Use the
separate road audio test to compare the rendered voices.

The timed trial decoded 21,185 samples from eight vehicles with
zero disagreements. Of 10,801 wet samples, 6,703 arrived without
rain and 2,097 exceeded 1 m/s. Of the latter, 1,462 fell during
rain. Four vehicles passed. Minimum sampled clearance was 0.523 m
over 455 main paints. The lower bound across 3,632 interpolated
intervals was 0.135 m rounded down. The visitor completed all
17 stops over 543.16 m. Counts depend on scheduling and interest.
The two tests do not compare synchronized image sequences.

## Block sunlight

Run the browser variant of check-city-passy.mjs with the D-752
inventory and visit manifest. The test sends the decoded block
vertices to Chromium and [fits the projection](../algorithms/passy-block-sun.md)
for each daylight direction. Place a horizontal plane at roadway
height across all twelve lots and the gap. In a 256 × 32 m crop
sample every 2 m. Compare the filtered direct light to a double-sided
Three.js triangle ray towards the sun. The minimum intersection over
union is 90%. Hide the block, require two fewer renderer textures
and verify one depth draw and one receiver draw.

| Direction | Both blocked | Miss | Extra | Both clear | IoU |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fixed sky | 378 | 2 | 0 | 1,668 | 99.47% |
| D-752 panorama | 445 | 3 | 0 | 1,600 | 99.33% |

For the stationary convoy run add `OSAGE_CITY_BLOCK_SUN=1`.
The optional `OSAGE_CITY_FILM_CAPTURE` prefix saves -sun-0.png
and -sun-1.png. Hold the film dry and compare the same camera
with the depth lookup off, on and off again. Render the avenue
alone with a copy of the light. On an eight pixel grid, keep
horizontal surfaces with a green response of eight levels or more.
Compare loss of at least half the response against block triangle
rays. Check the ambient control with zero direct light, drop the
caster, compare to the unshadowed image and require an identical
shadow on a single rebuild.

On D-752 the 640 × 259 comparison darkened 15,863 green samples
by two or more levels and brightened none. The 22 main draws
remained constant. The street-only test found 133 true shadows,
886 true clear samples, one extra and no misses (99.25% IoU).
There was one depth pass before the forced removal. Releasing
the target dropped two textures and both image controls recovered
exactly. Track the dispose event on the owning target. Three.js
r187 destroys its depth attachment internally without dispatching
a separate texture dispose event.

## Upper floors

Run check-city-passy.mjs with the D-752 inventory and visit manifest
as in the [wet road trial](#wet-road). Check all 376 upper panes and
1,504 wall strips. The first twenty panes and preceding bays supply
the browser fixture. Render the first shop through the original
ground shader and the [extended finish](../algorithms/passy-upper-floors.md).
The 128 × 128 crop was nonempty and byte-identical. The geometry
and material storage delta remained 774,668 bytes including the
front plane array.

For each of six panes render a 1.2 m square crop from 4 m away.
Move the eye 1 m to either side. Use opposite frustum offsets to
align the glass. In the 98,304 samples, zero green values changed
by two levels with zero depth and 51,597 changed with depth. This
tests parallax against the flat control. It does not measure
photometric accuracy or performance against a furnished cube map.

In the stationary regional convoy run set `OSAGE_CITY_UPPER=1` and
`OSAGE_CITY_FRONTS=1`. Set `OSAGE_CITY_FILM_CAPTURE` to an optional
absolute prefix. The -upper-0.png through -upper-5.png files pair
the original flat surfaces with the extended finish. Compare the
level camera, a 30 degree view pitched up 0.27 radians within the
sky band and that view shifted 2 m to the right. Require the
original pixels after reset, constant draw counts and separate
stone, glass and depth responses. Count green changes of at least
two levels.

| Camera | Stone | Glass | Depth | Draws per variant |
| --- | ---: | ---: | ---: | ---: |
| Level | 19,749 | 15,955 | 12,352 | 22 |
| Raised | 35,836 | 28,898 | 20,181 | 17 |
| Shifted | 36,809 | 31,313 | 22,743 | 8 |

At 640 × 259 on SwiftShader, the level view alternated six
samples per condition in ABBA order. Rendering plus readback took
107.65 ms median (103.9–113.8) with both controls off and 104.35 ms
(101.8–114.2) with both on. Both use the extended shader. The
ranges overlap and do not establish a speedup or a GPU budget.

## Projected roof profiles

D-800 in check-city-passy.mjs repeats the four sun views and four
mirror views below for both non-base cars. Render the actual
morph targets in white. Score the same reference against the
base cabin clip and the slot-specific clip in each view. Require
each new IoU above 90% and higher mean IoU for each receiver.
Across two skies and two finishes the 32 paired measurements per
receiver gave the following results. These are repeated views.

| Receiver | Base clip mean | Slot clip mean | Lowest new IoU | Reduction in mean 1 − IoU |
| --- | ---: | ---: | ---: | ---: |
| Wet road reflection | 93.97% | 97.76% | 97.25% | 62.93% |
| Sun shadow | 96.35% | 96.50% | 96.27% | 4.16% |

No individual score decreased. At 1.4 radians both cabins were
hidden inside the body silhouette along the sun axis. The hatchback
retained the original scores. The last wet toggle now uses a fastback.
The road view test checks the projected indices as the lead and
followers leave. The stationary replay compares those indices with
the actual instance morph texture. The method adds two profile
comparisons to each cabin clip and no extra uniform storage.

## Municipal walker shadows

For D-801 add OSAGE_CITY_SHADE=project to the stationary
OSAGE_CITY_CONVOY=1 comparison. Check that the two live material
programs share the same joint texture and active count.
Use the first two rows for this controlled trial. Keep the cooked meshes,
materials and world transforms. In a separate scene suppress wet
film, car casts and static block visibility to isolate the direct
walker term. Place an orthographic eye along (0.4, 1, 0) above
the crossing and then 1.4 m out from the shop front. Repeat a
vertical 0.90 m segment of radius 0.16 m in each active row's 15
slots. Offset the two centres by ±0.48 m along Z.

Project the two endpoints into screen coordinates. For each pixel
with a direct green range of at least ten levels, compare the
distance to the projected segment with the radius. Classify the
rendered shadow at half that pixel's measured direct range. Require
over 1,000 common pixels and over 90% intersection over union.

| Surface | One row | Two rows |
| --- | ---: | ---: |
| Crossing | 3,005 / 3,172 | 6,007 / 6,344 |
| Shop pavement | 3,024 / 3,172 | 6,044 / 6,344 |

Both batches stayed at two draws combined. With the directional
light at zero intensity the pair made no difference. Clearing the
rows restored the full image and the block depth pass count stayed
fixed. Restore the live pose buffer after the comparison. These
controlled rows check projection and removal. Clothing silhouettes,
motion and membership changes need separate measurements.

## Municipal vehicle shadows

D-799 in check-city-passy.mjs views the crossing along the sun
direction (−5, 8, 3) with a 512 × 288 orthographic camera.
Compare a drop of five green levels on the road against the actual
white hatchback triangles in a separate scene. The traffic frame
uses 0.42 radians of yaw, 0.97 horizontal scale and a translation.
Require over 5,000 union pixels and 90% intersection over union.
At yaw 0, 0.7, 1.4 and 2.5 radians the scores were 96.85%, 96.43%,
96.35% and 96.37% with both skies and both surface finishes.
Removing the car restored all channels. With zero sun intensity
adding the car left all channels unchanged. The road kept one draw.

With full wetness at the last yaw, toggle only vehicle visibility
to the sun. Require over 5,000 green samples darker by two levels,
no brighter green samples and exact restoration. Each variant
gave 28,523 darker samples.

In the stationary convoy comparison below, capture -6.png and
-7.png before disabling the vehicle sun for the reflection controls
-0.png and -2.png. At 640 × 259 with the overcast inventory and
eight cars, 708 dry and 181 wet green samples darkened by two or
more levels with 23 draws each before that run was interrupted.
The completed replay in brighter daylight gave 1,122 dry and 1,115
wet with 22 draws each. Counts depend on weather and poses.
Only the surface wetness is forced. Rain can remain in the air.

## Reflected awnings

The same comparison adds six 128 × 128 views of the first awning
in each sampled lot. Aim 70 cm out and 2.45 m above the base from
four metres away, 1.65 m below the aim point and one metre each side.
Use the cooked slope and hem tags for the direct binary mask.
Compare with the decrease in reflected hit distance. Require over
95 percent IoU and more than 500 union samples. Compare encoded
RGB against D-796 on the whole crop and on common cloth samples
separately. Require at least 50 percent error reduction on both.

D-797's silhouette passed but its full crops missed the colour
target. Sharing filtered stone courses in D-798 lowered mean
absolute RGB error from 16.79 to 7.74 in the full crops and
from 46.59 to 1.89 on common cloth. Mask IoU ranged from
99.80 to 99.90 percent. The balcony crops also improved to 1.91.
Both images use the same lettering texture. This test checks
placement and filtering and cannot establish sign legibility.

Six extra views move the target to the cloth edge beside the
door and lower the camera to 3.2 m below that target. Require
the same mask threshold with less than 85 percent crop coverage
to retain visible background. IoU ranged from 99.60 to 99.80
percent across 997 to 1,010 union pixels.

At the stationary crossing, toggling the awnings alone changed
1,382 green samples under clear skies and 1,393 under overcast.
The view retained 23 calls including rain. The detailed frame
returned exactly in green after the toggle.

## Reflected displays and balconies

Run the Passy browser comparison with the manifest as the second
argument. For lots 0, 5 and 9 aim at the first display and first
balcony above it from four metres out and one metre either side.
Compare the direct triangles against the [reflected geometry](../algorithms/passy-front-detail.md)
along the same perspective rays before receiver Fresnel weighting.
Use 128 × 128 sRGB crops with ambient illumination. Keep the
D-794 flat proxy as control and require at least 50 percent lower
mean absolute RGB error on every crop.

| Feature | Crops | Flat error | Detailed error | Mean reduction |
| --- | ---: | ---: | ---: | ---: |
| Display | 6 | 26.53 | 6.56 | 75.3% |
| Balcony | 6 | 22.25 | 3.30 | 85.2% |

The weakest individual reduction was 74.2%. The direct and
reflected shaders share room functions. This tests placement,
occlusion and ray direction rather than physical accuracy. Page
storage grew from 774,668 to 774,764 additional bytes.

At the stationary crossing the detail toggle changed 14,202 green
samples under clear sky and 16,261 under overcast on the wet road.
The dry control changed none. The kerb view of car glazing changed
37 and 39 samples respectively. The side view changed only one
sample in each case. The latter is weak evidence of a visible gain
on side windows. The street kept 22 calls.

## Reflected plaster

Add OSAGE_CITY_FRONT_LIGHT=1 to the cloud cover run. For each of
the twelve lots, look straight at plaster 1.05 bay widths along
the front and 4.8 m above its base. Disable fine masonry for the
comparison. Render a 2 cm square into four by four sRGB pixels.
Compare the actual building with the [reflected response](../algorithms/passy-front-light.md)
on a patch at the same point. Require a 75 percent reduction in
mean absolute RGB error against the former 0.72 multiplier in both
clear and overcast conditions. This isolates plaster response from
Fresnel attenuation and ray placement.

Toggle the response separately on the wet road and convoy glass.
Require over 100 changed green samples on the wet street, over ten
in the vehicle view and none on dry asphalt. Check draw counts.
The -front-0.png through -front-9.png captures show fixed and
lit responses, flat and detailed geometry, then the detailed
version without awnings. The first five use clear skies and the
last five use overcast skies. Toggle detail on the wet road, dry road and
glazing from the kerb and the shop pavement.

D-794 measured the following on Chromium software rendering.
The test toggles one receiver at a time. Sample counts refer to
changed green values, and the colour error uses 8-bit RGB levels.

| Sky | Fixed MAE | Lit MAE | Wet road | Car glazing | Dry road |
| --- | ---: | ---: | ---: | ---: | ---: |
| Clear | 45.83 | 0 | 35,260 | 256 | 0 |
| Overcast | 72.58 | 0 | 35,768 | 257 | 0 |

The rainy view retained 23 draws including the streaks. The
plaster samples deliberately avoid openings. Exact agreement
there gives no bound on errors at awnings and shop displays.

## Cloud cover

Use an inventory cooked with --overcast. Add OSAGE_CITY_CLOUDS=1
to the stationary convoy run. Hold the wet road at full strength
and keep the same camera and vehicles. Capture clear, half and full
[cloud cover](../algorithms/paris-overcast.md) with the suffixes
-cloud-0.png through -cloud-2.png. Recover clear exactly and require
the same number of draws. Hide the dome to classify sky samples.
Measure mean encoded luma with Rec. 709 coefficients separately on
the dome and the remaining scene. Both must decrease at each step.
With the dome hidden and clear lighting fixed, change only the
sky sampler weight. Require at least 100 lower-half pixels to
change by two green levels or more.

D-793 classified 7,737 sky pixels in the 640 × 259 capture.
Mean encoded luma was 207.44, 194.30 and 179.43 on the sky
and 115.18, 103.05 and 90.64 elsewhere. With lighting fixed,
17,588 lower-half samples changed. Each view kept 22 calls.
The clear image recovered exactly. This aggregate test cannot
attribute changes to individual reflective materials.

## Shower

Add OSAGE_CITY_SHOWER=1 to the stationary convoy run with walkAlbedo.
Use OSAGE_CITY_FILM_CAPTURE for -rain-0.png through -rain-2.png.
Hold the street, vehicles and surface water fixed. Force dry,
12 mm/h at 38 seconds and the same rate 100 ms later. Require
over 100 green samples to change on onset and during motion,
one additional draw and an unchanged seed buffer version.
Seek back to 38 seconds and compare the image exactly. Both
reduced motion and zero rain must restore the dry control.
Replace only the depth caster with a 60 m square slab ten metres
above the eye. Compare rain on and off beneath it. No green sample
may differ. The [shower](../algorithms/passy-shower.md) uses
the actual street wind throughout.

Run check-shared.mjs with the Paris descriptor to check notifications
on distinct rainy ticks with identical wetness, a duplicate tick and
the transition to dry weather.

D-792 changed 1,138 green samples on onset and 2,223 after 100 ms
in a 640 × 259 crop. Draw calls went from 22 to 23. Repeated time,
reduced motion, stopped rain and the slab control each produced
zero differences from their respective references. This isolates
streaks with a fixed sun and dry street. It does not measure the
look of an overcast street or verify long-distance continuity.

## Rain shelter

Use the pavement invocation below. The -walk-3.png and -walk-4.png
captures hold the camera and fully wet material fixed and toggle
[building shelter](../algorithms/passy-rain-shadow.md). Compare
vertical and peak regional rain on lots 0, 5 and 9. Place an
orthographic camera below the awnings in two strips centred 1.4 and
3.4 metres from the wall. Cast upstream rays from
20 cm above the walk. Sample every 14 pixels. Exclude pixels where
the wet and dry controls differ by fewer than five green levels.
Classify a sample as sheltered when it retains at least half the
difference. Require intersection over union above 90 percent,
more than 50 true positives and true negatives per direction,
and projected cells smaller than 20 cm. Check reuse, direction
changes and release on withdrawal. Disable shelter for the uniform
drying comparison below.

D-791 sampled 2,853 points per direction. The first strip alone
had only ten confirmed exposed samples with regional wind. The
second strip includes the transition to open pavement.

| Rain | Projected cell (cm) | Common shelter | Union | Common open | IoU |
| --- | --- | ---: | ---: | ---: | ---: |
| Vertical | 11.73 × 7.45 | 320 | 322 | 2531 | 99.38% |
| Regional | 11.66 × 7.82 | 1748 | 1803 | 1050 | 96.95% |

The stationary view kept 22 main draws. At full wetness 3,368
pixels darkened by at least two green levels, none brightened
and drying recovered the original image exactly. The reference
tests the rendered geometry. It cannot validate real drainage.

## Pavement

Run the dry aggregate commands below with a visit that includes
walkAlbedo. The atlas oracle adds a second 4 MiB residency check
for the [shared concrete](../algorithms/passy-paving.md) on windows
containing the Passy pages. Moving back and forth through the bridge
and avenue loaded, released and closed the pavement texture three
times. The browser test cancels one page, reads the 448,373 verified
bytes on the next page, then tests visit cancellation.

Add OSAGE_CITY_PAVING=1 to the stationary convoy run. With a capture
prefix, -walk-0.png, -walk-1.png and -walk-2.png show the undecorated,
dry and wet pavement with the other materials held fixed. Require
the dry image to recover after wetting. Compare the actual page pair
to an uninterrupted plane at the same elevation under ambient light.
Use the centre of the first door bay on lots 0, 5 and 9 and target the
join 1.4 m from the wall. Sample the central 200 columns of the
640 × 259 crop excluding three rows at either end. Require mean
absolute green difference below one level at 0, 0.5 and 1 wetness.
Check dry standard deviation above four levels on each side and
strictly decreasing mean brightness with wetness.

D-790 kept 22 draws in the stationary view. Compared to the original
flat colours, the dry finish changed 4,651 pixels by two green levels
or more. At full wetness 6,168 darkened and none brightened. The dry
image returned exactly. The reference plane and the two contributing
pages use the same material formula. This comparison checks projection
continuity, not absolute reflectance.

| Lot | Dry deviation by side | Mean error dry | Half wet | Wet |
| ---: | ---: | ---: | ---: | ---: |
| 0 | 11.97 / 11.75 | 0.183 | 0.169 | 0.151 |
| 5 | 12.56 / 11.85 | 0.212 | 0.193 | 0.174 |
| 9 | 12.84 / 14.16 | 0.226 | 0.209 | 0.188 |

## Dry aggregate

Copy the D-752 inventory store into a new output directory. From
worlds/ville-paris run the following against the copied inventory
and select the new JSON printed by the refresh for INVENTORY.

```sh
python3 city_inventory.py "$VISIT" "$OUT" --refresh-asphalt "$COPIED"
node visit/route/check-city-finish.mjs "$INVENTORY"
node visit/route/check-city-passy.mjs "$INVENTORY" "$VISIT"
```

D-789 uses the [shared finish](../algorithms/passy-aggregate.md).
The bridge-only, combined and avenue-only selections in both
orders each retained one 4,194,304-byte colour over a geometry
control. Two admissions across complete evictions gave two reads,
two decodes, two texture disposals and two bitmap closes. Abort
during normal loading preserved the street colour.

For each sky path the opposing views below changed 56,695 asphalt
and 18,635 stripe samples with grain alone. With the verified
colour they changed 52,845 asphalt and 21,227 stripe samples.
The threshold is two green levels from uniform. All channels
outside the mask and after drying matched their controls exactly.
The earlier wet comparisons below predate the aggregate finish.

In the stationary convoy run set OSAGE_CITY_AGGREGATE=1 alongside
OSAGE_CITY_FILM=1. Capture suffixes -4.png and -5.png hold the
uniform and grain controls. At 640 × 259 the mapped dry image
(-0.png) differed from uniform at 43,929 samples and from grain
at 43,746. All three kept 22 draws. These counts establish a
visible change. They do not rank visual quality.

## Wet road

Run the browser variant of check-city-passy.mjs with the inventory
and manifest in the regional convoy instructions. The two opposing
512 × 288 views use a uniform sky and a constant test panorama in
separate trials. Keep the original day material for comparison.
An independent unindexed mask admits level asphalt and paint.
On each sky path, 117,314 pixels changed by at least two levels
in one channel, including 24,415 stripe pixels. Removing the
fronts changed 37,169 pixels. No changes were observed outside
the mask or after drying. The summed absolute RGB response at
half wetness fell between dry and fully wet in each pair of views.
Each render used one draw. Two eviction cycles released the grain.

Set `OSAGE_CITY_FILM=1` alongside `OSAGE_CITY_CONVOY=1` in the
stationary browser trial. The uniform must follow the changing
episode at fixed input. Optionally set `OSAGE_CITY_FILM_CAPTURE`
to a file prefix to save the dry, damp and wet views with suffixes
-0.png, -1.png and -2.png. Check the same camera and light state.
The D-752 inventory with daylight supplied 162 distinct wetness
values in 164 samples at input 4,272. In the D-745 uniform-sky
scene at 640 × 259, 55,599 pixels changed by at least two green
levels between dry and wet. Summed absolute green differences
from dry were 505,030 at half wetness and 972,877 at full wetness.
All three views used 21 draws.

## Convoy reflections

In the wet road test, put the hatchback in slot eight with the
first seven cars below the street. Flatten the normal and expose
the hit mask in the test shader. Render the real hatchback mesh
in white with its vertical coordinate mirrored across the deck.
Restrict both masks to the independently tagged road triangles.
For two opposite views and yaw offsets of 0 and 1.15 radians,
intersection over union was 97.77%, 97.66%, 97.89% and 97.68%
on each sky path. The lower bound is 90%.

Restore the disturbed water. In the two views combined, adding the
car changed 6,339 green samples by at least two levels. Moving it
3 m changed 14,389. Braking raised 78 red samples by at least two.
Removing the car restored every channel. One draw remained.

In the stationary trial compare the inverse traffic frame against
the rendered batch transform and the pose and tint prefix against
each instance. Disable directional vehicle shadows for the reflection control.
Alternate enabled and empty prefixes in ABBA order.
Read back six frames per condition and require stable images, equal
draw counts, a dry match and over 100 changed green samples when wet.
The optional -3.png keeps the visible cars with reflections disabled.

The initial route-local-only trial changed zero samples. Transforming
the ray through the inverse route frame gave these 640 × 259 results
with eight cars. Times include synchronous readback on SwiftShader.
Compare the two medians within each run only. CPU load varied.

| Inventory | Changed green pixels | Draws in both | Median off (ms) | Median on (ms) |
| --- | ---: | ---: | ---: | ---: |
| D-745 | 4,198 | 21 | 106.7 | 126.3 |
| D-752 | 4,199 | 22 | 68.8 | 85.0 |

## Stationary comparison

The D-781 repeat compared the guide text with the walk uniform
on each of 158 observations at input 4,272. Stop, walk and stop
matched throughout. There were 5,593 comparable brake samples
and eight missing commands. The split lead comparison differed
at one pixel against 2,717 changed by hiding the cars.

At the stationary D-746 kerb the browser kept the same input
sequence at 4,272 through stop, walk and stop. D-747 reconstructed
a separate lead from the eight-car batch on the same frame.
There were 10 calls without cars, 38 with the separate lead and
24 with all bodies instanced. The two vehicle images were identical
at 640 × 290 on SwiftShader. Hiding the convoy changed the green
channel by at least two levels at 3,356 pixels. Suppress contact
shadows during this comparison and measure them separately.

D-748 compares the eight parked cars with their contact batch
visible and hidden. Require a single extra call, eight contacts,
more than ten pixels darkened and none brightened by at least
two levels of green. The original tint failed with two brighter
pixels. Black with the same opacity map gave 705 darker and zero
brighter pixels. The run rendered 80 triangles for the eight
shadows in call 25. The street is flat in this trial.

## Regional brake observation

Add `OSAGE_CITY_BRAKES=1` to the regional convoy command. Build
the server with RoadSound field 6. The test tab observes the SDK
reader for the authored vehicle key and its seven numbered
followers. Keep only the newest solver tick per entity. At each
light cluster instance write, recover the original slot from the
corresponding body tint. Compare the packed flag with the explicit
[brake command](../algorithms/passy-brake-lights.md). Exclude and
count unavailable and expired samples separately.

Record the first packing of each observed fresh tick per car.
Ages run from the browser's first decoding of that sample to its
light instance write. Report median and p95 in milliseconds.
Superseded ticks can disappear before packing. These values
exclude transport, driver submission, scanout and display time.

At the kerb aim a temporary camera from four metres behind an
active car's centre. Compare its live brake lights with the same
car's flag set to idle. Restore the instance and require byte
identity, equal draw counts and more than five red levels gained
on at least ten pixels. In the separate-lead comparison decode
the lamp flag into the lead's uniform and keep its material white.
The flag is independent of the paint colour.

On 2026-12-20 the local debug server and SwiftShader delivered
5,903 distinct fresh car samples to packing. All eight contributed,
including 260 releases from the lead and nine from the last
follower. Six followers were observed only in hold. No fresh
flag disagreed. Eight writes lacked a comparable command and
none exceeded the deadline. Median age was 17.6 ms and p95 was
39.4 ms. This is a single local run with one visiting browser.

The parked rear control gained 510 red pixels. The separate and
packed images matched exactly at 38 and 24 draws with tyre
patches hidden. The contact pass added one call. The control
saw stop, walk and stop at fixed accepted input 4,272.

# Daylight car glazing

Use the regional convoy manifest and a fresh output directory from
the ville-paris directory. Run the following in a local shell.

```sh
OUT=$(mktemp -d)
python3 city_inventory.py "$PASSY_MANIFEST" "$OUT" --passy-shore --skyline-cells --passy-walk --daylight
node visit/route/check-road-glass.mjs "$PASSY_MANIFEST" "$OUT"/*.json "$OUT"
OSAGE_CITY_CONVOY=1 OSAGE_CITY_GLASS=1 python3 check-city-walker.py --browser ../../target/debug/paris-server "$OUT"/*.json "$PASSY_MANIFEST"
```

D-752 checked six directional samples on an instanced plane with
a rotated dome, including the seam and a downward ray. All RGB
channels matched the independent sRGB calculation on SwiftShader.
Allow up to two levels. In three 900 × 500 views of a parked car,
require byte identity between unmodified glass and disabled reflection.
At least two levels in one channel changed at 32,556 front, 28,677
side and 37,743 rear pixels. No changed pixel matched the background
in the pane removal control. Each view cost 14 calls and 3,196
triangles with no increase in texture count after dome upload.

For D-753 set `OSAGE_CITY_FRONTS=1` alongside both flags in the
last command. Also run `node visit/route/check-city-passy.mjs "$OUT"/*.json "$PASSY_MANIFEST"`.
This checks the two signals and runs the reflected ray test in a
floating-point pixel. Twelve rows each receive four hits and two
misses. Two overlapping test walls check depth order and the farther
wall above the nearer eaves. Parallel and empty-page probes must miss.
All 50 hits and 26 misses agreed with the two-triangle reference on
SwiftShader. Peak distance error was 0.119 mm against a 2 mm limit.
The D-743 increase becomes 774,668 bytes with the twelve rectangles.
Reconstruct all 1,136 ground-floor wall strip corners from the
recovered frames and local millimetre coordinates. The largest
deviation was 0.526 mm against a 2 mm limit.

In the original kerb view the twelve fronts changed zero pixels
above the two-level threshold. Keep that view and also aim a test
camera at the last parked car from the closest frontage, 1.1 m
out from the wall and 1.65 m above the sidewalk. This leaves the
visitor at the kerb. Compare the sky-only glass with the wall
reflection and restore the latter byte for byte. At 8.065 m from
the car the shader changed 2,784 pixels by two or more levels,
with a maximum of 11. Both views of this side used 28 draws and
78,078 triangles. Require more than ten changed pixels.

D-754 also sets `OSAGE_CITY_PAINT=1` on the convoy command.
The same close views in check-road-glass.mjs isolate
[normal interpolation and coat](../algorithms/road-paint.md).
At 900 × 500 the smooth sheets changed 25,883 front, 26,051 side
and 27,206 rear pixels at two levels. Enabling the sky coat then
changed 53,109, 41,506 and 46,841 respectively. Resetting normals
to flat and disabling the coat reproduced the three D-753 lit PNGs
byte for byte locally. The glass tests keep the paint fixed.

For D-755 pass the directory of the D-754 lit PNG files as the
optional fourth argument to check-road-glass.mjs. Use a separate
output directory. Compare pixels differing from the solid corner
background by at least two levels in any channel. The rounded
body removed 662, 389 and 852 mask pixels and added 11, 15 and
10 in front, side and rear views. All views now use 3,608 triangles
and 14 calls. These counts establish a silhouette change. Use the
[roof error test](../algorithms/road-body.md) to compare sampling.

D-756 adds `OSAGE_CITY_CABIN=1` to the convoy command. The
[tinted cabin](../algorithms/road-cabin.md) raises the daylight
model to 3,736 triangles at 14 draws. Comparing opacity one with
one half changed 32,550 front, 28,660 side and 37,698 rear pixels
by at least two levels. In the side view four pixels with the
reflection disabled matched the exposed cabin colour exactly.
Use a magenta pane marker to check coverage independently. No
reflection changes fell outside the marked glass in any view.

D-757 and D-758 add `OSAGE_CITY_DRIVER=1` alongside the cabin,
paint, fronts, glass and convoy flags. The trim now includes 16
triangles backing the pillar and roof seams. Remove only the final
276 [driver](../algorithms/road-driver.md) triangles. At 900 by
500 the front, side and rear differences were 3,454, 3,965 and
705 pixels respectively. With opaque glazing all three differences
must vanish. Before adding the bevels, two pixels remained in each
oblique view. The empty and occupied models take 14 draws each
with 3,752 and 4,028 triangles respectively.

D-759 adds `OSAGE_CITY_PROFILES=1` to the same convoy command.
Forcing all [roof profiles](../algorithms/road-profiles.md) to
the hatchback changed 936 pixels by at least two levels at the
shop-side camera. Both frames used 28 calls and 84,734 triangles.
Restoring the weights restored the original bytes. Splitting the
lead from the seven followers still produced identical pixels at
the kerb. Reversing two different profiles in the close overlap
test changed zero pixels with the cabin and 3,852 without it.

The daylight kerb comparison toggles the same uniform, restores
the enabled image byte for byte and checks equal draw and triangle
counts. The photographed sky changed 978 pixels by at least two
levels. The peak channel difference was 101. The whole frame used
26 calls and 65,562 triangles in both cases.
