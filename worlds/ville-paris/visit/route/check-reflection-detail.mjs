// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {openTab} from './browser-tab.mjs';

// The nested render can reset counters. Count actual draws at submission and
// force reference geometry inside the reflection only, after selection.
function observe(){
  const events=window.__THREE_DEVTOOLS__=new EventTarget();
  events.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    const state=window.passes={r};
    const render=r.render,buffer=r.renderBufferDirect;
    r.render=function(scene,camera){
      const target=r.getRenderTarget();
      if(!target && camera.isPerspectiveCamera)Object.assign(state,{scene,camera});
      if(!target || !state.trees || target.width!==640 || target.height!==360)
        return render.apply(this,arguments);
      const held=state.trees.map(mesh=>[mesh,mesh.geometry,mesh.visible]);
      try{
        for(const [mesh] of held){
          if(state.mode==='full')mesh.geometry=state.source;
          if(state.mode==='hidden')mesh.visible=false;
        }
        return render.apply(this,arguments);
      }finally{
        for(const [mesh,geometry,visible] of held)Object.assign(mesh,{geometry,visible});
      }
    };
    r.renderBufferDirect=function(camera,scene,geometry,material,object){
      if(!state.draw)return buffer.apply(this,arguments);
      const {calls,triangles}=r.info.render;
      const result=buffer.apply(this,arguments);
      if(r.info.render.calls>calls){
        const pass=!r.getRenderTarget()?'main':material.isMeshDepthMaterial?'shadow':'mirror';
        const row=state.draw[pass]??={calls:0,triangles:0,trees:0,reduced:0};
        row.calls+=r.info.render.calls-calls;
        row.triangles+=r.info.render.triangles-triangles;
        if(state.trees.includes(object)){
          row.trees++;
          if(geometry!==state.source){
            if(pass!=='mirror')throw Error('Simplification escaped the reflected view');
            row.reduced++;
            state.indexBytes=geometry.index.array.byteLength;
          }
        }
      }
      return result;
    };
  });
}

async function setup(){
  const T=await import('three');
  const state=window.passes,{r,camera,scene}=state,gl=r.getContext();
  const meshes=scene.getObjectsByProperty('isMesh',true);
  const water=meshes.find(m=>m.userData.name==='water/SURF_EAU0000000000144775');
  const trees=state.trees=meshes.filter(m=>/^visual\/(Cygnes|Grenelle)-tree-\d+$/.test(m.userData.name));
  state.source=trees[0].geometry;
  if(trees.length!==14 || trees.some(m=>m.geometry!==state.source))throw Error('Wrong source group');
  routeAudit.freezeWalkers(true);
  r.setPixelRatio(1);
  function frame(mode,eye,target,dst){
    const s=water.material.userData.seine;
    state.mode=mode;
    state.draw={};
    const refreshes=s.refreshes;
    s.dirty=true;
    const t=performance.now();
    routeAudit.setView(eye,target);
    gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,dst);
    const ms=performance.now()-t;
    if(s.refreshes!==refreshes+1 || !state.draw.mirror || gl.getError()!==gl.NO_ERROR ||
        gl.isContextLost() || !dst.some(x=>x) || trees.some(m=>m.geometry!==state.source))
      throw Error('Missing reflection or invalid restoration');
    return {ms,...state.draw};
  }
  function preset(name){
    const control=document.querySelector('#visit-condition');
    control.value=name;
    control.dispatchEvent(new Event('change'));
    if(control.value!==name || !water.material.userData.seine)throw Error('Missing '+name);
  }
  const hash=async p=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',p)),
    b=>b.toString(16).padStart(2,'0')).join('');
  state.sample=async(eye,aim,height,condition,first,repeats)=>{
    const width=height*16/9;
    r.setSize(width,height,false);
    camera.aspect=width/height;
    camera.updateProjectionMatrix();
    if(gl.drawingBufferWidth!==width || gl.drawingBufferHeight!==height)throw Error('Wrong viewport');
    const target=aim.length===3?aim:new T.Vector3(0,0,-1).applyQuaternion(new T.Quaternion(...aim))
      .add(new T.Vector3(...eye)).toArray();
    const [full,auto,hidden]=[0,1,2].map(()=>new Uint8Array(4*width*height));
    const started=performance.now();
    preset(condition);
    const cold=frame('auto',eye,target,auto);
    let warm=cold,attempts=0;
    while(first && !warm.mirror.reduced && attempts++<60){
      await new Promise(resolve=>setTimeout(resolve,50));
      warm=frame('auto',eye,target,auto);
    }
    const ready=performance.now()-started;
    const pairs=[];
    for(let i=0;i<repeats;i++){
      const pair={};
      for(const mode of i%2?['auto','full']:['full','auto']){
        pair[mode]=frame(mode,eye,target,mode==='full'?full:auto);
      }
      pairs.push(pair);
    }
    const dropped=frame('hidden',eye,target,hidden);
    if(dropped.mirror.trees!==0)throw Error('Failed to isolate reflection');
    const compare=(pixels)=>{
      let changed=0,over16=0,total=0,max=0;
      for(let i=0;i<pixels.length;i+=4){
        const d=Math.max(Math.abs(pixels[i]-full[i]),Math.abs(pixels[i+1]-full[i+1]),Math.abs(pixels[i+2]-full[i+2]));
        if(d>0)changed++;
        if(d>16)over16++;
        max=Math.max(d,max);
        total+=d;
        if(pixels[i+3]!==full[i+3])throw Error('Alpha changed');
      }
      return {changed,over16,total,max};
    };
    const original=await hash(full),candidate=await hash(auto);
    const error=compare(auto),removed=compare(hidden);
    frame('auto',eye,target,hidden);
    if(candidate!==await hash(hidden))throw Error('View changed after control');
    frame('full',eye,target,hidden);
    if(original!==await hash(hidden))throw Error('Reference changed after control');
    return {width,height,condition,cold,ready,indexBytes:state.indexBytes,pairs,error,removed,original,candidate};
  };
  return true;
}

const [debug,site,digest,out,file]=process.argv.slice(2);
const bytes=await readFile(file),receipt=JSON.parse(bytes);
assert.equal(receipt.manifest_sha256,digest);
assert.equal(receipt.pathMode,'courtyard-passy');
assert.equal(receipt.stations.length,58);
const tab=await openTab(debug);
try{
  await tab.call('Page.enable');
  await tab.call('Emulation.setDeviceMetricsOverride',{width:480,height:360,deviceScaleFactor:1,mobile:false});
  await tab.call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:'('+observe+')()'});
  await tab.call('Page.navigate',{url:site+'/route.html?audit=sampling&reflection-detail=auto&manifest=/manifests/'+digest+'.json'});
  await tab.waitFor("window.routeAudit && document.querySelector('#status')?.textContent.includes('quartier charg')");
  await tab.evaluate('('+setup+')()');
  const report={manifest:digest,receipt:createHash('sha256').update(bytes).digest('hex'),views:[]};
  const at=i=>receipt.stations[i].camera;
  for(const height of [1080,720,1440]){
    const poses=[[37,'sun'],[27,'sun'],[22,'sun'],[18,'sun'],[37,'sunset'],[37,'night']];
    for(const [station,name] of poses){
      const eye=at(station).eye,aim=at(38).aim;
      const params=[eye,aim,height,name,!report.views.length,station===37 && name==='sun'?6:1];
      const row=await tab.evaluate('passes.sample(...'+JSON.stringify(params)+')');
      if(row.cold.shadow)assert.equal(row.cold.shadow.reduced,0);
      if(station===18)assert.equal(row.error.changed,0);
      else assert(row.error.total<row.removed.total);
      for(const {full,auto} of row.pairs){
        assert.deepEqual(full.main,auto.main);
        assert.equal(full.mirror.reduced,0);
        assert.equal(full.mirror.calls,auto.mirror.calls);
        assert.equal(full.mirror.trees,auto.mirror.trees);
        if(station===18)assert.equal(auto.mirror.reduced,0);
        if(station===37){
          assert.equal(auto.mirror.reduced,14);
          assert(auto.mirror.triangles<.6*full.mirror.triangles);
        }
      }
      const {full,auto}=row.pairs[0];
      console.log(height,name,station,auto.mirror.reduced,full.mirror.triangles,auto.mirror.triangles,row.error,row.removed);
      report.views.push({station,eye,aim,...row});
      await writeFile(join(out,'reflection.json'),JSON.stringify(report));
    }
  }
}finally{await tab.close()}
