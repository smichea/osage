<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Two moving Paris walkers on one region

Two admitted players start 0.64 m apart on the same floor. Both approach for seven numbered 60 Hz inputs, then retreat for five. The test observes Bevy transforms after the player and passer movement systems at each of the two substeps of a 30 Hz Paris tick. It orders the pair by replicated ID. Each player's horizontal collision radius is 0.20 m. The upright body segments overlap vertically throughout this fixture, so the horizontal distance between the centres minus 0.40 m gives their signed surface separation. A change from positive to nonpositive starts the contact episode. Velocity is the measured displacement over the preceding substep.

| Grid | Pair | Contact begins | Gap before → after | Contact ends | Closest gap with 26 cm lateral offset |
| --- | --- | --- | --- | --- | --- |
| Flat fixture | 2, 3 | Tick 4, substep 2 | +6.667 → −40.000 mm | Tick 6, substep 1 | +7.158 mm |
| Grenelle bridge | 2, 3 | Tick 4, substep 2 | +6.654 → −40.015 mm | Tick 6, substep 1 | +7.146 mm |

On Grenelle the first overlapping sample placed the feet at (52.458070, −0.870545, 66.06312) m and (52.818054, −0.869377, 66.06312) m. Measured velocities were (+1.400070, +0.004410, 0) m/s and (−1.400070, −0.004653, 0) m/s. Reversing input delivery order preserved all twelve samples. The lateral control produced zero contact episodes.

The observed penetration measures geometric overlap. The walkers separate when their numbered commands reverse. Paris applies terrain collision, and this fixture adds no player-to-player impulse. A distributed trial can compare the pair, each substep and a single beginning and end against this trace. Authority over a shared contact and its resolution require separate tests.

Run the [executable oracle](../../paris/world/tests/walker_contact.rs) on the small grid with:

```sh
cargo test --locked -p osage-world-paris --test walker_contact -- --nocapture
```

To reproduce the Grenelle result, set `store` to the cooked store for manifest `27dcb01df65a83672865ba3ef61cc3d04d7cef980a24ed232efe6c82453be922`. Run the same command with the two objects named by its `walkHeader` and `walkHeights` entries:

```sh
OSAGE_CONTACT_WALK_HEADER="$store/objects/2ebbc0f298201834949b576b3ca0ee118abb85d9816374a21309a44d1a46add3.json" \
OSAGE_CONTACT_WALK_HEIGHTS="$store/objects/b3d930c4189e4fcde4cd93441332a271177a562021bac61149366a0526afc01d.bin" \
cargo test --locked -p osage-world-paris --test walker_contact -- --nocapture
```
