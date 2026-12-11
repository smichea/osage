<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Contact between two moving Paris walkers

## Single-region geometry

Two admitted players start 0.64 m apart on the same floor. Both approach for seven numbered 60 Hz inputs, then retreat for five. The test observes Bevy transforms after the player and passer movement systems at each of the two substeps of a 30 Hz Paris tick. It orders the pair by replicated ID. Each player's horizontal collision radius is 0.20 m. The upright body segments overlap vertically throughout this fixture, so the horizontal distance between the centres minus 0.40 m gives their signed surface separation. A change from positive to nonpositive starts the contact episode. Velocity is the measured displacement over the preceding substep.

| Grid | Pair | Contact begins | Gap before → after | Contact ends | Closest gap with 26 cm lateral offset |
| --- | --- | --- | --- | --- | --- |
| Flat fixture | 2, 3 | Tick 4, substep 2 | +6.667 → −40.000 mm | Tick 6, substep 1 | +7.158 mm |
| Grenelle bridge | 2, 3 | Tick 4, substep 2 | +6.654 → −40.015 mm | Tick 6, substep 1 | +7.146 mm |

On Grenelle the first overlapping sample placed the feet at (52.458070, −0.870545, 66.06312) m and (52.818054, −0.869377, 66.06312) m. Measured velocities were (+1.400070, +0.004410, 0) m/s and (−1.400070, −0.004653, 0) m/s. Reversing input delivery order preserved all twelve samples. The lateral control produced zero contact episodes.

The observed penetration measures geometric overlap. The walkers separate when their numbered commands reverse. Paris applies terrain collision, and this fixture adds no player-to-player impulse. The distributed trial below uses this motion as its reference.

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

## Two-region procedure

Start two local Paris servers with the same cooked manifest, entity-ID ledger and tick file. Use a different listen address and contact region name for each process. On each server, pass the following options alongside the usual gateway arguments.

```sh
--visit-manifest "$manifest" --visit-fixed-walk --region-tick-file "$clock" \
  --entity-id-ledger "$ledger" --visit-contact-store "$contact" --visit-contact-region "$region"
```

Admit one player in each region and read their replicated actor IDs. Hold the operator clock. Choose the next unreleased tick as the first sample and register the current simulator of each actor.

```sh
paris-server contact-pair "$contact" "$actor_a" A "$actor_b" B "$first_tick"
paris-server contact-status "$contact"
```

Release ticks using the existing [walker procedure](walker-handoff.md). Read `paris.contact/1` on the global world entity through either SDK. Its decision watermark names the last paired tick and substep. While one region lags, the public phase can read `waiting`. A recorded absence yields `unresolved`. Read the event IDs and revisions to identify durable begins and ends. Each new receipt identifies the deciding region, its process generation and ownership epoch, and the source region, generation and ownership epoch of each observed body. The status command also reports the observation watermark for each actor.

The mapped trial places ordinary SDK players 1002 and 1034 on the same approach as the local fixture. The SDK setup uses a longer clock prefix for admission and positioning. The first overlap is at **119/2** and separation is at **121/1** in both regional views and the one-region control. A 26 cm lateral offset produces zero edges. Departure just after entry preserves both revisions at one. In the transfer variant, add the same `--visit-walker-store` and the matching `--visit-walker-region` on both servers. The walkers stay in contact when B becomes the simulator of the lower-ID actor at 122/2. B closes the original episode at 123/1, with both revisions at two.

```sh
OSAGE_ID_TEST_MANIFEST="$manifest" cargo test --locked -p osage-paris-server \
  --test visit_region_ids contact_trial -- --nocapture
```

Two process-loss trials kill A immediately before and after its begin decision. In the first, both input samples survive and A's replacement commits the original 119/2 edge in generation 2 while the clock is held. In the second, the replacement publishes the existing receipt. Both public clients retain revisions [1,1] after the lost player leaves.

In the Linux lag trial, B is suspended for 72 region ticks. On the mapped run A sealed 144 substeps in 2.42 s and B caught up in 3.09 s. The journal retained 128 pending pose samples and recorded the excess as an explicit gap. Both processes resolved the next tick with zero events. These are elapsed times for a shared local filesystem and a released test clock.

The fixture also runs on a generated flat grid when the manifest variable is unset. It covers one operator-selected pair on a shared local filesystem. A blocker, a tag action and a score are separate S4 acceptance criteria.
