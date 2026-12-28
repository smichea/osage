---
type: Algorithm
title: Routing Paris contacts across replicated doors
description: Choose a single finite path for a short sound and retain the listener-side direction.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/animation/acoustics/routes.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, audio, geometry, replication]
sources:
  - id: probes
    title: Steam Audio C API guide, pathing
    resource: https://valvesoftware.github.io/steam-audio/doc/capi/guide.html
  - id: aperture
    title: Shortest path through ordered finite openings
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/src/object/rooms/path.rs
  - id: trial
    title: Replicated passage controls
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/tests/road_passages.rs
generated: { by: "OpenAI/Codex", at: "2026-12-16T18:43:46Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A newly observed door used to replace the native listener's previous
passage. Two closed leaves in series therefore contributed at most one
transmission, often none when neither passage contained both endpoints.

# Idea

Review on 2026-12-16. [Steam Audio pathing](https://valvesoftware.github.io/steam-audio/doc/capi/guide.html)
uses a visibility graph over baked probes.[^probes] The visit already has finite
door openings and room volumes. Reuse the [Osage convex aperture solver](acoustic-room-portals.md)
for geometry[^aperture], and compare routes by transmitted energy at the listener.
The offline solver is the geometric baseline. Preserve its distance
within 0.1 mm on a controlled bend. Match the single-door result exactly
and the product of energy fractions for two doors. Test both directions,
an alternate route and packet removal. No baked probes or new wire fields.

# Method

Use the identical origin, yaw and bounds of a repeated cell as its
identity in passage version 1. Visit simple sequences in stable order
with a work limit. For each crossing, test both incident segments
against that leaf in its current pose. Count a hit at their shared
endpoint once. Choose one path by summed band energy after geometric
spreading. The listener hears the direction of the final segment with
the length of the entire path.

## Straight visibility

The first two-door trial had a 1.37 mm vertical error in the apparent
source vector although the length bracket had converged. The [single
passage](../modules/paris-acoustic-passage.md) already intersects finite
rectangles. Test the direct segment first and require nondecreasing
intersection parameters. A feasible direct ray attains the Euclidean
lower bound and must preserve the input vector exactly. Reserve the
iterative solver for occluded or out-of-order apertures.

# Invariants

Changing packet arrival order should not change a route. A missing
passage cannot continue filtering later events. Keep the existing
single-passage contract and the direct fallback outside mapped rooms.

# Cost

Expand at most 64 partial paths per contact. Reuse geometry
until the corresponding entity changes or leaves.

# Failure modes

Independently rounded representations of a shared room can disconnect
a path. The graph cannot describe several coincident rooms with the
same volume. A budgeted search can miss a stronger alternative.

# Alternatives

Using door centres overestimates distances. Choosing the fewest doors
can prefer a closed leaf over a nearby open detour.

# Oracle

Use the regional tests[^trial] and the native sound receiver without a device.

On 2026-12-16 all five regional controls passed. The offset path measured
5.656854 m against the analytic 4√2 m. Two closed leaves transmitted
[0.0625, 0.0016, 0.00000625] of the incident band energies. The native
receiver measured −6.03 dB with either leaf closed and −12.06 dB with
both closed relative to both open for the test strike. These are ratios
of summed stereo sample squares. The nine audio and contact tests ran
in a standalone Rust harness importing the native modules. The equivalent
Cargo filters for reproducing the geometry and strike controls are

```sh
cargo test --release -p osage-world-paris -p osage-paris-server --features road-animation --test road_passages -- --nocapture
cargo test --release -p osage-paris-native --features road-audio --bin paris door_filters_only_crossing_strikes -- --nocapture
```

This checks geometry and transmission on controlled inputs. A matched
Steam Audio scene, timing comparison and listening trial remain open.

# Reuse

[Native contact playback](../modules/paris-road-native-audio.md) uses the
same route for footsteps and impacts.

[^probes]: https://valvesoftware.github.io/steam-audio/doc/capi/guide.html

[^aperture]: https://github.com/smichea/osage/blob/main/worlds/ville-paris/src/object/rooms/path.rs

[^trial]: https://github.com/smichea/osage/blob/main/worlds/paris/world/tests/road_passages.rs

## Browser transfer plan

Review on 2026-12-16. Keep the same pathing comparison and the same
Rust solver for the browser. The existing courtyard recipe handles one
leaf and transforms a direct vector into camera space. Reimplementing
the iterative solver in JavaScript would introduce a second numerical
baseline. Compile the native graph separately for WebAssembly, outside
the walk predictor. Require the same two-leaf products and bent bearing
within 0.1 mm, including a change and entity departure. Measure the extra
module size. Keep the existing recipe available while the module loads.

## Browser results

On 2026-12-16 the [WebAssembly module](../modules/paris-passage-web.md)
added 188,177 uncompressed bytes in release mode. The bent vector differed
from [4, 0, −4] by 0.000192 mm. Chromium verified per-leaf changes, the
two-door products, mismatched identifiers and departure. The Node worklet
trial measured −12.05919 dB with two closed leaves and −6.03464 dB with
either one closed against the open pair. The native and web results agree
within 0.01 dB for this strike. The two one-leaf renders were sample-identical
within each client. This compares implementations of the same model.

## Mapped exit plan

Review on 2026-12-16. Apply the same finite-opening method and the
probe comparison above to Grenelle. The original two measurement cells
end 1.5 m past the hinge, so the baseline returns unit transmission for
a listener at the mapped arrival. A single longer box would omit the
exit constraint. Instead extend the corridor to the common end of the
two measured walls and join a narrow arrival volume by an open portal.
Reuse the native object profile as an independent geometry and material
check. Require one timber crossing when closed, zero when open, and the
direct axial distance within 0.1 mm. Keep the two-cell cook reproducible
and measure the additional wire bytes. A free opening has no action,
door identifier, material loss or journal of its own.

The [mapped trial](../oracles/pedestrian-impact.md#connected-courtyard-arrival)
recovered the timber transmission at the arrival. The independent object
profile and the graph agreed within 0.005 mm in path length. The extra
opening and volume cost 188 bytes per geometry publication. The release
WebAssembly module grew from 188,177 to 188,915 bytes. Reject two cells
whose interiors lie on the same side of an opening even when both share
the aperture rectangle. A failed replacement removes the complete pair
of edges.
