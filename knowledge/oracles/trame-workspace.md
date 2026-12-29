---
type: Attested Computation
title: Trame workspace checks
description: Compare the Cargo inventory and active tests with a local selection across libraries and executables.
status: draft
tags: [oracle, testing, trame]
runtime: shell
parameters: []
executor:
  resource: https://github.com/smichea/osage/blob/main/tools/trame
  receipt: [workspace, count, packages, ok]
attester:
  resource: https://github.com/smichea/osage/blob/main/tools/check-trame.py
generated: { by: "OpenAI/Codex", at: "2026-12-29T11:33:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Prepare [Trame and LLVM](https://github.com/smichea/osage/blob/main/research/trame-daily.md)
in your worktree. Run `python3 tools/check-trame.py` from the workspace
root. It checks Cargo member names and directories, including new members,
and requires the geometry and duration contracts and their generated Rust.
CI also runs `--exercise` on a fresh checkout for geometry, audio, decision
history and cup standings. It collects a reference, checks reuse and
compares the active tests. This option replaces those four references.

# What it proves

`tools/trame status` distinguishes a per-test map from a Cargo fallback
or a missing reference. On a validated revision, `tools/trame record`
builds the workspace reference. After an edit, `tools/trame local` checks
the selection. `tools/trame certify` also runs all active unit and
integration tests of the selected packages. Look for missed failures and
unstable results in the JSON. A successful compilation alone establishes
no execution coverage. Continue to run the project's Cargo, feature,
documentation and client checks.
