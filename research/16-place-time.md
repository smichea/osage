<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Reconstructing the surroundings of a place at a specified instant

Research proposal, 20 December 2026. No source package was acquired, no
scene was reconstructed and no new wire format is assumed.

**Question.** What could a visitor see, hear and encounter here at that
instant, and which details can the available records support? A useful
answer might identify a high coastline while leaving the exact anchorage,
visibility and population unknown. A photorealistic picture can convey
unwarranted certainty.

**Recommendation.** Resolve evidence once in the shared engine, before
the world starts. Publish an immutable description of the scene, its
alternatives and its gaps. Worlds choose what a visitor may do.
Clients choose how much visual detail to draw. Neither choice should
silently change the place, date, event sequence or evidence.

## What Osage can reuse

| Existing mechanism | Contribution | Missing distinction |
| --- | --- | --- |
| [WorldDescriptor and EarthFrame](../spec/proto/osage/v0/protocol.proto) | Optional Earth anchor, orientation, content URL and tick frequency | A complete coordinate operation, vertical datum and historical date |
| [Region state and TimeSync](../crates/osage-server/src/region.rs) | Shared ticks and server times for synchronization | The time represented by the world and when each source became available |
| [Cube hierarchy](../knowledge/modules/osage-cubes.md) | Spatial selection in metres at multiple scales | Which revision of an object existed and which floor it occupied |
| [Municipal inventory](../knowledge/algorithms/paris-city-inventory.md) and [boundary audit](../knowledge/algorithms/paris-official-footprint.md) | Digest-addressed pages, spatial intersections and explicit overlaps | Historical validity and resolution of contradictory records across layers |
| [Weather](../knowledge/algorithms/paris-weather.md) and [trading hours](../knowledge/algorithms/passy-hours.md) | A late client can seek conditions from a common tick | The pilot's repeating shower and accelerated day carry no evidence of actual past conditions |

Reuse the pilot's lessons about immutable inputs and late joins.
Keep city-specific schedules, coordinate constants, data approvals and
gameplay in their respective adapters. A first experiment needs only
offline inputs, a world-level content reference and a shared tick anchor.

## Comparison of documented approaches

The following sources were reviewed on 20 December 2026. For a production
reconstruction retain the exact dataset editions and tool versions used,
including inputs whose publisher later revises them.

### Two time axes

[Osmium time-filter](https://docs.osmcode.org/osmium/latest/osmium-time-filter.html)
can recover a map database snapshot from a history file. An edit entered
in June can describe a building demolished in March. Conversely, an
existing building may have been mapped years after construction.
[OpenHistoricalMap's date tags](https://wiki.openstreetmap.org/wiki/OpenHistoricalMap/Tags/Key/start_date)
address feature lifetimes and allow year or month precision. Neither a
map edit timestamp nor a year-only tag establishes the hour of a change.

[CityGML 3.0](https://docs.ogc.org/guides/20-066.html) separates a
feature's real-world lifespan from the lifetime of a version in the
city model. [XTDB](https://docs.xtdb.com/about/time-in-xtdb.html)
documents how to query valid time and system time independently.
This pairing is the strongest semantic baseline for retroactive
corrections. Osage can use an immutable collection of assertion revisions
and two interval filters before considering a dedicated database.
The cost is retaining superseded records and their provenance.

Use the catalogue's transaction time for “known to this system”.
Preserve distinct timestamps for capture, publication and ingestion.
A newly digitized 1890 timetable may establish what was printed in
1890. Its modern ingestion alone cannot establish what an individual
traveller knew. Reconstructing information available publicly at the
time needs publication evidence and an explicit alternative policy.

### Place, geometry and accessibility

Use stable feature IDs scoped by authority, building, platform and level.
Names, addresses and platform numbers can change. If multiple places
match, return candidates before choosing the local frame.
[PROJ's topocentric operation](https://proj.org/en/stable/operations/conversions/topocentric.html)
provides a reference for converting geocentric positions to an east,
north, up frame. Record axis order, units, coordinate epoch where
applicable, vertical datum, origin and orientation. Preserve the
source geometry and transformation revision. Refuse an unqualified
mix of ellipsoidal and local elevations for contact surfaces.

Prefer dated surveyed geometry for floor height, track separation and
stairs. Use an attributed footprint extrusion as a visual hypothesis
when height or roof detail is unknown. A period photograph can constrain
appearance and signs from a registered viewpoint. It rarely resolves
occluded surfaces or the opposite side of the building. A modern scan
requires evidence of continuity before use in an earlier scene.
Spatially coincident platform, subway and footbridge polygons must stay
separate. Require an explicit level connection and a serviceable route
to claim a transfer. A missing lift record leaves step-free access unknown.

### Civil time, movement and conditions

Resolve civil time with a pinned [IANA time-zone database](https://www.iana.org/time-zones)
and retain the zone and offset alongside the instant as in
[RFC 9557](https://www.rfc-editor.org/rfc/rfc9557.html).
An overlap requires a choice between offsets. A clock gap requires a
corrected input. Do not silently normalize either. Retain the original
calendar convention for older records and reject unsupported conversions.

[GTFS Schedule](https://gtfs.org/documentation/schedule/reference/)
supplies services, calendar exceptions, stops, pathways and planned
times. Evaluate agency service dates, including the previous service
day after midnight. Convert elapsed service seconds from local noon
minus twelve elapsed hours, respecting clock changes. Preserve times
beyond 24 hours. [GTFS Realtime](https://gtfs.org/documentation/realtime/reference/)
distinguishes predictions and timestamped updates. To replay a past
prediction retain the archived message, trip instance, stop sequence,
feed timestamp, receipt time and uncertainty. A missing update neither
confirms punctuality nor proves cancellation. Never retroactively apply
a live feed to an unrelated service date.

Calculate solar direction from location and instant using a pinned
reference such as [pvlib's SPA implementation](https://pvlib-python.readthedocs.io/en/stable/reference/generated/pvlib.solarposition.get_solarposition.html).
Record whether elevation includes atmospheric refraction. Local shade
depends on the dated geometry. Rank weather observations by variable,
location, instrument support and time coverage. [ERA5](https://cds.climate.copernicus.eu/datasets/reanalysis-era5-single-levels)
offers hourly atmospheric estimates on a 0.25° grid. This is a useful
fallback for regional conditions. It cannot resolve a passing shower
under one platform canopy. Retain accumulation windows and units.
Surface wetness needs preceding precipitation, shelter and drying.
Without that history, mark it unknown or explicitly modelled.

For crowds and sound, prefer licensed aggregates and documented events.
A platform announcement in a timetable does not establish that it was
audible. If an operator wants atmosphere, draw anonymous synthetic
agents and sounds under a separate labelled seed. Avoid inferring
individual identities, trajectories or conversations from aggregate data.

## Proposed minimal shared contract

A pure resolver takes explicit inputs. A caller requesting “latest”
must first freeze a catalogue revision and cutoff. All times below
use signed integer microseconds on a declared UTC/POSIX mapping.
Retain input precision and reject unsupported leap-second input.
A historical report such as “daybreak” can instead constrain a window.
Retain the source label, calendar, event-relative qualifiers, candidate
windows and conversion assumptions. A chosen instant within a window is
a scenario parameter. It does not improve the source precision. A query
with no defensible conversion can still return an ordered event sequence.
The following names describe fields conceptually.

| Record | Required data |
| --- | --- |
| Request | Place ID or geodetic anchor, bounded extent in metres, vertical range or level selection, target instant T or candidate windows, calendar and civil-time interpretation, catalogue cutoff K, catalogue digest, requested layers and policy revision |
| Assertion | Source-scoped subject ID, property, typed value and units, spatial support and reference frame, valid interval, catalogue interval, evidence kind, precision or bounds, source revision and rights record |
| Source revision | Publisher and stable locator, digest and edition, capture and publication times if known, ingestion time, licence, attribution, permitted uses and parent revisions |
| Result | Resolved request, frame, selected assertions and alternatives, missing or restricted coverage by property, derived asset digests, derivation versions, optional seed, authoritative contact and connectivity references, manifest digest |
| Playback binding | Result digest, region anchor tick, represented instant at that tick, tick frequency and rational rate of represented time |

1. Normalize the location and time. Reject ambiguous inputs before
   choosing content. Resolve renamed features through dated ID mappings.
2. Select spatial candidates intersecting the extent and level. For
   exact half-open intervals require both `valid_from <= T < valid_to`
   and `recorded_from <= K < recorded_to`. Preserve tombstones. An
   unknown boundary differs from a documented open-ended interval.
   For uncertain boundaries report definite presence only if **every**
   admissible interval contains T. Otherwise report possible presence
   when at least one contains T. Never turn a month into a precise day.
3. Filter permitted uses before making derived geometry available.
   Resolve by property and evidence type. A surveyed height can coexist
   with a predicted arrival. Preserve equally credible conflicting
   heights as alternatives. Stable sorting makes output deterministic
   without converting a tie into a fact.
4. Distinguish observed, scheduled, predicted, modelled, illustrative
   and unknown values. Record conflicting or blocked claims separately.
   Carry source precision, spatial support, age and uncertainty units
   through transformations. Never fabricate a numeric confidence score.
5. Freeze a canonical manifest ordered by stable IDs and source digests.
   Include policy, transformation, time-zone and generator revisions.
   Cache derived pages by the selected dependencies, including the
   evidence intervals and any seed. A correction invalidates descendants
   while earlier manifests stay reproducible where rights allow.
6. For an evolving scene, pre-resolve transitions over a bounded time
   window at the same cutoff. Evaluate represented time from the tick
   difference using integer rational arithmetic and a specified rounding
   direction. A frozen scene uses a zero rate. Crossing a validity boundary
   changes the authoritative revision at one shared tick. A late join
   starts from that revision. If coverage expires, expose a gap.

Preserve a derivation graph along the lines of
[W3C PROV](https://www.w3.org/TR/prov-dm/). Track data licences separately
from code licences. [OSM](https://www.openstreetmap.org/copyright)
uses ODbL. [OpenHistoricalMap](https://www.openhistoricalmap.org/copyright)
documents a CC0 default with individual exceptions. Check each source,
including transit archives, imagery and derived products, for the intended
display, combination and redistribution. Preserve required attribution.
Keep unreviewed sources out of distributable outputs and expose only a
permitted gap marker. A link to a specification grants no dataset rights.
Use the repository's asset approval and manifest process for any later
acquisition.

## Worked example — approaching Samar with Magellan’s expedition

Ask for a view from a vessel when the crew first sees Samar. A place
name fixes neither the eye position nor the direction of travel.
The observer belongs offshore. Resolve a set of possible approaches
towards the high land and retain the evidence for each.

### Separate the events

The dates below preserve the voyage account. The principal source is
[Antonio Pigafetta, translated in the Stanley edition](https://www.gutenberg.org/files/74723/74723-h/74723-h.htm)
(search for Zamal). This is one participant's account in translation.
Keep it distinct from later identifications and commemorations.

| Voyage date in March 1521 | Evidence | Constraint on the reconstruction |
| --- | --- | --- |
| Saturday 16, daybreak | Pigafetta describes sighting high land called Zamal. The [Philippine historical registry](https://philhistoricsites.nhcp.gov.ph/registry_database/samar-ruta-de-la-expedicion-magallanes-elcano-en-las-islas-filipinas/) places the approach approximately around Guiuan and Calicoan and records movement towards Suluan. | Start at sea. Require visible elevated terrain in at least one plausible bearing. The marker location does not fix a ship position. |
| Sunday 17 | The account moves to a different island for water and rest. The [Homonhon marker](https://philhistoricsites.nhcp.gov.ph/registry_database/homonhon-2/) identifies the landing there. Pigafetta reports two tents for the sick. | A shore camp belongs to this later episode. Its exact position and arrangement remain unknown. |
| Monday 18, after a meal | Pigafetta describes a boat with nine men approaching and an encounter ashore. The [Philippine commemorative account](https://www.nqc.gov.ph/en/resources/homonhon/) associates these visitors with Suluan and describes islanders sighting the ships on the 16th. | Distinguish seeing ships from meeting their crews. Model this documented meeting separately. Do not infer the first ever contact between populations, a clock minute or verbatim dialogue. |

The [National Quincentennial Committee's comparison](https://www.nqc.gov.ph/en/resources/when-our-ancestors-discovered-magellan/)
also discusses pilot Francisco Albo's route via Yunagan and Suluan.
Keep the route testimony alongside the sighting account. A named
waypoint is weaker than a surveyed vessel fix. The expedition's
description of a place as uninhabited cannot decide customary use,
ownership or the presence of people out of sight.

### Calendar choices change the query

* **Source chronology.** Retain 16, 17 and 18 March, with the weekday
  sequence above. Those labels keep the shipboard narrative comparable
  with the cited Philippine markers.
* **Calendar conversion only.** Reading those labels as Julian dates
  gives 26, 27 and 28 March on a proleptic Gregorian calendar. The
  [US Naval Observatory's calendar rules](https://aa.usno.navy.mil/data/JulianDate)
  explain the ten-day separation in this period. This changes the written
  date while preserving the weekday. It does not determine longitude or
  local civil time.
* **Modern local-day hypothesis.** The same voyage account at Cape
  Verde reports a Wednesday aboard when people ashore reckoned Thursday.
  If a reconstruction chooses to advance the westbound ship's day by
  one at the Pacific crossing, the corresponding labels become 17–19
  March Julian or 27–29 March proleptic Gregorian. This is a separate
  convention applied to the scene. The Cape Verde observation does not
  date an adjustment at Samar. Neither modern Philippine standard time
  nor a precise UTC timestamp appears in the sighting record.

Do not turn daybreak into 06:00. Branch over observer height, candidate
offshore positions and dawn definitions. Check solar altitude and
terrain visibility with a dated terrain hypothesis, Earth curvature
and a stated refraction assumption. Test a clear horizon and reduced
visibility. Reject a sighting viewpoint if every candidate ray to high
land is occluded. A passing ray cannot prove the true position.
Use modern topography as a labelled proxy where no historical survey
exists. Remove unsupported modern infrastructure. ERA5 starts in
1940 and supplies no weather observations for this scene. Wind, cloud,
wave state, tide, shore vegetation, ship spacing and the precise landing
beach all need independent evidence or explicit scenario variants.

## Proposed falsification tests

The controls below guide validation. The [civil day](../knowledge/algorithms/civil-day.md)
and [deadline](../knowledge/algorithms/civil-deadlines.md) controls now
cover the second row. On 2026-12-20 the pinned day resolver and the
local Python zoneinfo tables from edition 2026e agreed on 518,400
UTC lookups and 172,800 local candidate lists. Both readings of
02:29:35 on the October test day produce the same physical trip in
the courtyard. Only the second misses the civil cutoff at elapsed
tick 25. This experiment takes the transition excerpt as input.
Multi-day schedules, full database import and historical conversion
remain open.

| Change or control | Required observation |
| --- | --- |
| Compare an Osmium snapshot, a valid-time-only filter and the two-axis resolver on a synthetic correction to an anchorage identification | Before ingestion preserve the original claim. At the correction cutoff select the new interpretation only for its valid interval. The old manifest remains reproducible. |
| Query a modern site by UTC and local time, then submit nonexistent 02:30 on 30 March 2025 and repeated 02:30 on 26 October 2025 in Europe/Paris | Equivalent instants select identical claims. Reject the gap and demand an offset for the overlap. Keep the two overlap instants one hour apart. |
| Give a shoreline change only a year and introduce contradictory elevations | No exact change date or unique contact height is published. Affected traversability remains unresolved. |
| Resolve the sighting, landing and meeting individually under each calendar convention | No shore camp or meeting at the first sighting. The order and intervals between source days survive conversion. No minute-level observation is emitted. |
| Remove a weather archive, a licence record or an observation | Report missing, restricted or unknown status respectively. No silent modern replacement, export of blocked content or fabricated weather. |
| Permute identical inputs 100 times, replay from a late join, compare two visual tiers and vary the crowd seed | Stable manifest for identical inputs. The same authoritative facts, contact surfaces and shared tick transitions across tiers and seeds. Synthetic layers may differ. |
| Compare a full scan and a spatially indexed query on the same frozen catalogue | Identical selected facts and gaps. Record candidates, bytes, cold and warm p95 latency and peak memory. Measure frame pacing and input latency independently on target hardware. |

Start with the three reported episodes and a synthetic coastal ridge.
A full scan provides a transparent reference. Add indexing, prefetch
and optional modelled detail only after the two cutoffs, missing records
and coordinate tests pass. No claim about historical fidelity follows
from a smooth frame rate or a visually persuasive reconstruction.

## 21 December 2026 follow-up on changing source precision

A date in an author's [question](../knowledge/algorithms/question-dates.md)
and the dates in the underlying source serve different purposes.
For example, the shipboard exercise uses 16 March on the voyage
calendar. A request for 17 March can identify the landing reading,
but it supplies neither the missing site nor authority to move the
shipboard observation onto that day. Validate the entire candidate
period against the author's request before constructing a scene.

The [place and episode check](../knowledge/algorithms/question-subjects.md)
adds an independent requirement. In the voyage exercise the phrase
`à terre` can describe two episodes on Homonhon. Constraining the
question to 17 March leaves only the landing. Requiring a landing
and the offshore site leaves no coherent reading, even if the date
is unspecified. A place name alone supplies neither an event nor
geometry. The [comparison](../knowledge/algorithms/question-subjects.md#oracle)
measures consistency with an authored vocabulary. It cannot establish
that the names identify a particular historical site.

The [D-1018 comparison](../design/decisions.md#d-1018--keep-the-precision-of-uncertain-boundaries-in-a-dated-world)
uses the year, month and day precision described in
[EDTF Level 0](https://www.loc.gov/standards/datetime/) and the
[OpenHistoricalMap date guidance](https://wiki.openstreetmap.org/wiki/OpenHistoricalMap/Tags/Key/start_date).
Keep validity distinct from the catalogue revision as in
[XTDB's two time dimensions](https://docs.xtdb.com/about/time-in-xtdb.html).
Osage defines its own semantics for possible days at an exclusive end.

The [reference and results](../knowledge/algorithms/uncertain-boundaries.md#oracle)
cover 116,424 civil queries. Replacing a reported month or year with
its first or last day produced 5,628 or 4,536 false definite answers
on that matrix. The constant-work test agreed with exhaustive
enumeration throughout. The result concerns logical consistency.
No performance comparison with a historical database was run.

Two [drawing assumptions](../crates/osage-scenario/tests/site_editions.rs)
on one day can now change whether a witness can pass on a report.
A [synthetic panel](../design/15-authoring-prototype.md#when-the-month-of-a-change-is-known)
also shows how an obstruction changes an observation. Neither control
establishes how shorelines changed. An excavation or dated material
record would still have to justify each claim, and the author must
supply any relationships between the change dates of separate claims.

## 21 December 2026 follow-up on simultaneous changes

Two intervals can meet at a shared endpoint as described in
[OWL-Time](https://www.w3.org/TR/owl-time/). The temporal constraint
approach of [Dechter, Meiri and Pearl](https://ics.uci.edu/~csp/r10.pdf)
and the [Unified Planning STN implementation](https://unified-planning.readthedocs.io/en/latest/_modules/unified_planning/plans/stn_plan.html)
provide ways to reason about feasible times without fixing every day.
A statement of absence during an entire visit can leave two possible
orderings. The change can precede or follow the visit.

[D-1019](../design/decisions.md#d-1019--resolve-shared-changes-on-one-civil-calendar)
adds revision-scoped links for changes the author identifies as
simultaneous. On the [four-event matrix](../knowledge/algorithms/shared-changes.md#oracle),
independent pair checks accepted 10,565 combinations for which no
common calendar existed. The shared solver agreed with enumeration
on all 49,152 cases. A [fictional refit](../design/16-experience-library.md#one-decision-about-a-linked-refit)
compares the same mission with four independent decisions and a single
linked decision. In one version a panel blocks the report and in the
other the listener learns the value.

These comparisons establish consistency within the stated model.
They supply no empirical evidence of a shared date for any real pair
of historical events. Weather, intraday changes and uncertainty in
the source relationship itself remain separate questions.
