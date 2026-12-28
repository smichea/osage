---
type: Attested Computation
title: Passy inventory reproducibility
description: Compare mixed road and sky edits against clean builds and a pinned store.
status: draft
tags: [oracle, paris, streaming, materials]
runtime: shell
parameters:
  - { name: visit, type: path, required: true }
  - { name: archive, type: path, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_inventory.py
  receipt: [path, bytes, hours, layers]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-city-rebuild.py
generated: { by: "OpenAI/Codex", at: "2026-12-20T03:15:22Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Inputs

From worlds/ville-paris run
`python3 check-city-rebuild.py "$VISIT" "$ARCHIVE"`.
Use the archived Passy arch visit (a58bc4c9) and the D-793
two-sky inventory (f04f0594) with its public files. Keep the
registered Paris Data, street, asphalt and HDR inputs installed.

# Computation

Build the shore, avenue, skyline cells and road maps from scratch
at quantizers 3 and 5, with and without overcast. Vary Python hash
seeds between processes. Verify all public file digests from their
names and compare the default two-sky output with the archive
byte for byte. Ignore unrelated historic files in the archive.

Build two more independent clear stores at quantizer 3. Add clouds
and switch to quantizer 5 in opposite orders, then reverse the
first change followed by the second. After each edit compare the
inventory digest and complete public file set with the union of
fresh versions visited so far. Check that existing inode numbers,
modification times and sizes stay fixed. Require two new files per
forward edit, one new inventory on the first reversal and no new
files on the last. Temporary stores and private caches are isolated.

# Results

On 2026-12-20 both sequences retained 295 public files and returned
to bdc0aead. The four fresh stores measured as follows.

| Quantizer | Overcast | Inventory prefix | Files | Bytes |
| --- | --- | --- | ---: | ---: |
| 3 | off | bdc0aead | 290 | 3,259,665 |
| 3 | on | f04f0594 | 291 | 3,287,918 |
| 5 | off | 5d4f8ba7 | 290 | 3,145,810 |
| 5 | on | 8158b541 | 291 | 3,174,063 |

This checks the local toolchain and the public inventory store from
a prepared visit. It does not rebuild the upstream visit or prove
portability between encoder versions.
