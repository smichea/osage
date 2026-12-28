<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 24 — Ground material specialisation

## Plan before implementation, 28 December 2026

The [native diagnostic](22-indexed-draws.md#independent-native-tier-diagnostic)
reports an opaque pass averaging 22.85 ms on an integrated Iris Xe
at 1632 × 918. That pass contains most of the world. The figure
does not identify the cost of the ground. The [earlier measurements](../knowledge/techniques/ground-variation.md#cost)
put untiled asphalt with history at about 1.2 ms extra on the old
720p T2 workload. Retain the same grain, road wear and lighting.

### Baselines

- The existing Osage material uses uniform-controlled branches for
  hexagonal sampling, rock and paved wear. A wave can skip the same
  branch across all its pixels, and all materials can share the
  program. This is the strongest local baseline. The compiler must
  accommodate both branches, even for an application with no rock.
- [Khronos' specialisation sample](https://docs.vulkan.org/samples/latest/samples/performance/specialization_constants/README.html)
  supplies invariant values at pipeline creation so unused work can
  be eliminated. Its example uses lights in a loop and its speed
  figures cannot be applied to this material.
- [WESL conditional translation](https://wesl-lang.dev/spec/ConditionalTranslation)
  removes unused statements at link time. Bevy 0.20.1 forwards the
  material extension key to [specialize](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_pbr/src/extended_material.rs).
  Osage already uses this for receiver-specific solar contacts.
  Using the same path keeps both forward and deferred rendering.
- [Godot 4.6](https://docs.godotengine.org/en/4.6/tutorials/performance/pipeline_compilations.html)
  describes the cost of new variants encountered during play and
  a general shader during compilation. Osage must check first use
  and keep the number of keys bounded. In particular rain, wind,
  colours and seeds must not invalidate pipelines on every change.
- A depth prepass might save opaque shading under occlusion. The
  [existing T2 report](../knowledge/techniques/post-processing.md)
  identifies depth disagreement on this hardware. A material change
  can be evaluated without introducing another depth pass.

### Proposed comparison

Specialise only the three structural choices using exactly the
predicates of the original shader. Keep strength, spacing, grain
coordinates, weather, the clock and the entire PBR response dynamic.
The eight combinations are an upper bound per existing key. Assess
the number actually exercised. When a mesh lacks UVs all three blocks
are already absent. Avoid changing the vertex and shadow shaders.

The desired gain is a smaller linked fragment program where features
are disabled and a lower warm opaque pass median in the same T2
workload. Inspect the linked shader and measure them separately.
Require pixel agreement with the uniform version under a fixed light,
camera, grain and clock. Cover repeated and untiled grain, rock,
paving and their combinations, edits to a live material, and the
contact-shadow control. Verify that changing weather, colours and
nonzero strengths creates no extra key. Account for extra pipelines,
first-use cost, p95 and p99 and the complete frame. Keep the same
simulation and geometry. A linked instruction count alone cannot
establish a gain in frame time. Reject a default change if the results
do not justify it.
