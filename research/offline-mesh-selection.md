<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Offline selection of visual meshes

## Design and controls before implementation

30 December 2026. Reuse the [fixed-buffer comparison](33-indexed-reduction.md),
[open-surface controls](37-open-surfaces.md) and [distance oracle](32-surface-distance.md).
The [native reducer](../crates/osage-objects/src/reduction.rs) preserves original samples
and checks its closed topology. It cannot certify distant intersections or handle
open surfaces. The strongest direct index-only competitor in the converter's
profile is [meshoptimizer](https://github.com/zeux/meshoptimizer/tree/v1.1.1)
1.1.1 with attribute weights and locked borders. Also try its position-only control.
[Crater](https://github.com/UverseLabs/crater/tree/v1.1.0) 1.1.0 adds
edge-constrained placement and per-vertex provenance. Its output can require a
new attribute buffer. Count that storage when comparing valid candidates.

In a local CPU pilot, [Crater diagnosis](https://crater.uverse.dev/docs/repair/)
agreed with an independent strict edge piercing test on 171,093 pairs over
435 entries, including repeated variants. Seven reduced fences acquired 1,816
internal crossings. A 1 mm surface limit already removed those versions, while
two factory façades acquired crossings between pieces at less than 0.25 mm.
Preserve separate checks on topology, intersections, two-sided surface bounds
and matched images. Reject ambiguous results and retain source geometry when
no smaller candidate passes. Keep authored detail, physical and sound channels.

Measure the smallest accepted triangle list on the same input and fixed targets
with shared limits, reporting error, vertex and index bytes, rejected and missing
candidates, run time and source fallbacks. Compare the joint choice with the
best single method including its fallbacks. Measure actual changes of work after
edits using [Trame 2.1 offline graph plans](https://github.com/smichea/trame/blob/v2.1.0/docs/rust.md).
Target zero repeated geometry jobs on identical inputs and no unrelated jobs
after changing a single independent resource. Cross-check against a fresh run.

## Matched evaluation

Use `tools/object-convert/mesh_bench.py` on local Poly Haven primitives,
with the repository's [asset manifest](../assets/manifest.toml). Repack the
primary attributes into the converter's local float32 and RGBA8 layout.
Test the tyre, rock and concrete barrier from the closed comparison,
chain-link fence primitives 0:0 and 17:0, and factory façade primitives
116:0 and 117:0. These known cases exercise different failure modes.
They are a development set. Report every source fallback.

Use identical triangle targets of 50% and 20% for each method. Apply the
same vertex colour and base-colour texture, alpha cutoff and directional
diffuse light. Hold the source bounding sphere and 14 orthographic cameras
fixed for each primitive. At 128 × 128 pixels count mask XOR divided by
the covered union. For the linear RGB root mean square error, use black
outside the mask and sum squared channel error over that union before
division and square root. This compares visible colour and silhouette
under a defined model. It omits normal maps, metallic response, material
transmission and scene lighting.

Use an upper symmetric distance of 1 mm with a target interval width
of 0.25 mm, 1% mask change and 0.05 linear RGB error. Compare a second
illustrative envelope of 10 mm, 3% and 0.12 using the same measurements.
The subdivision width and 262,144 split cap are identical at both settings.
A candidate with an incomplete enclosure, structural fault or new crossing
fails at both. Within each envelope include a full source for every failure.
Both meshoptimizer controls count as one family. Additional GLB storage
counts the index list plus the new attributes, if any, before container
padding and metadata. The high mesh stays resident in the file.

## Less aggressive candidates

The first campaign at one half and one fifth retained all 47,758
triangles with the 1 mm limit. On the rock, for example, Osage's
half had an upper error of 1.420 mm despite a 0.093% mask difference.
Allow the same methods two additional attempts at 75% and 90% of the
source count. Keep both error envelopes and the existing lower targets.
Measure whether this recovers usable geometry, including the additional
cold-run cost. These targets were chosen after observing the first pass.

## Measured results on 30 December 2026

Intel Core i5-1335U, Linux, Rust 1.99.0, Node 26.12.0, Python 3.14.8,
two Rayon threads, under concurrent load. The converter used the release
worker and the local 1K base-colour images. Totals include all fallbacks.
A method that cannot handle an open surface keeps the full original.

| Triangle lists for drawing | 1 mm, 1%, 0.05 | 10 mm, 3%, 0.12 |
|---|---:|---:|
| Source | 47,758 | 47,758 |
| Osage closed levels | 43,758 | 15,384 |
| Crater | 47,098 | 15,732 |
| Best of the two meshoptimizer controls | 43,158 | 14,186 |
| Automatic per primitive | **42,956** | **13,984** |

The automatic choice saves 10.05% or 70.72% of the original triangles.
It saves 202 triangles more than the strongest single family at each
setting. Those 202 come from the second façade, where Crater requires
70,088 additional bytes for 1,814 triangles and their vertex data.
The selection objective favours fewer triangles over smaller files.
All selected levels together add 256,328 or 194,528 buffer bytes.
The original geometry stays in the file. No frame rate was measured.

| Source primitive | 1 mm selection | Faces | Upper mm | 10 mm selection | Faces | Upper mm |
|---|---|---:|---:|---|---:|---:|
| Tyre | meshoptimizer, attributes | 2,592 | 0.821 | Osage | 1,440 | 3.664 |
| Fence 0:0 | meshoptimizer, attributes | 510 | 0.730 | meshoptimizer, position | 340 | 1.552 |
| Fence 17:0 | meshoptimizer, position | 1,286 | 0.825 | meshoptimizer, position | 858 | 2.076 |
| Factory 116:0 | Source | 1,800 | 0 | Source | 1,800 | 0 |
| Factory 117:0 | Crater | 1,814 | 0.245 | Crater | 1,814 | 0.245 |
| Rock | meshoptimizer, position | 11,132 | 0.764 | Osage | 2,968 | 2.293 |
| Barrier | Source | 23,822 | 0 | meshoptimizer, position | 4,764 | 5.510 |

Of 112 attempts per envelope, 17 and 51 respectively passed.
In each run 16 attempts required a closed surface, 18 missed their face
target, 14 had new or increased contact counts, five had incomplete
intersection diagnoses and two had a degenerate or duplicate face.
The tighter distance limit removed another 40. The second envelope
removed four on distance and two more on image error. For example, on
fence 0:0 the position-only control at 136 faces reached a 4.134 mm
upper bound but changed 4.06% of the covered pixel union.

A local cross-check loaded all 14 repacked GLBs through
`gltf::Gltf::from_slice` and `ObjectProfile::read`. It checked attribute
lengths, finite positions and every index on the selected and primary
meshes. Measuring the 11 emitted levels again from the binary accessors
gave upper bounds no larger than their declared values. Three inputs
used the original. The worker integration test exercises the same object
reader on a generated panel with collision and acoustic bindings.

### Preparation and cache

| Envelope | First pass | Cached | Repeat without cache | Cached jobs reused |
|---|---:|---:|---:|---:|
| 1 mm | 87.87 s | 2.64 s | 81.62 s | 7 of 7 |
| 10 mm | 89.39 s | 2.01 s | 83.19 s | 7 of 7 |

The initial two-target trial took 61.87 s cold. The extra targets have
a real preparation cost. Each row above covers three sequential
runs on the same host, including local model and image loading,
packing the in-memory primitive, hashing, planning and preparation.
Compilation and final GLB serialization are excluded. All 112 trial
records and seven choices were identical on all three runs in each
envelope, including the independent repetition without a cache. Elapsed times can vary with other workloads.

A three-job Trame 2.1 test revalidated one primitive after an independent
geometry edit and two after an edit to a shared material. An edit to the
tool fingerprint revalidated all three. The conversion tests independently
exercise a shared PNG edit, a missing planner, an interrupted save, an
incomplete plan, corrupted cached results and byte-for-byte replay.

### Reproduce

Follow the [worker setup](../tools/object-convert/README.md#checking-and-preparing-static-visual-meshes).
The local Poly Haven directory must contain the five named asset folders.
The benchmark reads only these local files. Use a fresh cache path for
each cold measurement. Repeat each command with the same path for a hit.
Omit the cache option for an independent repetition.
Each JSON line records a case and the last line contains aggregate counts.

```sh
export RAYON_NUM_THREADS=2
python3 tools/object-convert/mesh_bench.py --cache target/mesh-1mm
python3 tools/object-convert/mesh_bench.py --cache target/mesh-10mm \
  --max-m .01 --max-mask .03 --max-rmse .12
```
