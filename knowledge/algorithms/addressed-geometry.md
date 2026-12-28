---
type: Algorithm
title: Addressed geometry
description: Derive a part's visual choices from stable parent slots and build its highest affordable detail on demand.
resource: https://github.com/smichea/osage/tree/main/crates/osage-procedural/src
licence: MIT OR Apache-2.0
status: draft
tags: [procedural, geometry, rendering, determinism]
sources:
  - id: streams
    title: Fast splittable pseudorandom number generators
    resource: https://doi.org/10.1145/2660193.2660195
  - id: mixer
    title: SplitMix64 reference implementation
    resource: https://prng.di.unimi.it/splitmix64.c
  - id: tree
    title: Objects and their common model tree
    resource: https://github.com/smichea/osage/blob/main/design/06-objects.md
generated: { by: "OpenAI/Codex", at: "2026-12-26T22:26:26Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Skipping one subtree changes every later draw from a shared random
stream. Building the entire object before choosing detail wastes work
on parts the viewer may never see.

# Idea

Give each part a local stream derived from its path.[^streams]
Resolve the visible part first. Ask the asset for triangle counts
before allocating geometry. The viewer controls the budget.[^tree]

# Method

1. Start `Lineage::root` with the original 64-bit seed. Each path
   step names a kind of child by a 32-bit domain and a persistent
   32-bit slot within that kind on this parent. Keep gaps after edits.
2. Derive each child using the SplitMix64 finalizer twice.[^mixer]
   Use unsigned 64-bit arithmetic with wraparound and logical shifts.

```text
mix(x)
    x = (x xor (x >> 30)) * 0xbf58476d1ce4e5b9
    x = (x xor (x >> 27)) * 0x94d049bb133111eb
    return x xor (x >> 31)

child(parent, domain, slot)
    address = (u64(domain) << 32) or u64(slot)
    return mix(mix(parent + 0x9e3779b97f4a7c15) xor address)
```

3. Use the resulting seed for local choices such as a profile. Resolve
   placement separately if it needs an independent sequence. Keep the
   path and program revision for future edits.
4. In `generate_within`, scan from the requested maximum down to zero.
   Skip absent or unaffordable quotes from `Generator::cost`. Call
   `generate` on each affordable level until one succeeds. Subtract
   that quote once and return the geometry, level and triangle count.
   Leave the budget intact if all attempts fail.

# Invariants

Traversal order and requested level never enter the seed. A generator
must preserve authoritative state and reproduce a given part at a given
level. The first successful affordable level wins even with gaps or
decreasing costs. Earlier requests can consume the shared budget.

# Cost

A path of depth d takes 2d mixer evaluations and constant extra space
for the seed. A request checks at most 256 levels. Mesh generation and
any failed attempts cost extra. Optional `Shape::deform` maps each
vertex once and recomputes height bounds while retaining all indices.

# Failure modes

Seeds can collide. Preserve the world ID and path separately. Changing
slot meanings or local draw order can change form and needs a new
revision. The budget relies on accurate quotes from trusted generators.
It bounds charged triangles only. Callers must supply valid normals
after deformation and decide what to draw if no level fits.

# Alternatives

A single `Dice` stream works for fixed traversal. Splitting a stream
as children are visited still requires a stable assignment. Addressing
lets the viewer seek one child directly. [Authored alternatives](../modules/osage-objects.md)
already support independent visual choices. A generated part can
quote a level before its mesh exists. Binary search would require a
monotone affordability test.

# Oracle

Run `cargo test -p osage-procedural --lib`. The [seed tests](https://github.com/smichea/osage/blob/main/crates/osage-procedural/src/lineage.rs)
pin version 1 values for zero, maximum and nested inputs. They also
check domain and slot order, pruning and reverse visits. The [tube test](https://github.com/smichea/osage/blob/main/crates/osage-procedural/src/generator.rs)
starts with 32 triangles. Level 5 declines. Level 4 consumes 24 and
level 1 consumes 8. No other level reaches the builder. A translated
sweep checks fresh height bounds and unchanged indices. The [oak checks](../modules/procedural-oak.md#knowledge)
compare direct lookup with traversal and test one budget across wood
and blade. These checks cover correctness. Frame time remains unmeasured.

# Reuse

Implement `Generator` on an already resolved part. Its output can use
any topology or material coordinates. Keep the order of presentation
requests and the fallback policy in the caller.

[^streams]: Steele, Lea and Flood describe independent streams for parallel work.
[^mixer]: SplitMix64 supplies the finalizer and increment. The path composition is local.
[^tree]: The Osage object model separates visible detail from physical authority.
