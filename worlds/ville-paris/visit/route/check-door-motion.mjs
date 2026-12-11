// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {createWalker} from './walker.js';
import {WalkPrediction} from './prediction.js';
import {createDoorMotion} from './door-motion.js';
import {installBollard} from './bollard-view.js';
import {Scene} from 'three';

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
const station=p=>(p.x-centre[0])*s+(p.z-centre[2])*c;
const closed={id:spec.id,open:false,revision:0n,ownerEpoch:1n},open={...closed,open:true,revision:1n};
const samples={};
function cross(walker,sign) {
  walker.reset(here(0,-sign*.9));
  let p;
  for (let i=0;i<90;i++) p=walker.move(sign*s*1.4/60,sign*c*1.4/60);
  return station(p);
}
samples.unknown=cross(walk,1);
walk.doorPanel.observe(closed);samples.closed=cross(walk,1);samples.reverseClosed=cross(walk,-1);
walk.doorPanel.observe(open);samples.open=cross(walk,1);samples.reverseOpen=cross(walk,-1);
samples.noPanel=cross(dryWalk,1);
const near=(a,b,tol=1e-4)=>assert.ok(Math.abs(a-b)<tol,`${a} vs ${b} (tolerance ${tol})`);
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
const across=[here(-.35,1),here(-1.2,1)];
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
scope.abort();
console.log(JSON.stringify({manifest:hash(bytes),stations_m:samples,acknowledged:2,replayed:10,
  replay_m:station(predicted.position),currentRevisionOnly_m:station(currentOnly.position)}));
