// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {privateOpeningTiming} from './shared.js';
import {alignTimeline} from './walk-frame-gaps.mjs';
import {createWalker} from './walker.js';
import {WalkPrediction} from './prediction.js';
import {WalkCatchupView,openingPreview} from './walk-drain-view.js';
import {fileURLToPath} from 'node:url';
import {create,fromBinary,toBinary} from '@bufbuild/protobuf';
import {v0,World,Session,FrameReader,frame} from '@osage/sdk';
import {encodeOpeningNotice,encodePrivateOpening,OpeningNotice} from './walk-opening-notice.js';

const live=process.argv[2]==='--live';
const writer=live || process.argv.includes('--writer');
if(writer)assert(['--preview','--browser','--draws'].every(flag=>process.argv.includes(flag)));
const type=127; // Unregistered private type, as in the offline Rust size probe.
const envelope=(tick,serverTimeUs,values)=>create(v0.ServerMessageSchema,
  {message:{case:'state',value:{tick,serverTimeUs,values}}});
const encode=m=>toBinary(v0.ServerMessageSchema,m);
const decode=b=>fromBinary(v0.ServerMessageSchema,b);
const item=(entity,value)=>({entity,component:{type,value}});
const hash=b=>createHash('sha256').update(b).digest('hex');

// The captures contain lengths and identities, not the original wire bytes.
// Fill one ordinary component to the recorded size and preserve it on decode.
function exercise(anchor,current,notice,now,read,carrier) {
  const tick=BigInt(read.tick), time=BigInt(read.preparedUs), actor=anchor.actor;
  const state=n=>envelope(tick,time,[{entity:actor,component:{type:1,value:new Uint8Array(n)}}]);
  const plain=state(2*read.bytes-encode(state(read.bytes)).length);
  assert.equal(encode(plain).length,read.bytes);
  const bytes=encode(envelope(tick,time,[...plain.message.value.values,item(actor,encodeOpeningNotice(notice))]));
  assert(bytes.length<=carrier.limit && bytes.length-read.bytes<=64);
  const m=decode(bytes), gate=new OpeningNotice(type,anchor);
  const accepted=gate.inspect(m,current,now);
  assert.deepEqual(accepted,writer && current.applied>anchor.applied ? undefined : notice);
  assert.equal(gate.inspect(m,current,now),undefined);
  assert.deepEqual(encode(m),bytes);
  // A stale ordinary value must still fail the SDK's per-component tick check.
  const world=new World(create(v0.WelcomeSchema,{schemas:{types:[{id:1,name:'probe',volatile:true}]}}));
  world.apply(create(v0.ServerMessageSchema,{message:{case:'entityEnter',value:{entity:actor}}}));
  const fresh=envelope(tick+1n,time+1n,[{entity:actor,component:{type:1,value:Uint8Array.of(1)}}]);
  assert.equal(world.apply(fresh).length,1);
  assert.deepEqual(world.apply(m),[]);
  assert.equal(world.tick,tick+1n);
  m.message.value.values.pop();
  assert.deepEqual(encode(m),encode(plain));
  return {extra:bytes.length-read.bytes,accepted,bytes};
}

// Node fixture overhead only. Preserve the measured page task and add this
// cost separately to avoid claiming that a browser decoded the new field.
function browserTiming(trace,anchor,current,now,bytes,expected) {
  const {metadata,tasks,displayTimes}=alignTimeline(trace.timeline,
    trace.walkFrames.map(f=>f.map(t=>Math.round(t*1000))));
  const samples=[];
  for(let i=0;i<288;i++){
    const gate=new OpeningNotice(type,anchor);
    const start=process.hrtime.bigint();
    const accepted=live ? gate.inspectChange(decode(bytes),current,now) : gate.inspect(decode(bytes),current,now);
    const elapsed=Number(process.hrtime.bigint()-start);
    assert.equal(Boolean(accepted),Boolean(expected));
    if(i>=32)samples.push(elapsed);
  }
  samples.sort((a,b)=>a-b);
  return {decodeNs:samples,offset:metadata.offset_us,spread:metadata.spread_us,
    presented:metadata.presented?.map(row=>row.display_us??null),tasks,displayTimes};
}

// A real SDK reader with a local, negotiated link. Simulate independent
// delivery overtaking the entity snapshot, then a later re-entry.
function independentFixture(anchor,current,notice,now,record,typeId=type) {
  const welcome=create(v0.WelcomeSchema,{independentComponents:[typeId],
    schemas:{types:[{id:typeId,name:'paris.private_opening/1',volatile:false}]}});
  let closed=false, decoded=0;
  const session=new Session({transport:'webtransport',close(){closed=true;}},welcome);
  const gate=new OpeningNotice(typeId,anchor), delivered=[];
  const timing=privateOpeningTiming(),received=[];
  session.onMessage(m=>{
    if(m.message.case==='componentChanged'){
      received.push(timing.take(m));
      assert.equal(timing.take(m),undefined);
      delivered.push(gate.inspectChange(m,current,now));
    }
  });
  const game=(kind,entity)=>session.deliver(create(v0.ServerMessageSchema,{message:{case:kind,value:{entity}}}));
  const companion=record?.entity??anchor.actor+10000n;
  assert.notEqual(companion,anchor.door);
  const change=record??{entity:companion,component:{
    type:typeId,value:encodePrivateOpening(anchor.actor,notice)}};
  function send(sequence,enter){
    const wire=frame(toBinary(v0.IndependentComponentSchema,create(v0.IndependentComponentSchema,
      {sequence,enter,change})));
    const reader=new FrameReader();
    reader.push(wire.slice(0,-1));
    assert.equal(reader.next(),undefined);
    reader.push(wire.slice(-1));
    session.receiveIndependent(reader.next(),m=>{
      decoded++;
      const sample={start:0,end:wire.length,readUnixMs:10*decoded,decodedUnixMs:10*decoded+1};
      timing.observe(m,{...sample,lane:'game'});
      assert.equal(timing.take(m),undefined);
      timing.observe(m,{...sample,lane:'independent',wirePayload:wire});
      assert.equal(timing.take(structuredClone(m)),undefined);
    });
    assert.equal(reader.bufferedBytes,0);
    return wire.length;
  }
  game('entityEnter',anchor.door);
  game('entityEnter',anchor.actor);
  const length=send(1n,3n);
  assert.equal(decoded,1);
  assert.deepEqual(delivered,[]);
  game('entityEnter',companion);
  assert.deepEqual(delivered,[current.applied===anchor.applied ? notice : undefined]);
  assert.deepEqual(received,[{start:0,end:length,readUnixMs:10,decodedUnixMs:11}]);
  send(1n,3n);
  game('entityLeave',companion);
  send(2n,3n);
  game('entityEnter',companion);
  send(3n,3n);
  assert.equal(delivered.length,1);
  assert.equal(closed,false);
  send(5n,4n);
  assert.equal(closed,true);
  return {bytes:length,accepted:Boolean(delivered[0])};
}

function boundaries() {
  const a={realm:'a',generation:1,actor:5n,session:2n,door:7n,ownerEpoch:1n,revision:2n,
    applied:9n,preparedUs:80n,head:15n,draining:true,open:false,available:true};
  const n={session:2n,door:7n,ownerEpoch:1n,openRevision:3n,restart:10n,tail:12n,admittedUs:123n};
  const value=encodeOpeningNotice(n);
  const message=(v=value)=>envelope(1n,50n,[item(5n,v)]);
  const gate=new OpeningNotice(type,a);
  independentFixture(a,a,n,123n);
  independentFixture(a,{...a,applied:10n},n,123n);
  const changed=patch=>create(v0.ServerMessageSchema,{message:{case:'componentChanged',
    value:{...item(6n,encodePrivateOpening(a.actor,n)),...patch}}});
  for(const patch of [{removed:true},{projectsTransform:true},{entity:a.actor},{entity:a.door},
      {component:{type:1,value:encodePrivateOpening(a.actor,n)}},{component:{type,value}},
      {component:{type,value:encodePrivateOpening(7n,n)}},{component:{type,value:Uint8Array.of(8)}},
      {component:{type,value:Uint8Array.from([...encodePrivateOpening(a.actor,n),0])}}])
    assert.equal(gate.inspectChange(changed(patch),a,123n),undefined);
  assert.equal(gate.inspectChange(changed({}),{...a,session:3n},123n),undefined);
  assert.equal(gate.inspectChange(changed({}),{...a,ownerEpoch:2n},123n),undefined);
  for(const change of [{realm:'b'},{generation:2},{actor:6n},{session:3n},{door:8n},{ownerEpoch:2n},
      {revision:4n},{open:true},{applied:10n},{head:16n},{draining:false},{available:false}])
    assert.equal(gate.inspect(message(),{...a,...change},123n),undefined);
  for(const change of [{session:3n},{door:8n},{ownerEpoch:2n},{openRevision:4n},{restart:11n},
      {tail:9n},{tail:16n},{admittedUs:79n},{admittedUs:124n}])
    assert.equal(gate.inspect(message(encodeOpeningNotice({...n,...change})),a,123n),undefined);
  for(const bytes of [value.slice(0,-1),new Uint8Array(65),Uint8Array.of(0),Uint8Array.from([...value,0]),
      Uint8Array.from([8,130,0,...value.slice(2)])])
    assert.equal(gate.inspect(message(bytes),a,123n),undefined);
  for(const values of [[],[item(6n,value)],[item(5n,value),item(5n,value)]])
    assert.equal(gate.inspect(envelope(1n,50n,values),a,123n),undefined);
  assert.deepEqual(gate.inspect(message(),a,123n),n);
  assert.equal(gate.inspect(message(),a,123n),undefined);
  assert.throws(()=>new OpeningNotice(type,{...a,head:58n}));
  assert.throws(()=>encodeOpeningNotice({...n,tail:1n<<64n}));
  exercise(a,{...a,open:true,revision:3n},n,123n,{tick:'1',preparedUs:'50',bytes:1046},{limit:1421});
}

// Keep the projection independent of the regional reference. A draw samples
// the last completed callback and advances the correction capsule exactly once.
async function drawReplay(manifest,wasm,trace,restore,clock,read,notice,early,restart) {
  const files=JSON.parse(readFileSync(manifest)).files;
  const asset=name=>{
    const f=files[name], bytes=readFileSync(join(dirname(dirname(manifest)),f.path));
    assert.equal(hash(bytes),f.sha256);
    return JSON.parse(bytes);
  };
  const route=asset('route'), mesh=asset('contact');
  const shape={spec:asset('door'),module:await WebAssembly.compile(readFileSync(wasm))};
  const walker=await createWalker(route,mesh,shape);
  const preview=process.argv.includes('--preview');
  const frozen=trace.acks.find(a=>a.window.ordinal===early.ordinal);
  let contact;
  if(preview){
    assert(frozen.accepted && frozen.available && !frozen.open && frozen.revision==='2');
    walker.doorPanel.observe({id:'grenelle-door',open:false,revision:2n,ownerEpoch:BigInt(frozen.ownerEpoch)});
    assert.equal(walker.doorPanel.pose.open,false);
    const [x,y,z]=frozen.feet;
    const p=new WalkPrediction(walker,BigInt(frozen.actor),{x,y,z,applied:BigInt(frozen.seq)});
    const commands=trace.steps.filter(s=>BigInt(s.seq)>BigInt(frozen.seq) && BigInt(s.seq)<=BigInt(frozen.headSeq));
    assert.equal(commands.length,early.path.length-1);
    contact={steps:commands.length,max_m:0};
    for(const [i,s] of commands.entries()){
      assert.equal(BigInt(s.seq),BigInt(frozen.seq)+BigInt(i+1));
      assert(!s.open && s.revision===frozen.revision && s.doneUnixMs<=frozen.doneUnixMs);
      p.move(s,walker.doorPanel.pose);
      contact.max_m=Math.max(contact.max_m,Math.hypot(p.position.x-x,p.position.z-z));
    }
  }
  const panel={id:'grenelle-door',open:true,revision:3n,ownerEpoch:BigInt(frozen.ownerEpoch)};
  walker.doorPanel.observe(panel);
  const predictor={walker:{doorPanel:{pose:walker.doorPanel.pose}}};
  const opening=trace.states.find(s=>s.source==='observe' && s.revision==='3' && s.open);
  const closed=trace.states.find(s=>s.source==='observe' && s.revision==='4');
  const acks=trace.acks.filter(a=>a.accepted && a.window.ordinal>=early.ordinal);
  const base=BigInt(early.base);
  const offset=(clock[0]+clock[1])/2;
  const xyz=([x,y,z])=>({x,y,z});
  const steps=(at,prepared)=>Math.max(0,Math.floor((Math.round((at+offset)*1000)-Number(prepared))*60/1e6));
  const result={};
  assert.equal(trace.walkDisplays.length,trace.walkFrames.length);
  const first=trace.walkFrames.findLastIndex(f=>f[2]+clock[1]<restore)-(process.argv.includes('--browser')?3:0);
  assert(first>=0);
  const at=read.readUnixMs, next=trace.walkFrames.findIndex(f=>f[0]>at);
  const prev=trace.walkFrames[next-1];
  assert(next>first && prev[4]<at && at<restart.release);
  const lastCost=prev[2]-prev[1];
  const anchor=acks.findLast(a=>a.doneUnixMs<at);
  assert(anchor && anchor.window.draining && (anchor.seq===early.base || writer && !notice));
  const triggered=[];
  for(const [kind,cost] of [['zero',0],['fast',4],['previous',lastCost]]){
    for(const lead of [0,2])triggered.push([kind+lead,0,1,lead,cost]);
  }
  for(const lead of [1,2,3]){
    if(lead!==2)triggered.push(['previous'+lead,0,1,lead,lastCost]);
    triggered.push(['reserve3Previous'+lead,0,3,lead,lastCost]);
  }
  const writerModes=[['previewLoss4',Infinity,1,4]];
  if(writer && notice)writerModes.push([live?'previewIndependent':'previewWriter',0,1,4,lastCost]);
  for(const [name,delay,reserve,lead=0,cost] of writer ? writerModes : [
    ...triggered,
    ...(preview ? [['preview',0,1,2,lastCost],['previewLoss',Infinity,1],['previewLead',0,1,2],
      ...[3,4,5,6].map(lead=>['preview'+lead,0,1,lead,lastCost])] : []),
    ['loss',Infinity,1],['read',0,1],['delay5',5,1],['reserve3',0,3],
    ['lead1',0,1,1],['lead2',0,1,2],['lead3',0,1,3],['lead4',0,1,4],
  ]){
    const paths={instant:[],bounded:[],extra:[]};
    const keys=['bounded','extra'];
    if(cost!==undefined){
      keys.push('front');
      paths.front=[];
    }
    const views=keys.map(()=>new WalkCatchupView(walker));
    let joined,firstUse,free=-Infinity;
    const previews=[];
    const schedule=[];
    let inserted=false;
    for(let i=first;i<trace.walkFrames.length;i++){
      const insert=i===next && cost!==undefined && !inserted;
      const frame=trace.walkFrames[i];
      // Ordinary callbacks retain their recorded inputs and durations.
      // Delay their execution until the preceding rendering task ends.
      const shift=cost===undefined ? 0 : Math.max(0,free-frame[0]);
      const draw=insert ? at : frame[1]+shift;
      const sample=insert ? {foot:early.path[0],ordinal:anchor.window.ordinal} : trace.walkDisplays[i];
      if(closed && draw>=closed.atUnixMs)break;
      if(cost!==undefined){
        free=insert ? at+cost : frame[4]+shift;
        schedule.push([draw,insert ? at+cost : frame[2]+shift]);
      }
      const ordinary=xyz(sample.foot);
      let target;
      if(draw<=restart.up){
        if(draw>=restart.release){
          const row=restart.rows.findLast(r=>r.at<=draw);
          target=xyz(row.feet[reserve-1]);
        }else if(insert || draw>read.readUnixMs+delay || draw>opening.atUnixMs){
          const pose=acks.findLast(a=>a.window.ordinal<=sample.ordinal);
          assert(pose && pose.doneUnixMs<=draw && pose.window.draining);
          const served=Number(BigInt(pose.seq)-base)+steps(draw,pose.packet.preparedUs);
          let index=Math.min(Number(BigInt(pose.admittedThrough)-base),served);
          if(insert || draw>read.readUnixMs+delay){
            firstUse??=draw;
            index=Math.max(index,Math.min(Number(notice.tail-base),2+steps(draw,notice.admittedUs)));
          }
          // A lead can consume only commands already admitted. It never
          // changes the numbered input window or predicts another receipt.
          const tail=insert || draw>read.readUnixMs+delay ? Math.max(Number(notice.tail-base),
            Number(BigInt(pose.admittedThrough)-base)) : Number(BigInt(pose.admittedThrough)-base);
          index=Math.min(tail,index+lead);
          if(name.startsWith('preview') && !insert && draw<=read.readUnixMs+delay && draw>opening.atUnixMs){
            const observed=trace.states.findLast(s=>s.source==='observe' && s.atUnixMs<draw);
            const prefix=openingPreview(frozen,observed,pose,early.path);
            if(prefix>index){
              previews.push({draw,index:prefix});
              index=prefix;
            }
          }
          assert(index>=0 && index<early.path.length);
          target=xyz(early.path[index]);
        }
      }
      const record=(list,foot)=>list.push([foot.x,foot.y,foot.z]);
      record(paths.instant,target??ordinary);
      for(const [j,key] of keys.entries()){
        // Transfer one correction step from the following draw to the
        // triggered draw. The two draws still share four extra steps.
        const bonus=key==='front' ? (insert ? 3 : i===next ? 1 : 2) : 2*j;
        const row=views[j].draw(predictor,ordinary,target,Math.round(draw*1000),bonus);
        record(paths[key],row?.foot??ordinary);
      }
      if(insert){
        inserted=true;
        i--;
      }
      if(draw>restart.up && views.every(v=>!v.active)){
        joined=draw-restart.up;
        break;
      }
    }
    assert(paths.instant.length>1);
    const trigger=cost===undefined?undefined:{index:next-first,cost,schedule};
    result[name]={paths,trigger,previews:previews.length?previews:undefined,joinedMs:joined??null,firstUseMs:firstUse===undefined?null:firstUse-read.readUnixMs};
  }
  return {first,result,contact};
}

async function replay(folder,visit,manifest,wasm) {
  const files=JSON.parse(readFileSync(join(folder,'positions-and-latency.json'))).files;
  const load=name=>{
    const bytes=readFileSync(join(folder,name));
    if(files[name])assert.equal(hash(bytes),files[name]);
    return JSON.parse(bytes);
  };
  assert.equal(files['network-trace.json'],visit.trace);
  const trace=load('network-trace.json'), client=load('network-client.json');
  const wire=load('walk-bytes.json'), clock=wire.host_minus_predictor_clock_ms;
  const {deadline,projection}=visit.timed_drain, joint=projection.joint;
  const packet=deadline.signals.moving_packet;
  const carrier=packet.queue.independent.attachments[writer?'next':'construction'];
  assert.deepEqual(carrier.outcomes,['constructed']);
  const reads=trace.datagramReads.filter(r=>r.readUnixMs===carrier.read_ms &&
    Number(r.tick)===carrier.tick && r.bytes===carrier.size);
  assert.equal(reads.length,1);
  const [read]=reads, callbacks=trace.acks.filter(a=>a.packet?.read?.index===read.index &&
    a.packet.read.connection===read.connection);
  const observed=trace.states.findLast(s=>s.source==='observe' && s.atUnixMs<read.readUnixMs);
  const prior=trace.acks.find(a=>a.window.ordinal===joint.ordinal);
  assert(prior.accepted && prior.doneUnixMs<read.readUnixMs && prior.packet.read.connection===read.connection);
  const last=[...trace.acks,...trace.steps].filter(e=>e.doneUnixMs<read.readUnixMs)
    .sort((a,b)=>a.window.ordinal-b.window.ordinal).at(-1);
  const context=(e,panel)=>({
    realm:e.realm,generation:e.generation,session:BigInt(e.session),actor:BigInt(e.actor),
    door:BigInt(client.entity),ownerEpoch:BigInt(panel.ownerEpoch),revision:BigInt(panel.revision),
    open:panel.open,available:panel.available,draining:e.window.draining,
    applied:BigInt(e.window.applied),head:BigInt(e.window.applied)+BigInt(e.window.pending)
  });
  for(const k of ['realm','generation','session','actor','ownerEpoch'])assert.equal(observed[k],last[k]);
  const anchor={...context(prior,prior),preparedUs:BigInt(prior.packet.preparedUs)}, current=context(last,observed);
  assert.equal(anchor.applied,BigInt(joint.base));
  assert.equal(anchor.head,BigInt(projection.head));
  const admission=packet.constructed[0]-joint.carrier.construction_ms[0];
  assert.equal(wire.trace_sha256,visit.trace);
  assert.equal(wire.actor,prior.actor);
  assert.equal(client.epoch,prior.ownerEpoch);
  assert.equal(deadline.signals.decision<=admission,true);
  const notice={session:BigInt(wire.session),door:BigInt(client.entity),ownerEpoch:BigInt(client.epoch),
    openRevision:3n,restart:BigInt(joint.base+1),tail:BigInt(joint.base+joint.admitted),
    admittedUs:BigInt(Math.round(admission*1000))};
  const times=clock.map(offset=>BigInt(Math.round((read.readUnixMs+offset)*1000)));
  const {accepted,extra,bytes}=exercise(anchor,current,notice,times[0],read,carrier);
  const timing=process.argv.includes('--browser') ? browserTiming(trace,anchor,current,times[0],bytes,accepted) : undefined;
  if(accepted)assert.equal(accepted.restart,anchor.applied+1n);
  if(writer)assert(carrier.send_us>=Number(notice.admittedUs));
  const script=fileURLToPath(new URL('./check-walk-starts.mjs',import.meta.url));
  assert.equal(hash(readFileSync(script)),projection.script_sha256);
  assert.equal(hash(readFileSync(wasm)),projection.wasm_sha256);
  const {early,restart}=JSON.parse(execFileSync(process.execPath,[script,manifest,wasm,folder,'--opening-path',
    '--anchor-before='+(admission-clock[1])]));
  assert.equal(early.ordinal,joint.ordinal);
  // Price the instantaneous change from the frozen anchor to the notice-only target.
  const steps=accepted ? times.map(t=>Math.min(Number(accepted.tail-anchor.applied),2+Number((t-accepted.admittedUs)*60n/1000000n))) : [];
  const distance=steps.map(i=>Math.hypot(early.path[i][0]-early.path[0][0],early.path[i][2]-early.path[0][2]));
  const draws=process.argv.includes('--draws') ? await drawReplay(manifest,wasm,trace,
    load('positions-and-latency.json').cut_removed_unix_ms,clock,read,accepted,early,restart) : undefined;
  const independent=independentFixture(anchor,current,notice,times[0]);
  assert.equal(independent.accepted,Boolean(accepted));
  const offer=writer ? {number:carrier.offered,tick:carrier.tick,sendUs:carrier.send_us,
    admittedUs:Number(notice.admittedUs),applied:Number(current.applied),base:joint.base,
    preparedUs:Number(read.preparedUs),accepted:Boolean(accepted)} : undefined;
  return {trace:visit.trace,read:read.index,extra,alreadyOpen:current.open,steps,distance,draws,timing,offer,independent,
    poseAccepted:callbacks.map(a=>a.accepted)};
}

async function liveReplay(folder,manifest,wasm){
  const load=name=>JSON.parse(readFileSync(join(folder,name)));
  const trace=load('network-trace.json'), wire=load('walk-bytes.json'), clock=wire.host_minus_predictor_clock_ms;
  assert.equal(hash(readFileSync(join(folder,'network-trace.json'))),wire.trace_sha256);
  assert(trace.acks.every(a=>a.window),'capture with OSAGE_DOOR_RESUME_AT=0 for the frozen input window');
  const event=trace.privateOpenings.find(e=>e.revision==='3');
  const verified=wire.private_openings.find(e=>e.revision===3);
  assert.equal(Number(event.admittedUs),verified.admitted_us);
  assert.equal(event.actor,wire.actor);
  assert.equal(event.session,wire.session);
  const panel=trace.states.findLast(s=>s.source==='observe' && s.atUnixMs<event.at);
  const open=trace.states.find(s=>s.source==='observe' && s.revision==='3' && s.open);
  const cutoff=verified.admitted_us/1000-clock[1];
  const prior=trace.acks.findLast(a=>a.accepted && a.doneUnixMs<Math.min(cutoff,open.atUnixMs));
  const last=[...trace.acks,...trace.steps].filter(e=>e.doneUnixMs<event.at)
    .sort((a,b)=>a.window.ordinal-b.window.ordinal).at(-1);
  assert(prior.window.draining && prior.available && !prior.open);
  for(const field of ['realm','generation','session','actor','ownerEpoch'])assert.equal(panel[field],last[field]);
  const context=(e,p)=>({realm:e.realm,generation:e.generation,session:BigInt(e.session),actor:BigInt(e.actor),
    door:BigInt(event.door),ownerEpoch:BigInt(p.ownerEpoch),revision:BigInt(p.revision),open:p.open,
    available:p.available,draining:e.window.draining,applied:BigInt(e.window.applied),
    head:BigInt(e.window.applied)+BigInt(e.window.pending)});
  const anchor={...context(prior,prior),preparedUs:BigInt(prior.packet.preparedUs)};
  const current=context(last,panel);
  assert.equal(current.applied,BigInt(event.applied));
  const n={session:BigInt(event.session),door:BigInt(event.door),ownerEpoch:BigInt(event.epoch),
    openRevision:BigInt(event.revision),restart:BigInt(event.restart),tail:BigInt(event.tail),
    admittedUs:BigInt(event.admittedUs)};
  const bytes=encode(create(v0.ServerMessageSchema,{message:{case:'componentChanged',
    value:item(BigInt(event.entity),encodePrivateOpening(BigInt(event.actor),n))}}));
  const now=BigInt(Math.floor((event.at+clock[0])*1000));
  const accepted=new OpeningNotice(type,anchor).inspectChange(decode(bytes),current,now);
  const timing=browserTiming(trace,anchor,current,now,bytes,accepted);
  const {early,restart}=JSON.parse(execFileSync(process.execPath,[fileURLToPath(new URL('./check-walk-starts.mjs',import.meta.url)),
    manifest,wasm,folder,'--opening-path','--anchor-before='+cutoff]));
  assert.equal(early.ordinal,prior.window.ordinal);
  const draws=await drawReplay(manifest,wasm,trace,load('positions-and-latency.json').cut_removed_unix_ms,
    clock,{readUnixMs:event.at},accepted,early,restart);
  return {trace:wire.trace_sha256,live:{event,accepted:Boolean(accepted)},draws,timing};
}

boundaries();
if(live)console.log(JSON.stringify(await liveReplay(...process.argv.slice(3))));
else if(process.argv[2]==='--region-record'){
  const line=readFileSync(process.argv[3],'utf8').split('\n').find(s=>s.startsWith('private-opening '));
  assert(line,'missing regional private opening');
  const r=JSON.parse(line.slice('private-opening '.length));
  const change=fromBinary(v0.ComponentChangedSchema,Uint8Array.from(r.change));
  const now=BigInt(r.admitted);
  const a={realm:'fixture',generation:1,actor:BigInt(r.actor),session:BigInt(r.session),door:BigInt(r.door),
    ownerEpoch:1n,revision:2n,applied:2n,head:10n,preparedUs:now-1n,draining:true,open:false,available:true};
  const n={session:a.session,door:a.door,ownerEpoch:1n,openRevision:3n,restart:3n,tail:8n,admittedUs:now};
  assert.deepEqual(change.component.value,encodePrivateOpening(a.actor,n));
  console.log('Regional private opening',independentFixture(a,a,n,now,change,r.type));
}else if(process.argv.length===2)console.log('Opening notice boundary and SDK checks passed');
else {
  const [report,root,manifest,wasm]=process.argv.slice(2);
  const matrix=JSON.parse(readFileSync(report)), rows=[];
  for(const clock of ['frame','wake'])for(const arm of ['control','extended']){
    const group=arm==='extended'?clock:clock==='frame'?'wake':'frame';
    rows.push({clock,arm,...await replay(join(root,group,'frame-'+clock),matrix[clock][arm],manifest,wasm)});
  }
  assert.equal(new Set(rows.map(r=>r.trace)).size,4);
  console.log(JSON.stringify(rows,null,2));
}
