// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {basename, dirname, join} from 'node:path';
import * as THREE from 'three';
import {loadCitySkyline} from './city-skyline.mjs';

const [root, sky, path, mode] = process.argv.slice(2);
const header = JSON.parse(await readFile(path));
const material = new THREE.MeshBasicMaterial(), terrainMaterial = new THREE.MeshStandardMaterial();
let corrupt;
const reads = [];
const full = [-3000,-3000,3000,3000];
const first = mode === 'small' ? [.05,79.4,.1,79.5] : full;
const read = name => readFile(join(dirname(path), name));
const options = {
  footprint:basename(root,'.json'), skyline:basename(sky,'.json'), terrain:basename(path,'.json'),
  readBoundary:read, readSkyline:read, material, terrainMaterial, windowXZ:first,
  async readTerrain(name) {
    const bytes = await read(name);
    if (name.endsWith('.z')) reads.push(name);
    if (name === corrupt) bytes[0] ^= 1;
    return bytes;
  }
};
await assert.rejects(loadCitySkyline(options), /unapproved terrain/);
for (const incompatible of [
  {...header, source:{...header.source, visit:'different-visit'}},
  {...header, origin_en_m:[0,0]},
  {...header, format:'osage.paris.terrain/1'}
]) {
  const bytes = Buffer.from(JSON.stringify(incompatible));
  const terrain = createHash('sha256').update(bytes).digest('hex');
  await assert.rejects(loadCitySkyline({...options, allowFixture:true, terrain,
    readTerrain: async () => bytes}), /incompatible terrain/);
}
assert.equal(reads.length, 0);
const view = await loadCitySkyline({...options,allowFixture:true});
const tiles = () => view.group.children.filter(m => m.userData.terrainTile);
const buildings = () => view.group.children.filter(m => m.userData.buildings);
assert.equal(view.terrainSource.data_kind, 'georeferenced-fixture');
if (mode === 'small') {
  assert.equal(tiles().length, 1);
  assert.equal(buildings().length, 0);
  assert.equal(reads.length, 1);
  const old = tiles()[0];
  const snapshot = view.snapshot();
  corrupt = header.pages.at(-1).sha256+'.z';
  await assert.rejects(view.update(full), /digest/);
  assert.equal(view.snapshot().buffers, snapshot.buffers);
  assert.deepEqual(view.group.children, [old]);
  corrupt = undefined;
  await view.update(full);
  assert.ok(tiles().includes(old));
  assert.equal(buildings().length, 1);
}
assert.equal(tiles().length, header.pages.length);
const warm = view.snapshot().buffers;
const unique = new Map(), positions = [], indices = [], normals = [], splitNormals = [];
let shared = 0;
for (const mesh of tiles()) {
  assert.equal(mesh.material, terrainMaterial);
  const {position, normal} = mesh.geometry.attributes;
  const remap = [];
  const split = mesh.geometry.clone();
  split.computeVertexNormals();
  for (let i=0; i<position.count; ++i) {
    const point = new THREE.Vector3().fromBufferAttribute(position,i).add(mesh.position);
    const key = [point.x,point.z].join();
    const n = new THREE.Vector3().fromBufferAttribute(normal,i).toArray();
    const local = new THREE.Vector3().fromBufferAttribute(split.attributes.normal,i).toArray();
    if (unique.has(key)) {
      ++shared;
      const j = unique.get(key);
      assert.equal(point.y, positions[j*3+1]);
      assert.deepEqual(n, normals[j]);
    } else {
      unique.set(key, normals.length);
      positions.push(...point.toArray());
      normals.push(n);
    }
    remap.push(unique.get(key));
    splitNormals.push([unique.get(key), local]);
  }
  for (const i of mesh.geometry.index.array) indices.push(remap[i]);
  split.dispose();
}
// Put the reference mesh in the same catalogue frame before float conversion.
for (let i=0; i<positions.length; i+=3) {
  positions[i] -= header.first_center_xz[0];
  positions[i+2] -= header.first_center_xz[1];
}
const welded = new THREE.BufferGeometry();
welded.setAttribute('position', new THREE.Float32BufferAttribute(positions,3));
welded.setIndex(indices);
welded.computeVertexNormals();
const ref = welded.attributes.normal.array;
let error = 0, splitError = 0;
for (const [j,local] of splitNormals) {
  for (let k=0;k<3;++k) {
    error = Math.max(error, Math.abs(normals[j][k]-ref[j*3+k]));
    splitError = Math.max(splitError, Math.abs(local[k]-ref[j*3+k]));
  }
}
assert.ok(shared > 0);
assert.ok(error < 1e-6);
if (mode === 'small') assert.ok(splitError > .01);
assert.equal(indices.length, header.pages.reduce((s,p) => s+6*p.quads, 0));
const before = tiles().map(m => m.geometry.attributes.normal.array);
await view.update([1e5,1e5,1e5+1,1e5+1]);
assert.equal(view.snapshot().buffers, 0);
await view.update(full);
assert.equal(view.snapshot().buffers, warm);
assert.deepEqual(tiles().map(m => m.geometry.attributes.normal.array), before);
// Even a shallow view well above y=0 must keep terrain with unknown Y bounds.
const outside = [1e5,1e5,1e5+1,1e5+1];
const [x,z,r,b] = header.pages[0].bounds_xz;
const camera = new THREE.OrthographicCamera(-1,1,1,-1,.1,10);
camera.position.set((x+r)/2,32,b+3);
camera.lookAt((x+r)/2,32,b);
await view.update(outside,camera);
assert.ok(view.visibleDigests().includes(header.pages[0].sha256));
await assert.rejects(view.update(outside,{}),/camera/);
assert.ok(view.visibleDigests().includes(header.pages[0].sha256));
const toward = camera.clone();
camera.lookAt((x+r)/2,32,b+6);
await view.update(outside,camera);
assert.ok(!view.visibleDigests().includes(header.pages[0].sha256));
for (const eyes of [[camera,toward],[toward,camera]]) {
  await view.update(outside,new THREE.ArrayCamera(eyes));
  assert.ok(view.visibleDigests().includes(header.pages[0].sha256));
}
for (const eyes of [[],[camera,{}],[new THREE.ArrayCamera([camera])]]) {
  await assert.rejects(view.update(outside,new THREE.ArrayCamera(eyes)),/camera/);
  assert.ok(view.visibleDigests().includes(header.pages[0].sha256));
}
await view.update(outside,camera);
assert.ok(!view.visibleDigests().includes(header.pages[0].sha256));
for (const cameraPaddingM of [-1,NaN,Infinity])
  await assert.rejects(loadCitySkyline({...options,allowFixture:true,cameraPaddingM}),/padding/);
const padded = await loadCitySkyline({...options,allowFixture:true,cameraPaddingM:4,windowXZ:outside});
await padded.update(outside,camera);
assert.ok(padded.visibleDigests().includes(header.pages[0].sha256));
await padded.update(outside);
assert.equal(padded.snapshot().buffers,0);
padded.dispose();
await view.update(full,camera);
assert.equal(view.snapshot().buffers,warm);
await view.update(outside);
assert.equal(view.snapshot().buffers,0);
console.log({shared,splitError,error,warm,triangles:indices.length/3});
view.dispose();
welded.dispose();
terrainMaterial.dispose();
material.dispose();
