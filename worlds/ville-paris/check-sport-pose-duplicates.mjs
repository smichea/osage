// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Join real SDK deliveries only within one socket, entity and capture tick.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {create, createFileRegistry, fromBinary, toBinary} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import {components, FrameReader, v0} from '@osage/sdk';

const [reportFile, reliableDir, descriptorsFile, stateDir] = process.argv.slice(2);
assert(descriptorsFile,'expected CAPTURE.json RELIABLE_DIRECTORY PARIS_DESCRIPTOR_SET [STATE_DIRECTORY]');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const reportBytes=readFileSync(reportFile), report=JSON.parse(reportBytes);
assert.equal(report.suffix_encoding,'off','requires absolute protobufs before any suffix encoding');
const descriptorBytes=readFileSync(descriptorsFile);
const registry=createFileRegistry(fromBinary(FileDescriptorSetSchema,descriptorBytes));
const display=registry.getMessage('paris.v1.TagDisplay'), walk=registry.getMessage('paris.v1.WalkPose');
const poseType=registry.getMessage('paris.v1.TagDisplay.Pose');
const vectors=['translation','rotation','scale'];
const axes={translation:['x','y','z'],rotation:['x','y','z','w'],scale:['x','y','z']};
function equalVector(name,a,b) {
  return a && b && axes[name].every(k=>Object.is(a[k],b[k]));
}
function unit(v) {return !v || (v.x===1 && v.y===1 && v.z===1);}
const sameScale=(a,b)=>(unit(a)&&unit(b))||equalVector('scale',a,b);
const samePose=(a,b)=>equalVector('translation',a.translation,b.translation) &&
  equalVector('rotation',a.rotation,b.rotation) && sameScale(a.scale,b.scale);
function add(obj,name,value=1) {obj[name]=(obj[name]??0)+value;}
function merge(obj,row) {for(const [key,n] of Object.entries(row)) add(obj,key,n);}
function readCorpus(path, callback) {
  const bytes=readFileSync(path), reader=new FrameReader();
  reader.push(bytes);
  for(let raw; (raw=reader.next());) {
    const envelope=fromBinary(v0.ServerMessageSchema,raw);
    assert.deepEqual(toBinary(v0.ServerMessageSchema,envelope),raw,'noncanonical or incomplete envelope');
    callback(envelope.message,raw.length);
  }
  assert.equal(reader.bufferedBytes,0);
  return hash(bytes);
}
function socketReport(cell,s,owners) {
  const byTick=new Map(), state=new Map(), seenMarkers=new Set(), costs={};
  const statePackets=[], matched=new Map();
  let reliableBytes=0,stateBytes=0,worldMarkerBytes=0;
  const key=(tick,id)=>`${tick}/${id}`;
  function record(entity,c,wire) {
    if(c.type!==s.corpus.display) return;
    const marker=fromBinary(display,c.value);
    assert.deepEqual(toBinary(display,marker),c.value,'noncanonical display');
    const tick=Number(marker.tick),id=String(entity);
    assert(tick>=cell.first_tick && tick<cell.first_tick+cell.ticks && marker.complete);
    if(!marker.pose) {
      assert.equal(s.entities[id],'world');
      assert(!seenMarkers.has(tick));seenMarkers.add(tick);worldMarkerBytes+=wire;return;
    }
    const group = s.entities[id]==='gate'?'gate':owners.get(id)===s.region?'home':'mirror';
    if(group!=='gate') assert(owners.has(id));
    const k=key(tick,id);assert(!byTick.has(k));
    byTick.set(k,{tick,id,marker,wire,group,componentBytes:c.value.length});
  }
  const reliableHash=readCorpus(join(reliableDir,s.corpus.file), (m,wire)=>{
    reliableBytes+=wire;
    // This is a continuous warmed, fully visible interval on the absolute codec.
    assert.equal(m.case,'componentChanged');
    assert(m.value.component&&!m.value.removed);
    record(m.value.entity,m.value.component,wire);
  });
  assert.equal(seenMarkers.size,cell.ticks);
  assert.equal(byTick.size,(s.expected_visible_players+1)*cell.ticks);
  assert.equal(reliableBytes,s.reliable_bytes.sum);
  let stateHash;
  if(stateDir) {
    assert(s.state_corpus,'capture omitted state values');
    stateHash=readCorpus(join(stateDir,s.state_corpus.file),(m,wire)=>{
      assert.equal(m.case,'state');stateBytes+=wire;
      statePackets.push({message:m,wire});
      const tick=Number(m.value.tick);
      assert(tick>=cell.first_tick && tick<cell.first_tick+cell.ticks);
      for(const {entity,component} of m.value.values) {
        if(component.type!==s.state_corpus.transform && component.type!==s.state_corpus.walk_pose) continue;
        const k=key(tick,entity),values=state.get(k)??{};
        const transform=component.type===s.state_corpus.transform,name=transform?'transform':'walk';
        const schema=transform?components.TransformSchema:walk;
        const value=fromBinary(schema,component.value);
        assert.deepEqual(toBinary(schema,value),component.value);
        assert(!values[name],'duplicate state component at one entity/tick');
        values[name]=value;state.set(k,values);
      }
    });
    assert.equal(stateBytes,s.state_bytes.sum);
  }
  for(const [k,{tick,id,marker,wire,group,componentBytes}] of byTick) {
    const row=costs[group]??={},p=marker.pose;
    add(row,'displays');add(row,'display_wire_bytes',wire);
    const base=toBinary(display,{...marker,pose:undefined}).length;
    const bytes=componentBytes-base, inner=toBinary(poseType,p).length;
    add(row,'marker_tick_complete_bytes',base);add(row,'pose_field_bytes',bytes);
    add(row,'envelope_bytes',wire-componentBytes);
    const sizes=Object.fromEntries(vectors.map(n=>[n,inner-toBinary(poseType,{...p,[n]:undefined}).length]));
    assert.equal(Object.values(sizes).reduce((n,x)=>n+x,0),inner);
    const previous=byTick.get(key(tick-1,id))?.marker.pose;
    const other=state.get(k);
    const previousTransform=state.get(key(tick-1,id))?.transform;
    if(previousTransform) {
      add(row,'previous_tick_transform_available');
      if(samePose(p,previousTransform)) add(row,'previous_tick_transform_full_pose');
    }
    if(other?.walk) {
      add(row,'with_walk');
      if(equalVector('translation',p.translation,other.walk)) {
        add(row,'with_matching_walk_xyz');
        add(row,id===String(s.controlled_actor)?'own_matching_walk_xyz':'other_matching_walk_xyz');
        const ack=other.walk;
        const xyzBytes=toBinary(walk,ack).length-toBinary(walk,{...ack,x:0,y:0,z:0}).length;
        add(row,'matching_walk_xyz_bytes',xyzBytes);
      }
    }
    for(const [label,x] of [['previous',previous],['same_tick_transform',other?.transform]]) {
      if(!x) continue;
      add(row,label+'_available');
      if(samePose(p,x)) {
        if(label==='same_tick_transform') matched.set(k,group);
        add(row,label+'_full_pose');add(row,label+'_full_pose_field_bytes',bytes);
      }
      for(const n of vectors) if(equalVector(n,p[n],x[n])) {
        add(row,label+'_'+n+'_matches');add(row,label+'_'+n+'_bytes',sizes[n]);
      }
    }
  }
  // Re-encode the original packet after dropping only matching Transform entries.
  // Keep its tick, server_time_us, WalkPose and all other components, even on an
  // otherwise empty packet. Recompute the enclosing protobuf lengths.
  const fewerStateBytes={};
  for(const [selection,groups] of [['all',['gate','home','mirror']],['mirror',['mirror']]]) {
    let saved=0;
    for(const {message,wire} of statePackets) {
      const state=message.value;
      const values=state.values.filter(v=>v.component.type!==s.state_corpus.transform ||
        !groups.includes(matched.get(key(state.tick,v.entity))));
      if(values.length===state.values.length) continue;
      const reduced=create(v0.ServerMessageSchema,{message:{case:'state',value:{...state,values}}});
      const size=toBinary(v0.ServerMessageSchema,reduced).length;
      assert(size<wire);saved+=wire-size;
    }
    if(stateDir) fewerStateBytes[selection]=saved;
  }
  return {region:s.region,role:s.role,reliable_sha256:reliableHash,state_sha256:stateHash,
    reliable_bytes:reliableBytes,state_bytes:stateDir?stateBytes:null,world_markers:seenMarkers.size,world_marker_envelope_bytes:worldMarkerBytes,
    hypothetical_state_bytes_removed:fewerStateBytes,costs};
}
const cells=report.cells.map(cell=>{
  const owners=new Map(cell.sockets.filter(s=>s.role==='player').map(s=>[String(s.controlled_actor),s.region]));
  assert.equal(owners.size,cell.players);
  const sockets=cell.sockets.map(s=>socketReport(cell,s,owners)),totals={};
  for(const s of sockets) for(const [group,cost] of Object.entries(s.costs)) merge(totals[group]??={},cost);
  return {players:cell.players,scope:cell.scope,ticks:cell.ticks,manifest:cell.manifest,sockets,totals};
});
console.log(JSON.stringify({capture_sha256:hash(reportBytes),descriptors_sha256:hash(descriptorBytes),
  with_state_capture:Boolean(stateDir),cells},null,2));
