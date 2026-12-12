// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// node check-shared.mjs DESCRIPTOR_SET (buf build worlds/paris/world/proto --as-file-descriptor-set -o FILE)
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {create, createFileRegistry, fromBinary, toBinary} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import {components, types, v0} from '@osage/sdk';
import {WalkPrediction, stepTime} from './prediction.js';
import {createWalker} from './walker.js';
import {joinVisit, openContent} from './shared.js';
import {openReplay} from './content.js';

// The captured WS reconciliation at 753 on triangle 241 of Grenelle's road.
{
  const positions = [
    64.60941314697266,-0.7696138620376587,77.32041931152344,
    59.27281188964844,-0.7696138620376587,80.7618179321289,
    61.48174285888672,-0.7362920641899109,84.18721771240234,
  ];
  const route = {scene_sha256:'episode', route:[{xz:[60.59,80.73], y:-0.764}]};
  const mesh = {scene_sha256:'episode', shapes:[{name:'road', positions, indices:[0,1,2]}]};
  const walker = await createWalker(route, mesh);
  const pose = (n,x,y,z) => ({applied:BigInt(n),x,y,z});
  const positionError = (a,b) => Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
  const start = pose(751,60.57133865356445,-0.7643893957138062,80.6848373413086);
  const at753 = pose(753,60.59341812133789,-0.7640091776847839,80.72594451904297);
  const at755 = pose(755,60.61549758911133,-0.7636289596557617,80.76705169677734);
  const at771 = pose(771,60.79213333129883,-0.7605868577957153,81.09590911865234);
  const prediction = new WalkPrediction(walker,3n,start);
  const input = {forward:1,right:0,heading:-2.648833794480843};
  for (let n=752; n<=766; n++) prediction.step(input);
  const before = prediction.position;
  prediction.reconcile(at753);
  assert.equal(prediction.pending.length,13);
  assert(positionError(before,prediction.position)<.003, 'ground contact stalled the 13-step replay');
  for (let n=767; n<=771; n++) prediction.step(input);
  assert(positionError(prediction.position,at771)<.003, 'fresh numbered inputs stalled on the road');
  prediction.reconcile(at755);
  assert.equal(prediction.pending.length,16);
  assert(positionError(prediction.position,at771)<.003);
}

// Vertical and over-steep obstructions still limit the capsule on supported ground.
{
  const route = {scene_sha256:'wall',route:[{xz:[0,0],y:0}]};
  const face = (name,positions) => ({name,positions,indices:[0,1,2,0,2,3]});
  const shapes = [face('floor',[-2,0,-2, -2,0,2, 2,0,2, 2,0,-2]),
                  face('wall',[-2,0,1.2, -2,2,1.2, 2,2,1.2, 2,0,1.2])];
  const walker = await createWalker(route,{scene_sha256:'wall',shapes});
  let feet;
  for (let i=0; i<120; i++) feet=walker.move(0,1.4*stepTime);
  assert(feet.grounded && feet.z>.86 && feet.z<.91, 'capsule must stop before the solid wall');
  const ramp = [face('floor',[-2,0,-2, -2,0,.9, 2,0,.9, 2,0,-2]),
                face('steep',[-2,0,.9, -2,2,1.4, 2,2,1.4, 2,0,.9])];
  const climber = await createWalker(route,{scene_sha256:'wall',shapes:ramp});
  for (let i=0; i<120; i++) feet=climber.move(0,1.4*stepTime);
  assert(feet.grounded && feet.support==='floor' && feet.z>.6 && feet.z<.7 && feet.y<.02,
         'capsule must remain on the floor before the 76-degree rise');
}

const descriptors = fromBinary(FileDescriptorSetSchema, await readFile(process.argv[2]));
const registry = createFileRegistry(descriptors);
const encode = (schema, obj) => toBinary(schema, create(schema, obj));
const world = registry.getMessage('paris.v1.World');
const door = registry.getMessage('paris.v1.DoorState');
const action = registry.getMessage('paris.v1.DoorSet');
const id = 'grenelle-door', sockets = [], writes = [];
const journal = new Map();
Object.defineProperty(globalThis, 'sessionStorage', {value:{
  getItem:key => journal.get(key) ?? null, setItem:(key,value) => journal.set(key,value),
},configurable:true});
let who = 'browser-fixture', level = v0.AssuranceLevel.A1;
let digest = new Uint8Array(32).fill(0x11);
const base = 'http://localhost:8000/';
let view, advertisedOwnerEpoch;
let nextRefusal, doorFirst = false;

class TestSocket extends EventTarget {
  constructor() {
    super();
    sockets.push(this);
    queueMicrotask(() => this.dispatchEvent(new Event('open')));
  }
  deliver(type, value) {
    const data = encode(v0.ServerMessageSchema, {message:{case:type,value}});
    this.dispatchEvent(new MessageEvent('message', {data}));
  }
  send(bytes) {
    const {message} = fromBinary(v0.ClientMessageSchema, bytes);
    if (message.case === 'actionRequest') writes.push(message.value);
    if (message.case === 'intent') (this.intents ??= []).push(message.value);
    if (message.case !== 'hello') return;
    this.displayOffer=message.value.capabilities.suffixComponents;
    queueMicrotask(() => {
      if (nextRefusal !== undefined) {
        this.deliver('goodbye', {reason:nextRefusal});
        nextRefusal = undefined;
        return;
      }
      this.deliver('welcome', {identity:{level,perWorldId:who}, world:{contentBaseUrl:base},
        schemas:{descriptors,types:[{id:1,name:'paris.world/1'},{id:2,name:'paris.door/1'},
          {id:3,name:types.controller},{id:4,name:types.transform},{id:5,name:'paris.walk_steps/1'},{id:6,name:'paris.walk_pose/1'},{id:7,name:'paris.walker/1'}]}});
      const section={entity:3n, components:[{type:1,value:encode(world, {manifestSha256:digest})}]};
      const leaf={entity:4n, components:[{type:2,value:encode(door, {id,open:false,revision:2n,ownerEpoch:advertisedOwnerEpoch,
        ownerRegion:advertisedOwnerEpoch===undefined?undefined:'A'})}]};
      for (const entity of doorFirst ? [leaf,section] : [section,leaf]) this.deliver('entityEnter',entity);
    });
  }
  close() { this.dispatchEvent(new Event('close')); }
}
globalThis.WebSocket = TestSocket;
const visit = joinVisit('ws://localhost', 'websocket', 'fixture', snapshot => { view=snapshot; });
try {
  const descriptor = await visit.descriptor;
  assert.equal(descriptor.digest, '11'.repeat(32));
  visit.ready();
  assert.equal(view.enabled, true);
  assert.equal(view.entity, 4n);
  visit.onTag((game,connected)=>{if (connected) assert.equal(game,undefined);});
  assert.equal(visit.tagReady,false);
  const grants = [];
  visit.onWalk((entity, pose)=>grants.push([entity,pose]));
  const controller = {type:3,value:encode(components.ControllerSchema,{perWorldId:who})};
  const transform = {type:4,value:encode(components.TransformSchema,{translation:{x:10,y:2,z:3}})};
  const grantSocket=sockets[0];
  assert.deepEqual(grantSocket.displayOffer,[]);
  const walker = {type:7,value:encode(registry.getMessage('paris.v1.Walker'),{look:71n})};
  const other = {type:3,value:encode(components.ControllerSchema,{perWorldId:'another-tab'})};
  const walkers = new Map();
  grantSocket.deliver('entityEnter',{entity:71n,components:[walker,transform,other]});
  visit.onDistrictWalker((id,row)=>{if(row) walkers.set(id,row); else walkers.delete(id);});
  assert.equal(walkers.get(71n)?.player,true);
  assert.equal(walkers.get(71n).look,71n);
  grantSocket.deliver('componentChanged',{entity:71n,component:controller});
  assert.equal(walkers.has(71n),false);
  grantSocket.deliver('componentChanged',{entity:71n,component:other});
  assert.equal(walkers.get(71n)?.pose.translation.x,10);
  grantSocket.deliver('entityLeave',{entity:71n});
  assert.equal(walkers.size,0);
  grantSocket.deliver('entityEnter',{entity:8n,components:[controller]});
  assert.equal(grants.at(-1)[0],undefined);
  grantSocket.deliver('state',{tick:12n,values:[{entity:8n,component:transform}]});
  assert.equal(grants.at(-1)[0],8n);
  assert.equal(grants.at(-1)[1].x,10);
  grantSocket.deliver('entityLeave',{entity:8n});
  assert.equal(grants.at(-1)[0],undefined);
  // A re-grant can arrive with an acknowledged pose before the new transform.
  const poseSchema=registry.getMessage('paris.v1.WalkPose');
  grantSocket.deliver('entityEnter',{entity:9n,components:[controller]});
  grantSocket.deliver('state',{tick:15n,values:[{entity:9n,component:{type:6,
    value:encode(poseSchema,{applied:7n,x:12,y:2,z:3})}}]});
  assert.equal(grants.at(-1)[0],9n);
  assert.equal(grants.at(-1)[1].applied,7n);
  const admissionField = poseSchema.fields.find(f=>f.number===5 && f.localName==='admittedThrough');
  if (process.argv.includes('--require-admission')) assert(admissionField,'expected WalkPose field 5 in the test descriptor');
  if (admissionField) {
    // The real SDK decodes this controlled actor's WalkPose and the real visit
    // serializes the resulting WalkSteps inside its outgoing Intent.
    const walker={reset(){},move(){return {x:12,y:2,z:3,grounded:true};}};
    const p=new WalkPrediction(walker,9n,grants.at(-1)[1],{admittedPrefix:true});
    const input={forward:1,right:0,heading:1,run:false};
    for(let i=0;i<24;i++) p.step(input);
    visit.onWalk((entity,pose)=>{
      grants.push([entity,pose]);
      if(entity===p.entity && pose) p.reconcile(pose);
    });
    grantSocket.deliver('state',{tick:16n,values:[{entity:9n,component:{type:6,
      value:encode(poseSchema,{applied:9n,x:12,y:2,z:3,admittedThrough:31n})}}]});
    assert.equal(grants.at(-1)[1].admittedThrough,31n);
    for(let i=0;i<26;i++) p.step(input);
    const stepSchema=registry.getMessage('paris.v1.WalkSteps');
    for(const [first,last] of [[32n,55n],[10n,33n],[32n,55n]]) {
      p.send(visit);
      const intent=grantSocket.intents.at(-1);
      assert.equal(intent.entity,9n);
      assert.equal(intent.sequence,last);
      assert.equal(intent.input.type,5);
      const packet=fromBinary(stepSchema,intent.input.value);
      assert.equal(packet.first,first);
      assert.equal(packet.steps.length,24);
      assert(packet.steps.every(command=>command.heading===1 && command.forward===1));
    }
    assert.equal(p.applied,9n);
    assert.equal(p.pending.length,48);
  }
  grantSocket.deliver('entityLeave',{entity:9n});
  assert.equal(grants.at(-1)[0],undefined);
  visit.submit();
  assert.equal(view.enabled, false);
  const initial = writes[0];
  assert.equal(initial.action, 'paris.door.set/1');
  const args = fromBinary(action, initial.arguments);
  assert.equal(args.id, id);
  assert.equal(args.expectedRevision, 2n);
  assert.equal(args.open, true);
  nextRefusal = v0.GoodbyeReason.DUPLICATE_SESSION;
  sockets[0].close();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(view.state, undefined);
  assert.equal(view.entity, undefined);
  const timeout = Date.now() + 5000;
  while (!view.receipt && Date.now() < timeout) await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(sockets.length, 3);
  assert.equal(writes.length, 1);
  assert.equal(view.receipt, true);
  sockets.at(-1).deliver('componentChanged', {entity:4n,component:{type:2,value:encode(door,{id,open:false,revision:4n})}});
  visit.submit();
  assert.deepEqual(writes[1], initial);
  sockets.at(-1).deliver('actionResult',{requestId:initial.requestId,status:v0.ActionStatus.OK,result:encode(door,{id,open:true,revision:3n})});
  assert.equal(view.state.revision, 4n);
  assert.equal(view.state.open, false);
  assert.equal(view.pending,false);
  digest = new Uint8Array(32).fill(0x22);
  sockets.at(-1).deliver('componentChanged', {entity:3n,component:{type:1,value:encode(world,{manifestSha256:digest})}});
  assert.equal(view.enabled, false);
  assert.equal(view.state, undefined);
  assert.equal(view.digest, undefined);
  assert.equal(view.reloadRequired, true);
} finally { visit.stop(); }

// A gateway that does not select the offered encoding continues to serve the ordinary visit.
doorFirst = true;
const fresh = joinVisit('ws://localhost', 'websocket', 'fixture', snapshot => { view=snapshot; },undefined,{compactDisplay:true});
try {
  assert.equal((await fresh.descriptor).digest, '22'.repeat(32));
  assert.deepEqual(sockets.at(-1).displayOffer,['paris.tag_display/1']);
  assert.equal(view.state, undefined);
  fresh.ready();
  assert.equal(view.digest, '22'.repeat(32));
  assert.equal(view.state.id, id);
  assert.equal(view.enabled, true);
  assert.equal(view.message, '');
} finally { fresh.stop(); doorFirst = false; }

nextRefusal = v0.GoodbyeReason.UNAUTHENTICATED;
const refused = joinVisit('ws://localhost', 'websocket', 'fixture', () => {});
try {
  await assert.rejects(refused.descriptor, error => error.reason === v0.GoodbyeReason.UNAUTHENTICATED);
} finally { refused.stop(); }

// A full tab reload creates a fresh SDK while retaining this tab's action journal.
async function reopen(url = 'ws://localhost') {
  const session = joinVisit(url, 'websocket', 'private-test-credential', snapshot => {view=snapshot;});
  await session.descriptor;
  assert.equal(view.state, undefined);
  session.ready();
  return session;
}
async function closePage(session) {
  session.stop();
  await new Promise(resolve => setTimeout(resolve, 0));
}
digest = new Uint8Array(32).fill(0x33);
let reload = await reopen();
reload.submit();
const savedRequest = writes.at(-1), n = writes.length;
for (const [key,value] of journal) {
  const entry=JSON.parse(value);
  if (entry.pending) { delete entry.pending.entity; journal.set(key,JSON.stringify(entry)); }
}
assert.equal(JSON.stringify([...journal]).includes('private-test-credential'), false);
await closePage(reload);
who = 'another-player';
reload = await reopen();
assert.equal(Boolean(view.receipt),false);
await closePage(reload);
who = 'browser-fixture';
level = v0.AssuranceLevel.A0;
reload = await reopen();
assert.equal(view.enabled,false);
reload.submit();
assert.equal(writes.length,n);
await closePage(reload);
level = v0.AssuranceLevel.A1;
reload = await reopen('ws://elsewhere');
assert.equal(Boolean(view.receipt),false);
await closePage(reload);
digest = new Uint8Array(32).fill(0x44);
reload = await reopen();
assert.equal(Boolean(view.receipt),false);
await closePage(reload);
digest = new Uint8Array(32).fill(0x33);
reload = await reopen();
assert.equal(view.receipt,true);
assert.equal(writes.length,n);
reload.submit();
assert.deepEqual(writes.at(-1),savedRequest);
sockets.at(-1).deliver('actionResult',{requestId:savedRequest.requestId,status:v0.ActionStatus.OK,
  result:encode(door,{id,open:true,revision:3n})});
await closePage(reload);
reload = await reopen();
assert.equal(Boolean(view.receipt),false);
reload.submit();
assert.equal(writes.at(-1).requestId,savedRequest.requestId+1n);
assert.equal(fromBinary(action,writes.at(-1).arguments).incarnation,fromBinary(action,savedRequest.arguments).incarnation);
await closePage(reload);

// A durable door reply can overtake the entire region tick. Draw only its replicated projection.
{
  const url='ws://held-door';
  const waiting=await reopen(url);
  waiting.submit();
  const first=writes.at(-1);
  const sock=sockets.at(-1);
  const answer=(request,open,revision)=>sock.deliver('actionResult',{requestId:request.requestId,status:v0.ActionStatus.OK,
    result:encode(door,{id,open,revision})});
  assert.equal(view.pending,true);
  sock.deliver('actionResult',{requestId:first.requestId,status:v0.ActionStatus.UNKNOWN,reason:'door owner unavailable'});
  assert.equal(view.receipt,true);
  waiting.submit();
  assert.deepEqual(writes.at(-1),first);
  answer(first,true,3n);
  assert.equal(view.pending,false);
  assert.equal(view.state.revision,2n,'a durable receipt must not advance the replicated hinge');
  assert.equal(view.confirmation.revision,3n);
  assert.equal(view.sceneBehind,true);
  assert.equal(view.state.open,false);
  assert.equal(view.actionOpen,true);
  await closePage(waiting);
  const resumed=await reopen(url);
  try {
    assert.equal(view.confirmation.revision,3n);
    assert.equal(view.sceneBehind,true);
    resumed.submit();
    const inverse=writes.at(-1);
    const args=fromBinary(action,inverse.arguments);
    assert.equal(args.expectedRevision,3n);
    assert.equal(args.open,false);
    const next=sockets.at(-1);
    next.deliver('actionResult',{requestId:inverse.requestId,status:v0.ActionStatus.OK,result:encode(door,{id,open:false,revision:4n})});
    assert.equal(view.state.revision,2n);
    next.deliver('componentChanged',{entity:4n,component:{type:2,value:encode(door,{id,open:true,revision:3n})}});
    assert.equal(view.state.open,true);
    assert.equal(view.sceneBehind,true);
    next.deliver('componentChanged',{entity:4n,component:{type:2,value:encode(door,{id,open:false,revision:4n})}});
    assert.equal(view.state.revision,4n);
    assert.equal(view.sceneBehind,false);
    resumed.submit();
    const original=writes.at(-1);
    next.deliver('actionResult',{requestId:original.requestId,status:v0.ActionStatus.UNKNOWN});
    next.deliver('entityLeave',{entity:4n});
    next.deliver('entityEnter',{entity:5n,components:[{type:2,value:encode(door,{id,open:false,revision:0n})}]});
    assert.equal(view.confirmation,undefined);
    assert.equal(view.enabled,false);
    resumed.submit();
    assert.equal(writes.at(-1),original);
  } finally { await closePage(resumed); }
  who='someone-else';
  const other=await reopen(url);
  try { assert.equal(view.confirmation,undefined); assert.equal(view.pending,false); }
  finally { await closePage(other); who='browser-fixture'; }
}

// A retry after an A → B → A transfer carries the term of the original click.
// Older descriptors omit these fields and continue to exercise the single-region cases above.
if (action.field.expectedOwnerEpoch) {
  const url='ws://epoch-reload';
  advertisedOwnerEpoch=1n;
  const first=await reopen(url);
  first.submit();
  const stale=writes.at(-1);
  assert.equal(fromBinary(action,stale.arguments).expectedOwnerEpoch,1n);
  await closePage(first);
  advertisedOwnerEpoch=3n;
  const returned=await reopen(url);
  try {
    assert.equal(view.state.ownerEpoch,3n);
    returned.submit();
    assert.deepEqual(writes.at(-1),stale);
    sockets.at(-1).deliver('actionResult',{requestId:stale.requestId,status:v0.ActionStatus.REJECTED,
      reason:'stale door owner epoch'});
    sockets.at(-1).deliver('componentChanged',{entity:4n,component:{type:2,
      value:encode(door,{id,open:false,revision:2n,ownerEpoch:2n,ownerRegion:'B'})}});
    assert.equal(view.state.ownerEpoch,3n);
    returned.submit();
    assert.equal(fromBinary(action,writes.at(-1).arguments).expectedOwnerEpoch,3n);
    assert.equal(writes.at(-1).requestId,stale.requestId+1n);
  } finally {
    await closePage(returned);
    advertisedOwnerEpoch=undefined;
  }
}

// Reconcile the latest accepted state even when the server corrects feet
// without consuming another input. An exact duplicate must not move the body.
{
  let foot, resets=0, sweeps=0;
  const walker={
    reset(p) {foot={x:p.x,y:p.y,z:p.z}; resets++;},
    move(dx,dz) {foot={x:foot.x+dx,y:foot.y,z:foot.z+dz}; sweeps++; return foot;},
  };
  const prediction=new WalkPrediction(walker,9n,{applied:7n,x:10,y:2,z:3});
  for (let i=0;i<3;i++) prediction.step({right:1,forward:0,heading:0});
  prediction.reconcile({applied:8n,x:10.02,y:2,z:3});
  const previous=prediction.display(0), count=resets, steps=sweeps;
  const corrected={applied:8n,x:9.9,y:2,z:3};
  prediction.reconcile(corrected);
  assert.equal(resets,count+1);
  assert.equal(sweeps,steps+2);
  assert.equal(prediction.pending.length,2);
  assert(Math.abs(foot.x-(corrected.x+2*1.4*stepTime))<1e-9);
  assert(Math.abs(prediction.display(0).x-previous.x)<1e-9);
  prediction.reconcile({...corrected});
  prediction.reconcile({applied:7n,x:-9,y:0,z:0});
  prediction.reconcile({applied:11n,x:50,y:0,z:0});
  assert.equal(resets,count+1);
  assert.equal(sweeps,steps+2);
}
// Saturate once, renew the oldest packet while partially acknowledged and
// restart from the last pose with exactly one newly sampled movement.
{
  let x=0;
  const walker={reset(p){x=p.x;},move(dx){x+=dx;return {x,y:0,z:0};}};
  const prediction=new WalkPrediction(walker,9n,{applied:100n,x:0,y:0,z:0});
  const right={right:1,forward:0,heading:0};
  const left={right:-1,forward:0,heading:0};
  const packets=[];
  const session={sendWalk(entity,first,steps){packets.push({entity,first,count:steps.length});}};
  for (let i=0;i<120;i++) prediction.step(right);
  const capped=x;
  assert.equal(prediction.pending.length,48);
  prediction.send(session);
  assert.deepEqual(packets.at(-1),{entity:9n,first:101n,count:24});
  prediction.reconcile({applied:124n,x:24*1.4*stepTime,y:0,z:0});
  for (let i=0;i<120;i++) prediction.step(left);
  assert.equal(prediction.pending.length,24);
  assert(Math.abs(x-capped)<1e-9);
  prediction.send(session);
  assert.deepEqual(packets.at(-1),{entity:9n,first:125n,count:24});
  prediction.reconcile({applied:148n,x:capped,y:0,z:0});
  prediction.step(left);
  assert.equal(prediction.pending.length,1);
  assert(Math.abs(x-(capped-1.4*stepTime))<1e-9);
  prediction.send(session);
  assert.deepEqual(packets.at(-1),{entity:9n,first:149n,count:1});
}

// A stable neutral needs an authoritative acknowledgement. A changed heading,
// motion, or corrected unsupported position starts the numbered stream again.
{
  let body, sweeps=0;
  const walker={reset(p){body={x:p.x,y:p.y,z:p.z};},move(dx,dz){
    sweeps++;
    body={x:body.x+dx,y:Math.max(0,body.y-.1),z:body.z+dz};
    return {...body,grounded:body.y===0};
  }};
  const prediction=new WalkPrediction(walker,5n,{applied:20n,x:0,y:0,z:0},{confirmedIdle:true});
  const neutral={forward:0,right:0,heading:0};
  const packets=[];
  const session={sendWalk(entity,first,steps){packets.push({first,last:first+BigInt(steps.length)-1n});}};
  for(let i=0;i<4;i++) prediction.step(neutral);
  prediction.reconcile({applied:21n,x:0,y:0,z:0});
  for(let i=0;i<30;i++) {prediction.step(neutral);prediction.send(session);}
  assert.equal(prediction.pending.length,3);
  assert(packets.every(p=>p.first===22n && p.last===24n));
  prediction.reconcile({applied:24n,x:0,y:0,z:0});
  prediction.step(neutral);
  assert.equal(prediction.pending.length,0);
  prediction.step({...neutral,heading:1});
  assert.equal(prediction.pending.length,1);
  assert.equal(prediction.pending[0].heading,1);
  prediction.reconcile({applied:25n,x:0,y:0,z:0});
  prediction.step({...neutral,heading:1});
  assert.equal(prediction.pending.length,0);
  const before=sweeps;
  prediction.reconcile({applied:25n,x:0,y:.5,z:0});
  for(let i=0;i<3;i++) prediction.step({...neutral,heading:1});
  assert.equal(prediction.pending.length,3);
  assert.equal(sweeps-before,3);
  assert(body.y>0 && body.y<.5);
  prediction.step({...neutral,forward:1});
  assert.equal(prediction.pending.length,4);

  // The horizontal stop is acknowledged while the corrected capsule is airborne.
  // It must continue settling the vertical body before it may go quiet.
  const falling=new WalkPrediction(walker,5n,{applied:0n,x:0,y:.4,z:0},{confirmedIdle:true});
  falling.step(neutral);
  falling.reconcile({applied:1n,x:0,y:.4,z:0});
  falling.step(neutral);
  assert(!falling.position.grounded && falling.pending.length===1);
  for(let i=0;i<12;i++) falling.step(neutral);
  assert(falling.position.grounded && falling.position.y===0);
  const retained=falling.pending.length;
  falling.step(neutral);
  assert.equal(falling.pending.length,retained);

}

const hash = async bytes => Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex');
const file = new TextEncoder().encode('{"id":"grenelle-door"}');
const manifest = new TextEncoder().encode(JSON.stringify({version:1,scene:'grenelle-ground',
  files:{door:{bytes:file.length,sha256:await hash(file),path:'door.json'}}}));
const manifestDigest = await hash(manifest);
const resources = new Map([[base+'manifests/'+manifestDigest+'.json',manifest],[base+'door.json',file]]);
const browserFetch = globalThis.fetch;
globalThis.fetch = async url => new Response(resources.get(String(url)));
const content = await openContent(base, manifestDigest);
const replayUrl = new URL('manifests/'+manifestDigest+'.json',base);
assert.equal((await (await openReplay(replayUrl)).json('door')).id,id);
assert.throws(()=>openReplay(new URL('objects/'+manifestDigest+'.json',base)), /manifeste invalide/);
assert.equal((await content.json('door')).id, id);
resources.set(base+'door.json',new Uint8Array(file.length));
await assert.rejects(content.json('door'), /divergent/);
resources.set(base+'manifests/'+manifestDigest+'.json',new Uint8Array(manifest.length));
await assert.rejects(openContent(base,manifestDigest), /divergent/);
globalThis.fetch = browserFetch;

// Keep a real response body in flight. An abandoned content generation must close the stream.
const connected = Promise.withResolvers();
const interrupted = Promise.withResolvers();
const http = createServer((req,res)=>{
  if (req.url === '/manifests/'+manifestDigest+'.json') return res.end(manifest);
  if (req.url !== '/door.json') { res.writeHead(404); return res.end(); }
  res.writeHead(200,{'Content-Length':file.length});
  res.write(file.subarray(0,4));
  res.once('close',()=>interrupted.resolve(!res.writableEnded));
  connected.resolve();
});
http.listen(0,'127.0.0.1');
await once(http,'listening');
try {
  const superseded = new AbortController();
  const deadline = AbortSignal.timeout(5000);
  const expired = once(deadline,'abort').then(()=>{throw Error('Timed out cancelling the scene response');});
  const localContent = await openContent(`http://127.0.0.1:${http.address().port}/`,manifestDigest,superseded.signal);
  const pending = localContent.file('door');
  await Promise.race([connected.promise,expired]);
  superseded.abort();
  await assert.rejects(Promise.race([pending,expired]), {name:'AbortError'});
  assert.equal(await Promise.race([interrupted.promise,expired]),true);
} finally {
  http.closeAllConnections();
  http.close();
}
console.log('Controlled walking passed the Rapier road replay, wall and steep-rise fixtures, delayed transforms, re-grants, corrected equal-ack poses, duplicate suppression and pending input replay. Browser SDK passed explicit retry across disconnect and reload, isolated writer journal, durable receipt ahead of scene, catch-up, target identity, stale receipt, changed scene and manifest/file integrity.');
