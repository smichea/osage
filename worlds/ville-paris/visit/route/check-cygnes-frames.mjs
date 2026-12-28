// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Usage: node check-cygnes-frames.mjs MANIFEST BROWSER_DIRECTORY
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {islandPath} from './cygnes-path.mjs';

const [manifest,out]=process.argv.slice(2);
const {frames,stops,actor,manifest:digest}=JSON.parse(readFileSync(join(out,'receipt.json')));
function read(file,expected){
  const bytes=readFileSync(file);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),expected);
  return JSON.parse(bytes);
}
const {files:{route}}=read(manifest,digest);
const {path}=islandPath(read(join(dirname(dirname(manifest)),route.path),route.sha256));
const targets=[...path.slice(0,4),path[2]];
const trace=new Map(),pending=new Map();
let lastTick=0;
for(const line of readFileSync(join(out,'server.log'),'utf8').split('\n')){
  const val=k=>Number(line.match(new RegExp('(?:^| )'+k+'=([^ ]+)'))?.[1]);
  if(line.includes('osage_input_timing') && line.includes('stage="applied"')){
    assert.equal(val('actor'),Number(actor));
    assert.equal(val('last'),trace.size);
    // Empty service slots report first = last + 1 and publish no new pose.
    if(val('first')===val('last')+1){
      assert(val('tick')>=lastTick);
      continue;
    }
    assert.equal(val('first'),val('last'));
    assert.equal(val('tick'),lastTick);
    assert(Number.isInteger(val('pending')) && val('pending')>=0);
    pending.set(val('last'),val('pending'));
  }
  if(!line.includes('osage_door_motion')||!line.includes('stage="step"'))continue;
  assert.equal(val('actor'),Number(actor));
  assert.equal(val('seq'),trace.size+1);
  assert(val('tick')>=lastTick);
  lastTick=val('tick');
  trace.set(val('seq'),['x','y','z'].map(k=>Math.fround(val(k))));
}
assert.equal(stops.length,targets.length);
for(const [i,[x,z,gap,ax,ay,az]] of stops.entries()){
  assert.deepEqual([x,z],targets[i]);
  assert(Math.abs(gap-Math.hypot(ax-x,az-z))<1e-6 && gap<.25);
  assert.deepEqual(frames.findLast(f=>f[1]===i).slice(3,6),[ax,ay,az]);
}
for(const [i,row] of frames.entries()){
  assert.equal(row.length,13);
  assert(row.slice(0,12).every(Number.isFinite));
  if(i)assert(row[0]>frames[i-1][0] && row[2]>=frames[i-1][2]);
  if(row[2])assert.deepEqual(row.slice(3,6),trace.get(row[2]));
}
function stats(xs){
  xs.sort((a,b)=>a-b);
  return {count:xs.length,median:xs[Math.floor(xs.length*.5)],p95:xs[Math.floor(xs.length*.95)],max:xs.at(-1)};
}
const metrics=[];
for(const phase of [3,4]){
  const rows=frames.filter(f=>f[1]===phase);
  const a=targets[phase-1],b=targets[phase];
  const dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz);
  const progress=(p,q,k)=>((q[k]-p[k])*dx+(q[k+2]-p[k+2])*dz)/length;
  const first=rows[0],last=rows.at(-1);
  const gaps=[],separation=[],depth=[],toTail=[];
  let back=0,eyeBack=0,eyeStep=0;
  for(let i=1;i<rows.length;i++){
    const p=rows[i-1],q=rows[i];
    gaps.push(q[0]-p[0]);
    back=Math.max(back,-progress(p,q,6));
    eyeBack=Math.max(eyeBack,-progress(p,q,9));
    eyeStep=Math.max(eyeStep,Math.hypot(q[9]-p[9],q[10]-p[10],q[11]-p[11]));
    separation.push(Math.hypot(q[6]-q[3],q[7]-q[4],q[8]-q[5]));
    if(pending.size){
      const count=pending.get(q[2]);
      assert(Number.isInteger(count));
      depth.push(count);
      // Retrospective comparison only. Commands still pending when the
      // process stopped have no observed endpoint in the trace.
      const tail=trace.get(q[2]+count);
      if(tail)toTail.push(Math.hypot(q[6]-tail[0],q[7]-tail[1],q[8]-tail[2]));
    }
  }

  metrics.push({phase,frames:rows.length,seconds:(last[0]-first[0])/1000,steps:last[2]-first[2],
    server:progress(first,last,3),feet:progress(first,last,6),camera:progress(first,last,9),
    height:last[4]-first[4],back,eyeBack,eyeStep,gapMs:stats(gaps),separation:stats(separation),
    pending:stats(depth),toTail:stats(toTail)});
}
console.log(JSON.stringify({frames:frames.length,trace:trace.size,stops:stops.map(s=>s[2]),metrics},null,2));
for(const m of metrics){
  assert(m.frames>100 && m.steps>600 && m.server>15 && m.feet>15 && m.camera>10);
  assert((m.phase===3?-1:1)*m.height>3.4);
}
assert(metrics[1].back<.05);
