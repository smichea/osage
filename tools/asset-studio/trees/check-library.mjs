// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {skeleton} from '../../../assets/procedural/trees/web/habit.mjs';
import {readLibrary} from './library.mjs';

// Compare generated geometry, excluding profile names, colour and seed.
// Keep one template per habit and one digest per profile, never a forest.
const {profiles} = readLibrary(JSON.parse(await readFile(process.argv[2], 'utf8')));
const seed = Number(process.argv[3] ?? 1253);
const hashes = new Set(), templates = new Map();
let axes = 0, knots = 0, slots = 0;
for (const {id, species, dna} of profiles) {
  const model = skeleton(species, seed, dna);
  if (!templates.has(species)) {
    const source = skeleton(species, seed);
    templates.set(species, source.axes.map(a => [a.path, a.knot, a.count]));
  }
  const template = templates.get(species);
  assert.equal(model.axes.length, template.length, id);
  const parents = new Map([['', model.stem]]);
  let length = model.stem.points.length;
  for (const [i, a] of model.axes.entries()) {
    const [path, knot, count] = template[i];
    assert(a.path === path && a.knot === knot && a.count === count, id);
    const parent = parents.get(path.slice(0, path.lastIndexOf('/')));
    assert(parent && parent.points[knot] === a.points[0], id);
    parents.set(path, a);
    length += a.points.length;
    slots += count;
  }
  const points = new Float32Array(4 * length);
  let n = 0;
  for (const a of parents.values()) {
    for (const [i, p] of a.points.entries()) {
      assert(Number.isFinite(p.x + p.y + p.z + a.radii[i]) && a.radii[i] > 0, id);
      points[n++] = p.x;
      points[n++] = p.y;
      points[n++] = p.z;
      points[n++] = a.radii[i];
    }
  }
  assert.equal(n, points.length);
  const hash = createHash('sha256').update(points).digest('hex');
  assert(!hashes.has(hash), 'Duplicate skeleton at ' + id);
  hashes.add(hash);
  axes += model.axes.length;
  knots += length;
}
console.log(JSON.stringify({seed, profiles: profiles.length, uniqueGeometry: hashes.size, axes, knots,
  slots, templates: templates.size}));
