// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {MeshoptSimplifier} from 'meshoptimizer';
import * as T from 'three';
import {indexedPrefix, replaceIndexedTail} from './indexed-replacement.mjs';

function part(ids, points, extra = false) {
  const mesh = new T.BufferGeometry();
  mesh.setIndex(ids);
  mesh.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  mesh.setAttribute('color', new T.Uint8BufferAttribute(
    Array.from({length: points.length/3*4}, (_, i) => (51*i+17)%256), 4, true));
  if (extra) mesh.setAttribute('layer', new T.Uint8BufferAttribute([1,2,3,4], 1));
  return mesh;
}

const base = () => part([2,0,3, 0,1,2], [1,0,0, 0,720,0, 0,0,0, 0,0,1]);
const cards = () => part([3,2,0, 0,1,3], [0,0,0, 2,0,0, 0,1,0, 0,1,0], true);

test('ordered compaction matches meshoptimizer with separate input indices and seams', async () => {
  await MeshoptSimplifier.ready;
  const a = base(), b = cards(), original = [a.toJSON(), b.toJSON()];
  const expected = new Uint32Array([2,0,3, 7,6,4, 4,5,7]);
  const [map, count] = MeshoptSimplifier.compactMesh(expected);
  const out = replaceIndexedTail(a, 3, b);
  assert.deepEqual([...out.index.array], [...expected]);
  assert.equal(out.attributes.position.count, count);
  assert.equal(count, 7);
  assert.equal(out.attributes.color.normalized, true);
  assert(out.index.array instanceof Uint16Array);
  for (const [g, offset] of [[a,0], [b,4]]) {
    for (let i=0; i<4; i++) {
      if (map[i+offset] === 0xffffffff) continue;
      for (const [key, dst] of Object.entries(out.attributes)) {
        const src = g.attributes[key], j = map[i+offset];
        for (let k=0; k<dst.itemSize; k++)
          assert.equal(dst.array[j*dst.itemSize+k], src?.array[i*dst.itemSize+k] ?? 0);
      }
    }
  }
  assert.deepEqual(out.boundingBox.max.toArray(), [2,1,1]);
  assert(out.boundingSphere.radius < 2);
  out.index.array.fill(0);
  out.attributes.color.array.fill(0);
  out.dispose();
  assert.deepEqual([a.toJSON(), b.toJSON()], original);
});

test('reject partial draws, incompatible streams, invalid triangles and dynamic layouts', () => {
  for (const keep of [-3,2,6,Infinity]) assert.equal(replaceIndexedTail(base(), keep, cards()), null);
  for (const change of [
    g => g.deleteAttribute('color'), g => g.setDrawRange(0,3),
    g => g.addGroup(0,6), g => g.index.setX(4,4),
    g => { g.attributes.color.normalized = false; },
    g => { g.attributes.color.array = null; },
    g => { g.attributes.layer.array = null; },
    g => { g.attributes.position.array = new Float32Array(); },
    g => { g.index.array = new Uint16Array(); },
    g => { g.morphAttributes.position = [g.attributes.position]; },
    g => g.setAttribute('layer', new T.InstancedBufferAttribute(new Uint8Array(4),1)),
  ]) {
    const b = cards();
    change(b);
    assert.equal(replaceIndexedTail(base(), 3, b), null);
  }
  assert.deepEqual([...replaceIndexedTail(base(), 0, cards()).index.array], [0,1,2,2,3,0]);
});

test('choose index width from the retained vertices, keeping primitive restart reserved', () => {
  for (const n of [65532,65535]) {
    const mesh = part(Array.from({length:n}, (_, i) => i), new Float32Array(3*n));
    const out = replaceIndexedTail(base(), 3, mesh);
    assert.equal(out.index.array.BYTES_PER_ELEMENT, n===65532 ? 2 : 4);
    assert.equal(out.index.array.at(-1), n+2);
  }
});

test('a generated tail reserves enough space before the first prefix write', () => {
  const source = base(), prefix = indexedPrefix(source, 3);
  assert.equal(prefix.vertexCount, 3);
  for (const n of [-1, 1, 6, 1.5]) assert.equal(indexedPrefix(source, n), null);
  const invalid = base();
  invalid.index.setX(0, 4);
  assert.equal(indexedPrefix(invalid, 3), null);
  assert.equal(prefix.writeTo(source), false);
  for (const change of [
    g => g.deleteAttribute('color'),
    g => {g.attributes.position.array = source.attributes.position.array.subarray();},
    g => {g.index.array = source.index.array.subarray();},
    g => {g.setAttribute('copy',g.attributes.position);},
    g => {g.attributes.color.normalized = false;},
    g => g.setIndex([1, 2, 3]),
  ]) {
    const g = cards();
    change(g);
    const snapshot = g.toJSON();
    assert.equal(prefix.writeTo(g), false);
    assert.deepEqual(g.toJSON(), snapshot);
  }
  const target = cards();
  assert(prefix.writeTo(target));
  assert.deepEqual([...target.index.array], [0,1,2,0,1,3]);
  assert.deepEqual([...target.attributes.layer.array], [0,0,0,4]);
});
