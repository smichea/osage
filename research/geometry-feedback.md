<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Geometry feedback loop

28 December 2026. Comparison recorded before changing the workspace.

## Isolation and invalidation

The baseline is the D-1275 code, including its exhaustive small-case
oracle. Filtering test names after linking still builds the Bevy test
executable. [Cargo targets](https://doc.rust-lang.org/cargo/reference/cargo-targets.html)
and the [rustc query cache](https://rustc-dev-guide.rust-lang.org/queries/incremental-compilation-in-detail.html)
already address target selection and reuse within a build. A feature
switch would allow one package to run without Bevy, but features can
unify with other workspace requests. Instead give the standard-library
code one package of its own. Preserve the procedural exports, order,
budgets, renderer inputs and every existing test. Keep the full
integration checks alongside this faster edit loop.

An isolated direct rustc 1.99 trial on this shared i5-1335U used the
same nine filtered tests, a prebuilt Bevy, incremental compilation,
opt-level 0 and no debug info. Alternate a strict budget comparison
with an inclusive one and restore the original after each fault.
Across six warm changes the median build, link and test time was
3.473 s with the full package and 0.438 s for the two modules alone.
Both detected the fault in the same five tests. This is a feasibility
check. Measure the Cargo path separately and aim for subsecond warm
feedback without introducing a runtime or generator dependency.

## Contract check

[LLVM coverage](https://doc.rust-lang.org/rustc/instrument-coverage.html)
reported 94 of 94 executable lines of detail.rs covered. Replacing
the finite-target check with a NaN-only rejection survived all nine
tests. Add an explicit infinite-target regression while preserving
positive infinity for near-plane projection. Use [mutation testing](https://mutants.rs/)
to distinguish executing a check from asserting the right behaviour.

The contract experiment uses checked numeric subsets inspired by
[F* refinements](https://fstar-lang.org/tutorial/book/part1/part1_getting_off_the_ground.html).
Compare handwritten validation with generated Rust wrappers. Reject
invalid literals during translation, validate external values at the
boundary and preserve the public f64 inputs and PlanError results.
Check in the generated code so a normal Osage build needs only Rust.

## Implementation and reproduction

[D-1279](../design/decisions.md#d-1279--isolate-indexed-geometry-and-verify-numeric-contracts)
moves the indexed batch and the per-view planner to
[osage-geometry](../crates/osage-geometry). Cargo lists only that
package in its own dependency tree. The procedural facade re-exports
the API. Direct rustc pilots link the core explicitly. Keep the
[contract source](../crates/osage-geometry/view.trame) and the
[generated module](../crates/osage-geometry/src/contracts.rs) together.

From the repository root, with the optional Trame checkout beside
Osage and its debug binary built, run the following checks.

```sh
cargo test --frozen -p osage-geometry --lib
cargo tree --frozen -p osage-geometry
cargo run --frozen --release -p osage-geometry --example plan_cost
t=../trame/target/debug/trame
d=crates/osage-geometry
"$t" check "$d/view.trame" "$d/src/contracts.rs"
"$t" plan . "$d/src/detail.rs"
python3 ../trame/scripts/check_osage.py . --samples 9
```

The last command needs compatible LLVM coverage tools. It edits
only a disposable package copy. The fresh declared dependency graph
and its JSON round trip both selected 10 of 62 workspace packages
for a private planner change. The graph deliberately includes optional
and development edges. No pruning of the regular CI suite follows.
Neither the snapshot nor observed coverage captures every external
file read by a build script.

## Results on the shared i5-1335U

The 13 core tests passed. A first coverage run exposed untested paths
for a shared key with mismatched dimensions and for excess vertices.
Exercise both component counts and vertex producers that underwrite,
match and overrun the reservation. After adding these checks, LCOV
recorded hits on 89/89 planner lines, 102/102 indexed lines and 34/34
lines of the generated module, including its embedded assertions.
The separate test files are omitted here. The exact-budget and infinite
target faults both caused their expected tests to fail in isolation.
This gives no bound on the number of faults still undetected.

The timing operation starts Python, performs an equivalent source edit
by reversing the strict comparison, then waits for Cargo, linking and
all library tests. The copied crate has the same sources and no other
workspace packages. A warm-up precedes each set. An early seven-sample
trial with 11 tests took 1,060 ms at p50 on a heavily loaded machine.
Two nine-sample runs on the final 13 tests took 700 / 915 ms and
532 / 764 ms at p50 / p95. The p95 is the maximum for nine samples.
These are warm feedback times, distinct from the direct rustc comparison
above. Load changed across trials.

The [CPU workload](../crates/osage-geometry/examples/plan_cost.rs)
plans 128 placements in each of 4,096 frames. The handwritten and
generated paths both account for 17,195,936 triangles. Compile both
cores and the same workload with rustc 1.99 at opt-level 3. A historical
process timer first flagged the generated version at +29.74% and then
the original binary itself at +30.35%. Repeat with both binaries on
one logical CPU at a time, alternating AB and BA using Trame's compare
command for 24 pairs per CPU.

| Logical CPU | Handwritten median (ms) | Generated median (ms) | Paired candidate/reference Q1 / median / Q3 |
| ---: | ---: | ---: | ---: |
| 2 | 134.22 | 133.10 | 0.936 / 0.995 / 1.011 |
| 6 | 187.89 | 186.96 | 0.993 / 0.996 / 0.998 |

Both paired medians are within one percent of parity. This trial
does not establish an application speedup or a frame budget.
The procedural and renderer consumers passed 19 and 85 tests with
the cached release Bevy libraries. The 10 oak tests and the frozen
66, 196 and 396 draw comparisons also passed.
