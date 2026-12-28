// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Offline replay of the Rust outbox test's public poses and committed private samples.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {FileDescriptorProtoSchema} from '@bufbuild/protobuf/wkt';
import {create,createFileRegistry,fromBinary} from '@bufbuild/protobuf';
import {v0,World} from '@osage/sdk';
import {BinaryReader} from '@bufbuild/protobuf/wire';
import {WalkPrediction} from './prediction.js';

function pose(bytes) {
  const r=new BinaryReader(Uint8Array.from(bytes));
  const result={applied:0n,x:0,y:0,z:0};
  while(r.pos<r.len) {
    const [field,wire]=r.tag();
    assert(field>=1 && field<=4, 'unexpected field in shared pose');
    assert.equal(wire,field===1?0:5);
    if(field===1) result.applied=BigInt(r.uint64());
    else result[['x','y','z'][field-2]]=r.float();
  }
  return Object.freeze(result);
}

// The private test message has six uint64 fields. No live codec registration.
function advisory(bytes) {
  const r=new BinaryReader(Uint8Array.from(bytes)), fields={};
  while(r.pos<r.len) {
    const [field,wire]=r.tag();
    assert(field>=1 && field<=6 && wire===0 && !(field in fields));
    fields[field]=BigInt(r.uint64());
  }
  assert.equal(Object.keys(fields).length,6);
  return {actor:fields[1],session:fields[2],generation:fields[3],tick:fields[4],applied:fields[5],tail:fields[6]};
}

function match(route,tick,position,hint) {
  if(!hint || route.actor!==hint.actor || route.session!==hint.session ||
      route.generation!==hint.generation || tick!==hint.tick || position.applied!==hint.applied ||
      hint.tail<=hint.applied || hint.tail-hint.applied>48n) return position;
  return {...position,admittedThrough:hint.tail};
}

function input(n) {
  return {right:n<=12?1:0,forward:n>16?1:0,heading:n>16?Math.fround(0.7):0,run:false};
}

// Geometry was checked against Bevy in the producer. Keep this replay about
// retained command identity, acknowledgements and actual browser send choices.
function predictor(route,position,enabled,install=enabled) {
  const walker={reset(){},move(){return {x:0,y:0,z:0}}};
  const p=new WalkPrediction(walker,route.actor,position,{admittedPrefix:enabled});
  if(install) assert(p.observeAuthority(route,{
    walkGrant:route.walkGrant,actor:route.actor,epoch:route.generation,home:true
  }));
  return p;
}

function offer(p,route,offset) {
  const packets=[];
  const retained=p.pending.slice(), applied=p.applied;
  p.send({walkGrant:route.walkGrant,sendWalk(actor,first,steps) {
    assert.equal(actor,route.actor);
    assert.deepEqual(steps,retained.slice(offset,offset+24));
    packets.push(first);
  }});
  assert.deepEqual(packets,retained.length?[applied+1n+BigInt(offset)]:[]);
  assert.equal(p.applied,applied);
  assert.deepEqual(p.pending,retained);
}

// Keep one predictor alive through the short recorded windows, including
// skipped public States. Use the same command numbers as the home fixture.
function continuous(route,frames) {
  const spawn={x:0.15,y:0,z:0,applied:0n};
  const baseline=predictor(route,spawn,false), candidate=predictor(route,spawn,true);
  let head=0;
  for(const {tick,position,hint} of frames) {
    const end=Number(position.applied)+(tick%4n===0n?0:2);
    while(head<end) {
      const command=input(++head);
      baseline.step(command);
      candidate.step(command);
    }
    baseline.reconcile(position);
    candidate.reconcile(match(route,tick,position,hint),route.walkGrant,route.generation);
    assert.deepEqual(candidate.pending,baseline.pending);
    assert.equal(candidate.applied,position.applied);
    assert.equal(candidate.pending.length,end-Number(position.applied));
    offer(baseline,route,0);
    offer(candidate,route,0);
  }
  assert.equal(candidate.applied,32n);
}

// Separate saturation trials at each surviving pose. The 48-step histories
// are synthetic, so a change of prefix here says nothing about network latency.
function saturated(route,frame,hint,offset) {
  const {tick,position}=frame;
  const p=predictor(route,position,true);
  for(let i=1;i<=48;i++) p.step(input(Number(position.applied)+i));
  assert.equal(p.pending.length,48);
  p.reconcile(match(route,tick,position,hint),route.walkGrant,route.generation);
  if(offset) {
    const changed=predictor(route,position,true);
    p.pending.forEach(step=>changed.step(step));
    changed.reconcile(match(route,tick,position,hint),route.walkGrant,route.generation);
    offer(changed,{...route,walkGrant:Symbol()},0);
    offer(changed,route,0);
  }
  offer(p,route,offset);
  // Drop the first packet. A duplicate observation must not postpone recovery.
  p.reconcile(match(route,tick,position,hint),route.walkGrant,route.generation);
  offer(p,route,0);
  assert.equal(p.applied,position.applied);
  assert.equal(p.pending.length,48);
}

// Keep the visit token, predictor and pending commands alive while regional
// decisions arrive, including the case where the return overtakes departure.
function transfer(route,frame,decisions,back) {
  const {tick,position,hint}=frame;
  const [initial,away,returned]=decisions;
  const notify=(p,[epoch,home])=>p.observeAuthority(route,{
    walkGrant:route.walkGrant,actor:route.actor,epoch:BigInt(epoch),home
  });
  for(const [first,last] of [[away,returned],[returned,away]]) {
    const p=predictor(route,position,true);
    for(let i=1;i<=48;i++) p.step(input(Number(position.applied)+i));
    const retained=p.pending.slice();
    const sample=match(route,tick,position,hint);
    p.reconcile(sample,route.walkGrant,hint.generation);
    assert.equal(p.admittedThrough,hint.tail);
    assert(notify(p,first));
    assert.equal(p.admittedThrough,undefined);
    assert(!notify(p,initial));
    p.reconcile(sample,route.walkGrant,hint.generation);
    offer(p,route,0);
    assert.equal(notify(p,last),last===returned);
    assert(!notify(p,away));
    assert.equal(p.admissionEpoch,back.hint.generation);
    assert.equal(p.applied,position.applied);
    assert.deepEqual(p.pending,retained);
    // A delayed old hint cannot reinstate the cursor even at the same pose.
    p.reconcile(sample,route.walkGrant,hint.generation);
    offer(p,route,0);
    const current={...route,generation:back.hint.generation};
    p.reconcile(match(current,back.tick,back.position,back.hint),route.walkGrant,current.generation);
    assert.equal(p.admittedThrough,back.hint.tail);
    assert.equal(p.applied,34n);
    assert.deepEqual(p.pending,retained.slice(Number(34n-position.applied)));
    offer(p,route,0); // A partially drained history always retries its prefix.
  }
}

// The SDK decodes the existing game-stream envelope. Only this fixture
// knows the private companion's experimental component type and payload.
function decision(route,bytes,enter) {
  const {message}=fromBinary(v0.ServerMessageSchema,Uint8Array.from(bytes));
  assert.equal(message.case,enter?'entityEnter':'componentChanged');
  assert.equal(message.value.entity,400n);
  if(!enter) assert(!message.value.removed);
  const values=enter?message.value.components.filter(c=>c.type===91):[message.value.component];
  assert.equal(values.length,1);
  const [component]=values;
  assert.equal(component.type,91);
  const reader=new BinaryReader(component.value), fields=new Map();
  while(reader.pos<reader.len) {
    const [field,wire]=reader.tag();
    assert(field>=1 && field<=5 && wire===0 && !fields.has(field));
    fields.set(field,BigInt(reader.uint64()));
  }
  assert.equal(fields.get(1),route.actor);
  assert.equal(fields.get(2),route.session);
  assert([undefined,1n].includes(fields.get(4)));
  if(enter) assert.equal(message.value.snapshotTick,fields.get(5));
  return [fields.get(3),fields.get(4)===1n,fields.get(5)];
}

function linkReplay(route,link,frame) {
  const decisions=link.delivered.map((bytes,i)=>decision(route,bytes,i===0));
  assert.deepEqual(decisions,[[3n,true,16n],[4n,false,35n],[5n,true,38n]]);
  assert.deepEqual(link.disconnected,link.delivered.slice(0,2));
  assert.deepEqual(link.removed.slice(0,-1),link.delivered.slice(0,link.scoped?1:3));
  const leave=fromBinary(v0.ServerMessageSchema,Uint8Array.from(link.removed.at(-1))).message;
  assert.equal(leave.case,'entityLeave');
  assert.equal(leave.value.entity,400n);
  assert.equal(leave.value.reason,3);
  if(!frame) return decisions;

  const start=()=>{
    const p=predictor(route,frame.position,true);
    for(let i=1;i<=48;i++) p.step(input(Number(frame.position.applied)+i));
    p.reconcile(match(route,frame.tick,frame.position,frame.hint),route.walkGrant,frame.hint.generation);
    assert.equal(p.admittedThrough,frame.hint.tail);
    return p;
  };
  const binding={walkGrant:route.walkGrant,actor:route.actor};
  const removed=start();
  for(const bytes of link.removed.slice(1,-1)) {
    const [epoch,home]=decision(route,bytes,false);
    assert(removed.observeAuthority(route,{...binding,epoch,home}));
  }
  assert(removed.removeAuthority(route,binding));
  assert(!removed.observeAuthority(route,{...binding,epoch:3n,home:true}));
  const [later,local]=decision(route,link.delivered[2],false);
  assert(!removed.observeAuthority(route,{...binding,epoch:later,home:local}));
  offer(removed,route,0);

  const disconnected=start();
  const next={...route,walkGrant:Symbol()};
  const [epoch,home]=decision(route,link.disconnected[1],false);
  assert(!disconnected.observeAuthority(next,{...binding,epoch,home}));
  assert(!disconnected.removeAuthority(next,binding));
  offer(disconnected,next,0);
  assert.equal(disconnected.pending.length,48);
  return decisions;
}

// A local descriptor lets World decode the experimental component without
// adding it to the Paris manifest or the SDK's generated messages.
const file=create(FileDescriptorProtoSchema,{
  name:'fixture.proto',package:'fixture',syntax:'proto3',
  messageType:[{name:'Decision',field:['actor','session','epoch','home','first_tick']
    .map((name,i)=>({name,number:i+1,type:i===3?8:4,label:1}))}]
});
const descriptor=createFileRegistry(file,()=>undefined).getMessage('fixture.Decision');
const typeName='fixture.decision/1';
const makeWorld=sessionId=>new World(create(v0.WelcomeSchema,{
  sessionId,schemas:{types:[{id:91,name:typeName,messageType:descriptor.typeName}]}
}));
const envelope=bytes=>fromBinary(v0.ServerMessageSchema,Uint8Array.from(bytes));

function successorReplay(link,indices,privateTicks) {
  const old=makeWorld(7n);
  for(const bytes of link.removed) assert.equal(old.apply(envelope(bytes)).length,1);
  assert.deepEqual(old.apply(envelope(link.delivered[1])),[]);
  assert.deepEqual([...old.entities()],[]);

  const route={actor:2n,session:10n,walkGrant:Symbol()};
  const world=makeWorld(route.session);
  const position={x:0,y:0,z:0,applied:0n};
  const p=predictor(route,position,true,false);
  for(let i=1;i<=48;i++) p.step(input(i));
  const sample={...position,admittedThrough:2n};
  const binding={walkGrant:route.walkGrant,actor:route.actor};
  const expected=[
    ['entered',6n,true,40n,40n],['left'],['entered',6n,true,40n,42n],
    ['changed',7n,false,44n],['left'],['entered',8n,true,46n,47n]
  ];
  assert.equal(link.successor.length,expected.length);
  let scope;
  let visible=false, ignored=0;
  for(const i of indices) {
    const msg=envelope(link.successor[i]);
    const [expectedKind,expectedEpoch,expectedHome,expectedFirst,snapshotTick]=expected[i];
    const sampleTick=snapshotTick===undefined ? undefined : snapshotTick+1n;
    const matched=expectedHome && privateTicks.includes(Number(sampleTick));
    const events=world.apply(msg);
    if(expectedKind==='left' && !visible) {
      assert.deepEqual(events,[]);
      assert.equal(world.get(401n,typeName,descriptor),undefined);
      assert.equal(p.admittedThrough,undefined);
      offer(p,route,0);
      ignored++;
      continue;
    }
    assert.deepEqual(events.map(e=>[e.kind,e.entity]),[[expectedKind,401n]]);
    const [{kind,entity}]=events;
    visible=kind!=='left';
    assert.deepEqual(world.apply(envelope(link.delivered[1])),[]);
    const value=world.get(entity,typeName,descriptor);
    if(kind==='left') {
      assert.equal(value,undefined);
      const outOfScope=msg.message.value.reason===v0.LeaveReason.OUT_OF_SCOPE;
      assert(outOfScope);
      assert(p.removeAuthority(route,{...binding,scope,outOfScope}));
      assert(!p.observeAuthority(route,{...binding,scope,epoch:9n,home:true,firstTick:47n}));
    } else {
      assert.deepEqual([value.actor,value.session,value.epoch,value.home,value.firstTick],
        [route.actor,route.session,expectedEpoch,expectedHome,expectedFirst]);
      const {epoch,home,firstTick}=value;
      const previous=scope, enter=kind==='entered';
      if(enter) {
        assert.equal(msg.message.value.snapshotTick,snapshotTick);
        scope=Object.freeze({entity,snapshotTick:msg.message.value.snapshotTick});
      }
      assert(p.observeAuthority(route,{...binding,scope,enter,epoch,home,firstTick}));
      if(enter && previous) {
        assert.deepEqual(world.apply(envelope(link.successor[0])),[]);
        assert(!p.removeAuthority(route,{...binding,scope:previous}));
        assert(!p.observeAuthority(route,{...binding,scope:previous,epoch:9n,home:false,firstTick:47n}));
        p.reconcile(sample,route.walkGrant,epoch,previous);
        assert.equal(p.admittedThrough,undefined);
      }
      if(matched) assert(p.acceptWalkSample(route,{...binding,scope,epoch,tick:sampleTick,applied:0n,tail:2n}));
    }
    assert.equal(p.admittedThrough,matched?2n:undefined);
    offer(p,route,matched?2:0);
  }
  assert.equal(world.get(401n,typeName,descriptor).epoch,8n);
  assert.equal(p.admissionEpoch,8n);
  assert.equal(p.pending.length,48);
  return ignored;
}

// A single sender survives a missed confirmation, a drained queue and a
// refill. Only the WebSocket receipts from the live Paris process count.
function liveRecovery(log) {
  const cases=new Set(), poses=new Map();
  let published=0, confirmed=0, drained=0;
  for(const line of log.split('\n')) {
    if(!line.includes('walk-live=')) continue;
    const [tcp,inFlight,cut,binding,frames]=JSON.parse(line.split('walk-live=')[1]);
    assert.equal(typeof tcp,'boolean');
    assert.equal(typeof inFlight,'boolean');
    assert(['live','exit','change','busy','early','advance','rewrite'].includes(cut));
    const key=JSON.stringify([tcp,inFlight,cut]);
    assert(!cases.has(key));
    cases.add(key);
    assert.deepEqual(binding,{actor:2,session:7,generation:3,tick:17});
    const route={actor:2n,session:7n,generation:3n,walkGrant:Symbol()};
    const p=predictor(route,{x:0.15,y:0,z:0,applied:0n},true);
    const recovery=['busy','early','advance'].includes(cut);
    assert.equal(frames.length,recovery?5:cut==='live'?3:1);
    let head=0, prior;
    for(const [index,[number,kind,bytes,privateBytes]] of frames.entries()) {
      assert.equal(number,17+index);
      assert(Number.isInteger(kind) && kind>0);
      if(!poses.has(number)) poses.set(number,[kind,bytes]);
      assert.deepEqual([kind,bytes],poses.get(number));
      const tick=BigInt(number), position=pose(bytes);
      assert.equal(position.applied,BigInt(2*(number-16)));
      const expected=recovery?[18,19,21].includes(number):
        cut==='live'?number<=18:cut==='rewrite';
      assert.equal(privateBytes!==null,expected);
      const hint=privateBytes===null?null:advisory(privateBytes);
      const end=Number(position.applied)+(number===20?0:2);
      while(head<end) {
        head++;
        p.step({right:0,forward:head<=4?1:0,heading:0,run:false});
      }
      if(prior) assert.equal(match(route,tick,position,prior),position);
      p.reconcile(match(route,tick,position,hint),route.walkGrant,route.generation);
      assert.equal(p.applied,position.applied);
      assert.equal(p.pending.length,end-Number(position.applied));
      assert.equal(p.admittedThrough,expected?BigInt(end):undefined);
      if(number===20) {
        assert.equal(p.pending.length,0);
        drained++;
      }
      offer(p,route,0);
      saturated(route,{tick,position},hint,expected?2:0);
      if(hint) {
        prior=hint;
        confirmed++;
      }
      published++;
    }
  }
  assert.deepEqual([cases.size,published,confirmed,drained],[28,84,48,12]);
  return {schedules:cases.size,published,confirmed,drained};
}

const log=readFileSync(process.argv[2],'utf8');
const live=liveRecovery(process.argv[3]?readFileSync(process.argv[3],'utf8'):log);
// The Rust receivers attest the lane and payload of each packet. Require
// one complete three-peer loopback run per folding and queue combination.
const quic=[...log.matchAll(/walk-quic scoped=(true|false) folded=(true|false) public=(\d+) private=(\d+) observer=(\d+)/g)];
assert.equal(quic.length,4);
assert.equal(new Set(quic.map(row=>row.slice(1,3).join('/'))).size,4);
for(const row of quic) assert.deepEqual(row.slice(3).map(Number),[17,7,17]);
const admitted=log.split('\n').filter(line=>line.includes('walk-admitted='))
  .map(line=>JSON.parse(line.split('walk-admitted=')[1]));
assert.equal(admitted.length,4);
for(const run of admitted) {
  assert.deepEqual(run,admitted[0]);
  assert.equal(run.length,8);
  for(const [i,[tick,session,bytes]] of run.entries()) {
    assert.equal(tick,41+i);
    assert.equal(session,10);
    const intent=fromBinary(v0.IntentSchema,Uint8Array.from(bytes));
    assert.equal(intent.entity,2n);
    assert.equal(intent.sequence,BigInt([40,42,44,44,46,48,52,54][i]));
    assert(intent.input.value.length>0);
  }
}
const cutoffs=log.split('\n').filter(line=>line.includes('walk-cutoff='))
  .map(line=>JSON.parse(line.split('walk-cutoff=')[1]));
assert.equal(cutoffs.length,8);
for(const reverse of [false,true]) for(const late of [false,true]) {
  const pair=cutoffs.filter(([r,l])=>r===reverse && l===late);
  assert.equal(pair.length,2);
  assert.deepEqual(pair[0],pair[1]);
  const [,,session,bytes]=pair[0];
  assert.equal(session,late?7:10);
  const intent=fromBinary(v0.IntentSchema,Uint8Array.from(bytes));
  assert.equal(intent.entity,2n);
  assert.equal(intent.sequence,40n);
  if(late) assert.notDeepEqual(bytes,admitted[0][0][2]);
  else assert.deepEqual(bytes,admitted[0][0][2]);
}
const replacements=log.split('\n').filter(line=>line.includes('walk-replacement='))
  .map(line=>JSON.parse(line.split('walk-replacement=')[1]));
assert.equal(replacements.length,4);
for(const scoped of [false,true]) for(const folded of [false,true]) {
  const matches=replacements.filter(row=>row.scoped===scoped && row.folded===folded);
  assert.equal(matches.length,1);
  // Nine more public ticks reach all three sockets. Only the successor
  // gets the two post-snapshot samples, one per return to visibility.
  assert.deepEqual(matches[0].datagrams,[24+9,17+9,17+9+2]);
  assert.deepEqual(matches[0].ticks,[43,48]);
  const {movement}=matches[0];
  assert.deepEqual(movement,replacements[0].movement);
  assert.equal(movement.length,9);
  const route={actor:2n,session:10n,walkGrant:Symbol()};
  const p=predictor(route,pose(movement[0][1]),true,false);
  for(let n=37;n<=54;n++) p.step({forward:1,right:0,heading:n<45?0.25:Math.fround(-0.4),run:false});
  let prior;
  for(const [i,[tick,bytes,sample]] of movement.entries()) {
    assert.equal(tick,40+i);
    const position=pose(bytes), {x,y,z,applied}=position;
    assert.equal(applied,BigInt(36+2*i));
    assert.notDeepEqual([x,y,z],prior);
    prior=[x,y,z];
    if(tick===43 || tick===48) {
      const generation=tick===43?6n:8n, hint=advisory(sample);
      assert.deepEqual(hint,{actor:2n,session:10n,generation,tick:BigInt(tick),applied,tail:applied+2n});
      assert.equal(match({...route,generation},BigInt(tick),position,hint).admittedThrough,hint.tail);
      assert.equal(match({...route,generation,session:7n},BigInt(tick),position,hint),position);
    } else assert.equal(sample,null);
    p.reconcile(position,route.walkGrant);
    assert.equal(p.applied,applied);
    assert.equal(p.pending.length,54-Number(applied));
    offer(p,route,0);
  }
}
const links=log.split('\n').filter(line=>line.includes('advisory-authority='))
  .map(line=>JSON.parse(line.split('advisory-authority=')[1]));
assert.equal(links.length,8);
let writers=0, ignoredLeaves=0, purged=0, writtenSamples=0;
const queuedPoses={ordinary:0,scoped:0};
for(const link of links) {
  assert.equal(link.schedules.length,32);
  assert.equal(link.privateTicks.length,32);
  assert.equal(link.publicTicks.length,32);
  for(const [mask,indices] of link.schedules.entries()) {
    // Model pending entries and changes separately from irrevocable leaves.
    const expected=[];
    let pending=[];
    for(const [i,bytes] of link.successor.entries()) {
      if(link.scoped && envelope(bytes).message.case==='entityLeave') {
        pending=[];
        expected.push(i);
      } else pending.push(i);
      if(mask & (1<<i)) {
        expected.push(...pending);
        pending=[];
      }
    }
    assert.deepEqual(indices,[...expected,...pending]);
    const ticks=link.privateTicks[mask];
    // A scoped pose survives when the queue drains before the next
    // pose replaces it. The private tail also needs uninterrupted scope.
    const poses=link.publicTicks[mask];
    const expectedPoses=[], expectedSamples=[];
    for(const [entry,tick,next] of [[0,41,2],[2,43,5],[5,48,6]]) {
      const drained=entry===5 || Boolean(mask & (1<<entry));
      if(drained) expectedSamples.push(tick);
      const beforeNext=((1<<next)-1)^((1<<entry)-1);
      if(!link.scoped || drained || (mask & beforeNext)) expectedPoses.push(tick);
    }
    assert.deepEqual(poses,expectedPoses);
    assert.deepEqual(ticks,expectedSamples);
    queuedPoses[link.scoped?'scoped':'ordinary']+=poses.length;
    writtenSamples+=ticks.length;
    ignoredLeaves+=successorReplay(link,indices,ticks);
    purged+=link.successor.length-indices.length;
    writers++;
  }
}
assert.deepEqual(queuedPoses,{ordinary:384,scoped:336});
assert.deepEqual([writers,ignoredLeaves,purged,writtenSamples],[256,96,160,512]);
const runs=log.split('\n').filter(line=>line.includes('advisory-sender='))
  .map(line=>JSON.parse(line.split('advisory-sender=')[1]));
assert.equal(runs.length,12);
const seen=new Set();
let total=0, matched=0, reordered=0, delayed=0, transfers=0;
for(const run of runs) {
  const {folded,scoped,delay}=run;
  assert([1,2,4].includes(delay) && typeof folded==='boolean' && typeof scoped==='boolean');
  seen.add(JSON.stringify([folded,scoped,delay]));
  const route={actor:BigInt(run.actor),session:BigInt(run.session),generation:BigInt(run.generation),walkGrant:Symbol()};
  assert.deepEqual(run.decisions,[[3,true,16],[4,false,35],[5,true,38]]);
  assert.equal(route.generation,BigInt(run.decisions[0][0]));
  const [t,bytes,privateBytes]=run.returned;
  const back={tick:BigInt(t),position:pose(bytes),hint:advisory(privateBytes)};
  assert.deepEqual([back.tick,back.position.applied,back.hint.tail,back.hint.generation],[39n,34n,36n,5n]);
  saturated({...route,generation:BigInt(run.decisions[2][0])},back,back.hint,2);
  const frames=run.delivered.map(([t,bytes,privateBytes])=>({
    tick:BigInt(t),position:pose(bytes),hint:privateBytes && advisory(privateBytes)
  }));
  const pair=links.filter(link=>link.scoped===scoped && link.folded===folded);
  assert.deepEqual(pair.map(link=>link.tcp),[false,true]);
  const paths=pair.map(link=>linkReplay(route,link,frames.find(frame=>frame.hint)));
  const stride=scoped?delay:1;
  assert.equal(frames.length,16/stride);
  continuous(route,frames);
  const hints=frames.filter(f=>f.hint).map(f=>f.hint);
  assert.deepEqual(hints.map(h=>Number(h.tick)),delay===1?[25,26,27,29,30,31]:delay===2?[26,30]:[]);
  const reverse=hints.slice().reverse();
  for(const [i,frame] of frames.entries()) {
    assert.equal(frame.tick,BigInt(16+(i+1)*stride));
    assert.equal(frame.position.applied,2n*(frame.tick-16n));
    total++;
    saturated(route,frame,null,0);
    saturated(route,frame,frame.hint,frame.hint?2:0);
    if(frame.hint) {
      matched++;
      saturated(route,frame,reverse.shift(),0);
      reordered++;
      for(const path of paths) {
        transfer(route,frame,path,back);
        transfers+=2;
      }
      assert(frames[i+1]);
      saturated(route,frames[i+1],frame.hint,0);
      delayed++;
    }
  }
  assert.equal(reverse.length,0);
}
assert.equal(seen.size,12);
assert.deepEqual([total,matched,reordered,delayed],[152,32,32,32]);
assert.equal(transfers,128);
console.log({live,loopback:quic.length,cutoffs:cutoffs.length,admitted:admitted.flat().length,replacements:replacements.length,lifecycles:links.length,writers,writtenSamples,queuedPoses,ignoredLeaves,purged,schedules:seen.size,publicPoses:total,matched,reordered,delayed,transfers,changedShortWindows:0});
