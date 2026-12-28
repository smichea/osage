<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 36 — How many vertices must a view prepare?

## The choice before implementation

28 December 2026. R8. [Closed levels](33-indexed-reduction.md)
retain the source attributes. With every level resident, one
vertex buffer can serve every view. However, the low tyre
still refers to indices scattered among the original 2,090
vertices even though it needs only 990. A modest machine
should be able to prepare just the requested detail. This
applies to any asset with a stable sampling address and
multiple index lists, independently of how those lists were
generated. The selection must not alter source identities,
material seams, simulation, contact geometry or history.

- [meshoptimizer](https://github.com/zeux/meshoptimizer#simplification)
  recommends processing levels from coarse to fine for
  vertex fetch when sharing a vertex buffer. After any
  desired cache optimisation of each level, concatenate
  the lists and reorder vertices in first-use order.
  Its [JavaScript compactMesh](https://github.com/zeux/meshoptimizer/blob/master/js/README.md)
  can provide an independent remap without reordering
  triangles. This is the primary reference for both raw
  order and storage. Hold triangle order fixed.
- The [web replacement path](../knowledge/algorithms/indexed-replacement.md)
  packs two different sets of vertices into one draw. Its
  maps are independent. In the present case the identity
  space is common and a vertex needed by three levels should
  be sampled once. Flattening equal positions would erase
  intentionally split attributes.
- [Nested geometry](22-indexed-draws.md) already supports
  taking a shared sample at the maximum requested resolution
  per source. Its existing generators supply compatible index
  patterns analytically. A caller with only triangle lists
  currently has to provide this mapping itself.

Try adapting that contract to index lists. Compile a map
from packed slots to raw vertex numbers once per revision.
Record a prefix length at each level. Write the new local
indices in the provided storage. Avoid materialising a
concatenation just to find the order. Include a sparse
case where a handful of samples use large addresses.
Preserve separate raw numbers even when their payloads
happen to match. Use the existing byte and triangle
checks before asking the caller for any vertex payload.

Compare against the installed first-use remapper on the
concatenated lists, direct sharing of the full source and
independent per-level packing. Check exact expanded
triangles including vertex attributes. Count requested
bytes, peak temporary allocations and actual calls to the
sampler for the coarse level, two reduced levels, all
levels and repeated selections. Check exact-budget failure,
invalid indices, missing levels, equal positions with
different attributes and the largest representable detail.
Aim to equal the first-use layout, avoid a second copy of
the index streams and reduce the vertex payload of the
coarsest request by at least half compared with the full
source on the three measured solids. Do not equate fewer
uploaded bytes with a frame-time improvement.

### Sharing across repeated selections

The batch planner validates the key of each requested draw,
including repeated instances. Comparing the complete local
index slice as a key can make this operation proportional to
the number of selected triangles before the batch even writes
the unique patterns. Compare exact slice keys with identity
keys borrowed from the same immutable prefix table. In
either case include the source prefix length. Two different
plans can use identical patterns. A key based on identity
will miss that sharing. Check this case as well as many
placements of the same prepared plan. Never compare or
store a transient identity as a persistent asset identifier.

Use a dense remap when the declared vertex address space
fits in the number of submitted indices. Compare with a
sparse map when it does not. Expose a callback on a raw
number to postpone producing a row until the current batch
actually needs it. Make this a companion to generators,
usable with both stored data and deterministic functions.

## Result on three solids

Use the final three pairs of reductions from [the closed
mesh comparison](33-indexed-reduction.md#outcome). The initial
990 for the coarse tyre above referred to the earlier ranking.
Recompute the storage with the final normal term. The rock
has a 64-byte row and the barrier and tyre have 48-byte
rows. Use the actual positions, normals, texture coordinates
and available colours with a 16-byte test pattern depending
on the source index in place of a tangent. Compare every
expanded corner against the original bytes. Also check
all nine lists and all three inverse maps against the
locally installed meshoptimizer 1.1.1 `compactMesh` over the
concatenation. All agree exactly. First use is an existing
layout. There is no layout improvement over that baseline.

| Source | Low | Through medium | Through full | Largest raw index at low |
|---|---:|---:|---:|---:|
| Rock | 654 | 3,019 | 7,914 | 7,881 |
| Barrier | 673 | 3,373 | 12,499 | 12,488 |
| Tyre | 971 | 2,050 | 2,090 | 2,089 |

The vertex sets happen to nest on all three. For independently
simplified levels they need not nest. The prefix then keeps
previous samples that the latest list alone might omit.

| Requested levels | Samples | Vertex bytes | Packed separately | Index bytes | Total batch bytes |
|---|---:|---:|---:|---:|---:|
| Low | 2,298 | 120,768 | 120,768 | 40,080 | 160,896 |
| Low and medium | 8,442 | 453,520 | 574,288 | 210,528 | 664,144 |
| Low, medium and full | 22,503 | 1,206,768 | 1,781,056 | 709,080 | 1,915,992 |
| 256 placements per part | 8,442 | 453,520 | 574,288 | 210,528 | 676,336 |

The last row submits one medium for every three low
placements. Count duplicates in the draw descriptors and
the triangle charge. Check the exact number of callback
invocations. The low request reads 10.01% of the full
vertex payload. A separately compacted single level is
equally small. The savings over that option come from
reuse across levels. Batch bytes include 16 bytes per
draw. They exclude the input, the retained preparation
table, temporary memory, heap and device alignment.

### Preparation and repetition

On the development PC, one thread, optimised Rust,
25 alternating rounds, use the median of the sum of
three thread CPU times per round. Measure requested
allocation sizes with a counting allocator. Each scheme
starts with owned separate input vectors outside the timer.
Compare with a Rust first-use control that concatenates
the vectors and writes into that new array. Both use a
dense remap here. Test the allocation addresses of every
nonempty output list before and after preparation.

| First use | CPU µs | Peak extra bytes on the largest input |
|---|---:|---:|
| Join first | 1,476.49 | 471,384 |
| Reuse input vectors | 1,511.02 | 100,088 |

This saves the second index copy with a 2.3% higher median
preparation time in this run. The two paths exclude any cost
of obtaining owned inputs. Cloning borrowed lists can remove
much of the memory advantage. At full detail in this
example the plan itself keeps 90,012 bytes of raw addresses
and 709,080 logical index bytes plus per-level storage.

Build one batch per part from the prepared table. Compare
two adapters of the same `NestedSurface` interface using
the same rows and index writer. The control includes the
entire local slice in its key. The candidate uses the
identity of the borrowed immutable entry. These times
include sampling and filling the returned arrays.

| Request | Slice key µs | Borrowed identity µs |
|---|---:|---:|
| Low | 138.72 | 82.59 |
| Low and medium | 556.15 | 320.24 |
| All | 1,613.36 | 890.40 |
| 256 placements per part | 21,529.80 | 352.65 |

The control hashes the same bytes again for every placement.
A preassigned compact identity can avoid that too. The
identity key assumes sharing a plan. Two independent copies
of the plan will duplicate the indices even if identical.
The tests cover that tradeoff and check both dense and sparse
maps against linear first use over 256 levels. An asset with
different sampling rules per level, or vertices relocated by
a simplifier, needs separate slots or a different generator.

These are preparation measurements. The table does not
stream automatically and has no effect on authoritative
geometry, physics, the choice of visible objects or the
current Kart default. Neither latency nor a frame-rate
improvement follows from these numbers.
