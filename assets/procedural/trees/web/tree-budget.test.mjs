// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {OrthographicCamera, PerspectiveCamera} from 'three';
import {planTreeCell, treeLevel} from './tree.mjs';

const birch = {id: 'birch', species: 'birch', seed: 1253, position: [0, 0, 0]};
const ample = {width: 1024, height: 512, maxBytes: 64 * 1024 ** 2};

function eye(distance, zoom = 1, ortho = false) {
  const camera = ortho ? new OrthographicCamera(-64, 64, 32, -32, .1, 500)
    : new PerspectiveCamera(60, 2, .1, 500);
  camera.position.set(0, 5, distance);
  camera.zoom = zoom;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return camera;
}

test('screen density follows zoom and drawing buffer size, with depth only in perspective', () => {
  const mip = (camera, limits = ample) => planTreeCell([birch], camera, limits).levels[0].textureMip;
  const far = mip(eye(60)), zoomed = mip(eye(60, 4));
  assert.equal(far, 3);
  assert(mip(eye(12)) < far);
  assert(zoomed < far);
  assert.equal(mip(eye(60), {...ample, width: 4096, height: 2048}), zoomed);
  const parallel = mip(eye(12, 1, true));
  assert.equal(mip(eye(180, 1, true)), parallel);
  assert(mip(eye(180, 8, true)) < parallel);
});

test('a near-plane intersection asks for full detail and an offscreen stem keeps its base', () => {
  const camera = eye(.5);
  const outside = {...birch, id: 'outside', position: [50, 0, 0]};
  const levels = () => planTreeCell([birch, outside], camera, ample).levels.map(l => l.textureMip);
  assert.deepEqual(levels(), [0, 3]);
  // The world matrix should follow the latest pose even before the first draw.
  camera.position.x = 50;
  assert.deepEqual(levels(), [3, 0]);
});

test('a cell admits all trees together and breaks a single affordable promotion tie by id', () => {
  const camera = eye(12);
  const entries = [{...birch, id: 'b'}, {...birch, id: 'a'}];
  const plan = caps => planTreeCell(entries, camera, {...ample, ...caps});
  const {minimumBytes, minimumSize} = plan({});
  for (const caps of [{maxBytes: minimumBytes - 1}, {maxTextureSize: minimumSize - 1}]) {
    const result = plan(caps);
    assert.equal(result.ok, false);
    assert.deepEqual(result.levels, []);
    assert.deepEqual([result.bytes, result.baseBytes], [0, 0]);
    assert.deepEqual([result.minimumBytes, result.minimumSize], [minimumBytes, minimumSize]);
  }
  const floor = plan({maxBytes: minimumBytes, maxTextureSize: minimumSize});
  assert(floor.ok);
  assert.equal(floor.bytes, minimumBytes);
  assert.deepEqual(floor.levels.map(l => l.textureMip), [3, 3]);
  // The next larger chart dimension can be odd. Allow its extra row.
  const pair = plan({maxTextureSize: 2 * minimumSize + 1});
  assert.deepEqual(pair.levels.map(l => l.textureMip), [2, 2]);
  const maxBytes = (minimumBytes + pair.bytes) / 2;
  const chosen = plan({maxBytes});
  assert.equal(chosen.bytes, maxBytes);
  assert.deepEqual(chosen.levels.map(l => [l.id, l.textureMip]), [['a', 2], ['b', 3]]);
  assert.deepEqual(chosen, planTreeCell(entries.toReversed(), camera, {...ample, maxBytes}));
});

test('the six generated maps of a wounded birch match both base and full allocation costs', () => {
  const plan = planTreeCell([birch], eye(24), ample);
  const {textureMip} = plan.levels[0];
  assert(textureMip > 0 && textureMip < 3);
  const band = {distance: 20, share: .15, minRadius: .01, textureMip};
  const wound = {kind: 'wound', id: 1, turn: 0, height: 1.8, width: .16, length: .43, year: 1};
  const tree = treeLevel(birch.species, birch.seed, band, [wound], 2);
  let base = 0, bytes = 0;
  for (const name of ['trunk', 'branches']) {
    const {material} = tree.getObjectByName(name);
    for (const map of [material.map, material.normalMap, material.roughnessMap]) {
      assert(map.generateMipmaps);
      const {width, height, data} = map.image;
      base += data.byteLength;
      for (let k = 0; k <= Math.floor(Math.log2(Math.max(width, height))); k++)
        bytes += 4 * Math.max(1, width >> k) * Math.max(1, height >> k);
    }
  }
  assert.equal(plan.baseBytes, base);
  assert.equal(plan.bytes, bytes);
});

test('invalid addresses, poses and viewport constraints are rejected before planning', () => {
  const camera = eye(24);
  const invalid = (entries, limits = {}) =>
    assert.throws(() => planTreeCell(entries, camera, {...ample, ...limits}), RangeError);
  invalid([birch, birch]);
  for (const patch of [{id: ''}, {id: 1}, {species: 'unknown'}, {seed: -1}, {seed: .5},
    {position: [0, 0]}, {position: [0, NaN, 0]}, {position: [0, 0, Infinity]}])
    invalid([{...birch, ...patch}]);
  for (const limits of [{width: 0}, {height: NaN}, {maxBytes: -1}, {maxTextureSize: 0}])
    invalid([birch], limits);
});
