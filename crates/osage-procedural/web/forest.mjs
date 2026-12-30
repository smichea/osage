// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {Frustum, Matrix4, Sphere, Vector3} from 'three';
import {choices, derive} from './arbor.mjs';

// Large trees choose first. A grid makes candidate checks local. Field
// and elevation are supplied by the world. The returned order is always
// the input order, so atlas ordinals survive the placement sort.
export function plantForest(entries, {seed, halfWidth, halfDepth, spacing, field, elevation}) {
  if (!Array.isArray(entries) || !entries.length || entries.length > 20000 ||
      !Number.isInteger(seed) || ![halfWidth, halfDepth, spacing].every(v => v > 0 && Number.isFinite(v)))
    throw new RangeError('Invalid forest dimensions');
  const ids = new Set(), slots = new Array(entries.length), grid = new Map();
  const order = entries.map(({id, radius}, i) => {
    if (typeof id !== 'string' || !id || ids.has(id) || !(radius > 0 && Number.isFinite(radius)))
      throw new RangeError('Invalid tree identity or extent');
    ids.add(id);
    return i;
  }).sort((a,b) => entries[b].radius - entries[a].radius || a-b);
  const cell = Math.max(spacing * 2, Math.max(...entries.map(e => e.radius)));
  const key = (x, z) => x + '/' + z;
  for (const i of order) {
    const e = entries[i], rand = choices(derive(seed, i));
    let best = -Infinity, choice;
    for (let attempt = 0; attempt < 160; attempt++) {
      const x = rand(-halfWidth, halfWidth), z = rand(-halfDepth, halfDepth);
      const weight = field(x, z, e);
      if (!Number.isFinite(weight)) continue;
      const u = Math.floor(x/cell), v = Math.floor(z/cell);
      let clearance = 1.3;
      for (let a = u-2; a <= u+2 && clearance; a++) for (let b = v-2; b <= v+2; b++) {
        const neighbours = grid.get(key(a,b));
        if (!neighbours) continue;
        for (const other of neighbours) {
          const d = Math.hypot(other.position[0]-x, other.position[2]-z);
          if (d < spacing) { clearance = 0; break; }
          clearance = Math.min(clearance, d / (e.radius + other.radius));
        }
      }
      if (!clearance) continue;
      const score = Math.min(1, clearance) + weight + .025 * rand();
      if (score > best) {
        best = score;
        choice = {id: e.id, position: [x, elevation(x,z), z], radius: e.radius, index: i};
      }
      if (attempt >= 28 && best > 1) break;
    }
    if (!choice || !Number.isFinite(choice.position[1])) throw new RangeError('Insufficient ground for ' + e.id);
    choice.yaw = rand(0, 2 * Math.PI);
    const k = key(Math.floor(choice.position[0]/cell), Math.floor(choice.position[2]/cell));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(choice);
    slots[i] = choice;
  }
  return slots;
}

// A conservative sphere for culling. Project the larger of height
// and crown diameter, with a small incumbency bonus to limit churn.
export function forestPlan(entries, camera, {height, full, reduced, active = new Map(), focus = -1, projected}) {
  if (![full, reduced, height].every(x => Number.isInteger(x) && x >= 0) || !height)
    throw new RangeError('Invalid forest budget');
  if (projected && projected.length !== entries.length) throw new RangeError('Bad projection buffer');
  const clip = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const planes = new Frustum().setFromProjectionMatrix(clip);
  const scale = height * camera.projectionMatrix.elements[5] / 2;
  const centre = new Vector3(), sphere = new Sphere();
  const candidates = [], visible = [];
  for (let i = 0; i < entries.length; i++) {
    const {position, radius, height: h, bottom = 0} = entries[i];
    centre.fromArray(position);
    centre.y += h/2 + bottom;
    sphere.set(centre, Math.hypot(radius, h/2) * 1.12);
    if (!planes.intersectsSphere(sphere)) continue;
    visible.push(i);
    const depth = camera.isOrthographicCamera ? 1 : Math.max(.01, -centre.applyMatrix4(camera.matrixWorldInverse).z);
    const px = scale * Math.max(h, radius * 2) / depth;
    if (projected) projected[i] = px;
    const score = px * (active.has(i) ? 1.12 : 1);
    if (score >= 68 || focus === i) candidates.push({i, score: focus === i ? Infinity : score});
  }
  candidates.sort((a,b) => b.score - a.score || a.i - b.i);
  const target = new Map();
  let fine = 0, mid = 0;
  for (const {i, score} of candidates) {
    if (fine < full && score >= 165) { target.set(i, 0); fine++; }
    else if (mid < reduced) { target.set(i, 1); mid++; }
    if (fine === full && mid === reduced) break;
  }
  return {visible, target};
}

// One outstanding request. Keep the far representation until commit.
// The caller owns disposal. Stale results never replace a newer tree.
export function forestResidency(load, release) {
  const active = new Map();
  let wanted = new Map(), epoch = 0, pending, failure;
  function pump() {
    if (pending || failure) return;
    for (const [index, level] of wanted) {
      if (active.has(index)) continue;
      const version = epoch;
      pending = Promise.resolve().then(() => load(index, level)).then(value => {
        if (version === epoch && wanted.get(index) === level) active.set(index, {level, value});
        else release(value);
      }).catch(e => {
        if (version === epoch && wanted.get(index) === level) failure = e;
      }).finally(() => {
        pending = undefined;
        pump();
      });
      return;
    }
  }
  function reconcile(target) {
    wanted = new Map(target);
    for (const [i, record] of active) {
      if (wanted.get(i) === record.level) continue;
      active.delete(i);
      release(record.value);
    }
    pump();
  }
  function clear() {
    epoch++;
    failure = undefined;
    reconcile([]);
  }
  async function ready() {
    while (pending) await pending;
    if (failure) throw failure;
  }
  return {active, reconcile, clear, ready, get loading() { return !!pending; }, get error() { return failure; }};
}
