// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// node check-shared.mjs DESCRIPTOR_SET (build the Paris and math descriptors together as in .github/workflows/ci.yml)
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {create, createFileRegistry, fromBinary, toBinary} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import {components, frame, types, v0, World} from '@osage/sdk';
import {boundedWalkStart, wakeWalkStart, frameWalkDue, WalkDeadline, WalkPacer, WalkPrediction, stepTime} from './prediction.js';
import {decisionSchema,sampleSchema} from './walk-fixture-schemas.js';
import {createWalker} from './walker.js';
import {tradingHours} from './regional-weather.js';
import {joinVisit, openContent} from './shared.js';
import {openReplay} from './content.js';

// A delayed correction on the loopback road can accumulate vertical
// error even when every numbered input is horizontal.
{
  const path={scene_sha256:'floor',route:[{xz:[.15,0],y:0}]};
  const y=-.008;
  const walker=await createWalker(path,{scene_sha256:'floor',shapes:[{name:'collider/road',
    positions:[-2,y,-2,-2,y,2,2,y,2,2,y,-2],indices:[0,1,2,0,2,3]}]});
  const from={x:.24333414,y:-.01300746,z:-.22301164};
  const request={x:.24333415,y:-.01917350,z:-.19967830};
  const before=walker.position;
  const safe=walker.sweepDisplay(from,request);
  assert(safe.y>=y-.0101 && safe.y<from.y);
  assert(safe.z>from.z && safe.z<request.z);
  assert.deepEqual(walker.position,before);
}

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

  // Replay the street-side partial-frame control's rounded callback times
  // on this road. Only the first offer time may change at the frame exit.
  function replayStart(partial) {
    const p=new WalkPrediction(walker,3n,start);
    const offers=[];
    let now=.1, remainder=wakeWalkStart(-2.5,.001633333,now);
    let due=frameWalkDue(now,remainder,partial);
    const session={sendWalk(_,first,steps){offers.push([now,first,steps.length]);}};
    for(const [at,frame] of [[11.9,true],[21.7,true],[25.7,false],[34.7,false],
                            [51.2,false],[68.3,false],[84.1,false]]) {
      if(frame && (due===undefined || at<due)) continue;
      remainder+=(at-now)/1000;
      now=at;
      if(remainder<stepTime) continue;
      due=undefined;
      while(remainder>=stepTime) {
        p.step(input);
        remainder-=stepTime;
      }
      p.send(session);
    }
    assert.equal(p.pending.length,5);
    assert.deepEqual(offers.map(([,first,count])=>[first,count]),[1,2,3,4,5].map(n=>[752n,n]));
    return {first:offers[0][0],foot:p.position};
  }
  const ordinary=replayStart(false), partial=replayStart(true);
  assert.equal(ordinary.first,25.7);
  assert.equal(partial.first,21.7);
  assert(positionError(ordinary.foot,partial.foot)<1e-6);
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
let nextRefusal, doorFirst = false, weatherSnapshot=3n;

function welcomeFor(sessionId) {
  return {sessionId,identity:{level,perWorldId:who}, world:{contentBaseUrl:base},
        schemas:{descriptors,types:[{id:1,name:'paris.world/1'},{id:2,name:'paris.door/1'},
          {id:3,name:types.controller},{id:4,name:types.transform},{id:5,name:'paris.walk_steps/1'},{id:12,name:'paris.walk_pose/1'},{id:7,name:'paris.walker/1'},{id:8,name:'paris.road_vehicle/1'},{id:13,name:'paris.road_sound/1'},
          {id:27,name:'paris.passy_signal/1'},{id:9,name:'paris.impact_root/1'},{id:10,name:'paris.impact_limbs/1'},
          ...(withAuthority?[{id:91,name:authority.typeName,messageType:authority.schema.typeName},
            {id:92,name:authority.sample.typeName,messageType:authority.sample.schema.typeName}]:[])]}};
}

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
      this.sessionId=6n+BigInt(sockets.length);
      this.deliver('welcome',welcomeFor(this.sessionId));
      const weather=[{tick:0,sunY:1},{tick:12,sunY:1,cloud:1,rainMmH:9,wetness:1},
        {tick:21,sunY:1,cloud:.25,rainMmH:2.25,wetness:.25},
        {tick:22,sunY:1,cloud:.5},{tick:24,sunY:1}];
      const section={entity:3n,snapshotTick:weatherSnapshot,components:[{type:1,value:encode(world,
        {manifestSha256:digest,weather,weatherHz:30})}]};
      const leaf={entity:4n, components:[{type:2,value:encode(door, {id,open:false,revision:2n,ownerEpoch:advertisedOwnerEpoch,
        ownerRegion:advertisedOwnerEpoch===undefined?undefined:'A'})}]};
      for (const entity of doorFirst ? [leaf,section] : [section,leaf]) this.deliver('entityEnter',entity);
    });
  }
  close() { this.dispatchEvent(new Event('close')); }
}
globalThis.WebSocket = TestSocket;
let withAuthority=true, predictor;
const decisions=[], removals=[], samples=[];
const authority={
  typeName:'fixture.decision/1',schema:decisionSchema,
  sample:{
    typeName:'fixture.sample/1',schema:sampleSchema,
    accept(row) {
      samples.push(row);
      assert(predictor.acceptWalkSample(visit,row));
    }
  },
  decision(row) {
    decisions.push(row);
    return predictor.observeAuthority(visit,row);
  },
  remove(row) {
    removals.push(row);
    assert(predictor.removeAuthority(visit,row));
  }
};
// A walk-only scene needs a controller and both requested private types.
// These invalid offers must fail before any replica listener is installed.
for(const fault of ['opt-out','observer','no-controller','no-steps','no-pose','no-decision','no-sample',
  'wrong-decision','wrong-sample','same-id']) {
  const welcome=create(v0.WelcomeSchema,welcomeFor(7n));
  const missing={'no-controller':3,'no-steps':5,'no-pose':12,'no-decision':91,'no-sample':92};
  welcome.schemas.types=welcome.schemas.types.filter(row=>row.id!==2 && row.id!==8 && row.id!==missing[fault]);
  const type=id=>welcome.schemas.types.find(row=>row.id===id);
  if(fault==='observer') welcome.identity.level=v0.AssuranceLevel.A0;
  if(fault==='wrong-decision') type(91).messageType='fixture.Sample';
  if(fault==='wrong-sample') type(92).messageType='fixture.Decision';
  if(fault==='same-id') type(92).id=91;
  const open=async()=>({welcome,onMessage(){throw Error('unexpected subscription');},close(){}});
  const probe=joinVisit('ws://fixture.invalid','websocket',undefined,()=>{},open,
    fault==='opt-out'?{}:{walkAuthority:authority});
  await assert.rejects(probe.descriptor,/ne fournit pas les composants/,fault);
  probe.stop();
}

// Independent streams exercise the SDK's real WebTransport reader without
// a network connection. Yield between lanes to force a particular arrival order.
async function replayDatagrams(runs,links,controller,transform,ahead) {
  const prior=globalThis.WebTransport;
  const turn=()=>new Promise(resolve=>setImmediate(resolve));
  let stream,input,closed=false,p,accepted=0,early=0,lost=0,publicLost=0,duplicates=0;
  const intents=[];
  const reliable=(type,value)=>stream.enqueue(frame(encode(v0.ServerMessageSchema,{message:{case:type,value}})));
  const push=bytes=>input.enqueue(Uint8Array.from(bytes));
  globalThis.WebTransport=class {
    ready=Promise.resolve();
    end=Promise.withResolvers();
    closed=this.end.promise;
    datagrams={
      maxDatagramSize:1200,
      readable:new ReadableStream({start(c){input=c;}}),
      writable:new WritableStream({write(bytes){
        const {message}=fromBinary(v0.ClientMessageSchema,bytes);
        assert.equal(message.case,'intent');
        intents.push(message.value);
      }})
    };
    async createBidirectionalStream() {
      return {
        readable:new ReadableStream({start(c){stream=c;}}),
        writable:new WritableStream({write(){
          reliable('welcome',welcomeFor(7n));
          reliable('entityEnter',{entity:3n,components:[{type:1,value:encode(world,{manifestSha256:digest})}]});
        }})
      };
    }
    close() {
      if(closed) return;
      closed=true;
      input.close();
      stream.close();
      this.end.resolve();
    }
  };
  const walkAuthority={...authority,
    decision:row=>p.observeAuthority(client,row),
    remove:row=>p.removeAuthority(client,row),
    sample:{...authority.sample,accept(row){
      assert(p.acceptWalkSample(client,row));
      accepted++;
    }}
  };
  const client=joinVisit('https://fixture.invalid','webtransport','fixture',()=>{},undefined,
    {walkAuthority,datagramReadAhead:ahead});
  try {
    await client.descriptor;
    client.ready();
    const steps=registry.getMessage('paris.v1.WalkSteps');
    for(const run of runs) for(const mode of ['early','duplicate','loss','private-first','public-loss']) {
      const link=links.find(l=>l.scoped===run.scoped && l.folded===run.folded && l.tcp===ahead);
      const actor=BigInt(run.actor);
      const origin={x:0,y:0,z:0,applied:0n};
      p=new WalkPrediction({reset(){},move(){return origin;}},actor,origin,{admittedPrefix:true});
      for(let i=0;i<48;i++) p.step({forward:1,right:0,heading:1,run:false});
      client.onWalk((id,pose)=>{if(id===actor && pose) p.reconcile(pose,client.walkGrant);});
      reliable('entityEnter',{entity:actor,components:[controller,transform]});
      await turn();
      const entry=envelopeFrom(link.delivered[0]);
      for(const c of entry.value.components) if(c.type===1) c.type=4;
      if(mode==='early') {
        for(const [,hint] of run.frames) if(hint) {push(hint); early++;}
        await turn();
        assert.equal(p.admissionEpoch,undefined);
      }
      reliable(entry.case,entry.value);
      await turn();
      assert.equal(p.admissionEpoch,3n);
      for(const [index,[pose,hint]] of run.frames.entries()) {
        const applied=2n*(BigInt(run.delivered[index][0])-16n);
        if(hint && mode==='public-loss') {
          const previous=p.applied, retained=p.pending.slice();
          push(hint);
          await turn();
          assert.equal(p.applied,previous);
          assert.deepEqual(p.pending,retained);
          assert.equal(p.admittedThrough,undefined);
          publicLost++;
          continue;
        }
        if(hint && mode==='private-first') push(hint);
        push(pose);
        if(hint && mode==='loss') lost++;
        if(hint && mode==='duplicate') {
          push(hint);
          push(hint);
          push(pose);
          duplicates++;
        }
        await turn();
        assert.equal(p.applied,applied);
        assert.equal(p.pending.length,48-Number(applied));
        const matched=hint && (mode==='duplicate' || mode==='private-first');
        assert.equal(p.admittedThrough,matched?applied+2n:undefined,mode);
        const before=intents.length;
        p.send(client);
        await turn();
        assert.equal(intents.length,before+1);
        const intent=intents.at(-1), packet=fromBinary(steps,intent.input.value);
        assert.equal(intent.entity,actor);
        assert.equal(packet.first,applied+1n);
        assert.equal(packet.steps.length,Math.min(24,p.pending.length));
      }
      for(const bytes of link.delivered.slice(1)) stream.enqueue(frame(Uint8Array.from(bytes)));
      await turn();
      assert.equal(p.admissionEpoch,5n);
      for(const bytes of run.returnFrames) push(bytes);
      await turn();
      assert.deepEqual([p.applied,p.admittedThrough,p.pending.length],[34n,36n,14]);
      stream.enqueue(frame(Uint8Array.from(link.removed.at(-1))));
      reliable('entityLeave',{entity:actor});
      await turn();
      assert.equal(client.walkGrant,undefined);
    }
    assert.deepEqual([intents.length,early,lost,publicLost,duplicates,accepted],[728,32,32,32,32,124]);
    console.log({ahead,datagramIntents:intents.length,early,lost,publicLost,duplicates,accepted});
  } finally {
    client.stop();
    if(prior===undefined) delete globalThis.WebTransport;
    else globalThis.WebTransport=prior;
  }
}
function envelopeFrom(bytes) {
  return fromBinary(v0.ServerMessageSchema,Uint8Array.from(bytes)).message;
}

const visit = joinVisit('ws://localhost', 'websocket', 'fixture', snapshot => { view=snapshot; },undefined,{walkAuthority:authority});
try {
  const descriptor = await visit.descriptor;
  const water=[];
  visit.onWetness(w=>water.push(w));
  assert.equal(descriptor.digest, '11'.repeat(32));
  if(world.fields.some(field=>field.name==='weather')){
    assert.equal(visit.weather.tick,3n);
    assert.equal(visit.weather.tickHz,30);
    assert.equal(visit.weather.wetness,.25);
    assert.deepEqual(water,[.25]);
    assert.equal(visit.weather.rainMmH,2.25);
  }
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
  // The detail entity can enter before the walker, update independently and leave early.
  const passer={type:7,value:encode(registry.getMessage('paris.v1.Walker'),{passerBy:true,look:72n})};
  const pelvis=tick=>({type:9,value:encode(registry.getMessage('paris.impact.v1.Root'),
    {walker:72n,tick,mode:3,pelvis:[2,1,3,0,0,0,1]})});
  const bodies=new Uint8Array(196);
  for(let i=12;i<196;i+=14) new DataView(bodies.buffer).setInt16(i,32767,true);
  const detail=tick=>({type:10,value:encode(registry.getMessage('paris.impact.v1.Limbs'),{walker:72n,tick,bodies})});
  grantSocket.deliver('entityEnter',{entity:73n,components:[detail(10n)]});
  grantSocket.deliver('entityEnter',{entity:72n,components:[passer,transform,pelvis(10n)]});
  assert.equal(walkers.get(72n).physical.parts.length,15);
  grantSocket.deliver('state',{tick:6n,values:[{entity:72n,component:pelvis(12n)}]});
  assert.equal(walkers.get(72n).physical.parts.length,1);
  grantSocket.deliver('state',{tick:6n,values:[{entity:73n,component:detail(12n)}]});
  assert.equal(walkers.get(72n).physical.parts.length,15);
  assert.equal(walkers.get(72n).tick,undefined);
  grantSocket.deliver('entityLeave',{entity:73n});
  assert.equal(walkers.get(72n).physical.parts.length,1);
  grantSocket.deliver('componentChanged',{entity:72n,component:pelvis(12n),removed:true});
  assert.equal(walkers.get(72n).physical,undefined);
  grantSocket.deliver('entityLeave',{entity:72n});
  assert.equal(walkers.size,0);
  grantSocket.deliver('entityEnter',{entity:8n,components:[controller]});
  assert.equal(grants.at(-1)[0],undefined);
  grantSocket.deliver('state',{tick:12n,values:[{entity:8n,component:transform}]});
  if(world.fields.some(field=>field.name==='weather')){
    assert.equal(visit.weather.tick,12n);
    assert.equal(visit.weather.wetness,1);
    assert.equal(water.at(-1),1);
    assert.ok(water.every((v,i)=>!i || v!==water[i-1]));
  }
  assert.equal(grants.at(-1)[0],8n);
  assert.equal(grants.at(-1)[1].x,10);
  grantSocket.deliver('entityLeave',{entity:8n});
  assert.equal(grants.at(-1)[0],undefined);
  // A re-grant can arrive with an acknowledged pose before the new transform.
  const poseSchema=registry.getMessage('paris.v1.WalkPose');
  if(process.argv.includes('--require-stride-evidence')) {
    const {CityStride}=await import('./city-footsteps.mjs');
    assert(poseSchema.fields.some(f=>f.number===7 && f.localName==='unimpededSteps'));
    const commands=Array.from({length:6},(_,n)=>({forward:n<3?1:-1,right:0,run:true,heading:0}));
    // Compare the same two returning batches with an absent, broken,
    // short, invalid and complete suffix in the compiled descriptor.
    for(const free of [undefined,0,5,7,6]) {
      const gait=new CityStride();
      let previous=fromBinary(poseSchema,encode(poseSchema,{applied:0n}));
      for(const applied of [6n,12n]) {
        const raw=encode(poseSchema,{applied,unimpededSteps:free});
        const pose=fromBinary(poseSchema,raw);
        assert.equal(pose.unimpededSteps,free);
        assert.equal(raw.length-encode(poseSchema,{applied}).length,free===undefined?0:2);
        const hit=gait.advance(previous,pose,applied,()=> 'paving',commands);
        if(free===6 && applied===12n) {
          assert.equal(hit.id,1);
          assert.equal(hit.material,'paving');
        } else assert.equal(hit,undefined);
        previous=pose;
      }
    }
  }
  // The first copy at tick 12 is lost. At 13 only the trial drops the
  // repeated transform. A late state at 11 can then change just that key.
  function reorderedWalk(omit) {
    const world=new World(create(v0.WelcomeSchema,{schemas:{types:[
      {id:4,name:types.transform},{id:12,name:'paris.walk_pose/1'}]}}));
    const apply=(kind,value)=>world.apply(create(v0.ServerMessageSchema,{message:{case:kind,value}}));
    apply('entityEnter',{entity:9n,components:[]});
    const poses=[],positions=[];
    for(const [tick,x] of [[10n,1],[13n,1],[11n,2],[14n,3]]) {
      const values=[{entity:9n,component:{type:12,value:encode(poseSchema,{applied:tick,x})}}];
      if(!omit || tick!==13n) values.push({entity:9n,component:{type:4,
        value:encode(components.TransformSchema,{translation:{x}})}});
      const events=apply('state',{tick,values});
      if(events.some(e=>e.typeName==='paris.walk_pose/1')) poses.push(tick);
      positions.push(world.get(9n,types.transform,components.TransformSchema).translation.x);
    }
    return {poses,positions};
  }
  assert.deepEqual(reorderedWalk(false),{poses:[10n,13n,14n],positions:[1,1,1,3]});
  assert.deepEqual(reorderedWalk(true),{poses:[10n,13n,14n],positions:[1,1,2,3]});

  const senderLog=process.argv.find(arg=>arg.startsWith('--sender-log='));
  if (senderLog) {
    // Feed the binary frames read from the Rust WebSocket. Reverse each
    // pair separately to simulate independent lanes on a second pass.
    const lines=(await readFile(senderLog.slice('--sender-log='.length),'utf8')).split('\n');
    const rows=key=>lines.filter(line=>line.includes(key)).map(line=>JSON.parse(line.split(key)[1]));
    const links=rows('advisory-authority='), runs=rows('advisory-sender=');
    assert.equal(runs.length,12);
    const datagrams=rows('advisory-datagrams=');
    assert.deepEqual(datagrams,runs);
    for(const ahead of [false,true]) await replayDatagrams(datagrams,links,controller,transform,ahead);
    const steps=registry.getMessage('paris.v1.WalkSteps');
    let packets=0;
    for(const run of runs) for(const privateFirst of [true,false]) {
      const link=links.find(l=>l.scoped===run.scoped && l.folded===run.folded && l.tcp===privateFirst);
      const actor=BigInt(run.actor);
      assert.equal(BigInt(run.session),grantSocket.sessionId);
      const origin={x:0,y:0,z:0,applied:0n};
      predictor=new WalkPrediction({reset(){},move(){return origin;}},actor,origin,{admittedPrefix:true});
      for(let i=0;i<48;i++) predictor.step({forward:1,right:0,heading:1,run:false});
      visit.onWalk((id,pose)=>{
        if(id===actor && pose) predictor.reconcile(pose,visit.walkGrant);
      });
      grantSocket.deliver('entityEnter',{entity:actor,components:[controller,transform]});
      const {message}=fromBinary(v0.ServerMessageSchema,Uint8Array.from(link.delivered[0]));
      // Component IDs are local to Welcome. Transform is 1 in the Rust
      // fixture and 4 in this visit, where 1 identifies the district.
      for(const c of message.value.components) if(c.type===1) c.type=4;
      grantSocket.deliver(message.case,message.value);
      assert.equal(predictor.admissionEpoch,3n);
      const receive=frame=>grantSocket.dispatchEvent(new MessageEvent('message',{data:Uint8Array.from(frame)}));
      assert.equal(run.frames.length,run.delivered.length);
      for(const [index,[t,,privateBytes]] of run.delivered.entries()) {
        const [pose,hint]=run.frames[index];
        assert.equal(run.frames[index].length,privateBytes?2:1);
        if(hint && privateFirst) receive(hint);
        receive(pose);
        const applied=2n*(BigInt(t)-16n);
        assert.equal(predictor.applied,applied);
        if(hint && !privateFirst) receive(hint);
        assert.equal(predictor.admittedThrough,privateBytes ? applied+2n : undefined);
        predictor.send(visit);
        const intent=grantSocket.intents.at(-1);
        const packet=fromBinary(steps,intent.input.value);
        assert.equal(packet.first,applied+1n);
        assert.equal(packet.steps.length,Math.min(24,48-Number(applied)));
        assert.equal(intent.sequence,packet.first+BigInt(packet.steps.length)-1n);
        packets++;
      }
      receive(link.delivered[1]);
      assert.equal(predictor.admissionHome,false);
      receive(link.delivered[2]);
      assert.equal(predictor.admissionEpoch,5n);
      assert.equal(run.returnFrames.length,2);
      for(const frame of privateFirst ? [...run.returnFrames].reverse() : run.returnFrames) receive(frame);
      assert.deepEqual([predictor.applied,predictor.admittedThrough,predictor.pending.length],[34n,36n,14]);
      predictor.send(visit);
      const back=fromBinary(steps,grantSocket.intents.at(-1).input.value);
      assert.deepEqual([back.first,back.steps.length],[35n,14]);
      packets++;
      receive(link.removed.at(-1));
      grantSocket.deliver('entityLeave',{entity:actor});
    }
    assert.deepEqual([packets,samples.length,decisions.length,removals.length],[328,88,72,24]);
    console.log({packets,privateMatches:samples.length,sessionReplays:removals.length});
    samples.length=decisions.length=removals.length=0;
    visit.onWalk((entity,pose)=>grants.push([entity,pose]));
  }
  grantSocket.deliver('entityEnter',{entity:9n,components:[controller]});
  grantSocket.deliver('state',{tick:15n,values:[{entity:9n,component:{type:12,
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
    visit.onWalk((entity,pose,preparedUs)=>{
      grants.push([entity,pose,preparedUs]);
      if(entity===p.entity && pose) p.reconcile(pose,visit.walkGrant);
    });
    grantSocket.deliver('state',{tick:16n,serverTimeUs:1234000n,values:[{entity:9n,component:{type:12,
      value:encode(poseSchema,{applied:9n,x:12,y:2,z:3,admittedThrough:31n})}}]});
    assert.equal(grants.at(-1)[1].admittedThrough,31n);
    assert.equal(grants.at(-1)[2],1234000n);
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
  const component=(socket,overrides={})=>({type:91,value:encode(authority.schema,{
    actor:9n,session:socket.sessionId,epoch:6n,home:true,firstTick:40n,...overrides
  })});
  const enter=(socket,tick,overrides={})=>socket.deliver('entityEnter',{
    entity:401n,snapshotTick:tick,components:[component(socket,overrides)]
  });
  const change=(socket,overrides)=>socket.deliver('componentChanged',{
    entity:401n,component:component(socket,overrides)
  });
  const position={applied:9n,x:12,y:2,z:3};
  predictor=new WalkPrediction({reset(){},move(){return position;}},9n,position,{admittedPrefix:true});
  for(let i=0;i<48;i++) predictor.step({forward:1,right:0,heading:1,run:false});
  function expectPacket(socket,first) {
    const count=socket.intents?.length??0;
    const retained=predictor.pending.slice();
    predictor.send(visit);
    assert.equal(socket.intents?.length??0,count+(first===undefined?0:1));
    if(first===undefined) return;
    const intent=socket.intents.at(-1);
    const packet=fromBinary(registry.getMessage('paris.v1.WalkSteps'),intent.input.value);
    assert.deepEqual([intent.entity,packet.first,packet.steps.length,intent.sequence],[9n,first,24,first+23n]);
    assert.deepEqual(predictor.pending,retained);
  }
  visit.onWalk((entity,pose)=>{
    grants.push([entity,pose]);
    if(entity===9n && pose) predictor.reconcile(pose,visit.walkGrant);
  });
  const publicPose=applied=>({entity:9n,component:{type:12,value:encode(poseSchema,{...position,applied})}});
  const sample=(socket,tick,applied,overrides={})=>({entity:401n,component:{type:92,
    value:encode(authority.sample.schema,{actor:9n,session:socket.sessionId,generation:6n,
      tick,applied,tail:applied+2n,...overrides})}});
  const state=(socket,tick,...values)=>socket.deliver('state',{tick,values});
  const firstGrant=visit.walkGrant;
  assert(firstGrant);
  enter(grantSocket,38n,{session:99n,firstTick:38n});
  enter(grantSocket,39n,{actor:8n,firstTick:39n});
  assert.equal(decisions.length,0);
  enter(grantSocket,40n);
  const original=decisions[0];
  assert.equal(original.walkGrant,firstGrant);
  assert.equal(predictor.admissionEpoch,6n);
  state(grantSocket,41n,sample(grantSocket,41n,9n));
  assert.equal(samples.length,0);
  state(grantSocket,41n,publicPose(9n));
  assert.equal(samples.length,1);
  assert.equal(predictor.admittedThrough,11n);
  expectPacket(grantSocket,12n);
  grantSocket.deliver('entityLeave',{entity:401n,reason:v0.LeaveReason.OUT_OF_SCOPE});
  assert.equal(removals[0].scope,original.scope);
  assert.equal(predictor.admittedThrough,undefined);
  expectPacket(grantSocket,10n);
  enter(grantSocket,42n);
  const resumed=decisions.at(-1);
  assert.notEqual(resumed.scope,original.scope);
  assert.equal(predictor.admissionScope,resumed.scope);
  assert(!predictor.acceptWalkSample(visit,samples[0]));
  state(grantSocket,43n,publicPose(9n));
  assert.equal(predictor.admittedThrough,undefined);
  state(grantSocket,43n,sample(grantSocket,43n,9n));
  assert.equal(samples.length,2);
  assert.equal(samples[1].scope,resumed.scope);
  assert.equal(predictor.admittedThrough,11n);
  grantSocket.deliver('state',{tick:43n,values:[{entity:401n,
    component:component(grantSocket,{epoch:99n,firstTick:43n})}]});
  assert.equal(decisions.length,2);
  assert.equal(predictor.admissionEpoch,6n);
  expectPacket(grantSocket,12n);
  change(grantSocket,{epoch:7n,home:false,firstTick:43n});
  assert.equal(predictor.admissionHome,false);
  assert.equal(predictor.admittedThrough,undefined);
  expectPacket(grantSocket,10n);
  state(grantSocket,44n,publicPose(9n),sample(grantSocket,44n,9n,{generation:7n}));
  assert.equal(samples.length,2);
  grantSocket.deliver('componentChanged',{entity:9n,component:other});
  assert.equal(visit.walkGrant,undefined);
  expectPacket(grantSocket,undefined);
  grantSocket.deliver('componentChanged',{entity:9n,component:controller});
  const secondGrant=visit.walkGrant;
  assert(secondGrant && secondGrant!==firstGrant);
  change(grantSocket,{epoch:8n,firstTick:44n});
  assert.equal(decisions.length,3);
  assert(!predictor.observeAuthority(visit,original));
  // A newer volatile value survives World.apply of an older reliable snapshot.
  grantSocket.deliver('state',{tick:55n,values:[{entity:401n,
    component:component(grantSocket,{epoch:99n,firstTick:55n})}]});
  enter(grantSocket,45n,{epoch:8n,firstTick:44n});
  const replacement=decisions.at(-1);
  assert.equal(replacement.walkGrant,secondGrant);
  assert.equal(predictor.admissionEpoch,8n);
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
  const reconnected=sockets.at(-1);
  reconnected.deliver('entityEnter',{entity:9n,components:[controller,transform]});
  assert(visit.walkGrant && visit.walkGrant!==secondGrant);
  assert(!predictor.observeAuthority(visit,replacement));
  enter(reconnected,46n,{session:grantSocket.sessionId});
  assert.equal(decisions.length,4);
  enter(reconnected,47n);
  assert.equal(decisions.length,5);
  assert.equal(predictor.admissionGrant,visit.walkGrant);
  assert.equal(predictor.admissionEpoch,6n);
  state(reconnected,48n,sample(reconnected,48n,9n),publicPose(9n));
  assert.equal(samples.length,3);
  assert(!predictor.acceptWalkSample(visit,samples[1]));
  expectPacket(reconnected,12n);
  const beforeDuplicate=grants.length;
  state(reconnected,48n,publicPose(9n));
  assert.equal(grants.length,beforeDuplicate);
  assert.equal(predictor.admittedThrough,11n);
  state(reconnected,48n,{entity:9n,component:{type:12,value:encode(poseSchema,{...position,x:13})}});
  assert.equal(grants.length,beforeDuplicate+1);
  assert.equal(predictor.lastPose.x,13);
  assert.equal(predictor.admittedThrough,undefined);
  state(reconnected,48n,sample(reconnected,48n,9n));
  assert.equal(samples.length,3);
  expectPacket(reconnected,10n);
  // Public acknowledgement retires commands immediately, even when the
  // companion is silent, late, malformed or names a different grant.
  function advance(tick,applied,...extra) {
    state(reconnected,tick,publicPose(applied),...extra);
    assert.equal(predictor.applied,applied);
    assert.equal(predictor.pending.length,Number(57n-applied));
    expectPacket(reconnected,applied+1n);
  }
  advance(49n,10n);
  advance(50n,11n);
  state(reconnected,49n,sample(reconnected,49n,10n));
  assert.equal(predictor.admittedThrough,undefined);
  advance(51n,12n,{entity:401n,component:{type:92,value:Uint8Array.of(128)}});
  let tick=52n, applied=13n;
  for (const invalid of [{actor:8n},{session:grantSocket.sessionId},{generation:5n},
      {tick:51n},{applied:11n},{tail:999n},{tail:1n}]) {
    advance(tick,applied,sample(reconnected,tick,applied,invalid));
    tick++; applied++;
  }
  assert.equal(samples.length,3);
  advance(tick,applied);
  state(reconnected,tick,sample(reconnected,tick,applied));
  assert.equal(samples.length,4);
  assert.equal(predictor.admittedThrough,applied+2n);
  expectPacket(reconnected,applied+1n); // Only a saturated history may skip the prefix.
  state(reconnected,tick+1n,sample(reconnected,tick+1n,applied+1n));
  change(reconnected,{session:grantSocket.sessionId,epoch:7n,firstTick:tick+1n});
  assert.equal(removals.length,2);
  assert(!removals.at(-1).outOfScope);
  assert(predictor.admissionRemoved);
  advance(tick+1n,applied+1n);
  assert.equal(samples.length,4);
  assert.equal(predictor.pending.length,36);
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
withAuthority=false;
doorFirst = true;
const fresh = joinVisit('ws://localhost', 'websocket', 'fixture', snapshot => { view=snapshot; },undefined,{compactDisplay:true,walkAuthority:authority});
try {
  assert.equal((await fresh.descriptor).digest, '22'.repeat(32));
  assert.deepEqual(sockets.at(-1).displayOffer,['paris.tag_display/1']);
  assert.equal(view.state, undefined);
  fresh.ready();
  assert.equal(view.digest, '22'.repeat(32));
  assert.equal(view.state.id, id);
  assert.equal(view.enabled, true);
  assert.equal(view.message, '');
  const plain=sockets.at(-1), before=decisions.length;
  const controller={type:3,value:encode(components.ControllerSchema,{perWorldId:who})};
  const pose={type:12,value:encode(registry.getMessage('paris.v1.WalkPose'),{applied:9n})};
  let applied;
  fresh.onWalk((_,value)=>{applied=value?.applied;});
  plain.deliver('entityEnter',{entity:9n,components:[controller,pose]});
  assert.equal(applied,9n);
  fresh.sendWalk(9n,10n,[{forward:1,right:0,heading:1,run:false}]);
  assert.equal(plain.intents.at(-1).sequence,10n);
  assert.equal(decisions.length,before);
} finally { fresh.stop(); doorFirst = false; }

for (const reason of [v0.GoodbyeReason.UNAUTHENTICATED,v0.GoodbyeReason.VERSION]) {
  nextRefusal=reason;
  const refused=joinVisit('ws://localhost','websocket','fixture',snapshot=>{view=snapshot;});
  try {
    await assert.rejects(refused.descriptor,error=>error.reason===reason);
    assert.equal(view.credentialRejected,reason===v0.GoodbyeReason.UNAUTHENTICATED);
    assert.equal(view.observer,false);
  } finally {refused.stop();}
}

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
assert.equal(view.observer,true);
assert.equal(view.writable,false);
assert.equal(view.enabled,false);
const vehicleRows=[],regional=[];
{
  const socket=sockets.at(-1), key='grenelle-bridge-car';
  const marker=id=>({type:8,value:encode(registry.getMessage('paris.v1.RoadVehicle'),{id})});
  const position=x=>({type:4,value:encode(components.TransformSchema,{translation:{x},rotation:{w:1}})});
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  socket.deliver('entityEnter',{entity:42n,components:[marker('wrong'),position(0)]});
  socket.deliver('entityEnter',{entity:43n,components:[marker(key),position(1)]});
  await flush();
  reload.onRoadVehicle(key,row=>vehicleRows.push(row),(slot,row)=>regional.push([slot,row]));
  assert.equal(vehicleRows.length,1);
  assert.equal(vehicleRows[0].observer,true);
  assert.equal(vehicleRows[0].id,43n);
  socket.deliver('entityEnter',{entity:44n,components:[marker(key),position(2)]});
  socket.deliver('state',{tick:30n,values:[{entity:43n,component:position(3)}]});
  socket.deliver('state',{tick:29n,values:[{entity:43n,component:position(4)}]});
  const roadSchema=registry.getMessage('paris.v1.RoadSound');
  const brakeField=roadSchema.fields.find(f=>f.number===6 && f.localName==='braking');
  if(process.argv.includes('--require-braking'))assert(brakeField,'missing RoadSound braking field');
  const motor=(tick,speedMS,braking)=>({type:13,value:encode(roadSchema,
    {tick,speedMS,lateralPowerW:8000,wallPowerW:1250,wet:true,braking})});
  socket.deliver('state',{tick:31n,values:[{entity:43n,component:motor(60n,15)}]});
  socket.deliver('state',{tick:32n,values:[{entity:43n,component:motor(60n,11)}]});
  socket.deliver('state',{tick:33n,values:[{entity:43n,component:motor(66n,15.5)}]});
  socket.deliver('entityLeave',{entity:43n});
  await flush();
  assert.deepEqual(vehicleRows.map(r=>r?.pose.translation.x),[1,3,3,3,3,undefined]);
  assert.equal(vehicleRows[2].motor,vehicleRows[3].motor);
  const {received,...control}=vehicleRows[4].motor;
  assert(Number.isFinite(received));
  assert.deepEqual(control,{id:43n,tick:66n,speed:15.5,power:8000,wall:1250,accel:5,wet:true});
  socket.deliver('entityEnter',{entity:45n,components:[marker(key),position(5)]});
  await flush();
  assert.equal(vehicleRows.at(-1).id,45n);
  const enter=(entity,slot,speed)=>socket.deliver('entityEnter',{entity,
    components:[marker(key+'/passy/'+slot),position(slot),motor(90n,speed)]});
  enter(46n,1,5);
  enter(47n,2,10);
  await flush();
  const last=slot=>regional.findLast(([s])=>s===slot)?.[1];
  const initial=last(1).motor;
  socket.deliver('state',{tick:34n,values:[{entity:46n,component:motor(90n,6)}]});
  await flush();
  assert.equal(last(1).motor,initial);
  socket.deliver('state',{tick:35n,values:[{entity:46n,component:motor(96n,5.5)},{entity:47n,component:motor(96n,9.5)}]});
  await flush();
  assert.equal(last(1).motor.accel,5);
  assert.equal(last(2).motor.accel,-5);
  assert.equal(last(2).motor.braking,undefined);
  if(brakeField){
    socket.deliver('state',{tick:36n,values:[{entity:46n,component:motor(102n,5.5,true)},
      {entity:47n,component:motor(102n,8,false)}]});
    await flush();
    assert.equal(last(1).motor.braking,true);
    assert.equal(last(2).motor.braking,false);
    socket.deliver('state',{tick:37n,values:[{entity:46n,component:motor(102n,5.5,false)}]});
    await flush();
    assert.equal(last(1).motor.braking,true);
  }
  socket.deliver('entityLeave',{entity:46n});
  await flush();
  assert.equal(last(1),undefined);
  enter(48n,1,2);
  await flush();
  assert.equal(last(1).motor.id,48n);
  assert.equal(last(1).motor.accel,0);
}
reload.submit();
assert.equal(writes.length,n);
await closePage(reload);
assert.equal(vehicleRows.at(-1),undefined);
for(const slot of [1,2])assert.equal(regional.findLast(([s])=>s===slot)[1],undefined);
assert.equal(view.observer,false);
level = v0.AssuranceLevel.A1;
reload = await reopen('ws://elsewhere');
assert.equal(view.observer,false);
assert.equal(view.writable,true);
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
    next.deliver('entityEnter',{entity:4n,components:[{type:2,value:encode(door,{id,open:true,revision:3n})}]});
    assert.equal(view.state,undefined,'scope re-entry resurrected an obsolete open door');
    next.deliver('componentChanged',{entity:4n,component:{type:2,value:encode(door,{id,open:true,revision:4n})}});
    assert.equal(view.state,undefined,'one revision cannot describe two door poses');
    next.deliver('componentChanged',{entity:4n,component:{type:2,value:encode(door,{id,open:false,revision:4n})}});
    assert.equal(view.state.open,false);
    next.deliver('entityLeave',{entity:4n});
    next.deliver('entityEnter',{entity:5n,components:[{type:2,value:encode(door,{id,open:false,revision:0n})}]});
    assert.equal(view.entity,5n);
    assert.equal(view.state.revision,0n,'new entity inherited a previous revision');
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

// A second connection receives the closing tick in its Welcome snapshot.
// The first reaches the same instant through ordinary state updates.
if(world.fields.some(field=>field.name==='weather')){
  const connect=()=>joinVisit('ws://localhost','websocket','fixture',()=>{});
  const first=connect();
  let late;
  try{
    await first.descriptor;
    const earlySocket=sockets.at(-1);
    const wet=[],drops=[],clouds=[];
    first.onWetness(v=>wet.push(v),()=>drops.push(first.weather.tick),v=>clouds.push(v));
    // Same surface water on the rising and falling sides of the shower.
    for(const tick of [21n,21n,22n,23n,24n,48n]){
      earlySocket.deliver('state',{tick,values:[]});
      await new Promise(resolve=>setImmediate(resolve));
    }
    assert.deepEqual(wet,[.25,0]);
    assert.deepEqual(drops,[3n,21n,22n]);
    assert.deepEqual(clouds,[.25,.5,.25,0]);
    earlySocket.deliver('state',{tick:5399n,values:[]});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(tradingHours(first.weather).open,true);
    weatherSnapshot=5400n;
    late=connect();
    await late.descriptor;
    const lateSocket=sockets.at(-1);
    assert.notEqual(earlySocket,lateSocket);
    earlySocket.deliver('state',{tick:5400n,values:[]});
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(tradingHours(first.weather),{minute:1260,night:1,arc:null,open:false});
    assert.deepEqual(tradingHours(first.weather),tradingHours(late.weather));
    for(const socket of [earlySocket,lateSocket])socket.deliver('state',{tick:25200n,values:[]});
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(tradingHours(first.weather),{minute:480,night:0,arc:.12,open:true});
    assert.deepEqual(tradingHours(first.weather),tradingHours(late.weather));
    console.log('Both simulated sessions matched at closure and reopening.');
  }finally{
    weatherSnapshot=3n;
    first.stop();
    late?.stop();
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
// Only defer previously offered steps while the datagram writer is full.
{
  const walker={reset(){},move(){return {x:0,y:0,z:0};}};
  const pose={applied:0n,x:0,y:0,z:0};
  const prediction=new WalkPrediction(walker,9n,pose,{deferRepeats:true});
  const right={right:1,forward:0,heading:0};
  const packets=[];
  let ready=false;
  const session={datagramDesiredSize:0,sendWalk(_,first,steps){
    if (!ready) return false;
    packets.push([first,steps.length]);
  }};
  prediction.step(right);
  prediction.send(session);
  ready=true;
  prediction.send(session);
  prediction.send(session);
  prediction.step(right);
  prediction.send(session);
  prediction.reconcile({...pose,applied:1n});
  session.datagramDesiredSize=-1;
  prediction.send(session);
  assert.deepEqual(packets,[[1n,1],[1n,2]]);
  for (const size of [1,undefined,null]) {
    session.datagramDesiredSize=size;
    prediction.send(session);
  }
  assert.deepEqual(packets.slice(2),[[2n,1],[2n,1],[2n,1]]);
  session.datagramDesiredSize=0;
  for(let i=0;i<48;i++) prediction.step(right);
  prediction.send(session);
  prediction.send(session);
  prediction.reconcile({...pose,applied:25n});
  prediction.send(session);
  prediction.send({...session});
  assert.deepEqual(packets.slice(5),[[2n,24],[26n,24],[26n,24]]);
  prediction.reconcile({...pose,applied:49n});
  assert.equal(prediction.pending.length,0);
}
// A worker can defer only its next deadline, once per accepted report.
{
  const pacer=new WalkPacer(),predictor={applied:0n,draining:false};
  const move={forward:0,right:-1},rest={forward:0,right:0};
  function callback(depth,input=move,draining=false){
    const applied=++predictor.applied;
    predictor.draining=draining;
    pacer.report({applied,admittedThrough:depth===undefined?undefined:applied+depth},applied+6n);
    return pacer.workerDelayMs(predictor,input);
  }
  assert.equal(callback(6n),0);
  assert.equal(callback(4n),1);
  assert.equal(pacer.workerDelayMs(predictor,move),0);
  for(const depth of [3n,7n,-1n,undefined])assert.equal(callback(depth),0);
  assert.equal(callback(5n,move,true),0);
  assert.equal(callback(5n,rest),0);
  assert.equal(callback(5n),0);
  assert.equal(callback(5n),1);
}
// A fresh high queue hint can remove one unnumbered interval at most.
{
  const pacer=new WalkPacer(), predictor={applied:1n,draining:false};
  const move={forward:1}, rest={forward:0};
  const trim=(input,n)=>Math.round(pacer.trim(predictor,input,n*stepTime)/stepTime);
  function advance(depth) {
    const applied=++predictor.applied;
    pacer.report({applied,admittedThrough:applied+depth},applied+6n);
  }
  advance(4n);
  assert.equal(trim(move,3),3);
  assert.equal(trim(move,3),3);
  advance(4n);
  assert.equal(trim(move,3),2);
  assert.equal(trim(move,3),3);
  for(const depth of [3n,7n,-1n]) {
    advance(depth);
    assert.equal(trim(move,3),3);
  }
  advance(6n);
  assert.equal(trim(move,1),1);
  advance(6n);
  assert.equal(trim(rest,2),2);
  advance(6n);
  assert.equal(trim(move,2),2);
  advance(6n);
  predictor.draining=true;
  assert.equal(trim(move,2),2);
}

// A queued timeout from the old actor or a prior start cannot run twice.
{
  const calls=[], tasks=[], cancelled=[];
  const deadline=new WalkDeadline(source=>calls.push(source),{
    setTimeout(fn,ms){tasks.push({fn,ms});return tasks.length;},
    clearTimeout(id){cancelled.push(id);}
  });
  deadline.arm();
  assert.equal(tasks[0].ms,17);
  deadline.cancel();
  tasks[0].fn();
  assert.deepEqual(calls,[]);
  deadline.arm();
  deadline.arm(.0005);
  assert.deepEqual(cancelled,[1,2]);
  assert.equal(tasks[2].ms,1);
  tasks[1].fn();
  tasks[2].fn();
  tasks[2].fn();
  assert.deepEqual(calls,['deadline']);
  assert.equal(deadline.pending,undefined);
}

// A late timer must not turn a stationary backlog into several moving steps.
{
  for(const ms of [0,1,7,17,60,130]) for(const fraction of [0,.25,.99]) {
    const remainder=fraction*stepTime;
    const start=boundedWalkStart(0,remainder,ms);
    assert(start>=0 && start<=ms);
    const retained=remainder+(ms-start)/1000;
    const wake=wakeWalkStart(0,remainder,ms);
    assert.equal(wake,Math.min(stepTime,remainder+ms/1000));
    assert(wake<=stepTime);
    const due=frameWalkDue(ms,wake,true);
    const left=wake===stepTime ? 0 : wake;
    assert(Math.abs(left+(due-ms)/1000-stepTime)<1e-10);
    assert.equal(frameWalkDue(ms,wake,false),wake===stepTime ? due : undefined);
    // A regular timer before the due time preserves the same remainder.
    for(const share of [0,.25,.75,.99]) {
      const earlier=ms+(due-ms)*share;
      const carried=left+(earlier-ms)/1000;
      assert(carried<stepTime);
      assert(Math.abs(carried+(due-earlier)/1000-stepTime)<1e-10);
    }
    if(ms>=17)assert.equal(wake,stepTime);
    assert(Math.abs(retained-Math.min(stepTime,remainder+ms/1000))<1e-10);
    assert.equal(boundedWalkStart(start,remainder,ms),start);
    for(const lag of [0,4,16,39,100,200]) {
      const credit=remainder+Math.min(.1,(ms+lag-start)/1000);
      assert(credit<=stepTime+lag/1000+1e-10);
      assert(credit<=remainder+Math.min(.1,(ms+lag)/1000));
    }
  }
}
// A half-window restart keeps the old tail ahead of fresh changes in direction.
{
  const walker={reset(p){this.x=p.x;},move(dx){this.x+=dx;return {x:this.x,y:0,z:0};}};
  const pose={applied:100n,x:0,y:0,z:0};
  const prediction=new WalkPrediction(walker,9n,pose,{deferRepeats:true,resumeAt:24});
  const right={right:1,forward:0,heading:0},left={...right,right:-1};
  const packets=[];
  const session={datagramDesiredSize:0,sendWalk(_,first,steps){packets.push([first,steps]);}};
  for(let i=0;i<60;i++)prediction.step(right);
  prediction.send(session);
  prediction.reconcile({...pose,applied:123n});
  prediction.step(left);
  assert.equal(prediction.pending.length,25);
  prediction.reconcile({...pose,applied:149n});
  assert.equal(prediction.draining,true);
  prediction.reconcile({...pose,applied:124n});
  prediction.step(left);
  assert.equal(prediction.pending.length,25);
  assert.equal(prediction.pending.at(-1),left);
  assert(Math.abs(walker.x-23*1.4*stepTime)<1e-9);
  prediction.send(session);
  for(let i=0;i<60;i++)prediction.step(left);
  assert.equal(prediction.pending.length,48);
  prediction.send(session);
  prediction.reconcile({...pose,applied:149n});
  prediction.step(right);
  prediction.send(session);
  assert.deepEqual(packets,[[101n,Array(24).fill(right)],[125n,Array(24).fill(right)],
    [150n,[...Array(23).fill(left),right]]]);
  assert.equal(prediction.pending.length,24);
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

  // The pending stop survives loss. Only numbering of identical steps stops.
  const single=new WalkPrediction(walker,5n,{applied:0n,x:0,y:0,z:0},
    {confirmedIdle:true,singleNeutral:true,deferRepeats:true});
  packets.length=0;
  for(let i=0;i<60;i++) {single.step(neutral);single.send(session);}
  assert.equal(single.pending.length,1);
  assert.equal(packets.length,60);
  assert(packets.every(p=>p.first===1n && p.last===1n));
  single.step({...neutral,heading:1});
  single.step({...neutral,heading:1,run:true});
  single.step({...neutral,heading:1,run:true});
  assert.equal(single.pending.length,3);
  single.step({...neutral,forward:1});
  single.step(neutral);
  single.step(neutral);
  single.send(session);
  assert.deepEqual(packets.at(-1),{first:1n,last:5n});
  single.reconcile({applied:5n,x:0,y:.4,z:0});
  single.step(neutral);
  assert(!single.position.grounded);
  for(let i=0;i<20;i++) single.step(neutral);
  assert(single.position.grounded && single.pending.length>1 && single.pending.length<10);
  const settled=single.pending.length;
  single.step(neutral);
  assert.equal(single.pending.length,settled);

}

// A scratch object belongs to one reconciliation, even when a sweep fails.
for (const reuseClosed of [false,true]) {
  const calls=[];
  const pose={x:0,y:0,z:0,applied:0n};
  const walker={doorPanel:{pose:{open:false}},reset(){},move(dx,dz,panel,batch){
    calls.push(batch);
    if(calls.length===8) throw Error('failed sweep');
    return {...pose,grounded:true};
  }};
  const p=new WalkPrediction(walker,5n,pose,{reuseClosed});
  const input={forward:1,right:0,heading:1};
  for(let i=0;i<4;i++)p.step(input);
  p.reconcile({...pose,applied:1n});
  assert.equal(p.closedBatch,undefined);
  assert.throws(()=>p.reconcile({...pose,applied:2n}),/failed sweep/);
  assert.equal(p.closedBatch,undefined);
  assert(calls.slice(0,4).every(batch=>batch===undefined));
  assert(calls.slice(4,7).every(batch=>batch===calls[4]));
  if(reuseClosed) {
    assert(calls[4] && calls[7]);
    assert.notEqual(calls[4],calls[7]);
  } else assert(calls.every(batch=>batch===undefined));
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
assert.equal(content.frame,undefined);
{
  const frame={horizontal:'WGS84-local-tangent',latitude_deg:48.8557191467,longitude_deg:2.28755943222,
    axes:['east','up','south'],units:'m',vertical:'NGF-IGN69',origin_height_m:36.78};
  const route=new TextEncoder().encode(JSON.stringify({height_controls:{vertical_datum_m:36.78}}));
  const files={route:{bytes:route.length,sha256:await hash(route),path:'route.json'}};
  resources.set(base+'route.json',route);
  async function load(changes) {
    const bytes=new TextEncoder().encode(JSON.stringify({version:1,scene:'grenelle-ground',files,frame:{...frame,...changes}}));
    const key=await hash(bytes);
    resources.set(base+'manifests/'+key+'.json',bytes);
    return openContent(base,key);
  }
  const cooked=await load({});
  assert.deepEqual(cooked.frame,frame);
  assert.equal((await cooked.json('route')).height_controls.vertical_datum_m,cooked.frame.origin_height_m);
  for(const change of [{axes:['east','north','up']},{vertical:'ellipsoid'},{latitude_deg:48.85},{units:'ft'}])
    await assert.rejects(load(change),/Repère/);
  await assert.rejects((await load({origin_height_m:37.78})).json('route'),/Altitude/);
}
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
console.log('Controlled walking passed the Rapier road replay, wall and steep-rise fixtures, delayed transforms, re-grants, corrected equal-ack poses, duplicate suppression and pending input replay. Browser SDK passed regional authority scope, controller replacement, reconnect, packet selection, explicit retry across disconnect and reload, isolated writer journal, durable receipt ahead of scene, catch-up, target identity, stale receipt, changed scene and manifest/file integrity.');
