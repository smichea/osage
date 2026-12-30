// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {derive} from '../../../../crates/osage-procedural/web/arbor.mjs';

export const seasons = Object.freeze(['spring', 'summer', 'autumn', 'winter']);
export const bloomLimits = Object.freeze({density: [0, 1], size: [.35, 2], cover: [0, 1], petals: [3, 12]});
export const defaultBloom = Object.freeze({
  form: 'open', pose: 'out', petals: 5, colour: '#f797b6', autumn: '#d77629',
  density: .68, size: 1, cover: .32, habit: 'deciduous', peak: 'spring', season: 'spring',
});
const options = {
  form: ['open', 'bell', 'cup', 'brush', 'raceme', 'sabre'],
  pose: ['up', 'out', 'down'], habit: ['deciduous', 'semi', 'evergreen'],
  peak: seasons, season: seasons,
};

export function bloomProfile(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !Object.hasOwn(defaultBloom, k)) || !Number.isInteger(input.petals))
    throw new RangeError('Invalid bloom');
  const bloom = {};
  for (const key of Object.keys(defaultBloom)) {
    const value = input[key], range = bloomLimits[key];
    const valid = range ? Number.isFinite(value) && value >= range[0] && value <= range[1]
      : options[key] ? options[key].includes(value) : typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
    if (!Object.hasOwn(input, key) || !valid) throw new RangeError('Invalid bloom ' + key);
    bloom[key] = value;
  }
  return Object.freeze(bloom);
}

export const maxHeads = 4096;

// Cover is a fraction of the leaves present in this season. Flower
// addresses survive even when their corresponding blade has fallen.
export function seasonCover({habit, season, peak, cover}) {
  const full = habit === 'evergreen' ? 1 : season === 'winter' ? (habit === 'semi' ? .42 : 0)
    : season === 'autumn' ? .74 : season === 'spring' ? .88 : 1;
  return season === peak ? full * cover : full;
}

// Index by the original blade ordinal. Only every third address can
// host a head, including at fine detail. Rank once before LOD selection.
// A stable sort breaks hash ties by source order across both budgets.
export function bloomPlan(axes, detail, bloom) {
  const stride = detail ? 1 : 3;
  const total = axes.reduce((n, a) => n + Math.ceil(a.count / stride), 0);
  if (!Number.isSafeInteger(total) || total < 1 || total > 180000) throw new RangeError('Invalid bloom budget');
  const leaves = new Uint8Array(total), heads = new Uint8Array(total);
  const seeds = new Uint32Array(total), candidates = [];
  const cover = seasonCover(bloom) * 4294967296;
  const active = bloom.season === bloom.peak && bloom.density > 0;
  let index = 0;
  for (const axis of axes) {
    const key = derive(axis.seed, 0x424c4f4d);
    for (let slot = 0; slot < axis.count; slot += stride, index++) {
      const seed = seeds[index] = derive(key, slot);
      leaves[index] = derive(seed, 1) < cover;
      if (active && slot % 3 === 0) candidates.push(index);
    }
  }
  const count = active ? Math.round(Math.min(candidates.length, maxHeads) * bloom.density) : 0;
  candidates.sort((a, b) => seeds[a] - seeds[b]);
  for (let i = 0; i < count; i++) heads[candidates[i]] = 1;
  return {leaves, heads, seeds};
}
