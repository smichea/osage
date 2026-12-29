<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Daily Trame checks across the Cargo workspace

28 December 2026. Design recorded before wiring the audio contract.

Reuse the [geometry review](geometry-feedback.md) and its Cargo and LLVM
baselines. The same layout still applies to the dependency-free audio
analysis library. The reference is Cargo 1.99, including every active
library test. Filtering at the harness keeps the initial link cost.
A persisted per-test line map and a reverse source index can reduce later
work but cannot see every dynamic dependency. Keep a complete comparison
in the qualification path, especially after changing compiler options.

Preserve the exact f64 duration of a recording, including the historical
minimum sample rate of one for malformed metadata. Compare against direct
division, check the units at translation time and ship the Rust output.
No extra dependency or generator runs in a normal Cargo build. Test the
duration and the existing projection contract together. Measure elapsed
time including rebuilds on edited copies. Target an 80 percent reduction
for the combined local validation loop and report each package separately.

## Daily use in a worktree

Use Trame 2.1. The wrapper looks for the release executable in a sibling
Trame checkout (including next to the main checkout of a linked worktree)
and then on the PATH. Set `TRAME_EXE` to choose another executable. The
[workspace guide](https://github.com/smichea/trame/blob/v2.1.0/docs/workspace.md)
explains all modes. The following commands prepare a new development
environment with the same Trame revision as CI.

```sh
cargo install --locked --git https://github.com/smichea/trame --rev ecf4b8a116d837414e28c22b781625890bd8d713 trame
rustup component add llvm-tools-preview
host=$(rustc -vV | sed -n 's/^host: //p')
export PATH="$(rustc --print sysroot)/lib/rustlib/$host/bin:$PATH"
cargo fetch --locked
```

From the Osage root, inspect the inventory and the downstream packages
before editing. Here the example change affects cup standings.

```sh
tools/trame check
tools/trame status
tools/trame plan worlds/kart/components/cup/src/lib.rs
```

Run `tools/trame record` once per worktree on a known-good revision.
For a smaller first run, supply package names from the plan to
`tools/trame record PACKAGE ...`. Keep the reference under
`target/trame/workspace` private to this worktree. A new member enters
the plan automatically. Missing references trigger full active checks
on that package. Never promote a failing edit to a new reference.

After editing, run `tools/trame local` for the workspace. It skips
unchanged packages, checks active integration targets for each affected
package and narrows unit tests when a previous measurement supports it.
Use `tools/trame certify` for comparison. Both commands take an optional
**exact** package list. Include all consumers if filtering, for example
with the list returned by the plan above.

```sh
tools/trame local
tools/trame certify osage-kart-cup osage-kart-land osage-kart-native osage-kart-roadside osage-kart-server osage-world-kart
```

Report selected and total tests, unchanged packages and fallbacks.
Investigate any `failures`, `missed` or `unstable` entries. The
`compiled_only` flag means no active test ran. The workspace mode uses
one profile for both sides of the comparison. The defaults set external
dependency optimisation and debug information to zero and keep
package-specific optimisation levels. Use the same environment for
recording and testing. For native physics, the wrapper honours
`JOLTC_LIB_DIR` and looks for a prebuilt Jolt installation in the current
or primary checkout. The native dependency validates its manifest.
Without one, install the project's normal native build tools.
Run normal Cargo oracles as well, including
doctests, feature checks and platform checks.

The `@input` entries in [trame.workspace](../trame.workspace) cover
shared inputs read outside a package. Add new external build inputs
there. The only explicit exclusion is the generated listening output
under `tools/paris-soundscape/out`. A regular Cargo build still requires
no Trame installation.

Run `python3 tools/check-trame.py` to compare every member and directory
against Cargo and require both numerical contracts. On a clean checkout
CI also runs `--exercise`, which records and compares geometry, audio,
decision history and cup standings. This replaces those four references.

## Measurements of the two-library pilot

On 29 December 2026, the two packages passed 13 and 78 active library
tests respectively. Both modules matched their generated Rust. Trame
checked 16 assertions and 89 observations, including the minimum rate
and the duration of a half-second recording.

On an Intel Core i5-1335U under load, the Trame 2.0 pilot compared nine
isolated body edits per package and strategy, including recompilation.
With the package optimisation levels from this workspace, the median for
geometry fell from 478 to 383 ms and audio from 9470 to 798 ms. The sum
of medians fell by 88.13 percent. The gain comes mainly from audio.
The pilot compared its isolated incremental profile against the regular
test profile. The two deliberately faulty copies exposed exactly the
same three failing tests as the complete library runs.

The [protocol and data](https://github.com/smichea/trame/blob/v2.0.0/docs/validation-2.0.md)
include a second comparison against the earlier fixed test profile,
cold qualification costs and reproduction commands. Neither experiment
times the whole workspace or its integration tests.

## Extending the daily loop to all workspace members

29 December 2026. Comparison recorded before extending the pilot.
Reuse the [geometry review](geometry-feedback.md) and its references to
Cargo target selection and LLVM source coverage. The reference remains
the complete Cargo suite. Building coverage in a separate empty target
for each package duplicates the Bevy dependency build. A package graph
alone cannot distinguish hundreds of tests in the same library. The
extension should share one Cargo build across workspace test targets,
retain exact test names per executable and keep the two existing checked
contracts. A binary may have its own tests. An integration-only package
needs a full Cargo fallback. Never count an empty test list as measured
line coverage. Check the inventory against Cargo metadata and compare
selected failures with the full active unit harnesses on edited copies.
Keep integration, documentation and feature checks in the normal CI.

## Workspace validation on 29 December 2026

The first campaign found 80 library and binary test harnesses in 62
packages. It measured 1,515 active unit tests in 57 packages and ran Cargo
for the five remaining packages. A second local run reused all 62 entries.
That run only checked fingerprints and contracts. It measured no speedup
on an edited workspace.

Add native regression tests for the five gaps. They exercise MCP input
schemas, partial client transforms, recovery after overlapping ID
reservations, capsule free fall and withdrawal of a stale acoustic route
after an invalid packet. The browser packages still need their WebAssembly
checks. Recording a unit test does not imply full line or platform coverage.

On an isolated checkout, change the body of `Series::track` in
`osage-kart-cup` to index the track list at `self.run + 0`, then at
`self.run + 1`. The selection ran one of the three active tests in
both cases. Both runs passed for the equivalent edit. For the erroneous
index, the selection and the complete three-test run identified the
same failing test, with no missed or unstable failure. The original source
was restored and the unchanged reference reused.
