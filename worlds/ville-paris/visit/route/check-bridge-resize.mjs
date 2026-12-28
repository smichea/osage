// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';

// Keep the real scene batch, shadow caster and mirror. Only the choice
// of geometry slots changes. Every selector has a fresh camera history.
async function trial(mode,start,end,aim,travel){
  const T=await import('three');
  const {instanceDetail}=await import('/crates/osage-hologram/web/instance-detail.mjs');
  const {r,camera,motion}=window.passes;
  const {kit,mesh,placements,width,height,draw}=motion;
  const levels=[0,.014,.052].map((feature,i)=>({feature,geometry:kit.columnProfile(i)}));
  const options={projection:kit.columnProjection(mode),pixels:mode==='light'?1.15:1,shadow:1};
  const make=extra=>instanceDetail(r,levels,placements,mesh.material,{...options,...extra});
  const controls={ordinary:make({}),wide:make({retention:1.25}),hold:make({holdOnResize:true}),
    recover:make({holdOnResize:true,refreshOnGrowth:true}),pose:make({poseRetention:true}),fresh:make({})};
  const original=mesh.onBeforeRender,forward=new T.Vector3(0,0,-1).applyQuaternion(new T.Quaternion(...aim));
  // Two consecutive low draws exhaust the hold. Additional stationary
  // draws cannot change a choice once it uses both ordinary thresholds.
  const sequence=[.8,.65,.8,.65,.65,.8,1,.65,.65,1];
  const ids=batch=>Array.from({length:batch.instanceCount},(_,i)=>batch.getGeometryIdAt(i));
  const submitted=batch=>new Set(batch._indirectTexture.image.data.subarray(0,batch._multiDrawCount));
  // A different profile can move a bounding sphere across the frustum
  // edge. Include a placement if either draw submitted it.
  const changed=(a,b)=>a.ids.reduce((n,id,i)=>n+Number(id!==b.ids[i] && (a.seen.has(i) || b.seen.has(i))),0);
  const poses=[];
  function survey(batch,eye,fresh){
    const selections=sequence.map(scale=>{
      const view={getCurrentViewport:v=>v.set(0,0,width*scale,height*scale)};
      batch.matrixWorld.copy(mesh.matrixWorld);
      batch.onBeforeRender(view,null,batch===controls.fresh?eye.clone():eye,batch.geometry,batch.material);
      const current={ids:ids(batch),seen:submitted(batch)};
      if(batch===controls.fresh)fresh.push(current);
      return current;
    });
    if(batch===controls.recover || batch===controls.pose)for(const [i,s] of selections.entries()){
      if(batch===controls.recover && i && sequence[i]<=sequence[i-1])continue;
      if(s.ids.some((id,j)=>id!==fresh[i].ids[j]))throw Error('Stale profile after recovery');
    }
    return selections.slice(1).map((current,i)=>changed(selections[i],current));
  }
  function differences(bytes,ref){
    let over16=0,peak=0,total=0;
    for(let i=0;i<bytes.length;i+=4){
      const d=Math.max(Math.abs(bytes[i]-ref[i]),Math.abs(bytes[i+1]-ref[i+1]),
        Math.abs(bytes[i+2]-ref[i+2]));
      peak=Math.max(peak,d);
      total+=d;
      if(d>16)over16++;
    }
    return {over16,peak,total};
  }
  let mirror,active,record;
  try{
    if(travel){
      controls.refresh=make({refreshOnGrowth:true});
      controls.step=make({densityStep:1.15});
      controls.stepRefresh=make({densityStep:1.15,refreshOnGrowth:true});
      controls.poseStep=make({densityStep:1.15,poseRetention:true});
      return travel({T,r,camera,motion,levels,controls,start,end,forward,ids,submitted,differences});
    }
    // Survey the same 21 eyes as the translation oracle. Read back the
    // first eye with the most submitted reversals in the ordinary band.
    for(let i=0;i<=20;i++){
      const eye=camera.clone();
      eye.position.fromArray(start).lerp(new T.Vector3(...end),i/20);
      const target=eye.position.clone().add(forward);
      eye.lookAt(target);
      eye.updateMatrixWorld();
      const pose={i,position:eye.position.toArray(),target:target.toArray()};
      const fresh=[];
      pose.fresh=survey(controls.fresh,eye,fresh);
      for(const [name,batch] of Object.entries(controls))
        if(name!=='fresh')pose[name]=survey(batch,eye,fresh);
      poses.push(pose);
    }
    const chosen=poses.reduce((a,b)=>b.ordinary[1]>a.ordinary[1]?b:a);
    mesh.onBeforeRender=function(renderer,scene,view,...rest){
      const main=view===camera,pass=main?'main':'mirror';
      if(record[pass])throw Error('Repeated '+pass+' view');
      const target=renderer.getRenderTarget();
      if(!main)mirror??=view;
      if(main?!!target:view!==mirror || target?.width!==640 || target?.height!==360)
        throw Error('Wrong resize camera');
      if(active){
        active.matrixWorld.copy(this.matrixWorld);
        const eye=active===controls.fresh && main?view.clone():view;
        active.onBeforeRender(renderer,scene,eye,active.geometry,active.material);
      }
      for(let i=0;i<this.instanceCount;i++){
        const id=active?active.getGeometryIdAt(i):0;
        if(id!==this.getGeometryIdAt(i))this.setGeometryIdAt(i,id);
      }
      T.BatchedMesh.prototype.onBeforeRender.call(this,renderer,scene,view,...rest);
      const viewport=renderer.getCurrentViewport(new T.Vector4());
      record[pass]={ids:ids(this),seen:submitted(this),w:viewport.z,h:viewport.w};
    };
    const frames=[],previous={},initial={};
    for(const scale of sequence){
      const w=width*scale,h=height*scale;
      r.setPixelRatio(scale);
      const frame={scale,w,h};
      let reference,recovered,pose;
      for(const [name,batch] of Object.entries({full:null,...controls})){
        record={};
        active=batch;
        const bytes=new Uint8Array(4*w*h);
        const stats=draw('resize',chosen.position,chosen.target,bytes,w,h);
        const row=frame[name]={};
        reference??=bytes;
        row.error=differences(bytes,reference);
        if(name==='recover')recovered=bytes;
        if(name==='pose')pose=bytes;
        if(name==='fresh'){
          row.recoveryError=differences(recovered,bytes);
          row.poseError=differences(pose,bytes);
        }
        for(const pass of ['main','mirror']){
          const current=record[pass],last=previous[name]?.[pass];
          if(!current || current.seen.size!==stats[pass]?.ranges ||
             current.w!==(pass==='main'?w:640) || current.h!==(pass==='main'?h:360))
            throw Error('Bad viewport or submission count '+pass);
          const triangles=Array.from(current.seen).reduce((n,i)=>n+levels[current.ids[i]].geometry.index.count/3,0);
          if(triangles!==stats[pass].profiles)throw Error('Incorrect triangle count');
          if(pass==='mirror' && last && current.ids.some((id,j)=>id!==last.ids[j]))
            throw Error('Mirror selection changed');
          const cullingChanges=last?current.ids.reduce((n,_,i)=>
            n+Number(last.seen.has(i)!==current.seen.has(i)),0):0;
          row[pass]={triangles,calls:stats[pass].calls,switches:last?changed(last,current):0,cullingChanges};
        }
        previous[name]=record;
        const key=name+scale;
        if(initial[key])row.returnError=differences(bytes,initial[key]);
        else initial[key]=bytes;
      }
      frames.push(frame);
    }
    return {poses,chosen:chosen.i,frames};
  }finally{
    mesh.onBeforeRender=original;
    r.setPixelRatio(1);
    for(const batch of Object.values(controls))batch.dispose();
    for(const {geometry} of levels)geometry.dispose();
  }
}

export async function measureResize(tab,at,mode,moving=false){
  const args=[mode,at(37).eye,at(38).eye,at(38).aim];
  if(moving){
    const {measureTravel}=await import('./check-bridge-travel.mjs');
    return measureTravel(tab,trial,args);
  }
  const report=await tab.evaluate('('+trial+')(...'+JSON.stringify(args)+')');
  const {poses,chosen,frames}=report;
  console.log(mode,chosen,JSON.stringify(frames));
  assert.equal(poses.length,21);
  for(const pose of poses)for(const name of ['hold','recover'])
    assert.deepEqual(pose[name].slice(0,3),[0,0,0]);
  for(const [i,frame] of frames.entries()){
    for(const name of ['ordinary','wide','hold','recover','pose','fresh']){
      const row=frame[name];
      assert.equal(row.main.calls,frame.full.main.calls);
      assert.equal(row.mirror.calls,frame.full.mirror.calls);
      assert.equal(row.mirror.switches,0);
      assert.equal(row.mirror.cullingChanges,0);
      if(i)assert.equal(row.main.switches,poses[chosen][name][i-1]);
    }
    if(frame.full.returnError)assert.equal(frame.full.returnError.peak,0);
    assert.equal(frame.fresh.poseError.peak,0);
    if(frame.pose.returnError)assert.equal(frame.pose.returnError.peak,0);
    if(!i || frame.scale>=frames[i-1].scale)assert.equal(frame.fresh.recoveryError.peak,0);
    if(frame.scale>.65 && frame.recover.returnError)assert.equal(frame.recover.returnError.peak,0);
  }
  assert.equal(frames[2].hold.returnError.peak,0);
  assert.equal(frames[3].hold.returnError.peak,0);
  return report;
}
