---
type: Algorithm
title: Paris landmark streaming
description: Select the illustrative Eiffel tower beyond the local window while retaining its actual inventory bounds.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, rendering]
sources:
  - id: cook
    title: Pilot landmark extraction
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_crossing.py
  - id: client
    title: Island WebGL control
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-survey.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T16:25:25Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A window centred on Bir-Hakeim misses a tall landmark whose base
lies several hundred metres from the viewer.

# Idea

Give the landmark its own selection distance. Retain the original
projected geometry for municipal coverage.

# Method

Verify the [tower](../modules/grenelle-eiffel.md) node, Q243 identity,
mapped centre, illustrative role and double-sided material.[^cook]
Use the [bank palette](paris-bank-pages.md) to preserve four colours
and every indexed corner in a single object. For each horizontal axis
take the maximum of zero and the two directed gaps between window
and object bounds. Admit the page if the Euclidean length of these
gaps is at most landmarkRange. The default is twice the page width.
Clone a single-sided material for the tower only and release the clone
on eviction.

# Invariants

Keep the original bounds, scene frame and source identity. Other
objects retain their window tests. Seven 81 m cells contain projected
tower faces in the 7th district. Every one already contained another layer. No additional
contact or terrain is supplied.

# Cost

The 12,296 triangles share 11,935 indexed vertices. The compressed
page uses 208,389 bytes. The directory grows from 5,302 to 5,657 bytes.
All 22 earlier page descriptors and hashes remain unchanged.
The client adds 360,216 typed array bytes.
One island circuit reads the tower once. All geometry takes 18 reads
versus 224 with independent boots. Tracked buffers return to 1,382,074
bytes. These figures exclude GPU and JavaScript overhead.

# Failure modes

Distance ignores occlusion, field of view and projected size. Looking
away can still load the tower. The optional [night wash](paris-landmark-night.md)
only affects the tower. Weather remains outside this loader.

# Alternatives

Set landmarkRange to zero to require actual bounds intersection. This
avoids the transfer at the bridge but removes the tower from that view.
Expanding the entire scene window would select unrelated layers too.

# Oracle

Use the [survey commands](paris-survey-stream.md) on a fresh inventory.
Compare all 36,888 corners to the pinned GLB, including RGB and winding.
Check the decoded 330 m height and sub-millimetre positions. Verify
that a failed transition keeps the clone and a successful departure
disposes it. The software WebGL control[^client] aims at the tower
centre from the survey start at an elevation of 37.3 m IGN69.
Hiding the tower changes 717 of 25,600 pixels. The 18 overhead return
frames still match their outbound counterparts.

# Reuse

Pass landmarkRange in metres to the [city loader](../modules/paris-skyline.md).
Treat this range as a pilot setting pending broader visibility tests.

[^cook]: Version four of the crossing directory carries one tower page.
[^client]: Both visibility frames use the same camera and render settings.
