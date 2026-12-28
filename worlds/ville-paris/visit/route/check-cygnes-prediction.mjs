// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Recover the correction vector at each fixed-walk ACK from the saved offer schedule.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {islandPath} from './cygnes-path.mjs';
import {createWalker} from './walker.js';
import {WalkPrediction} from './prediction.js';

const [manifest,receiptFile,mode]=process.argv.slice(2);
assert([undefined,'--baseline','--compare','--control'].includes(mode));
const control=mode==='--baseline'||mode==='--control';
const receipt=JSON.parse(readFileSync(receiptFile));
function read(file,digest){
  const bytes=readFileSync(file);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),digest);
  return JSON.parse(bytes);
}
const {files}=read(manifest,receipt.manifest);
const load=role=>read(join(dirname(dirname(manifest)),files[role].path),files[role].sha256);
const route=load('route'),walker=await createWalker(route,load('contact'),undefined,undefined,{followIncline:!control});
const {path}=islandPath(route);
const [x0,y0,z0]=receipt.arrival;
const prediction=new WalkPrediction(walker,BigInt(receipt.actor),{x:x0,y:y0,z:z0,applied:0n});
const targets=[...path,...path.slice(0,-1).reverse(),[x0,z0]];
const summary={};
let stop=0,unsupported=0,airborne=0,oldPeak=0;
for(const [,last,x,y,z,error] of receipt.poses){
  const [tx,tz]=targets[stop];
  const heading=Math.fround(Math.atan2(prediction.position.x-tx,prediction.position.z-tz));
  const count=last-Number(prediction.applied);
  assert(count>0 && count<=24);
  for(let i=0;i<count;i++){
    prediction.step({forward:1,right:0,heading,run:false});
    if(!prediction.position.support)unsupported++;
    if(!prediction.position.grounded)airborne++;
  }
  const p=prediction.position;
  const dx=x-p.x,dy=y-p.y,dz=z-p.z;
  const actual=Math.hypot(dx,dy,dz);
  if(!mode || mode==='--baseline')assert.equal(actual,error);
  const phase=stop===3?'descent':stop===26?'ascent':'other';
  if(phase==='ascent')oldPeak=Math.max(oldPeak,error);
  const stats=summary[phase]??={batches:0,over5cm:0,peak:0,vertical:0,along:0,across:0};
  stats.batches++;
  if(actual>.05)stats.over5cm++;
  stats.peak=Math.max(stats.peak,actual);
  stats.vertical=Math.max(stats.vertical,Math.abs(dy));
  stats.along=Math.max(stats.along,Math.abs(dx*Math.sin(heading)+dz*Math.cos(heading)));
  stats.across=Math.max(stats.across,Math.abs(dx*Math.cos(heading)-dz*Math.sin(heading)));
  prediction.reconcile({x,y,z,applied:BigInt(last)});
  if(last===receipt.waypoints[stop][0])stop++;
}
assert.equal(stop,targets.length);
console.log(JSON.stringify({summary,unsupported,airborne},null,2));
assert.equal(unsupported,0);
assert.equal(airborne,0);
assert.equal(summary.ascent.batches,28);
if(control){
  assert.equal(summary.ascent.over5cm,28);
  if(mode==='--control')assert(oldPeak<summary.ascent.peak*.5);
}else{
  assert(summary.ascent.peak<.05);
  assert(summary.descent.peak<=.01558);
  assert(summary.other.peak<.032);
  if(mode==='--compare')assert(summary.ascent.peak<oldPeak*.5);
}
