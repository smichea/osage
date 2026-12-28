---
type: Module
title: Île aux Cygnes
description: Fit the island and both river channels to the bridge crossing.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/cygnes.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, landmarks, geometry]
generated: { by: "OpenAI/Codex", at: "2026-12-16T22:59:40Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Show the split of the Seine under Bir-Hakeim in the Q19 visit.

# Concepts

Use the [registered IGN reach](../oracles/grenelle-route-geometry.md#cygnes-trial-2026-12-16) and measure the four crossings along the signed bridge axis.

# Architecture

Triangulate the concave outline with Three.js ShapeUtils. Extrude its perimeter to the water. Join the three path axes and place paired trees at 11 m intervals. Batch the path, ground and proxy trees. Extend a bare surface inland on the Passy side and redirect the Grenelle backdrop to follow the downstream bend.

The [S6 grade](../oracles/grenelle-route-geometry.md#s6-passy-grading-results)
adds transverse cuts at ±12.5 and ±18.5 m. Lower the first 25 m behind
the water edge by 34 cm inside the central strip. Restore the original
datum over the next 6 m inland and on each side. Split the two warped
corner panels into triangles with separate normals. The ordinary island
study retains its flat baseline. With the optional bridge approach,
align the rise to the deck axis between longitudinal positions −260.25
and −270.25 m. This keeps the bank below the new sloping road.

# Interfaces

Pass `--cygnes` to the [bank cook](grenelle-riverbank.md) and checker. Use browser mode `island` for the three cameras.

Use `--canopy` on both tools to share the [bank broadleaf](../algorithms/grenelle-tree-reduction.md) at the first eight roots. This implies `--cygnes` and uses the installed bank tree. Check offsets, heights and mesh identity. The [comparison](../oracles/grenelle-route-geometry.md#cygnes-canopy-results) includes the deck under both day and low sun.

# Invariants

Retain contacts and the original water plane. Compare the decoded boundary and area with the clipped polygon and the crossing distances with the source within 1 mm.

# Knowledge

The [results](../oracles/grenelle-route-geometry.md#cygnes-results) measure visible contributions by hiding the island mesh.

# Reuse

The source indices and projected frame belong to the pinned visit. Recheck both before changing the input.

# Limits

The downstream cutoff is artificial. Tree shapes, elevations and path width are illustrative. The separate [pedestrian link](grenelle-cygnes-access.md) adds an experimental walking surface to the canopy variant.
