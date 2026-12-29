// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {skeleton, stemBounds} from '../../../assets/procedural/trees/web/habit.mjs';
import {readLibrary} from './library.mjs';

// Compare generated geometry, excluding profile names, colour and seed.
// Keep one template per habit and one digest per profile, never a forest.
const {profiles} = readLibrary(JSON.parse(await readFile(process.argv[2], 'utf8')));
const seed = Number(process.argv[3] ?? 1253);
const hashes = new Set(), templates = new Map();
let axes = 0, knots = 0, slots = 0, peakSlots = 0, peakAxes = 0;
for (const {id, species, dna} of profiles) {
  const model = skeleton(species, seed, dna);
  const bounds = stemBounds(species, seed, dna);
  assert.equal(model.height, bounds.height, id);
  assert(model.height >= 2 && model.height <= 50, id);
  assert(Math.max(...model.stem.radii) * 2 * Math.PI <= bounds.circumference + 1e-10, id);
  if (!dna.growth && !templates.has(species)) {
    const source = skeleton(species, seed);
    templates.set(species, source.axes.map(a => [a.path, a.knot, a.count]));
  }
  const template = templates.get(species);
  if (!dna.growth) assert.equal(model.axes.length, template.length, id);
  const parents = new Map([['', model.stem]]);
  let countTree = 0, first = Infinity, primary = 0, top = 0;
  let length = model.stem.points.length;
  for (const [i, a] of model.axes.entries()) {
    const {path, knot, count} = a;
    if (!dna.growth) assert.deepEqual([path, knot, count], template[i], id);
    assert(!parents.has(path) && Number.isInteger(count) && count >= 0, id);
    const parent = parents.get(path.slice(0, path.lastIndexOf('/')));
    assert(parent && parent.points[knot] === a.points[0], id);
    if (parent === model.stem && !a.root) {
      first = Math.min(first, a.points[0].y);
      primary++;
    }
    parents.set(path, a);
    length += a.points.length;
    countTree += count;
  }
  const points = new Float32Array(4 * length);
  let n = 0;
  for (const a of parents.values()) {
    for (const [i, p] of a.points.entries()) {
      assert(Number.isFinite(p.x + p.y + p.z + a.radii[i]) && a.radii[i] > 0, id);
      top = Math.max(top, p.y);
      points[n++] = p.x;
      points[n++] = p.y;
      points[n++] = p.z;
      points[n++] = a.radii[i];
    }
  }
  assert.equal(n, points.length);
  assert(countTree > 0 && countTree <= 180000, id);
  slots += countTree;
  peakSlots = Math.max(peakSlots, countTree);
  peakAxes = Math.max(peakAxes, model.axes.length);
  if (dna.growth) {
    assert.equal(primary, dna.growth.branches, id);
    assert(Math.abs(first - dna.growth.height * dna.growth.start) < 1e-8, id);
    assert(Math.abs(top - dna.growth.height) < 1e-8, id);
  }
  const hash = createHash('sha256').update(points).digest('hex');
  assert(!hashes.has(hash), 'Duplicate skeleton at ' + id);
  hashes.add(hash);
  axes += model.axes.length;
  knots += length;
}
console.log(JSON.stringify({seed, profiles: profiles.length, uniqueGeometry: hashes.size, axes, knots,
  slots, peakSlots, peakAxes, templates: new Set(profiles.map(p => p.species)).size}));
