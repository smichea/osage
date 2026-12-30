// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {habits, treeDNA} from '../../../assets/procedural/trees/web/habit.mjs';
import {isFrond} from '../../../assets/procedural/trees/web/fronds.mjs';
import {provenance} from './library.mjs';

export const views = ['tree', 'trunk', 'leaf', 'flower', 'structure'];
export const years = {intact: 0, wound: 1, healed: 7};
export const wound = {id: 1, year: 1, kind: 'wound', height: 1.8, turn: .5, width: .16, length: .43};
export const validSeed = n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff;

export function readRecipe(d) {
  const life = d?.schema === 'osage.tree/6';
  const terminal = life ? isFrond(d.species) : d?.schema === 'osage.tree/4';
  const flowering = life ? d.dna?.bloom !== undefined : d?.schema === 'osage.tree/5';
  const growth = life || flowering || terminal || d?.schema === 'osage.tree/3';
  const hasDNA = growth || d?.schema === 'osage.tree/2';
  if ((!hasDNA && d?.schema !== 'osage.tree/1') || hasDNA !== (d.dna !== undefined)
    || life !== (d.dna?.life !== undefined) || (terminal && flowering)
    || growth !== (d.dna?.growth !== undefined) || terminal !== (d.dna?.frond !== undefined)
    || flowering !== (d.dna?.bloom !== undefined) || terminal !== isFrond(d.species)
    || (!hasDNA && d.origin !== undefined) || typeof d.species !== 'string' || (!terminal && !Object.hasOwn(habits, d.species))
    || (d.view === 'flower' && !flowering) || !validSeed(d.seed) || ![0, 1].includes(d.detail) || !views.includes(d.view)
    || !Object.values(years).includes(d.year) || !Array.isArray(d.history) || d.history.length !== 1
    || !Object.entries(wound).every(([k, v]) => d.history[0]?.[k] === v)) {
    throw Error('Unsupported tree recipe');
  }
  const dna = hasDNA ? treeDNA(d.species, d.dna) : undefined;
  const origin = d.origin === undefined ? undefined : provenance(d.origin, d.origin.attribution);
  return {schema: d.schema, species: d.species, seed: d.seed, detail: d.detail, year: d.year,
    history: [wound], view: d.view, dna, origin};
}
