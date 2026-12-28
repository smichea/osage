---
type: Module
title: Grenelle riverbank
description: Join the mapped Seine to the district backdrop without expanding pedestrian access.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/build_riverbank.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, geometry, terrain]
generated: { by: "OpenAI/Codex", at: "2026-12-16T22:07:50Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Connect the water and street edges at the Grenelle end of Bir-Hakeim. The addition is visual. The old support grid still determines where people can walk.

# Concepts

Use the registered bridge end as origin. Project the mapped shore and the upper ground edge onto the transverse axis. Keep the 160 m band around the deck. Work in metres along the bridge for each cross section.

# Architecture

Merge the station sets of the existing bank, water and Port de Suffren. Split the ground at the road edges. Lower the asphalt by 12 cm. Partition it into seven bands including two continuous edge lines and a dashed centre. Insert cuts at each paint transition using cumulative length along the mapped polyline. All three painted bands share the bridge mark material. Extrude the vertical masonry and coping in the same sections. Extend the foot below the water plane. The generated tile has eight courses per 2.56 m square. Exclude parapets within 14 m of the bridge axis. Compare two levels of planting at six shared sites.

# Interfaces

The optional [area-stratified foliage](../algorithms/grenelle-leaf-patches.md) flag `--leaf-patches` implies `--broadleaf` and keeps the original triangle budget.

For the combined S6 walk use `--s6` on the pinned dressed courtyard
manifest. It includes the tower, visual island, both banks, planting,
roof and frontage relief and the [Passy blocks](grenelle-passy-blocks.md).
Keep the courtyard building out of procedural elevations. Run the
[paired checks](../oracles/grenelle-route-geometry.md#s6-combined-city-results)
before changing either input. The optional `--s6-link` includes the
[visual bridge approach](grenelle-passy.md) with the same S6 controls. Its [pedestrian extension](grenelle-passy-access.md) crosses the avenue.

Supply the immutable source manifest and a new output store. The optional `--cygnes` redirects the backdrop node to a fitted mesh and adds the [island and opposite bank](grenelle-cygnes.md). The optional `--eiffel` adds the [tower and upstream terrain](grenelle-eiffel.md). The optional `--roofs` adds [illustrative roof pitches](../algorithms/grenelle-roofs.md) and implies frontages. The optional `--frontages` adds [wall relief](grenelle-frontages.md). The optional `--broadleaf` flag requires the registered Island Tree 02 model and its buffer locally. The command prints the new manifest path.

# Invariants

Check the horizontal frame and pinned scene. Re-extract the original collider payload. Update the contact and route scene hashes and the bollard contact binding when present. Keep the old grid bytes and the original source objects. Reject unknown roles.

# Knowledge

The [cross sections](../oracles/grenelle-route-geometry.md#grenelle-bank-comparison-plan-2026-12-16) measure the two seams and test a missing face. The [tree selection](../algorithms/grenelle-tree-reduction.md) compares static geometry reductions.

# Reuse

The [daylight trial](grenelle-daylight.md) records the approach and an oblique river view. The camera at (58.6, 12, 30) looks at (91, −2, 82) in visit coordinates. Compare the same camera and light across the two bundles.

# Limits

The shelf elevation, wall section, six metre transverse road width, lane markings and trees are illustrative. No surveyed cross slopes, accesses or transitions. The model ends at the transverse limits and leaves the rest of the river undressed. The road follows a source axis only within this band. Source changes require a new fit.
