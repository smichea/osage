---
type: Module
title: osage-kart-boundary-light
description: The camera-cell field format, sparse route grid and offline Pinewood forest baker.
resource: https://github.com/smichea/osage/tree/main/worlds/kart/components/boundary-light
licence: MIT OR Apache-2.0
status: draft
tags: [kart, forest, rendering, light-field]
generated: { by: "OpenAI/Codex", at: "2026-11-29T12:00:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Bake the forest visible from the drivable corridor under a static sky. Keep only the camera cells for playback.

# Concepts

A geometry region owns a segment of each ray. Work groups within the region share one light update. A camera cell stores incoming radiance on its boundary. A moving zone supplies a conservative envelope for selective updates.

# Architecture

The library defines the camera grid, layout, face lookup and CPU reconstruction. The optional baker reads placed glTF geometry, builds mesh and placement hierarchies, and writes fields. The native kart client loads the current field and uses a material to composite forest with the road scene.

# Interfaces

The Rust library exposes `Cell`, `CameraCells`, `Layout` and `sample`. Build the `kart-light-bake` binary with the `bake` feature. A batch produces `track.json` and a directory per camera cube. A single cube can be loaded independently through its `field.json`.

# Invariants

Every camera cube in a route uses the same size and forest coverage. Their interiors are disjoint. The atlas contains six faces of equal size. A multi-group page may append sparse pose decisions in additional texture layers. The fixed sky can be regenerated from the angular coordinate of each miss. A bit mask identifies the stored surface samples. Route publication uses an atomic rename after every field and its report have been written.

# Knowledge

The field format, cost and test commands are described in [incoming light on kart camera cells](/algorithms/kart-boundary-light.md) and [independent spectator poses](/algorithms/kart-spectator-poses.md).

# Reuse

A reader can reconstruct a view from the six arrays and camera pose alone. An asset exporter can supply a route as an array of cube minima in world coordinates.

# Limits

The baker can keep small source models resident or [page spatial geometry tiles](/algorithms/paged-light-geometry.md) from external-buffer glTF. Repeated tile loads rebuild a hierarchy over small triangle groups. The unchanged tile buffers supply the exact triangle tests. The two meshes for each moving group stay resident during the bake and may be shared across groups. The shortcut samples one diffuse bounce. The regional solver can propagate up to three diffuse bounces into a client-readable field. A zone has two poses that may use different meshes. The offline one-bounce replay writes a sparse, reversible change set. For independently moving groups the baker emits a sparse decision tree per changing texel. The client streams camera pages and selects group poses by kart proximity.
