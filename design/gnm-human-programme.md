<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# GNM human representation programme

27 December 2026 — approved direction for investigation; no performance or production readiness claim.

Sources: [GNM ecosystem](https://github.com/google/GNM), [Body preview](https://github.com/google/GNM/blob/main/gnm/shape/README_BODY.md), [Head Prediction](https://github.com/google/GNM/blob/main/gnm/prediction/README.md). GNM Body v4 is a geometry-only preview with 37,105 vertices, 352 identity and 383 expression parameters, 64 control joints and 88 deformation joints. It has no trained pose correctives. Head identity is not directly interchangeable with Body identity. Upstream describes the ecosystem as Apache-2.0; check each exact artifact's licence, version and digest before importing it. No model download is authorized by this plan alone.

Reuse [osage-humans](../knowledge/modules/osage-humans.md), rather than create a competing character subsystem. Keep existing characters as the fallback. Separate the authoritative physical object from its visual representations and local perception. Python is an offline reference, not a shipping engine dependency.

| Phase | Deliverable and dependencies | Acceptance oracle |
|---|---|---|
| GNM-1 — glTF import | Offline converter using pinned local GNM v4 archives; first static neutral and varied poses, then UV seams/UDIM materials, skin, inverse bind matrices, twist helpers and selected expression morphs. Preserve units, coordinate convention and provenance. | Validate glTF; compare positions against NumPy reference (proposed max 0.1 mm after coordinate conversion); check bounds, topology, normals, joints and weights; load in Bevy and three.js. Report bytes and build time. |
| GNM-2 — gaze | Add GNM Head Prediction as an optional estimator in the existing gaze bench; compare MediaPipe, refined iris, GNM landmarks and anatomical gaze using identical calibration budgets and held-out targets. Keep frames local. | Report median angular and screen error, precision, drift, loss, p95 latency and CPU/memory by camera and device; no claim of improvement unless measured. Human trials require consent. |
| GNM-3 — native humans | Extend osage-humans with versioned shape parameters, Rust reference evaluation and optional WGSL evaluation. Keep identity generation separate from frame-rate pose and expression evaluation; no Python runtime. | Match upstream reference and glTF on neutral, sampled identity and poses; CPU/GPU parity; benchmark memory and p95 frame cost on named tier hardware. |
| GNM-4 — physical humans | Map control joints and proportions to existing object tree and articulated collision representations in Ville-Paris; retarget gait and foot contacts; keep physical representation independent of render LOD. | Replay standing, walking, falling and bonnet impact with measured joint limits, contacts, penetration and determinism; compare existing human baseline. |
| GNM-5 — webcam avatars | Optional local inference for head pose and expressions; map to GNM or OpenXR expression controls, confidence and invalid-frame fallback. No identity fitting or capture by default. | Consented evaluation of expression tracking, latency, recovery and browser/native behavior; camera off and no network frame upload tests. |
| GNM-6 — crowds and LOD | Generate deterministic varied identities; cache shared templates, reduce geometry and expression updates by tier, instance where appropriate, keep clothes and hair separate. | Same city crowd scene across tiers; measure p95/p99 frame times, memory, population and transition errors; preserve physical contacts while visual LOD changes. |
| GNM-7 — multiplayer | Versioned optional appearance descriptor (model digest and identity seed/parameters); quantized pose/expression deltas with sequence numbers and interpolation; consent-gated derived signals, no webcam imagery. | Native/browser/headless join and reconnect; verify appearance consistency, bandwidth, stale packet handling and fallback for unknown versions; repeat under impaired links. |

GNM-1 and GNM-2 can proceed independently. GNM-3 consumes the validated import; GNM-4 and GNM-5 build on the native representation and perception respectively. GNM-6 and GNM-7 require measured runtime budgets. Do not equate GNM geometry with textured or clothed characters, or anatomical accuracy with gaze accuracy.

## Progress

- GNM-1: started with a static GLB export slice; rig, UV, morphs and real-model qualification remain open.
- GNM-2–7: planned.
- 28 December: Body v4.0 reference and published digest added to manifest; dedicated CI qualification produces a neutral GLB and JSON receipt. Real-model result pending; no rig or renderer acceptance yet.
