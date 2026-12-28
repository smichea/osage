// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import * as THREE from 'three';
import {installBollard} from './bollard-view.js';
import {createWalker} from './walker.js';
import {WalkPrediction} from './prediction.js';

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
const module=process.argv[4] && await WebAssembly.compile(await readFile(process.argv[4]));
const update=await installBollard(content,walker,scene,scope.signal,undefined,module);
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
assert(down.base.z > old.base.z+.04);
assert(down.end.z > .6 && down.end.z < old.end.z-.05);
assert(absent.base.z>.7 && absent.end.z>.7);
assert.deepEqual(down.rays,reentered.rays);
for(const k of ['base','end']) assert(Math.abs(down[k].z-reentered[k].z)<.03);
assert.throws(()=>update({...row(true),model:'0'.repeat(64)}));
// Replay the numbered strides through the production predictor, starting each path
// at its real SDK pose. Measure before the ordinary reconciliation for that ACK.
let paired;
if (process.argv[3]) {
  const lines = (await readFile(process.argv[3],'utf8')).split('\n');
  const traces = lines.filter(line=>line.includes('bollard_trace ')).map(line=>JSON.parse(line.split('bollard_trace ')[1]));
  const seen = new Set();
  paired = [];
  const pose = value => {
    assert(Number.isSafeInteger(value.applied) && [value.x,value.y,value.z].every(Number.isFinite));
    return {...value,applied:BigInt(value.applied)};
  };
  for (const trace of traces) {
    assert.equal(trace.manifest,digest(raw));
    assert([0,1,2].includes(trace.stage));
    const off = [0,.7].find(v=>Math.abs(v-trace.offset_m)<1e-6);
    assert.notEqual(off,undefined);
    const key = trace.stage+'/'+off;
    assert(!seen.has(key));
    seen.add(key);
    update(row(trace.stage!==0));
    const predictor = new WalkPrediction(walker,1n,pose(trace.start));
    const checkpoints = [];
    for (const [i, end] of trace.acks.entries()) {
      const authoritative = pose(end);
      const steps = Number(authoritative.applied-predictor.applied);
      assert.equal(steps,[24,24,24,14][i]);
      for (let j=0; j<steps; j++) predictor.step({right:0,forward:-1,heading:0});
      const predicted = predictor.position;
      const delta = ['x','y','z'].map(k=>predicted[k]-end[k]);
      assert(delta.every(Number.isFinite));
      if (module) assert(Math.hypot(...delta)<.01, 'shared predictor exceeds 1 cm on the recorded approach');
      checkpoints.push({applied:end.applied,delta_m:delta,distance_m:Math.hypot(...delta)});
      predictor.reconcile(authoritative);
      assert.deepEqual(['x','y','z'].map(k=>predictor.position[k]),['x','y','z'].map(k=>end[k]));
    }
    assert.equal(checkpoints.length,4);
    paired.push({stage:trace.stage,offset_m:off,checkpoints});
  }
  assert.equal(seen.size,6);
}
scope.abort();
assert(!scene.getObjectByName(spec.id));
console.log(JSON.stringify({manifest:digest(raw),anchored:old,detached:down,absent,restored:reentered,sharedKernel:!!module,paired},null,2));
