// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {plantForest} from '../../../crates/osage-procedural/web/forest.mjs';

export const river = z => 32 * Math.sin(z * .023) + 10 * Math.sin(z * .047 + .6);
export const width = z => 9 + 5 * Math.cos(z * .05) + 13 * Math.exp(-((z + 32) ** 2) / 1600);
export const shore = (x,z) => Math.abs(x - river(z)) - width(z);
export const trail = z => river(z) + width(z) + 29 + 12 * Math.sin(z * .031 + 1);
export function ground(x,z) {
  const d = shore(x,z);
  if (d <= 0) return Math.max(-2, d * .26);
  const hills = 11 + 4.7 * Math.cos(.029*x+.026*z) + 4.2 * Math.sin(.042*z-.035*x)
    + 3.2 * Math.cos(.054*x-.012*z) + .38 * Math.sin(.15*z + .053*x);
  return .075 * d + hills * (1-Math.exp(-d/48));
}

export function valley(profiles, frames, seed = 1253) {
  const entries = profiles.map((profile,i) => ({...profile, radius: Math.max(...frames[i].map(f => f.radius))}));
  const field = (x,z,e) => {
    const {species, dna, radius} = e;
    const edge = (x/282)**2 + (z/211)**2;
    const bank = shore(x,z);
    if (edge > 1 + .055*Math.cos(x*.06 + z*.04) || bank < 3 + .28*radius ||
        Math.abs(x-trail(z)) < 3.4 || (x+69)**2 + (z-38)**2 < 24**2) return -Infinity;
    const patch = .08 * Math.cos(.07*x-.035*z) + .06 * Math.sin(.082*z+.056*x);
    if (dna.bloom) return .69 * Math.exp(-bank/32) + patch;
    if (dna.frond || species === 'willow') return .48 * Math.exp(-bank/48) + .23 * z/210;
    if (species === 'fir') return -.37*z/210 - .15*x/280 + patch;
    if (dna.growth.height > 32) return -.45*z/210;
    return patch + .08 * Math.sin(x*.038 + z*.07);
  };
  return plantForest(entries, {seed, halfWidth: 290, halfDepth: 220, spacing: 3.2, field, elevation: ground});
}
