// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {withReplayBrowser} from './recovery-browser.mjs';

// Follow the rendered root so translations do not dominate limb motion.
async function districtTrial({T,content,stop,draw,ground,links,lit,eye,light,sun,renderer,sampleMask,second,calibrate}){
  const {installDistrictWalkers,packMunicipalShadows}=await import('/route/district-walkers.js');
  const {appearance}=await import('/route/passer-scope.js');
  const scene=new T.Scene(),errors=[],rows=[];
  scene.overrideMaterial=new T.MeshBasicMaterial({side:T.DoubleSide});
  let publish,now=0;
  const district=installDistrictWalkers({onDistrictWalker:f=>publish=f},content,scene,
    stop.signal,e=>errors.push(e),false,true,()=>now,undefined,false);
  // Choose detail and caster membership from a near perspective view.
  const viewer=new T.PerspectiveCamera(64,1,.05,60);
  const seen=new Set(),offset=eye.position.clone();
  for(const look of [0n,1n,2n,3n,4n,5n,6n,8n,11n,14n]){
    const {body,hair}=appearance(look);
    const key=body+'/'+hair;
    if(seen.has(key))throw Error('Repeated silhouette '+key);
    seen.add(key);
    for(const [speed,frames,yaw] of [[.979,40,0],[3.975,24,Math.PI/2]]){
      const rotation=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),yaw+Math.PI);
      const send=tick=>{
        const translation=new T.Vector3(Math.sin(yaw),0,Math.cos(yaw)).multiplyScalar(tick*speed/30);
        publish(1n,{look,player:true,regional:true,tick:BigInt(tick),pose:{translation,rotation}});
      };
      send(0);
      for(let tries=0;!district.hasActor(1n);tries++){
        if(errors.length || tries>=1000)throw Error(errors.join() || 'Missing district actor');
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      const root=scene.getObjectByName('district-player/1');
      if(!root.getObjectsByProperty('isSkinnedMesh',true).some(m=>m.geometry.getAttribute('fabric')))
        throw Error('Missing dressed district mesh');
      const sums={base:0,fitted:0,selected:0,baseDelta:0,fittedDelta:0,selectedDelta:0,changes:0};
      let previous;
      for(let tick=1;tick<=frames*2;tick++){
        now+=1000/30;
        send(tick);
        viewer.position.copy(root.position).add(new T.Vector3(0,1,1.8));
        viewer.lookAt(root.position.x,.9,root.position.z);
        district.draw(viewer,1080);
        eye.position.copy(offset).add(root.position);
        if(tick<frames)continue;
        const pose=district.deckSun(viewer);
        if(pose?.length!==120)throw Error('Missing district pose');
        const mesh=draw(scene);
        if(calibrate && body===1 && hair===2 && speed<2 && tick<frames*2 && tick%5===0)
          second.push(sampleMask(pose,mesh));
        links.value.fill(0);
        links.value.set(pose);
        const base=draw(ground);
        packMunicipalShadows(links.value,pose);
        const fitted=draw(ground);
        district.municipalSun(viewer,links.value);
        const selected=draw(ground);
        if(!body && !selected.every((v,k)=>v===fitted[k]))throw Error('First body drift');
        const ref=new Int8Array(lit.length/4),old=new Int8Array(ref.length),current=new Int8Array(ref.length);
        const active=new Int8Array(ref.length);
        let hit=0,union=0,fittedHit=0,fittedUnion=0,selectedHit=0,selectedUnion=0;
        for(let i=0;i<ref.length;i++){
          const k=4*i;
          ref[i]=mesh[k]>127;
          old[i]=base[k]*2<lit[k];
          current[i]=fitted[k]*2<lit[k];
          active[i]=selected[k]*2<lit[k];
          if(!previous)continue;
          selectedHit+=ref[i]&active[i];selectedUnion+=ref[i]|active[i];
          hit+=ref[i]&old[i];union+=ref[i]|old[i];
          fittedHit+=ref[i]&current[i];fittedUnion+=ref[i]|current[i];
          const delta=ref[i]-previous.ref[i];
          sums.selectedDelta+=Math.abs(active[i]-previous.active[i]-delta);
          sums.changes+=Math.abs(delta);
          sums.baseDelta+=Math.abs(old[i]-previous.old[i]-delta);
          sums.fittedDelta+=Math.abs(current[i]-previous.current[i]-delta);
        }
        if(previous){
          if(hit<1000 || fittedHit<1000)throw Error('Sparse district masks');
          sums.selected+=selectedHit/selectedUnion;
          sums.base+=hit/union;
          sums.fitted+=fittedHit/fittedUnion;
        }
        previous={ref,old,current,active};
      }
      const sample=district.sample(true)[0];
      if(sample.clip!==(speed<2?'Walk_Loop':'Jog_Fwd_Loop') || sample.lod!=='full')
        throw Error('Unexpected motion or detail level '+sample.clip+' '+sample.lod);
      rows.push({body,hair,speed,frames,selected:sums.selected/frames,selectedDelta:sums.selectedDelta/sums.changes,base:sums.base/frames,fitted:sums.fitted/frames,
        changes:sums.changes,baseDelta:sums.baseDelta/sums.changes,fittedDelta:sums.fittedDelta/sums.changes});
      publish(1n,undefined);
      if(district.deckSun(viewer))throw Error('Stale district pose');
      eye.position.copy(offset);
    }
  }
  // Cross in depth, then remove the closer actor and finally the survivor.
  const place=(tick,z)=>{
    for(const [id,look,depth] of [[1n,0n,z],[2n,8n,-z]])
      publish(id,{look,player:true,regional:true,tick,pose:{translation:new T.Vector3(0,0,depth)}});
  };
  place(0n,.3);
  for(let tries=0;!district.hasActor(1n) || !district.hasActor(2n);tries++){
    if(errors.length || tries>=1000)throw Error(errors.join() || 'Missing pair');
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  viewer.position.set(0,1,2);
  viewer.lookAt(0,.9,0);
  const checkPair=(a,b)=>{
    now+=100;
    district.draw(viewer,1080);
    district.municipalSun(viewer,links.value);
    for(const [i,radius] of [a,b].entries()){
      const row=links.value.subarray(120*i,120*(i+1));
      if(radius===0?row.some(Boolean):Math.abs(row[3]-radius)>1e-6)
        throw Error('Wrong shadow profile after rank change');
    }
  };
  checkPair(.115,.125);
  place(6n,-.3);
  checkPair(.115,.125); // Retain the previous texture rows across rank changes.
  publish(2n,undefined);
  checkPair(.115,0);
  publish(1n,undefined);
  checkPair(0,0);
  // Move the receiver window past a stationary dressed actor. The route
  // group and the light have different axes and the local eye stays fixed.
  scene.rotation.y=.72;
  scene.position.set(1,0,-1);
  scene.scale.set(.97,1,.97);
  scene.updateMatrixWorld(true);
  const admit=async(id,look,translation)=>{
    publish(id,{look,player:true,regional:true,tick:1n,pose:{translation}});
    for(let i=0;!district.hasActor(id);i++){
      if(errors.length || i>=1000)throw Error(errors.join() || 'Missing pan actor');
      await new Promise(resolve=>setTimeout(resolve,10));
    }
  };
  await admit(1n,8n,new T.Vector3());
  district.draw(viewer,1080);
  const windowEye=new T.OrthographicCamera(-.9,.9,.9,-.9,.01,8);
  const axis=light.position.clone().setY(0).normalize().negate();
  windowEye.up.set(-axis.z,0,axis.x);
  const move=d=>{
    const target=scene.position.clone().addScaledVector(axis,d);
    windowEye.position.copy(target).y=4;
    windowEye.lookAt(target);
  };
  move(0);
  district.municipalSun(viewer,links.value,windowEye);
  const forced=links.value.slice();
  if(!forced[3])throw Error('Missing pan reference');
  const pan=[];
  function compareView(view,d){
    links.value.set(forced);
    const reference=draw(ground,view);
    district.municipalSun(viewer,links.value,view);
    const visible=links.value[3]>0;
    const before=draw(ground,view);
    district.municipalSun(viewer,links.value,view,light.position);
    const after=draw(ground,view);
    if(!reference.every((value,i)=>value===after[i]))throw Error('Pan mismatch '+d);
    let recovered=0;
    for(let i=0;i<reference.length;i+=4)if(before[i]-after[i]>=2)recovered++;
    pan.push({projection:view.type,d,visible,recovered});
  }
  for(const d of [1.5,1.9,2.1,2.14,2.16,2.2,2.25,2.3,2.4,2.6,3]){
    move(d);
    compareView(windowEye,d);
  }
  const streetEye=new T.PerspectiveCamera(64,1,.05,30);
  streetEye.position.copy(scene.position).addScaledVector(axis,1.26).addScaledVector(windowEye.up,3.8);
  streetEye.position.y=1.65;
  for(const degrees of [25,30,31,31.75,32,32.25,32.5,33,35]){
    const target=streetEye.position.clone().sub(windowEye.up)
      .addScaledVector(axis,Math.tan(T.MathUtils.degToRad(degrees)));
    streetEye.lookAt(target);
    compareView(streetEye,degrees);
  }
  for(const d of [-3,11]){
    move(d);
    district.municipalSun(viewer,links.value,windowEye,light.position);
    if(links.value.some(Boolean))throw Error('Unreachable shadow '+d);
  }
  move(2.2);
  // Two visible body-0 actors must displace the nearer offscreen body 1.
  for(const id of [2n,3n]){
    const target=scene.position.clone().addScaledVector(axis,id===2n?2.45:2.85);
    await admit(id,0n,scene.worldToLocal(target));
  }
  district.draw(viewer,1080);
  district.municipalSun(viewer,links.value,windowEye,light.position);
  if(![3,123].every(i=>Math.abs(links.value[i]-.115)<1e-6))throw Error('Visible caster displaced');
  for(const id of [1n,2n,3n])publish(id,undefined);
  // Render the same sixteen dressed poses independently through the uniform
  // shader, then compare their per-pixel minimum against one textured draw.
  const {streetJoints}=await import('/route/sun-capsules.mjs');
  const batch=streetJoints(renderer),wide=new T.OrthographicCamera(-5,5,5,-5,.01,20);
  wide.position.set(0,8,0);wide.up.set(0,0,-1);wide.lookAt(0,0,0);
  scene.position.set(0,0,0);scene.rotation.y=0;scene.scale.setScalar(1);
  scene.updateMatrixWorld(true);
  for(let i=0;i<16;i++)
    await admit(BigInt(i+1),BigInt(i),new T.Vector3((i%4-1.5)*2,0,((i>>2)-1.5)*2));
  district.draw(viewer,1080);
  const update=()=>batch.update(district.municipalSun(viewer,batch.data,wide,light.position));
  update();
  if(batch.count.value!==16)throw Error('Missing municipal crowd');
  const original=ground.children.find(m=>m.isMesh),control=original.material;
  const material=new T.MeshLambertMaterial();
  sun.install(material,batch);
  links.value.fill(0);
  const clear=draw(ground,wide),reference=clear.slice(),remaining=clear.slice(),areas=[];
  const departure=scene.getObjectByName('district-player/1').position;
  for(let i=0;i<16;i++){
    links.value.set(batch.data.subarray(120*i,120*(i+1)));
    const single=draw(ground,wide);
    const removed=Math.hypot(links.value[0]-departure.x,links.value[2]-departure.z)<.5;
    let dark=0;
    for(let k=0;k<single.length;k++){
      reference[k]=Math.min(reference[k],single[k]);
      if(!removed)remaining[k]=Math.min(remaining[k],single[k]);
      if(k%4===0 && clear[k]-single[k]>2)dark++;
    }
    areas.push(dark);
  }
  original.material=material;
  const group=draw(ground,wide),version=batch.map.value.version;
  update();
  if(batch.map.value.version!==version)throw Error('Redundant crowd upload');
  let mismatch=0;
  for(let k=0;k<group.length;k++)if(group[k]!==reference[k])mismatch++;
  batch.update(2);
  const pair=draw(ground,wide);
  const recovered=group.reduce((n,v,k)=>n+Number(k%4===0 && pair[k]-v>2),0);
  publish(1n,undefined);
  update();
  if(batch.count.value!==15 || remaining.every((v,k)=>v===reference[k]) ||
    !draw(ground,wide).every((v,k)=>v===remaining[k]))throw Error('Stale crowd member');
  for(let id=2n;id<=16n;id++)publish(id,undefined);
  update();
  if(batch.count.value || !draw(ground,wide).every((v,k)=>v===clear[k]))throw Error('Stale crowd shadow');
  let released=0;
  batch.map.value.addEventListener('dispose',()=>released++);
  batch.dispose();material.dispose();original.material=control;
  const crowd={areas,mismatch,recovered,released};
  scene.overrideMaterial.dispose();
  if(errors.length)throw Error(errors.join());
  return {rows,pan,crowd};
}

async function measure(pin,calibrate,district){
  const imports=document.createElement('script');
  imports.type='importmap';
  imports.textContent=JSON.stringify({imports:{three:'/three/build/three.module.js',
    'three/addons/':'/three/examples/jsm/','@dimforge/rapier3d-compat':'/rapier/rapier.es.js'}});
  document.head.append(imports);
  const T=await import('three');
  const {openContent}=await import('/route/content.js');
  const {localWalker,packMunicipalShadows}=await import('/route/district-walkers.js');
  const {cycle}=await import('/route/passer-scope.js');
  const {cityPassySun}=await import('/route/passy-weather.js');
  const stop=new AbortController(),content=await openContent(location.origin+'/',pin,stop.signal);
  const actor=new T.Scene(),ground=new T.Scene(),feet=new T.Vector3();
  const walker=await localWalker(content,actor,stop.signal,msg=>{throw Error(msg);});
  const body=actor.getObjectByName('island-local-walker');
  const skins=body.getObjectsByProperty('isSkinnedMesh',true);
  if(!skins.some(m=>m.material.userData.districtTone!==undefined))throw Error('Missing outfit');
  actor.overrideMaterial=new T.MeshBasicMaterial({side:T.DoubleSide});
  const follow=new T.PerspectiveCamera(),eye=new T.OrthographicCamera(-1.6,1.6,1.6,-1.6,.01,12);
  follow.position.set(0,1,3);
  const light=new T.DirectionalLight(0xffffff,Math.PI);
  light.position.set(-5,8,3).normalize();
  eye.position.set(0,.9,0).addScaledVector(light.position,5);
  eye.lookAt(0,.9,0);
  const size=320,renderer=new T.WebGLRenderer(),gl=renderer.getContext();
  renderer.outputColorSpace=T.LinearSRGBColorSpace;
  renderer.setSize(size,size);
  const sun=cityPassySun(renderer,light.position),links={value:new Float32Array(240)};
  const mat=new T.MeshLambertMaterial();
  sun.install(mat,links);
  const plane=new T.PlaneGeometry(20,20).rotateX(-Math.PI/2);
  ground.add(light,new T.Mesh(plane,mat));
  function draw(scene,view=eye){
    renderer.render(scene,view);
    const pixels=new Uint8Array(size*size*4);
    gl.readPixels(0,0,size,size,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    if(gl.getError()!==gl.NO_ERROR || scene===ground && renderer.info.render.calls!==1)
      throw Error('Walker shadow draw');
    return pixels;
  }
  const lit=draw(ground);
  if(lit[0]<180)throw Error('Unlit reference');
  function sampleMask(pose,mesh){
    const joints=[],pixels=[];
    for(let j=0;j<15;j++){
      const a=new T.Vector3().fromArray(pose,j*8).project(eye);
      const b=new T.Vector3().fromArray(pose,j*8+4).project(eye);
      joints.push([a.x*160,a.y*160,b.x*160,b.y*160]);
    }
    for(let k=0;k<mesh.length;k+=4)if(mesh[k]>127)pixels.push(k/4);
    return {joints,pixels,radii:Array.from({length:9},(_,i)=>pose[i*8+3]*100)};
  }
  const rows=[],samples=[],second=[];
  let now=0;
  for(const [speed,heading] of [[1,0],[1,1.57],[4,0],[4,1.57]]){
    walker.draw(false,feet,0,follow,now);
    const stride=cycle(speed)/8;
    const step=new T.Vector3(Math.sin(heading)*stride,0,Math.cos(heading)*stride);
    for(let i=0;i<16;i++){
      walker.step(feet,step,stride/speed);
      const pose=walker.draw(true,feet,0,follow,now+=1000*stride/speed);
      if(i<8)continue;
      const mesh=draw(actor);
      const compare=sample=>{
        links.value.set(sample);
        const shade=draw(ground);
        let hit=0,miss=0,extra=0;
        for(let k=0;k<lit.length;k+=4){
          const a=mesh[k]>127,b=shade[k]*2<lit[k];
          if(a && b)hit++;
          else if(a)miss++;
          else if(b)extra++;
        }
        return {hit,miss,extra,iou:hit/(hit+miss+extra)};
      };
      if(calibrate && !heading && speed===1){
        samples.push(sampleMask(pose,mesh));
      }
      const original=pose.slice(),base=compare(pose);
      packMunicipalShadows(links.value,new Float32Array([...pose,...pose]));
      if(!links.value.subarray(120).every((v,k)=>v===links.value[k]))throw Error('Second row differs');
      packMunicipalShadows(links.value,pose);
      if(links.value.subarray(120).some(Boolean))throw Error('Stale second row');
      const fitted=compare(links.value);
      if(!pose.every((v,k)=>v===original[k]))throw Error('Mutated physical links');
      rows.push({speed,heading,phase:i-8,clip:body.userData.clip,base,fitted});
    }
  }
  packMunicipalShadows(links.value,null);
  if(!draw(ground).every((v,i)=>v===lit[i]))throw Error('Stale shadow');
  const catalogue=district && await district({T,content,stop,draw,ground,links,lit,eye,light,sun,renderer,sampleMask,second,calibrate});
  stop.abort();sun.dispose();mat.dispose();plane.dispose();actor.overrideMaterial.dispose();renderer.dispose();
  return {rows,samples,second,catalogue};
}

// Orthographic calibration uses one centimetre per pixel. Only the first
// heading of the walk is available to the search, never the validation rows.
function fit(samples,extend){
  const base=samples[0].radii;
  const frames=samples.map(({joints,pixels})=>{
    const ref=new Uint8Array(320*320);
    for(const i of pixels)ref[i]=1;
    const distances=joints.map(([x,y,u,v],j)=>{
      const scale=extend && j===2?2:1,dx=(u-x)*scale,dy=(v-y)*scale;
      const d=new Float32Array(ref.length);
      for(let i=0;i<ref.length;i++){
        const a=i%320-159.5-x,b=Math.floor(i/320)-159.5-y;
        const t=Math.min(1,Math.max(0,(a*dx+b*dy)/Math.max(1e-8,dx*dx+dy*dy)));
        d[i]=Math.hypot(a-t*dx,b-t*dy);
      }
      return d;
    });
    return {ref,distances,count:pixels.length};
  });
  function score(radii){
    let total=0;
    for(const {ref,distances,count} of frames){
      const mask=new Uint8Array(ref.length);
      let hit=0,union=count;
      for(const [j,d] of distances.entries()){
        const radius=radii[j>=9?j-6:j];
        for(let i=0;i<ref.length;i++)if(d[i]<radius && !mask[i]){
          mask[i]=1;
          if(ref[i])hit++;
          else union++;
        }
      }
      total+=hit/union;
    }
    return total/frames.length;
  }
  const scales=[.9,.95,1,1.05,1.1].map(s=>score(base.map(r=>r*s)));
  let radii=base.slice(),best=score(radii);
  for(let pass=0;pass<2;pass++)for(let j=0;j<9;j++){
    for(let k=Math.ceil(base[j]*2)-6;k<=base[j]*2+6;k++){
      const trial=radii.slice();
      trial[j]=k*.5;
      const value=score(trial);
      if(value>best){best=value;radii=trial;}
    }
  }
  return {extend,scales,best,radii};
}

const calibrate=process.argv.includes('--fit');
const trial=process.argv.includes('--district')?districtTrial.toString():'null';
const {rows,samples,second,catalogue:result}=await withReplayBrowser(process.argv[2],(tab,pin)=>
  tab.evaluate('('+measure.toString()+')('+JSON.stringify(pin)+','+calibrate+','+trial+')'));
assert.equal(rows.length,32);
if(calibrate){
  assert.equal(samples.length,8);
  console.log(JSON.stringify([fit(samples,false),fit(samples,true)]));
}
const mean=(group,key)=>group.reduce((sum,row)=>sum+row[key].iou,0)/group.length;
for(const row of rows){
  assert.equal(row.clip,row.speed===1?'Walk_Loop':'Jog_Fwd_Loop');
  assert.ok(row.base.hit>1000 && row.fitted.hit>1000);
}
for(let i=0;i<32;i+=8){
  const group=rows.slice(i,i+8);
  assert.ok(new Set(group.map(row=>row.base.hit)).size>4);
  console.log({speed:group[0].speed,heading:group[0].heading,base:mean(group,'base'),fitted:mean(group,'fitted')});
}
const held=rows.slice(8),base=mean(held,'base'),fitted=mean(held,'fitted');
console.log({base,fitted,reduction:(fitted-base)/(1-base),regressions:held.filter(r=>r.base.iou>r.fitted.iou)});
assert.ok(1-fitted<.9*(1-base));
if(result){
  const {rows:catalogue,pan,crowd}=result;
  console.log('Crowd',JSON.stringify(crowd));
  assert.equal(crowd.mismatch,0);
  assert.equal(crowd.released,1);
  assert.ok(crowd.areas.every(n=>n>100) && crowd.recovered>1400);
  console.log('Pan',JSON.stringify(pan));
  for(const projection of ['PerspectiveCamera','OrthographicCamera']){
    const frames=pan.filter(r=>r.projection===projection);
    assert.ok(frames[0].visible && !frames.at(-1).visible);
    assert.ok(frames.some(r=>!r.visible && r.recovered>0));
  }
  assert.ok(pan.some(r=>r.recovered>100));
  assert.equal(catalogue.length,20);
  if(calibrate){
    assert.equal(second.length,8);
    console.log(JSON.stringify([fit(second,false),fit(second,true)]));
  }
  const average=(group,key)=>group.reduce((sum,row)=>sum+row[key],0)/group.length;
  console.log(JSON.stringify(catalogue));
  const validation=catalogue.filter(r=>r.body===1 && !(r.hair===2 && r.speed<2));
  assert.equal(validation.length,9);
  const score=key=>average(validation,key);
  console.log({universal:score('fitted'),selected:score('selected'),
    universalError:score('fittedDelta'),selectedError:score('selectedDelta')});
  assert.ok(score('selected')>score('fitted') && score('selectedDelta')<score('fittedDelta'));
  for(const body of [0,1]){
    const group=catalogue.filter(row=>row.body===body);
    assert.equal(group.length,10);
    assert.ok(group.every(r=>r.changes>1000));
    assert.ok(average(group,'base')<average(group,'fitted'));
    assert.ok(average(group,'baseDelta')>=average(group,'fittedDelta'));
    console.log({body,base:average(group,'base'),fitted:average(group,'fitted'),
      baseDelta:average(group,'baseDelta'),fittedDelta:average(group,'fittedDelta')});
  }
}
