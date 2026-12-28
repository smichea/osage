---
type: Attested Computation
title: Paris reader circuit
description: Compare committed streamable bytes at matching controller ticks over two simulated hours.
status: draft
tags: [oracle, paris, streaming]
runtime: shell
parameters:
  - { name: INVENTORY, type: string, required: true }
  - { name: DIRECTORY, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-circuit.mjs
  receipt: [format, inventory, directory, sources, lap, steps, states, spans, atlas, cache, trace, released]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-city-circuit.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T20:10:04Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Supply absolute paths to the municipal inventory and matching [prepared controller directory](../modules/paris-trace-publisher.md). Run from worlds/ville-paris.

```sh
out=$(mktemp -d)
for budget in 0 8192; do
  node visit/route/check-city-circuit.mjs "$INVENTORY" "$DIRECTORY" "$out/$budget.json" "$budget"
  python3 check-city-circuit.py "$out/$budget.json" "$INVENTORY" "$DIRECTORY"
done
python3 -m unittest test_city_circuit test_city_trace
```

Traverse every recorded position once to warm the [atlas](../modules/paris-skyline.md). Repeat the recorded runs for 432,000 fixed steps at 60 Hz. Each step reads the [sample block](../algorithms/paris-trace-pages.md) through the production reader, aims the centre camera over a six-tick chord, includes the two 60-degree side views and waits for the 70 m half-window selection to commit. Run boundaries are seeks. The clock advances in simulation time.

Record changes of active digest set, run, sample block or tracked byte counts. The Python checker binds the receipt to both directory roots and the four local reader and executor sources, checks page membership and block lengths, and expands spans against the original tick schedule. At each step the active page set must equal the warm set for that run and tick. Compare the sum of decoded atlas bytes, retained encoded cache bytes and decoded sample bytes with the warm sum. Fail above five percent absolute drift. Check cumulative sample transfers, final counters and empty reader state after shutdown. Tests cover the limit, an overrun, wrong active pages, wrong tick and wrong block.

## Local evidence

D-601 used the D-598 inventory with separate coarse canopy and D-600 prepared directory. A 60,455-position warm lap and 432,000 measured positions produced 44 active sets and 1,399 spans in each run. Counts include warm-up.

| Cache bytes | Page reads | Page bytes read | Peak committed bytes | Maximum drift |
| ---: | ---: | ---: | ---: | ---: |
| 0 | 563 | 7,470,776 | 1,864,727 | 0% |
| 8,192 | 371 | 7,153,184 | 1,872,074 | 0.03054% |

Both read 3,909,491 sample bytes. The cached run recorded 192 hits, 320 evictions and a maximum retained cache of 8,089 bytes. All three tracked byte counters and the scene child count returned to zero.

## Limits

This is an accelerated local Node test on the Bir-Hakeim pilot. It exercises page selection and disposal without drawing. It excludes static directories, JavaScript object overhead, decoding scratch, graphics memory, HTTP delays and regional worker residency. The checker uses recorded geometry counters and cannot independently detect an untracked allocation. Two wall-clock hours, citywide coverage and the four-worker S7 run remain open.
