// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {prepareReflection, reflectionDetail} from './reflection-detail.mjs';

const target = {width: 200, height: 200};
const camera = new T.PerspectiveCamera(90, 1, .1, 200);
camera.updateMatrixWorld();

function fixture() {
  const shape = new T.PlaneGeometry(1, 1);
  const a = new T.Mesh(shape, new T.MeshStandardMaterial());
  const b = new T.Mesh(shape, a.material);
  a.position.y = b.position.y = 1;
  a.position.z = -50;
  b.position.z = -8;
  a.updateMatrixWorld();
  b.updateMatrixWorld();
  const detail = reflectionDetail(shape, [a, b], new Uint16Array([0, 2, 1]), .1);
  return {a, b, shape, detail};
}

test('the reflected camera controls each placement and only borrows the main attributes', () => {
  const {a, b, shape, detail} = fixture();
  let coarse, disposed = 0;
  shape.addEventListener('dispose', () => assert.fail('source disposed'));
  const returned = detail.draw(camera, target, 0, () => {
    coarse = a.geometry;
    assert.notEqual(coarse, shape);
    assert.equal(coarse.attributes.position, shape.attributes.position);
    assert.equal(coarse.index.count, 3);
    assert.equal(b.geometry, shape);
    coarse.addEventListener('dispose', () => disposed++);
    return 17;
  });
  assert.equal(returned, 17);
  assert.equal(a.geometry, shape);
  detail.draw(camera, target, -50, () => assert.equal(a.geometry, shape));
  detail.draw(camera, {width: 400, height: 400}, 0, () => assert.equal(a.geometry, shape));
  detail.draw(camera, target, 0, () => assert.equal(a.geometry, coarse));
  detail.dispose();
  detail.dispose();
  assert.equal(disposed, 1);
  assert.deepEqual(coarse.attributes, {});
  detail.draw(camera, target, 0, () => assert.equal(a.geometry, shape));
});

test('each eye keeps the selected mesh in the band and restores it on a failed render', () => {
  const {a, b, shape, detail} = fixture();
  detail.draw(camera, target, 0, () => {});
  for (const mesh of [a, b]) {
    mesh.position.z = -38;
    mesh.updateMatrixWorld();
  }
  assert.throws(() => detail.draw(camera, target, 0, () => {
    assert.notEqual(a.geometry, shape);
    assert.equal(b.geometry, shape);
    throw Error('mirror failed');
  }), /mirror failed/);
  assert.equal(a.geometry, shape);
  assert.equal(b.geometry, shape);
  a.position.z = -.5;
  a.updateMatrixWorld();
  detail.draw(camera, target, 0, () => assert.equal(a.geometry, shape));
  detail.dispose();
});

test('a water cut resets the retention band, including tilted and flipped boxes', () => {
  const {a, shape, detail} = fixture();
  function drawAt(y, z, full) {
    a.position.set(0, y, z);
    a.updateMatrixWorld();
    detail.draw(camera, target, 0, () => assert.equal(a.geometry === shape, full));
    assert.equal(a.geometry, shape);
  }
  // The sphere extends below the water while the box is still clear.
  drawAt(.51, -50, false);
  drawAt(.5, -50, true);
  drawAt(1, -38, true);
  drawAt(1, -50, false);
  a.rotation.z = Math.PI / 2;
  a.scale.x = -2;
  drawAt(.99, -110, true);
  drawAt(1.01, -110, false);
  detail.dispose();
});

test('only a whole range may use the proxy and retain it between thresholds', () => {
  const {a, shape, detail} = fixture();
  function draw(z, coarse) {
    a.position.z = z;
    a.updateMatrixWorld();
    const reflected = detail.draw(camera, target, 0, () => a.geometry);
    assert.equal(reflected !== shape, coarse);
    assert.equal(a.geometry, shape);
  }
  // The estimate at -38 lies between the entry and retention thresholds.
  for (const [start, count] of [[0, 3], [3, Infinity], [0, 0]]) {
    draw(-50, true);
    draw(-38, true);
    shape.setDrawRange(start, count);
    draw(-38, false);
    assert.deepEqual(shape.drawRange, {start, count});
    shape.setDrawRange(0, shape.index.count);
    draw(-38, false);
  }
  draw(-50, true);
  a.material.transparent = true;
  draw(-50, false);
  a.material.transparent = false;
  draw(-38, false);
  draw(-50, true);
  detail.dispose();
});

test('a shallow ridge must survive a horizontal clip despite subpixel displacement', () => {
  const shape = new T.BufferGeometry();
  shape.setAttribute('position', new T.Float32BufferAttribute([
    -4,-.01,-4, 0,.09,-4, 4,-.01,-4, -4,-.01,4, 0,.09,4, 4,-.01,4,
  ], 3));
  shape.setIndex([0,3,1,1,3,4,1,4,2,2,4,5]);
  const mesh = new T.Mesh(shape, new T.MeshStandardMaterial({side:T.DoubleSide}));
  mesh.position.z = -60;
  mesh.updateMatrixWorld();
  // The coarse triangles omit both vertices above zero.
  const detail = reflectionDetail(shape,[mesh],new Uint16Array([0,3,2,2,3,5]),.1);
  detail.draw(camera, target, 0, () => assert.equal(mesh.geometry, shape));
  detail.draw(camera, target, -.02, () => assert.notEqual(mesh.geometry, shape));
  detail.dispose();
});

test('hidden, replaced and transparent sources remain under their owners', () => {
  const {a, b, shape, detail} = fixture();
  const draw = check => detail.draw(camera, target, 0, check);
  a.visible = false;
  draw(() => assert.equal(a.geometry, shape));
  a.visible = true;
  a.material.transparent = true;
  draw(() => assert.equal(a.geometry, shape));
  a.material.transparent = false;
  const replacement = a.geometry = new T.BoxGeometry();
  draw(() => assert.equal(a.geometry, replacement));
  assert.equal(a.geometry, replacement);
  assert.throws(() => reflectionDetail(shape, [b], new Uint16Array([0, 2, 4]), .01), RangeError);
  assert.throws(() => reflectionDetail(shape, [b], new Uint16Array([0, 2, 1]), NaN), RangeError);
  detail.dispose();
});

test('abort terminates preparation without detaching the source or installing a late result', async t => {
  const shape = new T.SphereGeometry(3, 64, 32);
  shape.setAttribute('color', shape.attributes.normal.clone());
  const mesh = new T.Mesh(shape, new T.MeshStandardMaterial());
  const saved = globalThis.Worker;
  let active;
  globalThis.Worker = class {
    postMessage(data) { active = this; this.input = data; }
    terminate() { this.stopped = true; }
  };
  t.after(() => {
    if (saved) globalThis.Worker = saved;
    else delete globalThis.Worker;
  });
  const control = new AbortController();
  const pending = prepareReflection(shape, [mesh], control.signal);
  assert.equal(active.input.positions, shape.attributes.position.array);
  control.abort();
  assert.equal(active.stopped, true);
  assert.equal(await pending, null);
  active.onmessage({data: {indices: new Uint16Array([0, 1, 2]), error: 1}});
  assert.equal(mesh.geometry, shape);
  assert(shape.index.array.byteLength > 0);
  const fresh = new AbortController();
  const fallback = prepareReflection(shape, [mesh], fresh.signal);
  active.onerror();
  assert.equal(await fallback, null);
  assert.equal(active.stopped, true);
  const ready = prepareReflection(shape, [mesh], fresh.signal);
  shape.setDrawRange(0, 3);
  active.onmessage({data: {indices: new Uint16Array([0, 1, 2]), error: .001}});
  const detail = await ready;
  mesh.position.y = 4;
  mesh.position.z = -100;
  mesh.updateMatrixWorld();
  detail.draw(camera, target, 0, () => assert(mesh.geometry === shape));
  shape.setDrawRange(0, Infinity);
  detail.draw(camera, target, 0, () => assert.notEqual(mesh.geometry, shape));
  fresh.abort();
  detail.draw(camera, target, 0, () => assert.equal(mesh.geometry, shape));
});

test('hashed masks and transmissive surfaces keep full detail even without transparent', () => {
  const {a, shape, detail} = fixture();
  for (const [material, eligible] of [
    [new T.MeshPhysicalMaterial(), true],
    [new T.MeshPhysicalMaterial({transmission: .5}), false],
    [new T.MeshStandardMaterial({alphaHash: true, opacity: .5}), false],
  ]) {
    assert.equal(material.transparent, false);
    a.material = material;
    detail.draw(camera, target, 0, () => assert.equal(a.geometry !== shape, eligible));
    assert.equal(a.geometry, shape);
  }
  detail.dispose();
});

test('a failed reflection returns borrowed meshes without undoing an owner replacement', () => {
  const {a, b, shape, detail} = fixture();
  b.position.z = -50;
  b.updateMatrixWorld();
  const replacement = new T.BoxGeometry();
  assert.throws(() => detail.draw(camera, target, 0, () => {
    assert.notEqual(a.geometry, shape);
    assert.notEqual(b.geometry, shape);
    a.geometry = replacement;
    throw Error('mirror failed');
  }), /mirror failed/);
  assert.equal(a.geometry === replacement, true);
  assert.equal(b.geometry, shape);
  detail.draw(camera, target, 0, () => {
    assert.equal(a.geometry, replacement);
    assert.notEqual(b.geometry, shape);
  });
  assert.equal(b.geometry, shape);
  detail.dispose();
});
