// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {openTab} from './browser-tab.mjs';
import {checkBridgeClearance} from './check-bridge-clearance.mjs';
import {MeshoptSimplifier} from 'meshoptimizer';
import * as T from 'three';
import {columnProfile} from './viaduct-profiles.mjs';
import {skyVisibility} from '../../../../crates/osage-hologram/web/sky-visibility.mjs';

function observe(){
  const post=Worker.prototype.postMessage;
  const ids=new WeakMap();
  let serial=0;
  Worker.prototype.postMessage=function(data){
    if((data?.preview || data?.recipe && data.size) && window.passes?.surfaceJobs) {
      if(!ids.has(this))ids.set(this,++serial);
      const start=performance.now(),p=data.parent;
      const length=l=>l.plane?.byteLength??(l.colour.byteLength+l.relief.byteLength);
      const row={size:data.size,copy:p?length(p):0,worker:ids.get(this)};
      if(data.preview)row.preview=data.preview.data.byteLength;
      window.passes.surfaceJobs.push(row);
      this.addEventListener('message',e=>{
        row.ms=performance.now()-start;
        row.bytes=row.preview?e.data.data.byteLength+e.data.means.byteLength:
          e.data.levels.reduce((sum,l)=>sum+length(l),0);
      },{once:true});
    }
    if(data?.blockers && data.receivers) {
      window.passes.input=structuredClone(data);
      const start=performance.now(),triangles=data.blockers.length/9;
      this.addEventListener('message',e=>{
        window.passes.field=e.data?.pixels;
        window.passes.bake={ms:performance.now()-start,triangles,
          bytes:e.data?.pixels?.byteLength};
      },{once:true});
    }
    return post.apply(this,arguments);
  };
  const events=window.__THREE_DEVTOOLS__=new EventTarget();
  events.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    const state=window.passes={r};
    const render=r.render,buffer=r.renderBufferDirect;
    r.render=function(scene,camera){
      if(!r.getRenderTarget() && camera.isPerspectiveCamera)Object.assign(state,{scene,camera});
      return render.apply(this,arguments);
    };
    r.renderBufferDirect=function(camera,scene,geometry,material,object){
      if(!state.draw)return buffer.apply(this,arguments);
      const {calls,triangles}=r.info.render;
      const result=buffer.apply(this,arguments);
      if(r.info.render.calls>calls){
        const pass=!r.getRenderTarget()?'main':material.isMeshDepthMaterial?'shadow':'mirror';
        const row=state.draw[pass]??={calls:0,triangles:0,profiles:0,ranges:0};
        row.calls+=r.info.render.calls-calls;
        row.triangles+=r.info.render.triangles-triangles;
        if(object.name==='Viaduct beams')row.beams=r.info.render.triangles-triangles;
        if(object.name==='Viaduct columns'){
          row.profiles+=r.info.render.triangles-triangles;
          row.ranges+=object.isBatchedMesh?object._multiDrawCount:object.count;
          if(object.isBatchedMesh)row.shapes=Array.from(object._multiDrawCounts.subarray(0,object._multiDrawCount),
            n=>n/3).reduce((a,n)=>(a[n]=(a[n]??0)+1,a),{});
        }
      }
      return result;
    };
  });
}

async function setup(eye,aim,height,original,study) {
  const T=await import('three');
  const state=window.passes,{r,camera,scene}=state,gl=r.getContext();
  const meshes=scene.getObjectsByProperty('isMesh',true);
  const road=meshes.find(m=>m.userData.name==='collider/road');
  const water=meshes.find(m=>m.userData.name==='water/SURF_EAU0000000000144775');
  const iron=meshes.find(m=>m.parent?.userData.name==='visual/viaduct' && m.material.name==='iron');
  const source=iron.geometry,index=source.index.array.slice();
  const width=height*16/9;
  routeAudit.freezeWalkers(true);
  r.setPixelRatio(1);
  r.setSize(width,height,false);
  camera.aspect=width/height;
  camera.updateProjectionMatrix();
  r.debug.onShaderError=(gl,p,vs,fs)=>{
    throw Error(gl.getShaderInfoLog(vs)+' '+gl.getShaderInfoLog(fs)+' '+gl.getProgramInfoLog(p));
  };
  function preset(name){
    const select=document.querySelector('#visit-condition');
    select.value=name;
    select.dispatchEvent(new Event('change'));
    if(select.value!==name)throw Error('Missing '+name);
  }
  const bytes=()=>new Uint8Array(4*width*height);
  const hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),
    x=>x.toString(16).padStart(2,'0')).join('');
  let alternative;
  const choices=new Map();
  function draw(mode,e,a,dst,w=width,h=height){
    const target=a.length===3?a:new T.Vector3(0,0,-1).applyQuaternion(new T.Quaternion(...a))
      .add(new T.Vector3(...e)).toArray();
    const river=water.material.userData.seine;
    if(river)river.dirty=true;
    if(mode==='auto')choices.clear();
    state.mode=mode;
    state.draw={};
    const start=performance.now();
    if(mode==='collapse'){mesh.visible=false;alternative.visible=true}
    try { routeAudit.setView(e,target); }
    finally { if(mode==='collapse'){mesh.visible=true;alternative.visible=false} }
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,dst);
    const ms=performance.now()-start;
    if(gl.drawingBufferWidth!==w || gl.drawingBufferHeight!==h || gl.getError()!==gl.NO_ERROR ||
        gl.isContextLost() || !dst.some(x=>x))throw Error('Invalid readback');
    const row={ms,...state.draw};
    state.draw=null;
    return row;
  }
  const day=bytes();
  draw('auto',eye,aim,day);
  if(study==='lighting'){
    const bank=meshes.find(m=>m.userData.name==='visual/Passy-bank');
    const tower=meshes.find(m=>m.userData.sourceId==='Q243');
    const original=[bank.geometry,bank.material,tower.material];
    state.restored=()=>bank.geometry===original[0] && bank.material===original[1] && tower.material===original[2];
    // Graded S6, fixed eye. Estimate the unobstructed sky row by row.
    // The box is given from the top left, readPixels starts at the bottom.
    function contrast(pixels){
      const [x0,x1,y0,y1]=[164,410,108,451].map(x=>Math.round(x*height/720));
      const offset=(x,y)=>4*((height-1-y)*width+x);
      let sum=0,above8=0,above16=0,edge=0;
      for(let y=y0;y<y1;y++){
        const left=offset(x0-1,y),right=offset(x1,y);
        for(let x=x0;x<x1;x++){
          const i=offset(x,y),t=(x-x0+1)/(x1-x0+1);
          let peak=0;
          for(let k=0;k<3;k++){
            const delta=pixels[i+k]-(pixels[left+k]*(1-t)+pixels[right+k]*t);
            sum+=delta*delta;
            peak=Math.max(peak,Math.abs(delta));
          }
          if(x<x0+5 || x>=x1-5)edge=Math.max(edge,peak);
          if(peak>8)above8++;
          if(peak>16)above16++;
        }
      }
      if(edge>1 || !above16)throw Error('Landmark or clear sky missing from the contrast check');
      return {rms:Math.sqrt(sum/(3*(x1-x0)*(y1-y0))),above8,above16};
    }
    state.light=async(label,e,a,name)=>{
      if(name!==document.querySelector('#visit-condition').value)preset(name);
      const pixels=bytes();
      const pass=draw('auto',e,a,pixels);
      const uniforms=m=>r.properties.get(m.material).uniforms;
      if(uniforms(road)?.osageSkyStrength?.value!==1)throw Error('Missing ground light');
      const hooks=[!!uniforms(bank)?.osageMeadowSeed,!!uniforms(mesh)?.osageGlossSky,!!uniforms(tower)?.osageFogSlopes,
        !!uniforms(mesh)?.osagePaintSeed,!!uniforms(mesh)?.osageGlossHalfWidth];
      const png=r.domElement.toDataURL().split(',')[1];
      const lattice=['foot','low'].includes(label)?contrast(pixels):undefined;
      return {label,pass,hooks,png,lattice,hash:await hash(pixels)};
    };
  }
  if(study==='aggregate'){
    state.surfaceJobs=[];
    const search=new URL(location.href).searchParams;
    const control=!search.has('road-surface'), varied=search.get('road-grain')==='varied';
    state.park=()=>{
      const m=road.material, uniforms=r.properties.get(m).uniforms;
      preset('day');
      if(road.material===m)throw Error('Sunlit variant still active');
      r.setSize(160,90,false);
      for(let i=0;i<24;i++)routeAudit.setView(eye,aim);
      if(m.map.image.width!==1 || uniforms.map.value!==m.map ||
          uniforms.bumpMap.value!==m.bumpMap || uniforms.roughnessMap.value!==m.roughnessMap)
        throw Error('Dormant copy retained an evicted plane');
      r.setSize(width,height,false);
      preset('sun');
      routeAudit.setView(eye,aim);
      if(road.material!==m || m.map.image.width!==1 || gl.getError()!==gl.NO_ERROR)
        throw Error('Failed to revive the cached material on its provisional tint');
    };
    state.deck=async(label,e,a,name)=>{
      if(name!==document.querySelector('#visit-condition').value)preset(name);
      const pixels=bytes();
      const pass=draw('auto',e,a,pixels);
      const m=road.material, uniforms=r.properties.get(m).uniforms;
      if(!!uniforms?.osageGreen===control || uniforms.osageSkyStrength?.value!==1 ||
          uniforms.map.value!==m.map)throw Error('Missing aggregate under sky shading');
      if(!!uniforms.osagePhase!==varied)throw Error('Unexpected aggregate coordinates');
      const detailed=!!m.bumpMap;
      if(detailed && (m.roughnessMap!==m.map || m.bumpMap!==m.map ||
          uniforms.bumpMap.value!==m.map || uniforms.roughnessMap.value!==m.map ||
          m.bumpScale!==.003))throw Error('Stale aggregate relief');
      const png=r.domElement.toDataURL().split(',')[1];
      const levels=[];
      for(const {width,data} of m.map.mipmaps)levels.push([width,await hash(data)]);
      const cap=r.capabilities.getMaxAnisotropy(),filter=m.map.anisotropy;
      return {label,pass,levels,detailed,filter,cap,key:m.customProgramCacheKey(),hash:await hash(pixels),png};
    };
  }
  if(study==='bank' || study==='stream'){
    const bank=meshes.find(m=>m.userData.name==='visual/Eiffel-bank');
    const tower=meshes.find(m=>m.userData.name==='visual/Eiffel');
    state.bank={bank,tower,source:bank.geometry,material:bank.material,landmark:tower.material,preset};
    if(study==='stream') state.surfaceJobs=[];
  }
  const kit=original && study!=='film'?null:await import('/route/viaduct-profiles.mjs');
  const placements=kit?.columnLayout(iron).matrices;
  if(kit)state.matrices=placements.map(m=>
    new T.Matrix4().multiplyMatrices(iron.matrixWorld,m).toArray());
  const t=performance.now();
  preset('sun');
  const prepare=performance.now()-t;
  const mesh=scene.getObjectByName('Viaduct columns');
  if(original===!!mesh || !original && !mesh.visible)throw Error('Wrong model');
  state.motion={draw,bytes,hash,mesh,placements,kit,width,height};
  if(mesh?.isBatchedMesh){
    const select=mesh.onBeforeRender;
    state.motion.select=select;
    mesh.onBeforeRender=function(...args){
      if(state.mode==='auto'){
        select.apply(this,args);
        choices.set(!!r.getRenderTarget(),Array.from({length:mesh.instanceCount},(_,i)=>mesh.getGeometryIdAt(i)));
        return;
      }
      // Reuse the last adaptive mirror in the crossed draw. A fresh
      // selection here would advance the camera's hysteresis history.
      const reflected=state.mode==='crossed' && r.getRenderTarget();
      const ids=reflected?choices.get(true):null;
      if(reflected && !ids)throw Error('Missing adaptive mirror choices');
      const fixed=state.mode==='full' || state.mode==='crossed'?0:1;
      for(let i=0;i<mesh.instanceCount;i++)mesh.setGeometryIdAt(i,ids?ids[i]:fixed);
      T.BatchedMesh.prototype.onBeforeRender.apply(this,args);
    };
    // Keep exactly the levels chosen by the production path for this
    // eye and its mirror. The alternate indices borrow the full vertices.
    state.collapse=indices=>{
      const base=kit.columnProfile(0);
      alternative=new T.BatchedMesh(mesh.instanceCount,3*base.attributes.position.count,
        base.index.count+indices[0].length+indices[1].length,mesh.material);
      alternative.name=mesh.name;
      alternative.sortObjects=false;
      alternative.receiveShadow=true;
      alternative.visible=false;
      alternative.addGeometry(base);
      for(const index of indices)alternative.addGeometry(base.clone().setIndex(index));
      for(let i=0;i<mesh.instanceCount;i++){
        const m=new T.Matrix4();
        mesh.getMatrixAt(i,m);
        alternative.setMatrixAt(alternative.addInstance(0),m);
      }
      alternative.onBeforeRender=function(...args) {
        choices.get(!!r.getRenderTarget()).forEach((id,i)=>alternative.setGeometryIdAt(i,id));
        T.BatchedMesh.prototype.onBeforeRender.apply(this,args);
      };
      iron.add(alternative);
    };
  }
  const cold=draw('auto',eye,aim,bytes());
  state.sample=async(label,e,a,name,repeats)=>{
    if(name!==document.querySelector('#visit-condition').value)preset(name);
    const buffers={auto:bytes()},png={},hashes={},draws=[];
    if(!original)buffers.full=bytes();
    if(study==='grids')buffers.crossed=bytes();
    if(!original && study!=='grids')Object.assign(buffers,{fixed:bytes(),collapse:bytes()});
    const first=draw('auto',e,a,buffers.auto);
    if(r.properties.get(road.material).uniforms?.osageSkyStrength?.value!==1)
      throw Error('Sky visibility was not applied');
    for(let i=0;i<repeats;i++){
      const row={};
      const order=Object.keys(buffers);
      for(const mode of i%2?order.reverse():order){
        row[mode]=draw(mode,e,a,buffers[mode]);
        if(i===0 && (mode==='auto' || (study==='grids' && mode==='full')))
          png[mode]=r.domElement.toDataURL('image/png').split(',')[1];
      }
      draws.push(row);
    }
    function compare(b,ref=buffers.full){
      let changed=0,over16=0,total=0,max=0,centre=0;
      for(let i=0;i<b.length;i+=4){
        if(b[i+3]!==ref[i+3])throw Error('Alpha changed');
        const d=Math.max(Math.abs(b[i]-ref[i]),Math.abs(b[i+1]-ref[i+1]),Math.abs(b[i+2]-ref[i+2]));
        if(d>0)changed++;
        if(d>0 && Math.abs(i/4%width-width/2)<width*.025 && Math.abs(Math.floor(i/4/width)-height/2)<height*.21)centre++;
        if(d>16)over16++;
        max=Math.max(max,d);
        total+=d;
      }
      return {changed,over16,max,total,centre};
    }
    for(const mode of Object.keys(buffers))hashes[mode]=await hash(buffers[mode]);
    const differences={};
    if(!original)for(const mode of Object.keys(buffers))
      if(mode!=='full')differences[mode]=compare(buffers[mode]);
    if(buffers.crossed){
      const {auto,full,crossed}=buffers;
      differences.direct=compare(auto,crossed);
      const parts=differences.parts={main:0,mirror:0,mixed:0};
      for(let i=0;i<auto.length;i+=4){
        const same=b=>crossed[i]===b[i] && crossed[i+1]===b[i+1] && crossed[i+2]===b[i+2];
        if(Math.max(Math.abs(auto[i]-full[i]),Math.abs(auto[i+1]-full[i+1]),
          Math.abs(auto[i+2]-full[i+2]))>16)
          parts[same(full)?'main':same(auto)?'mirror':'mixed']++;
      }
    }
    return {label,first,draws,hashes,differences,png};
  };
  state.done=async()=>{
    preset('day');
    const after=bytes();
    draw('auto',eye,aim,after);
    if(state.restored && !state.restored())throw Error('Failed to restore shared materials');
    if(await hash(after)!==await hash(day) || mesh?.visible || source!==iron.geometry ||
        index.some((n,i)=>n!==iron.geometry.index.array[i]))throw Error('Day restoration failed');
    return hash(day);
  };
  return {prepare,cold,batched:!!mesh?.isBatchedMesh,count:mesh?.instanceCount??mesh?.count};
}

async function simplify(){
  await MeshoptSimplifier.ready;
  const g=columnProfile(0),{position,color,normal}=g.attributes;
  const data=new Float32Array(6*position.count);
  for(let i=0;i<position.count;i++){
    data.set(normal.array.subarray(i*3,i*3+3),6*i);
    data.set(color.array.subarray(i*3,i*3+3),6*i+3);
  }
  return [1,2].map(level=>{
    const goal=columnProfile(level).index.count;
    const [reduced,error]=MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(g.index.array),
      position.array,3,data,6,[.5,.5,.5,1,1,1],null,goal,1,['Permissive','Prune']);
    return {goal:goal/3,triangles:reduced.length/3,error,index:Array.from(reduced)};
  });
}

// Rebuild the worker input from the recorded static transforms. Require
// identical triangle coordinates before replacing only the column ranges.
function compareSky(input,matrices,hash) {
  assert.equal(input.supports.length,matrices.length);
  input.supports=input.supports.map(loop=>{
    assert.equal(loop.length,42);
    return Float64Array.from(loop);
  });
  function faces(level) {
    const g=columnProfile(level),p=new T.Vector3(),m=new T.Matrix4();
    const out=new Float64Array(matrices.length*g.index.count*3);
    let at=0;
    for(const a of matrices){
      m.fromArray(a);
      for(const i of g.index.array){
        p.fromBufferAttribute(g.attributes.position,i).applyMatrix4(m).toArray(out,at);
        at+=3;
      }
    }
    return out;
  }
  const envelope=faces(3),solid=faces(1),all=new Float64Array(input.blockers);
  const start=all.findIndex((v,i)=>i%9===0 && Math.abs(v-envelope[0])<1e-9 &&
    Math.abs(all[i+1]-envelope[1])<1e-9 && Math.abs(all[i+2]-envelope[2])<1e-9);
  assert(start>=0,'Missing column envelope');
  const end=start+envelope.length;
  assert(end<=all.length);
  const mismatch=envelope.findIndex((v,i)=>Math.abs(all[start+i]-v)>1e-9);
  assert.equal(mismatch,-1,'Unexpected column at offset '+mismatch);
  const longer=new Float64Array(all.length-envelope.length+solid.length);
  longer.set(all.subarray(0,start));longer.set(solid,start);longer.set(all.subarray(end),start+solid.length);
  const receivers=new Float64Array(input.receivers);
  function time(blockers,localBounds){
    const t=performance.now();
    const field=skyVisibility({...input,receivers,blockers,localBounds});
    return {...field,ms:performance.now()-t};
  }
  const whole=time(all,false),lean=time(all,true),ref=time(longer,true);
  assert.equal(sha(whole.pixels),hash);
  assert.equal(sha(lean.pixels),hash);
  const contacts=new Set();
  for(const a of matrices) {
    const x=a[12],z=a[14];
    const sample=(axis,n)=>Math.floor((axis[0]*x+axis[1]*z+axis[2])*n);
    const i=sample(lean.u,lean.columns),j=sample(lean.v,lean.rows);
    for(let dz=-6;dz<=6;dz++)for(let dx=-6;dx<=6;dx++)
      contacts.add((j+dz)*lean.columns+i+dx);
  }
  function errors(indices) {
    const v=Array.from(indices,i=>Math.abs(lean.pixels[i]-ref.pixels[i])/255).sort((a,b)=>a-b);
    return {count:v.length,mean:v.reduce((a,b)=>a+b,0)/v.length,p95:v[Math.ceil(.95*v.length)-1],max:v.at(-1)};
  }
  return {whole:whole.ms,lean:lean.ms,reference:ref.ms,triangles:longer.length/9,
    all:errors(lean.pixels.keys()),feet:errors(contacts)};
}

const [debug,site,digest,out,file,task='profiles']=process.argv.slice(2);
const bounded=['window','receiver','occluder','samples','sample-motion','reconstruct','grove',
  'foliage','foliage-budget','turn-resolution','turn-trees'].includes(task);
const study=bounded?'bank':['resize','travel'].includes(task)?'motion':task;
assert(['profiles','motion','film','grids','bank','stream','aggregate','lighting','viewport'].includes(study));
const receiptBytes=await readFile(file),receipt=JSON.parse(receiptBytes);
const sha=data=>createHash('sha256').update(data).digest('hex');
assert.equal(receipt.manifest_sha256,digest);
assert.equal(receipt.pathMode,'courtyard-passy');
assert.equal(receipt.stations.length,58);
const report={manifest:digest,receipt:sha(receiptBytes),runs:[]};
const reduced=study==='profiles'?await simplify():null;
if(reduced)report.simplifier=reduced.map(({goal,triangles,error})=>({goal,triangles,error}));
const at=i=>receipt.stations[i].camera;
const poses=[
  ['return',at(37).eye,at(38).aim,'sun',4],
  ['outward',at(31).eye,at(31).aim,'sun',1],
  ['post',at(38).eye,[-54.29,-1.13,-86.63],'sun',1],
  ['foot',[-59.25,.514,-91.03],[-54.29,1.35,-89.995],'sun',1],
  ['sunset',at(37).eye,at(38).aim,'sunset',1],
];
const sizes=study==='viewport'?[]:study==='grids'?[['full',720],['full',1080],['full',1440]]:
  study==='film'?[['full',1080]]:[['light',720],['full',1080]];
if(bounded && task!=='window')sizes.push(['full',1440]);
if(task==='turn-trees')sizes.splice(0,sizes.length,['full',720]);
if(study==='aggregate')sizes.splice(0,sizes.length,
  ...sizes.flatMap(([m,h])=>[[m,h,true],[m,h,false],[m,h,false,4,true]]),['full',1080,false,5]);
if(study==='lighting')sizes.splice(0,sizes.length,
  ...['base','all','alternate','balanced','paint','meadow','gloss','fog'].flatMap(effect=>sizes.map(([m,h])=>[m,h,effect])));
if(task==='foliage-budget')sizes.push(['full',720],['light',1080],['light',1440]);
for(const [mode,height,control,filter=4,varied=false] of sizes)for(const original of ['motion','grids','bank','stream','aggregate','lighting'].includes(study)?[false]:[true,false]){
  const tab=await openTab(debug,(kind,data)=>{
    if(kind==='Runtime.exceptionThrown')console.error(data.exceptionDetails.exception?.description);
  });
  const run={mode,height,original,views:[]};
  try{
    await tab.call('Page.enable');
    await tab.call('Runtime.enable');
    await tab.call('Emulation.setDeviceMetricsOverride',{width:480,height:360,deviceScaleFactor:1,mobile:false});
    await tab.call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:'('+observe+')()'});
    const url=new URL('/route.html',site);
    url.searchParams.set('audit','sampling');
    url.searchParams.set('sky-visibility',mode);
    if(!original)url.searchParams.set('bridge-profiles',mode);
    if(study==='lighting' && control!=='base'){
      url.searchParams.set('surface-light',['alternate','balanced'].includes(control)?'all':control);
      if(control==='alternate')url.searchParams.set('surface-detail',mode==='full'?'light':'full');
      if(control==='balanced')url.searchParams.set('surface-detail','balanced');
    }
    if(study==='bank')url.searchParams.set('river-masonry',mode);
    if(bounded)url.searchParams.set('reflection-window','auto');
    if(task==='occluder')url.searchParams.set('early-depth','auto');
    if(task==='samples')url.searchParams.set('reflection-samples','auto');
    if(task==='sample-motion')url.searchParams.set('reflection-samples','motion');
    if(task==='reconstruct')url.searchParams.set('walk-reconstruct','adaptive');
    if(task==='turn-resolution' || task==='turn-trees')url.searchParams.set('walk-motion-budget','60');
    if(task==='grove')url.searchParams.set('distant-trees','cards');
    if(task==='foliage' || task==='turn-trees'){
      url.searchParams.set('distant-trees','directional');
      url.searchParams.set('tree-reflection','sorted');
    }
    if(task==='foliage-budget')url.searchParams.set('distant-trees','auto');
    if(study==='stream')url.searchParams.set('river-masonry','auto');
    if(study==='aggregate' && !control)url.searchParams.set('road-surface',mode);
    if(filter===5)url.searchParams.set('road-filter','5');
    if(varied)url.searchParams.set('road-grain','varied');
    if(study==='bank' || study==='stream') {
      url.searchParams.set('height-filter','paired');
      url.searchParams.set('stone-colour','varied');
    }
    url.searchParams.set('manifest','/manifests/'+digest+'.json');
    await tab.call('Page.navigate',{url:url.href});
    await tab.waitFor("window.routeAudit && document.querySelector('#status')?.textContent.includes('quartier charg')");
    if(['profiles','grids','motion','film'].includes(study))run.clearance=await checkBridgeClearance(tab);
    Object.assign(run,await tab.evaluate('('+setup+')(...'+JSON.stringify([at(37).eye,at(38).aim,height,original,study])+')'));
    console.log(mode,run.batched,run.count,run.prepare,run.cold);
    if(!original){
      assert(run.batched,'The matched comparison requires WEBGL_multi_draw');
      assert.equal(run.count,78);
      assert.equal(run.cold.shadow.profiles,78*columnProfile(1).index.count/3);
      assert.equal(run.cold.shadow.ranges,78);
      assert.equal(Object.keys(run.cold.shadow.shapes).length,1);
      assert(run.cold.shadow.beams>0);
      if(reduced)await tab.evaluate('passes.collapse('+JSON.stringify(reduced.map(r=>r.index))+')');
    }
    await tab.waitFor('passes.bake!==undefined');
    run.bake=await tab.evaluate('passes.bake');
    console.log(run.bake);
    assert.equal(run.bake.bytes,mode==='light'?192*1024:384*1024);
    if(study==='grids'){
      const base=report.runs[0];
      run.field=sha(Buffer.from(await tab.evaluate('Array.from(passes.field)')));
      if(base){
        assert.deepEqual(run.clearance,base.clearance);
        assert.equal(run.field,base.field);
        assert.deepEqual(run.cold.shadow,base.cold.shadow);
      }
      for(const [label,eye,aim,name] of poses){
        const {png,...row}=await tab.evaluate('passes.sample(...'+JSON.stringify([label,eye,aim,name,1])+')');
        const {full,auto,crossed}=row.draws[0],reference=base?.views[run.views.length];
        if(row.first.shadow){
          assert.equal(row.first.shadow.ranges,run.cold.shadow.ranges);
          assert.deepEqual(row.first.shadow.shapes,run.cold.shadow.shapes);
        }
        for(const draw of [full,auto,crossed])assert.equal(draw.shadow,undefined);
        assert.deepEqual(crossed.main,full.main);
        assert.deepEqual(crossed.mirror,auto.mirror);
        const {main,mirror,mixed}=row.differences.parts;
        assert.equal(main+mirror+mixed,row.differences.auto.over16);
        for(const pass of ['main','mirror']){
          assert.equal(auto[pass].calls,full[pass].calls);
          assert.equal(auto[pass].triangles-auto[pass].profiles,full[pass].triangles-full[pass].profiles);
          assert.deepEqual(row.first[pass],auto[pass]);
          if(reference)assert.deepEqual(full[pass],reference.draws[0].full[pass]);
        }
        for(const role of ['full','auto'])
          await writeFile(join(out,height+'-'+label+'-'+role+'.png'),Buffer.from(png[role],'base64'));
        run.views.push({...row,eye,aim,name});
        console.log(height,label,auto.main.profiles,full.main.profiles,row.differences.auto.over16);
      }
      run.day=await tab.evaluate('passes.done()');
      report.runs.push(run);
      await writeFile(join(out,'grids.profiles.json'),JSON.stringify(report));
      continue;
    }
    if(!reduced){
      if(task==='resize' || task==='travel'){
        const {measureResize}=await import('./check-bridge-resize.mjs');
        run[task]=await measureResize(tab,at,mode,task==='travel');
      }else if(study==='lighting'){
        run.effect=control;
        const baseline=report.runs.find(a=>a.mode===mode && a.effect==='base');
        const [,e,a]=poses[3],views=[poses[0],poses[3]];
        const combined=['all','alternate','balanced'].includes(control);
        const detailed=control==='alternate'?mode!=='full':control!=='balanced' && mode==='full';
        // The approach changes retained column detail. Give every
        // treatment the same camera history before comparing passes.
        for(const angle of [-15,15]){
          const aim=new T.Vector3(...a).sub(new T.Vector3(...e))
            .applyAxisAngle(new T.Vector3(0,1,0),angle*Math.PI/180).add(new T.Vector3(...e));
          views.push(['yaw'+angle,e,aim.toArray(),'sun']);
        }
        views.push(['close',e.map((v,i)=>.3*v+.7*a[i]),a,'sun']);
        views.push(['low',e,a,'sunset'],poses[0]);
        for(const pose of views){
          const {png,...row}=await tab.evaluate('passes.light(...'+JSON.stringify(pose)+')');
          if(row.label==='foot'){
            assert.deepEqual(row.hooks,[...['meadow','gloss','fog'].map(x=>combined||control===x),
              control==='paint'||combined&&detailed,control==='balanced'||(combined||control==='gloss')&&detailed]);
            if(baseline && control!=='paint')assert.notEqual(row.hash,baseline.views[1].hash);
          }
          if(baseline){
            // Only the second return refreshes shadows after sunset.
            const ref=row.label==='return' && run.views.length?baseline.views.at(-1):
              baseline.views.find(v=>v.label===row.label);
            assert.equal(ref.label,row.label);
            for(const pass of ['main','mirror','shadow'])assert.deepEqual(row.pass[pass],ref.pass[pass]);
            if(row.lattice){
              if(combined || control==='fog')
                console.log(mode,control,row.label,'contrast',row.lattice.rms/ref.lattice.rms,
                  'above16',row.lattice.above16/ref.lattice.above16);
              else assert.deepEqual(row.lattice,ref.lattice);
            }
            if(row.label==='close' && control==='paint')assert.notEqual(row.hash,ref.hash);
          }
          if(row.label==='return' && run.views.length)assert.equal(row.hash,run.views[0].hash);
          else await writeFile(join(out,mode+'-'+control+'-'+row.label+'.png'),Buffer.from(png,'base64'));
          run.views.push(row);
          console.log(mode,control,row.label,row.hash);
        }
      }else if(study==='aggregate'){
        const {surfacePlane}=await import('../../../../crates/osage-procedural/web/surface.mjs');
        run.control=control;
        run.filter=filter;
        run.varied=varied;
        const full=mode==='full',steps=full?[64,128,256,512]:[64,128];
        const recipe={version:1,room:127,material:'aggregate'};
        const expected=control?[]:surfacePlane(recipe,steps.at(-1),full).levels.map(l=>[l.size,sha(l.plane)]);
        async function promote(offset){
          for(const i of steps.keys()){
            if(!control)await tab.waitFor('passes.surfaceJobs['+(i+offset)+']?.bytes>0');
            await tab.evaluate('passes.motion.draw("auto",'+JSON.stringify(poses[0][1])+','+
              JSON.stringify(poses[0][2])+',passes.motion.bytes())');
          }
        }
        await promote(0);
        run.jobs=await tab.evaluate('passes.surfaceJobs');
        assert.deepEqual(run.jobs.map(j=>[j.size,j.worker]),control?[]:steps.map(n=>[n,1]));
        assert.deepEqual(run.jobs.map(j=>j.copy),control?[]:steps.map(n=>n===64?0:(n/2)**2*(full?4:2)));
        for(const pose of [poses[0],poses[3],poses[4],poses[0]]){
          const {png,...row}=await tab.evaluate('passes.deck(...'+JSON.stringify(pose)+')');
          assert.equal(row.detailed,!control && full);
          assert.equal(row.filter,Math.min(filter,control?row.cap:Math.max(1,row.cap)));
          assert.deepEqual(row.levels,expected);
          if(!control){
            // The projection trial changes only the coordinates on the packed plane.
            const baseline=report.runs.find(r=>r.mode===mode && r.control!==varied && !r.varied);
            const ref=baseline.views[run.views.length];
            assert.notEqual(row.hash,ref.hash);
            for(const pass of ['main','shadow','mirror'])assert.deepEqual(row.pass[pass],ref.pass[pass]);
          }
          if(row.label==='return' && run.views.length)assert.equal(row.hash,run.views[0].hash);
          else {
            const suffix=control?'-control':varied?'-varied':filter===5?'-af5':'';
            await writeFile(join(out,mode+'-'+row.label+suffix+'.png'),Buffer.from(png,'base64'));
          }
          run.views.push(row);
          console.log(mode,row.label,row.key,row.hash);
        }
        if(!control){
          await tab.evaluate('passes.park()');
          await promote(steps.length);
          const again=await tab.evaluate('passes.deck(...'+JSON.stringify(poses[0])+')');
          assert.deepEqual(again.levels,expected);
          assert.equal(again.hash,run.views[0].hash);
          run.revived=again.hash;
        }
      }else if(study==='stream'){
        const {measureStream}=await import('./check-surface-stream.mjs');
        await measureStream(tab,out,run);
      }else if(task==='window'){
        const {measureWindow}=await import('./check-reflection-window.mjs');
        await measureWindow(tab,run,poses);
      }else if(task==='receiver'){
        const {measureReceiver}=await import('./check-reflection-receiver.mjs');
        await measureReceiver(tab,run,receipt.stations.map(s=>s.camera));
      }else if(task==='occluder'){
        const {measureDepth}=await import('./check-early-depth.mjs');
        await measureDepth(tab,run,receipt.stations.map(s=>s.camera),poses);
      }else if(task==='samples'){
        const {measureSamples}=await import('./check-reflection-samples.mjs');
        await measureSamples(tab,run,receipt.stations.map(s=>s.camera),poses);
      }else if(task==='sample-motion'){
        const {measureMotion}=await import('./check-reflection-samples.mjs');
        await measureMotion(tab,run,receipt.stations.map(s=>s.camera),poses);
      }else if(task==='reconstruct'){
        const {measureReconstruction}=await import('./check-reconstruction.mjs');
        await measureReconstruction(tab,run,poses);
      }else if(task==='turn-resolution' || task==='turn-trees'){
        const {measureTurnResolution}=await import('./check-turn-resolution.mjs');
        await measureTurnResolution(tab,run,poses,out,task==='turn-trees');
      }else if(task==='grove'){
        const {measureGrove}=await import('./check-distant-grove.mjs');
        await measureGrove(tab,out,run,poses);
      }else if(task==='foliage'){
        const {measureFoliage}=await import('./check-foliage.mjs');
        await measureFoliage(tab,out,run,poses);
      }else if(task==='foliage-budget'){
        const {measureFoliageBudget}=await import('./check-foliage-budget.mjs');
        await measureFoliageBudget(tab,out,run,poses);
      }else if(study==='bank'){
        const {measureBank}=await import('./check-bridge-bank.mjs');
        await measureBank(tab,out,run);
      }else{
        const {measure,film}=await import('./check-bridge-motion.mjs');
        if(study==='motion')await measure(tab,at,run);
        else await film(tab,out,run);
      }
      run.day=await tab.evaluate('passes.done()');
      if(study==='lighting' && control!=='base')
        assert.equal(run.day,report.runs.find(a=>a.mode===mode && a.effect==='base').day);
      if(study==='aggregate' && !control)assert.equal(run.day,report.runs.at(-1).day);
      if(study==='film' && !original){
        const before=report.runs.at(-1);
        assert.equal(run.day,before.day);
        for(const [i,row] of run.views.entries()){
          assert.deepEqual(row.eye,before.views[i].eye);
          assert.deepEqual(row.target,before.views[i].target);
          assert.notEqual(row.hash,before.views[i].hash);
        }
      }
      report.runs.push(run);
      await writeFile(join(out,task+'.profiles.json'),JSON.stringify(report));
      continue;
    }
    for(const pose of poses){
      const {png,...row}=await tab.evaluate('passes.sample(...'+JSON.stringify(pose)+')');
      for(const [role,image] of Object.entries(png))
        await writeFile(join(out,mode+'-'+row.label+'-'+(original?'original':role)+'.png'),Buffer.from(image,'base64'));
      if(!original){
        if(row.label==='foot')assert.equal(row.differences.auto.centre,0);
        for(const draw of row.draws){
          const {auto,full,collapse}=draw;
          for(const pass of ['main','mirror']){
            if(!full[pass]?.profiles)continue;
            assert.equal(auto[pass].calls,full[pass].calls);
            assert.equal(auto[pass].ranges,full[pass].ranges);
            assert.equal(auto[pass].profiles,collapse[pass].profiles);
            assert.equal(auto[pass].triangles,collapse[pass].triangles);
            assert.equal(auto[pass].beams,run.cold.shadow.beams);
          }
          if(row.label==='return'){
            assert(auto.main.profiles<.4*full.main.profiles);
            assert(auto.mirror.profiles<.4*full.mirror.profiles);
            assert.notDeepEqual(auto.main.shapes,auto.mirror.shapes);
            if(height===1080)assert(row.differences.auto.over16<1920*1080*.001);
          }
        }
      }
      console.log(mode,row.label,row.differences,JSON.stringify(row.draws[0]));
      run.views.push(row);
    }
    run.day=await tab.evaluate('passes.done()');
    if(!original){
      const {input,matrices,field}=await tab.evaluate(`({
        input:{...passes.input,receivers:Array.from(passes.input.receivers),blockers:Array.from(passes.input.blockers),
          supports:passes.input.supports.map(loop=>Array.from(loop))},
        matrices:passes.matrices,field:Array.from(passes.field)
      })`);
      run.field=sha(Buffer.from(field));
      // D-1219. The independent footprint calculation used the lower
      // ring of each upright. Replaying a misplaced loop in both the
      // worker and the reference must not let the old dark fringe pass.
      if(digest==='6a9de9a95b1faec19c62ed3e9e76efccdb9cedc31bbfb15a5f41b5b663bd482e'){
        assert.equal(run.field,mode==='light'
          ? '5d5b6f3a4fbcae349ac91bc205dcf0f51eee0b726451e7b75b9db923658cfee9'
          : '8a16692e2c6caa55d87b899868bc5a7e255b6030090aa002840351da9c865e1f');
      }
      console.log('Recompute sky',run.field);
      run.sky=compareSky(input,matrices,run.field);
      console.log(run.sky);
      assert.equal(run.day,report.runs.at(-1).day);
      assert(run.sky.all.mean<.005);
      assert(run.sky.feet.max<.04);
    }
    report.runs.push(run);
    await writeFile(join(out,'profiles.json'),JSON.stringify(report));
  }finally{await tab.close()}
}

if(task==='reconstruct' || task==='viewport'){
  const {checkMovingCanvas}=await import('./check-reconstruction.mjs');
  report.movement=[];
  for(const method of [null,'bounded','hermite','adaptive','area','turn']){
    const row=await checkMovingCanvas(openTab,debug,site,digest,method);
    report.movement.push(row);
    console.log('moving viewport',method,row.turn);
  }
  if(task==='viewport'){
    report.feedback=[];
    for(const mode of ['programmed','retry','observed','relaxed','absent']){
      const row=await checkMovingCanvas(openTab,debug,site,digest,null,mode);
      report.feedback.push(row);
      console.log('GPU feedback',mode,row.transitions,row.samples.length);
    }
    report.turn=await checkMovingCanvas(openTab,debug,site,digest,'turn','programmed');
    console.log('Turn pass across grids',report.turn.transitions);
    const {measurePresentation}=await import('./check-bridge-travel.mjs');
    const tab=await openTab(debug);
    try{
      report.presentation=await measurePresentation(tab,observe,site,digest,at);
    }finally{await tab.close();}
    console.log('Presented column triangles',report.presentation.output.map(row=>row.triangles));
  }
  await writeFile(join(out,task+'.profiles.json'),JSON.stringify(report));
  for(const {method,frames} of report.movement)for(const frame of frames){
    const source=frame.copy??frame.size,viewport=[0,0,...source];
    assert.deepEqual(frame.viewports,[viewport,viewport],'Unexpected scene viewport for '+method);
    assert.equal(frame.detailHeight,source[1],'Stale detail height for '+method);
  }
}
