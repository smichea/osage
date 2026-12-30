// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {treeDNA} from '../../../assets/procedural/trees/web/habit.mjs';

// Ratios of synthetic targets to the two-seed control means. See
// research/trees-crown.md for provenance, exclusions and the test seed.
// Scale blade area with horizontal reach to preserve gaps in projection.
const fitted = {
  oak: [.402167, .536926],
  birch: [.387700, .471835],
  beech: [.331426, .553940],
};

export function fittedDNA(species) {
  if (!Object.hasOwn(fitted, species)) return undefined;
  const [girth, reach] = fitted[species];
  return treeDNA(species, {girth, crown: Array(5).fill(reach), leafScale: Math.sqrt(reach)});
}
