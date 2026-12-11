// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Replay the decoded S5 fields through the public SDK and the route's actual match consumer.
// The independent framed corpus, checked below, supplies full wire poses.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {create,createFileRegistry,fromBinary,toBinary} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import {World,types,v0,components,FrameReader} from '../../packages/sdk-ts/dist/index.js';
import {sportingVisit} from './visit/route/tag.js';
import {passerScope,strideSpeed} from './visit/route/passer-scope.js';

const [directory,witness,descriptor,out]=process.argv.slice(2);
assert(out,'expected S5_DIR PROJECTED_ALL_DIR PARIS_DESCRIPTOR_SET OUTPUT_JSON');
const registry=createFileRegistry(fromBinary(FileDescriptorSetSchema,readFileSync(descriptor)));
const type=name=>registry.getMessage(name);
const wrappers=['','osage.components.v1.Transform','paris.v1.TagDisplay','paris.v1.WalkPose',
    'paris.v1.TagPlayer','paris.v1.TagGate','paris.v1.World'];
const names=['',types.transform,'paris.tag_display/1','paris.walk_pose/1','paris.tag_player/1','paris.tag_gate/1','paris.world/1'];
const welcome=create(v0.WelcomeSchema,{schemas:{types:names.slice(1).map((name,index)=>({id:index+1,name}))},projectedTransformSource:2});
const packet=(kind,value)=>create(v0.ServerMessageSchema,{message:{case:kind,value}});
function field(id,value) {
  const schema=id===1 ? components.TransformSchema : type(wrappers[id]);
  return {type:id,value:toBinary(schema,create(schema,value))};
}
const bt=BigInt;
const ordinary=(sample,scale)=>({translation:{x:sample[0],y:sample[1],z:sample[2]},rotation:{w:1},
  ...(scale?{scale:{x:1,y:1,z:1}}:{})});
const json=path=>JSON.parse(readFileSync(path));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
let now=0;
Object.defineProperty(globalThis,'performance',{value:{now:()=>now},configurable:true});

function consumer(hdr,coalesce) {
  const world=new World(hdr,{coalesceMirrorTransforms:coalesce});
  const game=sportingVisit(world,{welcome:hdr},type,()=>{});
  // A separate animation consumer uses the actual source tick on both lanes.
  const stride=passerScope(async()=>()=>({}),()=>{},()=>{},e=>{throw e;},()=>now);
  return {world,game,stride};
}
function apply(client,msg,mirror,tick) {
  const changes=client.world.apply(msg);
  client.game.update(changes,msg);
  const generic=changes.filter(e=>e.kind==='changed' && e.typeName===types.transform && e.entity===mirror);
  if(generic.length) {
    const pose=client.world.get(mirror,types.transform,components.TransformSchema);
    client.stride.update(mirror,{look:1n,player:true,pose,tick:bt(tick)});
  }
  return {generic:generic.length,others:changes.filter(e=>!generic.includes(e))};
}
function stateOf(client,mirror,target) {
  const frame=client.game.displayed(), slot=client.stride.slots.get(mirror);
  return [client.world.tick,client.game.tick,client.world.get(mirror,types.transform,components.TransformSchema),
    frame?.tick,frame?.generation,frame && [...frame.objects],client.game.status().state,client.game.actor,client.game.epoch,
    client.world.get(target,names[4],type(wrappers[4])),
    slot && [slot.baseline?.tick,slot.received,slot.speed,strideSpeed(slot,now),slot.row.pose]];
}

function socket(directory,label,actorIds) {
  const raw=readFileSync(join(directory,label+'.jsonl'));
  const rows=raw.toString().trim().split('\n').map(JSON.parse);
  const {first,last,source}=rows[0],mirror=bt(actorIds[label[0]==='A'?1:0]),target=bt(actorIds[1]);
  const player=rows[0].player,local=actorIds[label[0]==='A'?0:1];
  const hdr=create(v0.WelcomeSchema,{...welcome,projectedTransformSource:source?2:0,
    identity:{perWorldId:label},schemas:{types:[...welcome.schemas.types,{id:7,name:types.controller}]}});
  const clients=[consumer(hdr,false),consumer(hdr,true)];
  const displays=rows.filter(r=>r.kind==='display' && r.tick===first);
  const ids=displays.map(r=>r.id);
  assert.equal(new Set(ids).size,4);
  for(const r of displays) {
    const component=!r.has_pose?field(6,{}):actorIds.includes(r.id)?field(4,{epoch:1n}):field(5,{halfExtents:{x:1,y:1,z:1}});
    const initial=[component];
    if(player && r.id===local)initial.push({type:7,value:toBinary(components.ControllerSchema,
      create(components.ControllerSchema,{perWorldId:label}))});
    const msg=packet('entityEnter',{entity:bt(r.id),components:initial});
    for(const c of clients)c.game.update(c.world.apply(msg),msg);
  }
  const counts={inputSha256:sha(raw),notifications:[0,0],elided:0,nonTransform:0,frames:0,receivedRevisions:[],statePackets:0,
    mirrorCallbacksDuringMotion:0};
  const revisions=new Set(),frames=new Set(),firstApplied=new Map(),duplicateLagMs=[];
  for(const r of rows) {
    let msg;
    if(r.kind==='display' && ids.includes(r.id)) {
      msg=packet('componentChanged',{entity:bt(r.id),projectsTransform:r.marked,component:field(2,{
        tick:bt(r.tick),complete:r.complete,...(r.sample?{pose:ordinary(r.sample,false)}:{})})});
    } else if(r.kind==='state') {
      const values=r.raw_poses.map(([id,p])=>({entity:bt(id),component:field(1,ordinary(p,true))}));
      for(const [id,seq] of r.acks) values.push({entity:bt(id),component:field(3,{applied:bt(seq)})});
      msg=packet('state',{tick:bt(r.tick),serverTimeUs:bt(r.prepared_us),values});
    } else if(r.kind==='score' && ids.includes(r.id)) {
      msg=packet('componentChanged',{entity:bt(r.id),component:field(4,{epoch:1n,timesTagged:bt(r.points),lastTagRevision:bt(r.revision)})});
      if(bt(r.id)===target && r.revision) revisions.add(r.revision);
    } else continue;
    now=r.applied_us/1000;
    const [legacy,filtered]=clients.map(c=>apply(c,msg,mirror,r.tick));
    assert.deepEqual(legacy.others,filtered.others);
    assert.deepEqual(stateOf(clients[0],mirror,target),stateOf(clients[1],mirror,target));
    if(r.tick>=first && r.tick<=last) {
      if(r.kind==='state') {
        assert.equal(Boolean(legacy.generic),r.poses.some(([id])=>bt(id)===mirror));
        counts.statePackets++;
        for(const [id] of r.acks)assert.deepEqual(...clients.map(c=>c.world.get(bt(id),names[3],type(wrappers[3]))));
      }
      if(r.kind==='display' && bt(r.id)===mirror) assert.equal(Boolean(legacy.generic),r.transform_applied);
      counts.nonTransform+=legacy.others.filter(e=>e.typeName!==types.transform).length;
      counts.notifications[0]+=legacy.generic; counts.notifications[1]+=filtered.generic;
      counts.elided+=legacy.generic-filtered.generic;
      if(filtered.generic) firstApplied.set(r.tick,r.applied_us);
      if(legacy.generic!==filtered.generic){
        assert(firstApplied.has(r.tick));
        duplicateLagMs.push((r.applied_us-firstApplied.get(r.tick))/1000);
      }
      const frame=clients[0].game.displayed();
      if(frame && frame.tick>=bt(first) && frame.tick<=bt(last)) frames.add(frame.tick);
      if(filtered.generic && strideSpeed(clients[1].stride.slots.get(mirror),now)>0)counts.mirrorCallbacksDuringMotion++;
    }
  }
  counts.frames=frames.size;
  counts.duplicateLagMs=duplicateLagMs;
  counts.receivedRevisions=[...revisions];
  assert.deepEqual(counts.receivedRevisions,[1,2,3,4]);
  assert.equal(counts.frames,120);
  assert(counts.mirrorCallbacksDuringMotion>0);
  if(player) assert.equal(clients[1].game.actor,bt(local));
  return counts;
}

function frames(path) {
  const reader=new FrameReader(),messages=[];
  reader.push(readFileSync(path));
  for(let bytes;(bytes=reader.next());)messages.push(fromBinary(v0.ServerMessageSchema,bytes).message);
  assert.equal(reader.bufferedBytes,0);
  return messages;
}
function fullWire() {
  let pairs=0;
  const capture=json(join(witness,'capture.json'));
  for(const cell of capture.cells) for(const socket of cell.sockets) {
    const stamps=frames(join(witness,'source',socket.corpus.file)).map(m=>m.value).filter(c=>c.projectsTransform);
    const states=new Map();
    for(const m of frames(join(witness,'reference',socket.reference_state.file))) {
      for(const {entity,component} of m.value.values) if(component.type===socket.state_corpus.transform)
        states.set(m.value.tick+'/'+entity,component.value);
    }
    for(const c of stamps) {
      const pose=fromBinary(type(wrappers[2]),c.component.value);
      const bytes=states.get(pose.tick+'/'+c.entity);
      assert(bytes,'no matching native Transform in original selection');
      const a=packet('componentChanged',{...c,component:{type:2,value:c.component.value}});
      const b=packet('state',{tick:pose.tick,values:[{entity:c.entity,component:{type:1,value:bytes}}]});
      for(const [first,second] of [[a,b],[b,a]]) {
        const w=new World(welcome,{coalesceMirrorTransforms:true});
        w.apply(packet('entityEnter',{entity:c.entity}));
        assert(w.apply(first).some(e=>e.typeName===types.transform));
        assert(!w.apply(second).some(e=>e.typeName===types.transform));
        assert.deepEqual(toBinary(components.TransformSchema,w.get(c.entity,types.transform,components.TransformSchema)),bytes);
      }
      pairs++;
    }
  }
  return pairs;
}
const result={cells:{},exactWirePairs:fullWire(),descriptorSha256:sha(readFileSync(descriptor)),
  witnessCaptureSha256:sha(readFileSync(join(witness,'capture.json')))};
assert(result.exactWirePairs>0);
for(const name of ['even-ab','odd-ba','odd-ab','even-ba']){
  const dir=join(directory,name),receipt=json(join(dir,'audit.json'));
  const actors=['A','B'].map(r=>JSON.parse(readFileSync(join(dir,r+'-player.jsonl'),'utf8').trim().split('\n').at(-1)).actor);
  const sockets={};
  for(const label of Object.keys(receipt.sockets)) {
    sockets[label]=socket(dir,label,actors);
    assert.equal(sockets[label].elided,receipt.sockets[label].duplicate_apps);
    assert.equal(sockets[label].notifications[1],receipt.sockets[label].distinct_apps);
  }
  result.cells[name]=sockets;
}
const delays=Object.values(result.cells).flatMap(c=>Object.values(c).flatMap(s=>s.duplicateLagMs)).sort((a,b)=>a-b);
result.sameTickNotificationSeparationMs={n:delays.length,p50:delays[Math.ceil(delays.length*.5)-1],
  p95:delays[Math.ceil(delays.length*.95)-1],max:delays.at(-1)};
writeFileSync(out,JSON.stringify(result,null,2)+'\n');
console.log('Validated',result.exactWirePairs,'original binary mirror pairs and 24 recorded S5 timelines.');
