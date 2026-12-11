// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import * as THREE from 'three';
import {installBollard} from './bollard-view.js';
import {createWalker} from './walker.js';

const path = process.argv[2], root = dirname(dirname(path));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const raw = await readFile(path);
assert(path.endsWith(digest(raw)+'.json'));
const {files} = JSON.parse(raw);
const content = {
  sha256: role => files[role].sha256,
  async file(role) {
    const record=files[role], bytes=await readFile(join(root,record.path));
    assert.equal(digest(bytes),record.sha256);
    assert.equal(bytes.byteLength,record.bytes);
    return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
  },
  async json(role) {return JSON.parse(new TextDecoder().decode(await this.file(role)));},
};
const route = await content.json('route'), contact=await content.json('contact'), spec=await content.json('bollard');
const walker = await createWalker(route,contact), scene=new THREE.Scene(), scope=new AbortController();
const [x,y,z]=spec.anchor_m, anchor={x,y,z};
function row(detached) {
  return {state:{revision:detached ? 1n : 0n, detached}, model:spec.model_sha256, anchor};
}
function walk(offset) {
  walker.reset({x:x+offset,y:y+.01,z:z-1});
  let pos;
  for(let i=0;i<90;i++) pos=walker.move(0,1/45);
  return {x:pos.x-x,z:pos.z-z};
}
const update=await installBollard(content,walker,scene,scope.signal);
const object=scene.getObjectByName(spec.id);
assert(!object.visible);
function sample(value) {
  update(value);
  assert.equal(object.visible,Boolean(value));
  scene.updateMatrixWorld();
  const rays = [[0,.85],[.7,.06]].map(([dx,dy])=> {
    const ray = new THREE.Raycaster(new THREE.Vector3(x+dx,y+dy,z-1),new THREE.Vector3(0,0,1),0,2);
    return object.visible && ray.intersectObject(object,true).length>0;
  });
  return {rays,base:walk(0),end:walk(.7)};
}
const old=sample(row(false)), down=sample(row(true)), absent=sample(undefined), reentered=sample(row(true));
assert.deepEqual(old.rays,[true,false]);
assert.deepEqual(down.rays,[false,true]);
assert.deepEqual(absent.rays,[false,false]);
assert(old.base.z<-.20 && old.end.z>.7);
assert(down.base.z < -.15 && down.base.z > old.base.z+.04);
assert(down.end.z > .6 && down.end.z < old.end.z-.05);
assert(absent.base.z>.7 && absent.end.z>.7);
assert.deepEqual(down.rays,reentered.rays);
for(const k of ['base','end']) assert(Math.abs(down[k].z-reentered[k].z)<.03);
assert.throws(()=>update({...row(true),model:'0'.repeat(64)}));
scope.abort();
assert(!scene.getObjectByName(spec.id));
console.log(JSON.stringify({manifest:digest(raw),anchored:old,detached:down,absent,restored:reentered},null,2));
