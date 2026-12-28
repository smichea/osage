// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import * as THREE from 'three';
import {installDistrictWalkers} from './district-walkers.js';
import {World,v0,types,components} from '@osage/sdk';
import {fromBinary} from '@bufbuild/protobuf';
import {roadFootfalls} from './road-audio.js';
import {distribution} from './footstep-timing.mjs';

const [path,trace,pcmPath]=process.argv.slice(2);
const steady=process.argv.includes("--steady");
const lateral=steady || process.argv.includes("--lateral");
const project=lateral || process.argv.includes("--project");
const {files}=JSON.parse(await readFile(path));
async function file(name) {
  const b=await readFile(join(dirname(dirname(path)),files[name].path));
  assert.equal(createHash('sha256').update(b).digest('hex'),files[name].sha256);
  return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);
}
const content={file,json:async name=>JSON.parse(new TextDecoder().decode(await file(name))),
  has:name=>Object.hasOwn(files,name),sha256:name=>files[name]?.sha256};
globalThis.self=globalThis;
globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
globalThis.ProgressEvent??=class extends Event {
  constructor(type,props){super(type);Object.assign(this,props);}
};

const errors=[],scene=new THREE.Scene(),controller=new AbortController();
let publish,clock=0;
const view=installDistrictWalkers({onDistrictWalker:cb=>publish=cb},content,scene,controller.signal,
  e=>errors.push(e),false,false,()=>clock);
const actors=[0n,6n].flatMap(look=>[false,true].map(regional=>({look,regional,id:look+BigInt(regional)})));
for(const actor of actors) publish(actor.id,{...actor,player:true,pose:{translation:{x:0,y:0,z:0}}});
const slots=[...view.recoveryActors()].map(([,s])=>s);
for(let i=0;i<1000 && slots.some(s=>!s.instance);i++){
  assert.deepEqual(errors,[]);
  await wait(10);
}
assert(slots.every(s=>s.instance));
function shoes(model) {
  let mesh;
  model.body.traverse(node=>{if(node.isSkinnedMesh && node.name.toLowerCase().startsWith('superhero_')) mesh=node;});
  const {skinIndex,skinWeight}=mesh.geometry.attributes;
  const point=new THREE.Vector3();
  return ['l','r'].map(side=>{
    const indices=[];
    for(let i=0;i<skinIndex.count;i++) {
      let weight=0;
      for(let j=0;j<4;j++) {
        const name=mesh.skeleton.bones[skinIndex.getComponent(i,j)].name;
        if(name==='foot_'+side || name==='ball_'+side) weight+=skinWeight.getComponent(i,j);
      }
      if(weight>.5) indices.push(i);
    }
    assert(indices.length>0);
    const vertex=i=>mesh.getVertexPosition(i,point).applyMatrix4(mesh.matrixWorld);
    const ball=model.body.getObjectByName('ball_'+side);
    return {vertex,ball,low(){
      let y=Infinity,index;
      for(const i of indices) {
        const v=vertex(i);
        if(v.y<y) {y=v.y;index=i;}
      }
      return {y,index};
    }};
  });
}
const trial=JSON.parse(await readFile(trace));
const welcome=fromBinary(v0.WelcomeSchema,Uint8Array.from(trial.welcome)),world=new World(welcome);
const receive=roadFootfalls(world,welcome.schemas.descriptors.file);
const camera=new THREE.PerspectiveCamera(60,1,.1,100);
const strikes=[],frames=new Map(),rotations=new Map();
for(const envelope of trial.delivery) {
  const message=fromBinary(v0.ServerMessageSchema,Uint8Array.from(envelope));
  const events=world.apply(message);
  const actor=world.controlledBy('alice');
  if(!actor) continue;
  const pose=world.get(actor,types.transform,components.TransformSchema);
  const tick=message.message.case==='state'?message.message.value.tick:message.message.value?.snapshotTick;
  if(tick && pose?.translation && events.some(e=>e.entity===actor && (e.kind==='entered' || e.typeName===types.transform)))
    frames.set(tick,pose.translation);
  if(lateral && frames.has(tick)) rotations.set(tick,pose.rotation);
  receive(events,(id,hit)=>{
    assert.equal(id,actor);
    strikes.push(hit);
  });
}
assert.equal(strikes.length,trial.packets.length);
const running=strikes[0].speed>2.5;
const mixed=strikes.some(h=>(h.speed>2.5)!==running);
assert.equal(strikes.length,mixed?9:running?10:8);
if(mixed) {
  // In --lateral mode keep both projections and disable steering only on the control.
  // First compare a hard switch with blending. In --project mode keep
  // both mixers blended and vary only the between-packet root and phase.
  for(const [i,actor] of actors.entries()) if(!actor.regional) {
    slots[i].row.regional=true;
    const model=slots[i].instance,animate=model.animate.bind(model);
    if(lateral && !steady) model.steer=()=>{};
    if(!project) model.animate=(...args)=>animate(...args.slice(0,7));
  }
}
const pcm=await readFile(pcmPath),length=20480;
assert.equal(pcm.length,length*8*strikes.length);
const offsets=strikes.map((hit,i)=>{
  const base=i*length*8;
  for(let j=0;j<length;j++) {
    const k=base+j*8;
    if(Math.max(Math.abs(pcm.readFloatLE(k)),Math.abs(pcm.readFloatLE(k+4)))>10**(-65/20)) return j/48;
  }
  assert.fail('Silent strike '+hit.sequence);
});
const rigs=slots.map(({instance})=>({feet:shoes(instance),landings:[],slide:[],swing:[],changes:[],speeds:[],maxActions:0,held:0,rootSpeeds:[],errors:[]}));
const translation=p=>lateral?p:({x:0,y:p.y,z:-p.x});
const hz=Number(process.argv[5]??30),multiple=hz/30;
assert([30,60,120].includes(hz) && (mixed || hz===30));
if(lateral) assert(mixed);
const ordered=[...frames].map(([tick,pos])=>({tick:Number(tick),x:pos.x}));
let p,base=0;
for(let frame=Number(frames.keys().next().value)*multiple;frame<=Number([...frames.keys()].at(-1))*multiple;frame++) {
  const tick=frame/multiple;
  clock=frame*1000/hz;
  const key=Number.isInteger(tick)?BigInt(tick):undefined;
  if(frames.has(key)) {
    p=frames.get(key);
    const hit=strikes.find(h=>h.tick===key);
    for(const actor of actors) {
      if(hit) view.land(actor.id,{...hit,pose:{translation:translation(hit.pose.translation)}});
      publish(actor.id,{...actor,regional:mixed || actor.regional,player:true,tick:key,pose:{translation:translation(p),rotation:lateral?rotations.get(key):undefined}});
    }
  } else if(!mixed) continue;
  if(mixed) for(const [i,slot] of slots.entries()) {
    // Reproduce D-276 for earlier trials and the --steady control.
    if(slot.motion && (!steady || !actors[i].regional)) slot.motion.steady=false;
    if(!lateral && (!project || !actors[i].regional)) slot.motion=undefined;
  }
  while(base+1<ordered.length && ordered[base+1].tick<=tick) base++;
  const prev=ordered[base],next=ordered[base+1];
  const ideal=next?prev.x+(next.x-prev.x)*(tick-prev.tick)/(next.tick-prev.tick):prev.x;
  view.draw(camera,720);
  for(const [i,slot] of slots.entries()) {
    const {root}=slot.instance;
    const along=lateral?root.position.x:-root.position.z;
    if(!project || (!lateral && !actors[i].regional) || frames.has(key)) assert.equal(along,p.x);
    assert.deepEqual(slot.row.pose.translation,translation(p));
    assert(Math.abs(along-p.x)<=(slot.motion?.steady?6.001:4.001)/30);
    assert.equal(root.position.y,p.y);
    root.updateMatrixWorld(true);
    if(lateral && actors[i].regional) {
      const control=slots[i-1].instance.root;
      if(!steady) assert(root.position.equals(control.position));
      const chest=r=>r.getObjectByName('spine_03').getWorldQuaternion(new THREE.Quaternion()).normalize();
      if(!steady || frames.has(key)) assert(chest(root).angleTo(chest(control))<1e-5);
    }
    const rig=rigs[i];
    if(tick>6 && mixed) {
      rig.errors.push(Math.abs(along-ideal)*1000);
      if(Math.abs(rig.lastAlong-along)<.0001) rig.held++;
      rig.rootSpeeds.push(Math.abs(along-rig.lastAlong)*hz);
    }
    rig.lastAlong=along;
    rig.maxActions=Math.max(rig.maxActions,slot.instance.mixer.stats.actions.inUse);
    if(slot.clip!=='Idle_Loop') {
      if(rig.previous && rig.previous!==slot.clip) rig.changes.push(tick);
      rig.previous=slot.clip;
    }
    for(const [side,foot] of rig.feet.entries()) {
      if(slot.clip==='Idle_Loop') {foot.raised=false;foot.anchor=null;foot.previous=null;continue;}
      const {y,index}=foot.low();
      const position=foot.ball.getWorldPosition(new THREE.Vector3());
      if(foot.previous) rig.speeds.push({tick,speed:position.distanceTo(foot.previous)*30/Number(tick-foot.previousTick)});
      if(y>.04) {
        foot.raised=true;
        if(foot.previous) rig.swing.push(position.distanceTo(foot.previous)*30/Number(tick-foot.previousTick));
      }
      foot.previous=position;
      foot.previousTick=tick;
      if(y<=.02 && foot.raised) {
        foot.raised=false;
        rig.landings.push({tick,side});
        foot.anchor={tick,index,position:foot.vertex(index).clone()};
      }
      if(foot.anchor && tick-foot.anchor.tick===(running||mixed?4:10)) {
        const a=foot.anchor.position,b=foot.vertex(foot.anchor.index);
        rig.slide.push(1000*Math.hypot(a.x-b.x,a.z-b.z));
      }
    }
  }
}
assert.deepEqual(errors,[]);
assert.deepEqual(slots.map(s=>s.instance.look.body),[0,0,1,1]);
for(const [i,{landings,slide,swing}] of rigs.entries()) {
  const skew=strikes.map((hit,k)=>Math.min(...landings.map(l=>Math.abs((l.tick-Number(hit.tick))*1000/30-offsets[k]))));
  const {look,regional}=actors[i];
  assert(slide.length>0);
  const p95=distribution(skew).p95,drift=distribution(slide).p95;
  console.log({look,regional,contacts:landings.length,p95,slideMm:drift,swingPeak:Math.max(...swing)});
  if(mixed) {
    const rig=rigs[i];
    rig.peaks=rig.changes.map(t=>Math.max(...rig.speeds.filter(v=>v.tick>=t && v.tick<t+6).map(v=>v.speed)));
    console.log({hz,changes:rig.changes,peaks:rig.peaks,actions:rig.maxActions,landings:landings.map(l=>l.tick)});
    assert.equal(rig.changes.length,4);
    if(project) console.log({held:rig.held,rootPeak:Math.max(...rig.rootSpeeds),error:distribution(rig.errors)});
    assert.equal(rig.maxActions,regional||project?2:1);
    assert.equal(slots[i].instance.mixer.stats.actions.inUse,1);
  }
  if(regional) {
    assert.equal(landings.length,strikes.length);
    for(const [k,l] of landings.entries()) {
      assert.equal(l.side,strikes[k].sequence%2);
      assert(Math.abs((l.tick-Number(strikes[k].tick))*1000/30-offsets[k])<=50);
    }
    assert.equal(slide.length,strikes.length);
    assert(drift<=distribution(rigs[i-1].slide).p95);
    if(mixed) {
      const control=rigs[i-1];
      assert.deepEqual(rigs[i].changes,control.changes);
      if(steady) {
        assert(Math.max(...swing)<=Math.max(...control.swing)*(hz===30?1:.75)+1e-6);
        assert(rigs[i].held<=control.held*.8);
        assert(distribution(rigs[i].errors).p95<=distribution(control.errors).p95+.001);
        assert.deepEqual(landings,control.landings);
      } else if(lateral) {
        assert(drift<distribution(control.slide).p95*.25);
      } else if(project) {
        const candidate=rigs[i];
        assert(candidate.held<=control.held*.25);
        assert(Math.max(...candidate.rootSpeeds)<=Math.max(...control.rootSpeeds)*.6);
        assert(distribution(candidate.errors).p95<=distribution(control.errors).p95*.6);
        assert(Math.max(...swing)<Math.max(...control.swing));
      } else assert(rigs[i].peaks.every((peak,j)=>peak<control.peaks[j]));
      assert(drift<60,'more than 60 mm of displacement after touchdown');
      continue;
    }
    assert(Math.max(...swing)<=1.1*Math.max(...rigs[i-1].swing),'swing speed rose by more than ten percent');
  }
}
if(lateral) {
  // Exercise both turns under a rotated actor, including restoration
  // with no intervening mixer writes and a return to idle.
  for(const i of [1,3]) {
    const model=slots[i].instance,{body,root}=model;
    model.restorePhysical();
    root.rotation.set(0,.61,0);
    const joints=[body,...['spine_01','spine_02','spine_03'].map(n=>root.getObjectByName(n))];
    const saved=joints.map(j=>j.quaternion.clone());
    const chest=()=>joints[3].getWorldQuaternion(new THREE.Quaternion()).normalize();
    const reference=chest();
    const right=new THREE.Vector3(1,0,0).applyQuaternion(root.quaternion);
    for(let k=0;k<32;k++){model.restorePhysical();model.steer(right,1/60);}
    let yaw=Math.PI/2;
    for(const angle of [0,-Math.PI/2,Math.PI/4,Math.PI,undefined]) {
      const motion=angle===undefined?undefined:new THREE.Vector3(Math.sin(angle),0,Math.cos(angle)).applyQuaternion(root.quaternion);
      const target=angle===Math.PI || angle===undefined?0:angle;
      for(let k=0;k<32;k++){
        model.restorePhysical();
        joints.forEach((j,index)=>assert(j.quaternion.equals(saved[index])));
        model.steer(motion,1/60);
        yaw+=Math.max(-Math.PI/30,Math.min(Math.PI/30,target-yaw));
        const expected=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),yaw).multiply(saved[0]);
        assert(body.quaternion.angleTo(expected)<1e-5);
        assert(chest().angleTo(reference)<1e-5);
      }
    }
  }
}
if(mixed) {
  // Reverse an unfinished blend, stop during a second reversal and
  // resume. Old actions must not keep writing after the transition.
  const model=slots[1].instance;
  for(const [speed,count] of [[4,2],[4,2],[1.4,2],[4,2],[0,1],[1.4,1]]) {
    model.animate(speed,1/60,clock+=1000/60,false,undefined,true,.25,.25);
    assert.equal(model.mixer.stats.actions.inUse,count);
    let sum=0;
    for(const action of model.mixer._actions) if(action.isScheduled()) sum+=action.getEffectiveWeight();
    assert(Math.abs(sum-1)<1e-6);
  }
}
controller.abort();
