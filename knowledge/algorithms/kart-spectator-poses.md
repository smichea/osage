---
type: Algorithm
title: Independent spectator poses in a camera light field
description: Bake mutual occlusion and changes in illumination for groups of moving figures and select their poses during a race.
resource: https://github.com/smichea/osage/blob/main/worlds/kart/components/boundary-light/src/group_bake.rs
licence: MIT OR Apache-2.0
status: draft
tags: [kart, rendering, light-field, animation]
sources:
  - id: regional-light
    title: Regions and the light between them
    resource: https://github.com/smichea/osage/blob/main/design/05-regions-and-light.md
generated: { by: "OpenAI/Codex", at: "2026-11-29T14:46:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A spectator can hide the person behind them, cast a shadow on a tier or expose a patch of sky. A grandstand with 32 independently reacting sections has over four billion pose combinations. The kart needs the result from any camera position inside its baked cube.[^regional-light]

# Idea

Store a decision tree only where poses can change a light sample. A branch asks which pose one group occupies. A leaf contains the colour and depth for all configurations still possible along that branch.

# Method

Start with every group seated. For the primary ray, find the closest moving surface first and use its distance to limit the search through static geometry tiles. Record the group that supplied the visible surface and any other group whose alternative pose could reach the ray ahead of it. For each of four diffuse illumination rays, a moving blocker is sufficient evidence that the sky is hidden while that blocker stays in place. If the fixed geometry blocks the sky, it stays hidden in every pose.

Choose one unresolved group. Reuse the current response for its seated branch and trace the alternative for its raised branch. Trace newly revealed surfaces and illumination paths in that branch. Stop when every group on the observed paths has been decided. Collapse branches with identical children. Store the unchanged samples directly in the six faces of the [camera field](/algorithms/kart-boundary-light.md).

# Invariants

Both poses of a group fit in its declared world-space envelope. All pages list the same triggers in the same order. Different sections can share both mesh hierarchies. The camera stays inside the baked corridor. The original fixed sky and one diffuse bounce determine the light.

Version 3 stores six seated faces and a sparse `groups.kgt` file. Its header is ASCII `KGT1`, then the total texel count and group count as little-endian u32. An ascending texel index introduces each preorder tree. An internal node is a u32 group index followed by the seated and raised subtrees. A leaf is u32::MAX followed by four little-endian floats for linear RGB and distance. The page metadata specifies the number of records. A page with no changes has a 12-byte sidecar.

At page load the client puts the trees in additional layers of the same RGBA32F array. A face texel with depth −2 points to its root. A kart crossing a trigger changes a uniform bit mask. Each of the shader's 16 interpolation taps resolves its own tree before blending.

# Cost

On 29 November 2026, an Intel Core i5-1335U baked four stepped rows with eight sections per row and three spectators per section. A 0.5 m camera cube with three spatial positions and 48 angular samples per axis took 5.32 s on CPU. Its 124,416 samples required 158,440 evaluations. The 8,691 changing samples used 760,836 bytes of decision data. At 192 directions per axis the same cube took 53.4 s for 1,990,656 samples, including 139,591 changing samples. The detailed decisions used 12,269,052 bytes. Measurements with the same stand over a billion-triangle terrain are in [paging triangle geometry](/algorithms/paged-light-geometry.md).

# Failure modes

Many groups influencing the same sample can still cause exponential growth during baking. The packed page must fit the client's 256-layer format limit. Each group has two discrete poses. Continuous deformation or movement beyond a group's envelope calls for new geometry and a new bake. Low angular resolution blurs heads and silhouettes.

# Alternatives

For a single group the client also supports two full resident pose images reconstructed from a sparse XOR patch. Static camera fields support up to three diffuse bounces through the regional solver.

# Oracle

Two overlapping occluders above a floor are baked independently in all four arrangements. All 31,104 decoded RGBA samples match in each. Of 2,482 changing samples, 653 show an effect from the rear group only in one front-group pose. At 1,906 samples the colour changes at unchanged depth. The selective bake takes 34,576 complete sample evaluations.

The 96-person stand has a second oracle. It places every mesh in a static scene for five configurations, including only the high bit, two mixed masks, all seated and all raised. Every one of the 622,080 surface values or sky misses matched. The native shader's lookup on SwiftShader returned all 2,488,320 expected 32-bit words. An offscreen race rendered the detailed page for 132 frames and changed the group mask 45 times as karts passed. [Stand comparison script](https://github.com/smichea/osage/blob/main/worlds/kart/components/boundary-light/examples/check_stand.py).

# Reuse

The exporter writes a tier with two spectator groups and a larger stand with 32 sections. A group description specifies two glTF poses, a swept bounding box and a kart activation radius in metres. List group files in bit order. The stand meshes are produced from the kart world's seated and standing figures.

```sh
cargo run --release -p osage-kart-native --no-default-features --example spectator_light_zone -- /tmp/stand
kart-light-bake /tmp/stand/stand /tmp/stand /tmp/field-96 0.75,1.15,-0.25 0.5 3 48 1000000 -1,-0.1,0 --zone-groups /tmp/stand/stand-groups.json
python3 worlds/kart/components/boundary-light/examples/check_stand.py target/release/kart-light-bake /tmp/stand /tmp/field-96
OSAGE_KART_BOUNDARY_FIELD=/tmp/field-96 target/release/kart-native --bench --headless --track forest --tier T2 --frames 132 --resolution 256x144 --camera 1,1.4,0,-5.5,1.1,0 --film 12,132,24 --out /tmp/stand-frames
```

[^regional-light]: [Regions and the light between them](https://github.com/smichea/osage/blob/main/design/05-regions-and-light.md).
