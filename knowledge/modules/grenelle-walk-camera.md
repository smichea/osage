---
type: Module
title: Grenelle walking camera
description: Sweep the browser eye against contact geometry and the replicated door in both walking views.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walker.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, camera, collision, walking]
generated: { by: "OpenAI/Codex", at: "2026-12-20T04:18:29Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Keep the final rendered eye clear of the street, passage and moving leaf when walking, correcting a predicted pose or turning in the optional trailing view.

# Concepts

The default eye is 1.65 m above the displayed feet. The trailing view adds 35 cm of elevation and moves back 2.2 m along the view axis. A sphere of radius 20 cm encloses the near plane corners for any rotation. For wide windows walkNear reduces the near distance so the corners stay inside that sphere.

# Architecture

The camera module can be imported without physics. Only createWalker
loads Rapier, after comparing the scene digests. A cold local start
can wait for the module request. The [live city check](paris-city-live.md)
exercises the deferred browser import after viewing remote rigs.

The page takes the final displayed foot from either predictor or the offline controller. The follow arm shortens against scene triangles and the door. Interpolate towards this position with exponential damping at 12 per second and limit the approach speed to 2.8 m/s. Sweep the interpolated arm again. Both views sweep from the last displayed eye. A straight tangent may replace the direct chord if it ends closer to the goal. The selected chord also passes through the current door constraint.

# Interfaces

The roadBelow query returns a nearby carriageway hit, its normal, surface name and static road shapes for [vehicle contacts](../algorithms/road-contacts.md). It excludes the walking capsule and leaves its controller unchanged.

Create walkCamera with the route walker. Pass sample the displayed feet, yaw and pitch in radians, follow flag and monotonic milliseconds. Reset when actor ownership changes. Nearby sound uses the displayed position. Audit camera overrides remain explicit.

# Invariants

Ignore the walker's own Rapier capsule and body. Never write a camera result into physics, prediction or network input. Use the same door revision as walking. Unknown door state tests both orientations. A region without the door component skips the panel.

# Knowledge

A 180 degree turn reverses the desired offset by up to 4.4 m. Exponential damping alone produced a jump over 80 cm at 60 Hz. The speed bound limits the unobstructed approach to 46.7 mm per frame at that rate.

In the local island visit, enabling the trailing view loads the district
walker on demand. The final pitch is lowered by 0.4 radians while the
model is visible. Hide the body inside 55 cm of horizontal separation
and show it again beyond 70 cm. Walk and jog use resolved horizontal
travel. The [stair solver](../algorithms/cygnes-legs.md) adjusts the
legs before sun projection. [Shoe contacts](../algorithms/local-shoe-contacts.md) follow the same pose and disappear with the body.

In a local guided visit, press C on the canvas or click the waypoint
button to restore the opening pitch and face the current target.
The guide supplies the exact bearing before arrow quantization.
The command leaves route progress, eye collision and movement keys
alone. It is unavailable after completion, on a shop preview without
guidance and in audit or regional sessions.

# Reuse

Run `node worlds/ville-paris/visit/route/check-walk-camera.mjs` with the built movement kernel. The [registered walk](../oracles/grenelle-route-geometry.md) measures the camera against both visual and contact triangles independently of Rapier.

The [S6 attester](../oracles/paris-s6-evidence.md) can compare all
archived browser and Rust eye coordinates on the shared route.
The native probe consumes the same anchors as the browser camera.

# Limits

The sweep needs an initially clear eye. It does not eject a camera if a moving object appears around it. Decorative visual meshes without colliders are checked separately along the registered route. This covers browser walking. The [vehicle cameras](paris-road-view.md) use the same sweep. Getting up requires a separate pose and trial.
