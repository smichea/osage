// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Usage: node check-cygnes-wire.mjs PARIS_SERVER MANIFEST FRESH_OUT [--run] [--kerbs]
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {closeSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {create, createFileRegistry, fromBinary, toBinary} from '@bufbuild/protobuf';
import {components, connect, DELEGATE_AGENT, hello, types, v0, World} from '@osage/sdk';
import {WalkPrediction} from './prediction.js';

import {createWalker} from './walker.js';
import {checkTrace} from './cygnes-trace.mjs';
import {islandPath} from './cygnes-path.mjs';

const [server,manifest,out]=process.argv.slice(2).map(p=>resolve(p));
mkdirSync(out);
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');
assert.equal(basename(manifest),sha(manifest)+'.json');
const {files}=JSON.parse(readFileSync(manifest));
function load(role){
  const record=files[role], path=join(dirname(dirname(manifest)),record.path);
  assert.equal(sha(path),record.sha256);
  return JSON.parse(readFileSync(path));
}
const route=load('route'),contact=load('contact');
const shops=route.passy_walk_xz;
const running=process.argv.slice(5).includes('--run');
const kerbs=process.argv.slice(5).includes('--kerbs');
if(running)assert(shops,'running trial needs the Passy visit');
const path=shops?[route.route[0].xz,load('courtyard').passy_xz,...shops]:islandPath(route).path;
if(kerbs){
  assert(shops && load('walkHeader').raised_strips?.length===157);
  // From station 124 take a short excursion onto the roadway before
  // the shop, then cross the full kerb twice again on the way home.
  const [x,z]=path.at(-2),[u,v]=path.at(-1),scale=2.85/Math.hypot(u-x,v-z);
  path.splice(-1,0,[x+(x-u)*scale,z+(z-v)*scale],[x,z]);
}
const island=shops && route.support_ids.includes('cygnes') ? islandPath(route).path : [];
const excursion=[...island.slice(1),...island.slice(0,-1).reverse()];
const destination=path.length-1+excursion.length;
const name=shops?'passy':'cygnes';
const walker=await createWalker(route,contact);

async function until(check, description, child) {
  for (let i = 0; i < 2000; i++) {
    const value = check();
    if (value) return value;
    assert.equal(child.exitCode, null, description + ': process exited');
    await delay(1);
  }
  throw Error('timed out waiting for ' + description);
}

async function exercise() {
  const clock = join(out, name + '.clock'), log = join(out, name + '.log');
  writeFileSync(clock, '100\n');
  const fd = openSync(log, 'wx');
  const child = spawn(server, ['--visit-manifest', manifest, '--visit-fixed-walk', '--region-tick-file', clock,
    '--content-url', 'http://127.0.0.1/', '--listen', '127.0.0.1:0', '--webtransport', 'off',
], {
    env: {...process.env, NO_COLOR:'1', RUST_LOG:'osage_server::gateway=info,osage_input_timing=trace,osage_door_motion=trace'},
    stdio:['ignore',fd,fd]
  });
  const exited = once(child, 'exit');
  closeSync(fd);
  let session;
  try {
    const address = await until(() => /gateway listening \(WebSocket\).*address=(127\.0\.0\.1:\d+)/.exec(readFileSync(log,'utf8'))?.[1],
      'loopback listener', child);
    session = await connect('ws://'+address, hello(name+'-walk','1',v0.Role.PLAYER,v0.Tier.T1_MINIMAL), {transport:'websocket'});
    const w = new World(session.welcome), descriptors = session.welcome.schemas.descriptors.file;
    const registry = createFileRegistry(descriptors.find(f => f.package==='paris.v1'), n => descriptors.find(f => f.name===n));
    const poseSchema = registry.getMessage('paris.v1.WalkPose'), stepsSchema = registry.getMessage('paris.v1.WalkSteps');
    const stepType = w.typeId('paris.walk_steps/1'), poseType = w.typeId('paris.walk_pose/1');
    assert.ok(stepType && poseType && poseSchema && stepsSchema);
    let state,confirmed;
    let actor, serial=0n, tick=100;
    session.onMessage(msg => {
      w.apply(msg);
      const m = msg.message;
      if (m.case==='actionResult' && m.value.status===v0.ActionStatus.REJECTED) confirmed=m.value.requestId;
      if (m.case!=='state' || actor===undefined) return;
      for (const v of m.value.values) if (v.entity===actor && v.component?.type===poseType) {
        const pose=fromBinary(poseSchema,v.component.value);
        state={tick:Number(m.value.tick),pose};
      }
    });
    // As in the admission oracle, wait for the local guest rejection before releasing ticks.
    async function barrier() {
      const requestId=++serial;
      session.send({case:'actionRequest',value:{requestId,action:DELEGATE_AGENT}});
      await until(() => confirmed===requestId, 'gateway ingress acknowledgement', child);
    }
    async function advance(count) {
      await barrier();
      tick+=count;
      writeFileSync(clock+'.next', String(tick));
      renameSync(clock+'.next',clock);
      await until(() => w.tick===BigInt(tick) && (!actor || state?.tick===tick), 'state at '+tick, child);
      return state?.pose;
    }
    await advance(1);
    actor=w.controlledBy(session.welcome.identity.perWorldId);
    assert.ok(actor);
    const start=w.get(actor,types.transform,components.TransformSchema).translation;
    // The entrance may offset a guest to avoid other visitors.
    const arrival=[start.x,start.y,start.z];
    path.unshift([start.x,start.z]);
    const prediction=new WalkPrediction(walker,actor,{...start,applied:0n});
    const poses=[],waypoints=[];
    let current=start,seq=0,maxCorrection=0,unsupported=0,runSteps=0;
    for(const [x,z] of [path[1],...excursion,...path.slice(2),...path.slice(0,-1).reverse()]){
      const gap=()=>Math.hypot(x-current.x,z-current.z);
      const limit=seq+Math.ceil(gap()*60)+120;
      while(gap()>.04){
        assert(seq<limit,JSON.stringify({stuck:current,x,z,seq},(_,v)=>typeof v==='bigint'?String(v):v));
        // Release Shift for the final approach to each target.
        const run=running && gap()>2;
        const count=2*Math.min(12,Math.max(1,Math.round(gap()*30/(run?4:1.4))));
        if(run)runSteps+=count;
        const heading=Math.fround(Math.atan2(current.x-x,current.z-z));
        for(let i=0;i<count;i++){
          prediction.step({forward:1,right:0,heading,run});
          if(!prediction.position.support)unsupported++;
        }
        let sent=false;
        prediction.send({sendWalk(id,first,steps){
          assert.equal(id,actor);
          assert.equal(first,BigInt(seq+1));
          assert.equal(steps.length,count);
          const bytes=toBinary(stepsSchema,create(stepsSchema,{first,steps}));
          session.sendIntent(BigInt(seq+count),id,stepType,bytes);
          sent=true;
        }});
        assert(sent);
        seq+=count;
        const pose=await advance(count/2);
        assert.equal(pose.applied,BigInt(seq));
        const p=prediction.position;
        const correction=Math.hypot(pose.x-p.x,pose.y-p.y,pose.z-p.z);
        if(correction>.09)console.log(JSON.stringify({seq,correction,p,server:[pose.x,pose.y,pose.z]}));
        maxCorrection=Math.max(maxCorrection,correction);
        prediction.reconcile(pose);
        assert.equal(prediction.pending.length,0);
        current=pose;
        poses.push([tick,seq,pose.x,pose.y,pose.z,correction]);
      }
      waypoints.push([seq,gap(),current.x,current.y,current.z]);
      console.log(JSON.stringify(waypoints.at(-1)));
    }
    assert.equal(waypoints.length,(kerbs?22:shops?18:30)+excursion.length);
    if(island.length){
      assert(Math.abs(waypoints[island.length-1][3]+4.735)<.01);
      assert.equal(unsupported,0);
    }
    if(kerbs){
      for(const i of [destination-2,destination+2]){
        assert(Math.abs(waypoints[i][3]+.65)<.01);
        for(const j of [i-1,i+1])assert(Math.abs(waypoints[j][3]+.5)<.01);
      }
    }
    assert(Math.abs(waypoints[destination][3]-(shops?-.5:-4.735))<.01);
    assert(Math.abs(waypoints.at(-1)[3]-start.y)<.01);
    assert(maxCorrection<(running ? .1 : .6),JSON.stringify({maxCorrection}));
    if(running)assert(runSteps>7000 && seq<(island.length?34000:10000) && runSteps<seq);
    return {arrival,poses,waypoints,seq,runSteps,actor:String(actor),unsupported,maxCorrection};
  } finally {
    try {session?.close();} finally {child.kill();await exited;}
  }
}
const result=await exercise();
const trace=checkTrace(out,result,undefined,name);
const receipt={...result,trace,server:sha(server),manifest:sha(manifest)};
writeFileSync(join(out,'receipt.json'),JSON.stringify(receipt)+'\n');
console.log(JSON.stringify({...receipt,poses:result.poses.length,waypoints:result.waypoints.length}));
assert.equal(result.unsupported,0);
