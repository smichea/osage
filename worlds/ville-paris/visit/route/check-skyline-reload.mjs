// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import * as THREE from 'three';
import {finishWalls} from './city-finish.mjs';
import {loadCitySkyline} from './city-skyline.mjs';

const [root,initial,edited] = process.argv.slice(2);
const key = path => basename(path,'.json');
const read = name => readFile(join(dirname(initial),name));
const header = JSON.parse(await readFile(initial));
const next = JSON.parse(await readFile(edited));
const added = next.pages.filter(p=>!header.pages.some(old=>old.sha256===p.sha256));
assert.equal(added.length,1);
const payload = added[0].sha256+'.z';
const directory = basename(edited);
const windowXZ = [-10000,-10000,10000,10000];
const material = new THREE.MeshLambertMaterial({flatShading:true,side:THREE.DoubleSide});
finishWalls(material);
const reads=[];
const fixtures=new Map();
function fixture(header) {
  const data=Buffer.from(JSON.stringify(header));
  const digest=createHash('sha256').update(data).digest('hex');
  fixtures.set(digest+'.json',data);
  return digest;
}
let corrupt, gate;
function delay(name) {
  let resume, started;
  const wait = new Promise(resolve=>{resume=resolve;});
  const ready = new Promise(resolve=>{started=resolve;});
  gate={name,started,wait};
  return {resume,ready};
}
const options = {footprint:key(root),skyline:key(initial),material,windowXZ,
  readBoundary:()=>readFile(root),
  async readSkyline(name,signal) {
    const bytes=fixtures.get(name)??await read(name);
    reads.push([name,bytes.length]);
    if(name===corrupt) bytes[0]^=1;
    if(name===gate?.name) {
      const current=gate;
      gate=undefined;
      current.started(signal);
      await current.wait; // Model a reader that ignores abort.
    }
    return bytes;
  }
};
const view=await loadCitySkyline(options);
const old=[...view.group.children];
const revision=view.renderRevision();
const initialBytes=view.snapshot().buffers;
let retired=0;
for(const mesh of old) mesh.geometry.addEventListener('dispose',()=>++retired);
function unchanged() {
  assert.equal(view.renderRevision(),revision);
  assert.equal(retired,0);
  assert.equal(view.snapshot().buffers,initialBytes);
  assert.deepEqual(view.skylineBounds,header.bounds);
  assert.equal(view.group.children.length,old.length);
  old.forEach((mesh,i)=>assert.equal(view.group.children[i],mesh));
}
for(corrupt of [directory,payload]) {
  await assert.rejects(view.reload(key(edited),windowXZ),/digest/);
  unchanged();
}
corrupt=undefined;
await assert.rejects(view.reload(fixture({...next,vertical:'other'}),windowXZ),/frames/);
const bounds=next.bounds.slice();
bounds[4]+=1;
await assert.rejects(view.reload(fixture({...next,bounds}),windowXZ),/inconsistent skyline bounds/);
const retiredPage=header.pages.find(p=>!next.pages.some(q=>q.sha256===p.sha256));
const overlap=fixture({...next,pages:[...next.pages,retiredPage]});
await assert.rejects(view.reload(overlap,windowXZ),/duplicate skyline building/);
unchanged();
for(const name of [directory,payload]) {
  const block=delay(name);
  const stale=view.reload(key(edited),windowXZ);
  const signal=await block.ready;
  unchanged();
  const movement=view.update(windowXZ);
  assert.equal(signal.aborted,true);
  block.resume();
  assert.equal(await stale,false);
  assert.equal(await movement,true);
  assert.equal(retired,0);
  assert.deepEqual(view.visibleDigests(),header.pages.map(p=>p.sha256));
}
reads.length=0;
const block=delay(payload);
const start=performance.now();
const edit=view.reload(key(edited),windowXZ);
await block.ready;
assert.equal(retired,0);
block.resume();
assert.equal(await edit,true);
const elapsed=performance.now()-start;
assert.deepEqual(reads.map(([name])=>name),[directory,payload]);
assert.equal(retired,1);
assert.equal(old.filter(mesh=>view.group.children.includes(mesh)).length,old.length-1);
assert.deepEqual(view.skylineBounds,next.bounds);
assert.deepEqual(view.visibleDigests(),next.pages.map(p=>p.sha256));
const changed=reads.reduce((n,[,size])=>n+size,0);
reads.length=0;
const cold=await loadCitySkyline({...options,skyline:key(edited)});
const fresh=reads.reduce((n,[,size])=>n+size,0);
function compare() {
  const records = scene=>scene.group.children.map(mesh=>({
    ranges:mesh.userData.buildings, origin:mesh.position.toArray(),
    index:mesh.geometry.index.array, positions:mesh.geometry.attributes.position.array,
    bays:mesh.geometry.attributes.bay.array
  })).sort((a,b)=>a.ranges[0].id.localeCompare(b.ranges[0].id));
  assert.deepEqual(records(view),records(cold));
  assert.equal(view.snapshot().buffers,cold.snapshot().buffers);
}
compare();
console.log({changed,fresh,elapsed,pages:old.length,initialBytes,peak:view.snapshot().peakBuffers});
await view.update([1e6,1e6,1e6+1,1e6+1]);
assert.equal(view.snapshot().buffers,0);
await view.update(windowXZ);
compare();
const closing=delay(basename(initial));
const revert=view.reload(key(initial),windowXZ);
const signal=await closing.ready;
view.dispose();
closing.resume();
assert.ok(signal.aborted);
assert.equal(await revert,false);
assert.equal(view.group.children.length,0);
await assert.rejects(view.reload(key(initial),windowXZ),/disposed/);
cold.dispose();
material.dispose();
