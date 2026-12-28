// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Usage: node check-capsule-replay.mjs MANIFEST S5_RECEIPT_DIRECTORY [...]
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {WalkPrediction} from './prediction.js';
import {createWalker} from './walker.js';

const [manifestPath,...directories] = process.argv.slice(2);
assert(manifestPath && directories.length, 'supply the visit manifest and S5 receipt directories');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
async function checkedJson(file, expected) {
  const bytes = await readFile(file);
  assert.equal(digest(bytes),expected,file);
  return JSON.parse(bytes);
}
const manifestBytes = await readFile(manifestPath);
const manifest = JSON.parse(manifestBytes);
async function asset(entry) {
  return checkedJson(join(dirname(dirname(manifestPath)),entry.path),entry.sha256);
}
const [path,mesh] = await Promise.all([asset(manifest.files.route),asset(manifest.files.contact)]);
const pose = (row, applied) => ({x:row.p[0],y:row.p[1],z:row.p[2],applied:BigInt(applied)});
const distance = (a,b) => Math.hypot(...a.map((v,i)=>v-b[i]));
function summarize(values) {
  const sorted = values.toSorted((a,b)=>a-b);
  return {samples:sorted.length,p95_cm:100*sorted[Math.ceil(.95*sorted.length)-1],maximum_cm:100*sorted.at(-1)};
}

async function replay(trace, oracle) {
  const samples = trace.samples;
  const actor = BigInt(oracle.actor);
  const initial = samples.find(s=>s.kind==='transform' && BigInt(s.actor)===actor);
  const walker = await createWalker(path,mesh);
  const prediction = new WalkPrediction(walker,actor,pose(initial,0),{confirmedIdle:true});
  const states = new Map(), issued = new Map(), physical = [];
  let changedPhysical = 0, changedReplays = 0;
  for (const event of samples) {
    if (event.kind==='server') {
      assert.equal(BigInt(event.actor),actor);
      states.set(event.n,event);
    } else if (event.kind==='physical') {
      prediction.step({forward:event.forward, right:0, heading:event.heading});
      assert.equal(Number(prediction.applied)+prediction.pending.length,event.n);
      const centre=walker.position;
      const corrected=[centre.x,centre.y-walker.foot,centre.z];
      if (distance(corrected,event.p)>.001) changedPhysical++;
      const sample={...event,corrected};
      physical.push(sample);
      if (event.numbered) issued.set(event.n,sample);
    } else if (event.kind==='replay') {
      prediction.reconcile(pose(states.get(event.n),event.n));
      assert.equal(prediction.pending.length,event.remaining);
      const centre=walker.position;
      if (distance([centre.x,centre.y-walker.foot,centre.z],event.p)>.001) changedReplays++;
    }
  }
  assert.equal(Number(prediction.applied),oracle.final_ack);
  const historical=[], correctedHistorical=[], simultaneous=[], correctedSimultaneous=[];
  const marker=trace.starts[0];
  for (const [left,right] of [[marker.started,marker.stopped],[marker.restarted,trace.beforeCut]]) {
    const poses=new Map(samples.filter(s=>s.kind==='server' && left+500<=s.server && s.server<right-300)
                              .map(s=>[s.n,s]));
    for (const s of poses.values()) {
      const then=issued.get(s.n), now=physical.findLast(p=>p.t<=s.server);
      assert(then && now);
      historical.push(distance(then.p,s.p));
      correctedHistorical.push(distance(then.corrected,s.p));
      simultaneous.push(distance(now.p,s.p));
      correctedSimultaneous.push(distance(now.corrected,s.p));
    }
  }
  return {physicalSamples:physical.length,changedPhysical,changedReplays,
          historical,correctedHistorical,simultaneous,correctedSimultaneous};
}

const aggregate = {historical:[],correctedHistorical:[],simultaneous:[],correctedSimultaneous:[]};
const sessions=[];
for (const directory of directories) {
  const receipt=JSON.parse(await readFile(join(directory,'receipt.json'),'utf8'));
  assert.equal(receipt.manifest_sha256,digest(manifestBytes));
  assert(receipt.complete && receipt.scope.confirmed_idle && receipt.scope.long_walk);
  for (const {oracle,samples_sha256} of receipt.runs) {
    const trace=await checkedJson(join(directory,oracle.transport+'-poses.json'),samples_sha256);
    const result=await replay(trace,oracle);
    const session={directory,transport:oracle.transport,physicalSamples:result.physicalSamples,
                   changedPhysical:result.changedPhysical,changedReplays:result.changedReplays};
    for (const key of Object.keys(aggregate)) {
      aggregate[key].push(...result[key]);
      session[key]=summarize(result[key]);
    }
    sessions.push(session);
  }
}
console.log(JSON.stringify({sessions,pooled:Object.fromEntries(
  Object.entries(aggregate).map(([key,values])=>[key,summarize(values)]))},null,2));
