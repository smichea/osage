// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Usage: node check-cygnes-delay.mjs MANIFEST WIRE_DIRECTORY
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {islandPath} from './cygnes-path.mjs';
import {checkTrace} from './cygnes-trace.mjs';
import {createWalker} from './walker.js';
import {WalkPrediction,stepTime} from './prediction.js';

const [manifest,out]=process.argv.slice(2);
const receipt=JSON.parse(readFileSync(join(out,'receipt.json')));
function read(file,digest){
  const bytes=readFileSync(file);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),digest);
  return JSON.parse(bytes);
}
const {files}=read(manifest,receipt.manifest);
const load=role=>read(join(dirname(dirname(manifest)),files[role].path),files[role].sha256);
const route=load('route'),contact=load('contact');
const {entrance:[tx,tz]}=islandPath(route);
const start=receipt.waypoints[25][0],end=receipt.waypoints[26][0];
const poses=new Map(),commands=new Map(),sdk=new Set();
assert.equal(checkTrace(out,receipt,(seq,[x,y,z])=>{
  if(seq>=start && seq<=end)poses.set(seq,{x,y,z,applied:BigInt(seq)});
}),receipt.trace);
let previous=start;
for(const [,last] of receipt.poses){
  if(last<=start || last>end)continue;
  const {x,z}=poses.get(previous);
  const heading=Math.fround(Math.atan2(x-tx,z-tz));
  while(previous<last)commands.set(++previous,{forward:1,right:0,run:false,heading});
  sdk.add(last);
}
assert.equal(sdk.size,28);
assert.equal(commands.size,end-start);
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);

async function replay(batch,delays,followIncline){
  const walker=await createWalker(route,contact,undefined,undefined,{followIncline});
  const prediction=new WalkPrediction(walker,BigInt(receipt.actor),poses.get(start));
  const queue=[];
  let shown=poses.get(start),peak=0,backward=0,pending=0,acks=0,missing=0;
  for(let frame=start+1;frame<=end+Math.max(...delays);frame++){
    const seq=Math.min(frame,end);
    if(frame<=end){
      prediction.step(commands.get(seq));
      if(!prediction.position.support || !prediction.position.grounded)missing++;
      if(batch==='sdk'?sdk.has(seq):seq%2===0){
        queue.push({seq,due:seq+delays[acks++%delays.length]});
      }
    }
    assert.equal(Number(prediction.applied)+prediction.pending.length,seq);
    pending=Math.max(pending,prediction.pending.length);
    // FIFO delivery can group several confirmations on one display frame.
    while(queue.length && queue[0].due<=frame){
      const ack=queue.shift().seq;
      prediction.reconcile(poses.get(ack));
      assert.equal(prediction.applied,BigInt(ack));
      assert.equal(prediction.pending.length,seq-ack);
    }
    if(!prediction.position.support || !prediction.position.grounded)missing++;
    const next=prediction.display(stepTime);
    if(frame<=end){
      const a=poses.get(seq-1),b=poses.get(seq);
      if((next.x-shown.x)*(b.x-a.x)+(next.z-shown.z)*(b.z-a.z)<0)backward++;
    }
    peak=Math.max(peak,distance(next,poses.get(seq)));
    shown=next;
  }
  assert.equal(queue.length,0);
  assert.equal(prediction.pending.length,0);
  assert.equal(prediction.applied,BigInt(end));
  return {peak,backward,missing,pending,acks};
}

let failures=0;
for(const batch of ['sdk','tick']){
  for(const delays of [[0],[6],[12],[2,12,4,8]]){
    const before=await replay(batch,delays,false),after=await replay(batch,delays,true);
    console.log(JSON.stringify({batch,delays,before,after}));
    if(!(after.peak<Math.min(.05,before.peak)) || after.backward || after.missing)failures++;
  }
}
assert.equal(failures,0);
