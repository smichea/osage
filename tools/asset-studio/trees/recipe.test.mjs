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

test('mixed catalogues and V4 recipes preserve the old control and reject inconsistent schemas', () => {
  const other = {...source, type: 'Palm', shape: 'pleated', barkType: 'ringed', density: 1.2};
  const row = {...profile, dna: {...profile.dna, lean: .08}};
  const data = {...pilot, sources: [other], profiles: [row]};
  const library = readLibrary(data), palm = library.profiles[0];
  assert.equal(library.schema, 'osage.tree-library/3');
  assert.equal(palm.species, 'fan');
  assert.equal(palm.dna.growth.branches, row.dna.branches);
  assert.equal(palm.dna.frond.spread, row.dna.spread);
  assert.equal(palm.v3.growth.start, row.dna.start);
  assert.deepEqual(readLibrary(copy(library)), library);
  const item = {...original, schema: 'osage.tree/4', species: palm.species, dna: palm.dna,
    origin: provenance(palm, library.attribution)};
  assert.deepEqual(copy(readRecipe(copy(item))), item);
  for (const bad of [{schema: 'osage.tree/3'}, {species: 'birch'}, {dna: palm.v3},
    {dna: {...palm.dna, growth: undefined}}, {dna: {...palm.dna, frond: undefined}}])
    assert.throws(() => readRecipe({...item, ...bad}));
  assert.throws(() => readLibrary({...library, schema: 'osage.tree-library/2'}));
  assert.throws(() => readLibrary({...library, profiles: [{...palm, type: 'Fern'}]}));
  assert.throws(() => readLibrary({...library, profiles: [{...palm, v3: palm.dna}]}));
  assert.throws(() => readLibrary({...data, sources: [{...other, shape: 'oak'}]}));
  const mixed = {...library, profiles: [palm, {...readLibrary(pilot).profiles[0], id: 'tg0045-base'}]};
  assert.deepEqual(readLibrary(copy(mixed)), mixed);
});

test('independent calibration cannot reverse the spread of two terminal variants', async () => {
  const {preserveSpread} = await import('./frond-variants.mjs');
  const {treeDNA} = await import('../../../assets/procedural/trees/web/habit.mjs');
  const d = treeDNA('fan');
  const entries = ['base', 'narrow', 'broad'].map((form, i) => ({
    id: 'tg0001-' + form, species: 'fan',
    dna: treeDNA('fan', {...d, frond: {...d.frond, spread: [.78, .79, .19][i]}}),
  }));
  const original = new Map(entries.map(({id}, i) => [id, [.6, .4, .8][i]]));
  preserveSpread(entries, original);
  const [base, narrow, broad] = entries.map(p => p.dna.frond.spread);
  assert(base - narrow >= .09999 && broad - base >= .09999 && broad <= .8);
});

test('flower import preserves identities and separates native heads from inferred forms', async () => {
  const {floweringLibrary} = await import('./flower-library.mjs');
  const woody = readLibrary(pilot);
  const old = {...woody, schema: 'osage.tree-library/3'};
  const tree = {...woody.profiles[0], type: 'Flowering'};
  old.profiles = [tree, {...woody.profiles[0], id: 'tg0045-base'}];
  const row = {...source, density: 1, traits: ['deciduous', 'pink'], tips: '#f48ccb', shape: 'bloom'};
  const desc = {revision: woody.attribution.revision, rows: [row]};
  const library = floweringLibrary(old, desc);
  const [cherry, other] = library.profiles;
  assert.equal(library.schema, 'osage.tree-library/4');
  assert.equal(cherry.flowerSource, 'inferred');
  assert.equal(cherry.dna.bloom.colour, row.tips);
  assert.deepEqual(other, old.profiles[1]);
  assert.deepEqual(readLibrary(copy(library)), library);
  const item = {...original, species: cherry.species, schema: 'osage.tree/5', dna: cherry.dna,
    view: 'flower', origin: provenance(cherry, library.attribution)};
  assert.deepEqual(copy(readRecipe(copy(item))), item);
  for (const bad of [{schema: 'osage.tree/3'}, {species: 'palm'}, {dna: other.dna},
    {dna: {...item.dna, growth: undefined}}, {dna: {...item.dna, bloom: {}}}])
    assert.throws(() => readRecipe({...item, ...bad}));
  assert.throws(() => readRecipe({...original, view: 'flower'}));
  assert.throws(() => readLibrary({...library, schema: 'osage.tree-library/3'}));
  assert.throws(() => readLibrary({...library, profiles: [{...cherry, flowerSource: undefined}]}));
  for (const bad of [{revision: 'a'.repeat(40)}, {rows: [row, row]}, {rows: []},
    {rows: [{...row, name: 'Another tree'}]}]) assert.throws(() => floweringLibrary(old, {...desc, ...bad}));
  const known = {...row, head: {kind: 'bell', colour: '#856adc', pose: 'up', per: 1, size: 2},
    calendar: {day: 162, fall: '#e1c278'}};
  const {profiles: [bell]} = floweringLibrary(old, {...desc, rows: [known]});
  assert.equal(bell.flowerSource, 'described');
  assert.equal(bell.dna.bloom.form, 'bell');
  assert.equal(bell.dna.bloom.peak, 'summer');
  assert.equal(bell.dna.bloom.autumn, known.calendar.fall);
});

test('life controls follow profile ids and calendar evidence across reorderings and schema checks',async()=>{
  const {lifeLibrary}=await import('./life-library.mjs');
  const old=readLibrary(pilot);
  old.schema='osage.tree-library/4';
  old.profiles.push({...old.profiles[0],id:'tg0042-broad'});
  const traits={...pilot,sources:[{...source,traits:['evergreen','irregular']}]};
  const next=lifeLibrary(old,traits);
  const [a,b]=next.profiles;
  assert.equal(next.schema,'osage.tree-library/5');
  assert.deepEqual(readLibrary(copy(next)),next);
  assert.deepEqual(lifeLibrary({...old,profiles:old.profiles.toReversed()},traits).profiles,[b,a]);
  assert.equal(a.cycleSource,'described');
  assert.equal(a.dna.life.habit,'evergreen');
  assert.notDeepEqual(a.dna.life,b.dna.life);
  const item={...original,schema:'osage.tree/6',species:a.species,dna:a.dna,origin:provenance(a,next.attribution)};
  assert.deepEqual(readRecipe(copy(item)),item);
  for (const bad of [{schema:'osage.tree/3'},{dna:old.profiles[0].dna},{view:'flower'}])
    assert.throws(()=>readRecipe({...item,...bad}));
  assert.throws(()=>readLibrary({...next,schema:old.schema}));
  assert.throws(()=>readLibrary({...next,profiles:[{...a,cycleSource:undefined}]}));
  for (const bad of [{sources:[]},{sources:[source,source]},{revisions:{}},
    {sources:[{...source,name:'Wrong name',traits:[]}]}])
    assert.throws(()=>lifeLibrary(old,{...traits,...bad}));
  const other=lifeLibrary(old,{...pilot,sources:[{...source,traits:[]}]});
  assert.equal(other.profiles[0].cycleSource,'inferred');
  assert.equal(other.profiles[0].dna.life.habit,'semi');
});
