// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import assert from 'node:assert/strict';
import {Box3, Matrix4, Vector3} from 'three';
import {tree} from '../../../assets/procedural/trees/web/tree.mjs';
import {skeleton} from '../../../assets/procedural/trees/web/habit.mjs';
import {blank, draw, pitch, side} from './tree-mask.mjs';
import {fittedDNA} from './presets.mjs';

// Exact transformed fine blade vertices in metres, avoiding the extra
// corners of per-instance boxes. Bin each vertex by its own elevation.
function canopy(group) {
  const mesh = group.getObjectByName('foliage'), position = mesh.geometry.attributes.position;
  const box = new Box3(), layers = Array.from({length: 5}, () => new Box3());
  const m = new Matrix4(), v = new Vector3();
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m);
      for (let j = 0; j < position.count; j++) {
        v.fromBufferAttribute(position, j).applyMatrix4(m);
        if (!pass) box.expandByPoint(v);
        else layers[Math.min(4, Math.floor(5 * (v.y - box.min.y) / (box.max.y - box.min.y)))].expandByPoint(v);
      }
    }
  }
  const radius = b => (b.max.x - b.min.x + b.max.z - b.min.z) / 4;
  const crown = radius(box);
  for (const name of ['trunk', 'branches']) {
    const g = group.getObjectByName(name).geometry;
    g.computeBoundingBox();
    box.union(g.boundingBox);
  }
  assert(layers.every(b => !b.isEmpty()));
  return {height: box.max.y, crown, bands: layers.map(radius), leaves: mesh.count};
}

// Same CPU raster and frame as measure-lod. Count holes between the
// leftmost and rightmost covered sample of each occupied foliage row.
function projection(group, degrees) {
  const mask = draw(group.getObjectByName('foliage'), degrees, blank());
  let area = 0, span = 0;
  for (let row = 0; row < side; ++row) {
    const strip = mask.subarray(row * side, (row + 1) * side);
    const first = strip.indexOf(1);
    if (first < 0) continue;
    const last = strip.lastIndexOf(1);
    span += last - first + 1;
    for (let i = first; i <= last; i++) area += strip[i];
  }
  return {degrees, areaM2: area / pitch ** 2, gaps: 1 - area / span};
}

function measure(species, seed, dna) {
  const fine = tree(species, seed, 1, [], 0, dna);
  const triangles = fine.children.reduce((sum, m) => sum + m.geometry.index.count * (m.count ?? 1) / 3, 0);
  const {axes} = skeleton(species, seed, dna);
  const light = tree(species, seed, 0, [], 0, dna);
  return {...canopy(fine), triangles, axes: axes.length, knots: axes.reduce((n, a) => n + a.points.length, 0),
    lightViews: [30, 90, 150].map(angle => projection(light, angle))};
}

const seeds = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [1253];
for (const seed of seeds) for (const species of ['oak', 'birch', 'beech']) {
  const original = measure(species, seed);
  const dna = fittedDNA(species);
  const fixed = measure(species, seed, {...dna, leafScale: 1});
  const fitted = measure(species, seed, dna);
  for (const key of ['leaves', 'axes', 'knots']) {
    assert.equal(original[key], fitted[key]);
    assert.equal(original[key], fixed[key]);
  }
  console.log(JSON.stringify({species, seed, original, fixed, fitted}));
}
