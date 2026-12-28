// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {basename, dirname, join} from 'node:path';
import * as THREE from 'three';
import {finishWalls,wallBays} from './city-finish.mjs';
import {loadCitySkyline} from './city-skyline.mjs';

const [root, path] = process.argv.slice(2);
let data = '';
for await (const chunk of process.stdin) data += chunk;
const {window, expected, corrupt, pages=1} = JSON.parse(data);
const material = new THREE.MeshBasicMaterial();
const reads = [];
const options = {
  footprint: basename(root,'.json'), skyline: basename(path,'.json'), material, windowXZ: window,
  readBoundary: name => {
    assert.equal(name, basename(root));
    return readFile(root);
  },
  readSkyline: name => {
    reads.push(name);
    return readFile(join(dirname(path),name));
  }
};
const {group, update, snapshot, dispose, boundsXZ} = await loadCitySkyline(options);
assert.equal(boundsXZ.length, 4);
assert.equal(reads.length, 1+pages);
assert.equal(group.children.length, pages);
const meshes = [...group.children];
const names = [], vertex = new THREE.Vector3();
let error = 0, count = 0;
for(const mesh of meshes) {
  let lengthSum=0;
  for (const {id,start,count: length} of mesh.userData.buildings) {
    names.push(id);
    const [points, order] = expected[id];
    assert.equal(order.length, length);
    for (let i=0; i<length; ++i) {
      vertex.fromBufferAttribute(mesh.geometry.attributes.position, mesh.geometry.index.getX(start+i));
      vertex.add(mesh.position);
      for (let k=0; k<3; ++k)
        error = Math.max(error, Math.abs(vertex.getComponent(k) - points[order[i]][k]));
    }
    lengthSum += length;
  }
  assert.equal(lengthSum, mesh.geometry.index.count);
  count+=lengthSum;
}
assert.deepEqual(names.sort(), Object.keys(expected).sort());
assert.ok(error < 0.0001);
let freed = 0;
for(const mesh of meshes) mesh.geometry.addEventListener('dispose', () => ++freed);
const warm = snapshot().buffers;
await update(window);
assert.equal(reads.length, 1+pages);
await update([1e6,1e6,1e6+1,1e6+1]);
assert.equal(snapshot().buffers, 0);
assert.equal(freed, pages);
await update(window);
assert.equal(reads.length, 1+2*pages);
assert.equal(snapshot().buffers, warm);
assert.equal(group.children.length,pages);
for(const [i,mesh] of meshes.entries()) {
  const restored = group.children[i];
  assert.notEqual(restored, mesh);
  assert.deepEqual(restored.geometry.index.array, mesh.geometry.index.array);
  assert.deepEqual(restored.geometry.attributes.position.array, mesh.geometry.attributes.position.array);
  assert.deepEqual(restored.userData.buildings, mesh.userData.buildings);
  assert.deepEqual(restored.position, mesh.position);
}
dispose();
assert.equal(freed, pages);
assert.equal(group.children.length, 0);
if (corrupt) await assert.rejects(loadCitySkyline({...options,windowXZ:[-2000,-2000,2000,2000]}), /digest/);
material.dispose();
console.log({buildings:names.length, triangles:count/3, floatErrorMetres:error, warmBytes:warm});

const dressed=new THREE.MeshLambertMaterial({flatShading:true,side:THREE.DoubleSide});
finishWalls(dressed);
const view=await loadCitySkyline({...options,material:dressed});
let panels=0,expectedBytes=0;
const bays=[];
assert.equal(view.group.children.length,pages);
for(const [i,mesh] of meshes.entries()) {
  const walls=view.group.children[i];
  const {position,bay}=walls.geometry.attributes;
  assert.equal(position.count,bay.count);
  const length=mesh.geometry.index.count;
  assert.equal(walls.geometry.index.count,length);
  assert.deepEqual(walls.userData.buildings,mesh.userData.buildings);
  for(let i=0;i<length;i+=3) {
    const triangle=[];
    for(let j=i;j<i+3;j++) {
      const k=walls.geometry.index.getX(j);
      const original=mesh.geometry.index.getX(j);
      assert.ok(vertex.fromBufferAttribute(position,k).equals(
        new THREE.Vector3().fromBufferAttribute(mesh.geometry.attributes.position,original)));
      triangle.push(k);
    }
    const [a,b,c]=triangle;
    assert.equal(bay.getZ(a),bay.getZ(b));
    assert.equal(bay.getZ(b),bay.getZ(c));
    if(!bay.getZ(a)) continue;
    const levels=new Set(triangle.map(k=>position.getY(k)));
    assert.equal(levels.size,2);
    assert.equal(new Set(triangle.map(k=>position.getX(k)+','+position.getZ(k))).size,2);
    panels+=.5;
  }
  bays.push(bay.array);
  expectedBytes+=position.array.byteLength+bay.array.byteLength+walls.geometry.index.array.byteLength;
}
const bytes=view.snapshot().buffers;
assert.equal(bytes,expectedBytes);
await view.update([1e6,1e6,1e6+1,1e6+1]);
assert.equal(view.snapshot().buffers,0);
await view.update(window);
assert.deepEqual(view.group.children.map(m=>m.geometry.attributes.bay.array),bays);
view.dispose();
dressed.dispose();
console.log({panels,bytes});

function panelsAt(widths) {
  const pos=[],indices=[];
  for(const n of widths) {
    const k=pos.length/3;
    pos.push(0,0,0,3.05*n,0,0,0,10,0,3.05*n,10,0);
    indices.push(k,k+1,k+2,k+1,k+3,k+2);
  }
  const attr=wallBays(pos,indices,[{id:'wall9',start:0,count:indices.length}]);
  for(const [i,n] of widths.entries()) {
    assert.equal(attr.getX(indices[i*6+1]),n);
    assert.equal(attr.getY(indices[i*6+2]),3);
  }
  return attr.array.BYTES_PER_ELEMENT;
}
assert.equal(panelsAt([255]),1);
assert.equal(panelsAt([255,256,1]),2);
