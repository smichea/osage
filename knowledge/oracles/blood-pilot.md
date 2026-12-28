---
type: Attested Computation
title: Blood procedural parity
description: Check a native and Wasm asset against the production oak and expose any difference in branch arithmetic.
status: draft
tags: [oracle, rendering, procedural, determinism, wasm]
runtime: shell
parameters: []
executor:
  resource: https://github.com/smichea/osage/blob/main/tools/blood-pilot/check.sh
  receipt: [exit_status, output]
attester:
  resource: https://github.com/smichea/osage/blob/main/tools/blood-pilot/axes/check.rs
generated: { by: "OpenAI/Codex", at: "2026-12-28T09:05:23Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Prepare the [offline compiler and cached Rust libraries](https://github.com/smichea/osage/blob/main/tools/blood-pilot/README.md).
Run `bash tools/blood-pilot/check.sh` from the repository root.
Use the trusted native builds only on the local test host.

* Compare all twelve binary32 attributes per vertex and each ordered
  index of 66 seeds at six levels against Rust. Repeat through the two
  native Bevy builders. Only time the builders after comparing them.
* Recompute static bark colour, normals and roughness in Wasm and compare
  each byte with the JS recipe at three resolutions.
* Run the Blood transition against Rust receipts and refusals. Check
  state after rejection, including subtrees affected by cuts. The
  journal and replay driver remain on the host.
* Compare the centres of four oak skeletons with verified sine and
  cosine pairs supplied by Rust, then with independent trigonometry.
  Preserve the second exit code even if the first check succeeds.

# What it proves

The [local run](https://github.com/smichea/osage/blob/main/research/21-blood.md)
on 28 December 2026 passes leaves, bark, history and the shared-pair
control. It ends in failure with 10,284 differing centres out of 194,352.
A successful control isolates the discrepancy on this corpus. Matching
identifiers and visually small errors do not establish bit-exact replay.

The [software rendering control](../algorithms/blood-raster.md) is a
separate test of presentation without the native game client.
