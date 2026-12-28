// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {appearance,once,passerScope,strideSpeed,stepProgress,clipPhase,presentPlayer} from './passer-scope.js';
const gaitPhase=slot=>clipPhase(stepProgress(slot),slot.speed>2.5);
const deferred=Promise.withResolvers(),shown=[],removed=[],failed=[];
const row=look=>({look,tick:1n,pose:{translation:{x:1,y:0,z:0}}});
let built=0;
const scope=passerScope(()=>deferred.promise,(id,s)=>shown.push([id,s.row.look]),s=>removed.push(s),e=>failed.push(e));
scope.update(10n,row(1n));
scope.update(10n);
scope.update(11n,row(3n));
scope.update(11n);
scope.update(11n,row(3n));
deferred.resolve(()=>++built);
await new Promise(r=>setImmediate(r));
assert.equal(built,1);
assert.deepEqual(shown,[[11n,3n]]);
scope.clear();
assert.deepEqual(removed,[1]);
assert.deepEqual(failed,[]);
assert.deepEqual(appearance(0n),{body:0,tone:1,hair:2,top:3,phase:.03});
assert.deepEqual(appearance(1n<<63n),{body:0,tone:1,hair:3,top:4,phase:.39});

const cache=new Map();
let requests=0, errors=0, arrivals=0;
const retry=passerScope(()=>once(cache,'model',async()=>{
  if(++requests===1) throw Error('temporary 503');
  return ()=>({});
}),()=>arrivals++,()=>{},()=>errors++);
retry.update(2n,row(4n));
retry.update(3n,row(5n));
await new Promise(r=>setImmediate(r));
assert.equal(errors,2);
retry.update(2n,row(4n));
assert.equal(requests,1);
retry.update(2n);
retry.update(2n,row(4n));
await new Promise(r=>setImmediate(r));
assert.equal(requests,2);
assert.equal(arrivals,1);

let now=0;
const clocked=passerScope(async()=>()=>({}),()=>{},()=>{},()=>{},()=>now);
clocked.update(4n,row(1n));
now=33;
clocked.update(4n,{look:1n,tick:2n,pose:{translation:{x:1.05,y:0,z:0}}});
const slot=clocked.slots.get(4n);
assert.ok(Math.abs(strideSpeed(slot,now)-1.5)<1e-6);
assert.equal(strideSpeed(slot,now+101),0);

const poseAt=(tick,x)=>({look:7n,tick,pose:{translation:{x,y:0,z:0}}});
clocked.update(5n,poseAt(100n,0));
clocked.update(5n,poseAt(110n,1));
clocked.update(5n,poseAt(105n,1));
assert.equal(clocked.slots.get(5n).row.tick,110n);
clocked.update(5n,poseAt(undefined,1));
clocked.update(5n,poseAt(111n,1.1));
assert.ok(Math.abs(clocked.slots.get(5n).speed-3)<1e-6);
clocked.clear();
assert.equal(clocked.slots.size,0);
clocked.update(5n,poseAt(5n,10));  // Fresh connection admits the same public ID on a new incarnation.
assert.equal(clocked.slots.get(5n).baseline.tick,5n);
assert.equal(clocked.slots.get(5n).speed,0);

// A fresh step can arrive before its transform, or trail the pose by two ticks.
const remote=(tick,x)=>({...poseAt(tick,x),player:true,regional:true});
clocked.update(6n,remote(1n,0));
const player=clocked.slots.get(6n);
const initial=gaitPhase(player);
player.landing={...remote(2n,.04),sequence:1};
assert.equal(gaitPhase(player),initial);
clocked.update(6n,remote(2n,.04));
const right=gaitPhase(player);
assert(Math.abs(right-initial+.5)<1e-10);
assert.equal(player.landing,undefined);
clocked.update(6n,remote(4n,.12));
const advanced=gaitPhase(player);
assert(advanced>right);
player.landing={...remote(2n,.04),sequence:1};
assert(Math.abs(gaitPhase(player)-advanced)<1e-10);
player.landing={...remote(1n,0),sequence:2};
assert.equal(gaitPhase(player),advanced);
clocked.update(6n,remote(5n,10));
assert.equal(gaitPhase(player),initial);
clocked.update(6n,remote(6n,10.05));
assert.notEqual(gaitPhase(player),initial);
clocked.update(6n,remote(17n,10.1));
assert.equal(gaitPhase(player),initial);

// A stationary discontinuity has no residual speed. A fresh running
// cycle must move forward continuously across both flight intervals.
assert.equal(player.speed,0);
let previous=gaitPhase({phase:0,speed:4}),total=0;
for(let i=1;i<=2000;i++){
  const phase=gaitPhase({phase:i/2000,speed:4});
  const delta=(phase-previous+1)%1;
  assert(delta>0 && delta<.0015);
  total+=delta;
  previous=phase;
}
assert(Math.abs(total-1)<1e-10);
const running=(tick,x)=>({...remote(tick,x),speed:4});
clocked.update(7n,running(50n,0));
clocked.update(7n,running(52n,8/30));
const jogger=clocked.slots.get(7n);
const before=gaitPhase(jogger);
jogger.landing={...running(50n,0),sequence:8};
assert.equal(gaitPhase(jogger),before);
clocked.update(7n,remote(53n,8/30+.04));
assert.ok(jogger.phase>8/30/3.18,'switching pace keeps fractional progress');

// Projection changes only the draw copy. Missing frames cannot accumulate
// distance or replay contacts, and a stop corrects the complete lead.
const projected=(slot,at)=>{
  const point={...slot.row.pose.translation};
  const progress=presentPlayer(slot,point,at);
  return {point,progress};
};
clocked.update(8n,remote(80n,0));
clocked.update(8n,remote(81n,4/30));
const lead=clocked.slots.get(8n);
const receipt=lead.received,start=projected(lead,receipt);
assert.equal(start.point.x,4/30);
assert.equal(projected(lead,receipt-1).point.x,start.point.x);
assert(Math.abs(projected(lead,receipt+1000/120).point.x-5/30)<1e-10);
const bound=projected(lead,receipt+1000/30);
assert(Math.abs(bound.point.x-8/30)<1e-10);
assert.deepEqual(projected(lead,receipt+1000),bound);
assert.equal(lead.phase,start.progress);
assert.equal(lead.row.pose.translation.x,start.point.x);
clocked.update(8n,remote(82n,4/30));
assert.deepEqual(projected(lead,receipt+100),start);
clocked.update(8n,remote(85n,.32));
assert.equal(projected(lead,receipt+50).point.x,.32);
clocked.update(8n);
clocked.update(8n,remote(90n,6));
assert.equal(projected(clocked.slots.get(8n),receipt+50).point.x,6);
assert.equal(projected(clocked.slots.get(5n),receipt+50).point.x,10);

// Projection cannot create a landing in the absence of a new packet.
const edge=passerScope(async()=>()=>({}),()=>{},()=>{},()=>{},()=>now);
edge.update(1n,remote(1n,0));
edge.update(1n,remote(2n,.04));
const moving=edge.slots.get(1n);
moving.landing={...remote(2n,.04),sequence:1,speed:1.2};
assert.deepEqual(projected(moving,now+20),projected(moving,now));
edge.update(1n,remote(3n,.08));
assert(projected(moving,now+20).point.x>.08);
moving.phase=.99;
assert.deepEqual(projected(moving,now+20),projected(moving,now));
edge.update(1n,remote(4n,.08));
assert.equal(projected(moving,now+1000).point.x,.08);

// A straight run can bridge 50 ms, up to 20 cm even if the next
// packet never arrives. Never project into the next half cycle.
const run=passerScope(async()=>()=>({}),()=>{},()=>{},()=>{},()=>now);
for(let tick=0;tick<3;tick++) run.update(1n,remote(BigInt(tick),tick*4/30));
const runner=run.slots.get(1n);
assert(runner.motion.steady);
const atRest=projected(runner,now);
assert(Math.abs(projected(runner,now+1000).point.x-atRest.point.x-.2)<1e-9);
for(const phase of [.46,.96]){
  runner.phase=phase;
  assert(Math.abs(projected(runner,now+1000).progress-phase-.02)<1e-9);
}
runner.phase=.99;
assert.deepEqual(projected(runner,now+50),projected(runner,now));
run.update(1n,remote(3n,8/30));
assert.equal(projected(runner,now+50).point.x,8/30);
run.update(1n,remote(4n,12/30));
assert(!runner.motion.steady);
run.update(1n,remote(5n,8/30));
assert(!runner.motion.steady);
now+=101;
run.update(1n,remote(6n,4/30));
assert(!runner.motion.steady);
