// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as pause} from 'node:timers/promises';
import {openTab} from './browser-tab.mjs';
import {pageTimeline} from './door-network-observer.mjs';
import {presentedFrames} from './walk-presented.mjs';

async function setup(pin,replay){
  const map=document.createElement('script');
  map.type='importmap';
  map.textContent=JSON.stringify({imports:{'@dimforge/rapier3d-compat':'/rapier/rapier.es.js',three:'/three/build/three.module.js','three/addons/':'/three/examples/jsm/'}});
  document.head.append(map);
  const THREE=await import('three');
  const {openContent}=await import('/route/content.js');
  const {installDistrictWalkers}=await import('/route/district-walkers.js');
  const {bindJointPlayer}=await import('/route/passer-pose.js');
  const renderer=new THREE.WebGLRenderer(replay?{powerPreference:'low-power'}:{preserveDrawingBuffer:true});
  const [width,height]=replay?.buffer.full??[1280,720];
  renderer.setPixelRatio(replay?.ratio??1);
  renderer.setSize(width,height);
  document.body.style.cssText='margin:0;overflow:hidden';
  document.body.replaceChildren(renderer.domElement);
  const gl=renderer.getContext();
  const backend=gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
  if(!backend.includes('SwiftShader'))throw Error(backend);
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(45,16/9,.1,100);
  scene.background=new THREE.Color(0xacc5de);
  const light=new THREE.DirectionalLight(0xfff4e0,2);
  light.position.set(-4,6,3);
  scene.add(light,new THREE.HemisphereLight(0xffffff,0x939393,2));
  const stop=new AbortController(),content=await openContent(location.origin+'/',pin,stop.signal);
  const branches=[],errors=[];
  let district,visual;
  if(replay){
    const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
    const {visitConditions}=await import('/route/conditions.js');
    const {installDoor}=await import('/door-mesh.js');
    scene.clear();
    const conditions=visitConditions(scene,null,'day',document.createElement('select'),stop.signal);
    const door=await content.json('door');
    const leaf=installDoor(scene,door);
    leaf.rotation.y=THREE.MathUtils.degToRad(door.angle_deg);
    const gltf=await new GLTFLoader().parseAsync(await content.file('visual'),'/route/data/');
    visual=gltf.scene;
    scene.add(visual);
    conditions.visual(gltf.scene);
    camera.position.fromArray(replay.camera.eye);
    camera.quaternion.fromArray(replay.camera.rotation);
    camera.projectionMatrix.fromArray(replay.camera.projection);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.updateMatrixWorld();
    conditions.draw(camera);
    const panel=new THREE.Vector3(door.parts.find(p=>p.leaf).size[0],0,0);
    if(leaf.localToWorld(panel).distanceTo(new THREE.Vector3(...replay.panel[2]))>1e-5)
      throw Error('Expected the recorded open panel');
    if(gl.drawingBufferWidth!==replay.buffer.width || gl.drawingBufferHeight!==replay.buffer.height)
      throw Error('Recorded drawing buffer mismatch');
    let meshes=0;
    gltf.scene.traverse(n=>{if(n.isMesh)meshes++;});
    district={meshes,visual:content.sha256('visual'),attributes:gl.getContextAttributes()};
  }
  let publish,clock=0,animations;
  const {appearance}=await import('/route/passer-scope.js');
  const looks=Array.from({length:32},(_,i)=>BigInt(i));
  if(replay){
    const next=[0n,0n];
    for(const [i,[,,body]] of replay.poses.entries()){
      while(appearance(next[body]).body!==body)next[body]++;
      looks[i]=next[body]++;
    }
  }
  // Capture the original parents before the production binding removes
  // redundant branches. Restore them on these same actors for the control.
  function bind(body,clips){
    animations=clips;
    const head=body.parent.children[1];
    head.traverse(node=>{
      if(node.isBone && !node.parent.isBone)branches.push({node,parent:node.parent});
    });
    return bindJointPlayer(body,clips);
  }
  const view=installDistrictWalkers({onDistrictWalker:f=>publish=f},content,scene,stop.signal,
    e=>errors.push(String(e)),false,false,()=>clock,undefined,Boolean(replay),false,bind);
  function move(tick){
    for(let i=0;i<32;i++){
      const translation={x:(i%8-3.5)*1.25+.04*(tick-1),y:0,z:-Math.floor(i/8)*2};
      if(replay){
        // The archive omits offscreen positions. Keep one contact shadow
        // inside the distance budget and all silhouettes behind the camera.
        const point=new THREE.Vector3(translation.x,0,i===0?30:40-translation.z).applyMatrix4(camera.matrixWorld);
        Object.assign(translation,{x:point.x,y:0,z:point.z});
      }
      publish(BigInt(i+1),{look:looks[i],tick:BigInt(tick),pose:{translation}});
    }
  }
  // Recover the source skeleton immediately before the production rebind.
  const originals=new WeakMap(),bindSkin=THREE.SkinnedMesh.prototype.bind;
  if(!replay)THREE.SkinnedMesh.prototype.bind=function(skeleton,matrix){
    if(this.skeleton?.bones.length>skeleton.bones.length) originals.set(this,this.skeleton);
    return bindSkin.call(this,skeleton,matrix);
  };
  move(1);
  // Behind both portrait cameras, in front of the reverse camera.
  const [x,y,z]=replay?.player.foot??[0,0,13];
  publish(100n,{look:replay?BigInt(replay.look):6n,tick:1n,player:true,pose:{translation:{x,y,z}}});
  if(!replay){
    camera.position.set(0,5,8);
    camera.lookAt(0,1,-3);
  }
  const start=performance.now();
  for(;;){
    if(errors.length)throw Error(errors.join(', '));
    view.draw(camera,gl.drawingBufferHeight);
    const rows=view.sample();
    const player=view.sample(true)[0];
    if(rows.length===32 && rows.every(r=>r.lodReady && r.direct) && player?.lodReady && !player.direct)break;
    if(performance.now()-start>30000)throw Error('Missing shared rigs or geometry');
    await new Promise(resolve=>setTimeout(resolve,20));
  }
  if(branches.length!==32 || branches.some(b=>b.node.parent))throw Error('Unexpected hair branches');
  let bones=0;
  for(const {node} of branches)node.traverse(n=>{if(n.isBone)bones++;});
  const actors=scene.children.filter(n=>n.name.startsWith('district-passer/'))
    .sort((a,b)=>a.name.localeCompare(b.name));
  const meshes=[],visible=[];
  const player=scene.getObjectByName('district-player/100');
  if(replay){
    const {rig}=replay.player;
    player.quaternion.fromArray(rig.rotation);
    const model=view.sample(true)[0];
    if(model.lod!==rig.lod || model.appearance.body!==replay.body)
      throw Error('Player rig mismatch');
    for(const [i,[clip,time]] of replay.poses.entries()){
      const actor=scene.getObjectByName('district-passer/'+(i+1));
      const pose=bindJointPlayer(actor.children[0],animations);
      pose.advance(clip,0,time,1);
      if(pose.time!==time)throw Error('Recorded passer time outside clip');
    }
    const mixer=new THREE.AnimationMixer(player.children[0]);
    const action=mixer.clipAction(THREE.AnimationClip.findByName(animations,rig.clip)).play();
    mixer.setTime(rig.time);
    if(action.time!==rig.time)throw Error('Player time outside clip');
  }
  for(const actor of [...actors,player])actor.traverse(mesh=>{
    if(!mesh.isSkinnedMesh)return;
    meshes.push(mesh);
    mesh.onAfterRender=()=>visible.push([actor.name,mesh.name,mesh.geometry.id]);
  });
  const palettes=new Map(),lengths=new Map();
  if(!replay){
    THREE.SkinnedMesh.prototype.bind=bindSkin;
    for(const actor of [...actors,player]){
      const bones=new Map();
      actor.children[0].traverse(n=>{if(n.isBone)bones.set(n.name,n);});
      actor.children[1].traverse(mesh=>{
        if(!mesh.isSkinnedMesh)return;
        const source=originals.get(mesh),small=mesh.skeleton;
        if(source?.bones.length!==65 || small.bones.length!==7)throw Error('Missing palette reduction');
        const large=new THREE.Skeleton(source.bones.map(b=>bones.get(b.name)),source.boneInverses);
        for(const s of [small,large])s.computeBoneTexture();
        palettes.set(mesh,{small,large,actor});
        for(const s of [small,large]) lengths.set(s,16*small.bones.length);
      });
    }
  }
  function checkPalettes(){
    let vertices=0,peak=0,smallBytes=0,largeBytes=0,wrongBind=0,headError=0;
    const pairs=new Set(view.sample().map(({appearance:a})=>a.body+'/'+a.hair));
    const a=new THREE.Vector3(),b=new THREE.Vector3();
    scene.updateMatrixWorld(true);
    for(const [mesh,{small,large,actor}] of palettes){
      smallBytes+=small.boneMatrices.byteLength;
      largeBytes+=large.boneMatrices.byteLength;
      const pos=mesh.geometry.getAttribute('position');
      // Deliberately substitute the body's inverse for the hairstyle's.
      // A cross-body attachment should detect this even with correct joint names.
      const body=actor.children[0].getObjectByProperty('isSkinnedMesh',true).skeleton;
      const head=body.bones.findIndex(b=>b.name==='Head');
      if(head<0 || small.bones[6]!==body.bones[head])throw Error('Missing head binding');
      const wrong=new THREE.Matrix4().multiplyMatrices(body.bones[head].matrixWorld,body.boneInverses[head]);
      const correct=new THREE.Matrix4().multiplyMatrices(body.bones[head].matrixWorld,large.boneInverses[6]);
      wrongBind=Math.max(wrongBind,a.fromBufferAttribute(pos,0).applyMatrix4(wrong)
        .distanceTo(b.fromBufferAttribute(pos,0).applyMatrix4(correct)));
      for(let i=0;i<pos.count;i++){
        mesh.skeleton=large;
        mesh.getVertexPosition(i,a);
        mesh.skeleton=small;
        mesh.getVertexPosition(i,b);
        peak=Math.max(peak,a.distanceTo(b));
        a.fromBufferAttribute(pos,i).applyMatrix4(mesh.bindMatrix).applyMatrix4(correct);
        headError=Math.max(headError,a.distanceTo(b.applyMatrix4(mesh.matrixWorld)));
        vertices++;
      }
    }
    return {vertices,peak,headError,smallBytes,largeBytes,wrongBind,pairs:pairs.size};
  }
  function paletteWork(){
    const series={large:[],small:[]};
    for(let round=0;round<14;round++){
      for(const size of round%2?['small','large']:['large','small']){
        const skins=Array.from(palettes.values(),p=>p[size]);
        const start=performance.now();
        for(let i=0;i<200;i++)for(const skin of skins)skin.update();
        const ms=(performance.now()-start)/200;
        if(round>=4)series[size].push(ms);
      }
    }
    return {full:series.large,trimmed:series.small};
  }
  function selectPalette(large){
    for(const [mesh,pair] of palettes)mesh.skeleton=large?pair.large:pair.small;
  }
  function select(full){
    for(const {node,parent} of branches){
      if(full && !node.parent)parent.add(node);
      if(!full)node.removeFromParent();
    }
  }
  function position(viewpoint){
    clock+=1000/30;
    move({group:2,close:3,reverse:4}[viewpoint]);
    if(viewpoint==='reverse'){
      camera.position.set(0,1.65,10);
      camera.lookAt(0,1.25,13);
    }else{
      const close=viewpoint==='close';
      camera.position.set(...(close?[.68,1.56,1.85]:[0,5,8]));
      camera.lookAt(...(close?[.68,1.43,0]:[0,1,-3]));
    }
    view.draw(camera,gl.drawingBufferHeight);
    if(!view.sample().every(r=>r.clip==='Walk_Loop'))throw Error('Expected walking poses');
  }
  async function digest(bytes){
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
      b=>b.toString(16).padStart(2,'0')).join('');
  }
  async function capture(full,hideHair=false,hideDistrict=false){
    select(full);
    if(visual)visual.visible=!hideDistrict;
    for(const actor of actors)actor.children[1].visible=!hideHair;
    visible.length=0;
    renderer.render(scene,camera);
    const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    const pixels=new Uint8Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    if(gl.getError()!==gl.NO_ERROR || gl.isContextLost() || errors.length)throw Error('Render failed '+errors);
    const matrices=[...camera.matrixWorld.elements,...camera.projectionMatrix.elements];
    for(const mesh of meshes)matrices.push(...mesh.matrixWorld.elements,...mesh.bindMatrixInverse.elements);
    for(const skeleton of new Set(meshes.map(m=>m.skeleton))){
      skeleton.update();
      // Compare only the referenced prefix for hair, excluding texture padding.
      matrices.push(...skeleton.boneMatrices.subarray(0,lengths.get(skeleton)));
    }
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    return {rgba:await digest(pixels),transforms:await digest(new Float64Array(matrices)),
      actors:new Set(visible.map(row=>row[0])).size,visible:[...visible].sort(),
      calls:renderer.info.render.calls,triangles:renderer.info.render.triangles};
  }
  function benchmark(){
    const full=[],trimmed=[],batch=24;
    for(let round=0;round<14;round++){
      for(const control of round%2?[false,true]:[true,false]){
        select(control);
        const start=performance.now();
        for(let i=0;i<batch;i++)scene.updateMatrixWorld(true);
        const ms=(performance.now()-start)/batch;
        if(round>=4)(control?full:trimmed).push(ms);
      }
    }
    select(false);
    return {batch,full,trimmed};
  }
  function submissions(){
    const full=[],trimmed=[],pixel=new Uint8Array(4);
    // Drain queued work outside the submission interval. Include Three's
    // normal scene update, frustum traversal and WebGL calls.
    for(let round=0;round<28;round++){
      for(const control of round%2?[false,true]:[true,false]){
        select(control);
        visible.length=0;
        const start=performance.now();
        renderer.render(scene,camera);
        const ms=performance.now()-start;
        gl.readPixels(640,360,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
        if(gl.getError()!==gl.NO_ERROR || !visible.length || visible.some(row=>row[0]!==player.name))
          throw Error('Expected only the player in reverse view');
        if(round>=8)(control?full:trimmed).push(ms);
      }
    }
    select(false);
    return {full,trimmed};
  }
  // Every measured pair starts at the same recorded foot. Only the
  // trimmed arm pays for the sweep. Both draw its verified destination.
  let project,prepare,prepared;
  if(replay?.sweep){
    const s=replay.sweep;
    for(const [path,expected] of Object.entries(s.assets)){
      const response=await fetch(path);
      if(!response.ok || await digest(await response.arrayBuffer())!==expected)
        throw Error('Changed collision dependency '+path);
    }
    const {createWalker}=await import('/route/walker.js');
    const {WalkCatchupView,WalkOpeningView}=await import('/route/walk-drain-view.js');
    const {loadBollardKernel}=await import('/route/bollard-motion.js');
    const route=await content.json('route'),mesh=await content.json('contact');
    const shape={module:await loadBollardKernel(stop.signal),spec:await content.json('door')};
    const walker=await createWalker(route,mesh,shape);
    const pose={open:true,revision:3n,ownerEpoch:BigInt(s.epoch)};
    const actor={walker:{doorPanel:{pose}}},grant=Symbol();
    const point=([x,y,z])=>({x,y,z});
    const from=point(s.from),ordinary=point(s.ordinary),target=point(s.target),expected=point(s.expected);
    const eyeHeight=replay.camera.eye[1]-(s.prefix?expected:from).y;
    if(s.prefix){
      const {IdleSweepView}=await import('/route/walk-idle-sweep.js');
      const {WalkPrediction}=await import('/route/prediction.js');
      const prefix=await createWalker(route,mesh,shape);
      const {start,inputs,admitted}=s.prefix;
      Object.assign(actor,{draining:true,resumeAt:0,applied:0n,pending:inputs,
        lastPose:{applied:0n,admittedThrough:BigInt(admitted)}});
      prepare=full=>{
        // Restore the grounded end of the already built path. Use relative
        // indices for the remaining frozen commands on both arms.
        const opening=new WalkOpeningView(walker,undefined,prefix);
        const view=opening.travel=new IdleSweepView(walker);
        const predictor=new WalkPrediction(prefix,1n,{...point(start),applied:0n});
        const state=opening.current={p:actor,panel:pose,base:0n,head:BigInt(inputs.length),
          replay:predictor,inputs,path:[predictor.position],preview:0};
        view.draw(actor,from,null,s.stamp,2,4,grant);
        const timing={};
        if(!full)view.schedulePrefix(opening,()=>state,callback=>requestIdleCallback(deadline=>{
          const before=performance.now();
          timing.remaining=deadline.timeRemaining();
          callback(deadline);
          timing.ms=performance.now()-before;
          timing.built=state.path.length-1;
        }));
        prepared={opening,view,timing,state};
      };
    }else if(s.idle){
      const {IdleSweepView}=await import('/route/walk-idle-sweep.js');
      prepare=()=>{
        const view=new IdleSweepView(walker);
        view.draw(actor,from,null,s.stamp,2,4,grant);
        const timing={};
        view.schedule(target,()=>pose,callback=>requestIdleCallback(deadline=>{
          const start=performance.now();
          timing.remaining=deadline.timeRemaining();
          callback(deadline);
          timing.ms=performance.now()-start;
        }));
        prepared={view,timing};
      };
    }
    project=full=>{
      let foot=expected;
      if(!full || s.prefix){
        if(s.prefix){
          const {opening,state}=prepared;
          opening.extend(state,s.prefix.steps,'draw');
          const end=state.path[s.prefix.steps];
          if(Math.hypot(end.x-target.x,end.y-target.y,end.z-target.z)>.000001)
            throw Error('Prefix diverged from recorded path');
        }
        const view=prepared?.view??new WalkCatchupView(walker);
        if(!prepared)view.draw(actor,from,null,s.stamp,2,4,grant);
        const destination=s.prefix?prepared.state.path[s.prefix.steps]:target;
        const row=view.draw(actor,ordinary,destination,s.at,2,4,grant);
        foot=row.foot;
        if(row.phase!=='projected' || row.cap_m>4*1.4/60 ||
           Math.hypot(foot.x-from.x,foot.z-from.z)>row.cap_m+.0001 ||
           Math.hypot(foot.x-expected.x,foot.y-expected.y,foot.z-expected.z)>.000001)
          throw Error('Camera sweep disagrees with the independent collision replay');
      }
      camera.position.set(foot.x,foot.y+eyeHeight,foot.z);
    };
  }
  async function frames(){
    const rows=[];
    for(let i=0;i<56;i++){
      const full=i%4===0 || i%4===3;
      if(!full || replay.sweep?.prefix)prepare?.(full);
      await new Promise(resolve=>requestAnimationFrame(resolve));
      select(full);
      visible.length=0;
      const entry=performance.now();
      project?.(full);
      const start=project?performance.now():entry;
      renderer.render(scene,camera);
      const mark=performance.mark('osage.walk.'+i);
      const {calls,triangles}=renderer.info.render;
      if(!visible.length || visible.some(row=>row[0]!==player.name) || gl.isContextLost())
        throw Error('Unexpected district draw');
      rows.push({full,renderMs:mark.startTime-start,workMs:mark.startTime-entry,
        cameraMs:start-entry,calls,triangles,
        ...(prepared && {idle:{...prepared.timing,used:prepared.view.used}})});
      prepared=undefined;
    }
    for(let i=0;i<5;i++)await new Promise(resolve=>requestAnimationFrame(resolve));
    return rows;
  }
  window.hair={position,capture,paletteWork,checkPalettes,selectPalette,benchmark,submissions,frames,project,prepare};
  return {backend,bones,district,styles:new Set(view.sample().map(r=>r.appearance.hair)).size};
}

const [manifest,trace,index,flag,capacity]=process.argv.slice(2);
assert(manifest && [3,5,7].includes(process.argv.length) && (!flag || ['--sweep','--idle-sweep','--prefix-sweep'].includes(flag)),
  'usage: node check-passer-hair.mjs MANIFEST [NETWORK_TRACE INDEX [--sweep|--idle-sweep|--prefix-sweep CAPACITY]]');
const pin=basename(manifest,'.json');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
assert.equal(hash(await readFile(manifest)),pin);
let replay;
if(trace){
  const bytes=await readFile(trace);
  const archive=JSON.parse(bytes);
  const draw=archive.walkDisplays[Number(index)];
  const page=JSON.parse(await readFile(join(dirname(trace),'page-states.json')));
  assert.equal(page.manifest_sha256,pin);
  assert.equal(String(archive.steps[0].session),String(page.witness.session));
  assert.notEqual(page.session,page.witness.session);
  const {camera,ratio,panel,poseSamples,calls,triangles}=draw.renderer;
  assert.equal(draw.district.length,1);
  assert(draw.district[0].player && poseSamples.passers.length===32);
  const poses=poseSamples.passers.map(([clip,time,body])=>{
    assert([0,1].includes(body) && Number.isFinite(time));
    return [clip,time,body];
  });
  replay={camera,ratio,panel,poses,look:page.session,attributes:archive.webgl.initial.attributes,
    player:draw.district[0],body:poseSamples.players[0][2],buffer:draw.buffer,
    calls,triangles,index:Number(index),trace:hash(bytes)};
  if(capacity){
    const reportBytes=await readFile(capacity);
    const report=JSON.parse(reportBytes);
    const prefix=flag==='--prefix-sweep';
    const choice=prefix?report.projection_capacity.preparation:report.projection_capacity.guarded.free_passers;
    let schedule=[];
    if(!prefix){
      assert.equal(choice.slots.length,1,'Expected a single guarded opportunity');
      const slot=choice.slots.find(s=>s.after===Number(index));
      assert(slot && slot.at===slot.fresh_poses.at && slot.fresh_poses.max_work_us>0);
      schedule=[{after:slot.after,at:slot.at,work_us:slot.fresh_poses.max_work_us}];
    }
    const wasm=fileURLToPath(new URL('../../../../target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm',import.meta.url));
    const run=JSON.parse(execFileSync(process.execPath,[fileURLToPath(new URL('check-walk-starts.mjs',import.meta.url)),
      manifest,wasm,dirname(trace),'--projection-slots'],{input:JSON.stringify({schedules:[schedule],preparation:prefix?choice.rows:undefined})}));
    assert.equal(run.files['network-trace.json'],replay.trace);
    const path=archive.openingPaths.find(p=>p.index===Number(index) && p.to===draw.index);
    assert(path && draw.phase==='projected' && path.end<=archive.walkFrames[index][4]);
    const release=archive.acks.find(a=>a.accepted && a.seq===path.head && !a.window.pending);
    assert(release.open && release.revision==='3');
    const network=JSON.parse(await readFile(join(dirname(trace),'network.json')));
    const assets={};
    for(const path of ['/rapier/rapier.es.js',...['walker.js','walk-drain-view.js','prediction.js',
      'door-motion.js','bollard-motion.js','bollard-motion.wasm'].map(name=>'/route/'+name)]){
      assets[path]=network.served_assets[path];
      assert(assets[path]);
    }
    const common={ordinary:draw.ordinary,target:path.feet.at(-1),epoch:release.ownerEpoch,
      capacity:hash(reportBytes),assets};
    if(prefix){
      assert.deepEqual(run.preparation,choice.replay);
      const row=choice.rows.find(r=>r.after===Number(index)-1);
      const previous=archive.walkDisplays[row.after];
      assert(row.hit && row.built===path.from && row.target===path.to && previous.phase==='projected');
      const anchor=archive.openingPaths.find(p=>p.to===path.from);
      const inputs=archive.steps.filter(e=>BigInt(e.seq)>BigInt(path.base)+BigInt(path.from) &&
        BigInt(e.seq)<=BigInt(path.head)).map(({forward,right,heading})=>({forward,right,heading}));
      const ack=archive.acks.findLast(a=>a.accepted && a.window.ordinal<=previous.ordinal);
      assert.equal(BigInt(ack.admittedThrough)-BigInt(path.base),BigInt(row.pose));
      replay.sweep={...common,idle:true,from:previous.foot,stamp:previous.nowUs,at:draw.nowUs,expected:draw.foot,
        prefix:{start:anchor.feet.at(-1),inputs,steps:path.to-path.from,admitted:row.pose-path.from}};
    }else{
      const [checked]=run.results;
      assert.deepEqual(checked,choice.replay);
      const [step]=checked.inserted,[slot]=schedule;
      assert(step.travel_m>0 && checked.target_gap_m<run.control.target_gap_m && slot.at<release.atUnixMs*1000);
      replay.sweep={...common,idle:flag==='--idle-sweep',from:draw.foot,stamp:draw.nowUs,
        expected:step.foot,at:slot.at,travelM:step.travel_m,budgetUs:slot.work_us};
    }
  }
}
const profile=await mkdtemp(join(tmpdir(),'osage-hair-'));
const server=spawn('python3',[fileURLToPath(new URL('../../serve-visit.py',import.meta.url)),
  '--port','0','--content-dir',dirname(dirname(manifest))],{stdio:['ignore','pipe','ignore']});
const chrome=spawn(process.env.CHROMIUM??'chromium',[
  '--headless=new','--disable-background-networking','--disable-component-update',
  '--disable-extensions','--disable-sync','--no-first-run','--disable-dev-shm-usage',
  '--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader',
  '--user-data-dir='+profile,'--remote-debugging-port=0','about:blank'
],{stdio:'ignore'});
const exits=[server,chrome].map(child=>once(child,'exit'));
try{
  const [line]=await once(server.stdout,'data',{signal:AbortSignal.timeout(10000)});
  const site=line.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
  let port;
  for(let i=0;i<100 && !port;i++){
    try{port=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];}
    catch{await pause(100);}
  }
  assert(port,'Missing Chromium debugger');
  const timeline=pageTimeline(true);
  const tab=await openTab('http://127.0.0.1:'+port,timeline.event);
  try{
    const [width,height]=replay?.buffer.full??[1280,720];
    await tab.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await tab.call('Page.navigate',{url:site+'route/content.js'});
    await tab.waitFor("location.protocol==='http:' && document.readyState==='complete'");
    const result=await tab.evaluate('('+setup.toString()+')('+JSON.stringify(pin)+','+JSON.stringify(replay)+')');
    assert.equal(result.bones,2080);
    assert.equal(result.styles,5);
    result.pin=pin;
    result.browser=(await tab.call('Browser.getVersion')).product;
    result.views=[];
    const capture=async (full,hide=false)=>{
      const stats=await tab.evaluate('hair.capture('+full+','+hide+')');
      const {data}=await tab.call('Page.captureScreenshot',{format:'png',fromSurface:true});
      return {...stats,screen:hash(Buffer.from(data,'base64'))};
    };
    if(replay){
      const bare=await tab.evaluate('hair.capture(false,false,true)');
      const full=await capture(true);
      assert.notEqual(full.rgba,bare.rgba);
      assert(full.calls>bare.calls);
      assert.deepEqual(full,await capture(false));
      assert(full.calls>full.visible.length && full.actors===1);
      assert.deepEqual(result.district.attributes,replay.attributes);
      assert.deepEqual([full.calls,full.triangles],[replay.calls,replay.triangles]);
      let measuredView=full;
      if(replay.sweep?.prefix){
        await tab.evaluate('hair.prepare(true);hair.project(true)');
        assert.deepEqual(full,await capture(true));
        await tab.evaluate('hair.prepare(false);hair.project(false)');
        assert.deepEqual(full,await capture(false));
      }else if(replay.sweep){
        await tab.evaluate('hair.project(true)');
        measuredView=await capture(true);
        await tab.evaluate('hair.project(false)');
        assert.deepEqual(measuredView,await capture(false));
        assert.notEqual(measuredView.rgba,full.rgba);
        assert.notEqual(measuredView.screen,full.screen);
        result.projected=measuredView;
      }
      const world=await tab.evaluate('hair.benchmark()');
      await timeline.start(tab.call);
      const rows=await tab.evaluate('hair.frames()');
      const events=await timeline.end(tab.call);
      const marks=events.filter(e=>e.name.startsWith('osage.walk.')).sort((a,b)=>a.ts-b.ts);
      assert.deepEqual(marks.map(m=>m.name),rows.map((_,i)=>'osage.walk.'+i));
      const presentations=presentedFrames(events,marks[0]);
      assert.equal(presentations.length,rows.length);
      for(const [i,row] of rows.entries()){
        assert.equal(row.calls,measuredView.calls);
        assert.equal(row.triangles,measuredView.triangles);
        Object.assign(row,presentations[i]);
      }
      const measured=rows.slice(8);
      const pairs=[];
      for(let i=0;i<measured.length;i+=2){
        const [a,b]=measured.slice(i,i+2);
        assert.notEqual(a.full,b.full);
        pairs.push(a.full?[a,b]:[b,a]);
      }
      const complete=pairs.filter(pair=>pair.every(row=>row.pipeline));
      assert(complete.length,'No complete presentation pairs');
      const median=values=>{
        const sorted=values.toSorted((a,b)=>a-b),mid=sorted.length/2;
        return (sorted[Math.floor(mid)]+sorted[Math.ceil(mid)-1])/2;
      };
      const savings=(set,metric)=>set.map(([a,b])=>metric(a)-metric(b));
      const render=savings(pairs,r=>r.renderMs);
      const work=savings(pairs,r=>r.workMs);
      const comparison={pairs:pairs.length,complete:complete.length,
        renderSavingMs:median(render),atLeast721us:render.filter(d=>d>=.721).length,
        cameraMs:median(pairs.map(([,r])=>r.cameraMs)),
        workSavingMs:median(work),workAtLeast721us:work.filter(d=>d>=.721).length,
        submitSavingMs:median(savings(complete,r=>r.workMs+r.pipeline.to_submit_us/1000)),
        feedbackSavingMs:median(savings(complete,r=>r.latency_us/1000)),
        totalSavingMs:median(savings(complete,r=>r.workMs+r.latency_us/1000))};
      if(replay.sweep?.idle){
        const idle=pairs.map(([,r])=>r.idle);
        assert(idle.every(t=>t && (!t.used || t.remaining>=6)));
        comparison.idle={used:idle.filter(t=>t.used).length,
          short:idle.filter(t=>!t.used && t.remaining!==undefined).length,
          late:idle.filter(t=>t.remaining===undefined).length,
          overBudget:idle.filter(t=>t.ms>t.remaining).length};
        if(replay.sweep.prefix){
          const built=idle.filter(t=>t.built===replay.sweep.prefix.steps);
          assert(idle.every(t=>!t.used || built.includes(t)));
          comparison.idle.built=built.length;
          comparison.idle.prefixOnly=built.filter(t=>!t.used).length;
          comparison.controlCameraMs=median(pairs.map(([r])=>r.cameraMs));
        }
      }
      Object.assign(result,{replay,full,world,rows,comparison});
    }else{
      for(const viewpoint of ['group','close','reverse']){
        await tab.evaluate('hair.position('+JSON.stringify(viewpoint)+')');
        const palette=await tab.evaluate('hair.checkPalettes()');
        assert.equal(palette.peak,0);
        assert(palette.headError<1e-6,JSON.stringify(palette));
        assert.equal(palette.pairs,10);
        assert(palette.wrongBind>.03);
        assert(palette.vertices>0);
        assert.equal(palette.smallBytes,33*1024);
        assert.equal(palette.largeBytes,33*6400);
        await tab.evaluate('hair.selectPalette(true)');
        const reference=await capture(false);
        await tab.evaluate('hair.selectPalette(false)');
        const hidden=viewpoint==='reverse'?null:await capture(false,true);
        const fullFirst=viewpoint!=='close';
        const a=await capture(fullFirst),b=await capture(!fullFirst);
        assert.deepEqual(a,b);
        assert.deepEqual(a,reference);
        if(hidden){
          assert.notEqual(a.rgba,hidden.rgba);
          assert.notEqual(a.screen,hidden.screen);
          assert(a.actors>0 && a.calls>hidden.calls);
          if(viewpoint==='group')assert.equal(a.actors,32);
        }else{
          assert.equal(a.actors,1);
          assert(a.visible.every(([name])=>name==='district-player/100'));
        }
        result.views.push({...a,viewpoint,palette,visible:a.visible.length});
      }
      function summarize(times){
        const median=list=>{
          const sorted=list.toSorted((a,b)=>a-b),mid=sorted.length/2;
          return (sorted[mid-1]+sorted[mid])/2;
        };
        const paired=times.full.map((ms,i)=>ms-times.trimmed[i]);
        return {...times,fullMedian:median(times.full),trimmedMedian:median(times.trimmed),savingMedian:median(paired)};
      }
      result.paletteMs=summarize(await tab.evaluate('hair.paletteWork()'));
      result.worldMs=summarize(await tab.evaluate('hair.benchmark()'));
      result.submitMs=summarize(await tab.evaluate('hair.submissions()'));
    }
    console.log(JSON.stringify(result,null,2));
  }finally{await tab.close();}
}finally{
  server.kill();chrome.kill();
  await Promise.all(exits);
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:120});
}
