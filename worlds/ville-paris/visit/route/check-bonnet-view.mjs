// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Render exact solver poses without a network interpolator or hardware devices.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {withReplayBrowser} from './recovery-browser.mjs';

async function setup(pin,first,body,bind,straight) {
  const map=document.createElement('script');
  map.type='importmap';
  map.textContent=JSON.stringify({imports:{'@dimforge/rapier3d-compat':'/rapier/rapier.es.js',three:'/three/build/three.module.js','three/addons/':'/three/examples/jsm/'}});
  document.head.append(map);
  const T=await import('three');
  const {openContent}=await import('/route/content.js');
  const {installDistrictWalkers}=await import('/route/district-walkers.js');
  const {bindJointPlayer}=await import('/route/passer-pose.js');
  // This page hosts one offline solve. Its joint frames must match the
  // exported capsules, including any experimental hand landmarks.
  const {landmarks}=await import('/route/recovery-view.js');
  if(bind.length!==landmarks.length || bind.some(([name],i)=>name!==landmarks[i][0]))
    throw Error('recording rig differs from visit skeleton');
  landmarks.splice(0,landmarks.length,...bind);
  const {roadBody}=await import('/route/road-view.js');
  const renderer=new T.WebGLRenderer({preserveDrawingBuffer:true,antialias:true});
  renderer.setSize(768,432);
  const gl=renderer.getContext();
  const backend=gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
  if(!backend.includes('SwiftShader')) throw Error(backend);
  const stop=new AbortController(),content=await openContent(location.origin+'/',pin,stop.signal);
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(49,768/432,.1,80);
  scene.background=new T.Color(0xc5d7e3);
  scene.fog=new T.Fog(0xc5d7e3,10,36);
  scene.add(new T.HemisphereLight(0xfff9ec,0x939ea8,1.8));
  const sun=new T.DirectionalLight(0xffefd6,2.4);
  sun.position.set(4,8,3);
  sun.castShadow=true;
  sun.shadow.mapSize.set(1024,1024);
  sun.shadow.normalBias=.008;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFShadowMap;
  scene.add(sun);
  function box(x,y,z,w,h,d,color) {
    const mesh=new T.Mesh(new T.BoxGeometry(w,h,d),new T.MeshStandardMaterial({color}));
    mesh.position.set(x,y,z);
    mesh.receiveShadow=true;
    scene.add(mesh);
    return mesh;
  }
  box(0,-.1,0,70,.2,70,0x535b63);
  for(const side of [-1,1]) {
    box(side*4.8,.07,0,2,.14,60,0xb7b6ac);
    box(side*3.5,.002,0,.1,.004,60,0xf6f0dc);
    box(side*5.9,1,0,.2,2,60,0xc0ad96);
  }
  for(let z=-24;z<24;z+=4) box(-1.65,.002,z,.13,.004,2,0xf6f0dc);
  const {car,wheels}=roadBody();
  scene.add(car);
  car.visible=true;
  car.traverse(o=>{if(o.isMesh) o.castShadow=o.receiveShadow=true;});
  let publish,clock=0;
  const errors=[];
  const district=installDistrictWalkers({onDistrictWalker:f=>publish=f},content,scene,stop.signal,
    e=>errors.push(String(e)),false,false,()=>clock,undefined,false,false,bindJointPlayer);
  function show(frame,i) {
    const [x,,z]=frame.parts[0];
    clock=i*1000/60;
    publish(2n,{look:body===0?0n:2n,tick:BigInt(i+1),pose:{translation:{x,y:0,z}},physical:{parts:frame.parts}});
  }
  show(first,0);
  for(let i=0;i<500 && !errors.length && !scene.getObjectByName('district-passer/2');i++)
    await new Promise(resolve=>setTimeout(resolve,20));
  if(errors.length) throw Error(errors.join(', '));
  const actor=scene.getObjectByName('district-passer/2');
  if(!actor) throw Error('missing pedestrian');
  actor.traverse(o=>{if(o.isMesh) o.castShadow=true;});
  // Capture the untouched local rotations before the first gait evaluation.
  const fingers=new Map();
  for(const name of ['hand_l','hand_r']){
    const palm=actor.getObjectByName(name);
    palm.traverse(bone=>{
      if(bone!==palm && bone.isBone) fingers.set(bone,bone.quaternion.clone());
    });
  }
  if(!fingers.size) throw Error('missing finger chains');
  camera.position.set(4.95,2.6,5.65);
  camera.lookAt(0,1.75,1.28);
  const v=new T.Vector3(),projected=new T.Vector3(),inverse=new T.Matrix4();
  const referenced=new WeakMap();
  globalThis.drawBonnet=(frame,i)=>{
    show(frame,i);
    car.position.fromArray(frame.center);
    car.quaternion.fromArray(frame.rotation).normalize();
    inverse.compose(car.position,car.quaternion,car.scale).invert();
    for(const wheel of wheels) {
      // The four support patches on this flat road keep their tyres grounded.
      v.copy(wheel.position).applyQuaternion(car.quaternion).add(car.position);
      wheel.position.y+=(.30-v.y)/(1-2*(car.quaternion.x**2+car.quaternion.z**2));
    }
    district.draw(camera,432);
    if(straight) for(const [bone,rotation] of fingers) bone.quaternion.copy(rotation);
    renderer.render(scene,camera);
    let gap=Infinity,fingerDepth=0,rightTip=Infinity,front=Infinity,depth=0,extent=0,worst;
    actor.traverseVisible(mesh=>{
      if(!mesh.isSkinnedMesh) return;
      const geometry=mesh.geometry;
      if(!referenced.has(geometry)){
        const {index,drawRange:{start,count}}=geometry;
        const end=Math.min(start+count,index?.count??geometry.attributes.position.count);
        const vertices=new Set();
        for(let k=start;k<end;k++) vertices.add(index?index.getX(k):k);
        const {skinIndex,skinWeight}=geometry.attributes;
        const tip=mesh.skeleton.bones.findIndex(b=>b.name==='middle_04_leaf_r');
        const tips=new Set(),digits=new Set();
        for(const j of vertices) for(let k=0;k<4;k++){
          if(skinWeight.getComponent(j,k)>0 && fingers.has(mesh.skeleton.bones[skinIndex.getComponent(j,k)]))
            digits.add(j);
          if(skinIndex.getComponent(j,k)===tip && skinWeight.getComponent(j,k)>.5) tips.add(j);
        }
        referenced.set(geometry,{vertices,tips,digits});
      }
      const {vertices,tips,digits}=referenced.get(geometry);
      for(const j of vertices){
        mesh.getVertexPosition(j,v).applyMatrix4(mesh.matrixWorld);
        projected.copy(v).project(camera);
        extent=Math.max(extent,Math.abs(projected.x),Math.abs(projected.y));
        v.applyMatrix4(inverse);
        front=Math.min(front,v.z-.965);
        // Signed distance to the nearest supporting plane inside the
        // extruded octagon. Exclude vertices that passed below the floor.
        const x=Math.abs(v.x),z=Math.abs(v.z);
        const edge=Math.min(.88-x,2.05-z,((.88-x)*.35+(1.70-z)*.18)/Math.hypot(.35,.18));
        const inside=Math.min(edge,.32-Math.abs(v.y));
        if(digits.has(j)) fingerDepth=Math.max(fingerDepth,inside);
        if(inside>depth) {
          depth=inside;
          const {skinIndex,skinWeight}=mesh.geometry.attributes;
          const influences=[0,1,2,3].map(k=>[
            mesh.skeleton.bones[skinIndex.getComponent(j,k)].name,skinWeight.getComponent(j,k)
          ]).filter(([,weight])=>weight>0).sort((a,b)=>b[1]-a[1]);
          worst={mesh:mesh.name,vertex:j,position:v.toArray(),influences};
        }
        if(v.z>=.965 && edge>=0 && v.y>=0){
          gap=Math.min(gap,v.y-.32);
          if(tips.has(j)) rightTip=Math.min(rightTip,v.y-.32);
        }
      }
    });
    return {gap,fingerDepth,rightTip,front,depth,extent,worst,png:renderer.domElement.toDataURL().split(',')[1]};
  };
  return backend;
}

const args=process.argv.slice(2);
const straight=args.includes('--straight');
const [manifest,out,variant='0',control]=args.filter(v=>v!=='--straight');
assert(['0','1'].includes(variant));
const body=Number(variant);
const {bind,frames,rate,record,onset,firstTick,substeps}=JSON.parse(await readFile(join(out,'trace.json')));
const w=record.cue.witness;
const contact=w.tick-firstTick;
assert.equal(frames.length,120);
assert.equal(rate,48000);
assert.equal(substeps,8);
assert(contact>0 && contact<frames.length);
const path=join(out,'images');
await mkdir(path,{recursive:true});
const metrics=[];
const backend=await withReplayBrowser(manifest,async(tab,pin)=>{
  const backend=await tab.evaluate('('+setup.toString()+')('+JSON.stringify(pin)+','+JSON.stringify(frames[0])+','+body+','+JSON.stringify(bind)+','+straight+')');
  for(const [i,frame] of frames.entries()) {
    const {png,...row}=await tab.evaluate('drawBonnet('+JSON.stringify(frame)+','+i+')');
    metrics.push(row);
    await writeFile(join(path,String(i).padStart(3,'0')+'.png'),Buffer.from(png,'base64'));
  }
  return backend;
});
const video=join(out,'bonnet.mp4');
execFileSync('ffmpeg',['-nostdin','-loglevel','error','-y','-framerate','60','-i',join(path,'%03d.png'),
  '-f','f32le','-ar',String(rate),'-ac','1','-i',join(out,'source.f32'),'-c:v','libx264','-threads','3',
  '-pix_fmt','yuv420p','-crf','15','-c:a','alac','-movflags','+faststart',video]);
const pts=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v','-show_entries',
  'frame=best_effort_timestamp_time','-of','json',video])).frames.map(f=>Number(f.best_effort_timestamp_time));
assert.equal(pts.length,frames.length);
assert(pts.every((time,i)=>Math.abs(time-i/60)<1e-6));
const audio=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','a','-show_entries',
  'stream=start_time,sample_rate,channels','-of','json',video])).streams;
assert.equal(audio.length,1);
assert.equal(Number(audio[0].start_time),0);
assert.equal(Number(audio[0].sample_rate),rate);
assert.equal(audio[0].channels,1);
const decoded=execFileSync('ffmpeg',['-nostdin','-loglevel','error','-i',video,'-f','f32le','-']);
const source=await readFile(join(out,'source.f32'));
assert.equal(decoded.length,frames.length*800*4);
assert.equal(source.length,decoded.length);
let audible=-1,maxError=0;
for(let i=0;i<decoded.length;i+=4) {
  const v=decoded.readFloatLE(i);
  if(audible<0 && Math.abs(v)>1e-7) audible=i/4;
  maxError=Math.max(maxError,Math.abs(v-source.readFloatLE(i)));
}
const clearance=Math.min(...metrics.map(m=>m.front));
const closest=metrics.findIndex(m=>m.gap!==null && m.gap<=.01);
const depth=Math.max(...metrics.map(m=>m.depth)),extent=Math.max(...metrics.map(m=>m.extent));
const tipGaps=metrics.map(m=>m.rightTip).filter(Number.isFinite);
assert(tipGaps.length>0);
const fingerDepth=Math.max(...metrics.map(m=>m.fingerDepth));
const receipt={backend,body,straight,fingerDepth,minRightTip:Math.min(...tipGaps),contact,closest,clearance,depth,extent,onset,audible,maxError,
  solverMs:1000*((contact-1)+w.substep/substeps)/60,
  relativeToFrameMs:1000*(audible/rate-pts[contact]),metrics};
await writeFile(join(out,'receipt.json'),JSON.stringify(receipt,null,2));
console.log({...receipt,metrics:metrics.slice(contact-2,contact+3)});
assert(metrics.every(m=>Number.isFinite(m.front)));
assert(clearance>0 && extent<1);
assert(maxError<1e-6 && audible>=0 && Math.abs(audible-onset)<8);
assert(Math.abs(receipt.relativeToFrameMs)<=1000/60);
assert(closest>=0 && Math.abs(closest-contact)<=1);

if(control){
  const reference=JSON.parse(await readFile(join(control,'receipt.json')));
  assert.equal(reference.body,body);
  assert.equal(reference.solverMs,receipt.solverMs);
  assert.equal(reference.closest,closest);
  console.log({baseline:reference.depth,candidate:depth,minimumRightTip:receipt.minRightTip});
  if(!straight){
    assert(reference.straight);
    assert.deepEqual(frames,JSON.parse(await readFile(join(control,'trace.json'))).frames);
    assert(fingerDepth<=reference.fingerDepth+1e-6);
    if(body===1){
      assert(depth<=reference.depth+1e-6);
    }
  }
  if(straight || body===0) assert(depth<=reference.depth/2,'expected at least half the sampled penetration to be removed');
}
