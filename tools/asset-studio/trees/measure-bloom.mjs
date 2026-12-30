// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {tree} from '../../../assets/procedural/trees/web/tree.mjs';
import {maxHeads, seasons} from '../../../assets/procedural/trees/web/bloom.mjs';
import {readLibrary} from './library.mjs';

// Stream one row at a time. Optional start and stride split large runs
// by flowering-profile ordinal without changing the model seed.
const [oldPath, newPath, seedArg = '1253', start = '0', stride = '1'] = process.argv.slice(2);
const seed = Number(seedArg);
assert(Number.isInteger(+start) && +start >= 0 && Number.isInteger(+stride) && +stride > +start);
const load = async path => readLibrary(JSON.parse(await readFile(path, 'utf8')));
const before = await load(oldPath), after = await load(newPath);
assert.equal(before.profiles.length, after.profiles.length);
assert.deepEqual(before.attribution, after.attribution);
const tris = root => root.children.reduce((sum, m) => sum + m.geometry.index.count * m.count / 3, 0);
const build = (species, dna) => tree(species, seed, 0, [], 0, dna);
const crown = root => root.getObjectByName('foliage');
let index = 0;
for (const [i, p] of after.profiles.entries()) {
  const prior = before.profiles[i];
  if (prior.type !== 'Flowering') {
    assert.deepEqual(p, prior);
    continue;
  }
  const {dna, flowerSource, ...identity} = p;
  const {bloom, ...woody} = dna;
  assert.deepEqual({...identity, dna: woody}, prior);
  if (index++ % +stride !== +start) continue;
  const baseline = build(p.species, woody);
  const measures = {};
  for (const season of seasons) {
    const group = build(p.species, {...dna, bloom: {...bloom, season}});
    for (const name of ['trunk', 'branches']) {
      const a = baseline.getObjectByName(name).geometry, b = group.getObjectByName(name).geometry;
      assert.deepEqual(b.attributes.position.array, a.attributes.position.array);
      assert.deepEqual(b.index.array, a.index.array);
    }
    const flowers = group.getObjectByName('flowers'), heads = flowers?.count ?? 0;
    assert.equal(heads > 0, season === bloom.peak);
    assert(heads <= maxHeads && group.children.length <= 4);
    const leaves = crown(group).count;
    assert.equal(leaves === 0, season === 'winter' && bloom.habit === 'deciduous');
    assert(leaves <= crown(baseline).count);
    if (flowers) {
      assert(flowers.instanceMatrix.array.every(Number.isFinite));
      assert(flowers.instanceColor.array.every(x => x >= 0 && x <= 1));
      assert(flowers.geometry.attributes.position.array.every(Number.isFinite));
    }
    measures[season] = {heads, leaves, triangles: tris(group)};
  }
  console.log(JSON.stringify({id: p.id, seed, form: bloom.form, peak: bloom.peak, source: flowerSource,
    habit: bloom.habit, v4: tris(baseline), ...measures}));
}
