// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {limbVertices} from './recovery-skin.mjs';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {clone} from 'three/addons/utils/SkeletonUtils.js';
import {landmarks,physicalSkeleton} from './recovery-view.js';

const dir=process.argv[2];
const assets='assets/quaternius';
globalThis.ProgressEvent??=class extends Event {};
const loader=new GLTFLoader().register(()=>({name:'geometryOnly',loadTexture:async()=>new T.Texture()}));
const library=await readFile(join(assets,'moves/UAL1_Standard.glb'));
const {animations}=await loader.parseAsync(library.buffer.slice(library.byteOffset,library.byteOffset+library.length),'');
const trials=await Promise.all(['prone','offset','back'].map(async name=>{
  const frames=JSON.parse(await readFile(join(dir,name+'.json')));
  assert.equal(frames.length,120);
  assert(frames.every(parts=>parts.length===15));
  return {name,frames:frames.map(row=>row.map(part=>part.map(Math.fround)))};
}));

const settled=JSON.parse(await readFile(join(dir,'back-start.json'))).map(part=>part.map(Math.fround));
assert.equal(settled.length,15);

// Emulate the replica's f32 delta and signed millimetre rounding.
function quantized(parts){
  const round=x=>Math.sign(x)*Math.round(Math.abs(x));
  const f=Math.fround;
  return parts.map((part,i)=>i===0?part:part.map((x,j)=>j<3
    ? parts[0][j]+round(f(f(x-parts[0][j])*1000))/1000
    : round(f(x*32767))/32767));
}

// Sagittal proxies in the physical rig. Use the parent frame so yaw
// and pelvis tilt cannot be mistaken for hip flexion. An upright limb
// points down in bind space. Knee flexion has the opposite sign.
function checkBackFlexion(frames,reference){
  const wire=Boolean(reference);
  const inverse=landmarks.map(([,,q])=>new T.Quaternion().fromArray(q).normalize().invert());
  const samples=frames.map(raw=>{
    const parts=wire?quantized(raw):raw;
    const delta=i=>new T.Quaternion().fromArray(parts[i],3).normalize().multiply(inverse[i]);
    const pitch=(parent,child)=>{
      const axis=new T.Vector3(0,-1,0).applyQuaternion(delta(parent).invert().multiply(delta(child)));
      return T.MathUtils.radToDeg(Math.atan2(axis.z,-axis.y));
    };
    return [6,12].map(i=>({hip:pitch(0,i),knee:-pitch(i,i+1)}));
  });
  for(const side of [0,1]){
    const leg=samples.map(row=>row[side]);
    const hip=Math.max(...leg.map(p=>p.hip)),knee=Math.max(...leg.map(p=>p.knee));
    // The leg now starts extending before the seated key. Measure
    // both peaks independently across touchdown, including the wire pose.
    const hipTick=leg.findIndex(p=>hip-p.hip<.01)+1;
    const kneeTick=leg.findIndex(p=>knee-p.knee<.01)+1;
    const seat=leg[47],crouch=leg[83];
    const error=reference?Math.max(...leg.map((p,i)=>{
      const raw=reference[i][side];
      return Math.max(Math.abs(p.hip-raw.hip),Math.abs(p.knee-raw.knee));
    })):0;
    const stats={wire,side,hip,knee,hipTick,kneeTick,seat,crouch,error};
    console.log('back flexion',JSON.stringify(stats));
    assert(hip<=90.01 && knee<=125.01 && error<.01,JSON.stringify(stats));
    assert(hipTick===35 && kneeTick===49 && hip>89.99 && knee>124.8,JSON.stringify(stats));
    assert(leg[45].hip>89.99 && leg[48].hip<seat.hip && leg[49].hip>leg[48].hip,JSON.stringify(stats));
    assert(seat.hip>crouch.hip && seat.knee>crouch.knee,JSON.stringify(stats));
  }
  return samples;
}
const backFrames=trials.find(t=>t.name==='back').frames;
const rawFlexion=checkBackFlexion(backFrames);
checkBackFlexion(backFrames,rawFlexion);

const point=new T.Vector3();
function minimum(vertices){
  let y=Infinity,bone,palm=Infinity;
  for(const {mesh,j,owner} of vertices){
    mesh.getVertexPosition(j,point).applyMatrix4(mesh.matrixWorld);
    if(owner.name.startsWith('hand_'))palm=Math.min(palm,point.y);
    if(point.y<y){y=point.y;bone=owner.name;}
  }
  assert(Number.isFinite(y));
  return {mm:y*1000,bone,palm:palm*1000};
}

// Use the measured skin as the contact oracle. Compare the leg lengths
// with the same packet mapped without the rise corrections.
function checkSoles(body,rig,feet,frames,name,model,clip,mixer){
  const legs=['l','r'].map(side=>['thigh','calf','foot','ball'].map(n=>body.getObjectByName(n+'_'+side)));
  const pose=()=>legs.map(leg=>leg.map(n=>n.getWorldPosition(new T.Vector3())));
  function measure(packet,skin){
    rig.apply(packet);
    body.updateMatrixWorld(true);
    const result={legs:pose(),soles:skin?feet.map(v=>minimum(v).mm):[]};
    rig.restore();
    return result;
  }
  let low=Infinity,high=-Infinity,step=0,drift=0,stretch=0;
  for(const wire of [false,true]){
    let previous,plant;
    for(let tick=36;tick<=120;tick++){
      mixer.setTime((clip==='Jog_Fwd_Loop' ? .37 : 0)+tick/60);
      const raw=frames[tick-1],parts=wire?quantized(raw):raw;
      const packet={mode:name==='back'?3:4,phase:Math.fround(tick/120),parts};
      const gait=pose();
      const before=measure({...packet,mode:2},false).legs;
      const after=measure(packet,true);
      if(tick===36)assert.deepEqual(after.legs,before);
      if(tick===53 || tick===100)assert.deepEqual(measure({mode:packet.mode,parts:[parts[0]],held:packet},true),after);
      if(tick===120)assert.deepEqual(measure({...packet,mode:5,phase:0},true),after);
      assert.deepEqual(pose(),gait);
      for(const [side,leg] of after.legs.entries()){
        const prior=before[side];
        assert(leg[0].distanceTo(prior[0])<1e-6);
        for(const k of [1,2]){
          const length=leg[k].distanceTo(leg[k-1]);
          stretch=Math.max(stretch,Math.abs(length-prior[k].distanceTo(prior[k-1])));
        }
        if(previous)step=Math.max(step,leg[1].distanceTo(previous[side][1]));
        if(tick>=(name==='back'?50:84)){
          plant??=after.legs;
          drift=Math.max(drift,leg[3].distanceTo(plant[side][3]));
        }
        low=Math.min(low,after.soles[side]);
        if(tick>=50)high=Math.max(high,after.soles[side]);
      }
      previous=after.legs;
    }
  }
  const metrics={name,model,clip,low,high,step,drift,stretch};
  console.log('soles',JSON.stringify(metrics));
  assert(low>=-5 && high<=5 && step<.03 && drift<.003 && stretch<1e-5,JSON.stringify(metrics));
}

// Read the actual skin, including vertices influenced by both thigh and
// pelvis. Retain the mapped joint and restore each original bind array.
function checkSeat(body,rig,frames,model){
  const vertices=limbVertices(body,'pelvis').filter(v=>/^(pelvis|thigh_[lr])$/.test(v.owner.name));
  const pelvis=body.getObjectByName('pelvis');
  const binds=new Map();
  for(const {mesh} of vertices)binds.set(mesh.skeleton,mesh.skeleton.boneInverses);
  let min=Infinity,max=-Infinity,step=0,rawPeak=0;
  for(const wire of [false,true]){
    let previous;
    const floor=wire?3:0;
    for(let i=0;i<66;i++){
      const row=frames[i].map(([x,y,...rest])=>[x,y+floor,...rest]);
      const parts=wire?quantized(row):row;
      const pose={mode:3,phase:(i+1)/120,parts};
      rig.apply({...pose,mode:2});
      body.updateMatrixWorld(true);
      const hip=pelvis.getWorldPosition(new T.Vector3());
      if(i<48)rawPeak=Math.max(rawPeak,minimum(vertices).mm-1000*floor);
      rig.restore();
      rig.apply(wire?{mode:3,phase:1,parts:[parts[0]],held:pose}:pose);
      body.updateMatrixWorld(true);
      assert(hip.distanceTo(pelvis.getWorldPosition(new T.Vector3()))<1e-6);
      const height=minimum(vertices).mm-1000*floor;
      if(i<48){
        min=Math.min(min,height);
        max=Math.max(max,height);
      }
      if(previous!==undefined)step=Math.max(step,Math.abs(height-previous));
      previous=height;
      rig.restore();
      for(const [skeleton,original] of binds)assert.equal(skeleton.boneInverses,original);
    }
  }
  console.log('seat mm',JSON.stringify({model,min,max,rawPeak,step}));
  assert(rawPeak>15 && min>=-5 && max<=5 && step<32);
}

// Compare drawn vertices and joint matrices across the free-to-rise handoff.
function checkShins(body,rig,frames,model){
  const legs=['calf_l','calf_r'].map(name=>limbVertices(body,name));
  const joints=['l','r'].flatMap(side=>['calf','foot','ball'].map(n=>body.getObjectByName(n+'_'+side)));
  const binds=new Map();
  for(const {mesh} of legs.flat())binds.set(mesh.skeleton,mesh.skeleton.boneInverses);
  let raw=Infinity,min=Infinity,handoff=0;
  for(const wire of [false,true]){
    const floor=wire?3:0;
    let rest;
    for(const [tick,frame] of [settled,...frames.slice(0,24)].entries()){
      const row=frame.map(([x,y,...rest])=>[x,y+floor,...rest]);
      const parts=wire?quantized(row):row;
      const pose={mode:tick?3:2,phase:tick/120,parts};
      rig.apply({...pose,mode:2});
      body.updateMatrixWorld(true);
      const before=joints.map(j=>j.matrixWorld.clone());
      const heights=legs.map(v=>minimum(v).mm-1000*floor);
      raw=Math.min(raw,...heights);
      rig.restore();
      rig.apply(wire?{mode:3,phase:1,parts:[parts[0]],held:pose}:pose,floor);
      body.updateMatrixWorld(true);
      joints.forEach((j,i)=>assert(j.matrixWorld.equals(before[i])));
      const after=legs.map(v=>minimum(v).mm-1000*floor);
      min=Math.min(min,...after);
      if(!tick)rest=after;
      after.forEach((height,i)=>{
        if(tick===1)handoff=Math.max(handoff,Math.abs(height-rest[i]));
        if(heights[i]>1 || tick===24)assert(Math.abs(height-heights[i])<.001);
      });
      rig.restore();
      for(const [skeleton,original] of binds)assert.equal(skeleton.boneInverses,original);
    }
  }
  console.log('shins mm',JSON.stringify({model,raw,min,handoff}));
  assert(raw<-10 && min>=-5 && handoff<5);
}

for(const model of ['Male','Female']){
  const file='Superhero_'+model+'_FullBody';
  const gltf=JSON.parse(await readFile(join(assets,'humans',file+'.gltf')));
  for(const buffer of gltf.buffers){
    assert.equal(buffer.uri,file+'.bin');
    buffer.uri='data:application/octet-stream;base64,'+(await readFile(join(assets,'humans',buffer.uri))).toString('base64');
  }
  const {scene}=await loader.parseAsync(JSON.stringify(gltf),'');
  const body=clone(scene);
  const rig=physicalSkeleton(scene,body);
  checkSeat(body,rig,backFrames,model);
  checkShins(body,rig,backFrames,model);
  const hands=['l','r'].map(side=>limbVertices(body,'hand_'+side));
  const feet=['l','r'].map(side=>limbVertices(body,'foot_'+side));
  const arms=['l','r'].map(side=>['upperarm','lowerarm','hand'].map(name=>name+'_'+side));
  const armPose=root=>arms.map(names=>names.map(name=>root.getObjectByName(name).getWorldPosition(new T.Vector3())));
  const rest=armPose(scene);
  for(const clip of ['Idle_Loop','Walk_Loop','Jog_Fwd_Loop','bind']){
    const mixer=new T.AnimationMixer(body);
    if(clip!=='bind')mixer.clipAction(T.AnimationClip.findByName(animations,clip)).play();
    for(const {name,frames} of trials){
      const active=name!=='back' && clip!=='bind';
      let previous,step=0,stretch=0,slip=0,first;
      const finger=body.getObjectByName('middle_01_l');
      const samples=[],control=[],wire=[];
      function measure(pose,checkFeet=false){
        const original=finger.quaternion.clone();
        rig.apply(pose);
        body.updateMatrixWorld(true);
        if(checkFeet){
          for(const [side,vertices] of feet.entries()){
            const {mm,bone}=minimum(vertices);
            assert(mm>5,JSON.stringify({name,model,clip,phase:pose.phase,side,bone,mm}));
          }
        }
        const row=hands.map(minimum);
        const displayed=armPose(body);
        for(const [i,arm] of displayed.entries())row[i].arm=arm;
        rig.restore();
        assert(finger.quaternion.equals(original));
        return row;
      }
      for(let tick=1;tick<=40;tick++){
        mixer.setTime((clip==='Jog_Fwd_Loop' ? .37 : 0)+tick/60);
        const parts=frames[tick-1],phase=Math.fround(tick/120);
        const pose={mode:name==='back'?3:clip==='bind'?2:4,phase,parts};
        const before=measure({mode:2,phase,parts});
        // Both feet should stay clear through the end of the early knee bend.
        const released=active && tick>=5 && tick<=12;
        const after=measure(pose,released);
        if(released)measure({...pose,parts:quantized(parts)},true);
        if(name==='back' && tick<32){
          const raised=measure({...pose,parts:parts.map(([x,y,...rest])=>[x,y+3,...rest])});
          for(const [i,{arm,mm}] of after.entries()){
            const raw=before[i].arm;
            assert(Math.abs(raised[i].mm-3000-mm)<.001);
            assert(mm>=-5 && mm>=before[i].mm-.1,JSON.stringify({name,model,clip,tick,i,mm,raw:before[i].mm}));
            for(const k of [1,2]){
              assert(Math.abs(arm[k].distanceTo(arm[k-1])-raw[k].distanceTo(raw[k-1]))<1e-5);
            }
          }
        }else if(name==='back' ? tick===32 : !active || tick<=7 || tick>=32)assert.deepEqual(after,before);
        if(active){
          for(const [i,{arm}] of after.entries()){
            for(const k of [1,2]){
              const length=arm[k].distanceTo(arm[k-1]);
              const bind=rest[i][k].distanceTo(rest[i][k-1]);
              const input=before[i].arm;
              stretch=Math.max(stretch,length-Math.max(bind,input[k].distanceTo(input[k-1])));
              if(previous)step=Math.max(step,arm[k].distanceTo(previous[i].arm[k]));
              if(tick>=15 && tick<=19)assert(Math.abs(length-bind)<1e-5);
            }
            if(tick>=15 && tick<=19){
              first??=after;
              slip=Math.max(slip,arm[2].distanceTo(first[i].arm[2]));
              assert(Math.abs(after[i].palm)<5,JSON.stringify({name,clip,tick,i,palm:after[i].palm}));
            }
          }
          previous=after;
        }
        if(tick===20){
          assert.deepEqual(measure({mode:4,phase:.8,parts:[parts[0]],held:pose}),after);
          assert.deepEqual(measure({...pose,mode:5}),before);
        }
        if(active && tick>=15 && tick<=24){
          const decoded=measure({...pose,parts:quantized(parts)});
          for(const [i,p] of decoded.entries()){
            if(tick<=19)assert(Math.abs(p.palm)<5,JSON.stringify({name,clip,tick,i,palm:p.palm}));
            assert(Math.abs(p.mm-after[i].mm)<1,JSON.stringify({name,clip,tick,i,mm:p.mm,raw:after[i].mm}));
            assert(Math.abs(p.mm)<5,JSON.stringify({name,clip,tick,p}));
            wire.push(p.mm);
          }
        }
        control.push(before);
        samples.push(after);
      }
      if(name==='back' && clip!=='bind'){
        let step=0,slip=0,min=Infinity,max=-Infinity,previous,plant;
        for(let tick=32;tick<=64;tick++){
          mixer.setTime((clip==='Jog_Fwd_Loop' ? .37 : 0)+tick/60);
          const parts=frames[tick-1],pose={mode:3,phase:Math.fround(tick/120),parts};
          const after=measure(pose);
          const decoded=measure({...pose,parts:quantized(parts)});
          if(tick===32 || tick===64)assert.deepEqual(after,measure({...pose,mode:2}));
          if(tick===54)assert.deepEqual(measure({mode:3,phase:1,parts:[parts[0]],held:pose}),after);
          if(tick===51){
            const raw=measure({...pose,mode:2});
            for(const [i,{arm}] of after.entries()){
              const delta=raw[i].arm[0].clone().sub(arm[0]);
              assert(Math.hypot(delta.x,delta.z)<1e-5);
              assert(Math.abs(delta.y-(model==='Female' ? .012 : 0))<1e-5);
            }
            assert.deepEqual(measure({mode:3,phase:.5,parts:[parts[0]],held:pose}),after);
            // Same hand spacing, well above the hips. Leave a forward reach alone.
            const high=parts.map((p,i)=>i===5 || i===11 ? [p[0],p[1]+.6,...p.slice(2)] : p);
            assert.deepEqual(measure({...pose,parts:high}),measure({...pose,mode:2,parts:high}));
          }
          for(const [i,{arm}] of after.entries()){
            for(const k of [1,2]){
              if(previous)step=Math.max(step,arm[k].distanceTo(previous[i].arm[k]));
              if(tick>=42 && tick<=54){
                const bind=rest[i][k].distanceTo(rest[i][k-1]);
                assert(Math.abs(arm[k].distanceTo(arm[k-1])-bind)<1e-5);
              }
            }
            if(tick>=42 && tick<=51){
              plant??=after;
              slip=Math.max(slip,arm[2].distanceTo(plant[i].arm[2]));
            }
            for(const row of [after,decoded]){
              min=Math.min(min,row[i].mm);
              if(tick>=42 && tick<=54)max=Math.max(max,row[i].mm);
            }
          }
          previous=after;
        }
        console.log('back hands',model,clip,min,max,step,slip);
        assert(min>=-5 && max<=5 && step<.10 && slip<.001);
      }
      if(clip!=='bind')checkSoles(body,rig,feet,frames,name,model,clip,mixer);
      const summary=hands.map((_,i)=>{
        const series=samples.map(pair=>pair[i]),hold=series.slice(14,24);
        const low=hold.reduce((a,b)=>a.mm<b.mm?a:b);
        const high=Math.max(...hold.map(p=>p.mm));
        const worst=Math.min(...series.map(p=>p.mm));
        const prior=Math.min(...control.map(pair=>pair[i].mm));
        if(active){
          if(model==='Female')assert(control.slice(14,24).every(pair=>pair[i].mm>50));
          assert(low.mm>=-5 && high<=5,JSON.stringify({name,clip,i,low,high}));
          assert(worst>=Math.min(-5,prior)-1e-5);
        }
        return [low.bone,low.mm,high,worst].map(x=>typeof x==='number'?x.toFixed(1):x).join(' ');
      });
      if(active){
        assert(stretch<1e-5 && step<.10 && slip<.001,JSON.stringify({name,clip,stretch,step,slip}));
      }
      if(active)console.log('plant',model,clip,name,step,stretch,slip,...hands.map((_,i)=>samples.slice(14,19).map(pair=>pair[i].palm.toFixed(2)).join(',')));
      if(active)console.log('quantized',model,clip,name,Math.min(...wire),Math.max(...wire));
      console.log(model,clip,name,...summary);
    }
    mixer.stopAllAction();
  }
}
