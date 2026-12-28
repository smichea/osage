// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {detailTier,primitiveIndices} from './passer-detail.js';

const table=(...indices)=>{
  const bytes=new ArrayBuffer(4*indices.length), data=new DataView(bytes);
  indices.forEach((v,i)=>data.setUint32(4*i,v,true));
  return bytes;
};
const spec={mesh:0,primitive:1,start:0,count:3,vertices:3};
assert.deepEqual([...primitiveIndices(table(2,0,1),[spec]).get('0/1').indices],[2,0,1]);
for(const [bytes,rows] of [[table(3,0,1),[spec]],[table(0,1),[spec]],
  [table(2,1,0,1),[spec]],[table(0,1,2),[{...spec,start:1}]],
  [table(0,1,2,0,1,2),[spec,{...spec,start:3}]]]) {
  assert.throws(()=>primitiveIndices(bytes,rows));
}
assert.equal(detailTier('full',1),'coarse');
assert.equal(detailTier('coarse',1.5),'full');
assert.equal(detailTier('full',1.2),'full');
assert.equal(detailTier('coarse',1.2),'coarse');

// Pass a locally cooked --lod manifest for an independent check using the
// ordinary loader, rig, clips and cloned Three.js meshes. No WebGL is required.
if(process.argv[2]) {
  const THREE=await import('three');
  const {installDistrictWalkers,detachHairBones,hairPaletteSize}=await import('./district-walkers.js');
  const lanes=new THREE.Uint16BufferAttribute([6,0,0,0,6,0,0,300],4);
  assert.equal(hairPaletteSize(lanes),301);
  assert.equal(hairPaletteSize(new THREE.Uint8BufferAttribute([0,0,0,0],4)),1);
  assert.throws(()=>hairPaletteSize(new THREE.Float32BufferAttribute([0,1.5,0,0],4)));
  assert.throws(()=>hairPaletteSize(new THREE.Uint8BufferAttribute([0,1],2)));
  const hair=new THREE.Group(),fixture=new THREE.Bone(),unused=new THREE.Bone();
  fixture.add(new THREE.Bone());
  fixture.children[0].add(new THREE.Group());
  hair.add(fixture,unused);
  detachHairBones(hair);
  assert.deepEqual(hair.children,[fixture]);
  assert.equal(unused.parent,null);
  const skin=new THREE.SkinnedMesh(),live=new THREE.Bone();
  live.add(unused);
  skin.bind(new THREE.Skeleton([unused]));
  hair.add(live,skin);
  detachHairBones(hair);
  assert.equal(live.parent,hair);
  assert.equal(unused.parent,live);
  function boneCount(root){
    let count=0;
    root.traverse(n=>{if(n.isBone)count++;});
    return count;
  }
  const path=process.argv[2],store=dirname(dirname(path));
  const {files}=JSON.parse(await readFile(path));
  const reads=new Map();
  async function bytes(name) {
    const data=await readFile(join(store,files[name].path));
    assert.equal(createHash('sha256').update(data).digest('hex'),files[name].sha256);
    reads.set(name,1+(reads.get(name)??0));
    return data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength);
  }
  const catalogue=JSON.parse(new TextDecoder().decode(await bytes('districtWalkers')));
  assert.equal(catalogue.lod.version,1);
  // Only geometry is exercised here. Three receives the original verified image
  // bytes, with a bitmap stand-in for Node's missing browser image decoder.
  globalThis.self=globalThis;
  globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
  globalThis.ProgressEvent??=class extends Event {
    constructor(type,props){super(type);Object.assign(this,props);}
  };
  const {sharedClipSampler,bindJointPlayer}=await import('./passer-pose.js');
  const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
  const manager=new THREE.LoadingManager();
  manager.setURLModifier(()=>{throw Error('Expected self-contained motion GLB');});
  const motion=await new GLTFLoader(manager).parseAsync(await bytes('district/'+catalogue.moves),'');
  for(const name of ['Idle_Loop','Walk_Loop','Jog_Fwd_Loop']){
    const clip=THREE.AnimationClip.findByName(motion.animations,name);
    const sampler=sharedClipSampler(clip);
    assert(sampler,name);
    const out=new Float64Array(sampler.size);
    const references=clip.tracks.map(track=>track.createInterpolant(new Float64Array(track.getValueSize())));
    const times=clip.tracks[0].times;
    const probes=[-1,...times,clip.duration+1];
    for(let i=1;i<times.length;i++){
      for(const f of [.125,.5,.875])probes.push(times[i-1]+f*(times[i]-times[i-1]));
    }
    let peak=0;
    for(const time of [...probes,...probes.toReversed()]){
      sampler.sample(time,out);
      let offset=0;
      for(const reference of references){
        for(const value of reference.evaluate(time))peak=Math.max(peak,Math.abs(value-out[offset++]));
      }
      assert.equal(offset,out.length);
    }
    assert(peak<1e-12,name+' maximum joint component error '+peak);
    if(process.argv.includes('--time-poses')){
      // Both paths write a flat buffer. Exclude loading and joint application.
      const packed=new Float64Array(sampler.size);
      let offset=0;
      const direct=clip.tracks.map(track=>{
        const start=offset;
        offset+=track.getValueSize();
        return track.createInterpolant(packed.subarray(start,offset));
      });
      function individual(time){
        for(const ref of direct)ref.evaluate(time);
        return packed;
      }
      const shared=time=>sampler.sample(time,out);
      for(const [order,phase] of [['steady',i=>(i/60)%clip.duration],
                                  ['shuffled',i=>(i*613%2048)*clip.duration/2048]]){
        const phases=Array.from({length:2048},(_,i)=>phase(i));
        function elapsed(sample){
          let checksum=0;
          const start=performance.now();
          for(const [i,time] of phases.entries())checksum+=sample(time)[i%out.length];
          return {ms:performance.now()-start,checksum};
        }
        const timesMs={individual:[],shared:[]};
        for(let i=0;i<8;i++){
          const pair=i%2?[shared,individual]:[individual,shared];
          const [first,second]=pair.map(elapsed);
          assert(Math.abs(first.checksum-second.checksum)<1e-8);
          if(i<2)continue;
          timesMs.individual.push(i%2?second.ms:first.ms);
          timesMs.shared.push(i%2?first.ms:second.ms);
        }
        console.log('Pose sampling',name,order,phases.length,JSON.stringify(timesMs));
      }
    }
    assert.throws(()=>sampler.sample(NaN,out),RangeError);
    assert.throws(()=>sampler.sample(0,out.subarray(1)),RangeError);
    const changed=clip.clone();
    changed.tracks[1].times[1]+=.001;
    assert.equal(sharedClipSampler(changed),undefined);
    changed.tracks[1]=clip.tracks[1].clone().setInterpolation(THREE.InterpolateDiscrete);
    assert.equal(sharedClipSampler(changed),undefined);
    console.log(name,clip.tracks.length,'tracks',times.length,'keys',probes.length*2,'samples, peak error',peak);
  }
  const camera=new THREE.PerspectiveCamera(64,1,.1,900);
  const meshes=root=>{
    const found=[];
    root.traverse(n=>{if(n.isSkinnedMesh) found.push(n);});
    return found;
  };
  const clips=['Idle_Loop','Walk_Loop','Jog_Fwd_Loop'].map(name=>
    THREE.AnimationClip.findByName(motion.animations,name));
  const {clone:cloneSkeleton}=await import('three/addons/utils/SkeletonUtils.js');
  // Replay the recorded mix of bodies, clips and clocks, without a renderer.
  // Compare the old two-pass application with direct writes on separate rigs.
  async function timeCrowd(file,index){
    const trace=JSON.parse(await readFile(file));
    const {rigs,poseSamples}=trace.walkDisplays[index].renderer;
    const rows=poseSamples.passers;
    assert(rows.length && rows.length===rigs.passers.evaluations && rows.length===rigs.passers.shared);
    const count=128;
    const actors=rows.map(([name,time,body])=>{
      const clip=clips.find(c=>c.name===name);
      assert(clip && Number.isFinite(time) && time>=0 && time<clip.duration);
      const reference=cloneSkeleton(sources[body]),candidate=cloneSkeleton(sources[body]);
      const player=bindJointPlayer(candidate,clips);
      const sampler=sharedClipSampler(clip),out=new Float64Array(sampler.size);
      let offset=0;
      const bindings=clip.tracks.map(track=>{
        const [bone,key]=track.name.split('.');
        const joint=reference.getObjectByName(bone);
        const binding={joint,target:joint[key],offset};
        offset+=track.getValueSize();
        return binding;
      });
      let clock=time;
      function sample(dt){
        clock+=dt;
        clock-=Math.floor(clock/clip.duration)*clip.duration;
        sampler.sample(clock,out);
      }
      function apply(){
        for(const {joint,target,offset} of bindings){
          target.fromArray(out,offset);
          joint.matrixWorldNeedsUpdate=true;
        }
      }
      function buffered(dt){sample(dt);apply();}
      player.advance(name,0,time,1);
      const direct=dt=>player.advance(name,0,dt,1);
      const pairs=bindings.map(({joint},i)=>{
        const [bone,key]=clip.tracks[i].name.split('.');
        return [joint,candidate.getObjectByName(bone),key];
      });
      function check(){
        assert.equal(clock,player.time);
        for(const [a,b,key] of pairs){
          assert(b.matrixWorldNeedsUpdate);
          assert.deepEqual(a[key].toArray(),b[key].toArray());
          if(key==='quaternion')assert.deepEqual(a.rotation.toArray(),b.rotation.toArray());
        }
        for(const [,joint] of pairs)joint.matrixWorldNeedsUpdate=false;
      }
      buffered(0);
      check();
      function prepareWrites(){
        // Use the same advancing poses in every pass. Keep sampling and
        // equality checks outside the timed interval.
        const vectors=bindings.filter(b=>b.target.isVector3);
        const rotations=bindings.filter(b=>b.target.isQuaternion);
        assert.equal(vectors.length,2*rotations.length);
        assert.equal(vectors.length+rotations.length,bindings.length);
        const plain=rotations.map(({joint,offset})=>({
          offset,target:new THREE.Quaternion(),euler:new THREE.Euler(0,0,0,joint.rotation.order)
        }));
        let unchanged=0;
        const frames=[];
        sampler.sample(time,out);
        for(let i=0,t=time;i<count;i++){
          t+=1/60;
          t-=Math.floor(t/clip.duration)*clip.duration;
          const values=sampler.sample(t,new Float64Array(sampler.size));
          for(const {offset} of rotations){
            let same=true;
            for(let k=offset;k<offset+4;k++)same &&=Object.is(values[k],out[k]);
            if(same)unchanged++;
          }
          frames.push(values);
          out.set(values);
        }
        function writeVectors(i){
          const values=frames[i];
          for(const {target,offset} of vectors)target.fromArray(values,offset);
        }
        function writeRotations(i){
          const values=frames[i];
          for(const {joint,target,offset} of rotations){
            target.fromArray(values,offset);
            joint.matrixWorldNeedsUpdate=true;
          }
        }
        function writePlain(i){
          const values=frames[i];
          for(const {target,offset} of plain)target.fromArray(values,offset);
        }
        function writeWithEuler(i){
          const values=frames[i];
          for(const {target,offset,euler} of plain){
            target.fromArray(values,offset);
            euler.setFromQuaternion(target,euler.order,false);
          }
        }
        function verifyWrites(){
          for(const {target,offset} of bindings){
            const size=target.isQuaternion?4:3;
            assert.deepEqual(target.toArray(),Array.from(out.subarray(offset,offset+size)));
          }
          for(const [i,{joint,target}] of rotations.entries()){
            assert(joint.matrixWorldNeedsUpdate);
            assert.deepEqual(target.toArray(),plain[i].target.toArray());
            assert.deepEqual(joint.rotation.toArray(),plain[i].euler.toArray());
            joint.matrixWorldNeedsUpdate=false;
          }
        }
        return {writeVectors,writeRotations,writePlain,writeWithEuler,verifyWrites,unchanged,total:count*rotations.length};
      }
      return {buffered:()=>buffered(1/60),direct:()=>direct(1/60),check,
              sample:()=>sample(1/60),apply,prepareWrites};
    });
    const cpu={},wall={};
    function measure(group,paths,verify){
      for(const path of paths){
        cpu[path]=[];
        wall[path]=[];
      }
      // Start each path equally often in both warmup and timed rounds.
      const warmup=paths.length;
      for(let round=0;round<warmup+(paths.length===2?10:12);round++){
        for(let j=0;j<paths.length;j++){
          const path=paths[(round+j)%paths.length];
          const start=performance.now(),before=process.threadCpuUsage();
          for(let i=0;i<count;i++)for(const actor of group)actor[path](i);
          const elapsed=process.threadCpuUsage(before),ms=performance.now()-start;
          if(round>=warmup){
            cpu[path].push((elapsed.user+elapsed.system)/count);
            wall[path].push(ms*1000/count);
          }
        }
        if(verify)for(const actor of group)actor[verify]();
      }
    }
    measure(actors,['buffered','direct'],'check');
    // Isolate the old passes after checking the advancing trajectories.
    // Reapplying one sampled pose excludes interpolation from write time.
    measure(actors,['sample','apply']);
    const writes=actors.map(actor=>actor.prepareWrites());
    measure(writes,['writeVectors','writeRotations','writePlain','writeWithEuler'],'verifyWrites');
    const sum=key=>writes.reduce((n,row)=>n+row[key],0);
    console.log('Unchanged rotations',sum('unchanged'),'of',sum('total'));
    if(process.argv.includes('--time-trees')){
      // Same body mix, one representative hair style per body. Force a
      // complete world update as on a moving actor. Exclude skinning.
      const roots=rows.map(([, ,body])=>{
        const full=cloneSkeleton(trees[body]),trimmed=cloneSkeleton(trees[body]);
        detachHairBones(trimmed.children[1]);
        assert.equal(boneCount(full)-boneCount(trimmed),65);
        const original=meshes(full),after=meshes(trimmed);
        assert.equal(after.length,original.length);
        const update=root=>i=>{
          root.position.x=i/100;
          root.updateMatrixWorld(true);
        };
        return {full:update(full),trimmed:update(trimmed),verify(){
          for(const [i,mesh] of after.entries()){
            assert.deepEqual(mesh.matrixWorld.elements,original[i].matrixWorld.elements);
            mesh.skeleton.update();
            original[i].skeleton.update();
            assert.deepEqual(mesh.skeleton.boneMatrices,original[i].skeleton.boneMatrices);
          }
        }};
      });
      measure(roots,['full','trimmed'],'verify');
    }
    const median=values=>{
      const sorted=values.toSorted((a,b)=>a-b);
      const mid=sorted.length/2;
      return ((sorted[mid-1]+sorted[mid])/2).toFixed(3);
    };
    for(const [label,samples] of Object.entries({wall,cpu}))
      console.log('Draw',index,actors.length,'passers',label,'µs/group',Object.keys(samples).join(', '),
        ...Object.values(samples).map(median));
  }
  const crowd=process.argv.indexOf('--time-crowd');
  const sources=[],trees=[];

  function checkBinding(source){
    const body=cloneSkeleton(source);
    const [idle]=clips;
    const reordered=idle.clone();
    reordered.tracks.reverse();
    const player=bindJointPlayer(body,[reordered]);
    body.traverse(b=>{if(b.isBone)b.matrixWorldNeedsUpdate=false;});
    player.advance(idle.name,.375,0,1);
    for(const track of idle.tracks){
      const [bone,key]=track.name.split('.');
      const joint=body.getObjectByName(bone);
      const expected=track.createInterpolant(new Float64Array(track.getValueSize())).evaluate(player.time);
      assert.deepEqual(joint[key].toArray(),Array.from(expected));
      assert(joint.matrixWorldNeedsUpdate);
    }
    assert.throws(()=>player.advance(idle.name,0,Number.MAX_VALUE,2),RangeError);
    assert.equal(player.time,idle.duration*.375);
    assert(bindJointPlayer(body,clips));
    assert.equal(bindJointPlayer(body,[idle,undefined]),undefined);
    assert.equal(bindJointPlayer(body,[idle,idle]),undefined);
    for(const change of [
      clip=>clip.tracks.pop(),
      clip=>clip.tracks[0].name=clip.tracks[1].name,
      clip=>clip.blendMode=THREE.AdditiveAnimationBlendMode,
      clip=>clip.duration=0,
      clip=>clip.tracks[0].name='missing.position'
    ]){
      const invalid=idle.clone();
      change(invalid);
      assert.equal(bindJointPlayer(body,[invalid]),undefined);
    }
    const duplicate=new THREE.Object3D();
    duplicate.name=idle.tracks[0].name.split('.')[0];
    body.add(duplicate);
    assert.equal(bindJointPlayer(body,clips),undefined);
  }

  function trajectory(source,direct){
    const body=cloneSkeleton(source);
    const skeletons=new Set(meshes(body).map(mesh=>mesh.skeleton));
    assert(skeletons.size);
    const mixer=new THREE.AnimationMixer(body);
    const player=direct && bindJointPlayer(body,clips);
    if(direct)assert(player);
    let action;
    return {
      advance(clip,dt,scale){
        const phase=0.8;
        if(player){
          player.advance(clip.name,phase,dt,scale);
          mixer.time+=dt;
        }else{
          if(action?.getClip()!==clip){
            const previous=action;
            action=mixer.clipAction(clip).reset().play();
            previous?.stop();
            action.time=phase*clip.duration;
          }
          action.timeScale=scale;
          mixer.update(dt);
        }
      },
      matrices(){
        body.updateMatrixWorld(true);
        for(const skeleton of skeletons)skeleton.update();
      },
      snapshot(){
        const values=[mixer.time,player?player.time:action.time];
        body.traverse(b=>{
          if(b.isBone)values.push(...b.position.toArray(),...b.quaternion.toArray(),...b.scale.toArray());
        });
        for(const skeleton of skeletons)values.push(...skeleton.boneMatrices);
        return values;
      }
    };
  }
  function checkLoops(source){
    const pair=[false,true].map(direct=>trajectory(source,direct));
    let peak=0;
    for(let i=0;i<180;i++){
      const clip=clips[Math.floor(i/30)%3];
      const dt=i%30===0?0:i%17===0?3.5*clip.duration:1/60;
      for(const path of pair){
        path.advance(clip,dt,i%7===0?0.75:1.25);
        path.matrices();
      }
      const [a,b]=pair.map(path=>path.snapshot());
      assert.equal(a.length,b.length);
      for(let j=0;j<a.length;j++)peak=Math.max(peak,Math.abs(a[j]-b[j]));
      assert(peak<1e-8,'loop mismatch at step '+i+' of '+clip.name);
    }
    console.log('Loop and speed comparison 180 steps, peak error',peak);
  }
  function timeJoints(source){
    const draws=1024;
    for(const switching of [false,true])for(const matrices of [false,true]){
      const samples=[[],[]],cpu=[[],[]];
      for(let round=0;round<9;round++)for(const mode of round%2?[1,0]:[0,1]){
        const path=trajectory(source,Boolean(mode));
        function batch(count){
          for(let i=0;i<count;i++){
            const clip=switching?clips[Math.floor(i/16)%3]:clips[1];
            path.advance(clip,1/60,1);
            if(matrices)path.matrices();
          }
        }
        batch(96);
        const start=performance.now();
        const before=process.threadCpuUsage();
        batch(draws);
        const elapsed=process.threadCpuUsage(before);
        const us=(performance.now()-start)*1000/draws;
        if(round>=2){
          samples[mode].push(us);
          cpu[mode].push((elapsed.user+elapsed.system)/draws);
        }
      }
      const medians=series=>series.map(values=>values.sort((a,b)=>a-b)[3].toFixed(3));
      console.log(switching?'switch':'walk',matrices?'with matrices':'joints',
        'µs/draw mixer, shared, wall',...medians(samples),'thread CPU',...medians(cpu));
    }
  }

  const snapshots=new Map(),styles=new Set();
  let cadenceSample,compared=0,peakDelta=0;
  async function run(legacy,reduced=false,offscreen=false,observe=false,refresh=false,direct=false,look=0n) {
    const held=Promise.withResolvers(),errors=[];
    const content={json:async()=>legacy ? {...catalogue,lod:undefined} : catalogue,
      sha256:k=>files[k]?.sha256,has:k=>Object.hasOwn(files,k),
      async file(k){if(k.startsWith('district/lod/')) await held.promise;return bytes(k);}};
    const scene=new THREE.Scene(),abort=new AbortController();
    const actorRoots=()=>scene.children.filter(n=>n.name.startsWith('district-passer/') || n.name.startsWith('district-player/'));
    let publish,clock=0;
    camera.position.set(0,0,reduced?5:0);
    const view=installDistrictWalkers({onDistrictWalker:cb=>publish=cb},content,scene,abort.signal,e=>errors.push(e),!observe,reduced,()=>clock,undefined,true,offscreen,direct?bindJointPlayer:undefined);
    const row=(z,player=false)=>({look,tick:1n,player,pose:{translation:{x:0,y:0,z}}});
    const until=async predicate=>{
      const started=performance.now();
      while(!predicate()) {
        assert.deepEqual(errors,[]);
        assert(performance.now()-started<10000,'model readiness timed out');
        await delay(5); view.draw(camera,720);
      }
    };
    publish(1n,row(-30));publish(2n,row(-3,true));publish(3n,row(-3));
    await until(()=>actorRoots().length===3);
    publish(3n); // Late index bytes cannot resurrect this admission.
    held.resolve();
    await until(()=>legacy || view.sample().every(s=>s.lodReady));
    assert.equal(actorRoots().length,2);
    if(reduced) {
      const initial=view.sample()[0];
      clock+=16;view.draw(camera,720);
      assert.equal(view.sample()[0].evaluations,initial.evaluations+1,
        'a new passer at 35 m keeps full cadence through the 40 m threshold');
    }
    const far=meshes(scene.getObjectByName('district-passer/1'));
    const near=meshes(scene.getObjectByName('district-player/2'));
    assert(far.length>1);assert.equal(far.length,near.length);
    if(!legacy && !reduced){
      const body=scene.getObjectByName('district-passer/1').children[0];
      checkBinding(body);
      checkLoops(body);
      if(process.argv.includes('--time-joints'))timeJoints(body);
    }
    if(observe) {
      const draws=[];
      const record=(name,slot,foot)=>draws.push([name,slot.baseline.tick,foot.z]);
      view.draw(camera,720,record);
      for(const mesh of [...far,...near]) mesh.onAfterRender();
      assert.deepEqual(draws,[['district-passer/1',1n,-30],['district-player/2',1n,-3]]);
      publish(2n,{...row(-4,true),tick:2n});
      view.draw(camera,720,record);
      for(const mesh of near) mesh.onAfterRender();
      assert.equal(draws.length,3);
      assert.deepEqual(draws[2],['district-player/2',2n,-4]);
      abort.abort();
      assert.deepEqual(errors,[]);
      return;
    }
    const bones=far.map(m=>m.skeleton),material=far.map(m=>m.material);
    if(!reduced) for(let i=0;i<far.length;i++) {
      const pair=far[i].userData.districtGeometry;
      assert.equal(near[i].userData.districtGeometry,pair);
      assert.equal(near[i].geometry,pair.full);
      assert.equal(far[i].geometry,legacy?pair.full:pair.coarse);
      assert.notEqual(far[i].skeleton,near[i].skeleton);
      assert.equal(far[i].material,near[i].material);
      if(!legacy) {
        assert.notEqual(pair.full.index,pair.coarse.index);
        for(const key of Object.keys(pair.full.attributes)) assert.equal(pair.full.attributes[key],pair.coarse.attributes[key]);
        for(const key of ['uv','skinWeight','skinIndex']) assert(pair.coarse.getAttribute(key));
        if(far[i].name.toLowerCase().startsWith('superhero_')) assert(pair.coarse.getAttribute('fabric'));
      }
    }
    await delay(50);view.draw(camera,720);
    const phase=view.sample()[0];
    camera.position.z=-27; view.draw(camera,720);
    const promoted=view.sample()[0];
    assert.equal(promoted.id,phase.id); assert.equal(promoted.clip,phase.clip);
    if(!reduced) assert.equal(promoted.lod,'full');
    const mixerDelta=promoted.clipTime-phase.clipTime;
    assert(Math.abs(promoted.actionTime-phase.actionTime-mixerDelta)<1e-8);
    if(!reduced) for(let i=0;i<far.length;i++) {
      assert.equal(far[i].geometry,far[i].userData.districtGeometry.full);
      assert.equal(far[i].skeleton,bones[i]);assert.equal(far[i].material,material[i]);
    }
    if(reduced) {
      camera.position.z=12;
      const joints=meshes=>[...new Set(meshes.flatMap(m=>m.skeleton.bones))];
      const passerJoints=joints(far),playerJoints=joints(near);
      assert.deepEqual(passerJoints.map(b=>b.name),playerJoints.map(b=>b.name));
      function samePose(){
        for(const [i,bone] of passerJoints.entries()){
          const player=playerJoints[i];
          assert(bone.position.distanceTo(player.position)<1e-8,bone.name);
          assert(bone.scale.distanceTo(player.scale)<1e-8,bone.name);
          assert(bone.quaternion.toArray().every((v,k)=>Math.abs(v-player.quaternion.toArray()[k])<1e-8),bone.name);
        }
      }
      assert.equal(Boolean(view.sample()[0].direct),direct);
      assert(!view.sample(true)[0].direct);
      const initialBody=view.sample()[0].appearance.body;
      assert.equal(initialBody,look===6n || look===9n?1:0);
      if(direct)styles.add(view.sample()[0].appearance.hair);
      const actor=scene.getObjectByName('district-passer/1');
      const playerRoot=scene.getObjectByName('district-player/2');
      assert.equal(boneCount(playerRoot.children[1]),65);
      assert.equal(boneCount(actor.children[1]),direct?0:65);
      assert.equal(boneCount(actor.children[0]),65);
      if(crowd>=0 && !sources[initialBody]){
        assert(!direct);
        trees[initialBody]=cloneSkeleton(actor);
        sources[initialBody]=trees[initialBody].children[0];
      }
      const key=look+'/'+String(offscreen)+'/'+refresh;
      if(!direct)snapshots.set(key,[]);
      const baseline=snapshots.get(key);
      const draw=view.draw;
      const skeletons=new Set([...far,...near].map(m=>m.skeleton));
      let index=0;
      view.draw=(...args)=>{
        draw(...args);
        scene.updateMatrixWorld(true);
        const state=[...passerJoints,...playerJoints].flatMap(bone=>
          [...bone.position.toArray(),...bone.quaternion.toArray(),...bone.scale.toArray()]);
        for(const mesh of [...far,...near])state.push(...mesh.matrixWorld.elements,...mesh.bindMatrixInverse.elements);
        for(const skeleton of skeletons){
          skeleton.update();
          state.push(...skeleton.boneMatrices);
        }
        for(const player of [false,true]){
          const row=view.sample(player)[0];
          // Async model readiness can take a different number of zero-time draws.
          const start=player?playerBefore:before;
          state.push(row.actionTime,row.clipTime,row.evaluations-start.evaluations);
        }
        if(!direct)baseline.push(state);
        else {
          const ref=baseline[index];
          assert.equal(state.length,ref.length);
          for(let k=0;k<state.length;k++)peakDelta=Math.max(peakDelta,Math.abs(state[k]-ref[k]));
          assert(peakDelta<1e-8,'joint or skinning difference '+peakDelta+' on draw '+index);
          compared++;
        }
        index++;
      };
      const before=view.sample()[0];
      const playerBefore=view.sample(true)[0];
      clock+=16;view.draw(camera,720); // Accumulate a distant idle interval.
      publish(2n,{...row(-2.9,true),tick:2n});
      publish(1n,{...row(-29.9),tick:2n});
      const transitions=[];
      clock+=16;view.draw(camera,720,undefined,(_player,_eligible,_count,_ms,switchMs)=>transitions.push(switchMs));
      assert.equal(transitions.length,2);
      assert(transitions.every(ms=>Number.isFinite(ms) && ms>=0));
      const switched=view.sample()[0];
      assert.equal(switched.clip,'Jog_Fwd_Loop','distant clip switch applied');
      const playerSwitch=view.sample(true)[0];
      assert.equal(playerSwitch.clip,switched.clip);
      assert(Math.abs(switched.clipTime-playerSwitch.clipTime)<1e-8);
      assert(Math.abs(switched.actionTime-playerSwitch.actionTime)<1e-8);
      assert(switched.leg.every((v,i)=>Math.abs(v-playerSwitch.leg[i])<1e-8));
      samePose();
      assert.equal(switched.evaluations-before.evaluations,1,'only the new clip needs a pose');
      const work=[],jogAt=clock-16;
      const gaps=refresh?[80,20,40,16,16,16,16,16]:[84,16,40,16,16,16,16,16];
      for(const ms of gaps) {
        // Two fresh displacements of the same length keep the jog speed constant.
        if(refresh && clock-jogAt===96){
          publish(1n,{...row(-30),tick:3n});
          publish(2n,{...row(-3,true),tick:3n});
        }
        if(refresh && clock-jogAt===156){
          publish(1n,{...row(-29.9),tick:4n});
          publish(2n,{...row(-2.9,true),tick:4n});
        }
        clock+=ms;
        view.draw(camera,720,undefined,(player,eligible,count,ms,_switch,clip,time,body,shared)=>
          work.push({player,eligible,count,ms,clip,time,body,shared}));
        for(const sample of work.slice(-2)){
          if(sample.count){
            const rig=view.sample(Boolean(sample.player))[0];
            assert.equal(sample.clip,rig.clip);
            assert.equal(sample.time,rig.actionTime);
            assert.equal(sample.body,initialBody);
            assert.equal(sample.shared,direct && !sample.player);
          }else assert.equal(sample.time,undefined);
        }
        const expected=(refresh || clock-jogAt<=100)?'Jog_Fwd_Loop':'Idle_Loop';
        assert.equal(view.sample()[0].clip,expected);
        assert.equal(view.sample(true)[0].clip,expected);
      }
      const distant=view.sample()[0];
      const playerDistant=view.sample(true)[0];
      const players=work.filter(r=>r.player),passers=work.filter(r=>!r.player);
      assert(work.every(r=>Number.isFinite(r.ms) && r.ms>=0 && (r.count || r.ms===0)));
      assert.equal(players.length,8);
      assert(players.every(r=>!r.eligible && r.count===1));
      assert(passers.some(r=>r.eligible && !r.count));
      assert.equal(passers.reduce((sum,r)=>sum+r.count,0),distant.evaluations-switched.evaluations);
      assert.deepEqual(distant.feet,distant.sdk && [distant.sdk.x,distant.sdk.y,distant.sdk.z]);
      assert(distant.evaluations-before.evaluations<10,'far mixer evaluations below frame count');
      assert.equal(distant.clip,refresh?'Jog_Fwd_Loop':'Idle_Loop');
      assert.equal(playerDistant.evaluations-playerBefore.evaluations,10,'players remain full frequency');
      const elapsed=distant.clipTime-before.clipTime;
      assert(Math.abs(elapsed-(refresh ? .236 : .252))<1e-8,`far mixer retained elapsed time: ${elapsed}`);
      camera.position.z=-27;
      const nearBefore=view.sample()[0];clock+=16;view.draw(camera,720);
      const nearAfter=view.sample()[0];
      assert.equal(nearAfter.evaluations,nearBefore.evaluations+1,'foreground return evaluates immediately');
      assert(nearAfter.clipTime-nearBefore.clipTime>=.016,'foreground return consumes accumulated and current time');
      camera.position.z=12;
      const evalStart=nearAfter.evaluations;
      assert.equal(nearAfter.clip,refresh?'Jog_Fwd_Loop':'Idle_Loop');
      const offset=refresh?2n:0n;
      // Count actual rotation writes during an immediate switch to walking.
      // Shared bindings should never restore the rest pose between actions.
      const writes=new Map(),restore=[];
      for(const joint of [...passerJoints,...playerJoints]){
        const q=joint.quaternion,write=q.fromArray;
        q.fromArray=function(...args){
          writes.set(this,(writes.get(this)??0)+1);
          return write.apply(this,args);
        };
        restore.push(()=>{delete q.fromArray;});
      }
      publish(2n,{...row(-2.88,true),tick:offset+3n});
      publish(1n,{...row(-29.88),tick:offset+3n});clock+=16;view.draw(camera,720);
      for(const reset of restore)reset();
      assert(writes.size>0 && Math.max(...writes.values())===1,'no intermediate rest pose writes');
      samePose();
      const walkStart=view.sample()[0];
      assert.equal(walkStart.clip,'Walk_Loop');
      publish(2n,{...row(-2.84,true),tick:offset+4n});
      publish(1n,{...row(-29.84),tick:offset+4n});clock+=16;view.draw(camera,720);
      assert.equal(view.sample()[0].clip,'Walk_Loop');
      publish(2n,{...row(-2.82,true),tick:offset+5n});
      publish(1n,{...row(-29.82),tick:offset+5n});clock+=16;view.draw(camera,720);
      const variableSpeed=view.sample()[0];
      const integratedWalk=.016*(1.2+.6)/.979;
      assert.equal(variableSpeed.clip,'Walk_Loop','variable speeds stay within the same clip');
      assert(Math.abs(variableSpeed.actionTime-walkStart.actionTime-integratedWalk)<1e-7,
        `same-clip phase integrates each frame speed: ${variableSpeed.actionTime-walkStart.actionTime}`);
      assert.equal(variableSpeed.evaluations-evalStart,3,'speed changes re-evaluate the far passer');
      // The player has the same clip and speed history, with every pose evaluated.
      clock+=19;view.draw(camera,720);
      assert.equal(view.sample()[0].evaluations,variableSpeed.evaluations);
      publish(1n,{...row(-29.78),tick:offset+6n});
      publish(2n,{...row(-2.78,true),tick:offset+6n});
      clock+=27;view.draw(camera,720);
      const resumed=view.sample()[0],witness=view.sample(true)[0];
      assert.equal(resumed.clip,'Walk_Loop');
      assert.equal(witness.clip,resumed.clip);
      assert(Math.abs(resumed.actionTime-witness.actionTime)<1e-8);
      assert(Math.abs(resumed.clipTime-witness.clipTime)<1e-8);
      assert(resumed.leg.every((v,i)=>Math.abs(v-witness.leg[i])<1e-8));
      samePose();
      assert.equal(resumed.evaluations-variableSpeed.evaluations,1,'one pose for two same-clip speeds');
      camera.position.set(0,0,-10);camera.rotation.set(0,0,0);camera.updateMatrixWorld();
      clock+=16;view.draw(camera,720);
      const turnStart=view.sample()[0];
      camera.rotation.y=Math.PI;
      for(let i=0;i<8;i++) {clock+=16;view.draw(camera,720);}
      const turned=view.sample()[0];
      if(offscreen) assert(turned.evaluations-turnStart.evaluations<8,'offscreen passer uses capped cadence while hidden');
      else assert.equal(turned.evaluations-turnStart.evaluations,8,'control evaluates every hidden pose');
      camera.rotation.y=0;clock+=16;view.draw(camera,720);
      const reentry=view.sample()[0];
      assert.equal(reentry.evaluations,turned.evaluations+1,'first visible frame evaluates accumulated pose');
      assert(reentry.clipTime>turned.clipTime,'re-entry consumes accumulated hidden elapsed time');
      camera.position.set(-13.6,0,-10);clock+=16;view.draw(camera,720);
      const edge=view.sample()[0];
      assert.equal(edge.evaluations,reentry.evaluations+1,'conservative silhouette bound keeps a figure at the view edge active');
      view.draw=draw;
      assert.equal(index,baseline.length);
      cadenceSample={farFrames:10,farEvaluations:distant.evaluations-before.evaluations,
        farMixerMs:elapsed,playerFrames:10,playerEvaluations:playerDistant.evaluations-playerBefore.evaluations,
        returnEvaluations:nearAfter.evaluations-nearBefore.evaluations,clip:distant.clip,
        variableSpeedEvalDelta:variableSpeed.evaluations-evalStart,integratedWalk,
        walkPhase:variableSpeed.actionTime-walkStart.actionTime,
        offscreen,hiddenEvaluations:turned.evaluations-turnStart.evaluations,
        reentryEvaluations:reentry.evaluations-turned.evaluations,edgeEvaluationDelta:edge.evaluations-reentry.evaluations,
        reentryLeg:reentry.leg};
    }
    publish(1n);publish(1n,row(-30));
    await until(()=>actorRoots().length===2);
    const fresh=meshes(scene.getObjectByName('district-passer/1'));
    assert.notEqual(fresh[0],far[0]);assert.notEqual(fresh[0].skeleton,bones[0]);
    assert.equal(fresh[0].userData.districtGeometry.full,far[0].userData.districtGeometry.full);
    abort.abort();assert.equal(actorRoots().length,0);assert.equal(publish,undefined);
    assert.deepEqual(errors,[]);
    return cadenceSample;
  }
  await run(false);
  const control=await run(false,true);
  const culled=await run(false,true,true);
  assert(control.reentryLeg.every((v,i)=>Math.abs(v-culled.reentryLeg[i])<1e-8),
    'offscreen return matches the same-camera full-cadence skeleton pose');
  const moving=await run(false,true,false,false,true);
  const movingCulled=await run(false,true,true,false,true);
  assert(moving.reentryLeg.every((v,i)=>Math.abs(v-movingCulled.reentryLeg[i])<1e-8));
  assert.equal(movingCulled.farEvaluations,4);
  assert.equal(culled.farEvaluations,5);
  for(const refresh of [false,true])for(const offscreen of [false,true])
    await run(false,true,offscreen,false,refresh,true);
  for(const look of [6n,9n,3n,4n])for(const direct of [false,true])
    await run(true,true,true,false,true,direct,look);
  assert.equal(styles.size,catalogue.hair.length);
  if(crowd>=0)await timeCrowd(process.argv[crowd+1],Number(process.argv[crowd+2]));
  assert(compared>0);
  console.log('Joint and skinning comparison',compared,'draws, peak error',peakDelta);
  const sidecars=[...reads].filter(([key])=>key.startsWith('district/lod/'));
  assert.equal(sidecars.length,2);assert(sidecars.every(([,count])=>count===9));
  await run(true);
  await run(true,false,false,true);
  for(const [key,count] of sidecars) assert.equal(reads.get(key),count);
  console.log('Two cloned rigs, cadence replay '+JSON.stringify({...movingCulled,expired:culled})+', foreground return and legacy fallback passed.');
}
