// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {frondDNA, frondLimits} from '../../../assets/procedural/trees/web/fronds.mjs';

// Independent fits can collapse a pair of forms or even reverse them.
// Keep the signed spread difference from the family's base at least
// half as large as before fitting. First leave room on both sides.
export function preserveSpread(profiles, original) {
  const groups = new Map();
  for (const p of profiles) if (p.dna.frond) {
    const key = p.id.split('-')[0];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  const [min, max] = frondLimits.spread;
  const set = (p, spread) => {
    const {dna} = p;
    p.dna = frondDNA(p.species, {...dna, frond: {...dna.frond, spread}});
  };
  for (const group of groups.values()) {
    const base = group.find(p => p.id.endsWith('-base'));
    if (!base) continue;
    const delta = p => (original.get(p.id) - original.get(base.id)) / 2;
    const lo = min - Math.min(...group.map(delta)), hi = max - Math.max(...group.map(delta));
    const centre = Math.max(lo, Math.min(hi, base.dna.frond.spread));
    set(base, centre);
    for (const p of group) {
      const d = delta(p), value = p.dna.frond.spread;
      if (d * (value - centre - d) < 0) set(p, Math.max(min, Math.min(max, centre + d)));
    }
  }
}
