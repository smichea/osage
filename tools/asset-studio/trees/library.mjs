// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {dnaLimits, treeDNA} from '../../../assets/procedural/trees/web/habit.mjs';
import {isFrond} from '../../../assets/procedural/trees/web/fronds.mjs';

export const librarySchemas = ['osage.tree-library/5', 'osage.tree-library/4', 'osage.tree-library/3', 'osage.tree-library/1', 'osage.tree-library/2', 'arboretum-pilot/1'];
const types = ['Broadleaf', 'Conifer', 'Flowering', 'Palm', 'Fern'];
const finite = (x, min, max) => Number.isFinite(x) && x >= min && x <= max;
const label = (s, max = 96) => typeof s === 'string' && s.trim() && s.length <= max;

function check(ok) {
  if (!ok) throw new RangeError('Invalid tree library');
}

function credits({revision, treegen, mit, tallo}) {
  check(typeof revision === 'string' && /^[a-f0-9]{40}$/.test(revision) &&
    label(treegen, 512) && label(mit, 4096) && label(tallo, 1024));
  return {revision, treegen, mit, tallo};
}

function identity({id, name, botanicalName, type, flowerSource, cycleSource}) {
  check(typeof id === 'string' && /^tg\d{4}-(base|narrow|broad|q1|q3)$/.test(id) &&
    label(name) && label(botanicalName) && types.includes(type));
  if (cycleSource !== undefined) {
    check(flowerSource === undefined && type !== 'Flowering' && ['described','inferred'].includes(cycleSource));
    return {id, name, botanicalName, type, cycleSource};
  }
  if (flowerSource !== undefined) {
    check(type === 'Flowering' && ['described', 'inferred'].includes(flowerSource));
    return {id, name, botanicalName, type, flowerSource};
  }
  return {id, name, botanicalName, type};
}

export function provenance(profile, attribution) {
  const origin = {...identity(profile), attribution: credits(attribution)};
  if (profile.v3 !== undefined) origin.v3 = reference(profile.v3);
  return origin;
}

function reference(dna) {
  check(dna?.growth && dna.bloom === undefined && dna.life === undefined);
  return treeDNA('birch', dna);
}

// Mean crown radius / height and stem radius / height in the original
// fine meshes (seeds 3 and 7). The source height normalises girth.
// The target keeps its own joints and scar model. V3 sets the height.
const ratios = {
  oak: [.6402, .03792], birch: [.2962, .01326], beech: [.4262, .02609],
  fir: [.2898, .02034], willow: [.5832, .04573],
};

function habit(source, d) {
  const anchors = {0: 'oak', 1: 'birch', 8: 'willow', 25: 'beech', 245: 'fir'};
  if (Object.hasOwn(anchors, source.id)) return anchors[source.id];
  if (source.type === 'Conifer') return 'fir';
  if (source.type === 'Palm' || source.type === 'Fern') return 'birch';
  if (d.droop > .65) return 'willow';
  if (source.barkType === 'paper' || d.spread < .32) return 'birch';
  return source.shape === 'oak' || d.spread > .52 ? 'oak' : 'beech';
}

function limit(key, x) {
  const [lo, hi] = dnaLimits[key];
  return Math.min(hi, Math.max(lo, Math.round(x * 1e5) / 1e5));
}

function adapt({id, sourceId, form, dna: d}, source) {
  check(source && source.id === sourceId && source.name === d.species &&
    id === 'tg' + String(sourceId).padStart(4, '0') + '-' + form &&
    finite(d.height, .1, 150) && finite(d.radius, .001, 10) && finite(d.spread, .001, 3) &&
    finite(d.lift, -2, 2) && finite(d.droop, 0, 2) && finite(d.bend, 0, 2) &&
    Number.isInteger(d.forks) && finite(d.forks, 1, 50) && finite(source.leafSize, .001, 2) &&
    finite(source.irregularity, 0, 2) && label(source.shape) && label(source.barkType));
  const species = habit(source, d);
  const [reach, radius] = ratios[species];
  const {shape, barkType, widths} = source;
  check(widths === null || (Array.isArray(widths) && widths.length === 5 &&
    widths.every(x => finite(x, 0, 3)) && Math.max(...widths) > 0));

  // Widths in the pilot are absolute reach fractions. Blend them with
  // the existing habit, which already supplies its own taper. If absent,
  // use the lift and droop to tilt the distribution around its midpoint.
  const crown = Array.from({length: 5}, (_, i) => {
    const shape = widths ? .65 + .35 * widths[i] / Math.max(...widths)
      : 1 + .18 * (i / 2 - 1) * (d.lift - d.droop);
    return limit('crown', shape * d.spread / reach);
  });
  const leaf = species === 'fir' ? 'fir' : shape === 'oak' ? 'oak' :
    ['frond', 'fan', 'lance', 'sword', 'fern'].includes(shape) ? 'willow' :
    species === 'birch' ? 'birch' : 'beech';
  const bark = barkType === 'paper' ? 'birch' :
    ['smooth', 'satin', 'fine', 'spotted'].includes(barkType) ? 'beech' :
    ['plate', 'scaly'].includes(barkType) ? 'fir' : barkType === 'reticulate' ? 'willow' : 'oak';
  // Compress very thick stems continuously towards the upper limit.
  // Keep a weak size cue on side shoots and shorten their horizontal
  // reach for pendulous forms. These are artistic transfer choices.
  const girth = d.radius / d.height / radius;
  const span = (.65 + .035 * d.forks + .16 * d.bend) * (d.height / 12) ** .1 * (1 - .18 * d.droop);
  const dna = treeDNA(species, {
    growth: {height: d.height, start: d.start, branches: d.branches, lift: d.lift,
      droop: d.droop, bend: d.bend, twist: d.twist},
    crown, girth: limit('girth', girth <= 1 ? girth : 1 + (girth - 1) / (2 * girth - 1)),
    secondary: limit('secondary', span),
    leaf, leafScale: limit('leafScale', Math.sqrt(source.leafSize / .18)), green: source.leaf,
    bark, relief: limit('relief', .6 + .8 * source.irregularity),
  });
  const origin = identity({...source, id});
  if (!['Palm', 'Fern'].includes(source.type)) return {...origin, species, dna};

  // Preserve the exact birch control for the workshop. The asset only
  // needs the terminal crown, independent of any catalogue or reference.
  check(source.type === 'Fern' ? shape === 'fern' : ['frond', 'pleated'].includes(shape));
  const terminal = shape === 'pleated' ? 'fan' : shape === 'fern' ? 'fern' : 'palm';
  const skin = barkType === 'fibrous' ? 'fibrous' : barkType === 'ringed' ? 'ringed' : 'beech';
  const start = .52 + .26 * d.start;
  const resolved = treeDNA(terminal, {
    growth: {...dna.growth, start: Math.round(start * 1e5) / 1e5},
    frond: {spread: d.spread, radius: d.radius, lean: d.lean, density: source.density},
    green: source.leaf, bark: skin, relief: dna.relief,
    leafScale: limit('leafScale', Math.sqrt(source.leafSize / .27)),
  });
  return {...origin, species: terminal, dna: resolved, v3: dna};
}

// Read a native library, a pilot library, or one pilot export. Validate
// the complete batch before changing the active tree. No geometry here.
export function readLibrary(data) {
  const pilot = data.schema === 'arboretum-pilot/1';
  check(librarySchemas.includes(data.schema));
  const schema = pilot ? 'osage.tree-library/2' : data.schema;
  const single = pilot && data.profile !== undefined;
  const rows = single ? [data.profile] : data.profiles;
  check(Array.isArray(rows) && rows.length > 0 && rows.length <= 2000);
  const sources = new Map();
  if (pilot) {
    check(data.program === 'ProcThreeTree/rules+grow@2.31.0');
    const list = single ? [data.source] : data.sources;
    check(Array.isArray(list) && list.length <= 2000);
    for (const source of list) {
      check(Number.isInteger(source.id) && finite(source.id, 0, 9999) && !sources.has(source.id));
      sources.set(source.id, source);
    }
  }
  const attribution = credits(pilot ? {...data.notices, revision: data.revisions.treegen} : data.attribution);
  const ids = new Set();
  const profiles = rows.map(row => {
    check(!ids.has(row.id) && row.dna !== undefined);
    ids.add(row.id);
    if (pilot) return adapt(row, sources.get(row.sourceId));
    const terminal = isFrond(row.species);
    check((schema !== 'osage.tree-library/1') === (row.dna?.growth !== undefined));
    check(terminal === (row.dna?.frond !== undefined));
    const life = schema === 'osage.tree-library/5';
    check(life === (row.dna?.life !== undefined));
    check((row.cycleSource !== undefined) === (life && row.type !== 'Flowering'));
    const v5 = life || schema === 'osage.tree-library/4';
    check((row.dna?.bloom !== undefined) === (v5 && row.type === 'Flowering'));
    check((row.flowerSource !== undefined) === (row.dna?.bloom !== undefined));
    if (terminal) {
      check((v5 || schema === 'osage.tree-library/3') && row.type === (row.species === 'fern' ? 'Fern' : 'Palm'));
    } else check(row.v3 === undefined);
    const profile = {...identity(row), species: row.species, dna: treeDNA(row.species, row.dna)};
    if (row.v3 !== undefined) profile.v3 = reference(row.v3);
    return profile;
  });
  const updated = pilot && profiles.some(p => isFrond(p.species));
  return {schema: updated ? 'osage.tree-library/3' : schema, attribution, profiles};
}
