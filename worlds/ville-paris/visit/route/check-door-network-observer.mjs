// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {watchDoorPrediction} from './door-network-observer.mjs';
import {DoorPanelState} from './door-motion.js';
import {WalkPrediction} from './prediction.js';

test('pair a step with its own ACK, retain the original revision during replay, and restart sequence scope',()=>{
  const captured=[];
  let session=10n;
  globalThis.osageDoorNetwork=raw=>captured.push(JSON.parse(raw));
  class Instrumented extends WalkPrediction {}
  watchDoorPrediction(Instrumented.prototype,()=>session);
  globalThis.doorNetworkRecording=true;
  const closed={id:'grenelle-door',open:false,revision:0n,ownerEpoch:1n}, open={...closed,open:true,revision:1n};
  const input={forward:1,right:0,heading:0}, zero={x:0,y:0,z:0,applied:0n,grounded:true};
  function make(Type,actor) {
    const doorPanel=new DoorPanelState();doorPanel.observe(closed);
    const walker={doorPanel,reset(p){this.z=p.z},move(_dx,dz,p){if(p.open)this.z+=dz;return {x:0,y:0,z:this.z,grounded:true}}};
    return new Type(walker,actor,zero);
  }
  // The authority already admitted an open leaf. The client first simulated
  // inputs 1 and 2 with its old replica. Receipt of 1 replays only input 2.
  const first=make(Instrumented,100n),control=make(WalkPrediction,100n);
  function drive(p) {
    p.step(input);p.step(input);p.walker.doorPanel.observe(open);
    p.reconcile({applied:1n,x:0,y:0,z:-1.4/60});
    p.step(input);p.reconcile({applied:3n,x:0,y:0,z:-3*1.4/60});
    p.step(input);p.reconcile({applied:4n,x:0,y:0,z:-4*1.4/60});
    p.reconcile({applied:99n,x:0,y:0,z:-99});
  }
  drive(first);drive(control);
  for(const key of ['position','pending','offset','lastPose','applied'])assert.deepEqual(first[key],control[key]);
  session=11n;const second=make(Instrumented,101n);second.step(input);
  const steps=captured.filter(r=>r.kind==='step'),acks=captured.filter(r=>r.kind==='ack');
  assert.deepEqual(steps.map(r=>[r.session,r.generation,r.seq,r.revision]),[
    ['10',1,'1','0'],['10',1,'2','0'],['10',1,'3','1'],['10',1,'4','1'],['11',2,'1','0']]);
  const a=acks[0];assert.equal(a.revision,'1');assert.equal(a.headSeq,'2');
  assert.deepEqual(a.replayed.map(r=>[r.seq,r.revision]),[['2','0']]);
  assert.equal(a.replayed[0].before[2],a.replayed[0].after[2]);
  const fresh=steps[0];assert.equal(fresh.seq,a.seq);assert.equal(fresh.after[2],0);
  assert.ok(Math.abs(a.feet[2]-fresh.after[2])>.02);
  const restored=acks.find(r=>r.seq==='4');
  assert.equal(restored.accepted,true);assert.ok(Math.abs(restored.feet[2]-steps[3].after[2])<1e-12);
  assert.equal(acks.at(-1).accepted,false);
  assert.ok(captured.some(r=>r.kind==='state'&&r.revision==='1'&&r.previous.revision==='0'));
  assert.ok(steps[0].atUnixMs<=a.atUnixMs && a.atUnixMs<=steps[2].atUnixMs);
  for(const key of ['doorNetworkInstalled','doorNetworkRecording','doorNetworkRealm','osageDoorNetwork'])delete globalThis[key];
});

test('a send call has independent evidence even if it offers no buffer',t=>{
  const events=[], offers=[];
  t.after(()=>{
    for(const key of ['doorNetworkInstalled','doorNetworkRecording','doorNetworkRealm','doorPredictionSend','osageDoorNetwork'])delete globalThis[key];
  });
  globalThis.osageDoorNetwork=raw=>events.push(JSON.parse(raw));
  class Instrumented extends WalkPrediction {}
  watchDoorPrediction(Instrumented.prototype,()=>12n);
  globalThis.doorNetworkRecording=true;
  const walker={reset(){}}, feet={x:0,y:0,z:0,grounded:true,applied:0n};
  const p=new Instrumented(walker,123n,feet);
  const session={sendWalk(actor,first,steps){
    offers.push({cycle:globalThis.doorPredictionSend.cycle,actor,first,count:steps.length});
  }};
  p.send(session);
  p.step({forward:0,right:0,heading:0});
  p.send(session);
  const calls=events.filter(e=>e.kind==='sendCall');
  assert.deepEqual(calls.map(e=>[e.cycle,e.actor,e.session,e.pending]),[[1,'123','12',0],[2,'123','12',1]]);
  assert.ok(calls[0].doneUnixMs<=calls[1].atUnixMs);
  assert.deepEqual(offers,[{cycle:2,actor:123n,first:1n,count:1}]);
});
