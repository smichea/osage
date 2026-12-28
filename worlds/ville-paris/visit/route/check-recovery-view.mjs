// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {create,createFileRegistry,fromBinary,toBinary} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import {World} from '@osage/sdk';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {clone} from 'three/addons/utils/SkeletonUtils.js';
import {physicalRows} from './road-pose.js';
import {capsuleSize,recoveryShadows,landmarks,physicalSkeleton,recoveryCamera} from './recovery-view.js';
import {createWalker,walkCamera} from './walker.js';

// A single sideways calf on an elevated deck, all other links airborne.
{
  const parts=Array.from({length:15},()=>[0,4,0,0,0,0,1]);
  const footprints=pose=>{
    const out=[];
    recoveryShadows(pose,3,(...args)=>out.push(args));
    return out;
  };
  assert.deepEqual(footprints({parts}),[]);
  parts[7]=[1,3.063,2,0,0,-Math.SQRT1_2,Math.SQRT1_2];
  const rows=footprints({parts});
  assert.equal(rows.length,1);
  const [[x,y,z,angle,width,length]]=rows;
  assert.deepEqual([x,y,z],[1,3.006,2]);
  assert(Math.abs(angle-Math.PI/2)<1e-6 && length>width*2);
  const coarse={parts:parts.slice(0,1)};
  assert.deepEqual(footprints(coarse),[]);
  assert.deepEqual(footprints({...coarse,held:{parts}}),rows);
  parts[7][1]+=.15;
  assert(footprints({parts})[0][4]<width);
  parts[7][1]-=.4;
  assert.deepEqual(footprints({parts}),[]);
}

const [descriptorPath,tracePath]=process.argv.slice(2);
const files=fromBinary(FileDescriptorSetSchema,await readFile(descriptorPath)).file;
const file=files.find(f=>f.package==='paris.impact.v1');
const registry=createFileRegistry(file,()=>undefined);
const schema=name=>registry.getMessage('paris.impact.v1.'+name);
const encode=(name,value)=>toBinary(schema(name),create(schema(name),value));
const world=new World({schemas:{types:[{id:1,name:'paris.impact_root/1'},{id:2,name:'paris.impact_limbs/1'}]}});
assert.equal(physicalRows(new World({}),files),undefined);
const rows=physicalRows(world,files);
function enter(entity,type,value) {
  return rows.update(world.apply({message:{case:'entityEnter',value:{entity,components:[{type,value}]}}}));
}
function leave(entity) {
  return rows.update(world.apply({message:{case:'entityLeave',value:{entity}}}));
}
const root={walker:2n,tick:10n,mode:3,phase:.5,pelvis:[0,.4,0,0,0,0,1]};
const bodies=new Uint8Array(196);
for(let i=12;i<196;i+=14)new DataView(bodies.buffer).setInt16(i,32767,true);
const detail=(tick,data=bodies)=>enter(3n,2,encode('Limbs',{walker:2n,tick,bodies:data}));
detail(9n);
enter(2n,1,encode('Root',root));
assert.equal(rows.read(2n).parts.length,1);
assert(detail(10n).has(2n));
assert.equal(rows.read(2n).parts.length,15);
for(const [index,delta,hold] of [[0,.00005,true],[0,.001,false],[3,.001,false]]){
  const free={...root,mode:2,phase:0};
  enter(2n,1,encode('Root',free));
  const pair=rows.read(2n);
  const pelvis=free.pelvis.slice();
  pelvis[index]+=delta;
  enter(2n,1,encode('Root',{...free,pelvis,tick:12n}));
  for(let i=0;i<2;i++)assert.equal(rows.read(2n).held,hold?pair:undefined);
  enter(2n,1,encode('Root',{...free,tick:14n}));
  assert.equal(rows.read(2n).held,undefined);
}
enter(2n,1,encode('Root',root));
const complete=rows.read(2n);
assert.equal(complete.phase,root.phase);
enter(2n,1,encode('Root',{...root,tick:12n}));
assert.equal(rows.read(2n).held,complete);
enter(2n,1,encode('Root',{...root,tick:14n}));
assert.equal(rows.read(2n).held,undefined);
enter(2n,1,encode('Root',root));
assert.equal(rows.read(2n).parts.length,15);
assert(leave(3n).has(2n));
enter(2n,1,encode('Root',{...root,tick:12n}));
assert.equal(rows.read(2n).held,undefined);
enter(2n,1,encode('Root',root));
assert.equal(rows.read(2n).parts.length,1);
for(const data of [new Uint8Array(196),bodies.slice(1)]) {
  detail(10n,data);
  assert.equal(rows.read(2n).parts.length,1);
}
for(const bad of [{phase:NaN},{mode:6},{walker:4n},{pelvis:[0,0,0,0,0,0,0]}]) {
  enter(2n,1,encode('Root',{...root,...bad}));
  assert.equal(rows.read(2n),undefined);
}
leave(2n);leave(3n);

function wallFace({face,z}) {
  return face?.flat()??[-100,0,z,100,0,z,100,8,z,-100,8,z];
}

async function compare(view,poses) {
  const {wall,heading=0,eyes}=view;
  const face=wallFace(view);
  const lateral=face[0]===face[3];
  const shape=(name,positions)=>({name,positions,indices:[0,1,2,0,2,3]});
  const shapes=[shape('collider/road',[-100,0,-100,-100,0,100,100,0,100,100,0,-100])];
  if(wall) shapes.push(shape('wall',face));
  const walker=await createWalker({route:[{xz:[1,1]}]},{shapes});
  const saved=walker.position;
  const casts=[0,0];
  const count=i=>({sweepEye(...args){casts[i]++;return walker.sweepEye(...args);}});
  const fixed=walkCamera(count(0)),watch=recoveryCamera(count(1)),camera=new T.PerspectiveCamera();
  const slot={row:{},instance:{root:new T.Group()}};
  const actors=new Map([[2n,slot]]);
  let index=0,maxError=0,minClearance=Infinity;
  const short=[0,0];
  watch.toggle();
  for(const [i,physical] of poses.entries()) {
    slot.row.physical=physical;
    const [x,y,z0]=physical.parts[0],focus=new T.Vector3(x,y+.28,z0);
    const now=i*1000/30,feet={x,y:0,z:z0};
    const drawn=watch.draw(camera,actors,feet,heading,now);
    const links=watch.occluders(),parts=(physical.held??physical).parts;
    if(!drawn || parts.length!==15)assert.equal(links,undefined);
    else {
      assert.equal(links.length,120);
      for(const [k,part] of parts.entries()){
        const [half,radius]=capsuleSize[k>=9?k-6:k];
        const start=new T.Vector3().fromArray(links,8*k);
        const end=new T.Vector3().fromArray(links,8*k+4);
        const axis=new T.Vector3(0,half,0).applyQuaternion(new T.Quaternion(...part.slice(3)).normalize());
        const centre=new T.Vector3().fromArray(part);
        assert(start.distanceTo(centre.clone().sub(axis))<1e-5);
        assert(end.distanceTo(centre.add(axis))<1e-5);
        assert(Math.abs(links[8*k+3]-radius)<1e-6);
      }
    }
    if(physical.mode<3) {assert(!drawn);continue;}
    assert(drawn);
    const original=fixed.sample({x,y:focus.y-1.65,z:z0},heading,-.26,true,now);
    if(!wall) assert(focus.distanceTo(original)>1.5 && camera.position.distanceTo(original)<1e-8);
    if(focus.distanceTo(original)<1.5) short[0]++;
    if(focus.distanceTo(camera.position)<1.5) short[1]++;
    minClearance=Math.min(minClearance,camera.position.y,wall?(lateral?face[0]-camera.position.x:face[2]-camera.position.z):Infinity);
    assert(camera.getWorldDirection(new T.Vector3()).dot(focus.sub(camera.position).normalize())>.999999);
    if(eyes) maxError=Math.max(maxError,camera.position.distanceTo(new T.Vector3(...eyes[index])));
    index++;
  }
  assert(index>0);
  assert.equal(short[1],0);
  if(wall) assert(short[0]>0 && casts[1]<=casts[0]+3);
  assert(minClearance>=.2);
  if(eyes) assert(index===eyes.length && maxError<.001);
  assert(!watch.draw(camera,new Map(),{},0,10000));
  assert.equal(watch.occluders(),undefined);
  assert(!watch.armed);
  assert.deepEqual(walker.position,saved);
  console.log({wall,index,short,casts,minClearance,maxError});
}
const rise={mode:4,parts:[root.pelvis]};
await compare({wall:true,z:.75},[rise,rise]);
await compare({wall:false},[rise,rise]);
{
  const camera=new T.PerspectiveCamera(),watch=recoveryCamera({sweepEye:(_,end)=>end});
  const subject=x=>({instance:{root:new T.Group()},row:{physical:{mode:3,parts:[[x,.4,0,0,0,0,1]]}}});
  const actors=new Map([[4n,subject(2)],[2n,subject(2)]]);
  const draw=()=>watch.draw(camera,actors,new T.Vector3(),0,16);
  assert(!draw());
  watch.toggle();
  assert(draw());
  actors.set(4n,subject(0));
  assert(draw());
  assert.equal(camera.position.x,2);
  actors.delete(2n);
  assert(!draw() && !watch.armed);
  watch.toggle();
  actors.set(4n,subject(13));
  assert(!draw() && watch.armed);
  watch.toggle();
  assert(!watch.armed);
}

// Measure only adjacent detailed packets on the level road. A foot
// centre can move while the shoe rolls, even without sole slip.
function measureRise(poses,rig) {
  const travelMm=[0,0], intervals=[0,0];
  let peakSpeed=0, fastest, samples=0;
  for(let n=1;n<poses.length;n++) {
    const a=poses[n-1],b=poses[n];
    if((b.mode!==3 && b.mode!==4) || a.mode!==b.mode || Number(b.tick-a.tick)!==2 ||
        a.parts.length!==15 || b.parts.length!==15) continue;
    samples++;
    for(const [i,p] of b.parts.entries()) {
      const q=a.parts[i];
      const speed=30*Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2]);
      assert(Number.isFinite(speed));
      if(speed>peakSpeed) {peakSpeed=speed;fastest=rig[i][0];}
    }
    for(const [side,i] of [8,14].entries()) {
      const [,,,half,radius]=rig[i];
      const clearance=p=>{
        const rotation=new T.Quaternion().fromArray(p,3).normalize();
        return p[1]-radius-half*Math.abs(new T.Vector3(0,1,0).applyQuaternion(rotation).y);
      };
      const p=a.parts[i],q=b.parts[i];
      if(Math.max(clearance(p),clearance(q))>0.005) continue;
      intervals[side]++;
      travelMm[side]+=1000*Math.hypot(p[0]-q[0],p[2]-q[2]);
    }
  }
  console.log({samples,intervals,travelMm,peakSpeed,fastest});
  // Only for the paired 3.5 m crossing exports. A faster release or
  // missing observations must not hide a regression in planted travel.
  if(process.env.OSAGE_CHECK_MOVING_ENTRY==='1') {
    assert(samples>=50 && intervals.every(n=>n>=15));
    assert(travelMm.every(mm=>mm<35) && peakSpeed<5);
  }
}

// Isolate the pre-rise correction from the district sampler and verify
// the independent ground reference, including a translated road.
function checkRestingArms(template,pose){
  const body=clone(template),rig=physicalSkeleton(template,body);
  const joints=['upperarm_l','lowerarm_l','hand_l','upperarm_r','lowerarm_r','hand_r']
    .map(name=>body.getObjectByName(name));
  const read=(p,ground)=>{
    rig.apply(p,ground);
    const points=joints.map(j=>j.getWorldPosition(new T.Vector3()));
    rig.restore();
    return points;
  };
  const error=(a,b)=>Math.max(...a.map((p,i)=>p.distanceTo(b[i])));
  const raise=y=>({...pose,parts:pose.parts.map(([x,h,...rest])=>[x,h+y,...rest])});
  const raw=read(pose),fit=read(pose,0);
  assert(error(raw,fit)>.01);
  for(const i of [1,2,4,5])
    assert(Math.abs(fit[i].distanceTo(fit[i-1])-raw[i].distanceTo(raw[i-1]))<1e-5);
  const high=raise(3);
  assert(error(read(high,0),read(high))<1e-6);
  assert(error(read(high,3).map(p=>p.setY(p.y-3)),fit)<1e-6);
  const prone=structuredClone(pose);
  const chest=new T.Quaternion().fromArray(prone.parts[1],3);
  chest.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),Math.PI)).toArray(prone.parts[1],3);
  assert(error(read(prone,0),read(prone))<1e-6);
  assert(error(read({...pose,mode:1},0),raw)<1e-6);
  assert(error(read({...pose,parts:[pose.parts[0]],held:pose},0),fit)<1e-6);
  assert(error(read(pose,0),fit)<1e-6);
}

// Replay the direct rise independently from the raw decode checks.
// A stale target must never attach a new fall to a previous street.
function checkAlternating(template,poses) {
  const sample=t=>poses.find(p=>p.mode===3 && p.parts.length===15 && Math.round(p.phase*120)===t);
  const player=()=>{
    const body=clone(template),rig=physicalSkeleton(template,body);
    const hand=body.getObjectByName('hand_r');
    return pose=>{
      rig.apply(pose);
      const p=hand.getWorldPosition(new T.Vector3());
      rig.restore();
      return p;
    };
  };
  const play=player();
  for(const t of [26,28,30,34])play(sample(t));
  const packet=sample(36),held={...packet,tick:packet.tick+2n,parts:packet.parts.slice(0,1),held:packet};
  const first=play(packet);
  assert(first.distanceTo(play(packet))<1e-6);
  assert(first.distanceTo(play(held))<1e-6);
  assert(first.distanceTo(play(sample(38)))<.001);
  assert(first.distanceTo(player()(packet))>.01);
  const next={...packet,tick:packet.tick+400n};
  assert(play(next).distanceTo(player()(next))<1e-6);
  const gap=player(),elevated=player(),reset=player();
  for(const t of [26,28,30,34,36]){
    const p=sample(t);
    gap(p);
    reset(p);
    const parts=p.parts.map(([x,y,...rest])=>[x,y+3,...rest]);
    const q=elevated({...p,parts});
    if(t===36)assert(q.sub(new T.Vector3(0,3,0)).distanceTo(first)<1e-6);
  }
  assert(gap(sample(42)).distanceTo(player()(sample(42)))<1e-6);
  reset({...packet,parts:packet.parts.slice(0,1)});
  assert(reset(sample(38)).distanceTo(player()(sample(38)))<1e-6);
}

if(tracePath) {
  const trace=JSON.parse(await readFile(tracePath));
  assert.equal(trace.parts.length,landmarks.length);
  for(const [i,[name,p,q]] of trace.parts.entries()) {
    assert.equal(name,landmarks[i][0]);
    const [half,radius]=capsuleSize[i>=9?i-6:i];
    assert(Math.abs(half-trace.parts[i][3])<1e-6 && Math.abs(radius-trace.parts[i][4])<1e-6);
    assert(new T.Vector3(...p).distanceTo(new T.Vector3(...landmarks[i][1]))<1e-6);
    assert(new T.Quaternion(...q).normalize().angleTo(new T.Quaternion(...landmarks[i][2]).normalize())<1e-6);
  }
  const dir='assets/quaternius/humans/';
  const gltf=JSON.parse(await readFile(dir+'Superhero_Male_FullBody.gltf'));
  for(const buffer of gltf.buffers) {
    assert.equal(buffer.uri,'Superhero_Male_FullBody.bin');
    buffer.uri='data:application/octet-stream;base64,'+(await readFile(dir+buffer.uri)).toString('base64');
  }
  globalThis.ProgressEvent??=class extends Event {};
  const loader=new GLTFLoader().register(()=>({name:'geometryOnly',loadTexture:async()=>new T.Texture()}));
  const {scene}=await loader.parseAsync(JSON.stringify(gltf),'');
  const body=clone(scene),actor=new T.Group();
  actor.add(body);
  actor.position.set(1,2,3);
  actor.rotation.y=.72;
  const rig=physicalSkeleton(scene,body);
  const bones=trace.names.map(name=>body.getObjectByName(name));
  const gait=()=>bones.map(b=>[b.position.toArray(),b.quaternion.toArray(),b.scale.toArray()]);
  const fingers=['middle_01_l','thumb_02_l','index_03_r'].map(name=>body.getObjectByName(name));
  const poses=[];
  let detailed=0,maxPosition=0,maxRotation=0;
  let previousDetail,heldFrames=0,heldGap=0,settled=0;
  for(const sample of trace.poses) {
    const packet=Uint8Array.from(sample.root);
    const id=fromBinary(schema('Root'),packet).walker;
    enter(id,1,packet);
    // A snapshot can retain an unchanged companion from the previous tick.
    if(!sample.detail) leave(999n);
    else if(!previousDetail || sample.detail.length!==previousDetail.length ||
      sample.detail.some((v,i)=>v!==previousDetail[i])) enter(999n,2,Uint8Array.from(sample.detail));
    previousDetail=sample.detail;
    const physical=rows.read(id);
    poses.push(physical);
    bones[2].quaternion.setFromAxisAngle(new T.Vector3(1,0,0),poses.length*.05);
    const before=gait();
    rig.apply(physical);
    assert.equal(physical.parts.length,sample.joints?15:1);
    // Independently recover the physical centre from the displayed hip even
    // when no detailed sample was received. The gait below it must survive.
    const hip=body.getObjectByName('pelvis');
    const base=scene.getObjectByName('pelvis');
    const delta=hip.getWorldQuaternion(new T.Quaternion()).multiply(base.getWorldQuaternion(new T.Quaternion()).invert());
    const centre=new T.Vector3(...landmarks[0][1]).sub(base.getWorldPosition(new T.Vector3())).applyQuaternion(delta)
      .add(hip.getWorldPosition(new T.Vector3()));
    const displayed=physical.held??physical;
    assert(centre.distanceTo(new T.Vector3().fromArray(displayed.parts[0]))<.001);
    if(physical.held) {
      assert(!sample.joints && physical.mode>=2);
      assert.equal(physical.tick-displayed.tick,2n);
      assert.equal(displayed.parts.length,15);
      heldGap=Math.max(heldGap,centre.distanceTo(new T.Vector3().fromArray(physical.parts[0])));
      if(physical.mode===2){
        assert.equal(displayed.mode,2);
        assert(centre.distanceTo(new T.Vector3().fromArray(physical.parts[0]))<.00018);
        settled++;
      }else heldFrames++;
    }
    if(!sample.joints && !physical.held) assert.deepEqual(gait().slice(3),before.slice(3));
    if(sample.joints) {
      detailed++;
      // The reference contains raw mapped joints. Exercise that path
      // separately from the visible plants checked by check-rise-hands.
      if(displayed.mode>=3)rig.apply({...displayed,mode:2});
      for(const [i,[p,q]] of sample.joints.entries()) {
        const node=bones[i];
        const position=i===0?node.getWorldPosition(new T.Vector3()):node.position;
        const rotation=i===0?node.getWorldQuaternion(new T.Quaternion()):node.quaternion.clone();
        maxPosition=Math.max(maxPosition,position.distanceTo(new T.Vector3(...p)));
        maxRotation=Math.max(maxRotation,rotation.normalize().angleTo(new T.Quaternion(...q).normalize()));
      }
    }
    rig.restore();
    assert.deepEqual(gait(),before);
    // Exercise animated hands independently of the raw bind-pose comparison.
    if(displayed.parts.length===15){
      for(const finger of fingers){
        finger.quaternion.setFromAxisAngle(new T.Vector3(1,0,0),poses.length*.03);
        finger.position.x+=.1;
      }
      const animated=gait();
      rig.apply(displayed.mode===3 || displayed.mode===4 ? {...displayed,mode:2} : physical);
      for(const finger of fingers){
        assert.deepEqual(finger.quaternion.toArray(),animated[bones.indexOf(finger)][1]);
        assert.deepEqual(finger.position,scene.getObjectByName(finger.name).position);
      }
      rig.restore();
      assert.deepEqual(gait(),animated);
      for(const finger of fingers){
        const [p,q]=before[bones.indexOf(finger)];
        finger.position.fromArray(p);
        finger.quaternion.fromArray(q);
      }
    }
  }
  console.log({poses:poses.length,detailed,maxPosition,maxRotation,heldFrames,heldGap});
  measureRise(poses,trace.parts);
  const start=poses.findIndex(p=>p.mode>=3);
  // The camera trace begins after the stationary part of the fall.
  // Replay the preceding limb updates under a fixed underlying gait.
  const window=poses.slice(start-10,start);
  const tips=['hand_l','hand_r','foot_l','foot_r'].map(name=>body.getObjectByName(name));
  let prior,peak=0,coarse=0;
  for(const p of window){
    if((p.held??p).parts.length===1)coarse++;
    rig.apply(p);
    const points=tips.map(t=>t.getWorldPosition(new T.Vector3()));
    if(prior)points.forEach((v,i)=>peak=Math.max(peak,v.distanceTo(prior[i])));
    prior=points;
    rig.restore();
  }
  console.log('entry',JSON.stringify({peak,coarse,settled}));
  if(process.env.OSAGE_CHECK_ALTERNATING==='1' || process.env.OSAGE_CHECK_MOVING_ENTRY==='1'){
    assert.equal(window.length,10);
    assert(window.every(p=>p.mode===2));
    checkRestingArms(scene,window.at(-1));
    assert.equal(coarse,0);
    assert(peak<.002);
  }
  if(process.env.OSAGE_CHECK_ALTERNATING==='1')checkAlternating(scene,poses);
  assert(detailed>100 && maxPosition<.001 && maxRotation<.001);
  const face=trace.views[1].face;
  if(face && face[0][0]===face[1][0]) {
    // Independently project decoded capsules onto the normal of the solid wall.
    let gap=Infinity,checked=0;
    for(const {mode,parts} of poses) {
      if(mode<3 || parts.length!==15) continue;
      for(const [i,[x,,,qx,qy,qz,qw]] of parts.entries()) {
        const [,,,half,radius]=trace.parts[i];
        const axis=new T.Vector3(0,1,0).applyQuaternion(new T.Quaternion(qx,qy,qz,qw).normalize());
        gap=Math.min(gap,face[0][0]-x-Math.abs(axis.x)*half-radius);
        checked++;
      }
    }
    console.log({checked,gap});
    assert(checked>=15*50 && gap>0);
    assert(heldFrames===3 && heldGap<.05);
  }
  for(const view of trace.views) await compare(view,poses);
  if(process.argv[4]) await (await import("./recovery-browser.mjs")).checkBrowser(process.argv[4],poses,wallFace(trace.views[1]),trace.views[1].heading??0);
}
