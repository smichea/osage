// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Compare two completed check-cygnes-wire runs, dense first.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {islandPath} from './cygnes-path.mjs';

const [dense,control,packed,candidate]=process.argv.slice(2);
const sha=data=>createHash('sha256').update(data).digest('hex');
function run(manifest,out,encoding){
  const bytes=readFileSync(manifest);
  const {files}=JSON.parse(bytes);
  const receipt=JSON.parse(readFileSync(join(out,'receipt.json')));
  assert.equal(sha(bytes),receipt.manifest);
  function read(name){
    const data=readFileSync(join(dirname(dirname(manifest)),files[name].path));
    assert.equal(sha(data),files[name].sha256);
    return JSON.parse(data);
  }
  assert.equal(read('walkHeader').height_encoding,encoding);
  const {path}=islandPath(read('route'));
  assert(receipt.arrival.every(Number.isFinite));
  const spawn=[receipt.arrival[0],receipt.arrival[2]];
  const offset=Math.hypot(spawn[0]-path[0][0],spawn[1]-path[0][1]);
  assert(Math.abs(offset-.8)<.001,'first guest should clear the entrance');
  path.unshift(spawn);
  const targets=[...path.slice(1),...path.slice(0,-1).reverse()];
  assert.equal(targets.length,receipt.waypoints.length);
  assert.equal(receipt.unsupported,0);
  let stop=0,previous=path[0],distance=0,maxDeviation=0,maxStep=0;
  for(const [tick,seq,x,y,z] of receipt.poses){
    assert.equal(tick,101+seq/2);
    assert([x,y,z].every(Number.isFinite));
    const a=stop===0?path[0]:targets[stop-1],b=targets[stop];
    const dx=b[0]-a[0],dz=b[1]-a[1];
    const t=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz)));
    maxDeviation=Math.max(maxDeviation,Math.hypot(x-a[0]-t*dx,z-a[1]-t*dz));
    const delta=Math.hypot(x-previous[0],z-previous[1]);
    maxStep=Math.max(maxStep,delta);
    distance+=delta;
    previous=[x,z];
    if(seq===receipt.waypoints[stop][0]){
      assert(Math.hypot(x-b[0],z-b[1])<.05);
      assert.deepEqual(receipt.waypoints[stop].slice(2),[x,y,z]);
      stop++;
    }
  }
  assert.equal(stop,targets.length);
  assert(maxDeviation<.05 && maxStep<.57 && distance>1540,JSON.stringify({maxDeviation,maxStep,distance}));
  const corrections=receipt.poses.map(p=>p[5]).sort((a,b)=>a-b);
  assert.equal(corrections.at(-1),receipt.maxCorrection);
  assert(receipt.maxCorrection<.05,"Cygnes prediction exceeded 50 mm");
  return {files,receipt,metrics:{offset,distance,maxDeviation,maxStep,steps:receipt.seq,
    confirmations:corrections.length,p95:corrections[Math.floor(.95*corrections.length)],
    maxCorrection:receipt.maxCorrection,trace:receipt.trace}};
}

const before=run(dense,control,undefined),after=run(packed,candidate,'blocks64-v1');
for(const role of Object.keys(before.files))
  if(!['walkHeader','walkHeights'].includes(role))assert.deepEqual(before.files[role],after.files[role]);
for(const key of ['server','arrival','seq','trace','poses','waypoints'])
  assert.deepEqual(before.receipt[key],after.receipt[key],key);
console.log(JSON.stringify(after.metrics,null,2));
