// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import assert from 'node:assert/strict';
import test from 'node:test';
import {provenance, readLibrary} from './library.mjs';
import {fittedDNA} from './presets.mjs';
import {readRecipe, wound} from './recipe.mjs';

const original = {schema: 'osage.tree/1', species: 'birch', seed: 1253, detail: 0,
  history: [wound], year: 7, view: 'trunk'};
const copy = obj => JSON.parse(JSON.stringify(obj));
const source = {id: 42, name: 'Test tree', botanicalName: 'Example', type: 'Broadleaf',
  shape: 'oak', leafSize: .18, barkType: 'smooth', leaf: '#487353',
  irregularity: .45, widths: [.9, 1, .77, .35, .1]};
const profile = {id: 'tg0042-base', sourceId: 42, form: 'base',
  dna: {species: source.name, height: 12, radius: .26, spread: .44, lift: .5, droop: .12,
    bend: .3, forks: 7, start: .27, branches: 16, twist: .32}};
const pilot = {schema: 'arboretum-pilot/1', program: 'ProcThreeTree/rules+grow@2.31.0',
  revisions: {treegen: 'c'.repeat(40)}, notices: {mit: 'test', treegen: 'test', tallo: 'test'},
  sources: [source], profiles: [profile]};

test('legacy recipes and edited profiles reproduce independent of the currently displayed version', () => {
  const v2 = {...original, schema: 'osage.tree/2', dna: fittedDNA('birch')};
  assert.deepEqual(copy(readRecipe(original)), original);
  assert.deepEqual(copy(readRecipe(copy(v2))), v2);
  assert.equal(fittedDNA('fir'), undefined);
  assert.equal(fittedDNA('willow'), undefined);
  for (const bad of [{...v2, dna: undefined}, {...original, dna: v2.dna}, {...original, species: 'unknown'},
    {...original, history: [{...wound, height: 1.1}]}, {...original, seed: -1}, {...v2, dna: {seed: 7}},
    {...v2, dna: {bark: 'constructor'}}, {...v2, origin: {id: 'bad'}}, {...v2, year: 50}]) {
    assert.throws(() => readRecipe(bad));
  }
});

test('pilot batch, single profile and native library agree, including attribution after an edit', () => {
  const library = readLibrary(pilot);
  const {sources, profiles, ...header} = pilot;
  assert.deepEqual(readLibrary({...header, source, profile}), library);
  assert.deepEqual(readLibrary(copy(library)), library);
  const native = library.profiles[0];
  assert.equal(native.species, 'oak');
  assert.equal(native.dna.bark, 'beech');
  assert.equal(native.dna.green, source.leaf);
  assert(native.dna.crown[1] > native.dna.crown[4]);
  assert.equal(library.schema, 'osage.tree-library/2');
  assert.equal(native.dna.growth.branches, 16);
  const edited = {...original, schema: 'osage.tree/3', species: native.species, dna: {...native.dna, girth: .6},
    origin: provenance(native, library.attribution)};
  assert.deepEqual(copy(readRecipe(copy(edited))), edited);
  assert.equal(edited.origin.attribution.revision, pilot.revisions.treegen);
  assert.throws(() => readRecipe({...edited, schema: 'osage.tree/2'}));
  assert.throws(() => readLibrary({...library, schema: 'osage.tree-library/1'}));
  const old = copy(library);
  old.schema = 'osage.tree-library/1';
  delete old.profiles[0].dna.growth;
  assert.deepEqual(readLibrary(old), old);
  assert.throws(() => readRecipe({...edited, dna: old.profiles[0].dna}));
  assert(!('seed' in native.dna));
  const noWidths = readLibrary({...header, source: {...source, widths: null}, profile});
  assert.equal(noWidths.profiles[0].dna.crown.length, 5);
});

test('import fails on an unsupported program, duplicate or unresolvable profile, or invalid controls', () => {
  const native = readLibrary(pilot);
  for (const bad of [{program: 'unknown'}, {profiles: []}, {profiles: [profile, profile]},
    {profiles: Array(2001).fill(profile)}, {sources: []}, {sources: [source, source]},
    {sources: [{...source, widths: [1, 2]}]}, {sources: [{...source, name: 'Other'}]},
    {profiles: [{...profile, dna: {...profile.dna, radius: NaN}}]}, {notices: {}}]) {
    assert.throws(() => readLibrary({...pilot, ...bad}));
  }
  assert.throws(() => readLibrary({...native, profiles: [{...native.profiles[0], dna: {secondary: 0}}]}));
});
