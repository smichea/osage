// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Fit a native V4 library to measured profiles of opaque projected
// area. Never load code from a data file. This command is offline only.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Matrix4, Mesh, Vector3} from 'three';
import {foliage, sweep} from '../../../crates/osage-procedural/web/arbor.mjs';
import {frondDNA, frondSkeleton} from '../../../assets/procedural/trees/web/fronds.mjs';
import {frondBlade, frondPlacement} from '../../../assets/procedural/trees/web/frond-blades.mjs';
import {blank, draw} from './tree-mask.mjs';
import {preserveSpread} from './frond-variants.mjs';
import {readLibrary} from './library.mjs';

const seed = 1253;
function distribution({rows, columns}) {
  function integral(values) {
    assert(values.length === 256);
    let sum = 0;
    return Array.from(values, v => {
      assert(Number.isSafeInteger(v) && v >= 0 && v <= 768);
      sum += v;
      return sum;
    });
  }
  const y = integral(rows), x = integral(columns), mass = y.at(-1);
  assert(mass > 0 && mass === x.at(-1));
  return {x, y, mass};
}

function error(a, b) {
  let total = 0;
  for (let i = 0; i < 256; i++) {
    total += Math.abs(a.y[i] / a.mass - b.y[i] / b.mass);
    total += .42 * Math.abs(a.x[i] / a.mass - b.x[i] / b.mass);
  }
  return total / 96 + .055 * Math.abs(Math.log(a.mass / b.mass));
}

// Use the light mesh builders without texture baking. Fit projected
// height to 96 pixels. One projected pixel contains 4 × 4 subsamples.
function measure(species, dna) {
  const model = frondSkeleton(species, seed, dna);
  const blade = frondBlade(species, seed, 0, dna.frond.density);
  const crown = foliage(model.axes, blade, 0, frondPlacement(model, 0));
  const parts = [new Mesh(sweep([model.stem], 0, () => {}, model.height)),
    new Mesh(sweep(model.axes, 0, () => {})), crown];
  const columns = new Uint16Array(256), rows = new Uint16Array(256);
  const matrix = new Matrix4(), v = new Vector3();
  let top = 0;
  for (const mesh of parts) {
    const pos = mesh.geometry.attributes.position;
    for (let i = 0; i < (mesh.count ?? 1); i++) {
      if (mesh.isInstancedMesh) mesh.getMatrixAt(i, matrix);
      for (let j = 0; j < pos.count; j++)
        top = Math.max(top, v.fromBufferAttribute(pos, j).applyMatrix4(matrix).y);
    }
  }
  for (const angle of [0, 60, 120]) {
    const raw = blank();
    for (const part of parts) {
      part.matrixWorld.makeScale(9 / top, 9 / top, 9 / top);
      draw(part, angle, raw);
    }
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
      let i = y * 4096 + x * 4, area = 0;
      for (let j = 0; j < 4; j++, i += 1024) area += raw[i] + raw[i+1] + raw[i+2] + raw[i+3];
      if (area >= 8) { rows[y]++; columns[x]++; }
    }
  }
  for (const part of parts) {
    part.geometry.dispose();
    part.material.dispose();
    part.dispose?.();
  }
  return distribution({rows, columns});
}

// A single symmetric step in each direction, then half-steps.
// Keep a small cost for leaving the initial artistic controls.
function fit({species, dna}, target) {
  const controls = [
    ['growth', 'start', .073, .48, .85],
    ['frond', 'spread', dna.frond.spread * .14, .12, .8],
    ['growth', 'droop', .15, 0, 1],
    ['growth', 'lift', .16, 0, 1.2],
    [null, 'leafScale', .18, .4, 2],
  ];
  const value = (d, group, key) => (group ? d[group] : d)[key];
  let best = dna, loss = error(target, measure(species, best));
  for (const weight of [1, .5]) for (const [group, key, step, lo, hi] of controls) {
    const centre = best;
    for (const sign of [-1, 1]) {
      const proposed = value(centre, group, key) + sign * weight * step;
      const x = Math.round(1e5 * Math.min(hi, Math.max(lo, proposed))) / 1e5;
      if (x === value(centre, group, key)) continue;
      const change = group ? {[group]: {...centre[group], [key]: x}} : {[key]: x};
      const trial = frondDNA(species, {...centre, ...change});
      let cost = error(target, measure(species, trial));
      for (const [g, k, size] of controls)
        cost += .0009 * ((value(trial, g, k) - value(dna, g, k)) / size) ** 2;
      if (cost < loss) { best = trial; loss = cost; }
    }
  }
  return best;
}

const input = async filename => JSON.parse(await readFile(filename, 'utf8'));
const library = readLibrary(await input(process.argv[2]));
const targets = await input(process.argv[3]);
assert.equal(library.schema, 'osage.tree-library/3');
const original = new Map();
let count = 0;
for (const profile of library.profiles) if (profile.dna.frond) {
  assert(Object.hasOwn(targets, profile.id), profile.id);
  original.set(profile.id, profile.dna.frond.spread);
  profile.dna = fit(profile, distribution(targets[profile.id]));
  if (++count % 10 === 0) console.error(count, 'terminal crowns fitted');
}
preserveSpread(library.profiles, original);
console.log(JSON.stringify(library));
