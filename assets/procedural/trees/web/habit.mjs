// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {Vector3} from 'three';
import {axis, choices, derive} from '../../../../crates/osage-procedural/web/arbor.mjs';
import {frondDNA, frondBounds, frondSkeleton, isFrond} from './fronds.mjs';
import {lifeProfile, crownSector, stemFactor} from './life.mjs';
import {bloomProfile} from './bloom.mjs';
import {growthPlan, growthProfile, knotFraction, sizeSkeleton} from './growth.mjs';

// Version 1, open-grown summer studies in metres. Limits describe these
// particular specimens, not a population survey or a growth simulator.
// bole = length of the main leader, excluding the crown above its end.
export const habits = {
  oak:    {bole: 6.7, radius: .46, spread: 5.2, lean: .58, forks: 15, leaves: 24, green: 0x739133},
  fir:    {bole: 14,  radius: .29, spread: 3.5, lean: .09, forks: 21, leaves: 18, green: 0x366949},
  beech:  {bole: 11,  radius: .38, spread: 4.1, lean: .24, forks: 22, leaves: 24, green: 0x779933},
  birch:  {bole: 11,  radius: .18, spread: 2.5, lean: .46, forks: 19, leaves: 15, green: 0x91aa43},
  willow: {bole: 4.3, radius: .53, spread: 4.1, lean: .46, forks: 13, leaves: 42, green: 0x9dab48},
};

const turn = 2 * Math.PI, golden = 2.39996323;
const V = (x, y, z) => new Vector3(x, y, z);
const radial = a => V(Math.sin(a), 0, Math.cos(a));

export const dnaLimits = Object.freeze({
  crown: [.1, 2], secondary: [.25, 2], girth: [.25, 1.5], leafScale: [.4, 2], relief: [.1, 2],
});

// One version tag for workshop recipes, static exports and forest picks.
export const treeSchema = dna => dna?.life ? 'osage.tree/6' : dna?.bloom ? 'osage.tree/5' :
  dna?.frond ? 'osage.tree/4' : dna?.growth ? 'osage.tree/3' : dna ? 'osage.tree/2' : 'osage.tree/1';

// Resolve a partial, seed-independent recipe. No references to caller
// buffers survive. Reject misspelt controls instead of losing edits.
export function treeDNA(species, patch = {}) {
  if (isFrond(species)) return frondDNA(species, patch);
  const known = id => typeof id === 'string' && Object.hasOwn(habits, id);
  if (!known(species) || !patch || typeof patch !== 'object' || Array.isArray(patch))
    throw new RangeError('Invalid tree DNA');
  const defaults = {
    crown: [1, 1, 1, 1, 1], secondary: 1, girth: 1,
    leaf: species, leafScale: 1, green: '#' + habits[species].green.toString(16).padStart(6, '0'),
    bark: species, relief: 1,
  };
  const dna = {...defaults, ...patch};
  if (Object.hasOwn(patch, 'growth')) dna.growth = growthProfile(patch.growth);
  if (Object.hasOwn(patch, 'bloom')) {
    if (!dna.growth) throw new RangeError('Bloom requires a woody growth profile');
    dna.bloom = bloomProfile(patch.bloom);
  }
  if (Object.hasOwn(patch,'life')) {
    if (!dna.growth) throw new RangeError('Life requires a growth profile');
    dna.life = lifeProfile(patch.life,!!dna.bloom);
  }
  if (Object.keys(patch).some(k => !['growth', 'bloom', 'life'].includes(k) && !Object.hasOwn(defaults, k)) ||
      !known(dna.leaf) || !known(dna.bark) ||
      typeof dna.green !== 'string' || !/^#[0-9a-f]{6}$/i.test(dna.green) ||
      !Array.isArray(dna.crown) || dna.crown.length !== 5) throw new RangeError('Invalid tree DNA');
  for (const [key, [min, max]] of Object.entries(dnaLimits)) {
    for (const x of key === 'crown' ? dna.crown : [dna[key]]) {
      if (!Number.isFinite(x) || x < min || x > max) throw new RangeError('Invalid tree DNA ' + key);
    }
  }
  dna.crown = Object.freeze([...dna.crown]);
  return Object.freeze(dna);
}

// The first and last primary insertions bracket the five samples.
// Each family inherits one factor. Apply it to local displacements
// exactly once at every order, including the lateral wander.
function widthAt(dna, t) {
  if (!dna) return 1;
  const u = 4 * t, i = Math.min(3, Math.floor(u));
  return dna.crown[i] + (dna.crown[i + 1] - dna.crown[i]) * (u - i);
}

// Pass through every insertion knot. The lateral wander disappears at
// both ends. Pendulous shoots bend out before turning down under gravity.
function limb(parent, knot, slot, angle, reach, rise, bow, radius, steps, wander, scale = 1, count = 0, hang = false) {
  const seed = derive(parent.seed, slot), rand = choices(derive(seed, 93));
  const root = parent.points[knot], out = radial(angle), side = radial(angle + Math.PI / 2);
  out.multiplyScalar(scale);
  side.multiplyScalar(scale);
  const a = rand(0, turn), b = rand(0, turn);
  const points = [root], radii = [radius * 1.17];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, pulse = Math.sin(Math.PI * t);
    const wobble = wander * pulse;
    const p = root.clone().addScaledVector(out, reach * (hang ? 1 - (1 - t) ** 4 : t))
      .addScaledVector(side, wobble * (.75 * Math.sin(5.2 * t + a) + .25 * Math.sin(14 * t + b)));
    p.y += rise * (hang ? t * (1.45 - .45 * t) : t) + bow * pulse +
      wobble * (.48 * Math.sin(6.6 * t + b) + .23 * Math.sin(15 * t + a));
    p.y = Math.max(.035, p.y);
    points.push(p);
    radii.push(radius * (1 - .93 * t) ** .76);
  }
  const child = axis(parent, knot, slot, seed, points, radii, count);
  child.begin = hang ? .01 : .12;
  return child;
}

function leader(seed, profile, height, radius, plan) {
  const rand = choices(derive(seed, 8001)), points = [], radii = [];
  const lean = radial(rand(0, turn)), skew = radial(rand(0, turn)), phase = rand(0, turn);
  const steps = plan?.last ?? 44;
  for (let i = 0; i <= steps; i++) {
    const t = plan ? knotFraction(plan, i) : i / steps, y = t * height;
    const p = lean.clone().multiplyScalar(t * profile.lean * 1.5)
      .addScaledVector(skew, profile.lean * (.6 * Math.sin(7 * t) + .12 * Math.sin(17 * t)) * Math.sqrt(t));
    p.y = y;
    const flare = .47 * Math.exp(-3.9 * y * (plan?.scale ?? 1));
    const taper = (1 - .988 * t) ** .69;
    points.push(p);
    radii.push(radius * (taper + flare) * (1 + .014 * Math.sin(i + phase)));
  }
  return axis(null, 0, 0, seed, points, radii);
}

function fir(axes, stem, profile, spread, phase, dna, plan) {
  const growth = dna?.growth, levels = plan?.levels ?? profile.forks;
  let slotBase = 0;
  for (let tier = 0; tier < levels; tier++) {
    const knot = plan ? plan.base + plan.stride * tier : 3 + 2 * tier;
    const t = tier / (levels - 1);
    const width = widthAt(dna, t), secondary = width * (dna?.secondary ?? 1);
    // Distribute a requested number of branches across entire whorls.
    const n = growth ? Math.ceil((growth.branches - slotBase) / (levels - tier))
      : 5 + derive(stem.seed, tier) % 3;
    const reach = spread * (1 - .96 * t) ** .86;
    for (let i = 0; i < n; i++) {
      const slot = (growth ? slotBase : tier * 8) + i, rand = choices(derive(stem.seed, slot));
      const sector = crownSector(dna?.life, phase + tier * golden + (i + rand(-.14, .14)) * turn / n + twist(growth, t), t);
      const angle = sector.angle;
      const length = reach * rand(.79, 1.1) * sector.reach;
      const rise = length * rand(-.06, .16) + .24 * t;
      const bow = -length * rand(.03, .14);
      const b = scaffold(stem, knot, slot, angle, length, rise, bow, stem.radii[knot] * .18,
        length * .05, width, growth, t);
      axes.push(b);
      // Flat, alternating combs of smaller sprays along each whorl.
      const laterals = 8 + 2 * Math.round(5 * (1 - t));
      for (let j = 0; j < laterals; j++) {
        const f = j / (laterals - 1), side = j % 2 ? 1 : -1;
        const at = 2 + Math.round(10 * f);
        const dir = angle + side * rand(.6, 1.25);
        const span = (.19 + .56 * (1 - f)) * Math.min(1, length) * rand(.8, 1.4);
        const s = limb(b, at, j, dir, span, rand(-.14, .14), -.05, b.radii[at] * .47, 5, .04, secondary, 13);
        axes.push(s);
        for (let k = 0; k < 4; k++) {
          const shoot = limb(s, k + 2, k, dir + (k % 2 ? .89 : -.89),
            Math.min(.25, span) * rand(.65, 1.3), rand(-.09, .12), -.025,
            .0038, 2, .02, secondary, profile.leaves);
          axes.push(shoot);
        }
      }
    }
    slotBase += n;
  }
}

// Twist turns the crown progressively. Lift sets the pitch, droop
// lowers the tip and adds an arch. Lateral bend vanishes at both ends.
const twist = (growth, t) => growth ? (growth.twist - .5) * turn * t : 0;

function scaffold(stem, knot, slot, angle, reach, rise, bow, radius, wander, width, growth, t, horizontal = 1) {
  if (growth) {
    const {lift, droop, bend} = growth;
    const span = reach * width;
    rise += span * (.8 * (lift - .5) - .55 * (droop - .15));
    if (t === 1) rise = Math.max(.18, rise);
    bow = bow * (.4 + bend) + span * (.35 * droop + .1 * bend);
    wander = wander * (.25 + 1.5 * bend) + .12 * reach * bend;
  }
  return limb(stem, knot, slot, angle, reach * horizontal, rise, bow, radius, 12, wander, width);
}

function broad(axes, stem, species, profile, spread, phase, dna, plan) {
  const oak = species === 'oak', droop = species === 'willow', light = species === 'birch';
  const base = droop ? 16 : light ? 12 : oak ? 15 : 10;
  const growth = dna?.growth, branches = growth?.branches ?? profile.forks;
  const shoots = droop || light ? 4 : 5;
  // Keep the 180k leaf budget even for 56 primaries. A hanging shoot
  // has at most round(9.4 * 6.2) leaves. Retain at least two laterals.
  const cost = branches * 6 * shoots * (droop ? 58 : profile.leaves);
  const laterals = Math.min(oak ? 8 : 7, Math.floor(180000 / cost));
  for (let i = 0; i < branches; i++) {
    const rand = choices(derive(stem.seed, i));
    const t = i / (branches - 1);
    const knot = plan ? plan.base + i * plan.stride : base + Math.round((44 - base) * t);
    const width = widthAt(dna, plan ? t : (knot - base) / (44 - base));
    const secondary = width * (dna?.secondary ?? 1);
    const sector = crownSector(dna?.life, phase + i * golden + rand(-.39, .39) + twist(growth, t), t);
    const angle = sector.angle;
    const factor = oak || droop ? 1 - .73 * t ** 2 : Math.max(.09, 1 - t ** 2.5) ** .66;
    // Willow leaf counts depend on clearance above the ground.
    // Stretch only its horizontal displacement after solving the arch.
    const reach = spread * factor * rand(.73, 1.16) * (droop ? 1 : sector.reach);
    const rise = droop ? rand(3.2, 4.55) : oak ? rand(.5, 1.95) + t * 1.47
      : light ? rand(1.35, 2.55) - t * t * 1.18 : rand(.45, 1.6) + Math.sin(t * Math.PI) * 1.1;
    const radius = Math.max(profile.radius * .09, stem.radii[knot] * rand(.29, .49));
    const branch = scaffold(stem, knot, i, angle, reach, rise, (droop ? .67 : -.28) * rand(.4, 1.2),
      radius, (oak ? .56 : .25) * rand(.7, 1.2), width, growth, t, droop ? sector.reach : 1);
    axes.push(branch);
    for (let j = 0; j < laterals; j++) {
      const at = 4 + Math.round(8 * j / (laterals - 1));
      const yaw = angle + (j % 2 ? 1 : -1) * rand(.42, 1.53);
      const len = rand(.78, 1.35) * (oak ? 1.52 : light ? .86 : 1.15) * (1 - .37 * t);
      const up = droop ? rand(.46, 1.34) : light ? rand(.05, 1) : rand(.31, 1.45);
      const lateral = limb(branch, at, j, yaw, len, up, light ? .26 : -.04,
        Math.max(.012, branch.radii[at] * .53), 7, oak ? .29 : .13, secondary);
      axes.push(lateral);
      for (let k = 0; k < 6; k++) {
        const bearing = yaw + (k % 2 ? -1 : 1) * rand(.54, 1.65);
        const span = rand(.51, 1.13) * (light ? .68 : 1);
        const lift = light ? rand(-.38, .44) : droop ? rand(-.27, .33) : rand(.02, .87);
        const twig = limb(lateral, k + 2, k, bearing, span, lift, light || droop ? .15 : .03,
          Math.max(.006, lateral.radii[k + 2] * .51), 6, .11, secondary);
        axes.push(twig);
        for (let s = 0; s < shoots; s++) {
          const index = 6 - s;
          const az = bearing + s * golden + rand(-.6, .6);
          const height = twig.points[index].y;
          let fall = droop ? Math.min(height - rand(.17, 1.25), rand(2.4, 6.2)) : rand(.3, 1.35);
          if (growth && droop) fall = Math.max(.12, fall);
          const offset = droop ? rand(.15, .55) : light ? rand(.12, .51) : rand(.23, .62);
          const dy = droop || light ? -fall : rand(-.34, .58);
          const count = droop ? Math.round(9.4 * fall) : profile.leaves;
          axes.push(limb(twig, index, s, az, offset, dy, 0, droop ? .006 : .0048,
            droop ? 9 : 3, droop ? .105 : .051, secondary, count, droop || light));
        }
      }
    }
  }
}

function dimensions(species, seed, patch) {
  if (typeof species !== 'string' || !Object.hasOwn(habits, species) ||
      !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new RangeError('Unknown species or seed');
  }
  const dna = patch === undefined ? undefined : treeDNA(species, patch);
  const plan = dna?.growth && growthPlan(species, dna.growth);
  const base = habits[species], rand = choices(derive(seed, 9945));
  const profile = dna ? {...base, radius: base.radius * dna.girth * stemFactor(dna.life)} : base;
  const original = profile.bole * rand(.9, 1.11);
  const height = plan ? plan.leader / plan.scale : original;
  const radius = profile.radius * rand(.88, 1.14);
  const spread = profile.spread * rand(.87, 1.16);
  return {profile, rand, height, radius, spread, dna, plan};
}

// Bound leader() before growing a single axis. The widest nominal ring
// includes the foot flare. For visibility also allow the lateral swing
// and the maximum radial relief of sweep() at the foot.
export function stemBounds(species, seed, patch) {
  if (isFrond(species)) return frondBounds(species, seed, patch);
  const {profile, height, radius, plan} = dimensions(species, seed, patch);
  const scale = plan?.scale ?? 1;
  const foot = radius * scale * 1.47 * 1.014;
  const reach = profile.lean * scale * (1.5 + .6 + .12) + foot * (1 + (.025 + .17) * 1.36);
  return {height: plan?.leader ?? height, circumference: turn * foot, reach};
}

// The same skeleton drives wood and every foliage budget.
export function skeleton(species, seed, patch) {
  if (isFrond(species)) return frondSkeleton(species, seed, patch);
  const {profile, rand, height, radius, spread, dna, plan} = dimensions(species, seed, patch);
  const stem = leader(seed, profile, height, radius, plan);
  const axes = [];
  for (let n = 0; n < 8; n++) {
    const root = limb(stem, 1, 1000 + n, n * golden, radius * rand(2.1, 3.7),
      -stem.points[1].y, -.07, radius * rand(.25, .48), 5, .09);
    root.root = true;
    axes.push(root);
  }
  if (species === 'fir') fir(axes, stem, profile, spread, rand(0, turn), dna, plan);
  else broad(axes, stem, species, profile, spread, rand(0, turn), dna, plan);
  if (plan) {
    sizeSkeleton(plan, stem, axes);
    return {species, seed, stem, axes, height: plan.leader, spread: spread * plan.scale,
      radius: radius * plan.scale, scale: plan.scale, dna};
  }
  return {species, seed, stem, axes, height, spread, radius, ...(dna && {dna})};
}
