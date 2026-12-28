// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {surfaceBytes} from './surface-budget.mjs';
import {boxCheck} from '../../osage-hologram/web/check-box-light.mjs';
import {checkBoxBuffers} from '../../osage-hologram/web/check-box-buffers.mjs';
import {checkBoxBatches} from '../../osage-hologram/web/check-box-batches.mjs';
import {surfaceTravel} from './check-surface-travel.mjs';

// A metric room fixture. Four bays each have three continuous finishes.
// The oak worktop and doors acquire independent handles for the same key.
async function room({cap,limit},checkLight,travel,checkBuffers,checkBatches) {
  const T=await import('three');
  const {surfaceStream}=await import('/crates/osage-procedural/web/surface-stream.mjs');
  const {surfaceView}=await import('/crates/osage-procedural/web/surface-view.mjs');
  const {finish}=await import('/crates/osage-procedural/web/surface-recipes.mjs');
  const {useMetricRelief}=await import('/crates/osage-procedural/web/surface-relief.mjs');
  const {usePairedChannels}=await import('/crates/osage-procedural/web/surface-maps.mjs');
  const {r,motion:{width,height,bytes,hash}}=window.passes;
  const gl=r.getContext(), detailed=cap===512;
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(54,width/height,.05,60);
  scene.background=new T.Color(0x9ca6a8);
  const sun=new T.DirectionalLight(0xffefd7,2.1);
  sun.position.set(-5,7,3);
  scene.add(sun,new T.HemisphereLight(0xf1f8ff,0xd3c5b5,1.08));
  const parts=[], geometry=[], materials=[], identity=new T.Matrix4();
  function paint(params) {
    const m=new T.MeshStandardMaterial(params);
    materials.push(m);
    return m;
  }
  function part(surface,material,colour) {
    const recipe={version:1,room:127,material,surface};
    const {metres,reliefMetres}=finish(recipe);
    const group={recipe,metres,bounds:[],material:paint({color:colour,bumpScale:.012,roughness:.78})};
    if(detailed) {
      usePairedChannels(group.material);
      useMetricRelief(group.material,reliefMetres,'paired');
    }
    parts.push(group);
    return group;
  }
  function box(group,x,y,z,w,h,d) {
    const g=new T.BoxGeometry(w,h,d);
    geometry.push(g);
    if(group.bounds) {
      // Continuous metric UVs, including boards with separate handles.
      const {position:p,normal:n,uv}=g.attributes;
      const [u,v]=group.metres;
      for(let i=0;i<p.count;i++) {
        const a=n.getX(i) ? z+p.getZ(i) : x+p.getX(i);
        const b=n.getY(i) ? z+p.getZ(i) : y+p.getY(i);
        uv.setXY(i,a/u,b/v);
      }
      const cols=Math.ceil(w), rows=Math.ceil(h);
      const radius=.5*Math.hypot(w/cols,h/rows,d);
      for(let i=0;i<cols;i++)for(let j=0;j<rows;j++) {
        const centre=new T.Vector3(x-w/2+w*(i+.5)/cols,y-h/2+h*(j+.5)/rows,z);
        group.bounds.push(new T.Sphere(centre,radius));
      }
    }
    const mesh=new T.Mesh(g,group.material);
    mesh.position.set(x,y,z);
    scene.add(mesh);
  }
  const dark={material:paint({color:0x423c33,roughness:.74})};
  const brass={material:paint({color:0xb7874c,metalness:.4,roughness:.36})};
  box(dark,0,-.08,1.5,30,.16,10);
  for(let i=0;i<4;i++) {
    const x=(i-1.5)*3;
    const stone=part(i,'limestone',0xffffff), oak=part(i,'oak',0xffffff);
    const enamel=part(i,'enamel',0xffffff), top=part(i,'oak',0xffffff);
    box(stone,x,2,-.12,3,4,.24);
    box(dark,x,.51,.28,2.99,1.02,.58);
    box(top,x,1.057,.33,2.999,.074,.72);
    for(let k=0;k<4;k++){
      const centre=x+(k-1.5)*.75;
      box(oak,centre,.44,.588,.74,.672,.04);
      box(enamel,centre,.9,.593,.74,.226,.05);
      box(brass,centre,.9,.645,.19,.026,.057);
      box(brass,centre+(k%2?-.28:.28),.699,.638,.04,.055,.057);
    }
    box(oak,x,2.05,.094,2.998,.043,.19);
    for(const dx of [-1.12,1.12])box(enamel,x+dx,1.93,.042,.047,.21,.084);
  }
  for(const p of parts)p.project=surfaceView(p.bounds,p.metres);
  function pose(side) {
    const x=typeof side==='number'?side:side==='left'?-1:1;
    camera.position.set(x*6.66,1.23,2.12);
    camera.lookAt(x*4.38,1.30,0);
    camera.updateMatrixWorld();
    for(const p of parts)p.pixels=p.project(r,camera,identity);
  }
  const frame=bytes(), references=[], png={}, records={};
  function difference(ref,side) {
    let count=0,over8=0,mean=0,near=0,n=0,max=0;
    for(let i=0;i<frame.length;i+=4) {
      const d=Math.max(Math.abs(frame[i]-ref[i]),Math.abs(frame[i+1]-ref[i+1]),Math.abs(frame[i+2]-ref[i+2]));
      const x=(i/4)%width;
      if(side==='left' ? x<width/2 : x>=width/2) { near+=d; n++; }
      mean+=d;
      max=Math.max(max,d);
      count+=d>0;
      over8+=d>8;
    }
    return {mean:mean/(width*height),near:near/n,count,over8,max};
  }
  const init=r.initTexture, before=r.info.memory.textures;
  async function run(mode) {
    const frozen=mode==='frozen', bounded=mode==='pool' || frozen, fixed=mode==='fixed';
    const maxSize=mode==='uniform'?cap/2:cap;
    const jobs=passes.surfaceJobs=[], errors=[];
    const pool=surfaceStream(r,{detailed,maxSize,maxBytes:bounded?limit:Infinity,onError:e=>errors.push(e)});
    const result=records[mode]={views:[],peak:0,levels:0,uploads:0,submitted:0,jobs};
    let resident=0, live=0, lighting;
    r.initTexture=function(map) {
      const size=map.mipmaps.reduce((n,m)=>n+m.data.byteLength,0);
      resident+=size;
      live++;
      result.submitted+=size;
      result.peak=Math.max(result.peak,resident);
      result.uploads++;
      map.addEventListener('dispose',()=>{resident-=size;live--;});
      return init.call(this,map);
    };
    for(const p of parts)p.handle=pool.acquire(p.recipe);
    function tick(show=true) {
      const uploads=result.uploads;
      if(show)for(const p of parts)p.handle.request(fixed?cap:frozen?p.first:p.pixels);
      const changed=pool.advance();
      if(errors.length)throw errors[0];
      if(resident!==pool.usage.textureBytes || (bounded && resident>limit) || result.uploads-uploads>1)
        throw Error('Texture accounting or update limit failed');
      result.levels=Math.max(result.levels,pool.usage.levelBytes);
      if(changed)for(const p of parts) {
        const maps=p.handle.current;
        const m=p.material;
        if(!!m.map!==!!maps)m.needsUpdate=true;
        m.map=maps?.map??null;
        m.roughnessMap=m.bumpMap=maps?.relief??null;
        m.roughness=detailed ? 1 : (maps?.mean.relief[1]??190)/255;
      }
      return changed || result.uploads!==uploads || (jobs.length && !jobs.at(-1).bytes);
    }
    try {
      for(const [index,side] of ['left','right','left'].entries()) {
        pose(side);
        if(!index)for(const p of parts)p.first=p.pixels;
        let idle=0,steps=0;
        const deadline=performance.now()+45000;
        while(idle<32) {
          if(performance.now()>deadline)throw Error('Room failed to settle '+mode+' '+index);
          if(tick())idle=0;
          else idle++;
          steps++;
          await new Promise(resolve=>setTimeout(resolve,2));
        }
        const sizes=parts.map(p=>p.handle.current?.size??0);
        for(let i=0;i<4;i++)if(parts[i*4+1].handle.current!==parts[i*4+3].handle.current)
          throw Error('A continuous finish received different maps');
        r.render(scene,camera);
        gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,frame);
        if(gl.getError()!==gl.NO_ERROR || gl.isContextLost() || !frame.some(x=>x))
          throw Error('Invalid room framebuffer');
        if(r.info.memory.textures!==before+live+(lighting?.textures??0))throw Error('Unexpected texture allocation');
        if(fixed)references.push(frame.slice());
        if(index<2)png[mode+'-'+side]=r.domElement.toDataURL('image/png').split(',')[1];
        const calls=r.info.render.calls;
        result.views.push({side,steps,sizes,bytes:resident,calls,pixels:parts.map(p=>Math.ceil(p.pixels)),
          hash:await hash(frame),delta:difference(references[index],side)});
        if(mode==='pool') {
          lighting??=await checkLight(T,scene,camera,sun,detailed);
          await lighting.check(index,side,frame,png);
          result.lighting=lighting.report;
        }
      }
      if(bounded) {
        for(let i=0;i<26;i++)tick(false);
        if(resident || pool.usage.levelBytes)throw Error('Room retained after exit');
      }
    } finally {
      lighting?.dispose();
      for(const p of parts) {
        p.material.map=p.material.bumpMap=p.material.roughnessMap=null;
        p.handle.release();
      }
      pool.dispose();
      r.initTexture=init;
      passes.surfaceJobs=undefined;
    }
    if(resident || live || r.info.memory.textures!==before)throw Error('Room leak');
  }
  try {
    for(const mode of ['fixed','demand','uniform','frozen','pool'])await run(mode);
    const args=[scene,camera,parts,pose,cap,limit,records.pool.lighting,png];
    const released=await travel(...args,false);
    const frames=new Map();
    const reference=await travel(...args,true,{frames,fixed:cap});
    const matched=await travel(...args,true,{frames,fixed:cap,packed:true});
    const motion=await travel(...args,true,{frames});
    const packed=await travel(...args,true,{frames,packed:true});
    const uniformPlane=cap===512?await travel(...args,true,{frames,fixed:256,packed:true}):undefined;
    const deferred=cap===512?await travel(...args,true,{frames,movingCap:256,packed:true}):undefined;
    frames.clear();
    const bare=await travel(...args,true,{frames,entry:'bare',packed:true});
    const preview=await travel(...args,true,{frames,entry:'preview',packed:true});
    const buffers=await travel(...args,true,{packed:true,checkBuffers,checkBatches});
    // Drop the original vertex buffers too. The next draw has to put
    // source geometry on the renderer before either worker returns.
    for(const g of geometry)g.dispose();
    const concurrent=await travel(...args,true,{frames,entry:'concurrent',packed:true});
    const worker=await travel(...args,true,{frames,entry:'worker',packed:true});
    frames.clear();
    // At 1080p the complete base64 capture set exceeds a single DevTools
    // message. Return just the labels and drain the images separately.
    window.passes.roomPng=png;
    return {limit,records,labels:Object.keys(png),released,motion,packed,reference,matched,
      uniformPlane,deferred,bare,preview,worker,concurrent,buffers};
  } finally {for(const item of [...geometry,...materials])item.dispose();}
}

export async function measureSurfaceRoom(tab,out,run) {
  const full=run.mode==='full', cap=full?512:128, limit=(full?10240:672)*1024;
  const {labels,...data}=await tab.evaluate('('+room+')('+JSON.stringify({cap,limit})+','+
    [boxCheck,surfaceTravel,checkBoxBuffers,checkBoxBatches].join(',')+')');
  run.room=data;
  await writeFile(join(out,run.mode+'-room.json'),JSON.stringify(data));
  try {
    for (const label of labels) {
      assert(/^[a-z0-9-]+$/.test(label));
      const frame=await tab.evaluate('passes.roomPng['+JSON.stringify(label)+']');
      await writeFile(join(out,run.mode+'-room-'+label+'.png'),Buffer.from(frame,'base64'));
    }
  } finally {
    await tab.evaluate('delete passes.roomPng');
  }
  const {pool,demand,uniform,frozen,fixed}=data.records;
  // The maximum uniform size that all twelve distinct finishes can use.
  assert(12*surfaceBytes(cap,full)>limit);
  assert(12*surfaceBytes(cap/2,full)+surfaceBytes(cap/4>=64?cap/4:0,full)<=limit);
  console.log(run.mode,'peak bytes',pool.peak,demand.peak,uniform.peak,fixed.peak);
  assert(pool.peak<=limit && uniform.peak<=limit && demand.peak>limit);
  for(const record of [fixed,demand,uniform,frozen,pool]) {
    assert.equal(record.views[0].hash,record.views[2].hash);
    assert(record.views.every(v=>v.calls===fixed.views[0].calls));
    assert(record.jobs.every(j=>j.bytes>0));
  }
  assert.equal(pool.views[0].hash,frozen.views[0].hash);
  assert(frozen.peak<=limit);
  assert(pool.views[1].delta.near<frozen.views[1].delta.near);
  assert.deepEqual(pool.views[0].sizes,pool.views[2].sizes);
  for(const [i,v] of pool.views.entries()) {
    assert(v.sizes.every(size=>size>0 && size<=cap));
    console.log(v.side,v.sizes.join('/'),v.delta.near,uniform.views[i].delta.near);
    assert(v.delta.near<uniform.views[i].delta.near);
  }
  assert.notDeepEqual(pool.views[0].sizes,pool.views[1].sizes);
  const light=pool.lighting;
  assert(light.bytes<=light.input.maxBytes);
  assert(light.storage[0].bytes<light.bytes/2);
  assert(light.storage[1].bytes<=light.storage[0].bytes);
  assert(light.storage[1].bytes>.95*light.storage[0].bytes);
  assert.equal(light.views[0].both.hash,light.views[2].both.hash);
  for(const [i,v] of light.views.entries()) {
    assert.equal(v.restored.hash,pool.views[i].hash);
    for (const draw of [v.ambient,v.direct,v.both].filter(Boolean)) {
      assert.equal(draw.main,pool.views[i].calls);
      assert.equal(draw.shadow,0);
      assert(draw.delta.over8>1000);
      assert.equal(draw.delta.brighter,0);
    }
    if(v.dynamic) {
      for(const draw of [v.paged,v.coarse]) {
        assert.equal(draw.main,pool.views[i].calls);
        assert.equal(draw.shadow,0);
      }
      console.log('Page comparison',v.side,v.paged.againstDense,v.coarse.againstDense);
      assert(v.paged.againstDense.max<=1);
      assert(v.paged.againstDense.mean<v.coarse.againstDense.mean);
      assert(v.dynamic.shadow>0 && v.dynamic.delta.over8>1000);
      assert(v.compact.shadow>0 && v.compact.target.bytes<=light.bytes);
      assert.equal(v.compact.target.bpp,v.dynamic.target.bpp);
      if(!i)assert(v.translated.fresh.shadow>0);
      for(const draw of [v.cached,v.compact.cached,v.translated?.cached].filter(Boolean)) {
        assert.equal(draw.main,pool.views[i].calls);
        assert.equal(draw.shadow,0);
      }
    }
  }
  console.log(run.mode,'visibility',light.bytes,light.ms,'ms',light.views[0].both.delta);
  const travel=data.motion;
  assert.deepEqual(travel.settled.map(({error,...row})=>row),data.released.settled);
  assert(data.released.peak<=limit && data.released.comparisons===35);
  assert.deepEqual(travel.motion.map(m=>m.calls),data.released.motion.map(m=>m.calls));
  assert.equal(travel.atlas,light.storage[0].bytes);
  assert(travel.peak<=limit && travel.comparisons===35);
  assert.deepEqual(travel.settled[0],travel.settled[2]);
  assert(travel.motion.some(m=>m.uploads));
  assert(travel.versions<travel.fullVersions);
  assert.equal(travel.missed,0);
  assert(travel.motion.every(m=>m.synced===0 && m.refreshed>0));
  console.log(run.mode,'combined',travel.peak,travel.uploads,travel.versions,travel.fullVersions,travel.missed);
  for(const name of ['reference','matched','motion','packed','uniformPlane','deferred']) {
    const trial=data[name];
    if(!full && !trial)continue;
    assert.deepEqual(trial.settled[0],trial.settled[2]);
    assert.deepEqual(trial.motion.map(m=>m.calls),travel.motion.map(m=>m.calls));
    assert.equal(trial.missed,0);
    assert.equal(trial.atlas,travel.atlas);
    if(name==='reference')continue;
    const mean=k=>trial.motion.reduce((n,m)=>n+m.error[k],0)/trial.motion.length;
    console.log(run.mode,name,trial.peak,trial.uploads,mean('mean'),mean('near'),mean('over8'));
  }
  assert(data.packed.peak<=limit && data.packed.comparisons===35);
  assert(data.matched.before===12*surfaceBytes(cap,full,true));
  assert(data.reference.before===12*surfaceBytes(cap,full));
  const {matched,packed}=data;
  const {bare,preview,worker}=data;
  const {concurrent}=data;
  assert(data.buffers.peak<=limit);
  verifyChartBuffers(run.mode,data.buffers.charts,false,worker.final.hash);
  verifyChartBuffers(run.mode,data.buffers.shared,true);
  verifyBoxBatches(run.mode,data.buffers.batches);
  assert.equal(concurrent.firstCalls,worker.mean.calls);
  assert.deepEqual(concurrent.batchCalls,[concurrent.firstCalls,...Array(14).fill(data.buffers.batches.groups)]);
  assert.equal(concurrent.weights.length,13);
  assert.equal(concurrent.weights[0],0);
  assert.equal(concurrent.weights.at(-1),1);
  assert(concurrent.peak<=limit);
  assert.deepEqual(concurrent.final,worker.final);
  const peaks={};
  for(const [name,changes] of Object.entries(worker.ramps)) {
    const peak=key=>Math.max(...changes.map(row=>row[key]));
    peaks[name]={mean:peak('mean'),max:peak('max'),over8:peak('over8')};
    console.log(run.mode,'arrival',name,peaks[name]);
  }
  assert(peaks.stream.max<peaks.linear.max && peaks.stream.over8<peaks.linear.over8);
  assert(peaks.stream.mean<peaks.quadratic.mean);
  for(const trial of [bare,preview,worker]) {
    assert(trial.peak<=limit);
    assert.equal(trial.atlas,travel.atlas);
    assert.deepEqual(trial.motion.map(m=>m.loaded),Array.from({length:13},(_,i)=>i));
    assert.equal(trial.motion.at(-1).error.max,0);
    assert.equal(trial.returned,trial.motion[0].hash);
    assert.equal(trial.final.hash,packed.settled[0].hash);
    assert.deepEqual(trial.final.sizes,packed.settled[0].sizes);
    console.log(run.mode,'cold',trial.preview??0,trial.peak,trial.motion[0].error.mean,trial.updates);
  }
  assert.equal(preview.preview,full?7776:2400);
  assert.equal(preview.removed,preview.mean.hash);
  assert.equal(preview.motion[0].active,preview.atlas+preview.preview);
  assert.equal(preview.uploads,bare.uploads+1);
  assert(preview.motion[0].error.mean<preview.mean.error.mean);
  assert(worker.mean.error.mean<bare.motion[0].error.mean);
  assert.deepEqual(worker.motion.map(m=>m.hash),preview.motion.map(m=>m.hash));
  assert.equal(worker.removed,preview.mean.hash);
  assert.equal(worker.preview,preview.preview);
  assert.equal(worker.peak,preview.peak);
  assert.equal(worker.bytes,preview.bytes);
  assert.equal(worker.worker.length,13);
  assert.equal(worker.worker[0].preview,preview.preview);
  assert.equal(worker.worker[0].bytes,preview.preview+12*3*4);
  assert(worker.worker.every(j=>j.worker===worker.worker[0].worker));
  assert(packed.motion.every(m=>m.synced===0 && m.refreshed>0));
  assert.equal(matched.uploads,12*(Math.log2(cap/64)+1)+1);
  assert.equal(matched.transferred,matched.before);
  for(const err of [matched.unlit,...matched.settled.map(m=>m.error),...matched.motion.map(m=>m.error)]) {
    assert(err.mean<0.5 && err.max<=8);
  }
  if(full) {
    const {deferred,uniformPlane}=data;
    assert(deferred.peak<=limit && deferred.comparisons===35);
    assert.deepEqual(deferred.settled,packed.settled);
    assert(deferred.motion.every(m=>m.synced===0 && m.refreshed>0));
    assert(deferred.motion.every(m=>m.bytes<=surfaceBytes(256,true,true)));
    assert(uniformPlane.peak<=limit && uniformPlane.motion.every(m=>m.uploads===0));
    assert(uniformPlane.motion.every(m=>m.sizes.every(n=>n===256)));
  } else {
    assert.deepEqual(packed.settled,matched.settled);
    assert.deepEqual(packed.motion.map(m=>m.error),matched.motion.map(m=>m.error));
    assert(packed.motion.every(m=>m.uploads===0 && m.sizes.every(n=>n===cap)));
    assert(packed.motion.every(m=>m.error.over8===0));
  }
}

function verifyBoxBatches(mode,{multi,receivers,groups,batches,renders}) {
  const [wide,...motion]=renders;
  assert.deepEqual([receivers,groups,batches,motion.length],[89,18,10,10]);
  assert.equal(wide.single.calls,receivers);
  assert.equal(wide.grouped.calls,groups);
  assert.equal(wide.grouped.stores,81*936);
  assert.equal(wide.grouped.vectors-wide.single.vectors,81*3*4);
  assert.equal(wide.library.stores,wide.grouped.stores);
  assert.equal(wide.grouped.textures,0);
  assert.equal(wide.library.textures,2*batches);
  for(const {single,grouped,library} of renders) {
    assert.equal(grouped.multi,0);
    assert.equal(grouped.triangles,single.triangles);
    assert.equal(library.triangles,single.triangles);
    assert(grouped.calls<single.calls);
    assert.equal(library.calls,multi?grouped.calls:single.calls);
    assert.equal(grouped.changed,0);
    assert.equal(grouped.max,0);
  }
  assert(motion.some(({single})=>single.calls<receivers/2));
  assert(motion.every(({grouped})=>!grouped.stores));
  const total=(key,field)=>motion.reduce((sum,row)=>sum+row[key][field],0);
  console.log(mode,'box draws',...['single','library','grouped'].map(k=>total(k,'calls')),
    'pixels',total('library','changed'),total('grouped','changed'),
    'index bytes',total('grouped','updates'));
}

function verifyChartBuffers(mode,charts,shared,reference) {
  for(const [name,trial] of Object.entries(charts)) {
    const n=trial.views[0].calls, distinct=shared?1:n;
    const copies=name==='copy'?n:shared?1:0;
    const retained=name==='copy'?0:distinct;
    const stride=name==='texels'?96:192;
    const extra=840*copies+stride*n;
    const {source,bound,returned,released,repeat,reorder,end}=trial;
    console.log(mode,shared?'shared':'charts',name,bound.bytes-source.bytes,bound.peak,
      repeat.bytes-released.bytes,reorder.updates,Math.max(...trial.views.map(v=>v.max)));
    assert.equal(n,89);
    assert.equal(source.live,840*distinct);
    assert.equal(source.uploads,4*distinct);
    assert.equal(bound.live-source.live,extra);
    assert.equal(bound.uploads-source.uploads,4*copies+n);
    assert.equal(bound.geometries,distinct+n-retained);
    assert.equal(returned.bytes,bound.bytes);
    assert.equal(released.bytes,bound.bytes);
    assert.equal(released.live,source.live+stride*retained);
    assert.equal(released.arrays,source.arrays);
    assert.equal(released.geometries,source.geometries);
    const fresh=extra-stride*retained;
    assert.equal(repeat.bytes-released.bytes,fresh);
    assert.equal(reorder.uploads-repeat.uploads,repeat.uploads-released.uploads);
    assert.equal(reorder.bytes-repeat.bytes,fresh+stride*reorder.updates);
    assert(reorder.updates<=retained);
    if(retained)assert(reorder.updates>0);
    assert.equal(end.drops,end.uploads);
    assert.equal(end.live+end.buffers+end.arrays+end.geometries,0);
    assert.deepEqual(trial.views.map(v=>v.calls),charts.copy.views.map(v=>v.calls));
    assert.equal(trial.hash,reference??charts.copy.hash);
    assert(trial.views.every(v=>v.changed===0));
  }
}
