// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';

// Injected into the isolated page by the resize trial. Survey every draw
// with the production selector and frustum. Replay every adaptive switch.
function travel({T,r,camera,motion,levels,controls,start,end,forward,ids,submitted,differences}){
  const {mesh,width,height,draw}=motion;
  const cost=levels.map(l=>l.geometry.index.count/3);
  const names=Object.keys(controls);
  const timeline=[{index:0,phase:'start'}];
  for(const back of [false,true]){
    for(let i=1;i<=20;i++)timeline.push({index:back?20-i:i,phase:i===1?'drop':'move'});
    // Sample a nominal half second at 30 Hz before the full-size stop.
    for(let i=1;i<=15;i++)timeline.push({index:back?0:20,phase:i===15?'stop':'wait'});
  }
  const same=(a,b)=>a.length===b.length && a.every((v,i)=>v===b[i]);
  function survey(adjust,full=false){
    const eye=camera.clone(),to=new T.Vector3(...end);
    const frames=[];
    for(const {index,phase} of timeline){
      const scale=full || (adjust && (phase==='start' || phase==='stop'))?1:.65;
      const viewport={getCurrentViewport:v=>v.set(0,0,width*scale,height*scale)};
      eye.position.fromArray(start).lerp(to,index/20);
      const target=eye.position.clone().add(forward);
      eye.lookAt(target);
      eye.updateMatrixWorld();
      const row={index,phase,scale,position:eye.position.toArray(),target:target.toArray()};
      for(const [name,batch] of Object.entries(controls)){
        if(full && name!=='ordinary')continue;
        batch.matrixWorld.copy(mesh.matrixWorld);
        const view=name==='fresh'?eye.clone():eye;
        batch.onBeforeRender(viewport,null,view,batch.geometry,batch.material);
        const profile=ids(batch),seen=submitted(batch),last=frames.at(-1)?.[name];
        let triangles=0,common=0,switches=0;
        for(const i of seen){
          triangles+=cost[profile[i]];
          if(!last?.seen.has(i))continue;
          common++;
          if(profile[i]!==last.profile[i])switches++;
        }
        row[name]={profile,seen,triangles,common,switches,visible:seen.size,
          entered:last?seen.size-common:0,exited:last?last.seen.size-common:0};
      }
      if(adjust && phase==='stop')for(const name of ['recover','refresh','stepRefresh']){
        if(!same(row[name].profile,row.fresh.profile))throw Error('Stale '+name+' after stop');
      }
      frames.push(row);
    }
    return frames;
  }
  const constant=survey(false),full=survey(false,true),adaptive=survey(true);
  // Both ordinary controls advance even when their grid is absent.
  const reference=new Map([[1,full],[.65,constant]]);
  let reduced=0;
  for(const [i,row] of adaptive.entries()){
    const ref=reference.get(row.scale)?.[i].ordinary;
    if(!ref)throw Error('Missing reference at scale '+row.scale);
    if(!same(row.pose.profile,ref.profile) || !same([...row.pose.seen],[...ref.seen]))
      throw Error('Pose history lost a fixed-grid choice at '+i);
    // At 1.15 per draw a full-size reading reaches 65% on draw four.
    // Until then it may keep finer geometry, even outside the frustum.
    reduced=row.scale===1?0:reduced+1;
    if(row.poseStep.profile.some((id,j)=>id>ref.profile[j]))
      throw Error('Stepping delayed a refinement at '+i);
    if((!reduced || reduced>=4) && !same(row.poseStep.profile,ref.profile))
      throw Error('Stepped pose did not converge at '+i);
  }
  // Replay only main-view geometry. Keep the mirror at profile 1 and
  // leave the shadow callback untouched. Never reseed a history here.
  let chosen,main,mirror,secondary;
  mesh.onBeforeRender=function(renderer,scene,view,...rest){
    const direct=view===camera,target=renderer.getRenderTarget();
    if(!direct)secondary??=view;
    if(direct?target || main:view!==secondary || mirror || target?.width!==640 || target?.height!==360)
      throw Error('Unexpected replay camera');
    for(let i=0;i<this.instanceCount;i++){
      const id=direct?chosen[i]:1;
      if(id!==this.getGeometryIdAt(i))this.setGeometryIdAt(i,id);
    }
    T.BatchedMesh.prototype.onBeforeRender.call(this,renderer,scene,view,...rest);
    if(direct)main=submitted(this);
    else mirror=submitted(this);
  };
  const images=[];
  for(const [i,row] of adaptive.entries()){
    if(!names.some(name=>row[name].switches))continue;
    const previous=adaptive[i-1];
    const w=width*row.scale,h=height*row.scale,cache=new Map();
    r.setPixelRatio(row.scale);
    let fixed,calls;
    function read(profile,expected){
      const key=profile.join(',');
      if(!cache.has(key)){
        main=mirror=null;
        chosen=profile;
        const bytes=new Uint8Array(4*w*h);
        const stats=draw('travel',row.position,row.target,bytes,w,h);
        fixed??=mirror;
        calls??=stats.main.calls;
        if(!mirror || mirror.size!==stats.mirror.ranges || !same([...mirror],[...fixed]) ||
           stats.mirror.profiles!==mirror.size*cost[1] || !main || main.size!==stats.main.ranges ||
           stats.main.calls!==calls || stats.main.profiles!==[...main].reduce((n,j)=>n+cost[profile[j]],0))
          throw Error('Replay submission mismatch at '+i);
        cache.set(key,{bytes,seen:main});
      }
      const {bytes,seen}=cache.get(key);
      if(expected && (expected.size!==seen.size || [...seen].some(j=>!expected.has(j))))
        throw Error('Survey and replay disagree at '+i);
      return bytes;
    }
    const fine=read(row.fresh.profile.map(()=>0)),sample={i,phase:row.phase,scale:row.scale};
    for(const name of names){
      const {profile,seen,switches}=row[name],last=previous[name];
      const current=read(profile,seen);
      const held=profile.map((id,j)=>seen.has(j) && last.seen.has(j)?last.profile[j]:id);
      if(held.filter((id,j)=>id!==profile[j]).length!==switches)throw Error('Wrong replay count');
      sample[name]={error:differences(current,fine),replacement:differences(current,read(held,seen))};
    }
    images.push({...sample,draws:cache.size,calls});
  }
  for(const frames of [constant,adaptive])for(const row of frames)for(const name of names){
    delete row[name].profile;
    delete row[name].seen;
  }
  return {names,constant,adaptive,images};
}

export async function measureTravel(tab,trial,args){
  const report=await tab.evaluate('('+trial+')(...'+JSON.stringify(args)+',('+travel+'))');
  const {constant,adaptive,names,images}=report;
  assert.equal(constant.length,71);
  assert.equal(adaptive.length,71);
  const expected=adaptive.flatMap((row,i)=>names.some(name=>row[name].switches)?[i]:[]);
  assert.deepEqual(images.map(s=>s.i),expected);
  // Include all delayed releases. Neither a first-draw hold nor moving
  // a release to the next draw can satisfy this check by itself.
  const moving=adaptive.filter(row=>row.phase==='drop' || row.phase==='move');
  assert.equal(moving.length,40);
  const peak=name=>Math.max(...moving.map(row=>row[name].switches));
  assert(peak('step')<peak('ordinary'));
  assert(peak('stepRefresh')<peak('recover'));
  assert(peak('poseStep')<peak('pose'));
  for(const row of moving)if(row.phase==='drop'){
    assert(row.ordinary.triangles<row.step.triangles);
    assert(row.step.triangles<row.hold.triangles);
  }
  for(const [i,row] of adaptive.entries()){
    assert.equal(constant[i].scale,.65);
    assert.deepEqual(row.position,constant[i].position);
    for(const name of names){
      if(row.phase==='wait')assert.equal(row[name].switches,0);
      if(row.phase==='stop' && ['refresh','recover','stepRefresh'].includes(name))
        assert.equal(row[name].triangles,row.fresh.triangles);
      if(i)assert.equal(row[name].common+row[name].exited,adaptive[i-1][name].visible);
      if(!['ordinary','wide','fresh'].includes(name))assert.deepEqual(constant[i][name],constant[i].ordinary);
    }
  }
  for(const sample of images){
    const row=adaptive[sample.i];
    for(const name of names)if(!row[name].switches)assert.equal(sample[name].replacement.peak,0);
    console.log(args[0],sample.i,sample.phase,sample.draws);
  }
  return report;
}

// Use the actual display path. Repeat the selector after culling to
// detect a second step in a single draw without changing the pose.
async function profileSequence(eye,aim){
  const T=await import('three');
  const {r,camera,scene}=window.passes,gl=r.getContext();
  const mesh=scene.getObjectByName('Viaduct columns');
  const water=scene.getObjectsByProperty('isMesh',true).find(m=>m.material.userData.seine).material.userData.seine;
  const target=new T.Vector3(0,0,-1).applyQuaternion(new T.Quaternion(...aim)).add(new T.Vector3(...eye));
  const fine=document.querySelector('#fine-detail');
  routeAudit.freezeWalkers(true);
  routeAudit.setView(eye,target.toArray());
  const output=[],beforeShrink={},saved=mesh.onBeforeRender,shadow=mesh.onBeforeShadow;
  const ids=()=>Array.from({length:mesh.instanceCount},(_,i)=>mesh.getGeometryIdAt(i)).join('');
  const pixels=new Uint8Array(4*gl.drawingBufferWidth*gl.drawingBufferHeight);
  const reading=async()=>{
    gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    const digest=await crypto.subtle.digest('SHA-256',pixels);
    return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
  };
  let row;
  mesh.onBeforeShadow=function(...args){
    shadow.apply(this,args);
    if(row)row.shadow=ids();
  };
  mesh.onBeforeRender=function(renderer,scene,view,...rest){
    saved.call(this,renderer,scene,view,...rest);
    if(!row)return;
    const {z:w,w:h}=renderer.getCurrentViewport(new T.Vector4());
    const grid=[w,h],levels=ids();
    if(view!==camera){
      row.mirror={grid,levels};
      return;
    }
    const seen=this._multiDrawCount,triangles=this._multiDrawCounts.subarray(0,seen).reduce((n,k)=>n+k/3,0);
    saved.call(this,renderer,scene,view,...rest);
    if(ids()!==levels)throw Error('Repeated colour pass changed the columns');
    Object.assign(row,{grid,levels,seen,triangles});
  };
  try{
    // Prime the real canvas at twice its CSS size, keeping the same lens.
    // On return the first ordinary draw must use the new display density.
    // Match the visit's floored viewport at fractional pixel ratios.
    const {x:w,y:h}=r.getSize(new T.Vector2());
    fine.checked=false;
    row=beforeShrink;
    try{
      r.setSize(2*w,2*h,false);
      r.setRenderTarget(null);
      routeAudit.renderView(false);
    }finally{
      r.setSize(w,h,false);
      r.setRenderTarget(null);
      row=null;
    }
    for(const high of [false,true]){
      fine.checked=high;
      for(const phase of ['start','move','move','move','move','move','stop']){
        row={high,phase};
        water.dirty=true;
        if(phase==='start'){
          r.shadowMap.needsUpdate=true;
          for(const light of scene.getObjectsByProperty('isDirectionalLight',true))light.shadow.needsUpdate=true;
        }
        routeAudit.renderView(phase==='move');
        row.hash=await reading();
        if(gl.isContextLost())throw Error('Lost profile view');
        row.error=gl.getError();
        output.push(row);
        row=null;
      }
    }
  }finally{
    mesh.onBeforeRender=saved;
    mesh.onBeforeShadow=shadow;
  }
  return {beforeShrink,output,ratio:r.getPixelRatio(),count:mesh.instanceCount,batched:mesh.isBatchedMesh};
}

export async function measurePresentation(tab,observe,site,digest,at){
  await tab.call('Page.enable');
  await tab.call('Runtime.enable');
  await tab.call('Emulation.setDeviceMetricsOverride',{width:640,height:480,deviceScaleFactor:1.25,mobile:false});
  await tab.call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:'('+observe+')()'});
  const url=new URL('/route.html',site);
  url.search=new URLSearchParams({audit:'sampling',condition:'sun','bridge-profiles':'full',
    'walk-detail':'stepped','walk-motion-budget':'60',manifest:'/manifests/'+digest+'.json'});
  await tab.call('Page.navigate',{url:url.href});
  await tab.waitFor("window.routeAudit && document.querySelector('#status')?.textContent.includes('quartier charg')");
  const args=[at(37).eye,at(38).aim];
  const result=await tab.evaluate('('+profileSequence+')(...'+JSON.stringify(args)+')');
  const {beforeShrink,output,ratio,count,batched}=result;
  assert(batched && count===78 && ratio===1.25);
  assert.deepEqual(beforeShrink.grid,[1435,840]);
  assert.deepEqual(output[0].grid,[717,420]);
  assert(beforeShrink.triangles>output[0].triangles);
  const [w,h]=output[0].grid;
  for(const row of output){
    const scale=row.phase==='move'?.65:row.high?2:1;
    assert.deepEqual(row.grid,[Math.floor(w*scale),Math.floor(h*scale)]);
    assert.equal(row.error,0);
    assert(row.seen>0);
    assert.deepEqual(row.mirror.grid,[640,360]);
    assert.equal(row.mirror.levels,output[0].mirror.levels);
    if(row.phase==='start')assert.equal(row.shadow,'1'.repeat(count));
  }
  // At rest use the actual grid. The first moving draw must not
  // inherit the extra density from supersampling.
  assert(output[7].triangles>output[0].triangles);
  for(const start of [0,7]){
    assert.equal(output[start].levels,output[start+6].levels);
    assert.equal(output[start].hash,output[start+6].hash);
    assert(output[start].triangles>output[start+1].triangles);
    assert(output[start+1].triangles>output[start+4].triangles);
    assert.equal(output[start+4].levels,output[start+5].levels);
  }
  for(let i=1;i<=5;i++){
    assert.equal(output[i].levels,output[i+7].levels);
    assert.equal(output[i].hash,output[i+7].hash);
  }
  return result;
}
