// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {seasons} from './bloom.mjs';

export const lifeLimits = Object.freeze({
  maturity: [0,1], asymmetry: [0,1], bearing: [0,1], vigour: [0,1],
});

// A flowering tree already carries its own calendar. Never allow a
// second one to compete for leaf colour or the season of an export.
export function lifeProfile(input, flowering=false) {
  const keys = Object.keys(lifeLimits);
  if (!flowering) keys.push('habit','season','autumn');
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).length !== keys.length || keys.some(k=>!Object.hasOwn(input,k)))
    throw new RangeError('Incomplete tree life profile');
  for (const [key,[min,max]] of Object.entries(lifeLimits)) {
    const value=input[key];
    if (!Number.isFinite(value) || value<min || value>max) throw new RangeError('Bad life control '+key);
  }
  if (!flowering && (!seasons.includes(input.season) ||
      !['deciduous','semi','evergreen'].includes(input.habit) ||
      typeof input.autumn!=='string' || !/^#[0-9a-f]{6}$/i.test(input.autumn)))
    throw new RangeError('Bad foliage calendar');
  return Object.freeze({...input});
}

export function inSeason(dna, season) {
  if (!seasons.includes(season)) throw new RangeError('Bad season');
  if (dna.bloom) return {...dna,bloom:{...dna.bloom,season}};
  return dna.life ? {...dna,life:{...dna.life,season}} : dna;
}

// Evergreen blades can share all three projections across seasons.
// Their colours still resolve separately at draw time.
export function projectionSeasons(dna) {
  return dna.bloom || (dna.life && dna.life.habit!=='evergreen') ? seasons : [null];
}

// The primary angle is measured around +Y from +Z. Move each family
// towards the preferred sector before hanging the laterals from it.
export function crownSector(life, angle, tier) {
  if (!life) return {angle,reach:1};
  const {maturity,asymmetry,bearing}=life;
  const delta=2*Math.PI*bearing-angle;
  const bias=asymmetry*(1-.35*tier);
  const reach=(.78+.41*maturity)*(1+.38*bias*Math.cos(delta));
  return {angle:angle+.38*bias*Math.sin(delta),reach};
}

export const stemFactor = life=>life ? .76+.5*life.maturity : 1;
export const bladeFactor = life=>life ? .79+.42*life.vigour : 1;
