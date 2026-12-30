<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Osage roadmap review

## Current priority on 21 December 2026

**One credible scene that stays responsive on modest and powerful
PCs.** The owner selected this outcome in [D-1026](decisions.md#d-1026--make-one-responsive-credible-scene-across-pcs-the-next-priority).
Use the same gameplay and simulation clock across machines. Local
drawing, skinning, shading and distant motion sampling may vary.

### First comparison

Use the existing [S6 route](07-city-scale-quality.md#qualification-scenes)
from Grenelle through the courtyard and across Bir-Hakeim to Passy.
Start with the crossing in both directions. Keep a nearby walker, a
camera turn, the ground contact and the changed object on return
identifiable. Freeze the manifest, branch, input sequence and camera.
Record world commits separately from frame presentation. The
first crossing is a diagnostic subset. The full route remains the
acceptance test.

1. Reproduce the same positions, contacts and persistent interaction.
   A missed input or changed outcome disqualifies a visual speedup.
2. Run the same client and content first on the T2 and T3 profiles.
   The [existing budgets](07-city-scale-quality.md#targets-and-evidence)
   are 16.7 ms at p95 for both, at 1080p and 1440p respectively.
   Include p99, worst gap, input to visible response, first useful
   frame, pose age, internal and output sizes, and memory. Preserve
   cold and warm runs. Keep 720p T1 and 1440p T4 at their own
   33.3 ms target. Compare native and browser costs separately.
3. At matched views inspect the feet on the ground, nearby faces
   and silhouettes, continuity through the turn, contact shadows
   and surface detail. Keep the same input available during a slow
   frame. Select a shared engine change from the measured CPU,
   GPU or delivery bottleneck, then repeat against the same route.
   Keep the [512-person check](../knowledge/oracles/walking-crowd.md)
   separate until the workloads are genuinely combined.

### Scope after the first rendering comparison

On 21 December the owner requested discussion before any work
outside rendering resumes. Follow [D-1027](decisions.md#d-1027--compare-depth-holograms-with-simplified-meshes-on-the-same-return-view).
Keep the local 3D block and incoming light on the roadmap. Compare
[material response, contact, atmosphere and reflections](../research/19-street-rendering.md)
alongside [depth-view cost and error](07-city-scale-quality.md#depth-views-on-the-bridge-d-1027).
A high-detail street at arm's length and a low-cost horizon both
matter. The ordinary day control cannot stand in for the sunlight
and reflection passes.

The [surface entry study](#first-map-transitions-in-webgl) measures
how abruptly procedural detail appears. The [resolution change
study](#depth-views-during-a-resolution-increase) measures how many
triangles and how much temporary colour error a larger view adds.

[Earlier transitions](08-object-format.md#closer-detail-transitions-d-1028)
now apply to native objects with bounded visual alternatives.
[Reflection detail](07-city-scale-quality.md#geometry-in-the-river-reflection-d-1029)
is a separate browser experiment. It reduces reflected tree work on
the return view while retaining the main and shadow geometry. Check
the graded bank and courtyard lighting on the same route. An optional
[sky visibility field](07-city-scale-quality.md#sky-visibility-under-a-viaduct-d-1030)
now accounts for the deck and supports above the road. Draw counts
and software readbacks leave hardware response time open. The
[repeated columns](07-city-scale-quality.md#graded-viaduct-profiles-d-1031)
use a different detail budget for each camera. The
[local elevation ranges](07-city-scale-quality.md#local-elevation-ranges-d-1032)
reduce sky preparation work. Both changes still need qualification
in a moving view with a nearby person and a return interaction.

The [surface comparison](07-city-scale-quality.md#seeded-surfaces-on-the-river-bank-d-1038-to-d-1042)
keeps room and surface identity across four texture sizes. The
optional [progressive path](07-city-scale-quality.md#progressive-surface-textures-d-1043)
used 4× and 16× less texture storage in the two distant views.
The settled images matched the fixed controls, with higher total
upload traffic on approach and return. A [shared texture ceiling](07-city-scale-quality.md#texture-memory-across-a-room-d-1044-to-d-1046)
lowered peak mip storage across twelve finishes by 37% and 60%
against separate tile limits. It cost more traffic than keeping
the initial allocation. Check upload stalls, frame pacing, memory
under sustained changes and long repeats on both hardware profiles
before selecting a default. Only the Web path consumes these maps.

On the same workbenches, [static face lighting](07-city-scale-quality.md#visibility-on-static-boxes-d-1047-to-d-1049)
adds contact shading and fixed solar shadows for 0.93 or 3.40 MiB
of extra texels. Cached Three.js shadows and the new layer both
kept 89 draws. Against a larger directional map, the new direct
channel reduced mean differences by 41–65% at similar nominal
storage. Two views had larger peak errors. The test only covers
fixed opaque boxes. Include preparation and first upload in the
hardware study before choosing a lighting path.

The [combined allocation](07-city-scale-quality.md#sharing-visibility-and-material-memory-d-1050-to-d-1052)
keeps that lighting and all moving material replacements within
672 KiB and 10 MiB on the same assembly. Shared visibility tiles
saved 85% and 89% of the lighting bytes. Retaining recently visible
base levels eliminated missing textures in a 32-step turn at each
setting. Test the added dependent read and actual transition times
on the two hardware profiles before changing renderer defaults.

For opaque seeded finishes a [two-component colour representation](07-city-scale-quality.md#colour-planes-for-procedural-finishes-d-1053)
let all twelve 128² textures and the light map fit within 672 KiB.
The 720p run needed no uploads during the two turns. Against
the original layout with maximum detail, the mean moving image
error dropped from 1.294 to 0.158 on the 0–255 scale. At 1080p
the error dropped from 1.090 to 0.672 but moving uploads rose
from 1.70 to 11.36 MB. At rest the detailed original gave more
accurate colour. Both layouts remain available.

[Deferring new 512² requests](07-city-scale-quality.md#defer-the-largest-texture-growth-during-turns-d-1054)
kept existing detail and eliminated texture uploads in both
1080p turns in the warmed room. Mean moving error was 0.698.
Settled images matched unrestricted packed growth exactly.
Loading outside motion cost 7.69 MB more than unrestricted
packed growth. Check arrival in an unseen room, time to regain
detail after a stop and hardware pacing before changing defaults.

The [cold room comparison](07-city-scale-quality.md#cold-room-entry-d-1055-to-d-1057)
starts without material textures and with prepared lighting.
An initial room tint lowered mean colour error from about 42 to
3.26 levels against the exact 64² bases. One shared preview
reduced it further to 2.44 and 2.06, adding 2,400 and 7,776 bytes
to the respective peaks. Eviction restored the preview and
settled images matched without it.

The [simultaneous entry comparison](07-city-scale-quality.md#late-static-shadows-d-1058-and-d-1059)
drew all 89 boxes before either worker delivered its texture.
A 200 ms sinusoidal transition reduced the worst displayed
colour step from 172 and 178 to 19 on both profiles. The linear
control reached 47 and 49. Both budgets held and the settled
images matched preloaded lighting. The trial uses static boxes
and a fixed camera.

[Reusing receiver coordinates](07-city-scale-quality.md#receiver-buffers-d-1060)
cut the first geometry transfer for late shadows from 91,848
bytes to 8,544 on independent boxes and 9,384 with one repeated
shape. All thirteen views matched each corresponding control
at both resolutions. The compact path retains 96 bytes per
source after removing lighting. The same number of draws and
vertex array bindings remain. First-use shader cost, motion
during arrival and hardware latency remain open.

[Grouping translated boxes by material](07-city-scale-quality.md#drawing-boxes-by-material-d-1062)
reduced 716 submissions to 172 over ten views at both resolutions.
The images matched ordinary draws. Three.js BatchedMesh reached
172 with multi-draw and 716 with the extension hidden. The new
path adds 75,816 bytes of geometry and requires one ordinary
WebGL view. A separate 512-box test used one material and
sufficient vertex uniforms. Check both host and device cost on
the two hardware profiles before adopting this path by default.

[Metric relief](07-city-scale-quality.md#metric-relief-d-1064)
reduced aggregate normal error on two periodic test patterns
from 1.07° to 0.77° at four filtered height reads. The detailed
profile pays one extra read relative to the standard shader.
The first frame at each larger oak texture kept every pixel.
In the 32-pose room comparison, mean error against the settled
reference rose from 0.67 to 1.06 code values. The isolated oak
test took over twice as long in software. Keep the light path
unchanged and check specular shimmer and cost on devices.

[Directional filtering](07-city-scale-quality.md#directional-height-filtering-d-1065-and-d-1066)
reduced the median time per render of that patch by 32% to 57%
in three isolated SwiftShader trials. The 75 light captures
were unchanged. The largest local temporal step in twelve short
turns increased from 43 to 48 on the 255 scale. The full room
kept its texture budget and draw count. Measure both filters on
the target GPUs before selecting this option by default.

[Filtering colour and roughness](07-city-scale-quality.md#filtering-the-visible-channels-d-1067)
with the revised pair of samples lowered that peak to 41.
At 0.001° the maximum fell from 13 to 2. On seven points
of the same wood held under a pixel centre the largest
change was five. The largest local step on texture growth
rose from 24 to 25. The 1080p room used the same storage
and number of uploads. Keep the hardware choice open pending
device measurements of motion, input latency and frame pacing.

[Stone colour across long walls](07-city-scale-quality.md#stone-colour-across-long-walls-d-1068)
reduced correlation between stone interiors one repeat apart
from 1 to below 0.16 on the four sampled seeds. It retained
the texture budget. The isolated software draw cost 21–29%
more on the light path and 9–14% more on the detailed path.
[Skipping unresolved stone tint](07-city-scale-quality.md#projected-size-of-masonry-cells-d-1069)
reduced time on the one-pixel draw by 15–16% on light and
9–10% on detailed without changing the images. Only the
reflection qualified on the bank. Alternating a small target
with the display cost up to 7.4% more per pair. Keep this
optional and measure the break-even area on devices.
[Accounting for projected area](07-city-scale-quality.md#switching-cost-on-small-surfaces-d-1070)
eliminated the 59 and 69 changes of tint variant on the
two recorded routes. The added projection took 3.3–4.7 µs.
Median time on the isolated wall and reflection fell by
1.2–2.2% on light. Detailed results varied in both directions.
Device frame pacing and input latency remain open.

[Bounding a planar reflection](07-city-scale-quality.md#raster-bounds-for-water-d-1071)
excluded 50.5% of the eligible target area across five views.
The [receiver test](07-city-scale-quality.md#off-screen-water-d-1072)
then skipped nine of 58 mirror renders on the recorded crossing.
It removed 5.8% of mirror triangles. All displayed bytes matched
the preceding path. The smaller workload gave inconsistent
changes in frame time. Keep these tests optional.

[Early depth on the road](07-city-scale-quality.md#early-depth-on-the-bridge-d-1073)
preserved 189 display images and 162 reflections. Moving the
colour draw changed pixels in 136 images. Early depth added
one submission per visible road. The repeat ranged from 3.2%
faster to 2.2% slower and missed the 5% goal on both headings.
Keep the ordinary draw order as the default.

[Filtering small triangles](07-city-scale-quality.md#filtering-small-triangles-in-a-reflection-d-1074)
saved 27.9% of mirror triangles across the route with unchanged
images. Moving the eye on the return heading reduced the median
time for the mirror alone by 27–29% in software. Two directions
were faster there than four. Four saved more geometry over the
route but uploaded 5.13 MB of indices and spent up to 8.7 ms
on selection. Keep the filter optional pending CPU, upload and
frame-time measurements on both device profiles.

[Reusing filtered triangle lists](07-city-scale-quality.md#reusing-sample-lists-in-motion-d-1075)
saved 64.1% of index bytes and 64–66% of selection time
over thirteen 1 cm steps on the return heading. It added
4.5% to total mirror triangles. All compared images matched.
The mirror alone took 5.6–10.2% less time there in software.
On the outward heading at 1440p it took 3.3% longer. Large
view changes retained the full upload cost. Keep this optional
until frame pacing and input delay are measured on both devices.

[Reconstructing a reduced moving view](07-city-scale-quality.md#reconstructing-a-moving-view-d-1076)
kept the browser canvas size fixed. The bounded filter reduced
display error by 2.98–3.24% against bilinear enlargement and
avoided the colour overshoot of the two cubic comparisons.
Complete software draws took 15–28% less time than full size
but 13–18% more than the existing motion resize. Keep the
cheaper default. Check the nearest building, trees and river
edges against the full scene before spending more on filtering.

The [moving-line comparison](07-city-scale-quality.md#moving-lines-and-colour-d-1100-to-d-1106)
reduced display error against bilinear enlargement by 4.53–5.26%
with the adaptive filter. The measured brightness swing on a
thin vertical line fell from 0.1075 to 0.0391 of line contrast.
One shaded colour transition still shifts hue, and filtering
costs more than the earlier bounded pass. Both new options stay
experimental. The [reflection guard](07-city-scale-quality.md#precision-of-the-water-window-d-1105)
eliminated 15 stale samples on a close cut while preserving
the 50.5% reduction in eligible pixels on the distant view.

The [oak sampling trial](07-city-scale-quality.md#sampling-the-oak-base-d-1111)
compared the generated maps with a dense unconstrained bake.
Four vertical samples per base cell reduced 128² RMS error by
28.8–35.3% on sixteen additional keys. Keep v1 unchanged
while measuring generation time and shaded appearance.

The [native checks](#native-quality-trials-and-hologram-windows)
now cover recurring frame misses and the return to small hologram
windows. Keep the case where a benefit requires several quality
cuts in the comparison. A short trial can miss it.

The [indexed mesh replacement](07-city-scale-quality.md#distant-foliage-d-1077)
keeps 110 distant trees in one bank draw. In 17 of 18 isolated
views the silhouettes were closer to the full meshes. The 600 m
oblique view at 720p lost overlap. Keep it optional while checking
motion and texture cost. The [filtered edge checks](07-city-scale-quality.md#filtered-edges-and-screen-rotation-d-1078)
cover depth captures, sky visibility and material filtering. All
three material variants exceeded the stronger two-sided comparison
near 53°. Keep the existing filter pending an independent reference.

[Directional foliage](07-city-scale-quality.md#directional-foliage-d-1079)
improved both still metrics against three fixed planes in all 18
views. One of nine turns had a higher peak error. Camera-facing
geometry used 220 triangles for 110 trees, with no change to the
shadow mesh. Keep the option separate until the reflected image,
high views and frame times have been checked on representative PCs.

The [shared caster and direct packing tests](07-city-scale-quality.md#shared-shadow-layers-and-direct-quad-generation-d-1082)
kept identical captures. Direct preparation helped larger batches.
The [single-sample reflection](07-city-scale-quality.md#single-sample-foliage-in-a-reflected-view-d-1083)
lost 44% of projected area at 600 m. Keep the current cutoff
until an alternative also protects nearer silhouettes and motion.

The [foliage budget](07-city-scale-quality.md#foliage-atlas-budgets-d-1088-to-d-1094)
fits four twelve-direction arrays in 1 MiB. Keep filtered 64-square
trees opt-in. The [finest level](07-city-scale-quality.md#isolating-the-finest-foliage-level-d-1095)
was invisible in three 720-line views but affected edges by up to
98 codes at 1440 lines when comparing full and reduced atlases.
Check projected size and actual frame pacing before choosing
hardware defaults. [Shifted lenses and water cuts](07-city-scale-quality.md#shifted-lenses-and-water-cuts-d-1096-to-d-1099)
now have separate controls for detail selection.

The [crossed limestone palette](07-city-scale-quality.md#stone-colour-and-the-half-block-stagger-d-1084-to-d-1087)
breaks up repeated columns. Individual walls can still show higher
local correlation. Keep the original assignments by default and
select the palette consistently across pieces and budgets.

The [mean slope control](07-city-scale-quality.md#mean-slope-and-texture-grants-d-1080)
favoured paired filtering on aggregate but 16 of 45 views lost
accuracy. Keep the native filter. The texture allocator matched
exhaustive selection for 170 settled budgets. Test visible changes
on individual materials as well as the worst demand per texel.

### Evidence and remaining work

| Area | Demonstrated | Decision |
| --- | --- | --- |
| Local presentation | The four [software crowd sessions](../knowledge/oracles/walking-crowd.md#recheck-after-the-regional-doorway-change) preserved the 512 decisions. One p95 exceeded 33.3 ms. T1 used 450 lines in 1,337 of 1,398 draws and T4 in 1,361 of 1,419. Both used SwiftShader. | First measure a common scene on the two hardware profiles. No hardware verdict follows from the software runs. |
| Shared play and persistence | The [paired route](../knowledge/oracles/paris-s6-evidence.md) has twelve passing checks on recorded subsets. A separate [dressed route](../knowledge/oracles/paris-s6-draw.md) returned from 58 stops with a changed bollard. Its software draw intervals reached 218.1 ms at p95. | Keep interaction, route continuity, sound and recovery checks in the comparison. |
| People | [Body support](../knowledge/algorithms/grounded-rise.md) and [deliberate observation](../knowledge/algorithms/deliberate-search.md) have independent controls. | Prioritize credible nearby motion in the common scene. Test cognition separately when a decision changes what a person should do. |
| Authoring | [Five briefs](14-experience-compiler.md#five-authoring-tests) produce seven executable readings out of ten. Timing alternatives can change what an observer learns. | Keep them as engine controls. Full historical reconstruction and new vocabulary can follow. |
| Scale | The [official footprint](07-city-scale-quality.md#q20--stream-and-persist-the-whole-of-paris) covers all 20 districts. Full geometry, distributed S7 travel and release qualification are open. | Expand once the cost of a repeatable, credible common scene is understood. |

The full scope of the [programme](07-city-scale-quality.md#delivery-order)
and the [six engine goals](../README.md#goals) remains in force.
The dated review below records the earlier order and assumptions.

## Review on 7 December 2026

7 December 2026. Planning recommendation, based on the working tree at `35fc9ff`, including the local November roadmap proposal and December Gaia study. This review covers the six project goals, the Paris engineering programme and the five proposed horizons. Measurements are the results recorded by their authors. This review added no runs or external reference measurements. [Project goals](../README.md#goals) · [Paris programme](07-city-scale-quality.md) · [Horizon proposal](10-road-to-the-bar.md) · [Decision log](decisions.md)

## What to deliver first

Keep the first public demonstration small enough that another person can judge it in a minute. Start above Bir-Hakeim, descend past a mapped building, approach the lower deck from the side, then replay the upper-deck landing. Show the approach in motion and let the visitor inspect a street-level detail. Display the chosen surface and arrival time in the engineering replay. A reviewer should be able to recognise the site, tell the two levels apart and see what the engine does while detail loads. This is the first demonstrable part of the proposed 2 × 2 km pilot. The complete S1 route, including the roof landing, still has its own acceptance gate. [S1 and its controls](07-city-scale-quality.md#qualification-scenes)

| Part of Osage | Evidence available today | Next decision the evidence supports |
|---|---|---|
| Playable engine | Kart has a playable loop, native and browser clients, a deterministic physics control and a repeatable frame bench. The cloud GPU workflow watches Kart rendering paths. | Keep Kart as the regression control. Give the Paris route its own result on the same revision and named machine. [Kart programme](04-kart-programme.md) · [Cloud bench triggers](../.github/workflows/cloud-bench.yml) |
| City geometry and streaming | The metric bridge fixture distinguishes both decks and the roof. The documented 1,000-approach experiment reports zero excursions over 4 cm after the contact change. The ordinary viewer and the paged replay load content differently. | Reuse the tested page and contact path in the visitor's route. Verify the imported bridge against independent elevation points and disclose which sources cover each surface. [Local paging results](07-city-scale-quality.md#qualification-of-local-district-pages) · [Viewer and replay limits](../knowledge/modules/ville-paris.md#limits) |
| Lighting and capture | Bistro supplies a fixed lighting control. Gaia supplies real held-out photographs, a textured mesh and a splat. Each answers a different question about a different place. | Keep the Bistro control. Compare representations in motion on the same mapped district with the same lighting, camera path and output resolution. [Lighting and image targets](07-city-scale-quality.md#targets-and-evidence) · [Gaia study](../research/13-aholo3d.md) |
| Shared world, trust and mixed reality | The SDK, identity and delegation flow, device bridge and region link exist. The TCP test places a gateway and one region apart. Q16 separately specifies two regions transferring authority. | Bring one world event into the pilot early. Have the native client, browser and authorised headless observer report its object ID, revision and outcome after reconnect. Keep the bridge on a simulated device for this demonstration. [Protocol](../spec/README.md) · [Region test](../crates/osage-server/tests/region_elsewhere.rs) · [Mixed-world design](02-mixed-worlds-and-devices.md) |
| Production of a city | The proposal estimates engineering effort and explicitly leaves city-wide art open. A footprint, a roof and a detailed street frontage take different work. | Deliver one dressed block twice. Record first build time, hours of manual repair and the pages rebuilt after one door changes. Use that result at Q19 before extrapolating to Paris. [Content programme](07-city-scale-quality.md#q19--dress-grenelle-and-passy-on-the-seine) · [Tools and art estimates](10-road-to-the-bar.md) |

## Where the schedule needs correction

1. **H0 depends on a later population test.** FND-4 in H0 requires G-2 on S3. G-2 specifies the G-5 population, whose visible crowd and traffic are an H2 deliverable. Close H0 on a versioned receipt and a synthetic overload that produces the expected counters. Close the performance claim on the populated scene in H2. Keep both results so a change in workload stays visible. [Horizons, FND-4, G-2 and G-5](10-road-to-the-bar.md)
2. **H1 needs work currently assigned to the remainder of M2.** H1 lists PHY-1 and PHY-2. PHY-1 requires Q10, and PHY-2 requires Q10 and Q11's acceptance gates. The H1 row explicitly takes Q06–Q09 from M2 and leaves its remainder to H2. Bring the fixed-step, support and cross-platform replay needed for H1 into its estimate. Keep full population promotion in H2. Record the prediction fallback if city replay diverges on a supported target. [H1–H2 and PHY tickets](10-road-to-the-bar.md) · [Q10–Q11](07-city-scale-quality.md#movement-people-and-vehicles)
3. **Startup and simulation need named, repeatable profiles.** The Q programme sets the region test on four dedicated vCPUs with 32 clients; G-2 uses eight reference cores and a higher population. Keep distinct profile IDs, population, tick rate and machine in the receipt. At T3, the proposed component budget leaves 0.2 ms in a 16.7 ms frame. Log internal and output resolution, p95, p99 and the worst frame for a cold and a warm traversal before committing to density. An RTX 3060 development result and an L4 reference result each keep their own row. [City targets](07-city-scale-quality.md#targets-and-evidence) · [Horizon budgets](10-road-to-the-bar.md#6-budgets-at-the-bar)
4. **The estimate mixes engineering, review capacity and external work.** The five rows sum to 411–656 person-weeks including 79–134 from the Q programme. The proposal assumes four staffed tracks and excludes city-wide art from H4; capture sessions and panels also need separate provision. ANM-7 is charged in H2 although scheduling starts in H0 and ANM-1 needs usable clips. Assign a reviewer and a deliverable to each active track. Re-estimate after the first mapped block, first browser join and first reproducible city frame profile. [Horizon estimates and order](10-road-to-the-bar.md#51-horizons)

## How Gaia changes the distant-city experiment

On 32 held-out 800 × 600 views at known camera poses, the mesh covered 61.2% of the frame on average. Brush scored 26.42 dB; the nearest training photograph scored 23.91 dB and a uniform colour scored 23.38 dB. The grey wall occupies much of the frame. A score can improve while a handle, a joint or a panel edge disappears. The GLB went through the Osage hologram baker; Brush rendered the splat in its own renderer. The study contains no independent façade survey. [Method, baselines and engine check](../research/13-aholo3d.md)

| Viewing task | Comparison to record | Decision |
|---|---|---|
| Walk alongside the façade | Same-size crops and a camera move past an opening, a vertical joint and an edge against the sky. Show the source photograph at its native detail. Check alignment and occlusion from more than one view. | Use measured or authored geometry for the walkable area. Accept a captured surface for close display only where named details remain identifiable. |
| Pass the building on approach | Replay the same oblique path with the proxy mesh, Osage hologram and splats. Save the transition frames, projected detail size, missing coverage and the visible shift at each switch. | Choose a switch distance per tier from the first repeatable visible defect. |
| Look over the district from 600 m | Compare each candidate inside Osage against the same full-detail district render. Report silhouette, regional and full-frame error, GPU time, resident bytes and transfer bytes. | Apply STR-3's existing T3 targets of 1.5 ms, 64 MiB and at least 30 dB to the full pilot. The Gaia photograph score uses a different reference and scale. |

Keep physical contact tied to independently checked surfaces throughout. A splat that passes the distant view earns that visual role. Where a candidate fails, retain the better measured representation for that tier. [STR-3](10-road-to-the-bar.md) · [Visual hierarchy and geometric error](07-city-scale-quality.md#q03--visual-levels-with-a-known-geometric-error)

## Recommended delivery order

| Order | Work and review owner to assign | What closes the milestone |
|---|---|---|
| 1. Reproducible baseline | Bench and client. Take the necessary subset of Q01, FND-2 and EVL-1. Give Kart, Bistro and Ville-Paris separate scene IDs. | Another reviewer can replay the same revision, inspect the route and identify the machine, content digest, cache state, resolution, frame percentiles and contact result. |
| 2. A recognisable mapped block | City tools, technical art and physics. Take a small part of Q02–Q05, STR-1 and TLS-1. Start with the bridge and one Grenelle building; keep the existing metric fixture as a control. | A side-by-side view shows recognisable details. Both deck IDs and a roof resolve to the surveyed or documented elevations within the agreed Q/STR tolerances. With a delayed visual page the player still lands on the intended surface. |
| 3. A shared visit | Network, SDK and browser. Take a narrow part of Q14, Q15 and Q17. Start once stable object IDs and the first cooked block exist. | Two people on different clients can join, see a door or bollard change, disconnect and return to the same authoritative state. Record cold/warm join times and bytes; repeat with the S5 link impairment. |
| 4. A district at load | Rendering, simulation, sound and art. Expand to the full S1 descent, S2 wet Alma route and S3 junction. Add animation, traffic, contact sounds and the distance comparison on those routes. | Publish per-tier timing and memory, matched clips in motion and population counts. Keep ordinary S3 and G-5 density as separate workloads. Verify two-region handoff under Q16 before expanding region count. |
| 5. Expansion decision | Maintainer and named track reviewers. Use Q19, Q20 and Q21 together with the EVL trials. | Scale only after the pilot supplies measured block production cost, stable authoritative handoff, restart recovery, agreed target hardware and a budget for city content. Assess advanced water, deformation, learned reconstruction and presentation features against their individual horizon gates. |

The proposed sequence brings forward only the client and content work needed to test a real visit. The remaining FND/EVL instrumentation, STR/RND quality work, PHY/ANM/LIF simulation, NET/WEB sharing, SND/UIX/CIN presentation and TLS production tickets retain their specific acceptance tests. The first maintainer decision is whether to prioritise the mapped, shared visit and who can review it. The choice of distant representation and the date for city-wide delivery can then follow observed results. [Full ticket inventory and pending decisions](10-road-to-the-bar.md)

### Pedestrian route evidence, 7 December 2026

Milestone 2 now has a 93.46 m walk from the lower deck to the Grenelle frontage, two matched photograph stops in a native camera replay, and a playable browser route using the same GLB. The browser test delayed the detailed visual until 79.53 m. All 3,399 fixed steps retained contact, and the trajectory matched the run with the visual available at startup. Removing the quay collision caused loss of support just beyond the bridge. [Reproduction and verification](../worlds/ville-paris/visit/export-block.md#walk-from-the-road-deck-to-the-quay)

Geographic acceptance remains open. At three reserved cross-sections the exposed roadway and upper surface were within 3.3 cm and 8 cm respectively of the sampled IGN surface. Beneath the metro the lower deck is 18–22 cm below six municipal ground marks. The roof at the drop point is 1.63 m above the LiDAR surface. A local cross-section constrained by the municipal marks and an independently checked roof would address these two discrepancies. [Independent height checks](../worlds/ville-paris/visit/route/independent_heights.py) · [Roof and route measurements](../worlds/ville-paris/visit/route/height_controls.py)

The follow-up checked a corrected road cross-section and a five-level roof on the same route. The covered-road discrepancy fell to 3 mm at the two marks reserved on the middle section. On 11 new roof windows the median absolute height error fell from 3.08 m to 0.06 m. A misplaced terrace boundary still produced a 12.64 m error. Keep the ground walk as the reference for the next shared-client trial. Qualifying free roof landings requires checking terrace boundaries and contacts away from flat interiors. [Method and results](../worlds/ville-paris/visit/export-block.md#bridge-cross-section-and-building-roof-checks)

## Native quality trials and hologram windows

22 December 2026. Shared rendering modules only. Controlled CPU
traces, with the original D-853 Rust controller captured before
editing. No measurements on an integrated or discrete GPU.

### When changing resolution helps

For each of 60 starting phases and 600 consecutive frames, take
14 double-duration frames followed by 46 on time. Compare all
36,000 intervals per rate and workload. The synthetic timing
source delivers all frames on time once the indicated rung is
reached. At a 60 Hz target with no relief the median says 60,
while actual throughput is 48.65 frames per second.

| First helpful rung | 30 Hz late, old → new | 60 Hz late, old → new | 120 Hz late, old → new |
| --- | ---: | ---: | ---: |
| 1 | 6,409 → 3,298 | 6,327 → 2,540 | 6,114 → 2,085 |
| 2 | 6,643 → 4,220 | 6,747 → 4,220 | 6,912 → 4,196 |
| 5 | 7,223 → 8,400 | 7,630 → 8,400 | 8,400 → 8,400 |
| Never | 8,400 → 8,400 | 8,400 → 8,400 | 8,400 → 8,400 |

With [rolling observations and reversible trials](../knowledge/techniques/frame-pacing.md)
the first reaction took 90–109 frames at 30 and 60 Hz and
139–170 at 120 Hz. D-853 did nothing for 38 phases out of 60
at each rate. When cuts did nothing the new controller returned
to full detail after at most two steps, while the old one could
reach rung ten at 30 Hz. This 600-frame check ends before the
64-second retry. A workload relieved only by removing shadows
can look identical to an insensitive workload until rung five.
The early exit costs late frames on that trace. Check GPU pass
costs before widening the search.

The first version of the probe took 3,820 late frames on the
60 Hz two-step trace but accepted false improvements for 19 of
40 phases of ten misses per forty frames. D-1114 trades speed
for a stronger comparison. With between four and fourteen misses
per cycle and periods of 19, 28, 40, 44, 52, 60, 67, 75, 90, 110
and 120, no phase went beyond two steps or retained a cut after
900 frames on unresponsive work.

The half-refresh cliff at rung one took nine changes in two
minutes at each rate after D-1116, versus 26–27 in the first
probe implementation. On 14, 12 and 10 misses per sixty at
rungs zero, one and two or cheaper, D-1117 gave 24, 25 and 27
changes in 300 seconds at the three rates, down from 28, 30 and
35. This misses the target of halving the changes. Costs include
48 more bytes per controller on this build, extra bit counts
and picture resizing. Run `cargo test -p osage-render pace::tests`.

### When the camera moves close and away

On a 15-view axis the former threshold stayed wide after a
5 → 15 approach. Widths three through five were affected.
[D-1113 and D-1115](../knowledge/algorithms/hologram-window.md)
let each axis shrink. A point sweep on the CPU found no missing
neighbours in 30,492 samples. In the actual Bevy slide and fill
systems the 21 × 5 grid went from 15 to 105 and back to 15
layers per map. A new small set took 45 submissions and the wide
one 315. A failed final write preserved the last published set.
Reversing the approach at another azimuth reused the drawn arrays.
The test substitutes acknowledgements for the render queue. It
does not measure GPU memory, frame time or visible transitions.

The wider set can still occupy the CPU cache after retreat.
Any eviction experiment should report the cost of the next
approach as well as the bytes retained. Run
`cargo test -p osage-hologram --lib`.

### Preparing the same views twice

D-1118 used a separate CPU copy of the Bevy integration fixture.
Use 105 distinct source identifiers with 64 × 16 RGBA for each
of the three maps. Clear the prepared cache first, then drive
15 → 105 → 15 → 105. After the third publication, keep the 15
drawn keys with either all, none or 42 other keys. Count insertions
during each update and acknowledge all queued writes across the
frame boundary. All three runs used four workers. The first
approach required 90 new triplets over 23 preparation rounds.

| Copies after retreat | Measured payload | Equivalent at 1024 × 256 | Triplets prepared again | Preparation rounds | Updates to display |
| --- | ---: | ---: | ---: | ---: | ---: |
| All 105 | 1,290,240 B | 315 MiB | 0 | 0 | 28 |
| Drawn 15 only | 184,320 B | 45 MiB | 90 | 23 | 50 |
| Drawn plus 42 | 700,416 B | 171 MiB | 48 | 12 | 39 |

The intermediate option keeps 42 of the 90 other keys because
each full-size triplet uses 3 MiB. It saves 45.7% of the copy
payload and costs 11 more updates on the second approach.
The last preparation round overlaps the first writes. All three
cases submit 315 writes when reopening the wide window. These
are copy lengths at reduction factor one, excluding the source
images, allocation overhead, queue and GPU memory. The key order
does not matter for a full revisit. Partial revisits, a change
of reduction factor and streaming substitutes require separate
checks. Retain the current production cache for now.

D-1119 removes redundant preparation when one source substitutes
for all 15 slots. Counting scheduled jobs in the same fixture,
the original first update started four jobs and submitted no
writes. The next four updates submitted 12, 12, 12 and 9 writes.
The new first update starts one job and submits the first 12
writes immediately. The same 45 writes complete one update sooner.
The complete-source counts in the table were unchanged. The
regression test failed before the change and passed afterwards.

### Foliage that would lose its last leaves

The [aggregate selector](../knowledge/algorithms/aggregate-thinning.md)
uses the same seed at 15% and 3%. A trunk plus 64 separate leaf
squares had 130 triangles. Seven leaves and the trunk survived
at 15%. At 3% the trunk's two triangles alone made the previous
selector accept a bare tree. With D-1120 the distant level reuses
the intermediate handle. This costs 14 additional triangles per
pass on this mesh and requires no new mesh allocation. The two
visibility ranges can still overlap during the fade.

Use the [grid fixture](../crates/osage-props/src/lod.rs) with square
side 0.05, with or without a separate 4 m square translated down
1 m. For 64, 100, 256, 400, 2,500 and 10,000 squares, compare
both levels before and after the change. Concatenate the f32
position bits and the indices as little-endian u32 values.
All 20 levels retaining foliage were byte-identical. The two
trunk-only results (64 and 100 at 3%) were rejected. For the two
corresponding leaf-only results, direct thinning already returned
no mesh. The scatter now preserves its previous level instead of
clustering the leaves. The fallback covers both levels when the
first selection has no small triangle. D-1121 excludes groups
of unused vertices at the same position from the count. Tests
also check that such a solid still qualifies for clustering.

These are deliberately small synthetic cases. The counts do not
establish how often the fallback is needed by existing assets or
how much of a tree is visible through a fade. Keep the seed and
distances fixed for a comparison of projected coverage in motion.

### Native checks with a fixed and an adaptive output

With Bevy's `govern` system in `Last` and the resolution plugin
enabled in a CPU fixture, run 600 frames, doubling one period in
ten. Use a fixed output of 1,280 × 720, T2 and a 60 Hz target.
The actual picture size changed from 1,088 × 612 to 979 × 551
at update 91, then 870 × 490 at 211 and back to 1,088 × 612
at 331. The image handle stayed the same. Without a target only
the initial size was observed. This counts main-world image
replacements and excludes GPU allocations and intermediate targets.

The native control used `cargo run --offline --release -p osage-kart-native -- --bench --headless --tier T2 --resolution 320x180 --frames 132`.
SwiftShader drew at 272 × 153 on the CPU. The camera path was
`d1211e0a72c6afaf`. Each run timed nine frames after three loading
frames and 120 warm-up frames.

| Revision | Mean (ms) | Median (ms) | p95 (ms) | Over 16.67 ms |
| --- | ---: | ---: | ---: | ---: |
| Before this series | 1,036.94 | 1,006.05 | 2,014.71 | 8/9 |
| Through D-1121 | 1,391.08 | 1,365.82 | 2,557.96 | 9/9 |

The last run was slower. Mean frame times in three intermediate
runs ranged from 1,016.90 to 1,297.76 ms. All four PNGs matched
the original bytes in each run, at frames 16, 49, 82 and 115.
The loader warned about unknown vertex attributes and an empty
mesh. This fixed-output control reported zero meshes with a
visibility range and zero placed levels. It checks for incidental
image changes. It provides no evidence of improved GPU pacing,
hologram transitions or foliage coverage.

### First arrival of procedural relief

The [stream](../crates/osage-procedural/web/surface-stream.mjs)
fades finer levels over a resident base. An initial 64 × 64 map
arrives without that fade. To isolate the normal change from a
flat preview, sample the [paired relief filter](../crates/osage-procedural/web/surface-relief.mjs)
at each texel centre with UV derivatives (1/64, 0) and (0, 1/64).
The paired offsets vanish at level zero. Bilinear half-texel taps
give the centred height differences between adjacent neighbours,
divided by twice the physical texel spacing. Wrap both axes. With
heights in metres, take the angle `atan(hypot(slopeU, slopeV))`
and report the 3,892nd smallest angle out of 4,096 per map.

For recipe version 1, rooms 1 through 16 and surfaces 0 and 1,
the median of those 32 p95 values was 4.70° for limestone
(range 4.28–4.94°), 0.54° for oak (0.50–0.58°) and 0.16° for
enamel (0.03–0.22°). Start a moving-camera check with limestone.
This CPU estimate excludes colour, roughness, lighting, oblique
views and shader compilation. The visibility of the transition
remains unmeasured. No material behaviour changed in this test.

The square UV footprint above is a controlled input. A front
view of a rectangular tile with square screen pixels has different
UV steps. A second CPU check projected the 5.2 m × 1.92 m tile
at 512 pixels across. Use room 127 plus the first rooms in 0–1023
nearest wear 0, 0.25, 0.5, 0.75 and 1, with surfaces 0, 1 and 99.
Sample 1,024 points starting at (0.5, 0.5), adding
(0.7548776662466927, 0.5698402909980532) modulo one. Use the
native filter model with bilinear level-zero reads, half a screen
pixel either side and the actual metric spacing. For each point
record its largest angle between consecutive normals. Sort each
tile and take entry 972 counting from one, then the largest of
the 18 values. The instant change gave 8.99° for limestone.
Six equal steps in slope gave 1.51°. This is a hypothetical
transition on stationary points. Moving highlights, simultaneous
colour changes and the time to complete six steps still need checks.

### Strata during a resolution change

The [ground shader](../crates/osage-render/src/ground.wesl) estimates
the footprint on the horizontal plane. A CPU experiment compared
that weight with separate weights based on the vertical step at
the two strata frequencies. For a 2.2 m spacing, a change from
1,088 × 612 to 870 × 490 and bilinear display at 1,280 × 720,
measure RMS change of the band signal before its material gain.
At 45° with 4 m per pixel along the contour and 0.2 m upslope,
RMS fell from 0.0886 to 0.0249. On a near vertical wall facing the
camera at 0.191 m per pixel it rose from 0.0051 to 0.0395.
Delaying the vertical filter by a factor of four preserved that
near wall, but on a wall at 1.1 m per pixel it increased RMS
error against an 8 × 8 box reference from 0.0636 to 0.0927.
Retain the shader while testing more orientations. Suppressing
the entire signal can give zero change and large reference error.

### First-map transitions in WebGL

D-1122 to D-1124. The [surface budget check](../knowledge/oracles/surface-budgets.md#metric-relief)
records the entry of a real 64² map from an 8² preview. Fix the
orthographic camera and grazing light. Show half a tile across a
192 × 108 buffer. In each step take each pixel's largest change
in any RGB channel on the 0–255 scale, then average the pixels.
The score is the largest of these means from admission through
six updates. This is a difference between rendered images, with
no perceptual weighting. The following ranges cover both filters
and both angles (0° and 55°) in Chromium with SwiftShader.

For room 127, surface 0, the immediate switch exposed all channels
at once. Introducing only the gradient left much of the enamel
change. A linear sweep starting three levels down worked best
for wood and enamel, but was less effective on limestone. The
quadratic rule from level two minimised the worst mean over these
twelve views. The strongest direct competitor on that aggregate
was a cubic sweep from level three, with a worst mean of 3.524.

| Finish | Immediate | Height only | Linear mip from 3 | Quadratic mip from 2 with height |
| --- | ---: | ---: | ---: | ---: |
| Limestone | 12.329–13.153 | 4.534–4.766 | 5.997–6.492 | 2.959–3.344 |
| Oak | 2.880–3.129 | 2.639–2.975 | 1.043–1.051 | 1.147–1.301 |
| Enamel | 5.073–5.430 | 5.073–5.438 | 1.309–1.442 | 2.353–2.826 |

To repeat the exploratory alternatives in the [entry check](../crates/osage-procedural/web/check-surface-entry.mjs),
hold the base allocation fixed. At update i from 0 to 6 set
the minimum level to `start*(1-i/6)^power`. Use the default
minimum at zero. Multiply height by i/6 for the height trials,
or leave it at full strength for the mip-only trial. Read back
the active binding and floor before each draw. Screened starting
levels 1, 2, 3 and 6 for linear, 1 through 4 for quadratic, and
3 for cubic. The candidate uses the existing sampled height,
trilinear reconstruction and shader variant.

The independent room 431, surface 9 gave the following results.
The last column reports the worst individual channel change in
each view, including the first swap.

| Finish | Immediate | Entry enabled | Peak channel, immediate → enabled |
| --- | ---: | ---: | ---: |
| Limestone | 11.660–12.552 | 2.723–3.017 | 57–60 → 14–17 |
| Oak | 2.712–2.858 | 1.044–1.155 | 27–28 → 8 |
| Enamel | 2.185–2.299 | 1.213–1.249 | 21–23 → 8–9 |

All 24 settled views equalled the independent fixed bake byte
for byte. At fixed colour and roughness the largest slope-only
step on limestone was 18.9–19.2% of the immediate change.
The packed chain cost 21,844 bytes plus 200 for the preview.
The program count stayed constant through the steps. Each
display used one draw. The reference bake is allocated separately
after the measured sequence. These fixed views cannot establish
a benefit to frame pacing.

The automatic detailed bank consumes the option. The fixed and
light paths preserve immediate entry. The 1080p run first drew
64², then replaced it with 128² during entry. Its first recorded
floors after admission were 1.39, 0.89 and 1.50, the last on the
larger chain. The shifted range corresponds to a minimum of 0.50
on the previous chain. Both profiles matched fixed images at
the far, near and return poses. The pool still uploads one plane
per update. Entry can add up to six reflection refreshes. The
ordinary growth mechanism and the new transition both select
unit zero explicitly after a cached binding on another unit
exposed a wrong-texture write. The repeated D-1123 trials with
checked bindings matched all the exploratory scores.

### Depth views during a resolution increase

D-1125 and D-1126. In the [S6 depth check](../knowledge/algorithms/depth-views.md#oracle)
fix the eye at each station and use heading 38 in the D-830
recording. Start a fresh page for each case. Settle the depth
views at 540 lines, then enlarge the buffer without moving the
eye or changing the field of view. Compare the original fallback
to full meshes against keeping smaller captures that pass the
oriented square test. Both runs use Chromium with SwiftShader.

Count all submitted triangles in the main view and the offscreen
refresh, from the first draw at the new size through the first
draw with no refresh. The first draw was the peak in each case.
Compare each image to full geometry at the destination size.
Count a pixel once per frame if any RGB channel differs by more
than 16 levels on a 0–255 scale. Each pair shows the fallback
followed by reuse.

| Station / lines | Refreshes | Peak triangles | Total triangles | Worst frame, pixels | Sum of pixel counts |
| --- | ---: | ---: | ---: | ---: | ---: |
| 37 / 1080 | 7 | 232,759 → 172,336 | 1,298,122 → 996,007 | 3,457 → 3,675 | 21,934 → 26,318 |
| 37 / 1440 | 5 | 313,323 → 252,900 | 1,577,821 → 1,396,552 | 1,723 → 1,864 | 7,605 → 10,568 |
| 32 / 1080 | 4 | 293,182 → 232,759 | 1,264,498 → 1,143,652 | 1,777 → 1,873 | 7,943 → 9,108 |
| 27 / 1080 | 6 | 275,008 → 174,303 | 1,502,093 → 1,199,978 | 2,183 → 2,620 | 8,026 → 16,770 |

At station 37 and 1080 lines the sphere test saved no triangles.
The tighter square cut the peak by 25.96%, meeting the 25% goal.
Across the four runs all full-geometry controls, starting and
settled image hashes, refresh counts per frame and nominal target
bytes matched between the two methods. Alpha matched full geometry.
Each draw took at most one capture. Keeping the coarser view raised
the worst colour count everywhere. At station 27 it more than
doubled the cumulative count. The settled images still have the
ordinary depth-view error against geometry.

Leave `reuseOnResize` off by default. Both opt-in bridge image
modes exercise it. The derivative bounds texel spacing on the
capture plane. It does not bound disocclusion, off-axis parallax
or errors on a moving silhouette. A lateral step during a resize
remains to be measured. No hardware frame-time gain follows from
these CPU triangle and image comparisons.

### Mirror ranges and control images

D-1127. Two failures reproduced in the [reflection selector](../knowledge/algorithms/reflection-detail.md#oracle)
before checking the draw range per mirror update. A mesh could
show triangles outside the requested range after preparation or
when the range changed while the worker was running. All nine
selector tests passed with the range check and fresh entry after
ineligibility. Only a whole source range can use the simplified
list. Partial draws retain the original index, including its cost.

On the D-830 recording all 18 full-range views at 720, 1080
and 1440 lines matched the D-1098 run. Reference and selected
image hashes, colour errors, index bytes and mirror triangle
counts were identical. The 33 paired draws retained matching
direct counts. At station 37 in sunlight the mirror submitted
225,080 triangles with selection and 377,582 with the original
list. The near approach at station 18 used 154,050 in both cases.

### Native image control after the WebGL changes

The same [headless T2 test](#native-checks-with-a-fixed-and-an-adaptive-output)
ran on SwiftShader with the same executable before D-1122 and
after the browser changes. All four PNGs matched byte for byte
and the path remained `d1211e0a72c6afaf`. The two nine-frame
samples both missed 16.67 ms on every frame. Mean, median and
p95 in milliseconds were 1,391.08 / 1,365.82 / 2,557.96 before
and 2,543.65 / 2,276.01 / 4,401.12 after. The second sample
overlapped the browser running its own software renderer.
The loader reported the same unknown glTF attributes and an
empty mesh. These times reflect an uncontrolled CPU workload.
The native executable does not run the changed WebGL modules.
Its images only check the native control. Hardware timing and
the moving-camera resize test remain open.

### Camera and lighting changes under load

D-1128 to D-1134. Run
`cargo test --offline -p osage-render pace::tests`.
The [native pacing tests](../knowledge/techniques/frame-pacing.md)
use real Bevy components, schedules and deferred commands. They
change the picture budget while leaving the world clock alone.
One uses a manual clock to exercise the governor. The others set
the rung to isolate each transition.

On rung 3 a camera created after Update could acquire effects
while an earlier camera had already surrendered them. Count
ambient occlusion, contact shadows, motion blur and bloom after
tier setup. The late camera went from 0, 1, 4, 4, 2 active
components to zero in each of T1, T2, T3, T4 raster and T4
traced. Recovery restored the tier's selection. Replacing a
setting while suppressed or on return preserved the newer value.
A camera that left the managed set got its effects back.

Two cameras followed the path 0 → 1 → 2 → 3 → 2 → 3 → 2 → 1 → 0.
The clock supplied 45 Hz on expensive rungs until the first
recovery failed and 60 Hz on the reduced rung and after that
rollback. On the first 60 Hz recovery frame, the four-sample
blur's shutter fraction was previously 0.375. It now uses 0.5
at 60 Hz and 0.375 at 45 Hz on both cameras whenever active.

- With the atmosphere suspended a replacement sun previously
  remained at 130,000 lux. It now uses the 100,000 lux limit.
  Recovery restores the last intensity and respects a dimmer edit.
  Removing the last managed atmosphere releases the temporary
  haze, clear colour and sun limit. An existing fog or a new fog
  component supplied by the scene stays with the scene.
- The prepared panorama test changed the scale from 1,000 to
  2,000 during a cut. The old map and the lower-tier ambient
  control could remain at 1,000. The new camera and the old one
  now use the current light. T2 retains its own constant light.
  The test uses prepared handles and metadata without a photo.
- A clear sky with two map assets stayed at two through suspension
  and an unchanged return. A change of ground colour during
  suspension used to leave the old pair in place. The first
  return now produces one fresh pair, for four assets in the test
  before collection. It does not rebuild every suspended frame.

The following CPU check isolates the effect system before and
after D-1128. An optimised local harness used the two system
bodies with the same Bevy 0.20.1 libraries. Each camera began
with all four components. One cycle ran rungs 3, 3, 2, 2,
including command application. Each of eight alternating-order
runs discarded 400 cycles and measured 4,000. Values are the
medians of the eight run percentiles in nanoseconds per system
invocation across all cameras.

| Cameras | Phase | p50 before → after | p95 before → after |
|---:|---|---:|---:|
| 1 | Cut | 183 → 184 | 199.5 → 202 |
| 1 | Held | 44 → 40.5 | 45.5 → 60.5 |
| 1 | Restore | 374.5 → 325 | 404.5 → 358 |
| 1 | Full | 44 → 38 | 47.5 → 40 |
| 16 | Cut | 2,634.5 → 2,740.5 | 2,808.5 → 2,841 |
| 16 | Held | 91.5 → 57 | 120.5 → 70.5 |
| 16 | Restore | 5,765.5 → 5,013 | 5,971.5 → 5,197.5 |
| 16 | Full | 94 → 40.5 | 124 → 43 |

The 16-camera cut cost about 4% more at p50. Restoration cost
about 13% less. The single-camera held p95 rose and small
differences are sensitive to noise. The harness excludes the
scheduler, change-tracker clearing, post-processing observer,
other systems, extraction and drawing. The component checks
establish which settings survive. Equal substitute values cannot
signal a new owner. A write after the relevant system can take
another update to see.

### Native camera target at admission

D-1135. Run `cargo test --offline -p osage-render resolution::tests`.
The [resolution plugin](../knowledge/techniques/resolution-and-upscaling.md)
uses a virtual primary window and the Bevy 0.20.1 camera system
in these tests. No display or GPU is involved.

| First camera check | Before | After |
|---|---|---|
| T1, 90%, camera spawned in Update | 2560×1440 | 1152×648 |
| T1, 90%, marker added to an existing camera | 2560×1440 | 1152×648 |
| T1, scale reduced from 90% to 80% | 1152×648 | 1024×576 |
| Interface | 2560×1440 | 2560×1440 |

The two first checks reported a target with 4.94 times the
requested pixel count. These are computed dimensions. They
cannot establish how many fragments the GPU shaded.

A first version aimed cameras in both PostStartup and PostUpdate.
Three further failures exposed an early host override, a marker
that preceded the camera and a switch to an existing 600×400
image. An observer now handles additions and one startup pass
covers cameras that predate the picture. The projection refresh
reacts to target edits and resizes. The tests also check the
return to 1152×648 under one image handle, the 900×630 lens
aspect for a 1000×700 output, two application-defined half-height
viewports and a quiet frame after the asset event has arrived.
Bevy can still recompute the projection on the next asset event.
The test does not cover viewport layout chosen by a world.

### Shadow and material recovery

D-1136 to D-1138. The [lighting tests](../knowledge/techniques/sun-shadows.md)
and [material tests](../knowledge/techniques/ground-variation.md)
run with `cargo test --offline -p osage-render pace::tests`.

With maps disabled, removing the sun marker previously stranded
a disabled light and replacing the light could force maps on for
its successor. The cut now follows tier setup and checks the
current component when the command applies. A release restores
the old switch. A replacement keeps its own. Two further checks
failed before D-1138. A sun inserted between tier setup and the
cut acquired raster maps on recovery even under traced lighting.
A replacement queued before the cut inherited a flag from its
predecessor. Both stay off after the correction. A steady held
frame leaves the light's change tick alone.

At rung 8 a fresh standard normal map used to be overwritten
on recovery. A ground material retained its normal map at that
rung. The tests now check four texture slots in both families.
A change during a cut can update one channel while preserving
the other three. An edit arriving on recovery takes precedence.
Reusing a removed ID during suppression or on the return frame
does not transfer the old handles. The old image can be collected
during suppression. A late ground material retained its colour
grain, rock grain and variation vector through two cuts and two
recoveries, with exactly four modification events.

A local comparison ran the old and new texture systems with
the same Bevy 0.20.1 asset queues. Each run held 1,024 standard
materials alive and varied how many had a normal map. The sequence
was two updates at rung 7, four at rung 8 and four at rung 7.
A separate reader counted Modified messages once each, including
the update following each write. The number of active normal
maps was checked on every update.

| Initially detailed | Cut before | Cut after | Recovery in both |
|---:|---:|---:|---:|
| 0 | 1,024 | 0 | 0 |
| 64 | 1,024 | 64 | 64 |
| 512 | 1,024 | 512 | 512 |
| 1,024 | 1,024 | 1,024 | 1,024 |

The sparse case avoids 960 notifications on entry. With all
materials detailed there is no reduction. Steady frames added
none after the queued notification. The first cut still inspects
every material, and an ordered map now stores the details of
affected assets. The message count measures change notifications.
It gives no estimate of frame time, shader compilation, texture
memory or draw calls.

The next visual check needs both forward and deferred rendering.
Use the same oblique light and locked camera over flat and steep
ground at rungs 7 and 8, both at 70% scale. Hold the grain,
exposure and weather fixed. Check the positions of the pattern
and the strength of the highlights. Bevy multiplies the metallic
factor by a [texture channel](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_pbr/src/render/pbr_fragment.wesl)
when a map is present. Losing a dark mask can expose a high factor.
The handle checks cannot settle the appearance of such a surface.

### Fixed native control through D-1138

22 December 2026. Same headless SwiftShader device, T2 preset,
320×180 output, 272×153 scene and path `d1211e0a72c6afaf`.
The control uses a fixed budget. It does not force any of the
adaptive transitions tested above.

```sh
VK_DRIVER_FILES=/usr/lib/chromium/vk_swiftshader_icd.json WGPU_BACKEND=vulkan \
  cargo run --offline --release -p osage-kart-native -- \
  --bench --headless --tier T2 --resolution 320x180 --frames 132 --out "$OUT"
```

All four PNGs at frames 16, 49, 82 and 115 matched the initial
control byte for byte in all five further runs. The timing window
contained nine frames after loading and 120 warm-up frames.

| Revision | Mean ms | p50 ms | p95 ms | Frames over 16.67 ms |
|---|---:|---:|---:|---:|
| Before D-1128 | 1,019.13 | 991.14 | 2,207.74 | 8/9 |
| Through D-1134 | 1,484.59 | 1,390.95 | 2,730.74 | 9/9 |
| First D-1135 implementation | 1,030.95 | 997.56 | 2,156.60 | 8/9 |
| Through D-1135 | 1,435.42 | 1,352.69 | 2,644.30 | 9/9 |
| Through D-1137 | 1,324.73 | 1,287.23 | 1,506.34 | 9/9 |
| Through D-1138 | 1,439.38 | 1,365.92 | 2,944.75 | 8/9 |

The final sample was slower and overlapped workspace compilation
and tests on the same CPU. With nine samples, p95 corresponds to
the largest value. The loader still reported unknown COLOR_1,
COLOR_2 and TEXCOORD_2 through TEXCOORD_4 attributes and one
empty mesh. These software runs check image stability. Performance
on modest and powerful GPUs remains unmeasured here.

### Surface and depth checks for the next rendering comparison

The [surface pyramid](../knowledge/algorithms/surface-pyramid.md)
was exercised at 64 → 128 → 256 → 512 → 256 → 128 → 64 pixels.
For each version 1 limestone, oak and enamel recipe, use room
keys 0, 37921 and 4294967295, surface 19. Compare every shared
level and every available single refinement against the matching
level built with the full pyramid. Across 63 requests all 576
level comparisons matched in colour, height and roughness
(68,419,458 bytes). Changing the surface to 20 kept room warmth
and wear but changed the base colour tile in all nine controls.

A repeatable texture can still have a false edge. At 512²
compare the signed height step near limestone joints with direct
recipe samples at the same cell centres, pitch 2. Use room and
surface pairs (127, 0), (22, 99), (4021, 7), (0, 19), (37921, 19)
and (4294967295, 19). For both sides of each vertical joint
compare offsets 5 and 7 with 9 and 11 inside each stone, at odd
offsets 33 through 95 along the course. For horizontal joints
compare offsets 13 and 15 with 17 and 19 at odd offsets 33
through 63 along the stone. Positions are in the recipe's 1024
units. The mean excess near-minus-far step was +9.51 to +11.28
height codes vertically and −11.85 to −10.84 horizontally.
These are 8-bit height values. The control isolates the effect
of progressive generation. It does not establish a physical
target for a bevel. Check corners and version compatibility
before changing the recipe.

For [depth views](../knowledge/algorithms/depth-views.md), use
the three-box test fixture with two captures at 720 lines, then
translate the eye on X and raise the height to 1440. On the first
frame the optional reuse path drew three proxies through 2.1 m
of translation, two at 2.2 m and one from 2.3 m through 6 m in
the sampled cases. With reuse off it drew one. All cases reached
three proxies and five cumulative captures on the third high
resolution frame. No frame refreshed more than one view. This
checks the selection rule. Colour and newly exposed surfaces
still need an image comparison before enabling reuse by default.

## Shared rendering modules on a fixed view, 22 December 2026

### Reproduction

Run the [browser rendering checks](../knowledge/oracles/render-modules.md)
from the root. The following measurements use Node 26.12.0,
Chromium 155.0.8059.84, Three r187 and SwiftShader. Each browser
case owns a new WebGL 2 context. The tests use small synthetic
charts to isolate effects. They do not predict frame time on a
particular graphics card.

```sh
node --test --test-concurrency=2 crates/osage-procedural/web/*.test.mjs crates/osage-hologram/web/*.test.mjs worlds/ville-paris/visit/route/check-river-masonry.mjs worlds/ville-paris/visit/route/check-bridge-trees.mjs
node crates/osage-procedural/web/bench-surface-bevel.mjs --time
node tools/check-render-modules.mjs
```

### D-1139, D-1140 and D-1144 — From stone heights to shaded pixels

The [six-key profile](#surface-and-depth-checks-for-the-next-rendering-comparison)
now compares the original limestone with the optional
[area-filtered bevel](../knowledge/algorithms/surface-pyramid.md#filtered-limestone-bevel).
Against a common reference of direct original 512² samples, the
largest absolute excess joint step went from 11.848 to 0.617
height codes. Height RMS across the six keys ranged from
8.975–9.090 before and 4.665–4.754 after. Physical slope error
fell from 0.0676–0.0686 to 0.0555–0.0558. Direct samples of the
new recipe give 4.583–4.660 height RMS. For 420 combinations
of pitch, position and local edge width the integrated bevel
agreed with independent 128 × 128 midpoint sampling to 0.0002.
Its four-child mean agreed to 1e−12 before rounding.

For room 127, surface 0, project one period onto 512² pixels.
Hold colour and roughness identical across versions for each
size. Use version 1 at full size with direct height as the
common reference. Entries are per-channel RMS in byte codes.
The ranges combine opposite light directions.

| Resident width | Normal v1 → v2 | Lit along X, v1 → v2 | Lit along Y, v1 → v2 |
|---:|---:|---:|---:|
| 64 | 18.87 → 18.55 | 17.44 → 17.41–17.42 | 29.12 → 28.86–28.87 |
| 128 | 15.70 → 15.59 | 14.14 → 14.15 | 22.65–22.68 → 22.66–22.68 |
| 256 | 10.46 → 10.03 | 9.22–9.23 → 9.14 | 12.50–12.59 → 12.22–12.31 |
| 512 | 4.82 → 3.96 | 2.14 → 1.91 | 5.08–5.10 → 3.93–3.94 |

At 128 all four lit errors grew by 0.006–0.012 against the
finest chart. With a 4 × 4 box average of direct heights and
the same 128² colour and roughness, normal error fell from
2.51 to 1.54 and all four lit errors fell, from about 0.99
to 0.72 along X and 2.60 to 1.51–1.52 along Y. The choice of
reference matters. These results cover one frontal chart.
Version 2 is explicit and limited to limestone. No authored
finish has changed version.

Skip zero-weight grain and pores on coarse levels. Compare
complete mip chains for both versions, all six keys and four
sizes before and after the shortcut. All 48 digests matched.
To reduce clock and load bias, load two copies of the JS
modules in separate directories in the same process, differing
only in these two branches. Alternate A/B and B/A for 24 pairs
per cell after five warm-ups. Use the same key as the chart.
The percentages below are medians of the paired elapsed time
changes. The last two columns come from the separate repeatable
`--time` run on the resulting code.

| Size | Nominal bytes | v1 shortcut | v2 shortcut | v1 p50 / p95 ms | v2 p50 / p95 ms |
|---:|---:|---:|---:|---:|---:|
| 64 | 32,766 | −12.9% | −15.5% | 1.74 / 2.71 | 1.75 / 2.96 |
| 128 | 131,070 | −11.1% | −12.9% | 4.72 / 5.13 | 4.78 / 5.06 |
| 256 | 524,286 | −10.4% | −12.8% | 15.74 / 16.33 | 15.97 / 17.11 |
| 512 | 2,097,150 | −2.4% | −3.7% | 66.30 / 68.68 | 67.48 / 74.76 |

The paired run had 19–24 faster samples out of 24. At 512 the
last octave still uses all three noises. Its improvement comes
from earlier levels and can be small compared with timing noise.
Worker creation, waiting and GPU upload are outside these CPU
measurements. The new bevel itself still costs extra work.

### D-1141 through D-1143, D-1145 and D-1147 — Coverage, lighting and motion

Use a view one quarter of the way between two adjacent foliage
layers at an opacity of 140/255. On the four-sample target the
standalone card contributed 128/255 on the blue witness channel.
An opaque prefix with output premultiplication left enabled on
its clone reduced that to 70/255. Unused subtractive equations
also changed the background alpha. After isolating both states,
the two prefixed cases matched standalone coverage. The worst
red or green residual on all 64 frames was 0.558 byte codes
or less. Across 400 orientation frames the 7,200 opaque checks
remained within 0.501. Throwing during external detachment can
also interrupt normal shadow layer restoration. The next
activation now restores the original and declines that request.

In the depth test, enabling the green light used to leave a
red pixel at (207, 0, 0). After matching the light selection,
parenting the same green lamp to the red one produced
(207, 255, 0) through duplicate illumination. After excluding
cloned descendants, all five centre pixels matched the full
geometry. For masks 1, 3, 7, 2 and 1 the cumulative counts were
1, 2, 2, 3 and 4 captures. Changing an unrelated layer costs no
capture. Changes to the lights still require invalidation.

During a 720 to 1440 change, the three-box control captured
sources in order 2,0,1 at 2.1 m, 0,2,1 at 2.2 m and 0,1,2 at
2.3 m with reuse enabled. A separate colour test moved the
camera past a red occluder at 100 units from the object's
centre. Another object took the one capture slot. In the
128 × 32 crop the default geometry fallback exactly matched
the control on all four resize frames. In both modes the
newly refreshed images matched each other. The RMS values
below are against geometry, in linear RGB.

| Lateral motion | Kept 128² | Resize RMS with reuse | Fresh 256² RMS | Missed blue pixels, resize / fresh | Wrong depth at those reference pixels, resize / fresh |
|---:|:---:|---:|---:|---:|---:|
| 0 | yes | 0.0511 | 0.0018 | 0 / 0 | 0 / 0 |
| 0.8 | yes | 0.0851 | 0.0513 | 32 / 32 | 32 / 0 |
| 1.5 | yes | 0.1058 | 0.0479 | 32 / 0 | 32 / 0 |
| 1.61 | no | 0 | 0.0297 | 0 / 0 | 0 / 0 |

At 0.8 even the refreshed image missed the quarter-intensity
colour threshold. At 1.5 the held image incorrectly hid the
white depth probe over the entire newly exposed column.
The density test cannot detect a missing surface. Keep
`reuseOnResize` off by default.

### D-1146 — Changing internal width on a stationary line pattern

Compare 65% to 80% internal resolution. The line pitch is
13.0625 units in a horizontal span of 1920. Use a single scanline
with exact coverage before reconstruction on each grid. RMS
compares with full-resolution display values. Rise and drop
are the largest changes of individual peak values from 65%
to 80%. The signs reverse on the return. Area is in line widths.

| Display width | Filter | RMS at 65% / 80% | Weakest peak at 65% / 80% | Max rise / drop | Max area change |
|---:|---|---:|---:|---:|---:|
| 1920 | Linear | .126 / .102 | .322 / .400 | .392 / .224 | .133 |
| 1920 | Bounded cubic | .120 / .095 | .329 / .400 | .443 / .239 | .102 |
| 1920 | Adaptive Hermite | .118 / .094 | .325 / .400 | .439 / .239 | .043 |
| 3840 | Linear | .086 / .064 | .647 / .753 | .302 / .157 | .094 |
| 3840 | Bounded cubic | .074 / .050 | .651 / .800 | .345 / .188 | .049 |
| 3840 | Adaptive Hermite | .073 / .048 | .651 / .800 | .341 / .176 | .033 |

All methods returned identical bytes at 65%. Adaptive Hermite
had the lowest RMS and smallest area change here. Bilinear
had smaller peak changes. Vertical lines with ideal input
coverage leave obliques, moving geometry and device cost open.
Keep the existing selection.

### D-1148 — Worker time near the 128² to 256² boundary

The optional `holdRefinements` setting keeps a CPU job or its
packet through a short dip, without claiming a texture grant.
With a finite 436,904-byte packed pool, start at 128² and
deliver after the fourth update. Run ten cycles of two requests
at 112 pixels followed by four at 110. Without the option,
ten jobs started and none published. With the option one job
started. The first 256² chain appeared on update seven. Its
349,524-byte upload overlapped 87,380 resident bytes. With
24 low requests instead of four, all ten jobs expired without
a speculative upload. They can still consume CPU and return
a packet. A half-uploaded two-channel pair follows the existing
discard policy.

A competing visible base arriving just as the first surface
regains its grant must precede that refinement. A first
implementation missed this case. Rechecking rank at that point
preserves the original order, for both early and late packets.
The two-finish test peaks at 458,748 bytes. This uses a simulated
four-update worker, with no machine-specific latency estimate.

### Native control for this web-only series

Run `cargo run --offline --release -p osage-kart-native -- --bench --headless --tier T2 --resolution 320x180 --frames 132`
with separate output directories and the local SwiftShader Vulkan
driver. Both runs drew at 272 × 153. The release executable,
camera path `d1211e0a72c6afaf` and four PNG files matched.
`tools/attest-bench.py --compare-frames` reported `frames_match`
true and no reasons. The nine timed frames had mean / p50 / p95
of 1326.78 / 1470.18 / 3288.86 ms before and
1499.78 / 1451.98 / 2662.04 ms after. Nine and eight frames
respectively exceeded 16.7 ms. The same unknown glTF attributes
and empty mesh warning remain. This is a software image control.
The native executable does not run the browser modules.

## Detail during resolution recovery, 22 December 2026

Use the same software versions and module tests as the preceding
series. All rendering changes in this section are in the shared
web modules. The crossing supplies a repeatable camera and objects.

### D-1149, D-1152, D-1153 and D-1155 — Repeated geometry

The [resize check](../knowledge/oracles/viaduct-motion.md#resolution-recovery)
uses 78 columns, the S6 manifest starting `788e24d33de9`
and receipt starting `831faad802b2`. The two configurations
combine different output grids and different selection rules.
Light uses 1280 × 720, the horizontal mean and 1.15 pixels.
Full uses 1920 × 1080, the radial estimate and one pixel.
Compare within each configuration. The actual view remains
stationary during each sequence. The camera moves only between
the 21 independent selector surveys. The most reversals on the
first return occur first at step 5 in both cases. Render all
variants at that position, with a fixed 640 × 360 reflection.

On the first 80% → 65% → 80% excursion the ordinary band
changed a submitted profile on return 13 times across 11
positions in light and 18 times across 14 positions in full.
A 25% band eliminated these reversals by retaining the coarser
choice. The one-draw hold avoided both changes. At step 5,
compare the returned image to the initial 80% image. Count
pixels differing by more than 16 in any RGB channel.

| Exit and entry rule | Light | Full | Light after two low draws | Full after two low draws |
| --- | ---: | ---: | ---: | ---: |
| 15% retention | 34 | 41 | 34 | 41 |
| 25% retention | 99 | 98 | 99 | 98 |
| 15% and one-draw hold | 0 | 0 | 34 | 41 |
| Hold and density recovery | 0 | 0 | 0 | 0 |

All zero returns in this table also had zero peak error.
For the combined option every placement matched a fresh
camera on each increase and the corresponding RGB images at
step 5 matched. For the next comparison use **all-fine geometry
at each internal size** as the image reference. Report column
triangles and counts over the same 16-code threshold.

| Profile and draw | Ordinary triangles | Combined triangles | Ordinary pixels | Combined pixels |
| --- | ---: | ---: | ---: | ---: |
| Light, first 65% after 80% | 27,148 | 31,596 | 404 | 346 |
| Full, first 65% after 80% | 31,596 | 34,236 | 650 | 611 |
| Light, first 65% after 100% | 27,148 | 33,356 | 404 | 343 |
| Full, first 65% after 100% | 31,596 | 42,252 | 650 | 572 |
| Light, second 65% | 27,148 | 27,148 | 404 | 404 |
| Full, second 65% | 31,596 | 31,596 | 650 | 650 |
| Light, return to 100% | 32,476 | 33,356 | 626 | 618 |
| Full, return to 100% | 37,804 | 42,252 | 1,090 | 1,047 |

Draw counts stayed at 122 main and 121 reflected calls.
No column changed submission status in either rendered view.
The mirror preserved all its selections. At 65% after 80%,
the delayed simplification changes 58 and 60 pixels over 16 on
the second reduced draw. Returning from sustained 65% to 100%
raises the switch total across the survey from 61 to 100 and
from 91 to 149. Two successive low draws can cause repeated
changes even on approach. The tests reproduce this limit
with perspective and orthographic cameras. Unequal tiles of
the same view no longer trigger recovery. The optional rules
have no measured frame-time advantage. Keep both disabled by
default.

### D-1150 — Recipe work and parent validation

Compare with the pre-change web files using the [paired
recipe check](../knowledge/oracles/surface-budgets.md). All
six keys per finish matched at all four sizes, including
wrapped fractional samples, incremental refinement and both
packed strides. Skip zero-weight oak fibre and enamel fleck
samples at 64² and 128². This removes four lattice evaluations
per affected texel. A separate trial also evaluated just the
contributing row of the oak depth term. It preserved bytes but
showed no clear additional speedup, so keep the original
two-dimensional depth expression.

One Node run with affinity to two logical CPUs, twelve warm-up
and 24 measured pairs per row gave the following complete bake
times in milliseconds. Use these as local observations.

| Material | Size | Original median / p95 | Guarded median / p95 | Median paired change |
| --- | ---: | ---: | ---: | ---: |
| Oak | 64 | 4.34 / 5.56 | 4.21 / 5.24 | −3.99% |
| Oak | 128 | 14.51 / 15.74 | 13.72 / 15.29 | −6.06% |
| Oak | 256 | 58.98 / 69.47 | 58.95 / 67.76 | −0.15% |
| Oak | 512 | 218.88 / 235.39 | 219.96 / 231.86 | +0.78% |
| Enamel | 64 | 4.09 / 4.72 | 4.00 / 4.11 | −2.44% |
| Enamel | 128 | 11.63 / 11.91 | 11.09 / 11.42 | −4.33% |
| Enamel | 256 | 44.17 / 46.54 | 43.89 / 46.85 | −0.88% |
| Enamel | 512 | 177.90 / 188.34 | 177.24 / 186.88 | −0.28% |

With input order reversed, the original 128² bakes took 5.05%
and 5.08% longer by paired median. Two copies of the original
alone differed by up to 3.00% across the matrix. At 512² the
oak differences in both directions slightly favoured the
original and lay inside the control variation. No reliable
speed gain is established at that size.

Reject non-byte storage even with exactly the expected element
count. In one regression a 16-bit parent could specify 300
for an 8-bit channel, making exact child means impossible.
Test offset and foreign-realm byte arrays, detached buffers,
a misleading type tag and invalid worker results. The recipe
identity remains the caller's responsibility.

### D-1151 — Oblique lines during a resolution change

Run `node tools/check-render-modules.mjs oblique`. The
[strip comparison](../knowledge/oracles/render-modules.md#oblique-scale-and-motion)
uses separate greyscale inputs for three slopes, 17 horizontal
phases and 104 interior rows. Pool squared errors equally over
the slopes. Use ideal input coverage and the same analytic strip
at display density. The pitches correspond to short crops from
1920 and 3840 grids. Report the two scales in order, 65% / 80%.

| Grid | Filter | Pixel RMS | Moving peak error RMS | Peak switch RMS / max | Relative area switch RMS |
| --- | --- | ---: | ---: | ---: | ---: |
| 1920 | Bilinear | .1276 / .1018 | .0540 / .0506 | .1329 / .3804 | .0411 |
| 1920 | Bounded cubic | .1157 / .0875 | .0546 / .0522 | .1482 / .3961 | .0252 |
| 1920 | Adaptive Hermite | .1133 / .0848 | .0542 / .0519 | .1454 / .4118 | .0337 |
| 3840 | Bilinear | .0859 / .0629 | .0322 / .0255 | .1137 / .3059 | .0266 |
| 3840 | Bounded cubic | .0665 / .0443 | .0365 / .0300 | .1044 / .2824 | .0164 |
| 3840 | Adaptive Hermite | .0628 / .0394 | .0369 / .0280 | .1039 / .3020 | .0241 |

Each return reproduced every byte. The largest absolute mean
centroid displacement was below 0.000023 display pixels.
One individual row reached 0.315 pixels. Synthetic horizontal
1/16-pixel and vertical half-pixel offsets failed the mean test.
Adaptive Hermite had the lowest spatial RMS in all four cases.
Bilinear had the smallest change in peak error with motion.
Bounded cubic had the most stable integrated area across scales.
These results do not justify changing the selected filter.
The chart excludes changes in visibility and scene sampling.

### D-1154 — Context loss and destination coverage

The foliage material and local depth batch both threw when
canvas attributes were unavailable. Reproduce this with a
null attribute report in Node. Check that foliage reselects
coverage on the next valid draw. In the depth batch expose
original meshes on loss and restore a valid canvas three times,
alternating multisampling. Each restoration takes one new
capture for one source. A single-sample target uses the source
and consumes no additional capture. Disposal removes the event
handlers. The normal browser foliage and depth charts still
pass. This is a simulated lifecycle check. No real device
reset was requested.

### D-1156 — Separate colour and relief uploads

The [interrupted refinement test](../knowledge/oracles/surface-budgets.md)
starts with a resident 128² pair. Request 120 pixels twice
then 97.5 twice, for ten cycles. Deliver a computed child
after two updates, so the colour upload lands on the last
granted update. A one-draw transfer limit applies throughout.

| Finite pool | Jobs for 256² | Plane uploads at 256² | First complete 256² | Peak nominal live GPU bytes |
| --- | ---: | ---: | ---: | ---: |
| Ordinary discard | 10 | 10 | Absent after 40 updates | 480,594 |
| Retain CPU levels | 1 | 3 | Update 6 | 655,356 |

The first colour upload is still wasted. The retained child
costs 393,216 CPU bytes while waiting. The old pair stays bound
until the fresh grant and both uploads. The live GPU peak now
includes a complete replacement and fits the test's limit.
A separate test makes a neighbour shrink on cancellation or
return. Its 64² pair goes first. A new base, release, expiry
and a lower growth cap also take precedence. The simulation
uses a controlled worker delay. Long-term performance depends
on actual generation times and demand.

### D-1157 — Early depth on recursive copies

Copying a mesh with an installed early depth child used to
give two hits for one ray through a box. The duplicate held
the private material and could submit depth after the source
controller was disposed. A neutral child now keeps the slot
without creating a draw. Test both initial visibility states,
the sibling transform, ray count and a new controller on a copy
whose material later uses an alpha test. Each copy returns
one hit.

Run the [early depth comparison](../knowledge/algorithms/early-depth.md#oracle)
on S6. The manual transform check exposed 64 samples with
zero misses. The selective depth pass preserved the ordinary
display and reflection in all 63 views at each of 720, 1080
and 1440 lines. Each submitted depth pass added one draw of
292 triangles. Moving the colour draw earlier changed up to
4, 12 and 11 pixels respectively. The browser comparison
checks the existing pass. The recursive copy regression uses
the installed Three.js implementation in Node.

### D-1158 — Interpolation beside a support

The [contact padding check](../knowledge/algorithms/sky-visibility.md)
first puts a 1 mm slab on either side of an inside corner.
At 3/8 of a texel along each axis, all 256 test directions
clear the slabs. The missing diagonal contributes a weight
of 9/64. The old axial extension returned 219.14 in byte
units and the guarded diagonal returns 255. Repeat in four
quadrants. Reject two openings across a wall, a gap between
islands, a height step and a pair of successive steps that
would mimic an incline along the diagonal. A continuous 2%
grade still accepts the extension.

For a second, independent control, build a square court with
6 m walls and half-width 13.98 / √2 m. Turn the 32² grid
45 degrees. At a floor point compute the projected solid
angle of the roof opening directly. For each of its four
rectangular portions of side lengths a and b from the point,
sum T(a,b) + T(b,a) and divide the total by 2π, where
T(a,b) = a atan(b / hypot(a,6)) / hypot(a,6). Also count how
many of the original 256 rays pass through the opening at
roof height. Require the exact two unpadded bytes and the
extrapolated diagonal byte at each wall.

| Probe | Analytic visibility | Axial only | Guarded diagonal |
| --- | ---: | ---: | ---: |
| Positive X wall | .42043 | .34365 | .43039 |
| Negative X wall | .42043 | .33565 | .41878 |
| Positive Z wall | .42043 | .34071 | .43107 |
| Negative Z wall | .42043 | .33778 | .42542 |

The largest absolute wall error went from .08478 to .01063.
This improvement applies to these four probes. Ambiguous
contacts remain dark and a small opening can still miss every
sample. Run the same graded S6 comparison before and after
using `--bridge-sky`. The two worker map hashes, 18 pairs
of view hashes, eight saved PNGs and all numerical reference
results except elapsed times matched. These measurements show
no change on that bridge. The runs had different concurrent
loads and cannot establish a speed change.

### Shadow ownership and image controls

The [shadow replacement test](../knowledge/algorithms/shadow-replacement.md#oracle)
now covers a change from a coarse to a fine representation.
Check each ownership state in the direct view, the reflection
and the shadow pass. Both eligible colour views have one owner
and the source remains the only caster. In a separate copy of
the module, removing the assignment of the original layer mask
to the child caused this test to fail while the previous seven
passed. This test checks submission eligibility in Three.js.
It does not measure atlas image quality.

Repeat the preceding headless native T2 command at 320 × 180
with the SwiftShader Vulkan driver before and after the web
series. The 132-frame runs used 272 × 153 internal pixels,
the same path `d1211e0a72c6afaf` and identical bytes in all four
PNGs. The frame attestation returned `frames_match` true with
no reasons. For the nine timed frames the mean / p50 / p95
in milliseconds were 1413.89 / 1396.00 / 2613.37 before and
974.89 / 1064.87 / 1307.23 after. Nine and eight exceeded
16.7 ms respectively. The glTF attribute and empty mesh
warnings remain. These controls do not execute the web modules.
They establish image repeatability only. Real-device frame
time and the effect of the optional policies during continuous
motion remain open.

## Moving resolution change, 22 December 2026

### D-1159 and D-1160 — Repeated geometry during a walk

Use the [viaduct motion procedure](../knowledge/oracles/viaduct-motion.md)
with `--bridge-travel` and the preceding S6 build. Compare the
[shared selector](../knowledge/algorithms/instance-detail.md)
with ordinary retention, the existing one-draw hold, immediate
recovery on growth and a limit of 1.15 on the fall in focal
length for new omissions. No visit or default setting changed.

Keep two 71-draw histories per option. Use 65% throughout one
run. Start and stop at 100% in the other, reducing to 65% for
motion and the first 14 draws after each leg. At this scale the
720p and 1080p targets render 832 × 468 and 1248 × 702 pixels.
Count changes only on placements in both successive draw lists.
The ordinary selector had two entries and two exits on each
round trip. With constant 65% it changed at most one common
placement per draw. Hold, recovery, step and their combinations
matched ordinary submission statistics at constant density.

In the adaptive run, replay every transition with a substitution
in any policy. Reuse identical selections at the same camera.
The 19 and 21 readback positions needed 91 and 110 scene draws
respectively. Keep the mirror at the intermediate geometry and
the light's shadow selection unchanged. Each pixel count compares
the current geometry with the previous selection at the same
pose and density. Count a pixel once when any RGB channel changes
by more than 16 out of 255. This excludes the apparent motion of
edges from translation. It cannot measure all temporal artefacts.

These are totals and single-draw maxima over the **40 moving
draws**, including the initial reduction in both directions and
all delayed releases. The last column sums main-view column
triangles only. The first 65% draw on the outward leg is shown
separately.

| Budget | Selector | Switches total / max | Pixels total / max | First draw | Total triangles |
| --- | --- | ---: | ---: | ---: | ---: |
| 720p | Ordinary | 17 / 5 | 371 / 74 | 27,148 | 1,081,680 |
| 720p | 25% retention | 13 / 5 | 270 / 68 | 27,148 | 1,071,024 |
| 720p | Hold | 17 / 5 | 360 / 71 | 33,356 | 1,091,408 |
| 720p | Hold and refresh | 18 / 5 | 363 / 71 | 33,356 | 1,091,408 |
| 720p | Fresh camera | 19 / 5 | 333 / 77 | 27,148 | 1,103,872 |
| 720p | Refresh | 18 / 5 | 374 / 77 | 27,148 | 1,081,680 |
| 720p | Step | 17 / 3 | 398 / 89 | 28,908 | 1,088,720 |
| 720p | Step and refresh | 18 / 3 | 401 / 89 | 28,908 | 1,088,720 |
| 1080p | Ordinary | 21 / 7 | 743 / 323 | 28,908 | 1,200,368 |
| 1080p | 25% retention | 19 / 7 | 727 / 323 | 28,908 | 1,182,576 |
| 1080p | Hold | 19 / 6 | 499 / 138 | 38,684 | 1,223,536 |
| 1080p | Hold and refresh | 21 / 8 | 512 / 138 | 38,684 | 1,225,296 |
| 1080p | Fresh camera | 24 / 7 | 830 / 323 | 28,908 | 1,226,080 |
| 1080p | Refresh | 23 / 7 | 757 / 323 | 28,908 | 1,200,368 |
| 1080p | Step | 19 / 3 | 584 / 158 | 35,116 | 1,220,800 |
| 1080p | Step and refresh | 21 / 3 | 598 / 158 | 35,116 | 1,220,800 |

At 720p, a hold delayed the first five changes by one draw.
The step spread them over three draws with counts 3, 1 and 1.
The peak pixel change rose from 74 to 89 on this route. At
1080p the step cut the peak switch count from seven to three,
with 1.70% more moving triangles than ordinary. The hold gave
the lowest peak pixel count at 1080p but spent more triangles
on the first small draw. The step reduces the peak count at
both sizes with less work than the hold. It does not improve
on the strongest pixel result at either size.

The two full-size stops matter. At 720p ordinary replacement
changed 131 and 73 pixels. Refresh changed 150 and 127.
At 1080p these counts were 197 and 187 versus 235 and 361.
All three refresh configurations selected the fresh camera's
geometry at both stops. At the final 1080p stop this reduced
the count against all-fine geometry from 1,085 to 912 despite
the larger change. At the first 720p stop it raised that count
from 682 to 701. Keep both delays and refresh opt-in. The
test covers one bearing and a prescribed scale schedule. It
does not time a controller or establish a preferred device
setting.

### Validation

The two reports also failed the intended assertions after
removing a replay, substituting ordinary results for the step
or charging the step the full first-draw hold cost. The 276
web unit and fixture tests passed, including three new step
tests. The limestone, foliage, depth, scale and oblique browser
checks passed on Three.js r187 with SwiftShader. Formatting,
Clippy with warnings denied, 2,056 Rust tests outside the client
(100 ignored), the npm build, 124 npm tests and 662 knowledge
cards passed. Dependency checks passed with 45 duplicate
warnings, five yanked versions and one unused licence allowance.
Two Vite bundles triggered size warnings.

Use the final native control from the preceding series as the
before run. The same release executable covered the same 132
frames at T2, 320 × 180 with a 272 × 153 internal target and
SwiftShader Vulkan. The camera path was `d1211e0a72c6afaf`.
All four PNGs matched byte for byte. The frame attestation
returned `frames_match` true with no reasons. The nine timed
frames had mean / p50 / p95 of 974.89 / 1064.87 / 1307.23 ms
before and 1784.76 / 1795.24 / 2189.23 ms after. Eight and
nine exceeded the 16.7 ms budget. The second run overlapped
browser and Rust checks. The native executable does not run
the web selector. These times on a shared software renderer
give no evidence of a change in hardware performance. The
existing glTF attribute and empty mesh warnings remain.

## Loaded surface checks and graded comparisons, 22 December 2026

### D-1161 and D-1162 — The road at Passy

The preceding D-1159 and D-1160 walk used the flat build
`788e24d33de9…` and receipt `831faad802b2…` from D-1149.
Both match their recorded digests. They do **not** certify the
[graded scene](../knowledge/oracles/grenelle-route-geometry.md#s6-passy-grading-results).
The corrected comparison uses the following existing pair.

* Manifest `6a9de9a95b1faec19c62ed3e9e76efccdb9cedc31bbfb15a5f41b5b663bd482e`
* Receipt `87ac026a7a8c72740a66607fbb150cb2b8c7a03ad4f4b584452ffdf7d327b742`

The two versions have different visual, contact, route and
bollard entries. All 58 recorded cameras differ. Use the fixed
foot view to compare the two scenes. Use the matching recording
within each moving study. Reuse the grade that already ships
with the S6 build. No change to the authored world, collision
or lighting model was needed.

A ray from (−59.25, 0.514, −91.03) aimed through the lower left
of the close view hit the lawn at −0.82 m before the asphalt at
−1.14 m. Check the [loaded triangles](../knowledge/algorithms/surface-clearance.md)
at the start of the profile, motion, film, resize, travel, grid
and sky studies. Reuse the same Three.js r187 transform, index
and draw-range path as the sky layer. Check the camera layers,
ancestor visibility and material visibility and colour writes.
Exclude projected areas at or below 10⁻⁶ m² and reject duplicate
coverage before measuring the selected layers. No additional
WebGL draw is needed.

| Input | Deck faces | Bank faces incl. walls | Overlap pairs | Area m² | Gap |
| --- | ---: | ---: | ---: | ---: | ---: |
| Flat | 19 | 44 | 21 | 515.54144 | −32 cm |
| Graded | 19 | 120 | 30 | 515.54145 | +2 cm |

Run the [profile trial](07-city-scale-quality.md#graded-viaduct-profiles-d-1031)
with each manifest and its own receipt. The flat run now fails
the 1 to 5 cm requirement before writing any PNG. The graded
runs agree with the archived value of 515.54 m². An independent
read of both visual GLBs found no overlapping interiors within
either selected layer. Test a duplicate by replacing the second
half of a square with its first half. The total area, pair count
and gap all match the complete square. The disjointness check
rejects this copy. The separate archive union, exact shore and
turnaround checks still cover cases that an area sum can miss.

In the loaded browser a hidden object, hidden material, disabled
colour writes and removal from the camera layers each failed the
check. Restoration recovered the same result after each change.
At twelve diagnostic pixels in the fixed 720p foot view, eleven
first hits had been the flat bank. Ten became road and one became
a column base. One road control remained road. The two graded
profile runs produced 20 byte-identical PNG pairs across the
two budgets. The first sky run stopped after readback. A repeat
completed the reference calculation with all eight PNGs identical
and the same two baked fields.

### D-1160 on the graded receipt

Repeat `--bridge-travel` as described in the [motion
oracle](../knowledge/oracles/viaduct-motion.md#moving-resolution-change).
Use all 40 moving draws per setting, including delayed releases.
Each resolution needed 19 poses with a replacement in at least
one policy. Reusing identical choices at each pose required 91
scene draws at 720p and 100 at 1080p. The figures below count
pixels with any RGB difference over 16 from changing common
placements at the current pose. Triangles count only the main
view of the columns.

| Budget | Selector | Switches total / max | Pixels total / max | First draw | Total triangles |
| --- | --- | ---: | ---: | ---: | ---: |
| 720p | Ordinary | 17 / 5 | 393 / 73 | 27,148 | 1,074,936 |
| 720p | 25% retention | 13 / 5 | 289 / 72 | 27,148 | 1,064,280 |
| 720p | Hold | 17 / 5 | 420 / 98 | 33,356 | 1,084,664 |
| 720p | Hold and refresh | 18 / 5 | 431 / 98 | 33,356 | 1,084,664 |
| 720p | Fresh camera | 19 / 5 | 346 / 84 | 27,148 | 1,098,008 |
| 720p | Refresh | 18 / 5 | 404 / 84 | 27,148 | 1,074,936 |
| 720p | Step | 17 / 3 | 394 / 65 | 31,596 | 1,084,664 |
| 720p | Step and refresh | 18 / 3 | 405 / 65 | 31,596 | 1,084,664 |
| 1080p | Ordinary | 20 / 7 | 547 / 159 | 31,596 | 1,204,376 |
| 1080p | 25% retention | 18 / 7 | 504 / 159 | 31,596 | 1,191,960 |
| 1080p | Hold | 20 / 7 | 467 / 114 | 39,564 | 1,220,360 |
| 1080p | Hold and refresh | 22 / 8 | 491 / 114 | 39,564 | 1,222,120 |
| 1080p | Fresh camera | 23 / 7 | 617 / 159 | 31,596 | 1,225,592 |
| 1080p | Refresh | 22 / 7 | 570 / 159 | 31,596 | 1,204,376 |
| 1080p | Step | 20 / 3 | 485 / 73 | 35,116 | 1,216,744 |
| 1080p | Step and refresh | 22 / 3 | 508 / 73 | 35,116 | 1,216,744 |

Only on this receipt did the step lower the moving pixel peak
at both sizes. It spent 0.90% and 1.03% more column triangles
than ordinary. At 720p it changed one more pixel in total.
Wider retention at 720p and the hold at 1080p gave lower totals.
During the two 14-draw waits, ordinary, hold, step and step with
refresh agreed on total triangles and made no replacements.

At the two full-size stops, ordinary replacement changed 147
and 58 pixels at 720p, then 248 and 185 at 1080p. With refresh
the corresponding counts were 172 and 134, then 326 and 618.
The second 1080p stop illustrates the trade-off. Refresh reduced
the count against all-fine geometry from 1,245 to 800 while
changing 618 pixels in the transition. A shift in the camera
path changed which delay won. Keep both delays and refresh
opt-in and compare on further bearings before choosing defaults.

### D-1163 — Fix the columns across three output grids

Use the [graded inputs above](#d-1161-and-d-1162--the-road-at-passy)
and the [output grid procedure](../knowledge/oracles/viaduct-motion.md#output-grids).

```sh
python3 -B worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-grids "$RECEIPT"
```

All three sizes use the full sky field beginning `dbb7b2cccdbe`,
the same poses and the same one-pixel radial selector for the
adaptive draw. The reference keeps all columns fine in the
main and reflected passes. At 1080p the five adaptive and five
all-fine RGBA readback hashes match the corresponding geometry
trial. All five adaptive PNGs match byte for byte. At 720p
the full sky budget and radial selector deliberately differ
from the light setting in the ordinary profile trial.

The table reports main-view column triangles. The last three
columns count pixels above 16 in any 8-bit RGB channel against
the all-fine reference of that size. The number of output pixels
also changes with resolution.

| Pose | All fine | Auto 720 | Auto 1080 | Auto 1440 | Pixels 720 | Pixels 1080 | Pixels 1440 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Return | 285,900 | 28,908 | 39,564 | 45,772 | 775 | 800 | 1,033 |
| Outward | 41,932 | 16,860 | 25,804 | 33,868 | 660 | 471 | 380 |
| Post | 49,556 | 19,108 | 30,740 | 33,428 | 615 | 538 | 613 |
| Foot | 285,900 | 41,420 | 46,700 | 55,596 | 710 | 1,056 | 1,360 |
| Sunset | 285,900 | 28,908 | 39,564 | 45,772 | 2,078 | 1,831 | 2,651 |

At the foot, the selector saved 85.5%, 83.7% and 80.6% of
the **column** triangles at 720p, 1080p and 1440p respectively.
The changed fraction above threshold fell from 0.0770% to
0.0509% to 0.0369%. At sunset the corresponding fractions
were 0.2255%, 0.0883% and 0.0719%. An equal triangle count
at return and sunset gives different image errors. The
comparison does not measure pose age, frame time, texture
transfer stalls or the perceptibility of a transition.

### D-1164 — Separate the mirror from the main view

Repeat the [grid procedure](../knowledge/oracles/viaduct-motion.md#output-grids)
with one extra draw per pose and size. Replay the adaptive
mirror choices with the main columns at full detail. Compare
this draw to the all-fine reference and to the adaptive draw.
The main and mirror submissions in the replay matched their
respective controls. The cold shadow and the update at sunset
each drew 78 intermediate columns of 1,124 triangles. All three
draws in each comparison used the same cached shadow.

| Pose | Mirror triangles, adaptive | Mirror triangles, all fine | Changed output pixels at 720 / 1080 / 1440, mirror alone |
| --- | ---: | ---: | ---: |
| Return | 17,080 | 266,840 | 0 / 0 / 0 |
| Outward | 488 | 7,624 | 0 / 0 / 0 |
| Post | 3,172 | 49,556 | 0 / 0 / 0 |
| Foot | 15,372 | 240,156 | 0 / 0 / 0 |
| Sunset | 17,080 | 266,840 | 0 / 0 / 0 |

All 15 crossed RGBA hashes matched their all-fine references.
The main substitution with the adaptive mirror accounts for
every difference in the D-1163 table, including the larger
error at sunset. All 30 exported PNGs from D-1163 were byte
identical on repeat. This checks final colour with the current
640 × 360 reflection target. It gives no bound on error inside
that target, at a new angle or after removing reflected geometry.
Test an oblique water view with visible columns before changing
the mirror policy.

### Checks for D-1161 through D-1164

* The Web modules and route tests passed 284 cases. The five
  browser controls for limestone, foliage, depth, scale and
  oblique views passed on Chrome 155, Three.js r187 and SwiftShader.
* The npm build and 124 tests passed. Vite reported two warnings
  about chunks over 500 kB. Rust formatting and workspace Clippy
  with warnings denied passed. Workspace tests excluding
  `osage-client` passed 2,056 cases with 100 ignored. The test
  linker stripped debug information from test and example
  executables. The offline dependency check passed with 45
  duplicate warnings, five yanked versions and one unused
  licence allowance. The knowledge check found no issues in 663 cards.
* The native T2 regression control reused the preceding run of
  the same executable as its baseline. Both headless runs used
  SwiftShader, 132 frames at 320 × 180 with 272 × 153 internal
  pixels and camera path `d1211e0a72c6afaf`. The frame comparison
  passed and all four PNG pairs matched byte for byte. glTF
  attribute and empty mesh warnings remain. Mean / median / p95
  in milliseconds went from 1,784.76 / 1,795.24 / 2,189.23 to
  2,205.25 / 1,988.84 / 3,164.86 under concurrent load. All
  nine timed frames in each run exceeded 16.7 ms. The native
  control does not execute the Web changes. Neither software
  run establishes a hardware performance tier.

### D-1165 — Recover integral viewport dimensions

At 70% of a 1,440-line buffer, the old floor produced 1,007
lines. The browser check failed at 112 × 1,007. The same
problem at 35% produced 503 rows instead of 504. Check all
integer percentages from 1 to 99 against integer arithmetic
on four physical sizes in the [module test](../crates/osage-hologram/web/spatial-resolve.test.mjs).
The corrected path also recovers one pixel for 1/49 of 49
and still floors the adjacent smaller scale at 70%.

For a separate arithmetic check, enumerate dimensions n from
1 through 32,768 and percentages i from 1 through 99. Compare
the floor of n × (i / 100) and the [ratio correction](../knowledge/algorithms/spatial-resolve.md)
with the floor of (n × i) / 100. The first calculation missed
1,634 of 3,244,032 cases. The correction missed none. The
[scale control](../knowledge/oracles/render-modules.md#scale)
retained 112 × 1,008 before and after the nested render target
at a 1.25 pixel ratio. The scales of the preceding studies
are unaffected.

### D-1166 — Measure both losses on the same display

Use the [D-1164 output](#d-1164--separate-the-mirror-from-the-main-view)
from the graded study. Run the [replay](../knowledge/oracles/render-modules.md#captured-grids)
with Node, local Chromium 155, Three.js r187 and SwiftShader.

```sh
node --test crates/osage-hologram/web/spatial-resolve.test.mjs
node tools/check-render-modules.mjs scale
node tools/check-render-modules.mjs --grids "$OUT" --time
```

All 30 decoded RGBA8 hashes matched the original WebGL
readbacks, independently checked with FFmpeg using a vertical
flip. A one-to-one bilinear draw preserved all ten 1440p
inputs byte for byte. Four negative trials rejected a 1 mm
camera shift, an inactive selector, exchanged colour hashes
with an unchanged crossed control and a substituted PNG.

Pool five views on 2,560 × 1,440 output. Each row covers
18,432,000 pixels including 519,019 reference edge pixels.
The [three errors](../knowledge/algorithms/resolution-errors.md)
are RMS per display channel in byte values. Size compares
enlarged fine with native fine, geometry compares enlarged
selected with enlarged fine and total compares enlarged
selected with native fine. Edges restrict total RMS to the
same mask. The last column counts total differences above
16 in any channel.

| Input | Filter | Size | Geometry | Total | Edges | Pixels above 16 |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 720 | Linear | 4.5592 | 0.8529 | 4.6267 | 21.1383 | 378,120 |
| 720 | Centre | 4.5253 | 0.8845 | 4.5942 | 21.0889 | 363,769 |
| 720 | Bounded | 4.3738 | 0.9753 | 4.4468 | 20.5327 | 336,627 |
| 720 | Hermite | 4.2899 | 0.9813 | 4.3675 | 20.2747 | 316,935 |
| 720 | Adaptive | 4.2909 | 0.9990 | 4.3680 | 20.2732 | 316,906 |
| 1080 | Linear | 3.4160 | 0.5691 | 3.4494 | 16.2936 | 218,097 |
| 1080 | Centre | 3.4076 | 0.5867 | 3.4412 | 16.2789 | 217,800 |
| 1080 | Bounded | 3.2924 | 0.6379 | 3.3268 | 15.7300 | 199,679 |
| 1080 | Hermite | 3.2304 | 0.6398 | 3.2672 | 15.5169 | 190,305 |
| 1080 | Adaptive | 3.2317 | 0.6485 | 3.2680 | 15.4981 | 190,382 |

Hermite reduced pooled total RMS against bilinear by 5.60%
and 5.28%. Every individual view improved on total and edge
RMS. The smallest total reduction was 3.87% on return at
1080p. Adaptive had slightly lower pooled edge RMS at both
sizes and lower total RMS on the outward and post views.
Bilinear hid more geometry differences. Even on the pixels
changed by selected geometry, Hermite geometry energy reached
only 52.5% and 65.3% of size energy at the two input sizes.

Changing geometry added 14,159 pixels above threshold and
cleared 8,796 at 720p. At 1080p it added 5,876 and cleared
3,728. In the 720p foot view the total even fell by 213.
At sunset it rose by 3,413. The signed cross terms in the
pooled squared sums were −16,092,386 and −9,434,248.
Use these static results to prioritise reconstruction. They
cannot prove a benefit on motion, frame time or inputs other
than the measured views.

### D-1167 — Test the flat-cell exit

The experimental Hermite path reproduced every output byte on
both roles for every smaller capture, including 73,728,000
output pixels per run. It also matched the nested fractional
viewport and the small colour perturbations. All five original
filters reproduced their error measurements on repeat.

Count exact four-texel agreement for the selected inputs and
the share of aligned two-by-two output groups whose pixels all
qualify. Four of eight reads can be skipped at each qualifying
pixel. In the two runs below, use the median of 20 warm draws
per method, size and run. The two numbers in each timing column
are ordinary and early-exit Hermite in milliseconds. Use four
efficiency cores and include a blocking one-pixel read. The
second run also checks transparent sentinels, native upload
and the stronger input guards before timing.

| Input | Flat pixels | Flat groups | Logical reads saved | Run 1 | Run 2 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 720 | 26.24% | 16.83% | 13.12% | 181.20 / 184.45 | 177.60 / 183.40 |
| 1080 | 31.90% | 22.17% | 15.95% | 183.90 / 174.95 | 177.50 / 182.50 |

The opportunity count passed the 10% target. Median time
regressed twice at 720p and changed direction at 1080p.
The branch remains an explicit experiment. No default
changed. The counts describe shader work under scalar
execution. Hardware fetch counts, display latency and the
T2 and T3 frame budgets remain unmeasured.

### Checks for D-1165 through D-1167

All 290 Web tests passed. The five default software browser
checks passed with identical reported results to D-1164,
including the expanded scale assertions. The npm build and
124 tests passed with two Vite warnings about chunks over
500 kB. Rust formatting and offline workspace Clippy with
warnings denied passed. Offline dependency checks passed
with 45 duplicate warnings, five yanked versions and one
unused licence allowance. The knowledge check reported
664 cards and zero findings.

The host was discharging at 20% after the Web runs. No new
long native T2 or workspace Rust test run was made for this
Web-only change. The preceding Rust results and headless
T2 pair are recorded [above](#checks-for-d-1161-through-d-1164).
The native executable digest still matched. Neither control
executes these WebGL shaders.

### D-1168 and D-1169 — Choose detail for the frame being drawn

22 December 2026. Use the [motion viewport check](../knowledge/oracles/render-modules.md#motion-viewport)
with graded manifest `6a9de9a9` and receipt `87ac026a`. Run
software Chromium at 640 × 480 CSS pixels and pixel ratio 1.25.
Send two 32 CSS pixel turns per mode from the same starting view.
An initial trial allowed the gestures to merge. The comparison
below waits for a full return between gestures. Count every
draw, including the first one after each change. For the control,
use the previous client and module with the same observation
of the height passed to detail selection.

| Mode | Draws before / after | Stale heights on four changes before / after |
| --- | ---: | ---: |
| Resize | 19 / 20 | 4 / 0 |
| Bounded | 17 / 17 | 4 / 0 |
| Hermite | 17 / 17 | 4 / 0 |
| Adaptive | 16 / 16 | 4 / 0 |

All eight entries supplied 420 rows for 273 and all eight
returns supplied 273 for 420 in the control. After moving the
decision before selection, all 70 draws used the expected height.
Resizing used pixel ratios 1.25 and 0.8125. Reconstruction kept
1.25 and copied 466 × 273 from a 717 × 420 canvas. Both physical
axes are available before drawing. The query reuses caller
storage and computes the dimensions again on submission. A
543 × 549 logical control gives 440 × 445. Applying both scales
before rounding gives 441 × 446.

The [tree selector](../worlds/ville-paris/visit/route/check-bridge-trees.mjs)
control puts a ten-metre tree 120 m away at 47 degrees vertical
field of view. Its projected height crosses the 32 and 36 pixel
thresholds, about 40 pixels at rest and 26 in motion. The selector
returns from the card to the mesh on the first full draw. This
tests a threshold case. It does not establish how many trees
changed in the recorded view. Resize work now falls in the
conditions interval of the [display timeline](../knowledge/oracles/walk-display-timeline.md).
Use total setup time across versions.

### D-1170 — Keep the full projection aligned

An initial check of height clipped to the buffer missed a
difference in width. Recording the raw GL viewport on both
sides of the main scene showed 718 × 420 for the 717 × 420
canvas on all 16 full draws in the original run. The same
discrepancy remained on all 16 full draws after D-1169 alone.
Aligning the owned viewport when the canvas size or ratio
changes gave 717 × 420 on all 18 full draws and 466 × 273 on
all 52 reduced draws in the final run. Neither endpoint of any
scene draw disagreed with its canvas or copy.

The [scale check](../knowledge/oracles/render-modules.md#scale)
also reproduced a separate problem on return from a nested
target. The shared pass changed a 678 × 683 entry to 679 × 684
with identical logical dimensions. It now restores either entry
grid, including through an interrupted copy. The normal and
nested paths produced identical output bytes even before this
fix. The discrepancy was in the inherited viewport. Only the
test reads GPU state. The pass saves one additional vector and
reselects the default target only when explicit restoration
would change the grid.

### Checks for D-1168 through D-1170

The 312 Web tests and all five software browser checks passed.
The browser reports matched the earlier run before the stronger
viewport assertions. The npm build and 124 tests passed with
two warnings about chunks over 500 kB. Rust formatting, offline
workspace Clippy with warnings denied and the workspace tests
excluding osage-client passed, with 2,056 tests passed and 100
ignored. Offline dependency checks passed with 45 duplicate
warnings, five yanked versions and one unused licence allowance.
The knowledge check reported 664 cards and zero findings.

After mains power returned, the native control also ran again
following D-1165 through D-1167. The same release executable,
camera `d1211e0a72c6afaf` and four captured frames matched
exactly on both runs. Headless T2 used SwiftShader at 320 × 180
with a 272 × 153 internal image and 132 frames per run. Only
nine frames per run were timed. Mean times were 1,922.88 and
2,386.40 ms, p95 was 2,525.57 and 4,869.23 ms and 100% and
88.9% missed 16.7 ms. The host ran other work concurrently.
This native control does not execute the Web changes. Neither
it nor the instrumented viewport check establishes hardware
frame pacing.

### D-1171 through D-1173 — Coverage of trees reflected in water

22 December 2026. Run the [foliage check](../knowledge/oracles/render-modules.md#foliage)
on graded S6 manifest `6a9de9a9` and receipt `87ac026a`. In
Chromium with SwiftShader and Three.js r187, use the same
80-square crop of a 640 × 360 half-float target as in
[D-1083](07-city-scale-quality.md#single-sample-foliage-in-a-reflected-view-d-1083).
For each pose draw the same full geometry and compare with
one tree from the real array under the same lighting. Also
repeat the three complete bank views at all three heights.

```sh
node --test crates/osage-hologram/web/foliage-views.test.mjs
node tools/check-render-modules.mjs foliage
python3 -B worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-foliage "$RECEIPT"
```

The initial screen compared the larger UV derivative length
with the square root of the absolute determinant. The five
projected endpoint pairs were 16–4, 24–6, 20–5, 16–8 and
12–6 pixels. Test either linear interpolation in log footprint
or smoothstep in footprint between one half and three eighths.
The pilot skipped the sunset draw. It reproduced coverage but
changed lighting, so discard its RGB values. Freeze the larger
length and log interpolation from 16 to 4 pixels for the full
test and new poses. The original headings were used in selection.

Use mean absolute relative area error, mean intersection over
union, mean absolute linear RGB error and largest change in signed
coverage residual divided by mean reference area for each pair.
There are 20 poses and 16 steps per row. The offline control
fits a threshold to each mip using the [area method](../knowledge/algorithms/cutout-mipmaps.md).
Its eight cutoffs on the twelve-view 128-square array were
0.5, 0.4962, 0.4923, 0.4893, 0.4173, 0.3268, 0.2940 and 0.2156.
The array itself is unmodified. Keep the two filtered reads in
both shaders. The footprint option adds one destination check,
a uniform, UV derivatives, two squared lengths and a clamped
logarithm. It needs no table generation.

| Original poses | Mask | Area error | Overlap | RGB | Peak change |
| ---: | --- | ---: | ---: | ---: | ---: |
| 150 m | Half and footprint | 1.44% | .6631 | .01985 | .2214 |
| 150 m | Per level | 1.87% | .6656 | .01981 | .2190 |
| 300 m | Half | 14.58% | .5781 | .01826 | .3052 |
| 300 m | Per level | 3.23% | .6245 | .01762 | .3420 |
| 300 m | Footprint | 4.19% | .6128 | .01768 | .2931 |
| 600 m | Half | 43.61% | .4098 | .01850 | .4706 |
| 600 m | Per level | 4.87% | .5368 | .01807 | .5287 |
| 600 m | Footprint | 10.93% | .5253 | .01759 | .4327 |

The footprint rule met D-1171 on the full array. At 300
and 600 m the per-level control recovered more area and
overlap but raised both motion peaks. At those two distances
footprint improved area and overlap over half in all 40 frames.
Across all 60 frames it increased colour error in nine and
step error in 21 of the 48 transitions. The 64-square box
reduction matched the full coverage results. At 300 m the
direct 64 bake improved area error from 13.52% to 3.73% but
increased peak change from .29333 to .29439.

#### Independent angles and sample phases

At the four additional headings, vary range, yaw and both
axes of the crop together. Read the same target against
both 4 × 4 and 7 × 7 full-mesh averages. The following table
uses the second grid.

| New poses | Mask | Area error | Overlap | RGB | Peak change |
| ---: | --- | ---: | ---: | ---: | ---: |
| 212 m | Half | 5.69% | .6308 | .01736 | .2515 |
| 212 m | Per level | 3.19% | .6387 | .01727 | .2595 |
| 212 m | Footprint | 3.85% | .6347 | .01735 | .2410 |
| 424 m | Half | 27.03% | .4947 | .01626 | .4013 |
| 424 m | Per level | 5.99% | .5519 | .01615 | .3679 |
| 424 m | Footprint | 8.65% | .5407 | .01622 | .4260 |
| 600 m | Half | 38.76% | .4266 | .01485 | .4651 |
| 600 m | Per level | 5.10% | .5189 | .01405 | .4412 |
| 600 m | Footprint | 12.69% | .5015 | .01428 | .4608 |

Both grids gave the footprint option lower area error than
half in 51 frames, no change in eight and higher error in one.
Eleven of twelve heading and range pairs improved on both grids.
At 212 m across the seam the mean error increased by .25
percentage point on the finer grid. At 424 m peak change rose
from .4652 to .4673 with 4 × 4 averages and from .4013 to
.4260 with 7 × 7. The sign persisted but its magnitude depended
on the reference. The per-level control had lower area error
than footprint on all three new ranges. A constant three
eighths achieved 7.08% at 600 m and 18.79% at 212 m on the
finer grid. At 600 m even the full mesh drawn at one sample
gave 13.56% error and 1.1102 peak change. These measurements
do not establish a general advantage over per-level fitting.

At 424 m, the average change over 16 steps fell from .2744 to
.2690 on the finer grid, yet the peak rose. In the 52.5° track
the first two mesh averages covered 22.4 and 22.2 pixels. The
half mask covered 16 on both draws, the footprint mask jumped
from 19 to 23, and the per-level control went from 22 to 24.
Their residual changes on that step were .254, .426 and .263.
The coarser reference places the footprint peak on the 359.75°
track instead. Keep both tracks for future checks. The seam
alone does not explain the largest errors.

#### Displayed water and isolation

Use `distant-trees=directional&tree-reflection=footprint`.
Select the live reflector target by identity, including when
created after the trees. The control swaps only the material
of the same loaded geometry. Keep every other opaque draw and
the original caster. The counts below are changed final pixels
and, after the slash, those changing by over 16 codes in any
channel. Each pair compares the footprint option with half.

| Height | Outward | Return | Sunset |
| ---: | ---: | ---: | ---: |
| 720 | 767 / 239 | 8 / 3 | 8 / 3 |
| 1080 | 1,680 / 525 | 18 / 2 | 18 / 2 |
| 1440 | 2,957 / 943 | 35 / 9 | 36 / 11 |

All 767 changes at 720p outward were within columns 491–626
and rows 385–415 from the top left. The peak was 93 codes.
The main, reflected and shadow submissions matched in each
pair. The 110 tree placements stayed in one bank draw. These
are pixel differences after water distortion and shading.
There is no full-scene reference establishing water accuracy.
Leave the new rule optional. Check stability during longer
travels and the cost of the new program on physical hardware.

The initial extended run lost the reference area field to a
colliding metric name and exited with status 143 after writing
reports. Use the subsequent complete runs with distinct names
and a duplicate check. Both passed. Restricting the option to
the selected mirror preserved all nine images and the measured
water differences. All six earlier PNG controls, three layout
files, three score files and the original reflection scores
matched the unmodified run byte for byte.

#### Checks for D-1171 through D-1173

All 315 Web tests and all five default software browser checks
passed. The foliage chart now checks 360 additional draws on two
atlas sizes, including an unselected single-sample target. Direct
bilinear enumeration confirmed the nearest attainable passing
counts in the offline area test. The npm build and 124 tests
passed with two Vite size warnings. Rust formatting and offline
workspace Clippy with warnings denied passed. Workspace tests
excluding osage-client passed with 2,056 successes and 100 ignored.
The offline dependency check passed with 45 duplicate warnings,
five yanked versions and an unused licence allowance. The knowledge
check reported 664 cards and zero findings.

Run `node crates/osage-hologram/web/bench-foliage-views.mjs "$PREVIOUS"`
with the previous module and unchanged sibling imports. The
four counts of 110, 10,000, 16,307 and 16,308 placements gave
identical indices, attributes and bounds. Median preparation
times alternated in both directions under load. The comparison
does not include the fragment shader.

With the optional cutoff disabled, repeat `--bridge-foliage-budget`
on the same manifest and receipt. Hashes of both selected and
reference images reproduced the prior [six budget runs](07-city-scale-quality.md#isolating-the-finest-foliage-level-d-1095)
for all 18 view, size and budget combinations. The light grant
used 262,128 texture bytes and the full grant 1,048,560.
Across the three 720p views no channel
difference exceeded 16 codes. At 1080p the largest count exceeding
16 was 649 pixels. At 1440p it was 2,704. Both occurred on the
outward view. Omitting the finest level alone changed 2,709
pixels by more than 16 at 1440p outward. Switching the remaining
levels to the filtered array changed no channel by more than four.

The native controls used the same release binary and camera
`d1211e0a72c6afaf`. All four frames were byte identical.
Headless T2 on SwiftShader drew 272 × 153 for a 320 × 180 display.
Of 132 frames only nine per run were timed. The first after-run
wrote its report and binary digest, then the command session
returned 143. Repeat with the exit status recorded separately.
The repeat and the frame comparison exited successfully. Mean
times for the initial, interrupted and repeated controls were
1,449.02, 2,293.13 and 1,684.17 ms. Corresponding p95 values
were 2,615.34, 3,883.74 and 3,680.07 ms. The shares over
16.7 ms were 88.9%, 100% and 77.8%. Concurrent work varied.
This executable does not run the foliage shader, and these
software timings cannot qualify a hardware profile.

### D-1174 and D-1175 — Partial coverage in reflected trees

22 December 2026. R7 and R11. Keep the [single-sample
controls](#d-1171-through-d-1173--coverage-of-trees-reflected-in-water)
and the two independent sample grids. The new option uses the
same two filtered lookups and one atlas. On the specified
single-sample reflection only, draw the bank first, then its
foliage from back to front with a source-over blend. See the
[shared algorithm](../knowledge/algorithms/foliage-views.md)
and [measurement protocol](../knowledge/oracles/render-modules.md#foliage).

Run `--bridge-foliage` with the same graded S6 manifest and
receipt. In `target-cutoffs.json` the `native`, `box` and
`direct` prefixes mean 128, filtered 64 and projected 64
texels per direction. The `MS` suffix uses the unmodified
material with four samples. `Over` uses the actual sorted pass.
Keep the full mesh on both single and four-sample targets as
additional controls. All scores below precede the water shader.

#### Reference and movement

On the isolated 424 m track with the 7 × 7 full-mesh reference,
the full atlas gave the following results. Area is mean absolute
relative error. Overlap is mean intersection over union, RGB
the mean absolute linear colour error and peak the maximum
change in the signed coverage residual per mean area.

| Method | Area | Overlap | RGB | Peak |
| --- | ---: | ---: | ---: | ---: |
| Half | 27.03% | 0.4947 | 0.0163 | 0.4013 |
| Footprint | 8.65% | 0.5407 | 0.0162 | 0.4260 |
| Per-level area | 5.99% | 0.5519 | 0.0161 | 0.3679 |
| Four samples | 13.31% | 0.7316 | 0.0115 | 0.2681 |
| Sorted | 2.26% | 0.7359 | 0.0112 | 0.2040 |
| Full mesh, four samples | 3.40% | 0.7459 | 0.0180 | 0.4674 |

For the first two neighbouring trees, look along the line
between their centres from both sides, then ten degrees off
axis. At the middle frame the two independent half-cutoff
silhouettes shared 1 to 41 pixels across the twelve tracks.
Reversing the camera also reverses which tree covers the other.
There are twenty poses per distance and sixteen successive
differences. Each table entry compares footprint with sorted
on the full atlas and the 7 × 7 reference.

| Trees | Range | Area | Overlap | RGB | Peak |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 212 m | 3.85% → 2.50% | 0.6347 → 0.7808 | 0.0173 → 0.0129 | 0.2410 → 0.1466 |
| 1 | 424 m | 8.65% → 2.26% | 0.5407 → 0.7359 | 0.0162 → 0.0112 | 0.4260 → 0.2040 |
| 1 | 600 m | 12.69% → 3.57% | 0.5015 → 0.6701 | 0.0143 → 0.0102 | 0.4608 → 0.2679 |
| 2 | 212 m | 9.18% → 1.08% | 0.6773 → 0.8000 | 0.0191 → 0.0151 | 0.2084 → 0.1377 |
| 2 | 424 m | 17.32% → 2.00% | 0.5903 → 0.7711 | 0.0169 → 0.0127 | 0.3041 → 0.1832 |
| 2 | 600 m | 20.51% → 4.98% | 0.5549 → 0.7209 | 0.0151 → 0.0120 | 0.4294 → 0.2188 |

The 4 × 4 grid also gave lower peaks at 424 m, from 0.4673
to 0.2773 with one tree and 0.3508 to 0.2336 with two.
On the original nearest track at 150 m, area error fell
from 1.43% to 0.67% and peak change from 0.2214 to 0.1408.
The two 64-square arrays reached 0.2040 and 0.2021 at
424 m alone and 0.1833 and 0.1832 together on the finer
grid, filtered first. The filtered array shares the original
projection. The direct array is a separate rasterisation.

Individual poses still lose. Against footprint on the finer
grid, absolute area error rose in 10 of 60 views with one
tree and 1 of 60 with two. Two of 48 paired steps worsened.
Against four samples on one tree, the sorted overlap was lower
in 32 of 60 views and linear colour error higher in 26.
At 600 m the pair had 4.58% mean positive area bias, compared
with 0.73% negative bias for a single tree. The two grids use
the same driver. Neither establishes the exact continuous
projection. The control on a larger grove is still a display
comparison.

#### Displayed water, tiers and limits

Use `distant-trees=directional&tree-reflection=sorted` to
select the new pass. All 110 placements keep their two triangles,
lit colours and original shadow source. In each of nine views
the main and shadow submissions matched the fixed threshold.
The mirror gained exactly one draw with the same triangle count.
Below are final pixels differing from the half threshold and
the subset changing by over 16 codes in any channel.

| Height | Outward | Return | Sunset |
| ---: | ---: | ---: | ---: |
| 720 | 2,550 / 713 | 2,056 / 1,283 | 2,057 / 1,302 |
| 1080 | 5,622 / 1,691 | 4,607 / 2,883 | 4,595 / 2,948 |
| 1440 | 9,872 / 2,930 | 8,128 / 5,154 | 8,125 / 5,272 |

At 720p outward, all changes lay between columns 399 and
626 and rows 383 and 418 inclusive. These counts establish
the extent of the change, with no full-scene accuracy reference.

A separate 720p probe selected `distant-trees=auto` with
`tree-reflection=sorted`. Check the live texture array in
both views. The light grant used 64 and the full grant 128
texels per side. Compare the light grant with the explicitly
full atlas on the same light scene, keeping the rest of the
profile fixed. The outward, return and sunset views changed
3,297, 3,438 and 3,174 pixels respectively. The largest
channel difference was three codes in each. The corresponding
mip chains take 262,128 and 1,048,560 bytes. Changing the
whole profile also changes other surfaces.

On the packed grove the private index is 2,130 bytes. A change
of order marks only its final 1,320 bytes for upload. Depths
and slots add 1,100 CPU bytes, excluding objects and sorting
scratch. No new atlas or render target is allocated by this
option. Four samples would need additional multisample colour
and depth storage across the target. For example, four RGBA16F
samples alone at 640 × 360 take 7,372,800 bytes before resolve
on a renderer with separate multisample storage.

Keep the option explicit. Centre sorting approximates the
order of leaning cards and cannot interleave another transparent
batch. Only use one grove in the dedicated mirror pass. Measure
longer travel, intersecting crowns, fill cost and actual frame
times before selecting a default.

### D-1176 — Keep valid depth order during mirror refreshes

22 December 2026. R7 and R11. For fixed card centres, translation
does not affect the sign of a depth difference. A change to the
forward axis may leave the current permutation ordered. The
[shared implementation](../knowledge/algorithms/foliage-views.md)
compares all three coefficients of local-to-view z exactly.
If any changes, compute the new depths and scan the existing
order, including the input-slot tie breaker. Sort only on an
inversion. A stable permutation keeps the existing index version.

Compare with the D-1175 full sort using
`node crates/osage-hologram/web/bench-foliage-views.mjs "$PREVIOUS"`.
The argument is the previous module with its sibling imports.
Use two builders on the same poses in alternating order. After
16 warm-up calls take the median of 48 calls. Translate by a
quarter unit per step. On the second track also turn by 0.005
radians per step. The table gives CPU milliseconds inside the
reflection hook on a synthetic grid. The turn includes frequent
changes in order.

| Placements | Translation, full sort | Translation, reuse | Turn, full sort | Turn, reuse |
| ---: | ---: | ---: | ---: | ---: |
| 110 | 0.01742 | 0.00473 | 0.01945 | 0.01991 |
| 10,000 | 2.22393 | 0.01275 | 3.47941 | 3.51780 |
| 16,307 | 3.75041 | 0.00768 | 5.14646 | 5.16570 |
| 16,308 | 4.97440 | 0.01040 | 5.38700 | 5.40097 |

Translation met the target. Turns were slightly slower in
this run. Concurrent software rendering varied and these
measurements exclude WebGL submission and pixel work. The
translation path has constant work, even though its measured
time varies. A fixed camera with a rotating parent can still
change the order.

The index test checks all six indices per placement, odd prefix,
update ranges and version numbers on both sides of the 16-bit
limit. A separate 110-card sequence compares every order with a
fresh full sort. The first regular layout reproduced the slot
order on a small positive turn. Permuting x within each row
makes both signs of a 10⁻¹⁰ radian turn exercise the tie case.
Include translations, equal depths and a moving parent.
The default packing comparison against D-1173 and the sorted
version against D-1175 both retained all original packed index,
attribute and bound values in the four test sizes.

#### Checks for D-1174 through D-1176

The original 16 image and score files reproduced byte for byte,
including the three footprint PNGs. Every pre-existing field
in the cutoff study retained its value. Compare the full-sort
and reuse runs of `--bridge-foliage`. All 20 files including
`target-cutoffs.json`, all 36 display hashes, submission counts
and both sets of water differences matched. An intermediate
browser command exited with status 143 after writing its
measurements. The repeat and the final run exited successfully.

All 318 Web tests, five software browser checks, npm build
and 124 npm tests passed. The two Vite size warnings remain.
The chart's first analytic comparison inadvertently included
the material's lighting response. Isolate the source colour
before the output chunk and keep the actual blend and depth
state. All twelve layer frames on Three.js r187 then matched
every expected channel exactly. The browser comparison with
the real trees retains lighting.

Rust formatting and offline Clippy for all workspace targets
passed with warnings denied. The offline workspace tests
excluding osage-client gave 2,056 successes and 100 ignored.
The offline dependency check passed with 45 duplicate warnings,
five yanked versions and an unused licence allowance. The
knowledge check reported 664 cards and zero findings.

Use the last successful D-1173 native run as the before
control. The first after-run was interrupted with status 143
after three screenshots. The repeated headless SwiftShader
T2 run and frame comparison exited successfully. The release
binary and camera path `d1211e0a72c6afaf` were unchanged.
All four captures matched byte for byte. Of 132 frames only
nine were timed at 272 × 153 for a 320 × 180 display. The
before and after means were 1,684.17 and 2,609.82 ms, p95
3,680.07 and 3,973.22 ms, and shares over 16.7 ms 77.78%
and 100%. Concurrent work varied. This native executable does
not draw the WebGL foliage, and the software measurements
cannot qualify hardware performance.

### D-1177 and D-1178 — GPU feedback during movement

22 December 2026. The shared [motion controller](../knowledge/algorithms/motion-resolution.md)
can choose full, 65% or 50% of each physical dimension. The
Bir-Hakeim route opts in with `walk-motion-budget=60` or
`walk-motion-budget=30` and the existing motion checkbox.
Time the whole colour pass, including reflections, copy and
reconstruction. At full size draw directly. Select the grid
before projecting detail. Without a usable timer retain the
65% option. Release restores the full display after the
existing 500 ms hold. Input and simulation are unchanged.

#### Cost replay

Run `node tools/check-motion-budget.mjs` with the original
crowd controller, zero optional actors and identical scale
choices. Evaluate each selected scale s independently. Use
120 observations at 2 + 35s² ms, adding 0.8 ms for a reduced
draw. Then replace 35 with 4 for another 120 observations.
The deadline is 1,000/60 ms. The replay has no query delay.

| Controller | Late draws in first 120 | First 120 p95 (ms) | Light observations until full |
| --- | ---: | ---: | ---: |
| Fixed 65% | 120 | 17.5875 | Never |
| Crowd | 12 | 17.5875 | 104 |
| D-1177, five samples | 10 | 17.5875 | 30 |
| D-1178, early majority | 6 | 11.55 | 31 |

All six initial draws still miss the deadline. They occupy
exactly the top 5%, just above the nearest-rank p95. The first
three cost 37 ms each. D-1178 changes scale after three and
six observations. Four heavy observations remain in a partial
block when the cost drops. That costs one extra observation
against D-1177. With aligned blocks both recover after 30.

With 18 + s² ms and 1 ms extra for a reduced draw, every
controller misses all 75 deadlines. D-1178 tries eight smaller
draws and returns to full after observation 11. The crowd
controller draws 73 reduced frames and ends at half scale.
At a constant 19 ms over 360 draws, crowd, D-1177 and D-1178
spend 358, 50 and 24 draws reduced. A cost change to 2 + 17s²
immediately after a rejected trial looks identical at full
size. The next reduction then takes 123 observations. Fast
draws and isolated 50 ms spikes every twelfth draw leave
D-1178 at full size.

#### Browser observations

Run the [viewport check](../knowledge/oracles/render-modules.md#motion-viewport)
on stage `6a9de9a9`, receipt `87ac026a`. In headless Chromium
with SwiftShader, the four existing methods retained their
full and reduced grids across two gestures each. All 64
before and 30 after draws agreed on detail height, viewport
and copy where applicable. The number of draws within a
wall-clock hold varies with load.

For the programmed 60 Hz turn, keep actual query delivery
and supply controlled durations. Of 59 draws, 48 yielded
accepted results. The 717 × 420 display used 420, 273, 210,
273 and 420 source rows in order. The changes followed
accepted results 3, 6, 26 and 41 on draws 6, 11, 33 and 50
counted from one. The D-1177 replay with five slow results
per descent changed after 5, 10, 30 and 45 accepted results.
At 30 Hz, 25 ms observations kept all 24 draws full. Without
the timer all 24 moving draws used 273 rows.

On the observed 60 Hz turn, 15 actual results arrived over
24 draws. The first three blocks had median costs of 250.8,
233.0 and 240.7 ms at full, 65% and 50%. The controller
returned to 65% on draw 18. Every observed duration exceeded
the deadline. All four turns ended with a direct full draw
without a timer. An initial observer kept a stale timed draw
on release. Clear the observation for each draw and check
again after the hold. The corrected runs passed.

#### Checks and limits

All 329 Web tests, five browser checks, npm build and 124 npm
tests passed. The two Vite size warnings remain. Formatting,
offline Clippy with warnings denied and the offline workspace
tests excluding osage-client passed with 2,056 successes and
100 ignored. Offline dependency checks passed with 45 duplicate
warnings, five yanked versions and an unused licence allowance.
The knowledge check reported 665 cards and zero findings.

The last successful D-1174 native T2 control and the repeated
headless run used the same binary and camera path
`d1211e0a72c6afaf`. All four frames matched byte for byte.
Nine of 132 frames were timed at 272 × 153 for a 320 × 180
display. The before and after means were 2,609.82 and
1,628.88 ms, p95 3,973.22 and 1,884.29 ms. Both exceeded
16.7 ms on every timed draw. The native executable does
not exercise this WebGL path. Viewport inspection and other
concurrent work affect software timing. Physical GPU frame
rates and moving image quality at half size remain open.

### D-1179 through D-1184 — Colour during a turn

22 December 2026. R11. Use the [turn check](../knowledge/oracles/render-modules.md#turning-at-a-fixed-eye)
on stage `6a9de9a9`, receipt `87ac026a`. The shared
[turn filter](../knowledge/algorithms/turn-resolve.md) is available
on the route with `walk-reconstruct=turn` and the existing motion
checkbox, with or without a time budget. Preserve the current
defaults. This is a fixed-eye comparison. Walking, riding or
moving a follow camera changes the eye and uses adaptive Hermite.

#### One observation of the previous view

The method keeps the multisampled scene and one copy and
display pass per reduced draw. Alternate two raw colour
textures. A turn costs one extra retained RGBA8 source,
3.52 MiB at 50% of 2560 × 1440 and 5.94 MiB at 65%.
Read two additional linear samples at a supported point.
Neither the display result nor the measured error feeds
back into the next input. The first draw, any rejected
camera pair and the first draw on a new grid use the
same spatial method. The ordinary full-size release still
draws directly.

Use the same direct view, raw source and display grid across
methods. Compare to the direct frame in RGB bytes. Measure
edges on the same reference mask and motion by the RMS of
the change in signed display error at each pixel. This
subtracts the full-resolution motion from each observed
transition. Count a pair only within a single camera path
and scale. Timings use actual software work. The separate
nominal 60 Hz timestamps make the offline observations
eligible for reuse, independently of time spent reading
back other filters.

#### Lines, colour and resets

D-1179 tried a nearest prior texel at its own reprojected
centre. On four 720p runs this lost to a simple blend.
D-1180 compared a single bilinear difference along the ray
with two axis crossings. The latter helped scene contours but
allowed a vertical strip to pulse. D-1181 restored the axial
spatial result. Both axes and 33 phases per scale gave 132
byte-identical frames. Removing the guard changed 124 of
them. The exposure test kept 1,986 and 1,605 margin pixels
unchanged. A two-column, one-row integer shift was exact at
both scales.

D-1182 checks colour before the phase weight. On a red
pattern following a saturated blue field, the earlier
limited filter changed 4,661 and 5,600 channels. The added
test cut these to zero. On an independently changed pattern,
the new filter still changed 8,266 and 8,490 pixels. The
largest component change was 31 codes on each grid. The
current-cell bounds held. This is a limit on contamination
from dynamic content. It cannot certify absence of trails.

The isolated WebGL restoration test initially found error
1282 on disposal of both the resolve pass and separate
scene geometry. Releasing each at its owner on loss gave
reuse flags false, true, false, true across restoration,
a spatial first frame and a clean GL state after disposal.
On the programmed pointer turn, all 59 frames agreed on
the selected height, viewport and copy. Of 44 reduced draws,
eight used a previous observation with the actual wall-clock
age limit. No change of grid reused a previous source.
Heights followed 420, 273, 210, 273 and 420 rows and the
browser reported no GL error.

D-1183 tests the rejection threshold on the original
residual. All ten slanted tests reduced display and motion
RMS with the guarded method relative to adaptive Hermite.
The area of a slanted strip can still vary more. The table
gives the largest per-row peak-to-peak change in integrated
area as a percentage of the ideal area over 17 positions.

| Scale | Slope | Adaptive | Turn | D-1183 |
| ---: | ---: | ---: | ---: | ---: |
| 50% | 0 | 0.39 | 0.39 | 0.39 |
| 50% | 0.125 | 4.67 | 14.20 | 14.40 |
| 50% | 0.375 | 5.88 | 12.85 | 12.85 |
| 65% | 0 | 1.53 | 1.53 | 1.53 |
| 65% | 0.125 | 6.83 | 19.22 | 18.72 |
| 65% | 0.375 | 10.02 | 17.42 | 14.32 |

At 50% and slope 0.125 the original-residual test increased
area RMS from 0.0448 to 0.0477. At slope 0.03125 it increased
centroid RMS from 0.044 to 0.049 display pixels. Keep this
variant in the oracle. The camera comparison cannot rank
a jittered upscaler with velocity and depth inputs.

#### Matched S6 turns

D-1184 prepares the scene and then draws one reference for
the two reduced grids at each position. The two paths, nine
positions, three output heights and two scales give 108
reduced draws and 96 transitions. All nine pairs of full-size
hashes agree in each path. The ten filters use precisely the
same reduced texture on each draw. The integrated turn matches
the separate pass byte for byte. All outputs stayed within
one code of the four current texels' channel bounds.

Pool squared errors over the respective RGB component counts
at 720p, 1080p and 1440p. Larger images contribute more pixels.
The columns give display, reference edge and consecutive-error
RMS on the common display at each height.

| Filter | 50% display | Edge | Motion | 65% display | Edge | Motion |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Bilinear | 4.8435 | 22.2159 | 6.5125 | 4.0552 | 19.0783 | 5.4450 |
| Hermite | 4.5766 | 21.3969 | 6.1353 | 3.8478 | 18.2816 | 5.1451 |
| Adaptive Hermite | 4.5786 | 21.4161 | 6.1377 | 3.8496 | 18.2877 | 5.1455 |
| Simple blend | 4.5025 | 20.9964 | 6.0169 | 3.7654 | 17.8983 | 5.0207 |
| Nearest observation | 4.5006 | 21.0917 | 6.0083 | 3.7730 | 17.9643 | 5.0237 |
| Same-ray difference | 4.4707 | 20.9601 | 5.9690 | 3.7461 | 17.8420 | 4.9852 |
| Two crossings | 4.4289 | 20.8130 | 5.8919 | 3.7260 | 17.7690 | 4.9482 |
| With axial guard | 4.4755 | 21.0067 | 5.9716 | 3.7623 | 17.9228 | 5.0090 |
| With both guards, D-1183 | 4.4530 | 20.9179 | 5.9356 | 3.7422 | 17.8413 | 4.9773 |
| With both guards, route option | 4.4739 | 20.9998 | 5.9688 | 3.7617 | 17.9210 | 5.0081 |

The route option improved motion RMS on all 96 transitions
against both spatial Hermite methods. Relative to adaptive
Hermite it reduced pooled motion RMS by 2.75% and 2.67%.
Relative to Hermite the reductions were 2.71% and 2.66%.
These missed the 3% goal. Against adaptive Hermite no frame
regressed in display or edge RMS. Against Hermite five
frames at each scale had higher display RMS, at most
0.24% higher. D-1183 reached the motion target but worsened
the shallow-line cases described above. At 65% even the
single-read difference beat the route option on the pooled
motion metric. There is no general ranking across all tests.

On the separate 720p full-sky paths with directional
trees and sorted reflections, the turn option improved
motion against adaptive Hermite by 3.03% and 2.85%.
All 32 transitions improved. The 144 saved PNGs matched
the WebGL readbacks after accounting for row order.

#### Cost

Time only the isolated filter, including a blocking read
of one pixel. Rotate the ordering by step. Discard the
initial frame of each path and grid. The median of 32
observations per height in software Chromium 155 with
SwiftShader and Three.js r187 was as follows.

| Display height | Adaptive ms | Turn ms | Turn range ms | D-1183 ms |
| ---: | ---: | ---: | ---: | ---: |
| 720 | 61.95 | 82.15 | 54.0–172.3 | 86.65 |
| 1080 | 99.80 | 146.30 | 116.7–199.7 | 143.80 |
| 1440 | 169.90 | 249.40 | 192.3–308.9 | 256.00 |

Concurrent work varied. The additional cost is material.
Use the normal production budget to time the complete
colour submission when testing the option. These checks
cannot qualify physical graphics hardware or real-time
frame pacing.

#### Source order

Earlier trials drew a separate direct reference before
each reduced grid. Against those trials the paired sequence
reproduced 35 of 36 direct observations at each height.
The first return view had previously differed between
scales. All 54 half-size raw images matched. At 65% only
the nine outward images at 1440p matched. The largest
relative change to adaptive Hermite display RMS over the
six 65% paths was 0.2941%. The separate 720p tree case
reproduced all 36 reduced images.

To isolate the difference, keep the first pose of each
path fixed. Prepare with a direct draw. Compare a direct
draw followed by 65% with a direct draw followed by 50%
and then 65%. Repeat the latter sequence, restoring only
the original main viaduct column geometry IDs on the final
draw. Finish with the first sequence again. Compare every
RGBA byte of the raw 65% copy before reconstruction.

| Height | Path | Changed columns | Changed components | After restoring IDs | First sequence repeated |
| ---: | --- | ---: | ---: | ---: | ---: |
| 720 | Return | 2 | 1,890 | 0 | 0 |
| 720 | Outward | 2 | 1,621 | 0 | 0 |
| 1080 | Return | 3 | 4,923 | 0 | 0 |
| 1080 | Outward | 4 | 32,726 | 0 | 0 |

The two unmodified sequences also reproduced the archived
independent and paired source hashes respectively on these
four views. The columns retained a coarser profile after
the smaller draw. This accounts for the observed differences
on these poses. Check the other poses separately. Draw order
is part of the detail selection history. Keep it fixed across
filter comparisons. Before changing retention, measure both
the recovery of detail on growth and switches near thresholds.

#### Checks for D-1179 through D-1184

The existing reconstruction check passed at all three heights
with nine views each. All eleven synthetic comparisons at each
height reported zero. The turn, tree, viewport and six browser
checks passed in software. The Node suite passed 332 tests.
Formatting, workspace Clippy with warnings denied, the knowledge
check (666 cards), the npm build and 124 npm tests passed.
Workspace Rust tests excluding the client passed 2,056 with
100 ignored. Offline dependency checks passed with 45 duplicate
warnings, five yanked versions and one unused licence allowance.
Two Vite bundle size warnings remain.

The T2 native control used the unchanged executable on
SwiftShader, a 320 × 180 display, a 272 × 153 drawing grid
and camera path `d1211e0a72c6afaf`. All four captures matched
byte for byte against the prior run. Of 132 frames, three were
loading, 120 warm-up and nine timed. Mean time rose from
1,628.88 to 2,325.00 ms and p95 from 1,884.29 to 5,134.55 ms.
Every timed frame exceeded 16.67 ms on both runs. Concurrent
load varied and the repeat had restricted CPU affinity. This
control does not exercise the web filter. An earlier native
run and an independent turn run stopped with signal 15.
Only the complete native repeat and the complete three-height
paired run supply the final measurements above.

### D-1185 through D-1187 — Geometry across moving resolutions

22 December 2026. R8 and R11. Keep the current S6 build
`6a9de9a9` and 58-station receipt `87ac026a`. Compare policies
in the same scene revision. Use the [motion procedure](../knowledge/oracles/viaduct-motion.md)
with separate output folders for `--bridge-resize` and
`--bridge-travel`. The time-budgeted view now uses [pose
retention](../knowledge/algorithms/pose-retention.md) on profiled
geometry. Other callers keep their previous behaviour.

#### A selector for each pixel grid

Move an ordinary selector at every fixed density through
every pose, including when its grid is absent. This is the
reference for the new method. A fresh selector can lose an
earlier crossing during an approach. A dormant selector can
miss a retreat through a threshold. A large growth refresh
cannot distinguish these cases. On the synthetic first
boundary the growth option recovered the direct 65% choice
after 50% in a single jump. With intermediate grids of 54%,
58% and 62%, two of the five placements stayed coarser.

The single retained distance matched the reference for
37 placements, 153 poses, seven grids, three projection rules
and three retention ratios. The four initial regression cases
failed on the old method. A fifth case caught a roundoff
error in D-1185. At a 500 px focal length and an exact 10 m
entry boundary, the approach through 9.75 and 9.5 m gave
levels 1, 0, 1, 0 instead of 1, 1, 1, 0 through the final
exit at 8 m. D-1187 compares the retained distance directly.
The zero-scale and two-boundary moving cases also passed.
The two S6 resize and travel payloads agreed exactly before
and after the arithmetic change.

#### Fixed positions

At 21 eyes, draw ten sizes per eye. Count a switch if either
of its two draws submitted the placement. Read all ten images
at the position with the most ordinary reversals on the first
return to 80%. These were positions 5 and 4 respectively.
The last three columns concern this one position only. The error
column sums pixels exceeding 16 in any RGB channel against
all-fine geometry across the ten frames.

| Height | Setting | Switches across 21 eyes | Rendered switches | Error pixels | Column triangles |
| ---: | --- | ---: | ---: | ---: | ---: |
| 720 | Ordinary | 264 | 19 | 5,002 | 293,720 |
| 720 | Hold and refresh | 349 | 18 | 4,719 | 312,344 |
| 720 | Pose or fresh | 441 | 24 | 4,864 | 297,240 |
| 1080 | Ordinary | 371 | 21 | 7,295 | 333,656 |
| 1080 | Hold and refresh | 505 | 26 | 7,120 | 356,728 |
| 1080 | Pose or fresh | 621 | 30 | 7,177 | 342,552 |

The pose selector matched the fresh choice at every placement
and every fixed-eye draw. All 20 image pairs were identical.
The maximum return error in one channel was zero at each
height. For ordinary retention it was 30 and zero. For the
hold and refresh it was 45 and 33. All used 122 main calls.
Mirror selections and culling stayed fixed. The shadow used
87,672 column triangles. Correcting density history costs
additional switches under rapid alternation.

#### Moving camera

At each height use both 71-draw controls at constant 65%
and 100%. The pose selector matched the active grid's
ordinary IDs and submitted indices on all 142 adaptive draws
across the two heights. Read back 19 and 20 adaptive positions
using 92 and 111 scene draws. Count switches only on common
submissions. Replay the previous profiles at the current pose
and scale. The table covers the 40 moving frames in each run
and excludes the two stops. Report total and peak switches,
total and peak pixels exceeding 16 in the replacement replay
and the sum of submitted main column triangles.

| Height | Setting | Switches | Pixels | Triangles |
| ---: | --- | ---: | ---: | ---: |
| 720 | Ordinary | 17 / 5 | 393 / 73 | 1,074,936 |
| 720 | Refresh | 18 / 5 | 404 / 84 | 1,074,936 |
| 720 | Step and refresh | 18 / 3 | 405 / 65 | 1,084,664 |
| 720 | Fresh | 19 / 5 | 346 / 84 | 1,098,008 |
| 720 | Pose | 17 / 5 | 393 / 73 | 1,074,936 |
| 1080 | Ordinary | 20 / 7 | 547 / 159 | 1,204,376 |
| 1080 | Refresh | 22 / 7 | 570 / 159 | 1,204,376 |
| 1080 | Step and refresh | 22 / 3 | 508 / 73 | 1,216,744 |
| 1080 | Fresh | 23 / 7 | 617 / 159 | 1,225,592 |
| 1080 | Pose | 22 / 8 | 650 / 208 | 1,195,432 |

At the first stop pose and ordinary agreed at both heights.
At the last stop the new choice matched a fresh selector.
Against all-fine geometry this reduced the 720p error count
from 776 to 695 and the 1080p count from 1,245 to 800.
The replacement changed 134 instead of 58 pixels and 618
instead of 185 respectively. The 1080p moving peak is worse
than ordinary and step with refresh. The benefit is reliable
grid selection. Visible transitions remain an issue, including
the extra switches at rest.

#### Selection cost

A separate Node 26.12.0 CPU check used Three.js r187, a 60°
vertical lens, 16:9 aspect and 1920 × 1080 at full size.
Use 1 × 6 × 1 m indexed boxes with three, two and one
segments per edge, thresholds 0, 0.014 and 0.052 m and
radial selection. For zero-based placement i set x to four
times ((i mod 13) − 6), y to zero and z to −12 − (7i mod 83).
At step j from 0 to 179 set camera z to 16 cos(πj/90).
Use 30 draws each at 100, 65, 50, 65, 50 and 100 percent.

Time the camera update and the actual batch callbacks with
`process.threadCpuUsage`. All three reference batches advance
on every step. Compare the chosen IDs on two initial cycles.
Per observation repeat eight cycles at 78 placements or one
at 1,024. Rotate the four participants for 16 rounds, skip
four warm-up rounds. These are medians and ranges in µs per
step on one logical CPU during concurrent work.

| Placements | Ordinary | Refresh | Pose | Three independent grids |
| ---: | ---: | ---: | ---: | ---: |
| 78 | 12.29 (9.44–14.07) | 12.70 (8.77–13.95) | 11.60 (6.81–12.90) | 36.05 (31.90–37.56) |
| 1,024 | 148.54 (75.52–152.23) | 148.45 (81.58–155.11) | 152.25 (103.05–160.40) | 436.62 (266.19–464.50) |

The single pose traversal costs less than advancing three
batches here. The ranges overlap for the three single-pass
choices. One camera at 1,024 placements uses 8 KiB for
distances versus 1 KiB for ordinary levels. These callbacks
include list preparation but exclude GPU work.

#### Matched turns

Keep the graded build above. Run `--bridge-turn-resolution` and
`--bridge-turn-trees` by the [paired turn procedure](../knowledge/oracles/render-modules.md).
After the full-size draw, capture a separate raw 65% input
before drawing at 50%. Compare it with the 65% input following
50% at the same pose. Neither history sees the probe. It adds
one colour draw and readback per pose to the diagnostic run.

All 54 raw pairs matched, 18 at each height. All 18 pairs
also matched with full sky and sorted trees at 720p. Across
the arithmetic correction in D-1187 all 108 full references,
raw inputs and sets of filtered hashes agreed. Compared with
D-1184, only 20 of 36 full references and 18 of 36 raw inputs
matched at each height. With trees the counts were 20 and 36.
Changing the geometry history can change the reference itself.
Do not score these between-run differences as filter gains.

Within the new runs, pool squared consecutive errors before
taking the square root as in D-1184. Against adaptive Hermite,
the turn filter lowered this RMS by 2.7010% at 50% and
2.6599% at 65% over 48 transitions per scale. With trees
the reductions were 3.0246% and 2.8468% over 16 per scale.

### D-1188 — Retrying higher resolutions

22 December 2026. R11. Run `node tools/check-motion-budget.mjs`.
Use 360 completed observations at a 60 Hz target. The two
synthetic traces cost 32, 19, 7 ms and 19, 5, 3 ms respectively
at full, 65% and 50% size. Compare D-1178 with the unchanged
TypeScript crowd controller at zero actors, fixed 65% and
the new [moving controller](../knowledge/algorithms/motion-resolution.md).
Each cell lists scale changes, missed deadlines and p95 in ms.

| Trace | D-1178 | Fixed 65% | Crowd | D-1188 |
| --- | ---: | ---: | ---: | ---: |
| Floor | 40 / 63 / 19 | 0 / 360 / 19 | 12 / 62 / 19 | 10 / 18 / 7 |
| Middle | 40 / 60 / 19 | 0 / 0 / 5 | 11 / 52 / 19 | 9 / 15 / 5 |

D-1188 retains three confirmation blocks but spaces failed
rises by 60 and then 120 observations when costs stay similar.
The five earlier controls retained their results. The fixed
middle choice wins on the second trace. Relief can still be
slower to reach the display. Switch the floor trace to 8s² ms
after observation 50 at linear scale s. Full size returns at
79 versus 72, despite requiring the same three cheaper blocks
per step once eligible. The block phases differ. If all grids
now cost 7 ms, the current cost gives no signal and 65% returns
at 84 versus 57. The zero extra delay target did not hold
for every change of load.

#### Joint replay with profiled geometry

For j from 0 to 359 interpolate from station 37 to 38 at
min(j, 360 − j) / 180 with the bearing from 38. Use the
actual 78 placements and Three.js r187 batch callbacks. Keep
one ordinary reference camera moving on each of the three
grids. Replay the two controllers' selected grids using
the same synthetic traces. Count switches on placements
submitted in consecutive draws. Submission does not imply
visibility. The last column counts differences from the
reference among submitted IDs under D-1188, out of 26,600
in each run. These are geometry counts without GPU timings.

| Height and load | Ordinary D-1178 | Ordinary D-1188 | Pose D-1178 | Pose D-1188 | Ordinary / pose differences |
| --- | ---: | ---: | ---: | ---: | ---: |
| 720 floor | 55 | 21 | 89 | 31 | 21 / 0 |
| 720 middle | 129 | 39 | 186 | 51 | 50 / 0 |
| 720 relief | 25 | 23 | 29 | 25 | 3 / 0 |
| 1080 floor | 70 | 32 | 114 | 38 | 38 / 0 |
| 1080 middle | 181 | 52 | 263 | 74 | 136 / 0 |
| 1080 relief | 34 | 28 | 36 | 30 | 47 / 0 |

All pose choices matched, including culled placements.
The combined changes reduced total replacements on the two
persistent loads versus D-1178 with ordinary selection. The
peak remained five at 720p and eight at 1080p.

#### Display integration

In the [viewport check](../knowledge/oracles/render-modules.md#motion-viewport)
use Chromium 155 with SwiftShader, 717 × 420 physical pixels
and device scale 1.25. The retry trace issued 94 draws with
80 completed observations. The source heights were 420, 273,
210, 273, 210, 273 and 420 at counts 0, 3, 6, 21, 24, 59
and 74. These are six changes. The stop restored the full
display and the run reported no GL error. The programmed
turn used 59 draws, 48 observations and five history reuses.
The trials substitute durations on completion. The separate
unmodified software run returned 16 durations from 102.91
to 278.18 ms. Neither test establishes physical frame pacing
or input latency.

### D-1189 and D-1193 — The cost of retrying early

25 December 2026. R11. Keep D-1188. In the trial, an expensive
first block back at the smaller size allowed an early retry
if its median exceeded the earlier cost by more than 5%,
lost the required area headroom and was immediately followed
by three qualifying blocks. Monitor the early rise for the
rest of the original twelve blocks. A repeated failure at
the same boundary and similar price takes the longer delay.

Use 360 observations numbered from one. At 60 Hz replay
2 + 23s² ms on 1–3 and 19–26, otherwise 2 + 7s² ms. For the
masked case start at 19, 5 and 3 ms, add 3 ms on 19–26 and
lower full cost to 9 ms from 45. At 30 Hz use 38, 9 and
5 ms, add 5 ms on 19–26 and lower full cost to 22 ms from
45. The two masked cases are in `motion-resolution.test.mjs`.
Each cell gives the D-1188 value followed by the trial value.

| Trace | Sustained full size at | Reduced draws | Misses | p95 ms |
| --- | ---: | ---: | ---: | ---: |
| Isolated 60 Hz | 81 / 41 | 75 / 35 | 6 / 6 | 9 / 9 |
| Masked 60 Hz | 81 / 164 | 75 / 155 | 6 / 9 | 9 / 9 |
| Masked 30 Hz | 81 / 164 | 75 / 155 | 6 / 9 | 22 / 22 |

The first 360 observations can also be misleading. Repeat
the second burst every 23 observations. The trial missed 15
versus 13, then 42 versus 43 by observation 1,656. Instead
repeat the **entire** first 81 observations of the isolated
case. The `burstPair` control in `tools/check-motion-budget.mjs`
measures this case. Misses rose from 21 to 30 by 360 and
from 81 to 126 by 1,656. Each further 324 observations in
this run added 15 versus 24. On the full trace D-1188 used
1,105 reduced draws, the crowd controller used 1,454 with
62 misses and fixed 65% used 1,656 with no misses. All
three had the same p95 of 11.7175 ms. A faster isolated
recovery did not justify the trial's recurring loss.

### D-1190 — Read the same pose with a gradual decrease in density

25 December 2026. R8. Repeat the [moving check](../knowledge/oracles/viaduct-motion.md)
with `--bridge-travel`. The new `poseStep` option reads the
retained distance at a focal length falling by a factor of
at most 1.15 per draw. A rise resets the reading immediately.
All nine earlier controls reproduced their selections, counts
and image metrics. Use the same 40 moving frames per height
as above. Pixels count changes over 16 in at least one RGB
channel against replaying the previous common profiles at
the same pose. Each pair is total / maximum.

| Height | Setting | Switches | Pixels | Column triangles |
| ---: | --- | ---: | ---: | ---: |
| 720 | Pose | 17 / 5 | 393 / 73 | 1,074,936 |
| 720 | Step and refresh | 18 / 3 | 405 / 65 | 1,084,664 |
| 720 | Stepped pose | 17 / 3 | 365 / 61 | 1,080,216 |
| 1080 | Pose | 22 / 8 | 650 / 208 | 1,195,432 |
| 1080 | Step and refresh | 22 / 3 | 508 / 73 | 1,216,744 |
| 1080 | Stepped pose | 22 / 4 | 590 / 73 | 1,208,728 |

The stepped pose never lost a refinement and matched all
fixed-grid choices by the fourth reduced draw and on both
returns to full size. The stops still changed four and five
profiles at 720p, six and eight at 1080p. The earlier step
with refresh wins on peak switches at 1080p. The new option
keeps the pose reference on growth. A shared distance still
makes equal boundaries switch together.

Keep the stepped read optional. Repeated draws of one view
can advance it twice. At station 37 looking along the bearing
of 38, a CPU replay with a 64° lens found two successive 65%
reads after a full view disagreed on 1, 2 and 3 submitted
profiles at 720p, 1080p and 1440p respectively. Inserting a
50% read between full and 65% changed 2, 5 and 7 relative to
the direct read. The timed view retains the unstepped rule
and its order check. The trial used a fixed mirror profile.

### D-1191 and D-1192 — Sorting the reflected trees

25 December 2026. R7 and R11. Instrumented the r187 mesh
frustum test in the grouped colour pass for the S6 build.
The expanded sphere including the opaque island had radius
394.108 m. The 18 turn poses and 49 of 58 stations with
a mirror gave 67 tests, all accepted. A wider CPU sweep
rejected 27 of 4,808. Keep the existing render hook.

Instead, limit the number of insertion shifts to the card
count and fall back to the typed sort on larger changes.
See the [foliage procedure](../knowledge/algorithms/foliage-views.md#oracle)
for inputs and replay. On the two turns with 110 cards, the
median CPU time per hook call fell from 15.70 to 7.31 µs.
A persistent ordinary array cost 13.41 µs and an eight-shift
limit cost 7.25 µs. At yaw increments of 1.013 radians, the
same six-view procedure as the reversals gave 20.60 µs for
the typed baseline and 15.76 µs with the card-count bound.
Half-turns regressed from 29.53 to 31.48 µs. The ordinary
array won there at 13.78 µs. At 10,000 cards the rotation
times of 5.69 and 5.74 ms overlap and the translation cost
was 1.03 µs in both cases. This is a local CPU gain on
small turns. It does not measure frame time.

Repeat `--bridge-turn-trees` at 720p with full sky. All 36
raw hashes, references, sets of filtered hashes and error
records matched D-1176. The 18 order probes agreed and all
144 PNG files matched byte for byte. An additional five-card
check with a prefix covered all 120 permutations, including
22 at the shift limit and 49 falling back to the full sort.
All indices and versions matched.

#### Verification for D-1185 through D-1193

25 December 2026. Formatting and workspace Clippy with all
targets and warnings denied passed. The offline workspace
tests excluding osage-client passed with one test thread per
binary, 2,056 passed and 100 ignored. The test linker wrapper
stripped debug information from test and example executables.
Earlier concurrent runs failed in the bridge signal mock and
in two Paris walker handoff cases concerning the original door
tick and a live mirror. The serial run included all three. No
bridge or simulation changes were made to accommodate them.

The web suite passed 348 tests. The eight cost replays and all
six Chromium software rendering checks passed. Launching the
browser as root in a private network namespace failed. Mapping
the current user in the namespace kept the browser sandbox
enabled. The npm build and 124 tests passed with two chunk
size warnings during the build. Offline cargo-deny passed
with 45 duplicate warnings, five yanked versions and one
unused licence allowance. The knowledge check reported 667
cards and zero findings.

Repeat the unchanged native release control with `--bench
--headless --tier T2 --resolution 320x180 --frames 132` on
SwiftShader, drawing at 272 × 153 on path `d1211e0a72c6afaf`.
Both comparisons with the earlier T2 control returned
`frames_match: true` for all four PNG files using
`python3 tools/attest-bench.py --compare-frames`. Each run
comprised three loading frames, 120 warm-up frames and
nine timed frames. All timed frames missed 16.67 ms.

The reference mean and p95 were 2,325.00 and 5,134.55 ms.
An interrupted wall-clock interval made the first comparison
unusable for timing (10,571.22 and 80,231.37 ms). The repeat
returned 3,215.10 and 4,381.62 ms. It was paused during
warm-up to run the serial tests. CPU load and affinity
varied. This checks native image stability only. The native
control does not exercise the web changes. Frame pacing
and input latency remain unverified on physical tiers.

### D-1194 — Keep relief during short changes in texture priority

25 December 2026. Repeat the [two-finish workload](../knowledge/algorithms/surface-stream.md#oracle)
in Chromium 155 with SwiftShader WebGL2 and Three.js r187.
Use the real worker and wait for its reply before the next
update. Keep the 64² grant, the one-plane upload limit and
the two visible requests. Prime the shared DFG texture with
one untextured standard material before comparing allocations.
With these requests, disabling `protectBases` isolates the
previous behaviour. Neither finish is idle.

Draw two front-facing planes sized by the limestone recipe at
128 × 64 with no antialiasing and a 54° vertical field of view.
Place the centres 32 pixels either side of the optical axis.
For projected width p, set depth to 32 × 5.2 / (p × tan 27°)
metres. Use paired channels with metric relief, falling back
to the recipe mean for a missing base. Use a directional light
(0xffefd7, 4) at (0.1, 2, 0.34) and hemisphere lighting
(0xf1f8ff, 0xd3c5b5, 0.46). Alternate 50 and 40 px every two
updates, starting with the warm-up pose. Compare the two
images at **each identical pose**. Separately compare each
image to the same pose with both maps resident, rendered
outside the measured pool.

| Layout | Peak bytes in either run | Unequal pairs out of 30 | Changed pixels summed over pairs | RGB RMS error against both maps |
| --- | ---: | ---: | ---: | ---: |
| Separate | 32,766 | 1 → 0 | 556 → 0 | 5.6504 → 4.0926 |
| Packed | 21,844 | 29 → 0 | 16,011 → 0 | 5.3149 → 4.0908 |

RMS uses 262,800 covered byte channels per run. Most differences
within pairs were small. Only two pixels in each control exceeded
16 codes on any channel, with peak 18. The new images matched the
reference with A alone throughout. At least one surface had nonzero
relief on 60 of 60 updates, up from three, with no new work after
warm-up, down from 29 worker requests and 28 uploads. Only one
of the two surfaces fits. This is a pressure test of the shared
stream. The visit's single limestone recipe cannot reproduce it.

After the 60 observations, keep B in front. It already led
for the last two observations. B first appeared after four
extra updates instead of two with separate maps and three
instead of one when packed. All four runs matched the B-only
image after 16 extra updates. Workers ended and live geometry and texture counts
returned to the primed values without GL errors. Slower
oscillation can favour the old policy. Switching every six
updates in the CPU replay reduced the sum of widths served
from 2,010 to 1,830 px and 2,460 to 2,280 px respectively.
Check visibility changes, strong demand and tight byte limits
with `node --test crates/osage-procedural/web/surface-{budget,stream}.test.mjs`.

### D-1195 — One density choice per displayed view

25 December 2026. Repeat D-1190 with Three.js r187 and the 78
column transforms from graded S6 (manifest `6a9de9a9`, receipt
`87ac026a`). Read the profile selections from the real batch
hooks on the CPU. Use light at 717 × 420 (aspect 574/336)
and 1280 × 720, full at 1920 × 1080 and 2560 × 1440. Keep
the vertical field at 64° and the density divisor at 1.15.
At each of 21 evenly spaced eyes from station 37 to 38,
looking along bearing 38, use four independent histories.
Floor both source dimensions at each scale.

- Start at 2, then ten draws at 0.65 and one at 1.
- Start at 1, then 0.65, six at 0.5, 0.65 and 1.
- Start at 1, then 0.5, twice at 0.65 and 1.
- Start at 1, then four at 0.65 and one at 1.

Add the 71-view walk from D-1190 and repeat the second
sequence with a 5 mm film offset and eye fraction i/8 for
zero-based draw i. This gives 774 presentations per display.
Record disagreements over **all** profile IDs, including
culled instances. Compare each disturbance separately.

| Disturbance | Per-draw stepping | One step per presentation |
| --- | ---: | ---: |
| Two consecutive reads of the same view | 1,796 | 0 |
| Left and right tiles split at floor(0.37 × width) | 1,830 | 0 |
| A full-size probe after each draw, compared with one draw per view | 10,582 | 0 |

All 241,488 selections in the new main pass matched D-1190
with a single draw. Reversing tile order, reading a mirror,
drawing shadows and cancelling a step preserved the result.
No choice was coarser than direct pose selection and growth
matched it immediately. Cancellation discards the density
step only. All draws still have to observe the same pose.
See `node --test crates/osage-hologram/web/instance-detail.test.mjs`
for boundary, failure and camera isolation cases.

### D-1196 — Start the descent at display resolution

The walk columns below count the peak number of profile
changes among columns seen on adjacent draws and the extra
submitted column triangles summed across 40 moving draws.
The last two columns measure the extra triangles on the
first 65% draw, summed over the 21 fixed eyes. The denominator
in each comparison is pose retention without stepping.

| Height | Peak changes | Walk cost | From 2× | From display |
| ---: | ---: | ---: | ---: | ---: |
| 420 | 3 → 2 | +0.39% | +42.13% | +8.34% |
| 720 | 5 → 3 | +0.49% | +75.27% | +12.88% |
| 1080 | 8 → 4 | +1.11% | +89.97% | +17.51% |
| 1440 | 9 → 4 | +2.36% | +101.58% | +22.32% |

Keep `walk-detail=stepped` opt-in on profiled views using
the fixed canvas resolver. The approach gives up the
intermediate steps between supersampling and display size.
It can still add substantial work to the first reduced draw.

Run the [viewport check](../knowledge/oracles/render-modules.md)
with `--bridge-viewport`. On the station 37 eye with bearing
38, full profiles and display ratio 1.25, the ordinary and
double-resolution starts submitted 24,508 and 28,908 column
triangles at 717 × 420 and 1434 × 840 respectively. Both
then submitted 23,628 on the first 466 × 273 draw and 20,060
on the next four. All five moving hashes matched between
runs. Each stop recovered its own starting hash. Each main
view submitted 75 columns. The 640 × 360 mirror and fixed
shadow profile stayed independent. The normal pointer,
resolution retry and turn checks also passed.

#### Verification for D-1194 through D-1196

Formatting, workspace Clippy with warnings denied, 356 web
tests, eight cost replays and six standalone software WebGL
checks passed. The npm build emitted two chunk size warnings
and 124 tests passed. Offline cargo-deny passed with 45
duplicates, five yanked versions and one unused allowance.
The unchanged Rust sources retain the preceding serial test
result of 2,056 passed and 100 ignored. The knowledge check
reported 667 cards and zero findings.

Compare the unchanged headless T2 native control with the
preceding run at 320 × 180 over 132 frames on SwiftShader.
All four PNGs matched on path `d1211e0a72c6afaf`. Mean time
rose from 3,215.10 to 5,236.52 ms and p95 from 4,381.62 to
12,847.37 ms. All nine measured frames in each run missed
16.67 ms. Load and processor affinity differed. This native
control does not exercise the web renderer. Physical frame
pacing and input latency remain unmeasured.

### D-1197 — A larger panel that repeatedly loses the rank bonus

Use the same D-1194 warm-up. Then keep A at 40 px and repeat
50, 44 and 44 px for B. Although B always requests more,
A's score recovers on the third observation. The initial
confirmation rule consequently denied B all 60 updates.
Counting losses while B stays larger gives B the slot on
the fifth observation, its third win. It appears on the
sixth when packed and seventh with separate maps. Without
confirmation, B appeared on the third and fourth observations
respectively. Replacing the final 44 with 40 or 39 kept A's
original maps for all 60 observations with no new work.

Enumerate eight successive widths for B from 41, 44 and 50
at the same boundary. Start with one grant to A and its
previous demand of 50. Try both insertion orders and both
layouts. Stop on the first change of grant. Over 158,112
budget decisions, B won exactly on its third ranking win
in 20,356 sequences. The remaining 5,888 sequences never
reached three wins. Every plan granted exactly one base.
This test isolates the priority rule. A raw advantage
that never clears the retention bonus can still wait for
settlement. Replaying the original browser test reproduced
all D-1194 captures and counts byte for byte.

### D-1198 — Shrink the display before moving

Run the viewport check again, now presenting the same pose
at 1435 × 840 before the 14 draws of D-1196. Shrinking
immediately reduced the 75 submitted columns from 28,908
to 24,508 triangles. The full sequence, including all image
hashes, matched the original run started at 717 × 420.
The CPU survey in D-1195 was unchanged. Unit tests also
cover resetting a single camera while preserving its pose
history, refusing a reset within a draw and handling a
rejected promise after a synchronous call error.

The final run passed 328 shared web tests and 32 route tests,
including 59 budget and stream tests and 39 instance detail
tests. The six standalone software WebGL checks passed after
bringing up loopback inside the isolated network namespace.
The repeated npm build and all 124 tests passed with the
same two chunk size warnings. The physical performance
limitations recorded above still apply.

### D-1199 — Keep the shared 1.15 step

25 December 2026. Repeat D-1195 on the same S6 manifest and
receipt. Also move the 71-view path to either side in half-metre
steps from 0.5 to 10 m along the normalized cross product of
bearing 38 with world up. These 40 lateral paths are geometry
probes with no collision or gameplay claim.

At 420, 720, 1080 and 1440 pixels high, 1.18 instead of 1.15
reduces the first-draw overhead across 21 fixed eyes from
8.34 / 12.88 / 17.51 / 22.32% to 7.25 / 11.50 / 15.85 / 20.19%.
It retains the 2 / 3 / 4 / 4 peak on the central path and the
same total number of replacements. However, the peak increases
on 2 / 12 / 12 / 35 lateral paths respectively. At 1440p the
worst of these goes from four simultaneous changes to six.

Replay the first four moving draws in both directions as in
D-1190. Add stepped pose controls using 1.1575, 1.16, 1.18,
1.20, 1.25 and 1.30. Keep the mirror fixed. Count pixels
changing by more than 16 codes on at least one channel when
replacing geometry at the same camera pose. The 1080p peak
on these eight frames is 208 with direct pose, 73 with 1.15,
106 with the next three settings and 142 with the last three.
At 720p the sums for direct pose, 1.15 and 1.18 are 170,
142 and 180.

With the D-1198 reconstructed view at 717 × 420, the first
moving image at 1.18 still equals the image at 1.15. Moving
to 1.25 reduces 23,628 triangles to 20,940. Against the
starting profiles replayed at 466 × 273 the count rises from
47 to 57 pixels. Against full geometry it rises from 337 to
347. The ten strongly changed pixels between the two stepped
choices lie at x = 705 to 712 and y = 0 to 14.

Capping only the first boundary at 1.30 times actual density
saves 2,688 triangles on the first 1440p draw. With a 0.5 m
lateral shift this increases the peak at the three larger
heights from 2 / 3 / 3 to 3 / 4 / 4. A fixed per-placement
fraction of the interval from actual to stepped density also
fails. Hash the three little-endian doubles of the world
centre and divide the low unsigned 32 bits of the first
little-endian SHA-256 word by 2³². The peak becomes
2 / 4 / 6 / 7. Reversing the placement order preserves these
results. A bit-reversed index instead gives 2 / 4 / 7 / 6
in one order and 2 / 4 / 5 / 6 in the other. Eight coincident
centres still switch together with a world-position key.
Keep the existing selector and opt-in setting.

### D-1200 through D-1203 — Restore joints on coarse limestone

25 December 2026. R3 and R11. Use the existing
[limestone check](../knowledge/oracles/render-modules.md#limestone)
and the [joint reconstruction](../knowledge/algorithms/surface-relief.md#optional-limestone-joints).
The ordinary relief hook remains the default. Run
`node tools/check-render-modules.mjs limestone` in the
isolated software browser. Repeat `compareLimestone` with
the six room and surface pairs from `bench-surface-bevel.mjs`.
Use the same direct 512² version 1 reference as D-1140.
Both candidates read exactly the same version 2 texture.

| Width | Reduction in normal RMS | Lit along X | Lit along Y |
| ---: | ---: | ---: | ---: |
| 64 | 57.24–59.55% | 21.99–24.30% | 40.44–46.79% |
| 128 | 52.45–53.59% | 26.63–27.62% | 38.48–46.60% |
| 256 | 15.14–21.31% | 16.03–17.68% | 2.99–15.17% |
| 512 | identical | identical | identical |

The ranges include both signs of each light. All 64 vertical
joints passed the two-pixel normal check for each key. The
five full-size images matched byte for byte. The result
depends on the objective. Against a 4 × 4 box reduction of
the finest heights at room 127, surface 0, the 128² Y errors
increase from 1.51–1.52 to 15.61–15.62 codes. Retain the
ordinary hook for reproducing a deliberately low-pass height.

#### Camera and mip transitions

For the initial horizontal-only trial on a 128² crop of a
repeated wall, the RMS residual of eight Y steps of 1/8 pixel
at resident width 256 increases from 3.241 to 3.419 codes.
Interpolating a four-unit ramp sampled at odd recipe
coordinates lowers it only to 3.391. At half weight, the
interpolated and continuous readings give 2.999 and 3.100.
The continuous version has lower static error on this crop
at 64 and 128, needs four fewer coefficients and gives fewer
large changes on the second promotion. Keep the continuous
profile with half weight at 256. At full weight on coarser
tiles the common attenuation is 0.75. Fade to zero by eight
recipe units per screen edge.

With the ends of the stones restored, repeat over the centre
of a single period. The table gives temporal RMS against
moving the full 512² version 2 tile. Native and paired
filtering agreed on this axis-aligned crop.

| Resident width | Moving and lit along X | Moving and lit along Y |
| ---: | ---: | ---: |
| 64 | 2.548 → 1.323 | 3.789 → 3.259 |
| 128 | 2.586 → 1.345 | 3.692 → 3.384 |
| 256 | 2.544 → 1.880 | 3.241 → 3.101 |

On an eight-period plane with the same central crop, force
the WebGL minimum mip and the corresponding relief metadata
between draws. Compare the old level and the first promoted
draw at floors zero and one. Repeat at half height with
floors 0.5 and 1.5. All promotions match. At 128 and 96
projected pixels per period in height, the corrected and
ordinary paths agree at both square and physical aspect,
including four quarter-pixel phases. This does not imply
agreement at every intermediate scale. During the six
steps of the first fade, RMS under the Y light fell from
1.847 to 1.268. The worst channel change increased from
12 to 22 codes, with 19 pixels above 16 instead of zero.
The next two fades changed 85 and 205 pixels above 16,
down from 698 and 281.

#### Packed wall and cost

Use a 1080 × 608 perspective image at 49° vertical field,
eye (0, 0.14, 2.1) facing the origin. Rotate a plane of
three periods each way by 0.4 radians around Y. Use UVs
from (−1.04, −1.07) to (1.96, 1.93), room 127, surface 0,
paired colour and height taps, a directional light from
(−0.65, 2, 1.3) at 0xffebce and 3.8, and a hemisphere
0xddefff / 0xc0ad99 at 0.48. Measure RMS against the
512² packed tile. Compare whole frames including the
seams. Release each binding and verify the ordinary
material returns its exact pixels when reattached.

| Width | Nominal texture bytes including mips | Ordinary RMS | Corrected RMS | Pixels above 16 |
| ---: | ---: | ---: | ---: | ---: |
| 64 | 21,844 | 22.95 | 12.74 | 177,544 → 105,656 |
| 128 | 87,380 | 18.53 | 10.66 | 137,705 → 83,759 |
| 256 | 349,524 | 10.92 | 9.06 | 71,762 → 56,044 |

At 64², correcting only horizontal courses gives 14.76.
Including vertical ends without easing at intersections gives
12.83. Easing but reducing the end correction by a third
gives 13.19. The selected response reduces error by another
13.7% relative to the horizontal trial. Fine grain remains
absent on the small tile. The new response adds 40 bytes of
uniform values with no new texture or geometry.

Time batches of six 128² draws with one final readback on
Chromium 155, Three.js r187 and SwiftShader. Alternate order
for 16 pairs after four warm-up pairs. Use the Y light and
a 0.375 pixel offset. On the repeat, median time per draw
at 64² rose from 11.42 to 12.65 ms with native gradients
and 5.84 to 6.86 ms with paired taps. The median paired
increases were 7.5% and 15.1%. Even at 512² with no image
change the paired path took 5.93 and 6.93 ms. The first run
under different load gave 14.6% and 22.5% increases at 64².
These are synchronous software measurements. No automatic
tier enables the extra work.

#### Verification for D-1199 through D-1203

Formatting and workspace Clippy with warnings denied passed.
The 364 JavaScript tests and 124 npm tests passed. The build
reported two chunk size warnings. The 72 targeted tests
passed again after strengthening the joint check. Offline
cargo-deny passed with 45 duplicates, five yanked versions
and one unused allowance. Rust sources are unchanged since
the serial workspace result of 2,056 passed and 100 ignored.

The unchanged release headless T2 control used 320 × 180
for 132 frames on SwiftShader. All four PNGs matched the
preceding run. Mean and p95 were 5,236.52 and 12,847.37 ms
before, 6,291.78 and 13,927.28 ms after. All nine timed
frames in each exceeded 16.67 ms. The runs overlap other
software rendering work. The native control does not use
the web shader and does not establish physical frame pacing
or latency.

### D-1204 through D-1207 — Skip inactive joint code after warming both passes

26 December 2026. Compare the [limestone shader](../knowledge/algorithms/surface-relief.md#choosing-a-program)
with the D-1203 uniform branch. For mapped draws keep one
program by default. With `{specialize:true}` select the
metric path when the weight is exactly zero. Change the
material version only on a change of state. The room seed
and wear remain uniform data. No change to a default
experience, simulation or local quality tier.

#### Cold compilation and reuse

Use the D-1203 moving chart, Y light and 0.375 pixel phase
on an eight-period plane. Compare ordinary metric relief,
D-1203 in its own program cache namespace, and the explicit
selector on the same pair of colour and height textures.
Initialize textures first. Draw at 64 then 512 twice and
return through a fractional floor. The old and selected
shaders must give identical bytes. Each subsequent batch
has one untimed draw and six measured draws with one final
readback. Rotate through the six orders of the three
materials once to warm up and three times to measure.
Use Chromium 155, Three.js r187 and SwiftShader. The table
reports two runs of the explicit option at 512².

| Filter and run | Metric median ms | D-1203 median ms | Selected median ms | Median change within triplets | Faster than D-1203 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Native 1 | 13.65 | 14.17 | 13.88 | −1.2% | 9/18 |
| Native 2 | 14.65 | 15.19 | 13.92 | −10.1% | 12/18 |
| Paired 1 | 10.14 | 11.85 | 10.53 | −11.7% | 16/18 |
| Paired 2 | 8.68 | 10.85 | 9.16 | −12.7% | 17/18 |

At 64² both still evaluate the joints. The paired change
ranged from +5.5% to −6.0%. The first paired 512² draw
including compilation took 546 and 360 ms, against 40 and
17 ms on the existing program. Earlier trials under load
also gave smaller warm gains of 6.1% and 3.9%. Concurrent
software rendering limits the timing evidence. Do not
admit a cold program change during a frame on these data.

Repeat the D-1203 wall, both directions of the motion test
and the six-key chart. Image results are unchanged. On the
192 × 128 central crop of the wall, attach packed colour
with a preview, channel filtering and joint relief in all
six orders with both height filters. Start without maps,
visit all four sizes, evict and restore the maps, and vary
the minimum mip including half levels. All 204 readbacks
match the single joint shader. With a preview the candidate
uses three programs per material and pass, the control two.
The [browser oracle](../knowledge/oracles/render-modules.md)
now also checks program counts and exact pixels on return.

#### Two views of the quay

Use the graded S6 inputs with manifest prefix `6a9de9a9`
and receipt prefix `87ac026a`. Temporarily bind version 2,
room 127, surface 0 on the detailed bank, with varied stone
colour, paired taps and anisotropy 4. Retain the sun and
planar reflection. Hold X and Z at (144.7, −149.25), looking
towards (146.89, −148.13). Use eye and target heights of
(−2.36, −2.46) for the joint and (−5.15, −5.6) near the
water. Compare the **effect of correcting joints** against
ordinary metric relief on the same version 2 maps. Use the
unclamped 512² tile as reference. Screen RMS is over all
1280 × 720 RGB byte values. The last column uses linear
RGB in the 640 × 360 reflection from the lower position.

| Width | Joint view RMS | Water view RMS | Reflection RMS |
| ---: | ---: | ---: | ---: |
| 64 | 18.16 → 11.40 | 14.36 → 8.93 | 0.03124 → 0.02408 |
| 128 | 13.94 → 9.05 | 11.12 → 7.15 | 0.01998 → 0.01627 |

The selected program preserves D-1203 screen and reflection
values. A 512² map at floor one agrees with 256². Return to
floor 0.5 reproduces the first clamped image. The full tile
at zero floor matches ordinary relief. Across 40 draws the
candidate has two mapped programs per target and four in
total. The second view causes no new compilation. The ten
saved images and all screen and mirror checksums agree on
repeat. The route keeps its original material. These
close-ups do not measure responsiveness on a crossing.

#### Alternatives left out

D-1205 shared probe arithmetic on a packed plane. In two
runs of 12 pairs of four draws after four warm-up pairs the
median changes for 64, 128 and 256² were +1.5%, −5.6% and
−5.0%, then +0.6%, −5.2% and −0.4%. All 66 valid image
comparisons agreed. With a deliberately separate height
texture offset by 1/64 on a packed plane, 17,032 of 24,576
pixels changed. Retain independent UVs for the height taps.

D-1206 tested a 12-unit guard when the coarsest weight
vanishes, sharing the maximum derivative length, and both.
All 162 checks agreed, including UV offsets of 2,048 and
fractional floors. A constant 12-unit guard changed 202,903
pixels on the full 64² wall. The conditional guard cost
10.2% more at 64² with paired taps, then saved 7.2% and
4.0% at 128 and 256². The derivative change alone added
18.5% at 256² with paired taps. The combination cost 18.3%
more on the native 64² case. Keep the existing support and
derivatives pending a repeatable gain.

#### Verification for D-1204 through D-1207

The six WebGL checks, 367 JavaScript tests and 124 npm tests
passed. Formatting, workspace Clippy with warnings denied,
the build and offline cargo-deny passed. The build reported
two chunk warnings. Cargo-deny reported 45 duplicates,
five yanked versions and one unused allowance. Rust sources
are unchanged since the previous serial workspace test
with 2,056 passed and 100 ignored.

The release T2 SwiftShader control ran headless for 132
frames at 320 × 180. All four PNGs matched the preceding
control. Mean and p95 were 6,291.78 and 13,927.28 ms before,
4,545.87 and 7,841.30 ms after. Nine of nine then eight of
nine timed frames exceeded 16.67 ms. This native renderer
does not exercise the web shader. Neither test establishes
cadence or input latency on physical PCs.

### D-1208 and D-1209 — Prepare mapped relief during loading

26 December 2026. A coarse tile and a full tile select
different relief programs. Each program can also run
with the other tile bound. With
[explicit specialization](../knowledge/algorithms/surface-relief.md#preparing-a-batch-before-display),
call `warmLimestoneRelief(sources, draw)` once per stable
loading configuration. Keep each detailed material on its
own current maps. Submit the opposite program first and the
natural one second. The caller must prevent either loading
draw reaching a live display. No tier opts in automatically.

#### Separating preparation from first use

Use the eight-period D-1204 chart at 128 × 128 with the
paired filter, the Y light and 0.375 pixel phase on
Chromium 155, Three.js r187 and SwiftShader. Start a fresh
browser for each method, three times each. No parallel
shader compile extension was present. Attach 64² first.
Except for the two-tile control, create the 512² pair only
after the first displayed 64² draw. Time preparation and
each draw through synchronous readback. Exclude generation
and texture initialization. The table gives medians in ms.

| Method | Preparation | First 64² | First 512² | Return 64² | Return 512² |
| --- | ---: | ---: | ---: | ---: | ---: |
| No preparation | 0 | 235.4 | 166.8 | 14.1 | 12.5 |
| Three.js compileAsync | 47.9 | 199.0 | 168.3 | 13.7 | 12.6 |
| One tile, empty scissor | 338.3 | 42.2 | 36.5 | 21.2 | 20.1 |
| One tile, one pixel | 374.7 | 13.7 | 36.5 | 20.0 | 17.6 |
| One tile, full draw | 388.9 | 13.8 | 34.2 | 20.4 | 17.8 |
| Real 512² then 64² | 405.8 | 13.9 | 12.2 | 19.8 | 17.1 |

All 18 trials agreed on the hashes by size. Without
preparation both first views compiled. With `compileAsync`
the first 512² view still compiled. All four draw methods
eliminated both visible compiles. The one-pixel first 64²
draw ranged from 13.4 to 22.6 ms and its first 512² draw
from 33.3 to 56.2 ms. The two-tile method still gave the
lowest first 512² cost, 12.1 to 12.3 ms. Across all trials
the median CPU bake took 30.2 and 249.4 ms for 64 and 512,
and initialization through readback took 6.1 and 6.3 ms.
Deferring the fine tile defers these costs too.

Clear to 0xe418c6 before preparation and count changed
pixels. The empty, one-pixel and full loading draws wrote
zero, one and 16,384 pixels respectively. The two full
draws with a single tile differed at 6,944 pixels. Only the
second reproduced the first visible frame. A one-pixel
scissor can still write that pixel. The caller owns a
disposable loading view and must restore its state.

In a 256² chart of four packed finishes use room/surface
pairs 127/0, 22/99, 4021/7 and 0/19, one quadrant each.
Two submissions with the four 64² maps gave eight material
compile callbacks and only two shared WebGL programs.
Switching among eight combinations of coarse and full maps
added no specialized programs. All frames agreed with the
single-program joint correction.

#### Screen and mirror

Use the two S6 views from D-1204 in reverse order. Fit the
bank profile before attaching the material, with no full
tiles prepared. Keep the simulation at tick zero. Force
both screen and reflection during each loading draw. Time
each submission through a one-pixel read, then check all
screen bytes and the floating point reflection separately.
On each view draw 64², 512², floor 0.5, floor zero and
64² again. Refresh shadows on return.

With no preparation the first screen and mirror compiled
two wall programs at 64² and two more at 512². Submission
took 2,612 and 1,746 ms respectively. The original two
loading draws took 4,456 ms together. The first 64² and
512² submissions took 987 and 1,027 ms. With the target
check the loading calls took 4,225 ms together, followed
by 917 and 874 ms. Only the 32,766-byte pair was resident
during preparation. It left the texture count at 16 and
advanced no tick. The 2,097,150-byte pair was created
later, taking 366 ms to generate and 1.6 ms to initialize
in the last run. These figures are nominal mip payloads.

Four wall programs were prepared across two targets. The
ten following draws had no shader compilation or program
link on either run. All twenty checksums agreed with the
earlier views. Disposal returned to 14 textures. Each
whole-scene run is a single software sample under varying
load. Preparation shifts work out of the first views and
can increase total time.

As a negative control keep the mirror clean for the second
loading call. With the camera unchanged only the screen
redrew. D-1209 rejected the changed set of targets. Forcing
the following visible draw despite that rejection incurred
one late mirror compilation. Retrying both loading calls
with both targets restored all checksums. The caller must
also guard against a target absent on both calls.

#### Verification for D-1208 and D-1209

Run `node --test crates/osage-procedural/web/surface-relief.test.mjs`
for the batch, renderer, target, binding and failure cases.
Run `node tools/check-render-modules.mjs limestone` for two
mapped programs before the Y sweep and zero subsequent
compilations. The X sweep still exercises cold selection.
The six WebGL checks, 370 JavaScript tests, 124 npm tests,
formatting and workspace Clippy with warnings denied passed.
The build passed with two chunk warnings. Offline cargo-deny
passed with 45 duplicates, five yanked versions and one
unused allowance. No Rust changes since the serial suite
with 2,056 passed and 100 ignored.

The release T2 SwiftShader control ran headless at 320 × 180
for 132 frames. All four PNGs matched the previous run.
Mean and p95 were 4,545.87 and 7,841.30 ms before, 4,706.44
and 7,747.48 ms after. Eight of nine timed frames exceeded
16.67 ms in both runs. The native control does not use this
web material. Frame pacing and control latency on physical
PCs remain open.

### D-1210 through D-1214 — Generate the same texture in rows

26 December 2026. The D-1208 cold chart still spent a median
249.4 ms generating a separate 512² pair. Compare the scalar
D-1144 and D-1150 implementation at D-1209 with
[regular noise rows](../knowledge/algorithms/surface-pyramid.md#sampling-a-regular-grid),
the same point sampler for previews, and a
[one-row projection](../knowledge/algorithms/surface-plane.md)
for packed output. Use the same keys, quantization and
worker messages. Keep all existing recipes and quality levels.

#### Calculation and storage

A 512² limestone level has three regular noise fields. The
scalar path evaluates four lattice points per field and pixel,
3,145,728 evaluations. With two rolling rows the number is
(128+1)(64+1) + (32+1)(16+1) + (512+1)(256+1) = 140,787.
This includes the repeated endpoints. Compute the joint
offset and stone once per column of the eight courses. For
oak, two regular fields and the squared cut depth per board
can be reused while fibres and streaks still bend per pixel.
The enamel fields all use regular rows.

For the bounded integer split, add the parity of the lower
integer before the arithmetic shift and use a single lower
bound to compute both limits. Across 1,303,562 input
combinations the result agrees with D-1209. An early exit
using a bitwise OR won slightly more on ordinary parents,
but lost 5–9% in the isolated test on extreme parents.
The selected bounds saved 33–37% in the isolated loop and
3.9–5.5% for complete limestone octaves, with a gain on
saturated parents as well.

At 512² a raw child used to cost 1,572,864 temporary
typed-array bytes before projection to the two retained
colour components, with or without relief. Writing directly
to the final plane removed that allocation. The extra
per-pixel layout check slowed separate 512² generation by
4.7%, 12.9% and 10.5% for limestone v2, enamel and oak in a
ten-pair CPU repeat. A reusable row kept those changes
within 2.2% and used 3,072 bytes for projection. Count
constructed typed-array payloads separately from output,
parents, allocator overhead and total process memory.

| 512² refinement | Sampling scratch | Packed scratch including projection |
| --- | ---: | ---: |
| Limestone | 20,992 B | 24,064 B |
| Oak | 16,384 B | 19,456 B |
| Enamel | 18,432 B | 21,504 B |

The separate format now needs the sampling rows. The
returned child still uses 1,572,864 bytes for the pair,
1,048,576 bytes for RGBA or 524,288 bytes for RG. No
change to transferred bytes or GPU storage.

#### Warm thread cost

Use Node 26.12 on one logical CPU. Load independent copies
of the scalar and final modules. Cycle through the six
room/surface keys of `bench-surface-bevel.mjs`. Build the
parent once per key and cell, compare both outputs, warm
four pairs, then alternate order for 16 timed pairs.
Use `process.threadCpuUsage()` and retain an output byte.
Average six bases per timer at 64², three at 128² and one
at each larger size. Report median times and the median
of paired percentage changes. Every row below improved in
all 16 pairs.

| Operation | Scalar ms | Rows ms | Paired change |
| --- | ---: | ---: | ---: |
| Limestone v2 base 64² through 1² | 9.76 | 8.67 | −11.2% |
| Limestone v2 128² child | 13.44 | 6.89 | −48.7% |
| Limestone v2 256² child | 51.42 | 25.68 | −50.1% |
| Limestone v2 512² child | 250.79 | 116.17 | −53.6% |
| Limestone v1 512² child | 236.81 | 109.74 | −53.7% |
| Enamel 512² child | 166.83 | 72.08 | −56.5% |
| Oak 512² child | 272.59 | 203.45 | −24.8% |
| Limestone v2 complete 512² chain | 314.20 | 148.79 | −52.5% |
| Limestone v2 512² packed RGBA child | 237.13 | 107.24 | −54.5% |
| Limestone v2 512² packed RG child | 225.16 | 99.39 | −55.8% |

#### Cold worker delivery

In Chromium 155 start a fresh module worker per chain on
two logical CPUs. Send the actual `surface-worker.mjs`
requests at 64, 128, 256 and 512 in succession, passing
the previous top level as parent. Start the clock before
creating the worker and stop at each message. Compare
every returned colour, relief and packed byte. Alternate
order for twelve pairs per recipe and layout with the same
six keys. This includes startup, cloning, transfer and
scheduling. It excludes drawing and GPU upload.

The browser process and local server were already running.
With the native renderer stopped, all 12 pairs in each of
the 12 cells delivered 512² sooner. Times are the medians
of cumulative milliseconds for the separate layout. Changes
are the medians of paired differences relative to the scalar
implementation for each layout.

| Recipe through 512² | Scalar ms | Rows ms | Separate | Packed RGBA | Packed RG |
| --- | ---: | ---: | ---: | ---: | ---: |
| Limestone v2 | 298.40 | 214.85 | −27.8% | −26.4% | −26.1% |
| Limestone v1 | 287.55 | 211.95 | −26.5% | −26.0% | −25.8% |
| Enamel | 218.20 | 182.70 | −16.8% | −16.9% | −16.0% |
| Oak | 312.15 | 268.35 | −13.8% | −11.5% | −12.7% |

Intermediate levels varied. Separate limestone v2 arrived
12.3% sooner at 64² and 9.2% sooner at 256². Enamel took
7.0% longer at 128² in RGBA and at 256² in RG. Comparing
two identical scalar implementations over six pairs also
gave a 5.7% apparent improvement for separate limestone v2
at 512² with just three wins. Small changes need a repeat.

With the native software renderer running concurrently,
separate limestone v2 improved from 515.95 to 349.95 ms
at 512² (−33.3% paired). RGBA and RG improved by 30.6%
and 27.1%. Oak in RG had only seven wins at 512² (−1.7%),
and took 10.4% longer at 256². Separate oak took 11.5%
longer at 64². These results support faster delivery of
full detail on this machine. Check first visible levels,
input latency and frame pacing separately on target devices.

#### Verification for D-1210 through D-1214

Run `node --test crates/osage-procedural/web/surface{,-plane}.test.mjs`
for the component tests, including five new checks. Use
`node crates/osage-procedural/web/bench-surface.mjs` and
`node crates/osage-procedural/web/bench-surface-bevel.mjs --time`
for the raw surface controls. An additional differential
run compared 144 refinements and 12 chains spanning 120
levels with D-1209. All 54,525,936 bytes matched, including
cases with saturated and non-opaque parents.

All 375 Node tests in the selected modules and route
passed. The workspace web build passed with two chunk
warnings and all 124 npm tests passed. The six WebGL
reports from `node tools/check-render-modules.mjs` matched
D-1208 exactly on SwiftShader. All ten S6 screen hashes
and ten linear mirror hashes matched D-1204. The route
prepared four programs, compiled no additional variants
and restored day settings.

Formatting, workspace Clippy, knowledge validation and
offline cargo deny passed. The latter reported 45 duplicate
versions, five yanked versions and an unused licence allowance.
The unchanged Rust workspace last passed 2,056 tests with
100 ignored in the earlier serial run.

The native T2 control used SwiftShader at 320×180 for
132 frames. All four saved frames matched D-1208. Of nine
timed frames, eight exceeded 16.67 ms before and nine after.
Mean and p95 were 4,706.44 and 7,747.48 ms before, 3,754.48
and 7,673.22 ms after. This control does not execute the
web worker. Concurrent workloads varied and neither run
establishes frame pacing on a physical GPU.

### D-1215, D-1216 and D-1218 — Keep small crowns on the display

26 December 2026. Compare the existing depth-writing
[foliage](../knowledge/algorithms/foliage-views.md) and its
optional small-card filter. Reuse D-1174's full meshes, calibrated
camera, two headings, linear colours and black/white transmission.
All results here use Three.js r187 and Chromium 155 on SwiftShader.
The device's alpha-to-coverage response matters.

#### What disappears

Cover the centre 16 × 16 pixels of a 32 × 32 orthographic view
with a constant premultiplied quad on black and white. Sweep
alpha from 0 to 255 with an opaque destination. Repeat with
64² and 128² arrays and two perfectly aligned 64² cards.
On the canvas and both RGBA8 and RGBA16F four-sample targets,
the four transitions were at 51, 102, 153 and 204. All 256
centre pixels agreed at every step. The nearest quarter would
change at 32, 96, 160 and 224. Of 256 values, 52 differed.
Two aligned cards at 128 covered the same half of the pixel.
Independent layers would cover about 75%. Single samples switched
at 128. All 6,144 draws kept destination alpha. On the first
24 moving-track midpoints the alpha masks from the actual canvas
and the four-sample target matched exactly.

Rounding opacity in the shader reduced isolated area error at
600 m from 22.12% to 9.96%, with overlap falling from 0.6857 to
0.6516. Ordering adjacent quarters on a 2 × 2 screen lattice
reduced area error to 9.15% but lowered overlap further to
0.6219 and raised peak change from 0.3294 to 0.4247. Applying
a uniform 25% gain to all sizes overfilled a single 212 m crown
by 14.06%. Biasing both texture reads by half a mip level
toward finer detail without changing opacity improved the overlap
of two 600 m crowns to 0.7164, still missing 24.49% of their area.

#### Size-dependent filter

The selected bias vanishes as an aligned card reaches 32 pixels
on its shorter axis. Raise the input to the sample mask gradually
by up to 15% after unpremultiplication. Retain the same geometry,
depth writes, atlas, two lookups, draw and shadow source. See
[D-1218](decisions.md#d-1218--fade-in-a-finer-filter-for-small-multisample-cards).
An offscreen target or canvas must be explicitly selected. The
graded route accepts `tree-filter=detail` alongside either
directional setting and selects only a four-sample canvas.

Run the [D-1174 foliage procedure](../knowledge/oracles/render-modules.md#foliage)
on the graded manifest and receipt. Compare the MS and DetailMS
suffixes in the output `target-cutoffs.json` on both reference grids.
The following full-array rows use the finer 7 × 7 grid and 20
poses per distance. Area reports mean absolute relative error.
RGB measures mean absolute linear colour error and peak measures
the largest change in signed coverage residual per mean area.

| Trees | Range | Area | Overlap | RGB | Peak |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 212 m | 6.40% → 2.48% | 0.7763 → 0.8101 | 0.01315 → 0.01288 | 0.1924 → 0.1709 |
| 1 | 424 m | 13.31% → 4.17% | 0.7316 → 0.7917 | 0.01147 → 0.01128 | 0.2681 → 0.2609 |
| 1 | 600 m | 22.12% → 2.92% | 0.6857 → 0.7563 | 0.00963 → 0.00961 | 0.3294 → 0.3109 |
| 2 | 212 m | 13.15% → 5.15% | 0.7774 → 0.8283 | 0.01605 → 0.01518 | 0.1632 → 0.1605 |
| 2 | 424 m | 23.80% → 6.07% | 0.7098 → 0.8108 | 0.01450 → 0.01279 | 0.2441 → 0.2312 |
| 2 | 600 m | 28.96% → 11.09% | 0.6486 → 0.7756 | 0.01343 → 0.01176 | 0.2924 → 0.2806 |

Four poses lost area accuracy, one lost overlap and 24 lost
RGB accuracy. Of 96 motion steps, 25 were worse. Against the
4 × 4 reference the isolated 424 and 600 m tracks had slightly
higher mean colour error. Peak change for two trees at 424 m
rose from 0.2527 to 0.2570. This misses the full D-1215 target
across both references. Keep the filter optional. Sorted partial
coverage remains useful in the single-sample mirror.

#### Additional directions and drawing grids

Keep the full atlas and the 7 × 7 reference. At 240, 480 and
555 m use 29.75°, 60.125°, 291° and 331° for a single tree and
−8°, 4°, 175° and 182° for the pair. Keep the original range
and angular steps and move the crop by 0.25 and 0.15 pixel per
step. Reproject onto three grids with 120 poses each.

| Grid | Mean area error | Mean overlap | Mean RGB error | Peak |
| --- | ---: | ---: | ---: | ---: |
| 640 × 360 | 17.66% → 5.15% | 0.7275 → 0.7944 | 0.01269 → 0.01194 | 0.3489 → 0.3156 |
| 832 × 468 | 12.93% → 5.06% | 0.7543 → 0.8075 | 0.01345 → 0.01269 | 0.3195 → 0.2636 |
| 1280 × 720 | 8.78% → 3.66% | 0.7797 → 0.8092 | 0.01479 → 0.01436 | 0.2443 → 0.2231 |

All 18 groups by tree count, range and grid improved on mean
area error and overlap. Three groups had larger peak changes.
The filter adds derivative calculations and can fetch finer mips.
Sample thresholds, bandwidth and frame pacing on hardware remain
open. These masks bound the isolated error of the proxy. The
displayed street can contain other occluders.

### D-1217 and D-1219 — Ground light beside recessed supports

26 December 2026. A [graded viaduct](../knowledge/modules/viaduct-profiles.md)
column can continue below the road. None of the 78 bases in the
sky snapshot met the 2 mm flush condition. Beneath the recessed
plinth, the road is hidden yet its map texels contribute to the
filtered sky term on exposed asphalt nearby.

#### Inputs and verification

Send the twenty vertices at the foot of the straight vertical
strips, the bottom elevation and the start of the bevel as
[explicit solid supports](../knowledge/algorithms/sky-visibility.md).
Keep the directional caster, receiver triangles, sky directions,
colour meshes, R8 storage and lighting shader. On the light
and full grids respectively, 1,316 and 2,572 texel centres were
inside those solids. The grade guard excluded four and 24. A
sample is eligible only inside the loop, more than 2 mm from
its horizontal caps, fully dark, with continuous nearby heights.
Propagate no value beyond the first interior ring. The final
rule changed 1,073 and 1,496 bytes, all inside this ring.

Run the paired S6 profile bench with the D-1161 manifest and
receipt. It reconstructs the worker inputs, compares direct
and locally bounded projection, then replaces the 200-triangle
column envelopes with the 1,124-triangle middle detail. Check
the whole field and the 13 × 13 neighbourhood at each foot.

```sh
node --test crates/osage-hologram/web/sky-visibility.test.mjs worlds/ville-paris/visit/route/check-viaduct-profiles.mjs
python3 -B worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-profiles "$RECEIPT"
```

For the independent reference, take retained placements 4, 5,
50, 51, 54, 55, 72 and 73 in zero-based index order. At each
face centre transform the local point at 0.342 m plus clearance
on the corresponding signed axis. Use 1, 4, 8, 16 and 40 cm.
Start 0.1 mm above the highest upward road hit. Reuse the
[polar ray calculation](../worlds/ville-paris/visit/route/check-sky-reference.mjs)
with 128 radial and 128 azimuth samples and two-sided triangle
intersections against the envelope. Acceleration boxes reject
groups only. Compare the bilinear field at these same points.
The close set contains 96 points through 8 cm. Mean and p95
are absolute errors in the fraction of diffuse sky visible.

| Decreasing slope used inside solid | Light mean | Light p95 | Full mean | Full p95 | Largest mesh difference, R8 codes, light / full |
| --- | ---: | ---: | ---: | ---: | ---: |
| No explicit solid | 0.10851 | 0.29954 | 0.10047 | 0.29891 | 8 / 5 |
| Constant | 0.05532 | 0.12304 | 0.03251 | 0.08864 | 8 / 5 |
| Quarter | 0.04780 | 0.11086 | 0.02610 | 0.07585 | 8 / 7 |
| Half | 0.04023 | 0.09719 | 0.02020 | 0.06093 | 9 / 8 |
| Full | 0.02680 | 0.07129 | 0.01390 | 0.03819 | 13 / 11 |

The full slope failed the original maximum difference below
0.04, first observed in the light profile bench. Three quarters
still gave 11 codes on that grid. Five eighths gave exactly ten.
Keep half for headroom under this limit. Both grids more than
halved the mean close error. Signed bias changed from −0.10844
to +0.02768 and from −0.09967 to +0.01793. Individual samples
can now be too bright. Ten light and eleven full cases regressed
by at most 0.03980 and 0.02198. At 40 cm all probes were unchanged.
Repeating against the middle geometry with 4,096 rays per point
gave close mean errors of 0.04224 and 0.02216.

The shapes occupy 26,208 bytes of input and the worker uses
2,048 bytes to project one loop at a time. In the initial
full-slope trial the median paired thread cost of adding the
loops was +2.64% for light and +0.64% for full. There were
only four and two pairs, with one light increase of 4.92%.
This cannot certify a 3% ceiling. All work happens during
preparation and the same map serves the screen and mirror.

#### D-1220 — Placement, rounding and images

The half slope can leave a lone diagonal estimate between
integer codes. For donors 232 and 253 the result is 221.5.
Round it to 222, consistent with the axial path. The correction
did not change either measured S6 field. Reconstruct the lower
rings independently from the placed profiles and compare all
78 loops. Pin both resulting field digests in the profile check
so that an equal placement error in two projections fails.
The controls without supports still match the earlier fields.

Compare five recorded poses in both tiers against D-1161 with
the same manifest and receipt. The ten original images matched
pixel for pixel. In the ten automatic images the only changes
were increases in RGB. Alpha, day checks and reported geometry
counts in the display, shadow and mirror passes were unchanged.
At the foot, 2,022 pixels at 1280 × 720 and 3,361 at 1920 × 1080
changed. Of these, 111 and 384 changed by more than 16 codes
in a channel. The largest increases were 25 and 37. The ray
comparison above measures diffuse visibility before shading.
The images measure the footprint of the change on screen.

### Seeded pavement study

26 December 2026. A separate CPU prototype tested whether
[the shared surface pyramid](../knowledge/algorithms/surface-pyramid.md)
can preserve contrast across detail levels. The S6 sunlit
fallback here uses a 512 × 512 grey noise tile repeating every
five metres, with roughness 0.81. Use the existing local
[Asphalt 02](https://polyhaven.com/a/asphalt_02) scan as the
road reference and [Concrete Floor 02](https://polyhaven.com/a/concrete_floor_02)
as a separate material. Compare the standard deviation of
linear green after square averaging at seven widths from
9.77 to 625 mm, scaling the reference to the same mean.

Use periodic lattices of 8 and 32 cells in the 64 × 64 parent.
Derive four deviations per parent from a keyed hash and ease
their shared gain towards the allowed range. Keep the existing
integer correction for exact child sums. The same room and
surface key reproduced the shared levels at 64, 128, 256 and
512 across all seven keys, including signed wraps.

At 625 mm, deviation rose from 0.60 to 7.30 against 8.07 on
asphalt. The RMS difference across seven widths fell from
13.65 to 0.51 byte codes on the calibration key and ranged
from 0.53 to 1.15 on the six other keys. All seven keys share
one asphalt reference. Easing reduced the proportion near the
upper limit from 6.84% to 1.41%. The packed detailed chain
used 1,398,100 bytes at 512. Warm CPU time was about 134 ms,
compared with 64 ms for the existing base tile and 4 ms for
a byte-equivalent direct write in a separate control.
Keep this recipe outside the renderer pending checks for
five-metre repetition, grid alignment, grazing highlights
and off-thread preparation. These are texture statistics only.

### Verification for D-1215 through D-1220

26 December 2026. All six WebGL charts passed on SwiftShader.
The five outside foliage matched D-1210 exactly. The graded
`--bridge-foliage` run completed at 720, 1080 and 1440 pixels
high. All 720 pairs of multisample results across both reference
grids and three atlas layouts matched the pilot. Existing
holdout and paired measurements matched D-1174. The first run
timed out waiting for the 1080 sky field under contention.
The repeat kept the same timeout and numerical checks.

In an isolated `--bridge-turn-trees` run, opt into
`tree-filter=detail` on a four-sample 720p canvas. The 18
poses over two directions passed at both 50% and 65% drawing
scale. This motion experiment used the initial D-1217 sky.
With the final sky, verify the full worker field and the
78 loops, then lose and restore the context twice using
`WEBGL_lose_context`. During the first restoration override
only the sample count query to report two. Leave the second
at the device's four. Inspect the material's detail uniform
after invoking its draw callback. The display values were on,
off and on. A separate four-sample target stayed off throughout.
Both real restorations used the same software device.

All 382 selected Node tests passed. The web build passed with
two chunk warnings. A gaze session test timed out on the first
npm run. All 124 passed on repeat with the original time limit.
Formatting, workspace Clippy, knowledge validation (667 cards)
and offline cargo deny passed. The latter flagged 45 duplicate
version groups, five yanked releases and an unused licence
allowance. This web change did not rerun the Rust workspace
tests. The previous serial run had 2,056 passes and 100 ignored.

The separate native T2 check used SwiftShader at 320 × 180
for 132 frames. The four saved frames matched D-1210. All nine
timed frames exceeded 16.67 ms in each run. Mean and p95 were
3,754.48 and 7,673.22 ms before, 12,181.71 and 49,012.20 ms
after. Concurrent workloads varied. The native application
does not execute these browser changes. Neither measurement
demonstrates responsive presentation on real hardware.

### D-1221 and D-1222 — Aggregate across four resolutions

26 December 2026. Reuse the seven-scale comparison in the
[pavement study](#seeded-pavement-study). Register a single
new version 1 recipe, [aggregate](../knowledge/algorithms/surface-pyramid.md#aggregate),
in osage-procedural. The room and surface pairs were (127,0),
(22,99), (4021,7), (0,19), (37921,19), (4294967295,19) and
(127,1). The first pair was used for calibration. All seven
compare to the same scan.

For each interior horizontal and vertical neighbour pair,
classify the larger coordinate by its lowest set bit. Combine
all multiples of eight. Take the RMS jump in linear green in
each class and report the ratio of largest to smallest minus
one. The outer repeat boundary is separate. Shift the 8 and
32 cell lattices forward by half a base texel and reduce the
second amplitude from 32 to 26. At finer levels preserve some
of the periodic parent slope in the constrained differences.

| Width | Soft mean spread | Aggregate mean spread | Soft median | Aggregate median | Asphalt spread |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 512 | 8.97% | 0.56% | 8.99% | 0.56% | 0.66% |
| 256 | 11.77% | 2.08% | 11.73% | 2.12% | 0.88% |
| 128 | 10.78% | 1.88% | 10.93% | 1.85% | 4.34% |
| 64 | 15.99% | 3.50% | 15.36% | 3.43% | 10.03% |

The measured median fell by more than half at each requested
size. The seven-scale contrast RMS difference was 0.516 on
the calibration key and 0.553–1.160 on the others, versus
13.65 on the old sunlit tile. The same test does not establish
physical height, reflectance or perceptual equivalence. Mean
spread at 32 and 16 rose slightly to 11.48% and 39.70%. Fewer
independent edges remain at these scales. The fraction at the
253 ceiling was 1.25% on the calibration key. A second shoulder
in the integer split reduced saturation but increased fine
grid spread and generation cost. The five-metre repeat remains.
A second scale halved the correlation at five metres, lost
29% of the contrast and introduced another peak at 4.33 m.

#### Cost of the predictor

Use the same slope and recipe in the CPU reference. Compute
each prediction separately and access the channel array at
each iteration of the coarse area loop. The engine selects
the arrays outside that loop, rounds the grey value once
and reuses the last split for all four siblings. Compare 14
alternating warm Node thread CPU pairs across the seven keys.
The gain is the median of paired fractional savings. The
last column measures the separate cost of keeping the slope
in the optimised implementation.

| Work | Reference ms | Engine ms | Gain | Slope cost ms |
| --- | ---: | ---: | ---: | ---: |
| 128 RG chain | 15.32 | 6.80 | 56.3% | 1.04 |
| 64 RGBA chain | 8.81 | 2.14 | 75.7% | 0.005 |
| 256 RGBA chain | 45.63 | 31.71 | 30.5% | 9.00 |
| 512 RGBA chain | 170.60 | 133.13 | 21.8% | 38.03 |
| 256 to 512 RGBA only | 122.36 | 99.55 | 18.2% | 29.04 |
| 512 separate chains | 166.45 | 134.66 | 19.0% | 43.08 |

All 38,993,808 aggregate bytes matched the independent
per-child implementation on seven keys. The total including
four existing recipe controls was 61,275,984. Check 2,437,120
raw point samples and 45 special parents. Keep the ordinary
alpha split even when a caller supplies nonopaque parents.
The 512 packed child uses 8,704 typed-array scratch bytes.
Do the work in the existing worker. The fallback grain writes
the same four bytes directly, avoiding one temporary array
per texel on the main thread.

### D-1223 through D-1226 — Stream and shade a continuous road

26 December 2026. A [packed surface](../knowledge/algorithms/surface-plane.md)
can have several lighting materials, each with a separate
program cache. Share a [group of copies](../knowledge/algorithms/surface-stream.md#reuse)
through all changes of the map and its relief scale. Switching
to another recipe after detachment must recompile its colour
decoder. Check both the texture properties and the retained
uniform slots when the lighting copy is dormant.

#### Oblique viewing

Use the graded road tint and high sun with Three r187,
Chromium 155 and SwiftShader. The isolated chart has no fog,
shadow or occluder. Use a five-metre orthographic width,
elevations with sine 1/4 and 1/8, yaw 0° and 23°, and screens
of 512 × 192 and 256 × 96. Move along each axis for eight
quarter-pixel steps, giving 16 trajectories per material.
Each material has its own area reference at 2048 × 768.
Compare display green in byte units. Signal is the standard
deviation across each trajectory. Spatial error is the RMS
residual against its reference. Change is the RMS difference
between successive signed residuals. Average each measurement
over the trajectories.

| Surface | Anisotropy limit | Signal | Spatial error | Change |
| --- | ---: | ---: | ---: | ---: |
| Original S6 grain | 4 | 2.299 | 1.149 | 0.879 |
| Asphalt 02, diffuse and roughness | 4 | 6.031 | 2.535 | 1.628 |
| Soft prototype, 512 without bump | 4 | 5.620 | 1.644 | 1.172 |
| Aggregate 512 without bump | 4 | 6.010 | 1.747 | 1.212 |
| Packed 128 colour | 4 | 4.810 | 0.332 | 0.420 |
| Packed 512 with metric relief | 4 | 6.010 | 1.758 | 1.216 |
| Packed 512 with metric relief | 5 | 6.103 | 1.452 | 1.045 |

The fine tile recovers much of the scan's contrast while
also increasing absolute flicker over the original weak grain.
The lighter tile loses detail under magnification. At 1/8
incidence and 23° yaw, moving forward at 256 × 96, the new
512 version without bump increased change by 13.66% over
the soft prototype. The check used a 16 × 16 reference per
pixel and reproduced the regression on a second key.

On the packed relief path, raising the limit to five lowered
average change by 14%. Paired centre taps and a quarter-level
negative bias both lost accuracy on at least one control.
At 1/4.5 incidence and 23° yaw, key (4021,7), a one-pixel
advance gave green 95 at (209,13) instead of 93 from (209,14)
on the 256 × 32 chart. This exceeded the one-code bound with
and without bump. Both keys stayed within tolerance at four.
Keep five experimental. A higher cap can change the number
of sampler reads in ways that depend on the driver.

#### Graded bridge

Use the [aggregate check](../knowledge/oracles/surface-budgets.md#aggregate-and-dormant-materials)
with the D-1161 manifest and receipt. Select a provisional
one-texel estimate before the first exact base. The 128 colour
chain requires 43,690 bytes, with a transient peak of 54,612.
The 512 detailed chain requires 1,398,100 bytes, peaking at
1,747,624. Add two or four bytes for the estimate, separate
from the pool. CPU copies, the reference ground's original
grain and driver padding are outside these GPU budgets.

Both tiers used one worker with a single cloned parent per
refinement. The main view needed 122 calls on the return and
112 at the foot, equal to their original-grain controls.
Main, shadow and mirror geometry counts matched. At the foot
the 720 pair differed at 226,910 pixels, the 1080 pair at
521,398. Of those pixels, 12 and 4,374 respectively exceeded
16 codes in any channel. The mean signed green shifts across
changed pixels were +0.004 and −0.175. Alpha was identical.
The first return, second return and return after 24 inactive
frames had identical hashes for each tier. Day was restored.
The test forced mirror updates. It does not measure live
reflection scheduling or the cost of the scene on a physical GPU.

The five-run repeat added a 1080 pass with the fivefold request.
The first four sets of image hashes agreed with the original
pairs. At the foot, five versus four changed 156,515 pixels
by at most five codes in a channel. The largest change on the
other two poses was six. All three kept the same geometry
counts. The static pairs do not override the failed integer
shift above. The first attempt at the expanded run ended by
signal during the 1080 control. A complete repeat at reduced
process priority used the same assertions.

### Verification for D-1221 through D-1226

26 December 2026. Node 26.12 on the Core i5-1335U. The 391
selected Node tests passed. A separate local hook check used
the actual road shader with a 120-float moving caster, the
sky layer, both and neither. Each layout had four program keys.
The colour decoder survived composition and the sampler slots
followed both 64 and 128 before eviction. This was a check of
the compiled shader inputs. The bridge images above used the
static sky without a moving caster.

The six isolated WebGL reports from
`node tools/check-render-modules.mjs` matched D-1218 byte for
byte. The web build passed with two chunk warnings and all
124 npm tests passed. The serial Rust workspace run excluding
osage-client passed 2,056 tests with 100 ignored. Formatting,
workspace Clippy and knowledge validation passed. Offline
cargo deny passed with 45 duplicate version groups, five
yanked releases and one unused licence allowance.

The separate native T2 check used SwiftShader at 320 × 180
for 132 frames. All four saved frames matched D-1220. Nine
of nine timed frames exceeded 16.67 ms before and eight of
nine after. Mean and p95 were 12,181.71 and 49,012.20 ms
before and 6,113.26 and 16,190.26 ms after. This check does
not execute the web material path. Concurrent work differed
and neither run establishes latency on a physical device.

### D-1227 — Continuous projection of aggregate

26 December 2026. R6 and R11. Reduce the five-metre repetition
of D-1221 on an unmarked finish. The [comparison](decisions.md#d-1227--test-continuous-offsets-on-an-aggregate-plane)
sets the targets. Keep the regular projection by default.
The [two shears](../knowledge/algorithms/aggregate-projection.md)
apply to the shared packed material, with a matching analytic
gradient for its centre and four height samples. The native
detailed path reuses the centre for roughness. The extra work
is two sines, two cosines and vector arithmetic, with one vec2
uniform. Internal sample counts and time on a GPU remain open.

#### Search and independent controls

Use the seven D-1221 keys and version 1. Bilinearly interpolate
the periodic green plane at 32,768 uniform points per key in
a 48 by 48 tile square centred on the origin. Compare Pearson
correlations at 5 and 10 m along X and Y. Report maximum
absolute values over keys and axes. Also test 192 windows
1.25 m wide with 192 probes each. Local is the largest 95th
percentile across these four shifts and seven keys. Compare
standard deviations against regular tiling on the same inputs.

| Projection | Centre reads | Axial 128 / 512 | Local 128 / 512 |
| --- | ---: | ---: | ---: |
| Five-metre square | 1 | 1 / 1 | 1 / 1 |
| First unrotated shears | 1 | .263 / .076 | .575 / .235 |
| Random translations on triangles | 3 | .014 / .013 | .285 / .172 |
| Two translations in curved bands | 2 | .015 / .015 | .266 / .178 |
| Two shears at 13° | 1 | .081 / .026 | .342 / .178 |

The native [ground material](../knowledge/techniques/ground-variation.md)
rotates and shifts the grain by cell. Weights below a threshold
can omit reads. It varies the colour coordinates independently
of the normal and roughness. The web trial requires all three
to follow the same projection at a fixed centre lookup count.
The triangle and band controls use weights normalised by
their Euclidean length about 158.5. Neither implements the
full histogram transfer of Heitz and Neyret. The triangle control improves the local 128 result
relative to the two shears. An independent realisation in the second
grey channel also requires only one lookup, but a rotating
mixture clipped up to 4.09% at 512 texel centres and changed
the relation between colour and slope. The 13° candidate
keeps stored channels and mip chains unchanged. Its maximum
stretch is bounded by 1.309. Sampled standard deviation
changed by up to 1.123% at 128 and 1.231% at 512. The 16²
level reached .275 axial and .850 local.

For an independent check use 127/0 and 4021/7. Search all
1,088 nonzero signed integer translations in [−16,16]² at
8,192 positions over 13 by 13 tiles. Recheck leading peaks
at 32,768 positions. A 22.5° pair with amplitude and angular
rate .18 × 1.45 and .17 × 1.62 produced .818 at (−5,12)
tiles, or 65 m, at 128 on 127/0. For a first ranking, at
each translation with components x,y in a candidate basis
estimate squared displacement by
`A² (1 − cos(ky)) + B² (1 − cos(lx))`, ignoring the
coupling of the second shear. Screen short and long
translations separately and verify the actual composed
map. At 13°, .3375 × .8 on both axes with opposite signed
rates, the 65 m correlation fell below .018. The largest
confirmed correlations at 512, 128, 64 and 8 were .050,
.206, .316 and .761 or less. A third shear reduced the 128
peak to .183 for another sine and derivative.

Local repetition survives. At 127/0 use an 80 by 80 grid
in a 1.25 m square centred on (−2.66833, .70196) tiles.
Offset the other square by (.24871, .99517) tiles. The two
centres have nearly equal phase and gradient. Correlation
reached .932 at 512 and .996 at 128. Over the larger field
the same shift gave .018 and .057.

#### Display and motion

Three r187 and Chromium 155 on SwiftShader, fourfold cap.
On 40 m square views at elevation sines 1, 1/4 and 1/8,
maximum absolute axial correlation at five and ten metres
fell from 1 to .0731 across both keys and layouts. A
five-metre window reached .543 in the grazing view. On the
overhead view integrate into 128² values and search shifts
up to 15 m per axis, excluding distances below 2.5 m. The
largest remaining peak was .239 near (.94, −4.69) metres.
A regular chart sampled at a single bilinear phase can
overstate the contrast of the control. Pool 16 subpixel
offsets at matched input positions on a 20 m square. On
127/0 the contrast changes ranged from −1.21% to +1.51%
across those views and both layouts.

Use [the same 16 trajectories and area comparisons](#oblique-viewing)
per material. Values in display green codes. The last column
gives the largest increase in temporal residual on an individual
trajectory, relative to the regular projection of that key.

| Key and size | Signal regular → varied | Spatial RMS | Temporal RMS | Worst rise |
| --- | ---: | ---: | ---: | ---: |
| 127/0 128 | 4.810 → 4.857 | .332 → .344 | .420 → .426 | 5.30% |
| 127/0 512 | 6.010 → 6.019 | 1.758 → 1.692 | 1.216 → 1.173 | 18.84% |
| 4021/7 128 | 4.974 → 5.006 | .332 → .339 | .420 → .421 | 5.86% |
| 4021/7 512 | 6.138 → 6.011 | 1.748 → 1.720 | 1.212 → 1.154 | 6.81% |

The 18.84% increase occurs at 1/4, 23°, 512 × 192 moving
forward. At 1/8 and 256 × 96 in that direction the residual
fell by 8.15%. Worst spatial error rose by 33.67% on the
other detailed key. Do not infer motion quality from averages.

Each integer displacement compares 916,480 interior pixels
per material. All two-pixel shifts stayed within one code.
Only the varied detailed 127/0 exceeded one code after a
one-pixel shift. All 15 exceptions were at 1/4, 23°, 512 × 192.
Across a lateral move one pixel changed from 96 to 92.
A float diagnostic found no movement of the lookup centre
there. Substituting exact constant orthographic derivatives
before the two shears made all 370,944 one- and two-pixel
comparisons in those two directions exact. This diagnostic
does not transfer directly to a perspective view.

Keep the analytic transformation of the incoming gradients.
Freezing the centre filter at the unwarped UV derivatives
removed the 15 exceptions but increased spatial and temporal
error by up to 19.72% and 15.24% on that key. Freezing only
the four height lookups left 14 exceptions. A half blend on
all five reads left 40. A threefold cap eliminated the
exceptions on both keys at this angle but lost up to 9.28%
contrast and increased spatial RMS by up to 78.86% on 4021/7.
Fivefold filtering gave 18 exceptions across the keys.
The driver's internal sampling decision is unknown.

#### Bridge and verification

Use the [aggregate bridge check](../knowledge/oracles/surface-budgets.md#aggregate-and-dormant-materials)
on the graded manifest `6a9de9a95b1f…` and receipt `87ac026a7a8c…`.
The ordinary grain, packed control and varied projection run
at 720 and 1080. The regular fivefold trial at 1080 is the
seventh run. All five existing controls reproduced every
D-1226 image hash. Both varied runs changed all three views
relative to the corresponding regular packed planes.

| View | Main calls | Changed pixels, 720 / 1080 | Above 16 codes, 720 / 1080 |
| --- | ---: | ---: | ---: |
| Return | 122 | 311,795 / 712,415 | 3,470 / 95,553 |
| Column foot | 112 | 229,412 / 526,608 | 277 / 14,763 |
| Sunset | 122 | 309,566 / 709,793 | 158 / 55,454 |

Compare the maximum channel difference per pixel. Alpha matched.
At the foot the signed green changes averaged −.147 and −.150
codes over changed pixels. The detail is visible in the road
near the column. The difference in the overall view is small.
These counts quantify how much of the image changed.

All mip hashes, main, shadow and mirror geometry, the second
return, revival after 24 inactive frames and restored day
passed. Each stream still uses 43,690 or 1,398,100 bytes at
its cap, plus a two- or four-byte estimate. A separate hook
check exercised all four combinations of moving occluder and
sky for both layouts. The final shader text, uniforms and
cache keys matched the measurement snapshot across two keys,
two layouts, both channel filters and both projections.

393 selected Node tests passed. The six WebGL reports from
`node tools/check-render-modules.mjs` matched D-1226 byte
for byte. The web build passed with two chunk-size warnings.
All 124 npm tests passed. Formatting, workspace Clippy and
knowledge checks passed. Offline cargo deny passed with 45
duplicate groups, five yanked releases and one unused licence
allowance. Reused the preceding Rust workspace test result,
2,056 passed and 100 ignored excluding osage-client. This
change has no Rust or dependency edits.

The independent native T2 check used 132 frames at 320 × 180
on SwiftShader. All four saved frames matched D-1226. Mean
and p95 were 6,113.26 and 16,190.26 ms before and 3,995.93
and 8,420.30 ms after. Eight of nine timed frames exceeded
16.67 ms before and all nine after. The workloads ran under
different contention. This control does not execute the web
material or establish responsiveness on a physical GPU.

### D-1228 to D-1230 — Shared daylight materials

26 December 2026. R3, R6, R7 and R11. Three optional
material hooks for the browser. The [surface oracle](../knowledge/oracles/surface-budgets.md#daylight-materials)
covers both independent and combined use on the graded bridge.
Keep the ordinary path as the default. These trials concern
local presentation only. No change to world state or timing.

#### Filtered meadow

[Meadow colour](../knowledge/algorithms/meadow.md) uses four
world-space fields and the major axis of the screen footprint.
On 16,384 points per seed at 1 cm per pixel, mean green gain
was 0.99875 to 1.00065. Standard deviation was 0.09870 to
0.09973. In a one metre by 1/16 metre footprint the geometric
mean still admitted both fine bands. The major axis suppressed
both. A zero mask and a footprint of at least 11 metres gave
unity in the scalar test.

On a 16 m WebGL chart with two adjacent masks, two lights and
two sizes, the measured green gain standard deviation was
0.0835 to 0.0859. The unmasked half was identical to its lit
control. Integer alignment after a diagonal one-pixel camera
move was exact. At a quarter pixel and on a 16 to 1 footprint
the maximum error against the scalar prediction was one code.
This preserves continuity on the orthographic probe. A grazing
view can lose fine grain early as the footprint widens.

#### Two-colour sky reflection

[Sky gloss](../knowledge/algorithms/sky-gloss.md) supplies
radiance before Three's indirect specular evaluation. Over
1,664 points the sky weight RMS against the numerical GGX
integral was .004333 with maximum .009628, versus .134508
RMS for a linear blend. Compare 2,048 normals on dielectric
paint #647787 at roughness .48. Illuminate with hemispheres
#d7e9ff and #a39e92 at intensity 1.32. Generate a 256-pixel
face PMREM from the corresponding two constant radiances
scaled by 1.32/π. Hold the indirect diffuse input fixed.

On the linear target the luminance RMS against the PMREM
fell from .025280 without a reflection to .000244, with peak
.000515. Removing environment multiple scattering from the
reference reduced RMS to .000073. The endpoints of the mask
were exact. Each chart kept one draw and the renderer texture
count stayed at three through activation. The integral and
PMREM comparisons describe two uniform hemispheres. Neither
models the geometry or the occlusion of the actual deck.

#### Directional haze

[Directional haze](../knowledge/algorithms/sky-fog.md) uses the
world elevation and range from each perspective eye and mixes
scene-linear RGB. Test a matte surface at z = −600 m at three
heights with a 60° vertical field of view, looking straight
ahead and turning by ±15°. Use both daylight gradients and
the existing density .00135 at 720 and 1080, rendering at
100%, 80% and 65% with reconstruction on the reduced grids.

Across 72 views the largest channel change at the same
projected world point fell from five to zero codes by day
and six to one at sunset. Of 36 combinations, 32 showed
no change. The worst change in a five-by-five mean fell
from 5 to .20 codes by day and 5.80 to .40 at sunset.
A virtual mirror eye in a linear target matched the ray
prediction to one code. This check omits mirror clipping.
The illumination at a fixed heading can change considerably.
The horizon probe in daylight went from (107,120,131) to
(146,162,173) at 1080 and 100%.

#### Graded bridge

Use the S6 manifest `6a9de9a95b1f…` and receipt `87ac026a7a8c…`
from D-1227 with `--bridge-lighting`. Chromium 155, Three r187,
SwiftShader, high and low sun and forced mirror updates. Each
display size ran the original and the three effects together,
then meadow, gloss and haze alone. The road retains the ordinary
grain for these comparisons. Use seed 127 for the meadow,
the existing hemisphere colours and intensity divided by π for
paint, and a fixed .45 sky multiplier under the deck. This
last factor is illustrative. Only the Passy bank's grass,
painted profiles and beams, and the landmark and daylight bay
materials participate in the corresponding tests.

| At the column foot, high sun | 720 | 1080 |
| --- | ---: | ---: |
| Main calls / triangles | 112 / 274,256 | 112 / 277,776 |
| Mirror calls / triangles | 110 / 247,474 | 110 / 247,474 |
| Pixels changed by meadow alone | 9,362 | 20,891 |
| Pixels changed by gloss alone | 163,352 | 363,970 |
| Pixels changed by haze alone | 41,723 | 91,205 |
| Pixels changed by all three | 214,134 | 475,589 |
| Above 16 codes with all three | 25,632 | 59,329 |

Count a pixel once using the largest absolute channel change.
Alpha stayed fixed. The controls reproduced the two ordinary
road views of D-1227. The ten runs agreed with their controls
in submitted geometry and calls for the main, mirror and shadow
passes. The second return matched the first in every run.
The original day image, bank geometry and material and landmark
material returned unchanged.

With the origin at top left, use half-open pixel boxes at
720, multiplying endpoints by 1.5 and rounding for 1080.
In the meadow box (8,531) to (125,550), green standard
deviation rose from zero to 6.65 and 6.55 display codes
respectively. The stone box (590,636) to (622,651) did not
change. On the first support (614,278) to (665,439), mean
green rose by 4.11 and 4.14 codes. The standard deviation
fell from 5.57 to 5.17 and 5.47 to 5.16. The change lifts
the shaded paint without establishing stronger relief.

For the distant lattice use (164,108) to (410,451). Estimate
the background by interpolating between the two adjacent sky
samples on each row. Five-pixel strips at both edges were
within one code of this estimate. Compute RGB RMS against
that background over the entire box. Separately count pixels
with at least one channel more than eight codes from the
background. Use these counts as a proxy for visibility.

| View | RGB RMS, ordinary → directional | Pixels above eight, ordinary → directional |
| --- | ---: | ---: |
| 720 high sun | 25.37 → 17.75 | 19,527 → 19,523 |
| 720 low sun | 24.74 → 17.64 | 19,527 → 19,519 |
| 1080 high sun | 25.83 → 18.06 | 42,411 → 42,400 |
| 1080 low sun | 25.16 → 17.94 | 42,411 → 42,391 |

The isolated fog and combined images produced the same
lattice measurements. Almost all pixels remained above the
eight-code threshold. The reduced contrast is visible. At a
16-code threshold the 1080 daylight count fell from 41,916 to
40,287. Review legibility before enabling this path by default.

#### Verification of the daylight changes

The ten graded runs produced 42 distinct named captures.
412 selected Node tests passed. This includes all six hook
orders on one material, separation of the plinth at each level,
both batching paths and a single release of a compiled source.
All six reports from `node tools/check-render-modules.mjs`
matched D-1227 byte for byte. The web build passed with two
chunk-size warnings. All 124 npm tests passed. Formatting,
workspace Clippy and 672 knowledge cards passed. Offline
cargo deny passed with 45 duplicate groups, five yanked
releases and one unused licence allowance. Reused the earlier
serial Rust workspace run excluding osage-client, with 2,056
passed and 100 ignored. The changes are in browser modules,
their daylight integration, checks and documentation.

The independent native T2 check used 132 frames at 320 × 180
on SwiftShader. All four saved PNGs matched D-1227 byte for
byte. Mean and p95 were 3,995.93 and 8,420.30 ms before,
4,513.60 and 5,282.47 ms after. All nine timed frames in
each run exceeded 16.67 ms. CPU affinity changed from cores
6–11 to 0–5 to separate the two concurrent software renderers.
This controls for native image changes. It exercises none
of the three web hooks and provides no physical frame-time
or input-latency guarantee.

### D-1231 through D-1235 — Contrast and light under cover

26 December 2026. R3, R5, R6 and R11. Use the same graded S6
manifest and receipt as D-1228. Keep the treatment optional.
The [daylight oracle](../knowledge/oracles/surface-budgets.md#daylight-materials)
now records the contrast of the lattice on the live colour buffer.
The full, balanced and light choices apply to presentation alone.

#### Contrast in haze

Compare [D-1231](../knowledge/algorithms/sky-fog.md) with both
the ordinary drawing and D-1230. For a neutral reference
of .18 the peak error over 4,097 fog weights fell from
16.27 sRGB codes for uncorrected radial haze and 6.24 for
a single density fitted at 600 m to .042 for the cubic.
On the 720 display the .18 trial retained 90.04% of the daylight
lattice contrast and 91.46% at sunset. At sunset 18,657 pixels
exceeded 16 codes against 19,210 with ordinary fog. Try the
same card one stop darker at .09 for both lighting states
and every visible surface using the hook. This is a choice
informed by the 720 view.

| Display and sun | Ordinary RMS | D-1230 RMS | .09 RMS | Above 16, ordinary | Above 16, .09 |
|---|---:|---:|---:|---:|---:|
| 720 high | 25.372 | 17.751 | 24.700 | 19,253 | 19,278 |
| 720 low | 24.737 | 17.640 | 24.425 | 19,210 | 18,924 |
| 1080 high | 25.831 | 18.056 | 25.114 | 41,916 | 41,945 |
| 1080 low | 25.160 | 17.935 | 24.819 | 41,842 | 41,309 |

All four retained over 97% of ordinary RMS. The eight-code
counts matched exactly. At sixteen codes both low sun results
fell short of the 99% target, at 98.51% and 98.73%. Keep the
loss visible in review. Repeating the D-1230 matte test with
the .09 curve gave 32 of 36 triples with identical centre
samples. The other four differed by one code. At 1080 and
100% the 0° horizon centre went from (146,162,173) in D-1230
to (122,136,146) by day and from (185,170,152) to (155,142,128)
at sunset. Exposure and virtual mirror checks remained within
one code of the analytical reference.

#### Reflected sky and paint

For the tests of [D-1233 and D-1235](../knowledge/algorithms/sky-gloss.md)
hold all surface and lighting parameters fixed and vary the
reflected sky calculation. Over 7,644 lobes in the .42 to .54
roughness range with a level slab, RMS visible sky weight
error against GGX sampling was .21916 for the .45 factor,
.03129 for the sphere approximation, .00951 for the elliptic
estimate and .00474 for clipped arcs. The last two used the
same position, grade, roughness and section inputs. Test 78
charts per variant with software WebGL. Maximum error against
the respective scalar expression was below 4.4 × 10⁻⁷.
A zero mask stayed exact. The elliptic estimate trades the
four arctangents for algebraic operations. Its time saving
on a modest GPU is unknown.

On 576 lobes at roughness .48 checked against the actual 23,748
blocker triangles, RMS was .27461, .08447, .07572 and .07331
in the same order. Against the constant, absolute error increased
on 100 of the elliptic samples and 95 of the arc samples. In
particular, the two strip models extend past the ends of the deck.
A separate CPU prototype clipped a finite rectangle sized to the
outside of the lower trim, 3.8875 m half-width and .138 m lower.
It reduced the all-blocker RMS to .02448 on the same poses. The
absolute error increased on 53 poses against the strip. This is
a candidate for a future shader comparison. The displayed variants
retain the 3.8 m strip. Very smooth finishes on a slope can give
large errors with either strip calculation.

The light setting keeps the constant factor, two meadow fields
and plain paint. The balanced setting changes only the sky factor
to the elliptic estimate. Full uses arcs, the
[seeded paint relief](../knowledge/algorithms/paint-grain.md) and
all four [meadow fields](../knowledge/algorithms/meadow.md).
Keep the same mesh budget while comparing light and full at each
display size. Add one eye 70% of the way from the column-foot
eye to its target. Measure the box (585,200) to (690,500) at
720, with the same scaling rules as the lattice box.

| Close painted face, RGB RMS in display codes | 720 | 1080 |
|---|---:|---:|
| Ordinary to grain alone | .4960 | .4968 |
| Light to full | 2.5932 | 2.5955 |
| Balanced to full | .5771 | .5778 |

The balanced comparison includes the missing grain and the
reflection approximation. Grain alone changed this patch by
at most two codes per channel. The reflection is the larger
visible change here. The stone control box stayed identical.
In the meadow box the 1080 light to full difference was 2.53
codes RMS. The scalar two-field variant agrees with the full
one beyond one metre per pixel.

#### Matched camera history

One early check compared the second return after sunset to the
first return and reported a shadow mismatch. Only the second
return refreshes the shadow map. Another check skipped the
close approach for grass and retained two fewer detailed
columns at sunset. At 720 this changed 276,016 triangles to
274,256. Compare the same sequence and return index throughout.
The 720 sunset control therefore has a different drawing history
from D-1230. The sky reference region retained the same contrast
and threshold counts. All ordinary column-foot colour hashes
matched D-1230.

The successful comparisons used three groups with repeated
controls, covering all 16 combinations of size and treatment.
At the column foot, all variants kept 112 main draws and
274,256 or 277,776 triangles. The mirror kept 110 draws and
247,474 triangles. The main, mirror and shadow submissions
matched at corresponding poses. Each final return matched the
first colour hash. The scene and daylight presets were restored.
These checks use software WebGL2 and do not test physical frame
pacing or input latency.

#### Verification of D-1231 through D-1235

427 targeted Node tests passed, including all 24 material hook
orders and a world-space width check under a scaled parent.
The six existing software WebGL reports matched D-1228 byte for
byte. The web build passed with two chunk-size warnings. The
npm suites passed 124 tests. Formatting, workspace Clippy and
offline cargo deny passed. The latter reported 45 duplicate
groups, five yanked releases and one unused licence allowance.

After process interruptions the Rust checks were completed in
parts. The workspace excluding osage-client ran through the
start of the kart bot tests. Repeat the bots, finish the 21
race tests in two disjoint sets of 16 and five, then run the
remaining package tests for osage-world-module-api,
osage-world-paris and paris-soundscape and all workspace doc
tests with the same exclusion. This covered 2,056 passes and
100 ignored tests. Cargo warned that the cdylib package
osage-paris-passage-web cannot run documentation tests.

The repeated native run compared all four saved images byte for
byte with D-1228 at 320 × 180, 132 frames, T2 SwiftShader.
The native before and after mean and p95 were 4,513.60 and
5,282.47 ms, then 5,910.11 and 12,118.06 ms. In both runs
all nine timed frames exceeded 16.67 ms. Concurrent workloads
and software rendering preclude a performance comparison.
These native checks do not exercise the browser effects.

### Rendering study — From sunlight to a canopy

26 December 2026. A proposed parallel study for the common
renderer. Use existing trees, ground and lighting. Keep S6 as
the cross-scene check and use forest cover to expose failure
modes. The first deliverable is the same walk from open sun
to deep shade and back, turning with the sun behind the leaves
and looking up. No new content is needed to test these hypotheses.

1. **R1, R3 and R4, local light.** The current native
   [T2 sky light](../crates/osage-render/src/sky_light.rs)
   is constant. The [ambient occlusion pass](../crates/osage-render/src/ambient_occlusion.rs)
   is disabled there after an approximately 10 ms cost at
   medium quality on the earlier Iris Xe run. Compare a coarse
   field of visible sky directions and diffuse irradiance with
   the existing ambient light. Carry it across terrain, trunks
   and moving subjects. Check lateral light and ground bounce at
   fixed exposure. Compare [Bevy irradiance volumes](https://github.com/bevyengine/bevy/blob/main/examples/3d/irradiance_volumes.rs)
   and the sky shadowing described in [Lumen](https://dev.epicgames.com/documentation/unreal-engine/lumen-global-illumination-and-reflections-in-unreal-engine).
   Count storage, update time and light leaks under both foliage
   and a rigid roof.
2. **R6, R7 and R8, transmitted light and continuity.**
   The native [crossed cards](../crates/osage-props/src/impostor.rs)
   are intended for trees that remain distant. The browser
   [directional views](../knowledge/algorithms/foliage-views.md)
   omit elevation and depth reprojection. In the previous
   distant test 25 of 96 motion steps got worse. Use geometry
   as the reference at 2–50 m, with backlighting and motion
   through the crown. Compare coverage and silhouette stability
   across several views, including a view from below.
   Review the two-sided foliage response in Lumen and the
   volume-preservation objective of [Nanite foliage](https://dev.epicgames.com/documentation/en-us/unreal-engine/nanite-foliage).
   Keep depth holograms in the comparison.
3. **R2, sunlight and contact.** Test detailed local shadows
   at the trunk and soft filtered transmission from distant
   foliage. Measure detached roots and shimmering sun gaps during
   the walk. The earlier [cascade measurements](../crates/osage-render/src/shadows.rs)
   cost 2.6 and 4.7 ms at 1080p on Iris Xe. Budget the near view
   separately from distant blockers.
4. **R11, camera response.** After comparing lighting with
   locked exposure, compare the [native fixed look](../crates/osage-render/src/post.rs)
   with a bounded adaptation driven by log luminance. Compare
   [histogram metering](https://dev.epicgames.com/documentation/en-us/unreal-engine/auto-exposure-in-unreal-engine).
   Measure highlight loss, dark clipping and fluctuations when
   sky breaks cross the frame. Retain the same timing and input
   for the [tier comparison](07-city-scale-quality.md#targets-and-evidence).

For a first visual review keep the camera sequence short, at
eye height, with a matching direct-light and transmitted-light
pair. Require both stills and moving comparisons. Report
geometry and lighting changes separately at fixed scale before
turning on adaptive resolution. Keep differences in presentation
local to each client. The volume, foliage and exposure proposals
above have not yet passed this test.

### Directional sky under cover

26 December 2026. D-1236 and D-1237. The
[software review](../research/20-rendering-software.md) identified an
order-two WebGL grid already present in Three r187. The new
[shared WebGL field](../knowledge/algorithms/sky-volume.md) specialises
in one level hemisphere. It preserves live sky and ground colours,
supports instanced receivers and can prepare its geometry in a
cancellable worker. Its use is opt-in. The native ambient light
and current world defaults are unchanged.

#### How much of the sky reaches a surface

Run `node --test crates/osage-hologram/web/sky-volume.test.mjs`.
A square roof with and without a wall, two levels, 15 positions
per level and nine normals give 540 comparisons against 16,384
directions per location. Compare absolute irradiance loss on
a scale where the unblocked upward sky is one. The scalar uses
the dense upward value at the same point for every normal.
The SH control uses Three's floating-point basis with the same
256 directions as the packed field.

| Blockers | Height | Scalar RMS | Linear RMS | Quadratic RMS | SH RMS | Quadratic vs SH RMS |
|---|---:|---:|---:|---:|---:|---:|
| Roof | 0 | .06708 | .03110 | .00422 | .00426 | .00070 |
| Roof | 2 | .10313 | .03981 | .00578 | .00556 | .00079 |
| Roof and wall | 0 | .12036 | .04054 | .00473 | .00442 | .00091 |
| Roof and wall | 2 | .11444 | .03730 | .00448 | .00423 | .00089 |

At the centres both error targets hold. Between centres, put
both faces of a wall a quarter and half a cell from the preceding
probe. Across 18 measurements per placement, RMS was .22389
and .16947 without a shift, .05860 and .03847 with half a
cell along the normal, .05995 and .05709 with a full cell.
The offset reduces bleeding. It cannot determine which probes
see an arbitrary receiver.

The ground return has a separate control. At five positions
1.5 m above a flat floor and five normals, integrate 16,384
downward directions and the projected solid angle of the roof
at each floor hit. With no attenuation the RMS error was .09692,
with the exact downward value used for every normal .03606, and
with the field .03107. This test assumes unobstructed paths to
the ground and absorber-free air.

#### Captured cubemaps compared with transferred visibility

In an isolated page with the local Three r187 import map and
the repository root served, run this in the browser module context.

```js
const {checkSkyVolume} = await import('/crates/osage-hologram/web/check-sky-volume.mjs')
console.table((await checkSkyVolume()).results)
```

The [comparison](../crates/osage-hologram/web/check-sky-volume.mjs)
bakes the installed Three grid and measures both implementations
with one moving instanced white plane, an absorbing square roof,
a white sky and a black lower hemisphere. Each receiver is shifted
back by half a cell along its normal so both readers evaluate the
same probe centre. The reference integrates 32,768 upper directions
at each of six points for nine normals. Chromium 155 SwiftShader
WebGL2, one 5 × 4 × 5 grid, 54 linear target samples per method.
Normalise by the open white reading of 239. Storage counts the
final texture only. It excludes CPU copies and intermediate targets.

| Method | Bytes | Filtered reads | RMS | Largest error |
|---|---:|---:|---:|---:|
| Hemisphere | 0 | 0 | .17190 | .41283 |
| Linear, 64 directions | 400 | 1 | .04023 | .07509 |
| Linear, 256 | 400 | 1 | .04004 | .07810 |
| Quadratic, 64 | 1,200 | 3 | .02783 | .08089 |
| Quadratic, 256 | 1,200 | 3 | .00764 | .02231 |
| Three, 8 × 8 cube faces | 15,680 | 7 | .00878 | .02696 |
| Three, 16 × 16 cube faces | 15,680 | 7 | .00694 | .01590 |

The 16 × 16 reference has the lowest error. At 256 directions
the difference in RMS is below one readback step. The memory
difference includes the depth padding of this small Three grid.
The sky field gives up coloured and local sources. The two
preparations perform different work. This comparison does not
measure time saved. In a separate two-colour check, 50 poses
of a moving instance agreed with the decoded sky and ground terms
within .63 of an 8-bit code. Outside the volume and after removal,
the open white reading returned to 239.

#### Trees already in the scene

Use the access3 visual manifest starting with `beb105aa`, sites
4 to 7, the existing paving, bank and instanced tree at full
geometry. These views isolate lighting. The sky outside the patch
is a flat control. No geometry, texture, animation, exposure or
level of detail changes between variants. Bake the 80,572 tree
triangles only. The 29 × 8 × 29 field spans 28 × 11.2 × 28 metres
from ground level at 64 directions. It uses 80,736 bytes for the
three blocks. Keep the floor at zero displacement throughout.

Use the local reproduction commands from the repository root.
The first run retains the original no-offset control. The second
uses a worker and adds the one-cell comparison. The input hashes
and camera positions accompany each report. These local runs
depend on the verified scene cache.

```sh
study=bench/out/agent-roadmap/d1236
"$study/grove/run"
"$study/shifted/run"
node "$study/verify.mjs"
"$study/mobile/run"
"$study/oracle/run"
```

Three 1280 × 720 views plus a return and a direct-only capture
under two suns give 30 initial and 40 follow-up frames. All
retain 81,157 triangles and three colour draws. The two runs share
identical base pixels. All return and direct-only checks match
exactly. Count one shadow refresh per sun. In a 36 × 52 crop
at (772,450), measure mean red at the foot of the right trunk.
Count near-black pixels across each entire trunk view where all
three channels are at most four.

| Lighting | High sun red | Low sun red | Near-black high | Near-black low |
|---|---:|---:|---:|---:|
| Original hemisphere | 33.31 | 31.79 | 0 | 0 |
| Linear, no shift | 21.10 | 21.43 | 14 | 28 |
| Quadratic, no shift | 8.89 | 8.47 | 265 | 453 |
| Linear, half cell | 24.20 | 23.97 | 10 | 14 |
| Quadratic, half cell | 14.95 | 14.00 | 25 | 37 |
| Quadratic, full cell | 21.45 | 20.13 | 0 | 0 |

Only the full-cell quadratic variant recovers half the original
red loss at both sun positions among the two quadratic offsets.
A thin wall favours the smaller offset. The colour of an unshaded
trunk is a readability control, not a physical reference. Applying
one shift to the whole tree can overlight thin foliage.

The synchronous bake took 10.71 s. Worker completion took 18.49 s
under a different concurrent load. Do not block animation on
either. Field generation still requires a lower cost or a reusable
cache before broad deployment. This study has no temporal
walk, input latency or physical GPU evidence.

#### Verification of D-1236 and D-1237

408 targeted JavaScript tests passed. The isolated browser oracle
ran against the local Three r187 package. The web build passed with
two chunk-size warnings and a plugin timing notice. Four gaze tests
first exceeded their five-second timeout under concurrent load. A
serial retry with an extended timeout passed. The full unmodified
`npm test` subsequently passed all 124 tests. Formatting, workspace
Clippy and offline cargo deny passed. The dependency check reported
45 duplicate groups, five yanked releases and one unused licence
allowance. No dependency was added.

For the unchanged native path use the preceding D-1231 SwiftShader
replay as the baseline. The repeat started before the WebGL edits
and ran concurrently. Both runs use the same release executable,
T2 headless, 132 frames at 320 × 180. All four frames matched in
`tools/attest-bench.py --compare-frames`. Mean and p95 were
5,910.11 and 12,118.06 ms, then 7,217.62 and 10,831.82 ms.
All nine timed frames in each run exceeded 16.67 ms. The native
bench does not exercise this WebGL path. Compare the browser
controls above for the actual change. The two software workloads
cannot establish a tier budget.

The full Rust workspace run excluding osage-client completed
with 2,056 passes and 100 ignored tests, including the pass
through 53 doc-test suites. The knowledge checker reported
674 cards and zero findings.

#### Sharing a projection across heights

D-1238. Reuse the four trees above. Convert their 80,572 triangles
to the same grid coordinates in each run. Include that conversion,
index construction if applicable, all 64 directions at all eight
heights, ground return and packing. Exclude loading the scene,
worker startup, upload and comparison of the output. Use Node
26.12.0 and process CPU time, rotating four implementations in one
process for five calls each. First means first call for that method.
All times are in milliseconds.

| Method | First CPU | CPU range | Median CPU | Median elapsed |
|---|---:|---:|---:|---:|
| One plane per projection | 5,073 | 4,106–5,262 | 5,068 | 6,403 |
| Four-way groups in Morton order | 2,441 | 1,828–2,793 | 2,441 | 4,015 |
| First hit in a binary hierarchy | 3,296 | 2,386–3,296 | 2,700 | 3,595 |
| Same projection for all eight planes | 2,349 | 1,663–2,349 | 2,213 | 2,874 |

The groups use six triangles per leaf. The hierarchy splits the
widest centroid axis at the median down to at most six triangles.
These are local implementations of the alternatives in the
[software review](../research/20-rendering-software.md#can-a-cluster-hierarchy-speed-up-the-sky-field).
No surface-area heuristic or SIMD traversal was measured.
Both pay for construction on every call. Reuse could change the order.
The host was busy. Elapsed times ranged from 4,988 to 12,250 ms for
the old method and 1,702 to 7,475 ms for shared projections.

Choose shared projections for this grid. They cut the median CPU
time by 56.3% and reduce triangle projection visits from 41,252,864
to 5,156,608. Individual plane bounds and ray tests remain.
For this input all variants need 5,801,184 bytes of local triangle
coordinates. The extra mask, moment and shift storage over the old
method is 423,215 bytes. Cap the batch at 65,536 probes, with the
single-plane path at maximum horizontal size. For comparison,
group keys and node storage allocate 2,363,488 bytes. Binary boxes,
links, centroids and indices allocate 4,090,968 bytes. These counts
cover typed arrays and exclude runtime and sorting overhead.

All 430,592 ray decisions matched, including 68,941 blocked
directions, also when the last batch had three planes after five.
The 80,736 field bytes matched in every trial (SHA-256
`c2b28123d4942dbf7193394d84a2c6cedc638d0378b47f497f7d67292af1fca0`).
The final WebGL implementation reproduced all 40 D-1237 colour
hashes, draw counts and triangle counts under SwiftShader.

Nine further fields matched across thin, sparse, dense and
overlapping triangles, short and tall stacks and the storage limit.
A short first run was 3.27 times slower on a two-triangle roof and
1.05 times slower at 256 × 4 × 256. After three warm-up calls the
next five had medians of 37.43 then 34.94 ms on that roof, 79.38
then 75.29 ms on a two-layer field and 349.88 then 339.74 ms at
the limit. Do not rely on a speedup for small inputs.

#### Arrival of a late field

D-1239. Keep the high-sun trunk view at 1280 × 720, with a one-cell
offset for wood and zero on the ground. The half-cell example in
the decision has 118,494 pixels with a change above 16. The one-cell
endpoints used here have 100,147. Warm the material once. Compare
the largest absolute RGB8 channel change between consecutive views
at a fixed camera over 18 simulated intervals of 1/60 s. For each
pair also average the largest channel change per pixel over the
entire view. Report the worst average separately. Use the same
quadratic field for all three schedules.

| Schedule | Largest channel step | Worst spatial average |
|---|---:|---:|
| Difference between the two endpoints | 75 | 7.108 |
| Linear weight | 11 | 0.571 |
| Sine of a quarter turn | 5 | 0.665 |

The sine schedule reduced the peak by 93% relative to immediate
replacement. It gave a larger worst spatial average than linear.
The endpoint hashes matched the original hemisphere and prepared
field. During a separate 48 cm lateral movement all colour channels
at 19 positions stayed between the two controls at the same pose.
Peak changes between moving views were 233 with the fade, 226
with the hemisphere and 233 with the prepared field. The moving
comparison checks for overshoot. It cannot establish smoothness.

Across 97 measured readbacks and one warm-up, the material hooks
ran three times during warm-up and zero times afterwards. Each
measured view retained three colour draws and 81,157 triangles.
The shadow pass ran only during warm-up. The independent roof
oracle retained all 54 reference samples per method. Its centre
changed from 239 to 147 in linear quality with maximum step 8,
and from 239 to 121 in quadratic quality with maximum step 11.
The fade is opt-in. First upload, driver compilation, input latency
and pacing on physical devices remain unmeasured.

The small browser oracle is in
[check-sky-volume.mjs](../crates/osage-hologram/web/check-sky-volume.mjs).
The following larger reproductions use the local scene cache,
prototype snapshots and isolated browser harnesses.

```sh
cd bench/out/agent-roadmap/d1238
node control/prepare.mjs
node trial.mjs base main groups hierarchy main hierarchy base groups groups base hierarchy main hierarchy groups main base main base groups hierarchy
node validate.mjs
node sweep.mjs
node small.mjs
./steady/run
node steady/compare-reports.mjs
./transition/run
./oracle/run
```

#### Verification of D-1238 and D-1239

The 416 targeted JavaScript tests passed. They include malformed
or stale worker replies, reuse of caller arrays, invalid slice
dimensions, the one-layer fallback, exact edges, held frames and
disposal during preparation. The final input check repeated the
same mask and texture hashes after adding the admission checks.
The Web build completed with two large-chunk warnings and the
three suites passed 55, 64 and 5 tests. Formatting, workspace
Clippy and offline cargo deny passed. The same 45 duplicate
groups, five yanked versions and one unused licence allowance
were reported. No new dependency was added.

The unchanged native T2 replay used headless SwiftShader at
320 × 180 for 132 frames, as in D-1236. The four saved frames
matched in `tools/attest-bench.py --compare-frames`. Mean and
p95 went from 7,217.62 and 10,831.82 ms to 5,482.28 and
9,550.09 ms. Each run had nine timed frames, all over 16.67 ms.
This tests native visual parity under software rendering.
The native binary does not call the WebGL code. Do not attribute
the timing difference to these changes.

The initial Rust workspace run excluding osage-client timed out
waiting for a gateway connection in `visit_region_ids`, in
`projected_reader_gets_the_absolute_turn_on_both_owners`. A full
retry with one test thread and the original timeout passed 2,056
tests with 100 ignored and 53 doc-test suites visited. The linker
wrapper stripped debug information from test and example binaries.
The knowledge check reported 674 cards with zero findings.

### Fine floor visibility under four trees

26 December 2026. D-1240 and D-1243. A one-metre volume over the
same four trees spreads the dark interior of the wood over nearby
exposed ground. Estimate the missing diffuse skylight from the
[ground plane](../knowledge/algorithms/sky-ground.md) at the bottom
of the same 29 × 8 × 29 volume. Retain the existing level, shadows,
materials, tree instances and lighting. No world enables the option
automatically. These measurements concern the shared WebGL module.

#### Independent reference

Each tree has a loop of 15 open edges at its base. The edges rise
up to 8.26 cm above the ground. A horizontal section 5 mm above the
bank found wood along only one of 32 directions. Measure horizontal
distance to the actual bottom polygon projected onto the bank.
Use eight azimuths and five distances on each tree. All 160 points
land on the original bank with no road above them. Check the same
80,572 triangles as in D-1238, including all crowns and the open rims.

Use Three r187's [ray and triangle intersection](https://github.com/mrdoob/three.js/blob/r187/src/math/Ray.js)
on both sides with octree culling, a 0.1 mm vertical cutoff
and 2,048 [cosine-weighted directions](https://www.pbr-book.org/4ed/Sampling_Algorithms/Sampling_Multidimensional_Functions)
per point. Stratify by squared radius and azimuth on a disk with
independent offsets. Exhaustive intersection agreed on a small
32-ray integrity check. At 40 points a repeat with 16,384 rays
gave an RMS difference of .00494 and a maximum of .01135. For a
wall of height H at distance d the exact visible fraction is
(1 + d/√(d² + H²))/2. At H = 50 cm the five distances gave RMS
error .00214 and maximum error .00437.

| Distance to the footprint | 2 cm | 5 cm | 15 cm | 40 cm | 100 cm |
|---|---:|---:|---:|---:|---:|
| Mean reference sky visible | 47.28% | 52.20% | 56.48% | 60.45% | 65.15% |

#### Shared and separate projections

Resolve low triangles at 12.5 or 6.25 cm. Keep the 78,912
triangles entirely above 2 m on the coarse grid. Combine per-ray
visibility with the 1,660 remaining triangles before integrating.
The [surface control](../knowledge/algorithms/sky-visibility.md)
instead projects the full geometry on its own uniform disk
sequence. Its map has texel centres at the same locations.
The other independent pass uses the same disk directions with
the split. Compare visible sky directly. Bias is estimate minus
reference. Use all 96 points at 2–15 cm and all 64 at 40–100 cm.

| Method | Near RMS | Near bias | Near p95 absolute | Near maximum | Farther RMS |
|---|---:|---:|---:|---:|---:|
| Original quadratic volume, 64 rays | .17673 | −.14069 | .33828 | .37613 | .07823 |
| Separate surface, 6.25 cm, 64 rays | .05597 | −.03286 | .12242 | .22264 | .02590 |
| Separate split, 6.25 cm, 64 rays | .04258 | −.01874 | .08242 | .20696 | .02768 |
| Separate full floor, 6.25 cm, 128 rays | .04029 | −.00956 | .08260 | .22081 | .02129 |
| Shared directions, 12.5 cm, 64 rays | .10033 | −.06484 | .19281 | .34705 | .03047 |
| Shared directions, 6.25 cm, 64 rays | .05172 | −.02217 | .11265 | .16760 | .03205 |

Sharing the 64 rays at 6.25 cm cut near RMS by 70.7% relative
to the unrefined volume. Per-tree near RMS went from .146, .158,
.212 and .184 to .064, .043, .040 and .055. A second projection
can have lower average error. The shared option avoids projecting
the whole crown again and gave a smaller maximum error in this
comparison. Do not extrapolate the ranking to other geometry.

The 225 × 225 and 449 × 449 planes add 50,625 and 201,601 bytes
respectively, plus a bilinear sample on each enrolled material.
The 80,736 original field bytes remained identical in all trials.
For 449 × 449, the temporary arrays add 1,130,897 bytes including
the copy of the low triangles. Ground and volume use one worker
reply, one admission frame and one weight.

#### Preparation cost and rejected variants

In D-1243, accumulate high occlusion at coarse nodes and subtract
the overlap only on rays with a low hit. An integer denominator
keeps rounding ties reproducible. Compare the direct per-ray
floor implementation of D-1240 and the unrefined path in the
same Node 26.12.0 process. Five rotating calls per method include
the volume, floor and packing. The host was under load.

| Method | CPU ms range | Median CPU ms | Median elapsed ms |
|---|---:|---:|---:|
| Volume alone | 1,623–1,827 | 1,721 | 2,420 |
| Volume and direct accumulation | 2,725–3,442 | 3,186 | 5,798 |
| Volume and integer accumulation | 2,321–2,724 | 2,580 | 4,073 |

The incremental CPU median fell from 1,465 to 859 ms, a 41%
reduction. The target was 50%. Both maps matched their original
bytes. Three measurements after two warm-ups on a dense opaque
roof gave medians of 468 and 474 ms. A high-only patch went
from 617 to 42 ms. The two tie controls changed 28 and one byte
respectively by one level relative to direct float accumulation.
The exact integer oracle checks all nodes, including half ties.

D-1244 tested horizontal bounds on wide projected triangles.
The inline prototype took 2,426 ms against 2,688 ms on the
refined field, but also took 1,956 against 1,851 ms without
refinement. The specialised row loop took 2,490 against 2,407 ms
on the refined field. Both reproduced the texture bytes. Neither
met the joint performance condition. Keep the rectangle test.

#### WebGL measurements

On SwiftShader the actual shader at the 160 white horizontal
receivers gave near RMS .17709 without refinement and .05212
with it. Farther RMS went from .07831 to .03192. Both quality
levels agreed on the floor. In the independent wall and roof
test, a fine node 12.5 cm from the wall returned 116 against an
open reference of 239. Both streams reached the same value as
their prepared textures. All 54 earlier samples per method and
the previous arrival control were unchanged.

For the original geometry and materials, compare the ordinary
volume and fine ground on approach, trunk, crown, five lateral
positions over 48 cm, return and direct light only. Two suns
give 40 frames. The crown and direct-light controls match.
The return and the last moving pose reproduce their stills.
All retain three colour draws and 81,157 triangles. In the
36 × 15 floor crop starting at (772,516) by the right trunk,
mean green rose from 53.32 to 59.06 under high sun and from
58.29 to 63.79 under low sun. Mean green in the adjacent strip
rose from 77.72 to 79.42 and from 62.36 to 64.17. The wood
crop stayed constant. A darker contact over the whole strip
would have compounded the bias.

The high-sun trunk view gained 116 near-black pixels, the
approach 169. At sunset the corresponding counts were 144 and
192. Reprojecting all their centres onto the bank put every
point inside the actual base polygons. The 336 unique positions
had less than one percent mean sky visibility in each view with
512 independent rays. Four unique camera rays meet a triangle
within 0.16 mm of the rim, so the exact surface there is uncertain.
The check supports deep shade at these points. It does not
validate an exact final RGB value or temporal stability in play.

#### Screen-space control

The installed Three r187 [GTAOPass](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/postprocessing/GTAOPass.js)
gave a separate denoised mask with radius 0.6 m, thickness 1 and
16 requested samples. Measure linear occlusion as one minus
normalised red. On 552 upward-facing pixels in (772–807,510–530)
it averaged .000071. On the adjacent 695 it averaged .002280.
Shifting projection by +149 then +469 pixels preserved the noise
phase. One pixel at the foot changed by 1/255, none in the next
region. A left-edge pair changed 12 neighbours by at most 4/255.
Changing phase also changed the mask. This is a fixed observer.
The effect addresses camera-visible nearby surfaces. Do not score
this mask against total sky occlusion. Four passes including the
test copy used six draws and 25,804,800 bytes of targets plus
16,484 bytes of noise. [N8AO](../research/20-rendering-software.md#webgl2-contact-at-the-base-of-a-trunk)
was studied from public sources only.

### Solar contacts on the native renderer

26 December 2026. D-1241 and D-1242. Bevy checks the light's
contact flag separately from the camera component and depth
prepass. A default sun had no contact march. D-1241 enabled
the light in a T3 raster witness with four 2,048 cascades,
PCSS, one ground plane and five boxes. One box stood 25 mm
above the plane. Hold geometry, camera and the low sun fixed.
Use SwiftShader Vulkan CPU with no TAA, SSAO, multisampling,
tonemapping or dithering to isolate the effect. Compare the light
off, on and off again, keeping the camera settings. The switch
below refers only to the extra contact term.

At 384 × 216 the switch changed 576 pixels. Of those, 419 changed
by more than 16 RGB8 levels. Maximum change was 104. The return
matched exactly. A screen-space estimate of proximity to the box
centres was insufficient. Reconstruct changed pixel centres on
the ground, excluding camera rays through boxes expanded by 1 cm.
Check the projected centres against Bevy to within .001 pixel.
Call a hit plausible if the solar ray intersects a box contracted
by 1 mm before the configured reach minus 1 mm. Count as distant
only ground pixels farther than the reach plus 1 cm from every box.
These are separate counts. Neither establishes the right amount
of darkening for a plausible hit.

| Output | Steps | Thickness | Reach | Plausible hits at phases 10 / 23 | Distant ground at phases 10 / 23 |
|---|---:|---:|---:|---:|---:|
| 384 × 216 | 16 | 10 cm | 30 cm | 128 / 127 | 235 / 228 |
| 384 × 216 | 4 | 10 cm | 30 cm | 69 / 74 | 101 / 97 |
| 384 × 216 | 4 | 2 cm | 30 cm | 18 / 18 | 100 / 96 |
| 384 × 216 | 4 | 2 cm | 15 cm | 8 / 6 | 185 / 175 |
| 768 × 432 | 16 | 10 cm | 30 cm | 493 / 488 | 2,038 / 2,038 |
| 768 × 432 | 4 | 2 cm | 30 cm | 68 / 74 | 557 / 558 |
| 768 × 432 | 4 | 2 cm | 15 cm | 38 / 42 | 1,080 / 1,085 |

With 16 steps at the smaller size and phase 10, reducing thickness
from 10 cm to 5, 2 and 1 cm left 234, 234 and 233 distant pixels.
Eight steps at 10 cm left 185. At the larger size with four steps,
2 cm thickness and 30 cm reach, changing just the noise phase
altered 1,378 pixels, including 1,318 by more than 16 levels.
The zero-step control and all off returns matched. No tested
setting retained useful hits without erroneous distant ones.

In D-1242 the [shadow plugin](../knowledge/techniques/sun-shadows.md)
honours explicit light requests on T3 and T4 raster suns and
disables the flag on lower and traced tiers during setup. Camera
pacing can remove and restore the effect. The default sun keeps
ordinary cascades and its tier's soft shadows. With an explicit
request the rebuilt final plugin reproduced all three 384 × 216
captures and the report byte for byte. Test the default and
late-spawn cases in ECS as well. A physical GPU and the full
native TAA pipeline could give different results.

### Verification of D-1240 through D-1244

The local experiments below depend on the verified scene cache
and prototype snapshots. The [ground card](../knowledge/algorithms/sky-ground.md)
and [sun card](../knowledge/techniques/sun-shadows.md) link the
reusable oracles. The native witness directory records the exact
parameter sweep and how to rebuild the final light switch.

```sh
cd bench/out/agent-roadmap/d1240
(cd oracle && node samples.mjs && node trace.mjs && node check.mjs)
node trial.mjs 16-0-0-64 16-1-2-64 16-1-999-128
node shared.mjs 16-1-2-64 8-1-2-64
node matched.mjs 16 old direct16 direct16 16 old old 16 direct16 16 direct16 old direct16 old 16 8
node score.mjs floor16.bin floor8.bin 16-0-0-64.bin 16-1-2-64.bin 16-1-999-128.bin
node stress.mjs
./roof/run
./steady/run
./final/run
python3 verify.py final
(cd oracle && node dark.mjs && node dark-rays.mjs)
(cd gtao && ./run && ./run repeat && node verify.mjs compare repeat)
(cd native-contact && node phase.mjs && cd final && ./build && ./run >run-sync.log 2>&1 && node verify.mjs)
```

Final WebGL output matched D-1240 on all 40 frames, all white
receiver samples and both field hashes after integer accumulation.
All 422 targeted JavaScript tests passed. The Web build passed
with two large-chunk warnings and 124 Web tests passed. The Rust
workspace excluding osage-client passed 2,058 tests with 100 ignored
and 53 doc-test suites visited on both light-switch revisions.
All 67 osage-render library tests also passed separately. Test
executables were linked without debug symbols to conserve space.
Workspace formatting and Clippy passed. Offline cargo deny passed
with 45 duplicate groups, five yanked versions and an unused
licence allowance. The knowledge check reported 675 cards and
zero findings. No added dependency.

#### T2 raster control

The native T2 check used Vulkan SwiftShader on the CPU at 320 × 180
with a 272 × 153 internal image. Compare the D-1238 reference and
the D-1241 build. The four captures at frames 16, 49, 82 and 115
matched byte for byte. The frame comparison returned `frames_match`
true. The later D-1242 opt-in affects the upper raster tiers only.
Its separate T3 check above used the final plugin.

| Build | Mean ms | p95 ms | Frames above 16.67 ms |
|---|---:|---:|---:|
| D-1238 | 5,482.28 | 9,550.09 | 9 of 9 |
| D-1241 | 12,268.90 | 25,467.92 | 9 of 9 |

Both runs had 120 warm-up frames and three loading frames. The
second run took longer under concurrent CPU load. Nine timed frames
on this software adapter cannot isolate the cause or establish GPU
frame pacing. The asset loader warned about extra colour and UV
attributes and the allocator reported an empty mesh.

```sh
# From the repository root with the local software driver.
out=bench/out/agent-roadmap
VK_DRIVER_FILES=/usr/lib/chromium/vk_swiftshader_icd.json WGPU_BACKEND=vulkan \
  cargo run --release -p osage-kart-native -- --bench --headless --tier T2 \
  --resolution 320x180 --frames 132 --out "$out/d1240/native"
python3 tools/attest-bench.py --compare-frames \
  "$out/d1238/native-after/report.json" "$out/d1240/native/report.json"
```

### First sample along the solar ray

26 December 2026. D-1245. The [open renderer comparison](../research/20-rendering-software.md#solar-self-shadowing-on-shallow-ground)
suggests checking hits close to the receiver. In the D-1242
build without a blue noise texture, [Bevy's noise function](https://github.com/bevyengine/bevy/blob/a0577b5c6a7b208719dd761c5c6a7a539e472a97/crates/bevy_pbr/src/render/utils.wesl#L45-L48)
determines the first fraction of a projected step. Estimate it
at the pixel centre in float32. Reuse the two box tests above.
For a control, exchange phase 10 and phase 23 at the same
locations. These estimates can differ from shader values due
to rounding. Keep 16 requested steps, a 30 cm ray and a 10 cm
thickness window.

| Output | Phase | Distant pixels below 5% of a step | Same pixels with other noise phase | Plausible pixels below 5% |
|---|---:|---:|---:|---:|
| 384 × 216 | 10 | 219 / 235 | 1 / 235 | 3 / 128 |
| 384 × 216 | 23 | 212 / 228 | 0 / 228 | 4 / 127 |
| 768 × 432 | 10 | 2,000 / 2,038 | 6 / 2,038 | 29 / 493 |
| 768 × 432 | 23 | 2,001 / 2,038 | 0 / 2,038 | 26 / 488 |

In the isolated T3 process, raise only the first fraction to at
least .10. Later sample locations, ray origin, shadow maps and
depth comparisons remain unchanged. The final opt-in plugin with
zero minimum reproduced all eight D-1242 images byte for byte,
including the off and return frames. Count retained positions by
intersection with the original set. Count new distant positions
even when the total drops.

| Output | Phase | Distant before → after | New distant | Original plausible retained | Original plausible over 16 levels retained | Clear rays before → after |
|---|---:|---:|---:|---:|---:|---:|
| 384 × 216 | 10 | 235 → 5 | 0 | 128 / 128 | 63 / 63 | 337 → 107 |
| 384 × 216 | 23 | 228 → 4 | 0 | 127 / 127 | 63 / 63 | 340 → 116 |
| 768 × 432 | 10 | 2,038 → 30 | 5 | 490 / 493 | 233 / 238 | 2,746 → 467 |
| 768 × 432 | 23 | 2,038 → 32 | 6 | 486 / 488 | 230 / 233 | 2,750 → 471 |

Clear rays miss even boxes expanded by 1 cm over the configured
reach plus 1 cm. This class includes pixels near the boxes. The
10% minimum met both D-1245 targets. Some clear rays still
darkened. Plausible locations only establish that an occluder
was within reach. They do not establish its correct luminance.

#### Quarter step and empty receiver

D-1246. Move the first sample to at least .25 of a step. Reuse
the four views and repeat without any boxes. On the empty ground
count every changed RGB8 pixel against the same view with contacts
disabled. The off and return images matched exactly in all cases.

| Output | Phase | Distant with boxes | New distant | Original plausible retained | Clear rays with boxes | Empty floor before → after |
|---|---:|---:|---:|---:|---:|---:|
| 384 × 216 | 10 | 2 | 0 | 128 / 128 | 104 | 266 → 0 |
| 384 × 216 | 23 | 1 | 0 | 127 / 127 | 113 | 261 → 0 |
| 768 × 432 | 10 | 1 | 1 | 490 / 493 | 438 | 2,747 → 1 |
| 768 × 432 | 23 | 1 | 0 | 486 / 488 | 440 | 2,741 → 1 |

The larger images retained a single distant error at (0,430)
and (0,431) respectively, with or without boxes. Each differed by
up to 81 RGB8 levels. This failed the zero-error target. The
smaller images still had distant errors with boxes despite the
clean empty ground. A shorter first step explains many of the
observed errors. Further work must distinguish rays clipped at
the viewport from depths at occluder edges. Check motion, other
depths and actual hardware before enabling contact shadows.

Both experiments changed the shader asset only in the witness
process. No library file was patched. Reflections were off. A
production solution must isolate solar rays from reflections that
use the same depth march. The local scripts below link the final
Osage plugin and reuse the phase captures from D-1242.

```sh
cd bench/out/agent-roadmap/d1240/native-contact
bash jitter-run >jitter.jsonl
cd first-step
bash verify-first
bash verify-controls
bash verify-quarter
```

### Finite solar contacts on forward ground

26 December 2026. D-1247 through D-1249. The shared
[ground extension](../knowledge/algorithms/solar-contact.md)
can multiply the direct solar shadow using a short camera-depth
test. The material and the camera must both request it. One
shadow-mapped directional light is required because Bevy's
multiplier is shared across directional lights. Native contacts
on the light take precedence. No Bevy asset is edited. No world
requests the extra work by default.

#### Why the first step was insufficient

Start from D-1246. Reconstruct the camera rays through the depth
texels using the same boxes, field of view, phase and plane. At
the first depth crossing that would pass Bevy's thickness test,
intersect that ray with the continuous scene as a second check.
The model identified 1,083 of 1,095 changed clear-ray positions
and 1,222 of 1,231 changed plausible positions. Of the 1,083,
546 sampled the top of the raised box, 528 another box face
normal to X and nine the ground. Of the 1,074 box samples, 691
were over one pixel from the silhouette. The median penetration
was 90 mm among reconstructed clear rays and 26 mm among the
plausible group. A visible face can sit in front of the ray
when the true back of that object is also in front of the ray.
Filtering silhouettes alone cannot resolve this case.

Test the [distance to a finite ray](../knowledge/algorithms/solar-contact.md#method)
after the dual depth test. An offline sweep at 45, 50, 55, 60,
65, 70 and 75 mm estimated the effects of stopping at a rejected
candidate and searching behind it. At 60 mm, stopping retained
542 strong plausible positions and 65 strong clear positions.
Continuing retained 563 and 138. All 73 additional clear cases
were near the raised box. This estimate uses the original
intensities. Actual readbacks follow.

#### Measured comparison

Use the D-1242 fixture and D-1246 quarter-step control. Change
only the receiver to a neutral ground extension and turn off
native contacts. The plain ground frames matched the original
off images byte for byte. Enable contacts on the ground alone.
Hold 16 requested steps, a 30 cm segment, a 10 cm thickness
window, PCSS and the two noise phases. T3 ran on SwiftShader
Vulkan CPU without TAA. Measure the greatest decrease of any
RGB8 channel at each pixel. A strong change exceeds 16 levels.
Keep the original guarded box intersection classes. Distant
positions are included among clear rays. Compare exact locations
when counting retained contacts. Guarded and ambiguous pixels
remain outside these two classes.

| Output | Phase | Clear before → after | Strong clear before → after | Original strong plausible retained | Original plausible retained | Distant before → after |
|---|---:|---:|---:|---:|---:|---:|
| 384 × 216 | 10 | 104 → 6 | 36 → 6 | 60 / 63 | 109 / 128 | 2 → 0 |
| 384 × 216 | 23 | 113 → 7 | 38 → 7 | 55 / 63 | 107 / 127 | 1 → 0 |
| 768 × 432 | 10 | 438 → 27 | 138 → 25 | 219 / 233 | 396 / 490 | 1 → 0 |
| 768 × 432 | 23 | 440 → 30 | 146 → 28 | 215 / 230 | 389 / 486 | 1 → 0 |

Across the four views, D-1248 reduced changed clear positions
from 1,095 to 70 and strong ones from 358 to 66. Their summed
channel drops fell from 18,532 to 4,252. It retained 549 of 589
strong plausible positions and 1,001 of 1,231 plausible positions
overall. The sum for the plausible group went from 26,570 to
24,403. Three new plausible positions appeared. The 87.3% strong
retention at 384 × 216 in phase 23 missed the 90% target. The
strong clear reduction exceeded 75% in each view. Removing all
the boxes gave exact off, on and return equality at both sizes
and phases. A T2 material control also matched at 384 × 216.

Within 36 cm horizontally of the raised box centre, clear
positions went from 434 to zero. Plausible positions in that
region also fell from 323 to 164. The source of a shadow cannot
be determined from its final colour. These counts do not prove
the correct size or intensity of its penumbra.

#### Rejected choices and movement

With fixed midpoints, a 5 cm minimum lateral radius and continued
search, D-1247 kept only 45 of 63 strong plausible positions in
the smaller phase 23 image. It also introduced eight strong clear
positions there. D-1249 softened the edge of D-1248 over one
pixel to either side. Across the four views this lowered the
summed clear error to 4,167 but increased clear positions to 118
and strong clear positions to 70. Strong plausible retention
fell to 547 of 589. At a fixed camera the phase-to-phase change
summed over all pixels rose from 1,242 to 1,290 levels at the
smaller size and fell from 5,725 to 5,649 at the larger size.
Keep D-1248. No general improvement from softening was established.

Translate eye and target together along X in 12 cm steps. Compare
the two materials at every stop in phase 10. Return to the middle
and require identical pixels. Projecting the five box bases at
every pose agreed with Bevy to within .000052 pixel.

| Shift | Plausible | Strong plausible | Clear | Strong clear | Distant |
|---|---:|---:|---:|---:|---:|
| −24 cm | 102 | 50 | 8 | 8 | 0 |
| −12 cm | 106 | 56 | 9 | 9 | 0 |
| 0 cm | 109 | 60 | 6 | 6 | 0 |
| +12 cm | 90 | 53 | 3 | 3 | 0 |
| +24 cm | 76 | 40 | 5 | 5 | 0 |

In the five retained views no clear position changed in the
raised-box region. The centre repeat matched with contacts both
off and on. Reproject each floor centre to the adjacent pose
in both directions. Restrict comparisons to the same ray class
at the nearest pixel. The sum of absolute changes in contact
amplitude on clear rays was 2,562 levels. On footprints with
all four neighbours valid, differences beyond the range of the
neighbouring values still totalled 360. Subpixel motion alone
cannot explain every change. The softened comparison gave 2,427
and 446 respectively. The two measurements use different sets
of pixels. Five poses without temporal accumulation do not
establish smoothness with a moving camera or moving objects.

#### Reproduction

The [software integration test](../crates/osage-render/tests/ground_sun.rs)
builds the scene without external assets. On this host the
software driver can be selected as follows.

```sh
env -u WGPU_ADAPTER_NAME WGPU_FORCE_FALLBACK_ADAPTER=1 \
  VK_DRIVER_FILES=/usr/lib/chromium/vk_swiftshader_icd.json WGPU_BACKEND=vulkan \
  cargo test -p osage-render --test ground_sun -- --ignored
```

For the detailed comparison, the local geometry and capture
scripts depend on the D-1246 control frames and the locally
compiled Bevy library names in the build scripts.

```sh
cd bench/out/agent-roadmap/d1247/test
./build
./run 1 short 16-10-30-10 16-10-30-23 >short.log 2>&1
./run 2 large 16-10-30-10 16-10-30-23 >large.log 2>&1
bash report short large
node stability.mjs short 16-10-30-10
node stability.mjs large 16-10-30-10
./build-move example
./run-move 1 movement >movement.log 2>&1
cd ../geometry
node geometry.mjs
python3 aperture.py
node motion.mjs ../test/movement
```

#### Verification of D-1247 through D-1249

The workspace Rust run excluding osage-client passed 2,059 tests,
skipped 101 and reported zero failures. Test binaries omitted
debug information at link time. This run began before the last
viewport and renderer-free registration changes. The final tree
passed all 69 osage-render library tests and the explicit software
integration test above. The latter checks an empty floor, the
reach of the blockers, removal and restoration of the camera
budget, precedence of native shadows and a second directional
light. Formatting and workspace Clippy with warnings denied passed.
The web build warned about large chunks and all 124 tests passed.
The offline dependency check passed advisories, bans, licences and
sources with warnings about duplicate versions, yanked versions
and an unused allowance. The knowledge check found zero issues
in 676 cards.

The T2 kart control compared the D-1241 executable in
`d1240/native` with the experimental D-1249 build in
`d1247/native`. Both ran headless on SwiftShader at 320 × 180
with a 272 × 153 internal image. Neither executed the contact
loop. The world did not request it and the tier provides no
contact budget. All four PNGs matched byte for byte at frames
16, 49, 82 and 115. The frame comparison returned
`frames_match = true`. The T2 run predates the return to D-1248
and the final compatibility edits. The separate T2 material
comparison above exercised D-1248 with explicit enrolment.

After 120 warm-up frames and three loading frames, all nine
measured frames exceeded 16.67 ms in both runs. Mean and p95
were 12,268.90 and 25,467.92 ms before, then 10,191.61 and
15,841.64 ms under concurrent CPU load. These software runs
establish image equality only. GPU cost, input latency and frame
pacing on the target machines remain open.

### Two-sided leaf light at fixed geometry

26 December 2026. R7, [D-1250](decisions.md#d-1250--let-light-through-foliage-without-changing-the-mesh).
The [leaf extension](../knowledge/algorithms/leaf-light.md)
retains Bevy 0.20.1 forward lighting. The earlier prototype
evaluated transmission separately and also changed the mesh.
This experiment holds geometry and visibility ranges fixed.
The world must request a foliage material on a scatter. No
world was changed.

#### Matched sheets

[The software test](../crates/osage-props/tests/leaf_light.rs)
draws pairs of sheets at 6 and 40 m, with two shadow cascades
and a 1024-pixel shadow map. Compare the original and a 180°
rotation, with the sun in front and behind, then repeat with
a normal and depth prepass. Average the central 8 × 8 pixels
in linear HDR. Keep reflectance for the specular lobe at zero
and disable ambient light. The native control uses the same
two-sided geometry, transmitted shadow receiver and enough
diffuse colour to match the original front on dark leaves.

| At 6 m, no prepass | Front, original / turned | Back light, original / turned |
|---|---:|---:|
| Opaque, tangents only | .10607 / .00000 | .00000 / .06243 |
| Native transmission, tangents only | .10607 / .07956 | .07956 / .06358 |
| Broad leaf, tangents only | .10607 / .10607 | .07956 / .07956 |
| Native transmission, flat map | .10628 / .00000 | .07939 / .00000 |
| Broad leaf, flat map | .10628 / .10602 | .07939 / .07960 |
| Needles, flat map | .10628 / .10602 | .05293 / .05306 |
| Broad leaf, no tangents | .10607 / .10607 | .07956 / .07956 |
| Broad leaf, .8 mask colour | .60938 / .60938 | .15234 / .15234 |

Across two foliage presets, four material inputs, two distances
and two prepass settings the largest difference between windings
was about .31% and the largest absolute ratio error was .0035
or less from five-decimal readbacks. Targets were 2% and .03.
The bright mask limits the ratio to .25 for both presets.
Two holes checked inside every masked rectangle above the
blocker remained black against the black background.

With the sun behind an opaque screen, the last row received zero
light to five decimal places. A point light alone behind the
eight sheets of that row gave .04211 to .11419 with the screen
removed and zero at all eight positions with it in place.
This checks transmitted shadow reception independently from the
normalisation of the directional light. It leaves the response
to a coloured environment and detailed normal maps open.

#### Backlit trees

Two local CC0 models use the same material slots, meshes, world
transforms, fixed phase 10, sun, sky and exposure in each pair.
Force opaque rendering on both sides of the comparison. Render
the whole geometry at 1280 × 720, with a single sample and no
temporal filtering or bloom. Only the foliage slot changed
material, 674,746 triangles on the fir and 1,939,380 on the
deciduous tree. Branches and trunk retained standard materials.
No geometry or per-vertex attributes were added. The camera
looks up as it approaches. Read linear light above the horizon,
weighted by coverage. A pixel counts as nearly black when its
tree luminance is below 5% of the sky luminance.

| Model | Distance | Nearly black, standard → leaf | Mean luminance, standard → leaf |
|---|---:|---:|---:|
| fir_sapling_medium | 32 m | 90.7% → 32.8% | .0070 → .0214 |
| fir_sapling_medium | 6 m | 98.1% → 38.1% | .0055 → .0182 |
| tree_small_02 | 32 m | 43.0% → 20.9% | .0316 → .0537 |
| tree_small_02 | 14 m | 47.3% → 20.1% | .0312 → .0564 |
| tree_small_02 | 6 m | 54.8% → 24.9% | .0237 → .0396 |

All 15 pairs, including five lateral views per tree at 30 m,
had identical alpha at every pixel. Camera steps were 1.4/60 m.
The mean absolute frame difference in luminance per unit of
previous coverage changed from .0945 to .0946 on the fir and
from .0816 to .0840 on the deciduous tree. This includes the
moving silhouette and the brightness change. Only the geometric
comparison is exact. The result does not establish a physical
reference for the illumination or smooth motion.

#### How much of the change remains after sampling the motion?

Repeat the five 30 m positions with two times the linear
resolution and four MSAA samples per pixel. Average each
2 × 2 block in linear light. This gives sixteen coverage
samples per output pixel. Lighting can still be shared across
MSAA samples. Each material has its own moving reference.

At each pixel subtract the reference luminance change from the
single-sample luminance change. Sum absolute differences above
the horizon, divide by the previous reference coverage and
average four steps. The coverage is identical between materials
at both rates. Count as interior only positions fully covered
in both frames at both rates. The edge includes partial
coverage and any change between sky and tree. The sky alone
had zero residual.

| Material | Total | Edge | Interior | Bright part of interior |
|---|---:|---:|---:|---:|
| Standard | .09102 | .07317 | .01785 | .00944 |
| Leaf | .09004 | .06908 | .02096 | .00932 |

With the leaf material, mean total error fell 1.1% and interior
error rose 17.4%. In the last column at least one of the four
samples exceeded sky luminance. This subset contributed slightly
less error. Dimmer interior pixels account for the rise. The
edge still supplied 76.7% of the total. The same coverage with
brighter leaves lowers the contrast against the sky. A general
reduction in flicker is unproven. Test edge sampling before
trading away highlight energy. Include reversals and newly
visible sky in any temporal comparison.

#### Existing levels and renderer selection

The island_tree_02 test uses a low sun and a 500 m visibility
range. The existing thinning path changes levels over 18–20 m
and 67.5–75 m. At 640 × 360 the two materials covered exactly
the same pixels at 80, 70, 32, 20.2, 19, 17.8 and 6 m and
three positions at 30 m. The three foliage meshes keep 714,744,
106,728 and 20,976 triangles. Six other meshes keep their
standard material. This checks the effect of replacing the
material at each position. The underlying level transitions
can still change the outline.

Repeat four positions with the Osage renderer choosing the
material, shadows, ambient occlusion and light from the sky.
Use a flat background without post-processing to read linear
values. T2 uses constant ambient light. With the atmosphere
disabled, T3 and T4 use the renderer's clear-day cubemap.
Disable ray tracing. Keep the same screen resolution and
shader phase across the three tiers.

| Distance | Nearly black, T2 standard → leaf | T3 standard → leaf | T4 raster fallback, both |
|---|---:|---:|---:|
| 80 m | 69.6% → 29.3% | 66.1% → 29.3% | 66.8% |
| 32 m | 71.8% → 33.0% | 75.3% → 41.5% | 76.0% |
| 19 m | 71.4% → 34.5% | 79.8% → 48.8% | 80.0% |
| 6 m | 71.2% → 36.3% | 86.2% → 54.1% | 86.5% |

Within each pair, alpha matched at every pixel. T4 retained
standard materials on all nine meshes and produced identical
linear frame files. The T3 shadow still looks dark at 6 m.
Coverage and the share of dark samples alone cannot rank
the tiers. This comparison excludes the live atmosphere,
camera effects, temporal reconstruction and traced illumination.

#### Reproduce the comparison

The sheet test needs no external assets. It selects a software
adapter and checks the loader configuration before initialisation.

```sh
env -u WGPU_ADAPTER_NAME WGPU_FORCE_FALLBACK_ADAPTER=1 \
  VK_DRIVER_FILES=/usr/lib/chromium/vk_swiftshader_icd.json WGPU_BACKEND=vulkan \
  cargo test -p osage-props -p osage-render --test leaf_light -- --ignored --nocapture
```

The local tree runs use the manifest entries in `assets/polyhaven`.
The ignored witness depends on locally compiled Bevy library names.

```sh
cd bench/out/agent-roadmap/d1250/tree
bash build
bash run walk fir tree=fir_sapling_medium at=32,6 aside=30 steps=5 sun=high lines=720
bash run compare fir/solid fir/leaf
bash run walk broad tree=tree_small_02 at=32,14,6 aside=30 steps=5 sun=high lines=720
bash run compare broad/solid broad/leaf
bash run walk broad16 tree=tree_small_02 at=14,6 aside=30 steps=5 sun=high lines=720 fine=2 samples=4
bash run compare broad16/solid broad/solid
bash run compare broad16/leaf broad/leaf
node motion.mjs
```

The level and tier comparisons use the same local build with the
material selection guard in place. The first two full-mesh runs
precede that guard and the automatic two-sided source filter.
Both original plants use a double-sided blended foliage slot.

```sh
bash build-levels
bash run-levels walk levels-low tree=island_tree_02 at=80,70,32,20.2,19,17.8,6 aside=30 steps=3 sun=low lines=360
bash run-levels compare levels-low/solid levels-low/leaf
bash build-tiers
for t in T2 T3 T4
do
  LEVEL="$t" bash run-tiers walk "$t" tree=island_tree_02 at=80,32,19,6 aside= sun=low lines=360
  bash run-tiers compare "$t"/solid "$t"/leaf
done
cmp T4/solid/frames.bin T4/leaf/frames.bin
```

#### T2 regression check

The T2 kart scene has no enrolled foliage. On SwiftShader Vulkan
the existing `d1247/native` report and the new `d1250/native`
report match at all four captured frames (16, 49, 82 and 115).
The PNG files are also byte-identical. Both runs used 320 × 180
output, 272 × 153 internal resolution and a 132-frame request.
The measured nine frames all missed 16.67 ms in both runs. Mean
and p95 were 10,191.61 and 15,841.64 ms before and 4,574.57 and
9,085.09 ms during this run. The concurrent CPU work changed.
These values cannot establish a speed change or GPU budget.

The kart build predates the final T4 override and the filter on
one-sided source slots. The tier comparisons above used the
updated renderer and explicitly enrolled scatter. Both the
renderer and placement tests cover the opt-in behaviour.
GPU timings, input latency and stability on two real machines
remain open.

#### Verification of D-1250

Formatting and workspace Clippy with warnings denied passed.
The workspace Rust run excluding osage-client passed 2,067 tests,
skipped 102 and reported zero failures. Test binaries omitted
debug information at link time. The targeted library runs
passed 26 props and 71 renderer tests. The ignored SwiftShader
lighting test passed separately. The web build passed with a
chunk size warning. A gaze test timed out twice under parallel
CPU load. All 124 web tests then passed with the ordinary
timeout. The offline dependency check passed advisories, bans,
licences and sources with warnings for 45 groups of duplicate
versions, five yanked versions and an unused allowance. The
knowledge check found no issues in 677 cards.

### Spatial antialiasing on trees and thin lines

26 December 2026. R10, D-1251. Keep the current FXAA High/High
on T1 and T2. In isolation it reduced mean motion error by 34.2%
on the broadleaf crown and 42.5% on the thin lines relative to
unfiltered AgX. These are measurements of the existing filter.
No alternative met the 10% improvement target on both inputs.

#### Inputs and controls

Take the last five broadleaf views with transmitted light from
D-1250, at 30 m. Crop 320 × 256 starting at (480, 192) with no
resampling. Exclude the last 32 rows to keep the horizon and
crop boundary out of the comparison. The reference averages
sixteen coverage samples in linear light. Lighting and mip choice
can differ from the single sample.

Separately, sample diagonal cables of width 0.45, 0.70, 1.00,
1.50 and 2.40 pixels and railings with a five-pixel pitch. Use
dark, bright and muted strokes on one sky. Move the pattern
horizontally by 0, .37, .74, .37 and 0 pixels. Compare centre
samples against a 4 × 4 grid integrated in linear light.

Replay opaque linear RGB through Bevy 0.20.1 on SwiftShader
Vulkan CPU. Use an unlit rectangle, nearest sampling, RGBA16F,
MSAA off, AgX, no bloom, dithering or upscaling. The no-tonemap
control reproduced all input RGB values after conversion to
half floats, including sky behind zero alpha. Apply AgX to the
reference without any further filtering. The first capture of
each mode repeated exactly. Both return positions of the line
pattern matched byte for byte in every mode. Returning to FXAA
after SMAA reproduced all five FXAA outputs on both subjects.

Measure linear luminance after AgX. Sum the absolute difference
from the reference per frame and the absolute difference of
changes between frames. Divide by the reference coverage of the
frame or the starting frame of each step, respectively. Use the
original masks for every method. Include spilled colour on clear
sky. Leave one pixel around the outside for the normalised Sobel
gradient. Report mean spatial error, mean Euclidean gradient
error and mean and worst motion error over four steps.

| Subject | Filter | Motion | Worst | Spatial | Gradient |
|---|---|---:|---:|---:|---:|
| Crown | Off | .09795 | .09975 | .07105 | .05460 |
| Crown | FXAA High/High | .06449 | .06526 | .04856 | .04027 |
| Crown | SMAA Medium | .07574 | .07707 | .05590 | .04448 |
| Crown | SMAA High | .08133 | .08300 | .05939 | .04689 |
| Crown | SMAA Ultra | .08091 | .08244 | .05901 | .04701 |
| Lines | Off | .14115 | .14141 | .07993 | .08472 |
| Lines | FXAA High/High | .08116 | .08143 | .06986 | .06844 |
| Lines | SMAA Medium | .06177 | .06233 | .04587 | .04770 |
| Lines | SMAA High | .06368 | .06377 | .04438 | .04682 |
| Lines | SMAA Ultra | .05433 | .05440 | .03940 | .04171 |

FXAA High/Ultra, Ultra/High, Medium/High and Extreme/Extreme
each changed crown motion error by less than .02% relative to
High/High. Medium/High missed the muted lines and increased
overall line motion error by 7.65%. The other three matched
High/High on lines. SMAA Ultra cut line error by 33.05% relative
to FXAA and increased crown error by 25.46%.

For contrast, measure the amplitude at one cycle per five pixels
over twelve railing periods on each of 48 rows. Average over rows
and poses, then divide by the reference amplitude. FXAA retained
85%, 72% and 81% for dark, bright and muted bars. SMAA Ultra
reached 108%, 89% and 102%. A value above 100% exaggerates
contrast. SMAA requires three passes and about 6.15 MiB of
intermediate textures per 720p view before alignment and lookup
tables. FXAA uses one pass. This isolates spatial filtering.
It establishes neither T2 performance with bloom and scaling
nor T3/T4 temporal quality, latency or real GPU costs.

#### Reproduce locally

The ignored comparison uses the D-1250 captures and the local
Bevy release build. Node 26 reads half floats directly.

```sh
cd bench/out/agent-roadmap/d1251
node crop.mjs && node lines.mjs && bash build
export VK_DRIVER_FILES=/usr/lib/chromium/vk_swiftshader_icd.json
export VK_ICD_FILENAMES="$VK_DRIVER_FILES" WGPU_BACKEND=vulkan WGPU_FORCE_FALLBACK_ADAPTER=1
unset DISPLAY WAYLAND_DISPLAY WGPU_ADAPTER_NAME VK_ADD_DRIVER_FILES ACES
XDG_RUNTIME_DIR="$PWD" ./filter tree16 tree lines16 lines
node measure.mjs tree lines > score.json
sha256sum -c inputs.sha256
```

### Temporal antialiasing across resolution changes

26 December 2026. R10 and R11,
[D-1252](decisions.md#d-1252--start-a-new-temporal-history-when-the-view-changes).
A quick return to the original resolution can bring back the
previous image in Bevy 0.20.1. On a static chart, the first frame
at the smaller size also darkened from .48600 to .26187 mean
linear grey when the camera kept its history.

The [camera pass](../crates/osage-render/src/post.rs) requests
Bevy's existing TAA reset on a change of target, physical size or
viewport, including its origin, and on reactivation. It preserves
explicit camera cuts. The [resolution plugin](../crates/osage-render/src/resolution.rs)
checks the loaded image extent once per marked image camera so
the projection updates on the resize frame, ahead of the asset
event. T3 and T4 need no new texture, copy or pass. T1 and T2
keep FXAA.

#### Separating old content from ordinary accumulation

Hold one full-frame perspective camera still on SwiftShader
Vulkan CPU. Use unlit checks, stripes and flat bands at .125 and
.875 linear grey. Each grid cell spans 3 × 3 pixels at A
(192 × 108) and 2 × 2 at B (128 × 72). Match the jitter phase
across 24-frame sequences. Compare raw RGBA16F with MSAA, bloom,
motion blur, tone mapping and dithering off. Measure the mean
absolute grey difference over the whole view.

| Comparison | Mean difference | Pixels above .05 |
|---|---:|---:|
| Fixed B, accumulated vs reset | .001821 | 194 / 9,216 |
| First B after A, accumulated vs reset | .224347 | 4,508 / 9,216 |
| A after five frames at B, accumulated vs reset | .177294 | 9,350 / 20,736 |
| A after one frame at B, two prior charts, both accumulated | .323512 | 11,102 / 20,736 |
| Same two charts, both reset at each change | 0 | 0 / 20,736 |

For the last two rows invert the chart in one run only before
the visit to B. The accumulated B images matched exactly. The
two runs diverged on return to A. Seven frames later their
mean difference was still .290275. Swapping equal-size
images with unchanged content matched uninterrupted accumulation.
Resetting on a target change protects against unrelated content.

Before the fix the camera missed a reset on downshift, equal-size
target change and viewport move. All three targeted tests now
pass, including the reversal, in-place image resize,
unaffected second camera and absence of extra resets on camera
motion, a delayed asset event or a change of effects alone.

With the actual T3 plugins, seven sequences gave seven explicit
starts, ten automatic resets and 151 frames with no reset. All
56 measured images (1,011,456 pixels) matched the independent
Bevy controls byte for byte, including steady accumulation.
Compilation was synchronous. A reset request alone cannot prove
the pipeline drew that frame. T4, split views, moving scenery
and hardware latency still need separate image or timing checks.

#### Reproduce the temporal comparison

Run `cargo test -p osage-render --lib temporal_history`. The
ignored directory `bench/out/agent-roadmap/d1252` holds
`red52.log` and `green52.log`. Follow `taa/integrated/README.md`
there to regenerate the standalone controls and integrated
captures with the local release libraries and SwiftShader.

### One addressable oak at six levels of detail

26 December 2026. R7,
[D-1253](decisions.md#d-1253--let-each-organ-keep-its-shape-across-tessellations)
and [D-1254](decisions.md#d-1254--keep-the-developmental-program-in-a-versioned-asset).
An individual blade can be rebuilt from its address without
generating its siblings. The [oak asset](../assets/procedural/oak/)
defines 297 axes (1 + 8 + 48 + 240) and nine leaf slots on each
terminal twig, or 2,160 leaves. The shared procedural library
derives child seeds from parent, domain and slot. It can deform
a shape while retaining topology and updating bounds. A common
triangle budget selects the highest affordable detail before
allocation, even with gaps or non-monotone costs. In the joint
test a coarse axis and a level 2 blade exactly exhaust the budget.
Direct lookups and traversal agreed for three tree seeds. Skipping
a subtree preserved the addresses and poses of surviving parts.

Geometry can run without private history and history without
Bevy. With both enabled, cutting limb 2 on a fork removed that
subtree on the fork alone. Limb 3 stayed identical. Dormancy
hid leaves and waking restored the same blade. Death left the
wood visible. Restoring the earlier checkpoint and replaying to
the cut before death recovered the blade. These are rules of
version 1 of the example asset. Imported trees retain their art.

#### Contour and projected silhouette

For each of 64 seeds, sample both margins at 1,024 positions
along the midrib. Measure the mean 3D distance between the mesh
edge and continuous outline. Level 4 reduced this error more than
tenfold for every seed relative to level 0. Six test seeds also
retained identical positions, normals, UVs and tangents at shared
vertices across refinements.

For the image columns render `OakLeaf::from_seed(1253)` on
SwiftShader, two-sided matte green with no texture, 4× MSAA,
fixed lights and orthographic scale of 8,469 pixels per metre.
View the blade head-on and from 23.7° above its plane. Count a
pixel when blue falls more than ten sRGB codes below the 240
background. Divide the symmetric difference of the silhouette
and level 5 by their union. Triangle counts refer to this blade.

| Detail | Mean contour error, 64 seeds (mm) | Triangles | Front | Oblique |
|---|---:|---:|---:|---:|
| 0 | 4.29325 | 20 | 18.5287% | 18.2747% |
| 1 | 2.03493 | 36 | 11.7466% | 11.5690% |
| 2 | .86077 | 152 | 4.4832% | 4.7498% |
| 3 | .25931 | 624 | 1.2600% | 1.4225% |
| 4 | .07743 | 2,528 | .2894% | .3587% |
| 5 | .02369 | 10,176 | reference | reference |

Thresholds of 60 and 100 kept level 4 below .30% front and
.38% oblique. All eight PNGs and the coverage table matched
byte for byte after moving the generator to the asset. This
measures one static silhouette in two projections. Botanical
accuracy and stability in a moving canopy remain open.

#### Cost of a leaf inherited from a tree

Start with `Oak::from_seed(1253)`. Resolving twig `[2, 3, 1]`
and slot 4 cost .887 / .961 µs median / p95 CPU time. Its
inherited seed is 12631627892009503377, giving a different
profile from the plate. Time profile construction, allocation
and release of the indexed mesh separately from lookup. Count
48 bytes per vertex and 12 per triangle in populated buffers.

| Detail | Triangles | Bytes | Median CPU µs | p95 CPU µs |
|---|---:|---:|---:|---:|
| 0 | 28 | 1,440 | 3.339 | 3.567 |
| 1 | 52 | 2,592 | 5.417 | 5.999 |
| 2 | 216 | 9,168 | 16.132 | 18.162 |
| 3 | 880 | 34,416 | 55.013 | 59.449 |
| 4 | 3,552 | 133,296 | 219.331 | 235.258 |
| 5 | 14,272 | 524,592 | 1,343.126 | 1,454.446 |

Use one i5-1335U thread, eight warm-up batches and 135 timed
batches, interleaving a control over all nine slots. Quantiles
use batch means with 900 calls for lookup and 180, 90, 45,
18, 3 and 1 for the meshes. With load above 42 on 12 logical
CPUs, level 5 reached 7.381 ms elapsed p95. These costs exclude
applying the pose, asset registration, upload and drawing.

#### Catalogue and reproduction

The [catalogue](../assets/procedural/oak/examples/catalogue.rs)
samples each axis at 0, .5 and 1 and stores both end radii.
Coordinates are in metres to five decimals. The middle sample
lies on the curve. An empty path denotes the trunk. Seeds 0
through 31 and 1253 yielded 9,801 distinct seed and path pairs
in 985,675 bytes, identical over two exports. Reconstructing the
quadratic curves placed all 9,768 child attachments within 10 µm
per coordinate of their parent curves.

```sh
cargo test -p osage-asset-oak --lib -- --nocapture
mkdir -p bench/out/agent-roadmap/d1252/oak
cargo run --offline --quiet -p osage-asset-oak --no-default-features \
  --features geometry --example catalogue > bench/out/agent-roadmap/d1252/oak/catalogue.json
```

The ignored `bench/out/agent-roadmap/d1252/oak` directory holds
the local SwiftShader and CPU witnesses. Run `bash cost` there
for the timing table, `bash build && bash run 1253` for the
plates and `python3 -B coverage.py` for the silhouette counts.

### Inverse modelling with two independent shape programs

26 December 2026. R7 authoring, D-1255 and D-1256. See the
[shared fitter](../knowledge/algorithms/procedural-fit.md) and
[offline editor](../tools/asset-studio/README.md). Compare two
questions in sequence. Which program and settings can explain several
specimens? With that choice fixed, which seed and change could explain
an unfamiliar specimen?

The oak program draws two tapered segments per axis from the native
catalogue. The coil program uses a widening spatial spiral. Each has
nine combinations of shared parameters. Fitting the two frontal oak
silhouettes from seeds 3 and 7 evaluates 441 parameter and seed pairs.
Both choose the oak with unit spread and girth, with their own seeds.
No individual change is allowed in this step.

Withhold an oak with seed 1253 and no subtree at slot 0. Rank the
hypotheses on its front view and only then check the side projection.
The score is intersection over union on centred 96 × 96 masks.

| Hypotheses | Count | Seed selected | Front | Held-out side |
| --- | ---: | ---: | ---: | ---: |
| Intact oak | 33 | 28 | 0.355845 | 0.271105 |
| Intact or missing one of eight limbs | 297 | 1253, slot 0 missing | 1 | 1 |

The second search costs nine times as many candidate projections.
The true answer belongs to its finite catalogue and uses the same
rasteriser as the references. For the coil, four distinct rises can
share one front view. Calibration preserves the tied seeds for each
specimen. Identification also retains ties. The orthogonal view
separates the four rises in the fixture. The editor can save a chosen
interpretation and reopen its seed and event without installing it
in a journal. The observations stay local.

These controls establish a benefit from admitting a known class of
changes on a synthetic test. Real camera pose, occlusion, arbitrary
program induction, event dates and the transfer of fitted parameters
to the native mesh remain open. No biological accuracy is implied.

### Native regression control for D-1252

The T2 320 × 180 CPU Vulkan control and the rebuilt renderer produced
the same four captures at frames 16, 49, 82 and 115. The image
comparison reported frames_match true. Mean frame time was 23,801.66
ms before and 18,898.77 ms after, with p95 of 41,184.02 and 35,530.91
ms respectively. Both runs missed every 16.7 ms deadline under heavy
contention on SwiftShader. Only nine frames were timed in each run.
The repeat used the built release executable. Scheduling differed.
These measurements establish no speed improvement. T2 uses FXAA.
See the T3 chart above for the temporal pass itself.

### Imported tree colour and structural levels, D-1260 and D-1261

On 27 December 2026 load five portable GLBs with Bevy 0.20.1. Use
seed 1253, light geometry and the workshop wound at year one. Run
`PropsPlugin` on the CPU. Request one `Woods` tree and two `Scatter`
copies of the same model with `Use::Whole`, LODs enabled and a
100 m limit. Compare ordinary selection with `KeepGeometry(vec![0, 1])`
on the second copy. Slot 2 carries the leaves on these files. Slots
depend on the model. The same importer rejects the compact file's
required EXT_mesh_gpu_instancing extension.

| Species | Mean sRGB8 before | Mean sRGB8 after | At 2 m | Auto at 70 m | Wood retained at 70 m |
| --- | --- | --- | ---: | ---: | ---: |
| Oak | 210, 208, 206 | 99, 118, 48 | 274,656 | 12,510 | 106,896 |
| Fir | 194, 187, 183 | 65, 77, 56 | 369,568 | 17,872 | 146,348 |
| Beech | 213, 213, 212 | 107, 130, 62 | 351,792 | 14,823 | 136,476 |
| Birch | 216, 214, 210 | 105, 118, 59 | 192,044 | 12,409 | 98,912 |
| Willow | 176, 172, 166 | 116, 120, 60 | 320,714 | 129,430 | 152,300 |

Colour columns average the three per-view means over top-level
atlas texels with alpha ≥ 128. All 983,040 alpha bytes matched the
old bake exactly. The change restored tint without changing coverage.
The views include the trunk and the existing depth darkening. The
card tests separately check the exact product on an indexed triangle,
the mask on overlapping surfaces and the uncoloured path. Both
clustered birch trunk meshes now carry colour on every vertex
(143 and 27 respectively, previously zero).

The final three columns count triangles in the active scatter levels
at fixed distances outside fades. Automatic counts match the old
implementation at 2, 8, 24 and 70 m. With the override, the original
two wood handles stay bound until the last fade at 90–100 m. The
birch keeps 95,760, 13,980 and 2,628 leaf triangles across its three
levels. Each protected tree has five child meshes and five prewarming
copies instead of nine of each. Retaining full wood is expensive,
especially on beech. It is an opt-in geometric reference. A cheaper
reduction preserving attachment points and UV charts remains open.

These are load-time and geometry checks. They do not measure shading
quality under a moving camera or establish a real-time budget. The
three existing kart wood models have no COLOR_0 on their 18 primitives,
so the kart bench can check regression only.

The software Vulkan T2 circuit run used 132 frames at 320 × 180.
All four captures matched the earlier D-1252 reference at frames
16, 49, 82 and 115. The mean changed from 18,898.77 to 3,864.27 ms
and the 95th percentile from 35,530.91 to 4,772.05 ms. Both runs
missed every timed deadline. With nine timed frames per run under
different loads, the comparison only supports image stability.

### Support-aware procedural levels, D-1262

27 December 2026. Run `node --test assets/procedural/trees/web/tree-lod.test.mjs tools/asset-studio/trees/glb.test.mjs`
and `node tools/asset-studio/trees/measure-lod.mjs`. Start at light
detail for seed 1253. Keep 15% then 3% of the blades, rounding up.
In each column compare against exactly the same blade instances on
the complete wood. This isolates branch removal. Counts include the
stem, branches and instanced blades. Native automatic thinning uses
a different sampling rule and moves the origins.

| Species | 15% control | 15% reduced | 3% control | 3% reduced |
| --- | ---: | ---: | ---: | ---: |
| Oak | 127,776 | 110,586 | 107,040 | 49,224 |
| Fir | 174,098 | 145,562 | 146,498 | 69,188 |
| Beech | 163,296 | 141,282 | 136,686 | 62,562 |
| Birch | 110,648 | 83,990 | 99,158 | 34,130 |
| Willow | 173,276 | 157,796 | 152,462 | 69,896 |

Every surviving origin matched the light tree exactly. The retained
axes use the original index ranges and attributes. A software WebGL
check with an orthographic camera moved from 15 m to 25 and 55 m,
then returned via 46, 43 and 16 m. The birch used three draws at each
of 192,044, 83,990 and 34,130 triangles and repeated the same levels
in reverse. The capture at the original 15 m pose matched byte for
byte. Comparing 15 m with 16 m gave slightly different shading.
The selected far group also round-tripped through both GLB encodings.
Shared vertex buffers still contain unreferenced vertices.

Measure masks in the same 24 m square at 256², 4 × 4 samples per
pixel, threshold 50%, azimuths 0°, 60° and 120°. At the 15% setting,
minimum intersection over union versus identical blades on complete
wood was 0.945. At 3% it fell to 0.867. Compared with the complete
light tree including its original leaf count, the minima were 0.728
and 0.579. Fir coverage increased by up to 20.8% at 3%. The 3% blades
look oversized when the frame is held fixed. These budgets exercise
the mechanism and are unsuitable for close inspection. The tests
establish neither smooth transitions nor a hardware frame budget.
The online workshop remains at the signed version from D-1259.

### More original insertions within the foliage budget, D-1263 and D-1264

27 December 2026. Compare D-1262 (`original`) with `two-triangle`
using `node tools/asset-studio/trees/measure-lod.mjs MODE SEED`.
Repeat with seeds 1253, 42 and 17. Use the same light reference,
frame, three azimuths and threshold as above. Each row aggregates
45 paired masks across all five species. IoU is intersection over
union of occupied pixels. Area error is the mean absolute relative
difference in fractional coverage. Percentages in the first column
budget foliage triangles, rounded up to whole original blades.

| Budget | Original IoU | Fitted IoU | Original area error | Fitted area error |
| --- | ---: | ---: | ---: | ---: |
| 15% | 0.789 | 0.846 | 5.01% | 2.72% |
| 3% | 0.685 | 0.732 | 11.50% | 7.05% |

All 90 overlaps improved, by at least 0.011. In all 30 specimen and
budget pairs, maximum reach from the insertion fell by 35–42% and
maximum transverse span fell by 16–58%. The new blades use the same
support paths. A shoot can run out of insertions before its triangle
allowance runs out. Total triangles then fall slightly. The extra
matrix and colour bytes per level range from 300,428 to 783,332
at 15% and 70,604 to 168,264 at 3%. The two levels share a 188 byte
blade mesh. Keep this option explicit while memory budgets are open.

For fir the first kite widened the needles by up to 22%. Fitting a
trapezoid to the same area and longitudinal centroid brought maximum
width 29–31% below D-1262. Compared with the kite, fir mean IoU rose
from 0.805 to 0.812 at 15% and 0.651 to 0.656 at 3%. One of 18 views
lost 0.00036. Relative to the full light crown, the worst remaining
area differences at 3% were +20.8% on fir and −12.5% on birch. Mean
absolute area error still rose for birch at 3% and willow at 15%
compared with D-1262.

In software WebGL the same outward and return sequence as D-1262
used three draws per tree at each level, with the following counts
for seed 1253. Returning to the original pose reproduced the image
byte for byte. The distant fir round-tripped in compact and portable
GLB, including its indices, UVs and placement.

| Species | Light | 15% | 3% |
| --- | ---: | ---: | ---: |
| Birch | 192,044 | 82,320 | 34,072 |
| Fir | 369,568 | 144,060 | 69,168 |

The far birch uses 1,408 blades instead of 479. Maximum blade reach
fell from 1.15 to 0.67 m. These are still oversized clusters in the
fixed frame. The masks measure occupied space only. Lighting, visible
switches in motion, overdraw and hardware frame time remain open.
This local engine option leaves the published workshop unchanged.

### Staggered tree transitions and loading, D-1265 and D-1266

27 December 2026. R8. [Tree transitions](../knowledge/algorithms/tree-transition.md)
share D-1264's axes and selected foliage. They change complete shoots
in 16 steps. To reproduce the geometry and browser checks, run

```sh
node --test assets/procedural/trees/web/tree-transition*.test.mjs tools/asset-studio/trees/glb.test.mjs
mkdir -p bench/out/tree-transition
node_modules/.bin/rolldown tools/asset-studio/trees/measure-transition.mjs --format iife --name TreeChecks --file bench/out/tree-transition/checks.js
printf '%s\n' '<!doctype html><meta charset="utf-8"><script src="checks.js"></script>' > bench/out/tree-transition/index.html
```

Open that local page in Chromium with WebGL2 and run these calls in
its console. The measurements below used software rendering with
SwiftShader. Each call creates a renderer and releases its context.

```js
for (const species of ['birch', 'fir', 'oak', 'beech', 'willow'])
  console.log(TreeChecks.measureTransition(species, 1253, 0))
for (const species of ['birch', 'fir'])
  console.log(TreeChecks.measurePreparation(species, 1253))
```

**Visible change.** Use a 320 × 320 antialiased colour pass, a 64°
vertical field of view, an eye height of 8 m and no shadow pass.
Vary radial distance in 16 equal increments at each handover, from
18 to 20 m and from 45 to 50 m. Redraw the preceding selection at
each new eye in both directions. Count pixels where at least one
8-bit RGB channel changes by more than 16. The abrupt baseline is
the difference between the two static levels at the outward limit
or the inward limit of Three's return margin. The mask reference
composes these two images using D-833's 64 × 64 screen ranks. It
measures ideal pixel replacement, excluding shader, depth and
submission costs. Each cell below gives the outward and return
peaks for one specimen, seen from one side.

| Species | Limit | Abrupt | Shoots | Screen mask |
| --- | ---: | ---: | ---: | ---: |
| Birch | 20 m | 6812 / 8918 | 1093 / 1125 | 538 / 569 |
| Birch | 50 m | 1000 / 1265 | 187 / 175 | 81 / 86 |
| Fir | 20 m | 5924 / 7902 | 827 / 859 | 478 / 503 |
| Fir | 50 m | 920 / 1211 | 149 / 157 | 82 / 78 |
| Oak | 20 m | 10049 / 13742 | 1581 / 1605 | 834 / 863 |
| Oak | 50 m | 1396 / 1761 | 245 / 254 | 124 / 122 |
| Beech | 20 m | 10724 / 14143 | 1661 / 1701 | 876 / 884 |
| Beech | 50 m | 1628 / 2012 | 310 / 307 | 133 / 130 |
| Willow | 20 m | 9158 / 12212 | 1262 / 1322 | 767 / 770 |
| Willow | 50 m | 1467 / 1848 | 262 / 279 | 111 / 126 |

Peaks fell by 81–89% against abrupt selection. The screen mask
achieved lower peaks on all 20 legs. Across the same legs the
sum of changed pixels increased from 114,092 for abrupt selection
to 194,001 with shoots, versus 113,310 with the mask. A pixel can
change repeatedly. The tests verify endpoint geometry including
the original attachments, transforms and tints up to permutation.
The reordered buffers had two endpoint pixels above the threshold
on oak at 20 m and one on beech at 50 m. The other eight pairs had
none. This is a geometry match with small raster differences.

**Cost.** The colour pass needed three draws at the endpoints and
up to four during a transition. A tree never exceeded the nearer
endpoint's triangle count. Across the 170 poses per direction the
shoots used 26,081,103 triangles in each direction, versus 35,181,770
outward and 16,823,780 returning with the abrupt control. The reverse
trip therefore cost 55% more triangles and the round trip cost 0.3%
more. These totals count one production view per pose. They exclude
diagnostic redraws. A complete two-mesh overlap would submit both
endpoints at every interior pose. The single wood index also reduced
retained geometry and instance array storage by 1,176,792 bytes on
the birch and 2,046,408 on the fir compared with three static levels.
These counts exclude textures, temporary planning data, object and
driver overhead and assume the original build inputs are released.

**First use.** Measure WebGL bufferData and bufferSubData calls on
new geometry. Move from 15 m to 19, 25, 47.5 and 55 m, then retrace
the path. The default first frame uploads 17 buffers. During the
first two crossings another seven and two buffers arrive. Wrapping
the first visible render in `view.prepare` uploads all 26 then.

| Tree | Initial bytes | Extra at 19 m | Extra at 47.5 m | Prepared initial bytes |
| --- | ---: | ---: | ---: | ---: |
| Birch | 5,900,416 | 482,560 | 107,008 | 6,489,984 |
| Fir | 10,645,186 | 1,254,112 | 261,440 | 12,160,738 |

After that loading frame both prepared trees issued zero additional
buffer transfers. All nine RGBA images, draws and triangle counts
matched their unprepared counterparts for each species. This shifts
work to admission. It leaves the total bytes unchanged. The checks
exclude texture transfers and do not measure upload latency. No
hardware pacing, rapid motion or visual preference claim follows.
The new view is opt-in. The signed workshop remains unchanged.

### Building a single distant level from a skeleton, D-1267

27 December 2026. R7 and R8. [Direct generation](../knowledge/algorithms/tree-level.md)
uses the same addresses as a static two-triangle band from D-1264.
The control keeps only that group. Its index omits tubes but its
vertex arrays still contain their rings. For a second control, use
meshoptimizer 1.1.1 to compact the index in first-use order and
remap the streams. Count each retained backing buffer once. Include
all stem, branch, blade, instance and index arrays. Count the six
base texture arrays separately. Exclude mip levels, objects, driver
overhead and temporary allocations.

```sh
node --test assets/procedural/trees/web/tree-level.test.mjs tools/asset-studio/trees/glb.test.mjs
mkdir -p bench/out/tree-level
node_modules/.bin/rolldown tools/asset-studio/trees/measure-level.mjs --format iife --name LevelChecks --file bench/out/tree-level/checks.js
printf '%s\n' '<!doctype html><meta charset="utf-8"><script src="checks.js"></script>' > bench/out/tree-level/index.html
```

Open that local page in Chromium. Run
`[1253, 42, 17].map(seed => LevelChecks.measureLevel(seed))` in its
console. The following table compares five trees shown together for
each seed. Each tree retains the same wound at 1.8 m. The 15% view
uses a camera at 24 m and the 3% view uses 55 m, both at 7 m height.
The columns give WebGL bufferData bytes and total colour triangles.

| Seed | Foliage budget | Static group | Direct | Triangles |
| --- | ---: | ---: | ---: | ---: |
| 1253 | 15% | 33,236,900 | 28,497,464 | 632,734 |
| 1253 | 3% | 26,440,628 | 11,409,596 | 284,908 |
| 42 | 15% | 33,636,120 | 28,812,800 | 638,828 |
| 42 | 3% | 26,751,756 | 11,509,452 | 286,586 |
| 17 | 15% | 33,388,396 | 28,656,176 | 635,944 |
| 17 | 3% | 26,501,556 | 11,357,424 | 283,292 |

Both paths used 15 draws. The first implementation reversed the
creation order of branch and foliage materials. The [opaque draw
sort](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLRenderLists.js)
then changed 8–16 pixels per view despite matching geometry. Restoring
the wood-first order gave six byte-identical 768 × 432 RGBA images
with Chromium and SwiftShader. This test excludes shadows and motion.

For seed 1253 at 3%, geometry storage fell by 55.6% on oak, 56.2%
on fir, 55.7% on beech, 65.9% on birch and 53.4% on willow. All five
branch meshes moved from 32-bit to 16-bit indices. At 15%, savings
ranged from 6.9% to 29.8%. Only the birch crossed the 16-bit boundary
there. In all ten cases, canonical first-use indices and attributes
matched meshoptimizer exactly, with equal final geometry bytes.
Base texture storage stayed at 20,932,608 bytes across the five
trees. Including those bytes gives savings of 31.7% at 3% and
8.7% at 15%. The far birch evaluated 1,408 of 15,960 poses and
swept 974 of 4,150 axes. Its unwounded GLB fixture fell from
5,563,956 to 2,918,396 bytes in compact mode and from 5,771,004 to
3,125,444 in portable mode. Both passed readback.

For a separate construction check, run the following in a fresh
Node process per method and seed. Use the same light bark and a
single 3% band, including the five species in each run.

```sh
for seed in 1253 42 17; do
  methods="compact direct"
  if [ "$seed" = 42 ]; then methods="direct compact"; fi
  for method in $methods; do
    nice -n 10 ionice -c3 node --expose-gc tools/asset-studio/trees/measure-level-cost.mjs "$method" "$seed"
  done
done
```

| Seed | Build then compact (ms) | Direct (ms) | Peak process KiB, compact | Peak process KiB, direct |
| --- | ---: | ---: | ---: | ---: |
| 1253 | 2794 | 2380 | 227496 | 220948 |
| 42 | 4004 | 1593 | 228536 | 221388 |
| 17 | 3557 | 1755 | 240924 | 223752 |

These single samples include procedural assembly and allocation.
The first column also includes building the light tree, extracting
a static level and remapping the selected branch buffers. It cannot
isolate the speed of meshoptimizer. Node 26.12.0 ran under variable
host load. Peak resident memory includes the runtime. Neither
measurement establishes frame pacing. Ranking still visits all
source slots, and a static level requires replacement on approach.

### Filtering the dated bark of five distant trees, D-1268

27 December 2026. R6 and R8. [Row filtering](../knowledge/algorithms/bark-mip.md)
runs on the D-1267 standalone builder. The five species use the same
geometry, seeds and dated injury in both versions. Compare mip 0 with
mips 1, 2 and 3. The full reference keeps the original 256-wide trunk
chart and 256² branch tile with automatic driver mip generation.

Run `node --test crates/osage-procedural/web/stem-surface.test.mjs assets/procedural/trees/web/tree.test.mjs tools/asset-studio/trees/glb.test.mjs`.
Rebuild the D-1267 browser bundle above, then evaluate
`[1253, 42, 17].map(seed => LevelChecks.measureBark(seed))`.
Read back the 768 × 432 colour pass in Chromium with SwiftShader.
Each of the 18 comparisons kept 15 draws, identical geometry bytes
and the reference triangle count. Each view uploaded 30 base maps.
Measure texSubImage2D bytes for those RGBA8 maps before downstream
mips. For seed 1253 the far group has 11,409,596 geometry bytes.

| Mip | Trunk charts (bytes) | Branch tiles (bytes) | Base maps | Far geometry and base maps |
| ---: | ---: | ---: | ---: | ---: |
| 0 | 17,000,448 | 3,932,160 | 20,932,608 | 32,342,204 |
| 1 | 4,247,040 | 983,040 | 5,230,080 | 16,639,676 |
| 2 | 1,060,608 | 245,760 | 1,306,368 | 12,715,964 |
| 3 | 264,576 | 61,440 | 326,016 | 11,735,612 |

At mip 2 a 256-wide chart uses a 3,072 byte working row, 1,024
bytes of warp and 3,584 bytes of accumulators beyond the output.
The periodic input tile, lookup table and wound list are separate.
The branch pass uses its own accumulator, reading directly from
the source tile. A separate parity check against the pre-change
builder reproduced all five unfiltered charts byte for byte with
two overlapping wounds at the seam. A birch injury at 1.8 m kept
its centre within 2 cm on the three reduced charts, and the number
of affected texels in each channel fell from year 1 to year 7.

Count pixels differing from the background in the **reference**
image. The mean is the largest per-view mean absolute RGB error
over those pixels, on a 0–255 scale. The peak is the largest single
channel difference. The last column counts pixels over 16 in any
channel across the three views. The foliage is unchanged and
contributes to the denominator. This measures the whole trees,
including the occlusion of bark by their crowns.

| Camera | Mip | Worst mean | Peak | Pixels above 16 |
| --- | ---: | ---: | ---: | ---: |
| 24 m | 1 | 0.0112 | 8 | 0 / 216,744 |
| 24 m | 2 | 0.0255 | 14 | 0 / 216,744 |
| 24 m | 3 | 0.0337 | 20 | 1 / 216,744 |
| 55 m | 1 | 0.0093 | 5 | 0 / 157,341 |
| 55 m | 2 | 0.0208 | 7 | 0 / 157,341 |
| 55 m | 3 | 0.0314 | 10 | 0 / 157,341 |

For a wounded birch at year 1 the compact Node GLB fixture fell
from 2,921,996 to 1,443,464 bytes at mip 2. Portable size fell
from 3,129,044 to 1,650,512 bytes. Both read back with the reduced
maps, same transforms and the selected reduction metadata.

**Generation cost.** Use the fresh Node process procedure in D-1267
with `node --expose-gc tools/asset-studio/trees/measure-level-cost.mjs direct SEED MIP`
at low priority. Compare 0 then 2 for seeds 1253 and 17, and reverse
the order for 42. Single samples for the five trees took 1,878,
1,723 and 2,208 ms at mip 0 and 2,404, 2,158 and 2,234 ms at mip 2
for seeds 1253, 42 and 17 respectively. Peak process RSS fell for
two pairs and rose for seed 17. These runs show a resident array and
transfer saving with extra filtering work. Keep synchronous creation
outside the frame loop. The comparison covers neither close-ups,
alternate lighting, motion nor frame times on physical GPUs.
Texture reduction remains an explicit option for standalone groups.

### Planning bark resolution for a mixed-depth cell, D-1269

27 December 2026. R6 and R8. [The planner](../knowledge/algorithms/bark-budget.md)
estimates screen pixels per texel from a conservative stem bound
before generating any axes. Give all five placements one shared
ceiling for their 30 maps. Compare with the finest common mip that
fits the same ceiling. This tests better use of the available space.
A uniform policy can leave substantial space unused.

Run the independent chain, projection and admission checks and
build the browser measurement locally.

```sh
node --test crates/osage-procedural/web/bark-budget.test.mjs assets/procedural/trees/web/{tree-budget,tree-level}.test.mjs
mkdir -p bench/out/tree-budget
node_modules/.bin/rolldown tools/asset-studio/trees/measure-budget.mjs --format iife --name BudgetChecks --file bench/out/tree-budget/checks.js
printf '%s\n' '<!doctype html><meta charset="utf-8"><script src="checks.js"></script>' > bench/out/tree-budget/index.html
```

Open the local page in Chromium and evaluate
`[1253, 42, 17].map(seed => BudgetChecks.measureBudget(seed))`.
Here the WebGL2 backend was SwiftShader. Use a 768 × 432 frame
at 60° vertical field of view, 2.4 m above ground. In order of
increasing depth, the birch, oak, fir, beech and willow stand at
5, 11, 21, 28 and 48 m. Hold the geometry at the D-1267 15% setting
to isolate bark. Give each trunk the same year-one wound at 1.8 m
and evaluate at year two. Compare with the same trees at mip zero.
Render a second pass without leaves. Read the premultiplied RGBA
buffer with a transparent background. Require matching coverage
and compute mean absolute RGB error over nonzero alpha pixels in
each pass, in codes from 0 to 255.

The three-stem oracle examined all 64 mip combinations for each
candidate byte and dimension cap and recovered the lowest worst
nominal shortfall. In the five-tree views, count the integer levels
requested by WebGL texStorage2D, including the narrow tail after
the width reaches one texel. Both sRGB colour and linear
normal and roughness have four bytes per texel.

All 24 policy results matched the predicted base and complete chain
costs. The full-detail reference took 27,903,096 to 30,929,652
nominal bytes. Each view issued 15 calls with foliage and ten
without. The full pass retained 632,734, 638,828 and 635,944
triangles for seeds 1253, 42 and 17 respectively. Alpha was identical
to the corresponding reference in every comparison.

These are unweighted means of the three per-seed errors. The last
two columns show actual allocated texel bytes for seed 1253 only.

| Ceiling (MiB) | Full uniform | Full planned | Wood uniform | Wood planned | Uniform bytes | Planned bytes |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.78864 | 0.27245 | 1.28605 | 0.46323 | 434,040 | 931,704 |
| 2 | 0.27000 | 0.24711 | 0.45700 | 0.41433 | 1,740,408 | 2,030,712 |
| 4 | 0.27000 | 0.07953 | 0.45700 | 0.14987 | 1,740,408 | 3,732,600 |
| 8 | 0.07652 | 0.01513 | 0.13727 | 0.03640 | 6,970,488 | 8,351,352 |

The planner lowered both mean errors in 11 of the 12 pairs. At
1 MiB it chose levels 2, 2, 3, 3, 3 for all three seeds. Even then
a single channel could differ by 78 codes. At 8 MiB seed 17 chose
1, 0, 2, 2, 2. Wood error rose from 0.0206 to 0.0310 and whole-tree
error from 0.0126 to 0.0144. Both policies peaked at 19. Resolving
the largest estimated texel cannot guarantee the best RGB average.

Counts exclude alignment, geometry, driver overhead and transient
memory. The sample covers a single static view, fixed lighting and
a single shared mip per pair of materials. Actual allocation differs
even at the same ceiling. This measures a loading choice and says
nothing about streaming during motion or frame time on hardware.

### Sharing geometry on the Iris Xe, D-1274

28 December 2026. The [device comparison](../research/22-indexed-draws.md)
found 23.80% smaller vertex and index buffers with one oak level per
seed and 48.44% with all six. Independent uploads and both shared
addressing modes rendered identical pixels. The Bevy consumer is opt-in.

The Grenelle–Bir-Hakeim trees already share their geometry. Grouping
their placements saved 295 calls over 58 views in the browser. Matching
the original view and normal transforms preserved the images. Full-scene
p95 stayed above 16.67 ms at both sizes on T2 hardware. Keep the
original browser path and measure pass costs versus internal resolution
next. T3 reference hardware, physical response and the full route remain
open.

### Drawing detail per placement, D-1275

28 December 2026. R8 and R13. The [native comparison](../research/23-view-detail.md)
used 58 S6 stations and 720p, 1080p and 1440p buffers on one Iris Xe.
Box culling preserved all pixels and saved 59.24% of tree triangles.
The 1080p pass median fell from 1.92 to 1.49 ms while p95 rose from
3.04 to 4.21 ms. Independent levels reduced coverage disagreement by
69% and 84% versus a shared level at the same two ceilings, using more
of each ceiling. Extra index storage cost 78,000 bytes. Keep this
optional in the renderer. Full-scene pacing and response remain open.

### Sharing the four values of a material cell, D-1276

28 December 2026. R6 and R13. The [ground comparison](../research/24-ground-programs.md)
retained the original two pipeline descriptors in the test. The UV
fragment program went from 6,768 to 6,230 instructions after SPIR-V
optimisation. On a software adapter 1,048,576 noise samples and 11
material images matched the original. The CPU texture inspection path
now agrees with floor-based cell coordinates on both sides of zero.
In the headless T2 comparison on Iris Xe, opaque time fell by 1.59
and 0.07 ms in opposite run orders. Mean frame time improved in one
order and regressed in the other. All four runs missed 16.67 ms.
Frame 300 failed exact comparison even between baseline repeats.
The three later captures matched across runs. Keep the shared code
and leave the frame-time target open.

### Preparing aggregate levels once per mesh, D-1277

28 December 2026. R8 and R13. The [mesh comparison](../research/25-aggregate-levels.md)
found identical output on 576 imported primitives for two-level and
single-level requests. On a Core i5-1335U the median time saving for
two levels on the 19 large aggregates was 65.4%. Peak process memory
for the largest pine fell from 833.8 to 554.6 MiB. Its two levels
still took 2.04 seconds. This reduces work on first use. Check actual
entry and interaction stalls separately.

### Spatial reconstruction under the interface, D-1278

28 December 2026. R11. On the [two S6 turns](../research/26-spatial-reconstruction.md#direct-raster-check)
the optional area filter reduced RGB RMS against bilinear by
5.23%, 5.41% and 5.63% at 85%, 65% and 50% internal width.
All filters used the same directly rendered inputs. The turn
filter still had the lowest error with usable history. On a
Vulkan CPU adapter the native material tracked a changing scene
image within one code of the scalar reference and preserved
a one-pixel interface mark. Leave defaults unchanged pending
device costs and full-route timing.

### Discrete frame costs on the published build

28 December 2026. The [L4 receipts](../research/27-frame-costs.md)
at `672137f` reproduce a T3 mean failure (17.35 ms) and a T4
mean pass (25.20 ms). Both p95s exceeded their budgets at
19.93 and 39.27 ms. The two profiles followed the same race and
camera. They provide earlier native diagnostics for the shared
renderer. S6 qualification and input latency remain open.

### Device selection in a populated view, D-1280

28 December 2026. R8 and R11. The [visibility study](../research/27-frame-costs.md)
checks 56,126 synthetic meshes. With 45,325 marked levels the
guarded option reduced median main-world update time in ten of ten
paired trials. With 8,192 delegated, five of ten improved. The
complete Lavapipe software draw took 67.28 ms at median on the
existing path and 101.75 ms with delegation. An immediate return
of all levels to CPU visibility was expensive. Keep the CPU path
as the default. The integration test checks the first frame and a
repeat, including an edited camera layer mask, a hidden parent,
a shadowed receiver and a distance overlap. It passed on software
adapters with and without indirect culling support.

The native 128×72 synthetic comparison on Iris Xe found no stable
total gain. The median was 33.50 ms on CPU and 33.69 ms guarded.
All twelve RGB pairs matched. The device option remains off by
default. This test does not qualify a tier.

### Culling static placements by group, D-1281

28 December 2026. R8. The [static batch study](../research/28-spatial-batches.md)
replays both directions of the T2 camera path. On the forward
sequence, the shared planner with target 256 and cap 32 reduces
mean placements submitted from 20,462 to 8,263. Visible groups
rise from 3 to 26.37. All placement attributes, triangles and
atlas levels matched the single-mesh control. This is an optional
preparation policy. The complete device frame, including the
extra submissions, remains to be measured.

### Preparing alpha-tested images from tiles, D-1282

28 December 2026. R8. In the [texture comparison](../research/29-alpha-textures.md)
the three model atlases took 110.32 ms at median in aggregate
against 359.21 ms for the previous implementation. On pine,
peak additional storage declined from 18.5 to 5.3 MiB. All mip
levels matched the original bytes. Dense textures showed much
smaller gains. This concerns preparation on the CPU.

### Preparing fitted views directly from mesh buffers, D-1283

28 December 2026. R8. The [view comparison](../research/30-indexed-views.md)
replays thirteen variants. The three tree sets took 2.02 seconds
of CPU time at median against 4.40 with expanded triangles.
The peak additional heap fell from 171.97 to 21.33 MB. All 39
linear pictures and nine output atlases matched. This measures
one load-time step. Asset decoding, level construction, uploads
and display latency have separate costs.

### Preserving the area of filtered masks, D-1284

28 December 2026. R8. In the [mask comparison](../research/31-filtered-masks.md)
the mean area error on 1,170 isolated software renders fell
from 2.407 to 0.629 percentage points. The number of cases
invisible at all 16 offsets fell from 79 to 48. Motion error
increased. On 14 perspective views of overlapping trees,
disagreement with the high-resolution reference rose from
0.7656 to 0.7967 points. Keep this option off by default and
evaluate overdraw and motion alongside coverage.

### Measuring visual levels before a view selects them, D-1285

28 December 2026. R8. The [geometric comparison](../research/32-surface-distance.md)
reached the requested gap on 26 pairs at both tolerances.
Median CPU time for twelve model comparisons fell from
1,304.04 to 530.08 ms against a native single-face control.
On the bridge, the tighter upper endpoint changed one of
2,979 placement choices. The 720p view submitted 13,643
fewer triangles with one extra draw. It changed 41 pixels
including 17 changes of occupancy. Use the timing as a
preparation cost and the pixel counts as a separate check.

### Checking spatial batches in the full T2 frame, D-1281

28 December 2026. R8 and R13. In the [full replay](../research/28-spatial-batches.md)
the grouping plan changed three tree meshes into 65. The
opaque pass took 0.53 and 2.29 ms longer in the paired orders.
The direction of the p95 change reversed. Three captures
matched across all four runs. Frame 300 varied even between
repetitions of the control. Keep the original grouping by
default. All four means exceeded 16.67 ms on the busy host.

### Filtering overlapping cards, D-1284

28 December 2026. R8. In [held-out perspective views](../research/31-filtered-masks.md)
the isolated calibration left gaps through several overlapping
layers. After raising the calibrated alpha of sampled reductions
by one eighth, disagreement at 640×360 fell from 0.7600 to
0.7274 points on Iris Xe and from 0.7552 to 0.7251 on Lavapipe.
Both colour and its change in motion improved on average. At
1920×1080 disagreement on Iris Xe fell only from 0.3662 to
0.3633 points. Keep this option for crossed cards separate
from the isolated-mask method. The default stays unchanged.

### Stable particle variation, D-1286

28 December 2026. R9. The renderer now lets a caller
[address each particle](../research/34-particle-variation.md)
by source, step, effect, outlet and ordinal. In the T2
diagnostic changing traversal changed 184 of 252 launches
with the previous stream and none with the new sampler.
The latter also preserved all 126 remaining launches with
half the outlets. On frame 300, the permutation changed
202,751 pixels above one code before and 42 afterwards.
An unchanged repeat still varies. Admission, cadence and
blending remain separate concerns.

### Fewer triangles on closed solids, D-1287

28 December 2026. R8. The [closed surface option](../research/33-indexed-reduction.md)
keeps the original material samples. At the six grid counts
the mean coverage difference at 384 pixels falls from 2.436%
to 0.470%. It takes 210,528 additional bytes to keep both
reduced index lists on the three originals, compared with
671,552 bytes for separate grid levels. The contract excludes
open geometry. Of 398 other primitives only twelve were
closed and eight reached the requested budgets. Measure
before selecting this preparation method.

### Fewer samples for a distant view, D-1288

28 December 2026. R8. The [prefix table](../research/36-vertex-prefixes.md)
can now bind independently authored triangle lists to
the same budgeted generator interface. At the lowest
setting on the three measured solids, 2,298 of 22,503
samples suffice. With all three levels resident the
vertex payload is 1,206,768 bytes versus 1,781,056 for
independently packed levels. Measure the input vectors,
remap and upload separately when choosing residency.

### Generated visual levels in a complete scene, D-1296

30 December 2026. R8 and R13. The [offline comparison](../research/offline-mesh-selection.md)
retained 42,956 of 47,758 triangles at the strict limits. The primary
geometry remains in the file. Follow the [scene qualification plan](../research/mesh-scene-qualification.md)
to trace actual draws, compare the cost of loading and switching levels,
then check memory, responsiveness and motion on S6. Keep generation
opt-in pending the per-tier results.
The [30 December survey](../research/open-source-candidates-2026-12-30.md)
lists six open-source projects and a separate test for each.

## Parametric human programme — December 2026

The seven-phase [GNM human representation programme](gnm-human-programme.md) extends the existing human module and gaze experiments, with independent acceptance gates. It does not replace the mapped city delivery sequence.
