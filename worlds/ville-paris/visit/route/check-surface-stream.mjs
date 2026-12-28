// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {measureSurfaceRoom} from '../../../../crates/osage-procedural/web/check-surface-room.mjs';

async function measure(cap) {
  const T=await import('three');
  const {scene,r,camera,motion}=window.passes;
  const {bank,source,material,tower,landmark}=passes.bank;
  const {draw,bytes,hash,width,height}=motion;
  const {surfaceTile}=await import('/crates/osage-procedural/web/surface.mjs');
  const {surfaceMaps}=await import('/crates/osage-procedural/web/surface-maps.mjs');
  const {bankRecipe,bankBounds,bankProfile}=await import('/route/river-masonry.mjs');
  const {surfaceCellView}=await import('/crates/osage-procedural/web/surface-view.mjs');
  const gl=r.getContext();
  const water=scene.getObjectsByProperty('isMesh',true)
    .find(m=>m.userData.name==='water/SURF_EAU0000000000144775');
  const far=[[-59.25,.514,-91.03],[507,99,-286]];
  const near=[[144.7,-2.36,-149.25],[146.89,-2.46,-148.13]];
  const wall=()=>bank.getObjectByName('River masonry');
  const frame=bytes(), previous=bytes(), settled=bytes(), ref=bytes();
  const rows=[],png={}, references={};
  let reference, uploads=[], draws=[], before, reflection;
  const init=r.initTexture;
  r.initTexture=function(map){
    const t=performance.now();
    const result=init.call(this,map);
    const length=map.mipmaps.reduce((s,m)=>s+m.data.byteLength,0);
    uploads.push({bytes:length,ms:performance.now()-t});
    return result;
  };
  function difference(a,b) {
    let count=0,over8=0,sum=0,max=0;
    for(let i=0;i<a.length;i+=4) {
      const d=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]));
      count+=d>0;
      over8+=d>8;
      max=Math.max(max,d);
      sum+=d;
    }
    return {count,over8,max,mean:sum/(width*height)};
  }
  function floor(map) {
    const handle=r.properties.get(map).__webglTexture;
    r.state.activeTexture(gl.TEXTURE0);
    r.state.bindTexture(gl.TEXTURE_2D,handle,gl.TEXTURE0);
    if(gl.getParameter(gl.TEXTURE_BINDING_2D)!==handle)throw Error('Wrong texture for mip check');
    const value=gl.getTexParameter(gl.TEXTURE_2D,gl.TEXTURE_MIN_LOD);
    r.state.unbindTexture();
    return Math.max(value,0);
  }
  // Measure the wall alone through the actual oblique reflection
  // frustum. Keep the extra draw outside the measured route.
  function footprint() {
    const {view,viewport}=reflection;
    const {z:w,w:h}=viewport;
    const {geometry,matrixWorld,material}=wall();
    const profile=bankProfile(source,bank.worldToLocal(water.getWorldPosition(new T.Vector3())).y);
    const project=surfaceCellView(geometry,8,bankBounds(profile));
    profile.wall.dispose();
    profile.grass.dispose();
    const work={};
    const step=project({getCurrentViewport:out=>out.copy(viewport)},view,wall(),work);
    const scene=new T.Scene(),target=new T.WebGLRenderTarget(w,h);
    scene.background=new T.Color(0);
    const mask=new T.Mesh(geometry,new T.MeshBasicMaterial({toneMapped:false,side:material.side}));
    mask.matrixAutoUpdate=false;
    mask.matrix.copy(matrixWorld);
    scene.add(mask);
    const old=r.getRenderTarget(),pixels=new Uint8Array(4*w*h);
    try {
      r.setRenderTarget(target);
      r.render(scene,view);
      r.readRenderTargetPixels(target,0,0,w,h,pixels);
      if(gl.getError()!==gl.NO_ERROR || gl.isContextLost())throw Error('Invalid wall mask');
      let covered=0;
      for(let i=0;i<pixels.length;i+=4)covered+=Number(pixels[i]>0);
      return {width:w,height:h,covered,estimate:work.area,step};
    } finally {
      r.setRenderTarget(old);
      mask.material.dispose();
      target.dispose();
    }
  }
  async function step(label,pose) {
    await new Promise(resolve=>setTimeout(resolve,0));
    draws=[];
    const {ms,main,mirror}=draw('auto',...pose,frame);
    const submitted=draws;
    draws=[];
    const m=wall()?.material;
    if(!m) throw Error('Base surface missing');
    const size=m.map.image.width, lod=floor(m.map);
    if ((cap===512)!==!!m.bumpMap || m.bumpMap!==m.roughnessMap ||
        m.bumpMap && (m.bumpMap.image.width!==size || floor(m.bumpMap)!==lod))
      throw Error('Mismatched surface channels');
    const row={label,ms,size,lod,main:main.calls,mirror:mirror?.calls,uploads,draws:submitted,
      textures:r.info.memory.textures};
    uploads=[];
    const prior=rows.at(-1);
    if (prior?.label===label) row.delta=difference(frame,previous);
    const anchor=rows.findLast(v=>v.label==='near' && v.lod===0);
    if (label==='near' && lod===0 && size!==anchor?.size) {
      if(anchor) row.instant=difference(frame,settled);
      settled.set(frame);
    }
    previous.set(frame);
    rows.push(row);
    return row;
  }

  // Replay the fixed reference at the same pose without advancing the pool.
  // Read back a second identical submission first to detect a stale mirror.
  async function compare(label) {
    const m=wall().material, keep={map:m.map,roughnessMap:m.roughnessMap,bumpMap:m.bumpMap};
    reference??=surfaceMaps(surfaceTile(bankRecipe,cap),r.capabilities.getMaxAnisotropy(),cap===512);
    function repeat() {
      water.material.userData.seine.dirty=true;
      r.render(scene,camera);
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,ref);
      if(gl.getError()!==gl.NO_ERROR || gl.isContextLost())throw Error('Invalid surface readback');
      return difference(frame,ref);
    }
    const replay=repeat();
    try {
      Object.assign(m,{map:reference.map,bumpMap:reference.relief,roughnessMap:reference.relief});
      const delta=repeat();
      references[label]={replay,delta,hash:await hash(frame),fixed:await hash(ref)};
    } finally { Object.assign(m,keep); }
  }
  try {
    // At most a pair of plane uploads after the first packet arrives.
    for(let i=0;!wall();i++) {
      if(!passes.surfaceJobs[0]?.bytes) throw Error('Worker did not deliver the tail');
      if(i>=(cap===512?2:1)) throw Error('Initial upload stalled');
      draw('auto',...far,frame);
      if(uploads.length!==i+1) throw Error('Expected one initial upload per frame');
    }
    const startup=uploads;
    before=wall().material.onBeforeRender;
    wall().material.onBeforeRender=function(r,scene,view,geometry,object,group) {
      if(view!==camera && !reflection) {
        const viewport=new T.Vector4();
        r.getCurrentViewport(viewport);
        reflection={view:view.clone(),viewport};
      }
      const version=this.version;
      before.call(this,r,scene,view,geometry,object,group);
      draws.push({main:view===camera,repeat:!!this.defines.OSAGE_MASONRY_REPEAT,
        invalidated:this.version!==version});
    };
    const key=wall().material.customProgramCacheKey();
    if(!key.includes('-osage-masonry-colour-'))throw Error('Missing streamed masonry colour');
    if(cap===512 && !key.endsWith('-paired'))
      throw Error('Missing streamed paired filter');
    uploads=[];
    // The first complete chain and the settled far chain can differ.
    // Wait for four idle frames, including a complete reflection refresh.
    let idle=0;
    for (let i=0;i<36 && idle<4;i++) {
      const row=await step('far',far);
      if (row.lod || row.uploads.length || !passes.surfaceJobs.at(-1)?.bytes) idle=0;
      else idle++;
    }
    if(idle<4)throw Error('Distant surface did not settle');
    const initial=rows.at(-1).size;
    await compare('far');
    for(let i=0;i<72;i++) {
      const row=await step('near',near);
      if(i===0)png.coarse=r.domElement.toDataURL('image/png').split(',')[1];
      if(row.size===cap && !row.lod) break;
    }
    png.fine=r.domElement.toDataURL('image/png').split(',')[1];
    await compare('near');
    for (let i=1;i<=6;i++) {
      const t=i/6;
      await step('travel',[near[0].map((x,k)=>x+t*([-7,0,-109][k]-x)),near[1]]);
    }
    for (let i=0;i<32;i++) {
      const row=await step('return',far);
      if (row.size===initial && !row.lod) break;
    }
    await compare('return');
    if (tower.material!==landmark || bank.material!==material || source===bank.geometry)
      throw Error('Shared geometry or material was modified');
    return {rows, references, startup, jobs:passes.surfaceJobs, png,reflection:footprint()};
  } finally {
    if(before)wall().material.onBeforeRender=before;
    r.initTexture=init;
    reference?.dispose();
  }
}

// Compare fresh workers after warming the same shader, module cache and
// offscreen target. The room draw itself can delay message delivery by
// seconds in a software renderer. End at a synchronised, textured draw.
async function startup(cap) {
  const {r}=window.passes;
  passes.surfaceJobs=undefined;
  const T=await import('three');
  const {bakeSurface,surfaceMaps}=await import('/crates/osage-procedural/web/surface-maps.mjs');
  const {surfaceStream}=await import('/crates/osage-procedural/web/surface-stream.mjs');
  const {bankRecipe}=await import('/route/river-masonry.mjs');
  const scene=new T.Scene(), camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);
  camera.position.z=1;
  const material=new T.MeshStandardMaterial(), geometry=new T.PlaneGeometry(2,2);
  scene.add(new T.Mesh(geometry,material),new T.AmbientLight(0xffffff,2));
  const target=new T.WebGLRenderTarget(128,128);
  const pixel=new Uint8Array(4), detailed=cap===512;
  const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  const before=r.info.memory.textures;
  const results={auto:[],fixed:[],base:[]};
  async function time(mode) {
    let pool,maps,error,tile,handle;
    await frame();
    const start=performance.now();
    try {
      if(mode==='auto') {
        pool=surfaceStream(r,{maxSize:cap,detailed,onError:e=>{error=e;}});
        handle=pool.acquire(bankRecipe);
      } else {
        bakeSurface(bankRecipe,mode==='fixed'?cap:64).then(value=>{tile=value;},e=>{error=e;});
      }
      // Keep presenting frames on both paths. Suspending frame requests
      // during a fixed bake changes the first opportunity to submit it.
      while(!maps) {
        await frame();
        pool?.advance();
        if(error)throw error;
        if(performance.now()-start>15000)throw Error('Missing first texture');
        maps=tile ? surfaceMaps(tile,r.capabilities.getMaxAnisotropy(),detailed) : handle?.current;
      }
      material.map=maps.map;
      material.roughnessMap=material.bumpMap=maps.relief;
      r.setRenderTarget(target);
      r.render(scene,camera);
      r.readRenderTargetPixels(target,64,64,1,1,pixel);
      const ms=performance.now()-start;
      if(!pixel[0] || maps.map.image.width!==(mode==='fixed'?cap:64) ||
          r.getContext().getError()!==r.getContext().NO_ERROR)
        throw Error('Invalid first draw');
      return ms;
    } finally {
      r.setRenderTarget(null);
      material.map=material.roughnessMap=material.bumpMap=null;
      if(pool)pool.dispose();
      else maps?.dispose();
    }
  }
  try {
    const modes=Object.keys(results);
    for (const mode of modes) await time(mode);
    for (let i=0;i<21;i++) {
      modes.push(modes.shift());
      for (const mode of modes) results[mode].push(await time(mode));
    }
  } finally { material.dispose(); geometry.dispose(); target.dispose(); }
  if(before!==r.info.memory.textures)throw Error('Retained textures after startup study');
  return results;
}

// Time consecutive requests on the same warm worker. Both paths hand
// the same planes to the renderer. Measure transfer but exclude upload.
async function sweep(cap) {
  const {bankRecipe:recipe}=await import('/route/river-masonry.mjs');
  const worker=new Worker('/crates/osage-procedural/web/surface-worker.mjs',{type:'module'});
  const results={incremental:[],repeated:[],fixed:[]};
  async function time(mode) {
    let parent,bytes=0,copy=0;
    const start=performance.now();
    for(let size=mode==='fixed'?cap:64;size<=cap;size*=2) {
      const {levels}=await new Promise((resolve,reject)=>{
        worker.onerror=worker.onmessageerror=e=>reject(Error(e.message || 'Transfer failed'));
        worker.onmessage=e=>resolve(e.data);
        worker.postMessage({recipe,size,parent});
      });
      if(parent)copy+=parent.colour.byteLength+parent.relief.byteLength;
      for(const l of levels)bytes+=l.colour.byteLength+l.relief.byteLength;
      if(mode==='incremental')parent=levels[0];
    }
    return {ms:performance.now()-start,bytes,copy};
  }
  try {
    const modes=Object.keys(results);
    for(const mode of modes) await time(mode);
    for(let i=0;i<21;i++) {
      modes.push(modes.shift());
      for(const mode of modes) results[mode].push(await time(mode));
    }
    return results;
  } finally { worker.terminate(); }
}

// The distant wall is eligible, but occupies too little of the
// reflection to justify two material changes per frame.
export function checkWallPrograms(rows,reflection) {
  assert(reflection.step>0 && reflection.step<=1.5);
  assert(reflection.covered>0 && reflection.covered<=reflection.estimate);
  assert(reflection.estimate<16384 && reflection.width*reflection.height>16384);
  for(const label of ['far','near','return']) {
    const views=rows.filter(r=>r.label===label);
    assert(views.length && views.every(r=>r.draws.some(d=>d.main)));
    assert(views.some(r=>r.draws.some(d=>!d.main)));
    assert(views.every(r=>r.draws.every(d=>!d.repeat && !d.invalidated)));
  }
}

export async function measureStream(tab,out,run) {
  const cap=run.mode==='light'?128:512;
  await tab.waitFor('passes.surfaceJobs[0]?.bytes>0');
  const {png, ...stream}=await tab.evaluate('('+measure+')('+cap+')');
  stream.firstDraw=await tab.evaluate('('+startup+')('+cap+')');
  stream.sweep=await tab.evaluate('('+sweep+')('+cap+')');
  const {rows, references, jobs}=stream;
  for (const [label,frame] of Object.entries(png))
    await writeFile(join(out,run.mode+'-'+label+'.png'),Buffer.from(frame,'base64'));
  await writeFile(join(out,run.mode+'-stream.json'),JSON.stringify(stream));
  console.log(run.mode, rows.map(r=>r.size+':'+r.lod.toFixed(2)).join(' '));
  console.log('replays',references);
  const near=rows.filter(r=>r.label==='near');
  checkWallPrograms(rows,stream.reflection);
  const peak=Math.max(...near.map(r=>r.delta?.mean??0));
  const instant=Math.max(...near.map(r=>r.instant?.mean??0));
  console.log('max mean change',peak,'instant',instant,'jobs',jobs);
  assert(rows.every(r=>r.size<=cap && r.uploads.length<=1));
  assert.equal(near.at(-1).size,cap);
  assert.equal(near.at(-1).lod,0);
  const distant=rows.findLast(r=>r.label==='far');
  assert.equal(rows.at(-1).size,distant.size);
  assert.equal(rows[0].size,64);
  assert(distant.size<=cap/2);
  assert.equal(near[0].size,distant.size);
  assert.equal(near[0].lod,0);
  for(const row of near)if(row.lod===1)assert.equal(row.delta.count,0);
  assert.equal(near.filter(r=>r.instant).length,Math.log2(cap/distant.size));
  assert.deepEqual(jobs.map(j=>j.size),cap===512?[64,128,256,512]:[64,128]);
  for(const sample of Object.values(references)) {
    assert.equal(sample.replay.count,0);
    assert.equal(sample.hash,sample.fixed);
  }
  const bytes=jobs.reduce((sum,j)=>sum+j.bytes,0), copy=jobs.reduce((sum,j)=>sum+j.copy,0);
  for(const row of stream.sweep.incremental) {
    assert.equal(row.bytes,bytes);
    assert.equal(row.copy,copy);
  }
  for(const row of stream.sweep.repeated) assert(row.bytes>bytes+copy);
  for(const row of stream.sweep.fixed) assert.equal(row.bytes,bytes);
  assert.equal(references.far.hash,references.return.hash);
  assert(peak<instant);
  run.stream=stream;
  await measureSurfaceRoom(tab,out,run);
}
