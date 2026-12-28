---
type: Module
title: Grenelle frontage kit
description: Fit courses, bays and projecting balcony rails to the mapped background walls.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/riverfront.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, buildings, geometry]
generated: { by: "OpenAI/Codex", at: "2026-12-16T22:26:20Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Replace the appearance of the repeated window tile on selected Grenelle elevations with an illustrative kit that casts shadows and appears in the river.

# Concepts

Use a frame along each indexed vertical rectangle, up and outwards. Select the plain building material of the pinned visit within 200 m of the river view. Test facing, width, height and three one-metre outward segments against the other walls in plan. Exclude the strip occupied by the photographed MCJP glazing.

# Architecture

Choose integral storey and column counts from metres. Apply wider bays to commercial buildings. The source identifier selects plaster tone, panes and blind placement. Project the base, courses and zinc-coloured cornice from the original plane. Add two possible balcony levels on wider non-commercial walls. Pack the faces in a single mesh with linear RGBA bytes and one rough opaque material.

# Interfaces

On the S6 build, `exclude` identifies the courtyard building by source
ID. Skip the whole shell before panel selection. The roof generator
takes its candidate IDs from the remaining panels. This also removes
relief on the closed sides of the same building.

Add `--frontages` to the [bank cook](grenelle-riverbank.md) and its independent geometry check. The new node records source IDs, wall endpoints, height, subdivision counts and the first triangle of each panel.

# Invariants

Retain every source mesh and contact shape. Keep each vertex within its wall in local width and height, between 4 and 72 cm outward. The checker recovers matched source corners by position and normal and counts the four vertices of each pane.

# Knowledge

The [coverage and cost trial](../oracles/grenelle-route-geometry.md#grenelle-frontage-trial-2026-12-16) compares the original flat finish and the optional geometry.

# Reuse

Select another river viewpoint by changing the facing and distance checks together. Re-evaluate the curtain exclusion and source material for a new tile.

# Limits

Window positions, storeys, colours and balconies are illustrative. Glass is opaque. The three plan samples can miss partial obstructions. Thin trim can alias at a distance. Relief is a visual overlay, with no collision or interior. Roof silhouettes keep the original height unless the [roof study](../algorithms/grenelle-roofs.md) is selected.
