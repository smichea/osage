// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {createWalker,walkCamera} from './walker.js';
import {WalkPrediction} from './prediction.js';
import {createDoorMotion,DoorPanelState,nearDoorThreshold,DoorFeedback} from './door-motion.js';
import {installBollard} from './bollard-view.js';
import {Scene} from 'three';

const feedback=new DoorFeedback();
const unchanged=[2n,.4,.1,true];
for(const state of [[3n,.4,.1,true],[2n,.6,.1,true],[2n,.4,.2,true],[2n,.4,.1,false]]){
  feedback.arm(2n,.4,.1);
  assert(!feedback.take(...state));
  assert(!feedback.take(...unchanged));
}
feedback.arm(2n,.4,.1);
assert(feedback.take(...unchanged));
assert(!feedback.take(...unchanged));
feedback.arm(2n,.4,.1);
feedback.clear();
assert(!feedback.take(...unchanged));

const [manifestFile,wasmFile]=process.argv.slice(2);
const bytes=await readFile(manifestFile), manifest=JSON.parse(bytes);
const hash=b=>createHash('sha256').update(b).digest('hex');
assert(manifestFile.endsWith(hash(bytes)+'.json'));
async function file(name) {
  const f=manifest.files[name], raw=await readFile(join(dirname(dirname(manifestFile)),f.path));
  assert.equal(hash(raw),f.sha256);
  return raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength);
}
const role=async name=>JSON.parse(new TextDecoder().decode(await file(name)));
const [route,contact,spec,room,module]=await Promise.all([role('route'),role('contact'),role('door'),
  role('doorAcoustics'),readFile(wasmFile).then(b=>WebAssembly.compile(b))]);
const shape={module,spec}, dryWalk=await createWalker(route,contact), walk=await createWalker(route,contact,shape);
const bollard=await role('bollard'), scope=new AbortController();
const setBollard=await installBollard({json:role,file,sha256:k=>manifest.files[k].sha256},
  walk,new Scene(),scope.signal,undefined,module);
const [bx,by,bz]=bollard.anchor_m;
const place=detached=>setBollard({anchor:{x:bx,y:by,z:bz},model:bollard.model_sha256,
  state:{revision:detached?1n:0n,detached}});
place(false);
const centre=room.rooms[0].origin_m,yaw=spec.frame_yaw_deg*Math.PI/180,s=Math.sin(yaw),c=Math.cos(yaw);
const here=(x,z)=>({x:centre[0]+x*c+z*s,y:centre[1],z:centre[2]-x*s+z*c});
const threshold=room.panel_corners_m.closed;
assert(nearDoorThreshold(threshold,here(0,-1.9)));
assert(nearDoorThreshold(threshold,here(0,1.9)));
assert(!nearDoorThreshold(threshold,here(0,-3)));
assert(!nearDoorThreshold(threshold,here(4,0)));
assert(!nearDoorThreshold(threshold,{...here(0,0),y:centre[1]+5}));
assert(!nearDoorThreshold(threshold,undefined));
const station=p=>(p.x-centre[0])*s+(p.z-centre[2])*c;
const closed={id:spec.id,open:false,revision:0n,ownerEpoch:1n},open={...closed,open:true,revision:1n};
// A Worker may receive the old snapshot before the contact mesh loads.
const early=new DoorPanelState();
early.observe({...closed,revision:2n},4n);
early.observe(undefined);
early.observe(open,4n);
const latePanel=createDoorMotion(shape,.30,1.74,early);
assert.equal(latePanel.state.pose.open,undefined);
latePanel.state.observe({...open,revision:3n,ownerEpoch:0n},4n);
assert.equal(latePanel.state.pose.open,undefined);
latePanel.state.observe({...closed,revision:2n},4n);
assert.equal(latePanel.state.pose.open,false);
latePanel.state.observe(open,5n);
assert.equal(latePanel.state.pose.open,true);
const samples={};
function cross(walker,sign) {
  walker.reset(here(0,-sign*.9));
  let p;
  for (let i=0;i<90;i++) p=walker.move(sign*s*1.4/60,sign*c*1.4/60);
  return station(p);
}
// A server correction spanning the entire mapped passage must stop the
// camera independently of where the prediction capsule ended up.
const camera=walkCamera(walk);
function eyeCross(sign) {
  camera.reset();
  camera.sample(here(0,-sign*.9),yaw,0,false,0);
  return station(camera.sample(here(0,sign*.9),yaw,0,false,16));
}
samples.eyeUnknown=eyeCross(1);
samples.unknown=cross(walk,1);
walk.doorPanel.observe(closed);samples.closed=cross(walk,1);samples.reverseClosed=cross(walk,-1);
samples.eyeClosed=eyeCross(1);
samples.eyeReverseClosed=eyeCross(-1);
walk.doorPanel.observe(open);
samples.eyeOpen=eyeCross(1);
samples.eyeReverseOpen=eyeCross(-1);
samples.open=cross(walk,1);samples.reverseOpen=cross(walk,-1);
samples.noPanel=cross(dryWalk,1);
const near=(a,b,tol=1e-4)=>assert.ok(Math.abs(a-b)<tol,`${a} vs ${b} (tolerance ${tol})`);
near(samples.eyeUnknown,samples.eyeClosed);
near(samples.eyeClosed,-.2225,.002);
near(samples.eyeReverseClosed,.2225,.002);
near(samples.eyeOpen,.9);
near(samples.eyeReverseOpen,-.9);
near(samples.unknown,samples.closed);
near(samples.closed,-.3225,.002);near(samples.reverseClosed,.3225,.002);
near(samples.open,samples.noPanel);
assert(samples.open>1 && samples.reverseOpen < -1);

// The door instance must not overwrite the independently prepared road/bollard
// instance in the same walker. Both implementations use the same Wasm module.
function nearBollard() {
  walk.reset({x:bx,y:by+.01,z:bz-1});
  let p;
  for(let i=0;i<90;i++)p=walk.move(0,1/45);
  return p.z-bz;
}
samples.anchoredBollard=nearBollard();
place(true);
samples.detachedBollard=nearBollard();
assert(samples.anchoredBollard<-.20 && samples.detachedBollard>samples.anchoredBollard+.04);
near(cross(walk,1),samples.open);
const across=[here(-.35,1),here(-1.2,1)];
const unconfigured=createDoorMotion({spec,available:false},.30,1.74);
assert.strictEqual(unconfigured.step(...across,unconfigured.state.pose),across[1]);
const state=walk.doorPanel;
// The region advertises paris.door/1 only when a door store exists. A region
// without the store accepts the same geometry as a historical visit.
state.announce(false);state.observe(undefined);state.observe(closed);
samples.regionWithoutDoor=cross(walk,1);near(samples.regionWithoutDoor,samples.noPanel);
state.announce(true);assert.equal(state.pose.open,undefined);
near(cross(walk,1),samples.unknown);
state.observe(open);
state.observe(closed);assert.equal(state.pose.open,true);
state.observe({...open,open:false});assert.equal(state.pose.open,true);
state.observe(undefined);assert.equal(state.pose.open,undefined);
state.observe(closed);assert.equal(state.pose.open,undefined);
state.observe(open);assert.equal(state.pose.open,true);
state.observe({...open,revision:2n,ownerEpoch:0n});assert.equal(state.pose.revision,1n);
const independent=createDoorMotion(shape,.30,1.74);
const known=independent.step(...across,open), unknown=independent.step(...across,independent.state.pose);
near(known.x,unknown.x);near(known.z,unknown.z);
assert(Math.hypot(known.x-across[1].x,known.z-across[1].z)>.5);
assert.deepEqual(independent.step(...across,closed),across[1]);

const reclosed={...closed,revision:2n},reopened={...open,revision:3n},shut={...closed,revision:4n};
state.observe(reclosed);
const predicted=new WalkPrediction(walk,42n,{...here(0,-.39),applied:0n});
const input={forward:1,right:0,heading:yaw+Math.PI},positions=[];
for(let i=0;i<12;i++) {
  if (i===6) state.observe(reopened);
  predicted.step(input);
  positions.push({...predicted.position});
}
const last=positions.at(-1), ack={...positions[1],applied:2n};
state.observe(shut);
predicted.reconcile(ack);
near(station(predicted.position),station(last));
assert(station(last)>-.22);
assert.deepEqual(predicted.panelHistory.map(v=>v.revision),[2n,2n,2n,2n,3n,3n,3n,3n,3n,3n]);
predicted.send({sendWalk(actor,first,steps){
  assert.equal(actor,42n);assert.equal(first,3n);assert.equal(steps.length,10);
  for(const row of steps)assert.strictEqual(row,input);
}});
const currentOnly=new WalkPrediction(walk,42n,ack);
for(let i=0;i<10;i++)currentOnly.step(input);
assert(station(last)-station(currentOnly.position)>.10);
// The new player predicts motion opposite to the confirmed path. Only
// the display is still on the original side when the leaf closes.
const recovery=[];
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
let revision=shut.revision;
for(const sign of [-1,1]) for(const count of [22,46]) for(const hz of [30,60,120]) for(const extra of [0,48]) {
  const opening={...open,revision:++revision};
  state.observe(opening);
  const start={...here(0,0),applied:10n};
  const candidate=new WalkPrediction(walk,42n,start,{initialRecovery:true});
  const control=new WalkPrediction(dryWalk,42n,start,{initialRecovery:true});
  const stride=1.4/60;
  const wrong={...input,forward:-sign};
  for(let i=0;i<count;i++) {
    candidate.step(wrong);
    control.step(wrong);
  }
  let shown=candidate.display(1/60);
  near(distance(shown,control.display(1/60)),0);
  assert(sign*station(shown)<-.45);
  const stop={...here(0,sign*count*stride),applied:start.applied+BigInt(count)};
  state.observe({...closed,revision:++revision});
  for(const model of [candidate,control]) {
    model.reconcile(stop);
    assert.equal(model.pending.length,0);
    near(distance(model.display(0),shown),0);
  }
  let minGap=Infinity,maxFrame=0,steps=0,target=stop;
  const side=point=>-sign*station(point);
  for(let frame=0;frame<hz;frame++) {
    if(frame===Math.floor(hz/3)) state.observe(undefined);
    if(frame===Math.floor(hz/2)) state.observe(opening); // obsolete open
    if(frame===Math.floor(2*hz/3)) state.observe({...closed,revision});
    // The confirmed walker may keep moving while the view waits.
    const due=Math.min(extra,Math.floor(frame*60/hz)-10);
    while(steps<due) {
      const fresh={...input,forward:sign};
      candidate.step(fresh);
      control.step(fresh);
      near(distance(candidate.position,control.position),0);
      steps++;
      if(steps%2===0) {
        target={...here(0,sign*(count+steps)*stride),applied:stop.applied+BigInt(steps)};
        const before=candidate.display(0);
        for(const model of [candidate,control]) model.reconcile(target);
        near(distance(before,candidate.display(0)),0);
      }
    }
    const dt=frame ? 1/hz : .7;
    const next=candidate.display(dt);
    control.display(dt);
    // Both endpoints are on the same side of the panel plane. The signed
    // distance is affine along the entire displayed segment.
    minGap=Math.min(minGap,Math.min(side(shown),side(next))-.30-spec.size[2]/2);
    maxFrame=Math.max(maxFrame,distance(shown,next));
    shown=next;
  }
  assert.equal(steps,extra);
  // An equal-sequence refinement is a real pose update. It should leave
  // the displayed point on the near side even with a large separation.
  const refined={...target,x:target.x+.0005};
  candidate.reconcile(refined);
  near(distance(candidate.display(0),shown),0);
  candidate.reconcile(target);
  near(distance(candidate.display(0),shown),0);
  const held=distance(shown,target);
  assert(side(control.display(0))<-.45,'control did not cross the doorway');
  assert(minGap>.002 && minGap<.005,'display clearance '+minGap);
  assert(held>.8 && distance(candidate.position,target)===0);
  state.observe({...open,revision:++revision});
  near(distance(candidate.display(0),shown),0);
  let frames=0;
  while(distance(shown,target)>=.001 && frames<2*hz) {
    const next=candidate.display(1/hz);
    maxFrame=Math.max(maxFrame,distance(shown,next));
    shown=next;
    frames++;
  }
  assert(maxFrame<.181 && distance(shown,target)<.001 && !candidate.lastDisplay);
  recovery.push({sign,count,hz,extra,minGap,held,maxFrame,frames});
}
// A closure can itself overlap the displayed capsule. Do not eject the
// viewer, or advance deeper into the panel before the next open revision.
const overlaps=[];
for(const sign of [-1,1]) {
  state.observe({...open,revision:++revision});
  const p=new WalkPrediction(walk,42n,{...here(0,0),applied:0n},{initialRecovery:true});
  for(let i=0;i<22;i++) p.step({...input,forward:-sign});
  p.display(1/60);
  const target={...here(0,sign*22*1.4/60),applied:22n};
  p.reconcile(target);
  p.display(.7);
  const atClosure=p.display(1/60);
  const depth=.30+spec.size[2]/2+sign*station(atClosure);
  assert(depth>.1 && depth<.2);
  state.observe({...closed,revision:++revision});
  for(let i=0;i<60;i++) near(distance(p.display(1/60),atClosure),0);
  state.observe({...open,revision:++revision});
  for(let i=0;i<60;i++) p.display(1/60);
  assert(distance(p.display(0),target)<.001 && !p.lastDisplay);
  overlaps.push({sign,depth});
}
// Frequent two-step confirmations can spend the offset faster than it
// builds. Even a correction below 180 mm must stop at a newly closed leaf.
const incremental=[];
for(const sign of [-1,1]) {
  state.observe({...open,revision:++revision});
  const p=new WalkPrediction(walk,42n,{...here(0,-sign*.34),applied:0n},{initialRecovery:true});
  for(let i=0;i<48;i++) p.step({...input,forward:sign});
  assert(sign*station(p.display(1/60))>.77);
  state.observe({...closed,revision:++revision});
  const target=here(0,-sign*(.30+spec.size[2]/2));
  let minimum=Infinity;
  for(let applied=2;applied<=48;applied+=2) {
    p.reconcile({...target,applied:BigInt(applied)});
    for(let i=0;i<2;i++) minimum=Math.min(minimum,sign*station(p.display(1/60)));
  }
  assert(Math.abs(minimum-.3255)<.001,'incremental station '+minimum);
  near(distance(p.position,target),0);
  state.observe({...open,revision:++revision});
  for(let i=0;i<60;i++) p.display(1/60);
  assert(distance(p.display(0),target)<.001 && !p.lastDisplay);
  incremental.push({sign,minimum});
}
scope.abort();
console.log(JSON.stringify({manifest:hash(bytes),stations_m:samples,recovery,overlaps,incremental,acknowledged:2,replayed:10,
  replay_m:station(predicted.position),currentRevisionOnly_m:station(currentOnly.position)}));
