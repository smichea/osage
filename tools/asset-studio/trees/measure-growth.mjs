// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Matrix4, Vector3} from 'three';
import {skeleton} from '../../../assets/procedural/trees/web/habit.mjs';
import {tree} from '../../../assets/procedural/trees/web/tree.mjs';
import {readLibrary} from './library.mjs';
import {blank, draw, side} from './tree-mask.mjs';

// Adjacent profiles in the input are one comparison. Use the same
// source and seed for V2 by dropping only the new growth block.
const {profiles} = readLibrary(JSON.parse(await readFile(process.argv[2], 'utf8')));
assert(profiles.length % 2 === 0 && profiles.every(p => p.dna.growth));
const seed = Number(process.argv[3] ?? 1253);
const offset = seed === 1253 ? 0 : seed === 701 ? 30 : 17;
const angles = [offset, offset + 60, offset + 120];

function specimen({id, species, dna}, version) {
  const {growth, ...legacy} = dna;
  const patch = version === 3 ? dna : legacy;
  const {stem, axes} = skeleton(species, seed, patch);
  let top = 0;
  for (const a of [stem, ...axes]) for (const p of a.points) top = Math.max(top, p.y);
  if (version === 3) assert(Math.abs(growth.height - top) < 1e-8);
  const group = tree(species, seed, 0, [], 0, patch);
  const leaves = group.getObjectByName('foliage');
  const blade = leaves.geometry.attributes.position, m = new Matrix4(), v = new Vector3();
  let tip = 0;
  for (let i = 0; i < leaves.count; ++i) {
    leaves.getMatrixAt(i, m);
    for (let j = 0; j < blade.count; ++j) tip = Math.max(tip, v.fromBufferAttribute(blade, j).applyMatrix4(m).y);
  }
  for (const name of ['trunk', 'branches']) {
    const geo = group.getObjectByName(name).geometry;
    geo.computeBoundingBox();
    tip = Math.max(tip, geo.boundingBox.max.y);
  }
  const triangles = group.children.reduce((sum, o) => sum + o.geometry.index.count * (o.count ?? 1) / 3, 0);
  return {group, stats: {id, version, top, tip, triangles, axes: axes.length, leaves: leaves.count}};
}

// The CPU raster is 4x supersampled horizontally and vertically. A
// common frame preserves distances. The second frame removes stature.
function project(model, scale) {
  model.group.scale.setScalar(scale);
  model.group.updateMatrixWorld(true);
  return angles.map(angle => {
    const fine = blank(), bits = new Uint8Array(side * side / 128);
    for (const part of model.group.children) draw(part, angle, fine);
    for (let y = 0; y < side; y += 4) for (let x = 0; x < side; x += 4) {
      let area = 0;
      for (let j = y * side + x; j < (y + 4) * side; j += side)
        area += fine[j] + fine[j + 1] + fine[j + 2] + fine[j + 3];
      const i = y * side / 16 + x / 4;
      if (area >= 8) bits[i >> 3] |= 1 << (i % 8);
    }
    return bits;
  });
}

const count = Uint8Array.from({length: 256}, (_, n) => n.toString(2).split('1').length - 1);
function compare(a, b) {
  let union = 0, both = 0;
  for (let k = 0; k < angles.length; k++) for (let i = 0; i < a[k].length; i++) {
    union += count[a[k][i] | b[k][i]];
    both += count[a[k][i] & b[k][i]];
  }
  assert(union > 0);
  return both / union;
}

for (let i = 0; i < profiles.length; i += 2) {
  const pair = profiles.slice(i, i + 2);
  const models = [2, 3].flatMap(version => pair.map(p => specimen(p, version)));
  const scale = Math.min(.75, 12 / Math.max(...models.map(m => m.stats.top)));
  const result = {pair: i / 2 + 1, seed, angles, scale, trees: models.map(m => m.stats)};
  for (const key of ['world', 'equal']) {
    const masks = models.map(m => project(m, key === 'world' ? scale : 8 / m.stats.top));
    result[key] = {v2: compare(masks[0], masks[1]), v3: compare(masks[2], masks[3])};
    if (process.argv.includes('--masks'))
      result[key].masks = masks.map(views => Buffer.concat(views).toString('base64'));
  }
  console.log(JSON.stringify(result));
  for (const {group} of models) for (const m of group.children) {
    for (const map of Object.values(m.material)) if (map?.isTexture) map.dispose();
    m.geometry.dispose();
    m.material.dispose();
    m.dispose?.();
  }
}
