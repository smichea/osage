// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {openTab} from './browser-tab.mjs';
import {checkBridgeClearance} from './check-bridge-clearance.mjs';
import {compareSky} from './check-sky-reference.mjs';
import {skyVisibility} from '../../../../crates/osage-hologram/web/sky-visibility.mjs';

function observe(){
  const state=window.skyTest={starts:0};
  const events=window.__THREE_DEVTOOLS__=new EventTarget();
  events.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    const render=r.render;
    r.render=function(scene,camera){
      if(r.getRenderTarget() || !camera.isPerspectiveCamera)return render.apply(this,arguments);
      Object.assign(state,{r,scene,camera});
      if(!state.override)return render.apply(this,arguments);
      const old=state.meshes.map(m=>m.material);
      try{
        state.meshes.forEach((m,i)=>{m.material=state.sources[i]});
        return render.apply(this,arguments);
      }finally{state.meshes.forEach((m,i)=>{m.material=old[i]})}
    };
  });
  const post=Worker.prototype.postMessage;
  Worker.prototype.postMessage=function(data){
    if(data?.receivers && data.blockers){
      state.starts++;
      state.input=structuredClone(data);
      const start=performance.now();
      this.addEventListener('message',e=>{
        state.duration=performance.now()-start;
        state.bake=e.data;
      },{once:true});
    }
    return post.apply(this,arguments);
  };
}

async function setup(eye,aim,height){
  const T=await import('three');
  const state=window.skyTest,{r,scene,camera}=state,gl=r.getContext();
  const width=height*16/9;
  routeAudit.freezeWalkers(true);
  r.setPixelRatio(1);
  r.setSize(width,height,false);
  camera.aspect=width/height;
  camera.updateProjectionMatrix();
  r.debug.onShaderError=(gl,p,vs,fs)=>{
    throw Error(gl.getShaderInfoLog(vs)+' '+gl.getShaderInfoLog(fs)+' '+gl.getProgramInfoLog(p));
  };
  const names=scene.getObjectsByProperty('isMesh',true);
  const road=names.find(m=>m.userData.name==='collider/road');
  const paint=names.find(m=>m.parent?.userData.name==='visual/viaduct' && m.material.name==='mark');
  const water=names.find(m=>m.userData.name==='water/SURF_EAU0000000000144775');
  const hemi=scene.getObjectsByProperty('isHemisphereLight',true).find(l=>l.visible);
  const sun=scene.getObjectsByProperty('isDirectionalLight',true).find(l=>l.visible);
  const control=document.querySelector('#visit-condition');
  const meshes=state.meshes=[road,paint];
  if(!road || !paint || !water || !hemi || !sun)throw Error('Missing fixture');
  function preset(name){
    control.value=name;
    control.dispatchEvent(new Event('change'));
    if(control.value!==name)throw Error('Missing preset '+name);
  }
  const bytes=()=>new Uint8Array(4*width*height);
  const hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),
    x=>x.toString(16).padStart(2,'0')).join('');
  function draw(eye,aim,original,out){
    const target=aim.length===3?aim:new T.Vector3(0,0,-1).applyQuaternion(new T.Quaternion(...aim))
      .add(new T.Vector3(...eye)).toArray();
    const river=water.material.userData.seine;
    if(river)river.dirty=true;
    state.override=original;
    const t=performance.now();
    routeAudit.setView(eye,target);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,out);
    const ms=performance.now()-t;
    state.override=false;
    if(gl.drawingBufferWidth!==width || gl.drawingBufferHeight!==height || gl.getError()!==gl.NO_ERROR ||
        gl.isContextLost() || !out.some(x=>x))throw Error('Invalid readback');
    const {calls,triangles}=r.info.render;
    return {ms,calls,triangles};
  }
  const before=bytes(),day=bytes();
  draw(eye,aim,false,day);
  if(state.starts)throw Error('Prepared on ordinary day');
  preset('sun');
  draw(eye,aim,false,before);
  state.sources=meshes.map(m=>m.material);
  if(state.sources.some(m=>m.customProgramCacheKey().includes('osage-sky')))throw Error('Missing fallback');
  state.walk=async end=>{
    const frames=[],frame=bytes();
    for(let i=0;i<8;i++){
      const e=eye.map((x,j)=>x+(end[j]-x)*i/7);
      const measured=draw(e,aim,false,frame);
      const strength=meshes.map(m=>r.properties.get(m.material).uniforms.osageSkyStrength.value);
      frames.push({eye:e,strength,...measured});
      await new Promise(resolve=>setTimeout(resolve,52));
    }
    return frames;
  };
  state.measure=async(label,e,a,name,test,pairs,capture)=>{
    preset(name);
    if(test==='direct')hemi.intensity=0;
    if(test==='sky')sun.intensity=0;
    if(test==='unshadowed')sun.shadow.intensity=0;
    const full=bytes(),auto=bytes(),times=[];
    draw(e,a,false,auto);
    if(meshes.some(m=>!m.material.customProgramCacheKey().includes('osage-sky')))
      throw Error('Missing sky variants');
    const images={};
    for(let i=0;i<pairs;i++){
      const pair={};
      for(const mode of i%2?['auto','full']:['full','auto']){
        pair[mode]=draw(e,a,mode==='full',mode==='full'?full:auto);
        if(capture && i===0)images[mode]=r.domElement.toDataURL('image/png').split(',')[1];
      }
      times.push(pair);
    }
    sun.shadow.intensity=1;
    const original=await hash(full),candidate=await hash(auto);
    let changed=0,over16=0,max=0,brighter=0,maxIncrease=0,lighter=0;
    for(let i=0;i<auto.length;i+=4){
      const dr=full[i]-auto[i],dg=full[i+1]-auto[i+1],db=full[i+2]-auto[i+2];
      const d=Math.max(Math.abs(dr),Math.abs(dg),Math.abs(db));
      if(d>0)changed++;
      if(d>16)over16++;
      if(Math.min(dr,dg,db)<0){
        brighter++;
        maxIncrease=Math.max(maxIncrease,-dr,-dg,-db);
        if(dr+dg+db<0)lighter++;
      }
      max=Math.max(max,d);
      if(auto[i+3]!==full[i+3])throw Error('Alpha changed');
    }
    if(!test){
      draw(e,a,false,full);
      if(await hash(full)!==candidate)throw Error('Unstable selected draw');
    }
    return {label,eye:e,aim:a,name,test,original,candidate,changed,over16,brighter,maxIncrease,lighter,max,times,images};
  };
  state.done=async()=>{
    preset('day');
    const after=bytes();
    draw(eye,aim,false,after);
    if(await hash(after)!==await hash(day))throw Error('Day restoration failed');
    if(meshes.some(m=>m.material.customProgramCacheKey().includes('osage-sky')))
      throw Error('Sky materials leaked to ordinary day');
    return {starts:state.starts,duration:state.duration,before:await hash(before),
      baked:await hash(state.bake.pixels),bytes:state.bake.pixels.byteLength};
  };
  return true;
}

const [debug,site,digest,out,file]=process.argv.slice(2);
const receiptBytes=await readFile(file),receipt=JSON.parse(receiptBytes);
const sha=data=>createHash('sha256').update(data).digest('hex');
assert.equal(receipt.manifest_sha256,digest);
assert.equal(receipt.pathMode,'courtyard-passy');
assert.equal(receipt.stations.length,58);
const report={manifest:digest,receipt:sha(receiptBytes),runs:[]};
const at=i=>receipt.stations[i].camera;
const poses=[
  ['return',at(37).eye,at(38).aim,'sun','',4],
  ['outward',at(31).eye,at(31).aim,'sun','',1],
  ['post',at(38).eye,[-54.29,-1.13,-86.63],'sun','',1],
  ['sunset',at(37).eye,at(38).aim,'sunset','',1],
  ['direct',at(37).eye,at(38).aim,'sun','direct',1],
  ['outwardDirect',at(31).eye,at(31).aim,'sun','direct',1],
  ['postDirect',at(38).eye,[-54.29,-1.13,-86.63],'sun','direct',1],
  ['sky',at(37).eye,at(38).aim,'sun','sky',1],
  ['unshadowed',at(37).eye,at(38).aim,'sun','unshadowed',1],
];
const tiers={};
let layout;
for(const [mode,height] of [['light',720],['full',1080]]){
  const tab=await openTab(debug,(kind,data)=>{
    if(kind==='Runtime.exceptionThrown')console.error(data.exceptionDetails.exception?.description);
  });
  const run={mode,height,views:[]};
  try{
    await tab.call('Page.enable');
    await tab.call('Runtime.enable');
    await tab.call('Emulation.setDeviceMetricsOverride',{width:480,height:360,deviceScaleFactor:1,mobile:false});
    await tab.call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:'('+observe+')()'});
    await tab.call('Page.navigate',{url:site+'/route.html?audit=sampling&sky-visibility='+mode+'&manifest=/manifests/'+digest+'.json'});
    await tab.waitFor("window.routeAudit && document.querySelector('#status')?.textContent.includes('quartier charg')");
    run.clearance=await checkBridgeClearance(tab);
    await tab.evaluate('('+setup+')(...'+JSON.stringify([at(37).eye,at(38).aim,height])+')');
    await tab.waitFor('skyTest.bake!==undefined');
    const input=await tab.evaluate(`({...skyTest.input,receivers:Array.from(skyTest.input.receivers),
      blockers:Array.from(skyTest.input.blockers)})`);
    const {receivers,blockers,axis,...budget}=input;
    const geometry={receivers:new Float64Array(receivers),blockers:new Float64Array(blockers),axis};
    if(layout)assert.deepEqual(geometry,layout);
    else layout=geometry;
    tiers[mode]=budget;
    if(mode==='light'){
      await tab.call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
      run.walk=await tab.evaluate('skyTest.walk('+JSON.stringify(at(38).eye)+')');
      const weights=run.walk.map(frame=>frame.strength[0]);
      console.log('activation',weights);
      assert.equal(weights[0],0);
      assert.equal(weights.at(-1),1);
      for(const [i,frame] of run.walk.entries()){
        assert.equal(frame.strength[0],frame.strength[1]);
        if(i)assert(weights[i]>=weights[i-1] && weights[i]-weights[i-1]<=1/6+1e-6);
      }
      await tab.call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    }
    for(const pose of poses){
      const capture=['return','post'].includes(pose[0]);
      const {images,...row}=await tab.evaluate('skyTest.measure(...'+JSON.stringify([...pose,capture])+')');
      console.log(mode,row.label,row.changed,row.over16,row.brighter,row.maxIncrease,row.lighter,row.max,row.times[0]);
      for(const [role,png] of Object.entries(images))
        await writeFile(join(out,mode+'-'+row.label+'-'+role+'.png'),Buffer.from(png,'base64'));
      for(const {full,auto} of row.times){
        assert.equal(full.calls,auto.calls);
        assert.equal(full.triangles,auto.triangles);
      }
      assert.equal(row.brighter,0);
      assert.equal(row.lighter,0);
      if(row.test==='direct')assert.equal(row.original,row.candidate);
      else assert(row.changed>0);
      run.views.push(row);
    }
    Object.assign(run,await tab.evaluate('skyTest.done()'));
    assert.equal(run.starts,1);
    assert.equal(run.before,run.views[0].original);
    assert.equal(sha(skyVisibility({...layout,...budget}).pixels),run.baked);
    report.runs.push(run);
    await writeFile(join(out,'sky.json'),JSON.stringify(report));
  }finally{await tab.close()}
}
assert.equal(layout.receivers.length,292*9);
assert.equal(layout.blockers.length,4692*9);
tiers.overhead=tiers.full;
for(const name of ['light','full']){
  tiers[name+'Raw']={...tiers[name],padding:'none'};
  tiers[name+'Constant']={...tiers[name],padding:'extend'};
}
tiers.halfSamples={...tiers.full,samples:128};
report.reference=compareSky(layout,layout.blockers.slice(0,84*9),tiers);
const {results}=report.reference;
console.log(JSON.stringify(results));
await writeFile(join(out,'sky.json'),JSON.stringify(report));
for(const mode of ['light','full']){
  assert(results[mode].all.mean<.03);
  assert(results[mode].post.mean<results.overhead.post.mean);
  for(const control of ['Raw','Constant']){
    const base=results[mode+control];
    for(const group of ['all','extra']){
      assert(results[mode][group].mean<base[group].mean);
      assert(results[mode][group].max<base[group].max);
    }
    assert.deepEqual(results[mode].span,base.span);
  }
  assert(results[mode].all.max<results[mode+'Raw'].all.max*.5);
}
