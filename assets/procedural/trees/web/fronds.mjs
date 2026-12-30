// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Each terminal crown owns a single column. Axes describe supporting
// tissue (including leaf ribs), independent of how it will be drawn.
import {Vector3} from 'three';
import {axis, choices, derive} from '../../../../crates/osage-procedural/web/arbor.mjs';
import {lifeProfile, crownSector, stemFactor} from './life.mjs';
import {growthLimits, growthProfile} from './growth.mjs';

export const frondHabits = {
  palm: {height: 13, branches: 25, start: .67, spread: .41, radius: .26, lean: .105,
    lift: .59, droop: .63, bend: .39, green: '#47722b', bark: 'ringed'},
  fan: {height: 9, branches: 27, start: .57, spread: .37, radius: .32, lean: .01,
    lift: .55, droop: .22, bend: .09, green: '#6f9884', bark: 'ringed'},
  fern: {height: 5, branches: 27, start: .6, spread: .52, radius: .18, lean: 0,
    lift: .5, droop: .45, bend: .18, green: '#377239', bark: 'fibrous'},
};
export const isFrond = species => typeof species === 'string' && Object.hasOwn(frondHabits, species);
export const terminalLimits = Object.freeze({...growthLimits, height: [3, 40], start: [.48, .85]});
export const frondLimits = Object.freeze({
  radius: [.03, .95], spread: [.12, .8], lean: [0, .2], density: [.5, 1.8],
});
const turn = Math.PI * 2;
const radial = a => new Vector3(Math.sin(a), 0, Math.cos(a));

export function frondDNA(species, patch = {}) {
  const valid = value => value && typeof value === 'object' && !Array.isArray(value);
  if (!isFrond(species) || !valid(patch)) throw new RangeError('Invalid terminal crown');
  const {height, branches, start, lift, droop, bend, spread, radius, lean, green, bark} = frondHabits[species];
  const defaults = {growth: {height, branches, start, lift, droop, bend, twist: .25},
    frond: {spread, radius, lean, density: 1}, leafScale: 1, relief: 1, green, bark};
  const dna = {...defaults, ...patch};
  const {frond} = dna;
  if (Object.hasOwn(patch,'life')) {
    dna.life = lifeProfile(patch.life);
    if (dna.life.habit!=='evergreen') throw new RangeError('Terminal crowns retain their blades');
  }
  if (Object.keys(patch).some(k => k!=='life' && !Object.hasOwn(defaults, k)) || !valid(frond) ||
      Object.keys(frond).some(k => !Object.hasOwn(frondLimits, k)) ||
      !['ringed', 'fibrous', 'beech'].includes(dna.bark) ||
      typeof dna.green !== 'string' || !/^#[0-9a-f]{6}$/i.test(dna.green) ||
      !Number.isFinite(dna.leafScale) || dna.leafScale < .4 || dna.leafScale > 2 ||
      !Number.isFinite(dna.relief) || dna.relief < .1 || dna.relief > 2)
    throw new RangeError('Invalid frond controls');
  for (const [k, [lo, hi]] of Object.entries(frondLimits)) {
    if (!Object.hasOwn(frond, k) || !Number.isFinite(frond[k]) || frond[k] < lo || frond[k] > hi)
      throw new RangeError('Invalid frond ' + k);
  }
  dna.growth = growthProfile(dna.growth, terminalLimits);
  dna.frond = Object.freeze({...frond});
  return Object.freeze(dna);
}

function dimensions(species, seed, patch) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError('Invalid seed');
  const dna = frondDNA(species, patch);
  const {height: H, start} = dna.growth;
  const {spread, lean} = dna.frond;
  const radius = dna.frond.radius * stemFactor(dna.life);
  const first = H * start, height = Math.max(2, first + .055 * H);
  const sway = H * (lean + .009);
  // One predictable flare bound, including the collars at the crown.
  const foot = 1.5 * radius;
  return {species, seed, dna, height, first, radius, spread: H * spread, sway,
    bounds: {height, circumference: turn * foot, reach: sway + foot * (1 + .195 * 1.36)}};
}

export function frondBounds(species, seed, patch) {
  return dimensions(species, seed, patch).bounds;
}

function column({seed, height, first, radius, dna, species}) {
  const {branches, height: H} = dna.growth;
  const rand = choices(derive(seed, 8100)), angle = rand(0, turn);
  const forward = radial(angle), side = radial(angle + Math.PI / 2);
  const phase = rand(0, turn), points = [], radii = [];
  const base = 40;
  for (let i = 0; i < base + branches; i++) {
    const y = i <= base ? first * i / base : first + (height - first) * (i - base) / (branches - 1);
    const t = y / height;
    const p = forward.clone().multiplyScalar(H * dna.frond.lean * (1 - Math.cos(t * Math.PI / 2)))
      .addScaledVector(side, .009 * H * t * Math.sin(6 * t + phase));
    p.y = y;
    const foot = .34 * Math.exp(-13 * t);
    const collar = species === 'fern' ? .26 : .13;
    radii.push(radius * (1 - .18 * t + foot + collar * t ** 10 + .018 * Math.sin(19 * t + phase)));
    points.push(p);
  }
  return axis(null, 0, 0, seed, points, radii);
}

// A secondary rib carries its own alternating pinnules. The paired
// ribs meet at the same primary knot. The seed belongs to the slot.
function pinnae(primary, axes, pairs, size, girth, density) {
  for (let j = 0; j < pairs; j++) {
    const u = j / (pairs - 1), knot = 4 + j;
    const root = primary.points[knot], out = primary.out;
    const span = size * (.38 + .62 * Math.sin(Math.PI * (.1 + .9 * u)) ** .68) * (1 - .55 * u);
    for (const sign of [-1, 1]) {
      const slot = 2 * j + (sign > 0 ? 1 : 0);
      const rand = choices(derive(primary.seed, slot)), length = span * rand(.92, 1.08);
      const side = radial(primary.angle + sign * (1.36 - .65 * u + rand(-.06, .06)));
      const points = [root], radii = [girth];
      for (let k = 1; k <= 5; k++) {
        const t = k / 5;
        const p = root.clone().addScaledVector(side, length * t).addScaledVector(out, length * .18 * t * t);
        p.y = Math.max(.03, root.y + length * (.18 * t - .43 * t * t));
        points.push(p);
        radii.push(girth * (1 - .9 * t));
      }
      const count = 6 * Math.max(3, Math.round((5.5 - 2 * u) * Math.sqrt(density)));
      const rib = axis(primary, knot, slot, 0, points, radii, count);
      Object.assign(rib, {out: side, begin: .04, span: length, age: primary.age});
      axes.push(rib);
    }
  }
}

export function frondSkeleton(species, seed, patch) {
  const model = dimensions(species, seed, patch);
  const {dna, spread, radius} = model;
  const {height: H, branches, twist, bend, droop, lift} = dna.growth;
  const {density} = dna.frond;
  const fan = species === 'fan', fern = species === 'fern';
  const stem = column(model), axes = [];
  const phase = choices(derive(seed, 8101))(0, turn);
  const pairs = Math.round(14 * Math.sqrt(density));
  const steps = fern ? pairs + 4 : 18;
  for (let i = 0; i < branches; i++) {
    const knot = stem.points.length - branches + i, foot = stem.points[knot];
    const rand = choices(derive(derive(seed, i), 8102));
    const u = i / (branches - 1); // oldest outer fronds first
    const sector = crownSector(dna.life, phase + 2.39996323 * i + u * (twist - .5) * turn + rand(-.15, .15), u);
    const angle = sector.angle;
    const out = radial(angle), side = radial(angle + Math.PI / 2);
    const reach = spread * sector.reach * rand(.91, 1.1) * (.85 + .15 * Math.sin(Math.PI * u)) * (1 - .83 * u ** 5);
    const room = H - foot.y;
    const crown = 1 - (1 - u) ** (fan ? 1.52 : fern ? 2.45 : 1.97);
    const fall = Math.min(foot.y * .83, (fan ? H : Math.min(H, spread * 2.45)) * (.13 + .47 * droop) * rand(.82, 1.08));
    const rise = room * crown ** (1.85 - lift) - fall * (1 - u) ** 2.4;
    const arch = Math.min(.54 * room, H * (.062 + .24 * bend + .12 * droop)) * (1 - u);
    const swing = reach * bend * rand(-.22, .22);
    const gauge = Math.min(radius * .28, H * (fern ? .005 : .004)) * rand(.75, 1.1);
    const points = [foot], radii = [gauge];
    for (let j = 1; j <= steps; j++) {
      const t = j / steps, pulse = 4 * t * (1 - t);
      const p = foot.clone().addScaledVector(out, reach * t).addScaledVector(side, swing * pulse);
      p.y = Math.min(H, foot.y + rise * t + arch * pulse);
      points.push(p);
      radii.push(gauge * (1 - .94 * t) ** .82);
    }
    const count = fan ? 1 : fern ? 0 : 6 * Math.round(23 * Math.sqrt(density));
    const primary = axis(stem, knot, i, 0, points, radii, count);
    Object.assign(primary, {age: u, angle, out, span: Math.hypot(reach, rise), begin: fan ? 1 : .16});
    if (fan) {
      // The central vein and the folded blade share this straight chord.
      primary.hub = 8;
      for (let j = primary.hub + 1; j < steps; j++)
        points[j].lerpVectors(points[primary.hub], points[steps], (j - primary.hub) / (steps - primary.hub));
    }
    axes.push(primary);
    if (fern) pinnae(primary, axes, pairs, spread * (.34 - .1 * u), gauge * .21, density);
  }
  return {...model, stem, axes};
}
