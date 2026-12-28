// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// The dense and reduced shadow controls are released before this pass.
// Charge each initTexture at its actual byte count through disposal.
export async function surfaceTravel(scene,camera,parts,pose,cap,limit,light,png,protectBases,
    {packed=false,fixed=0,movingCap=cap,frames,entry,checkBuffers,checkBatches}={}) {
  const T=await import('three');
  const {surfaceStream}=await import('/crates/osage-procedural/web/surface-stream.mjs');
  const {useSurfacePlane}=await import('/crates/osage-procedural/web/surface-maps.mjs');
  const {surfacePreview}=await import('/crates/osage-procedural/web/surface-preview.mjs');
  const {surfaceBytes}=await import('/crates/osage-procedural/web/surface-budget.mjs');
  const {prepareBoxLight,streamBoxLight}=await import('/crates/osage-hologram/web/box-layer.mjs');
  const {r,motion:{width,height,bytes,hash}}=window.passes;
  const full=cap===512, gl=r.getContext(), original=r.initTexture, before=r.info.memory.textures;
  const meshes=scene.children.filter(m=>m.isMesh);
  const errors=[], jobs=passes.surfaceJobs=[];
  if(fixed===cap)limit=64*1024*1024;
  const detach=[];
  const pool=surfaceStream(r,{detailed:full,maxSize:fixed||cap,maxBytes:limit,packed,protectBases,onError:e=>errors.push(e)});
  const report={peak:0,levels:0,uploads:0,bytes:0,versions:0,fullVersions:0,comparisons:0,
    missed:0,steps:0,motion:[],settled:[]};
  const frame=bytes(),control=bytes(), live=new Set();
  const prefix=movingCap<cap?'deferred':fixed && fixed<cap?'uniform-plane':
    fixed?(packed?'fixed-plane':'fixed-original'):(packed?'plane':'combined');
  // Keep the unbounded controls in CPU memory. The texture budget is
  // measured with only one pool and one lighting layer live at a time.
  function compare(key,left,src=frame) {
    if(!frames)return;
    if(fixed && !packed) {
      frames.set(key,frame.slice());
      return;
    }
    const ref=frames.get(key);
    if(!ref)throw Error('Missing reference '+key);
    let sum=0,near=0,max=0,over8=0,changed=0;
    for(let i=0;i<frame.length;i+=4) {
      const d=Math.max(Math.abs(src[i]-ref[i]),Math.abs(src[i+1]-ref[i+1]),Math.abs(src[i+2]-ref[i+2]));
      sum+=d;
      if((((i>>2)%width)<width/2)===left)near+=d;
      max=Math.max(max,d);
      changed+=d>0;
      over8+=d>8;
    }
    return {mean:sum/(width*height),near:2*near/(width*height),max,over8,changed};
  }
  const clip=new T.Matrix4(),frustum=new T.Frustum();
  let active=0, layer, pin, bound=false, variants, preview, stream;
  r.initTexture=function(map) {
    if(live.has(map))throw Error('Repeated texture upload');
    const size=map.mipmaps.reduce((n,m)=>n+m.data.byteLength,0)||map.image.data.byteLength;
    live.add(map);
    active+=size;
    report.peak=Math.max(report.peak,active);
    report.uploads++;
    report.bytes+=size;
    map.addEventListener('dispose',()=>{
      if(!live.delete(map))throw Error('Repeated texture disposal');
      active-=size;
    });
    return original.call(this,map);
  };
  const wait=()=>new Promise(resolve=>setTimeout(resolve,2));
  function versions() {
    return variants.reduce((n,m)=>n+m.version,0);
  }
  function tick(show=true,maxGrowthSize=cap) {
    const uploads=report.uploads;
    if(show)for(const p of parts)p.handle.request(fixed?Infinity:p.pixels);
    const changed=pool.advance({maxGrowthSize});
    report.steps++;
    if(errors.length)throw errors[0];
    const usage=pool.usage;
    if(active!==usage.textureBytes || report.peak>limit || report.uploads-uploads>1)
      throw Error('Combined texture budget failed '+JSON.stringify([active,usage,report.peak,limit]));
    report.levels=Math.max(report.levels,usage.levelBytes);
    if(changed) {
      for(const p of parts) {
        const maps=p.handle.current, m=p.material;
        if(!!m.map!==!!maps)m.needsUpdate=true;
        m.map=maps?.map??null;
        m.roughnessMap=m.bumpMap=maps?.relief??null;
        m.roughness=!maps && preview?preview.get(p.recipe).roughness/255:
          full?1:(maps?.mean.relief[1]??190)/255;
      }
      if(pin?.current) {
        if(!bound) {
          layer.apply();
          bound=true;
          variants=[...new Set(meshes.map(m=>m.material))];
        } else {
          const previous=versions();
          layer.syncSurfaces();
          report.versions+=versions()-previous;
        }
      }
    }
    if(stream) {
      // Include the source with the exact same surface bindings as the
      // first lit draw. Pinning can happen between any two updates.
      if(!bound && uploads!==report.uploads)draw(control);
      const strength=stream.update(1/60,changed);
      if(strength!==null && !bound) {
        bound=true;
        if(strength!==0 || report.uploads===uploads)throw Error('Missing neutral light binding');
        draw(frame);
        if(!frame.every((v,i)=>v===control[i]))throw Error('Neutral light changed the source draw');
        report.bind={step:report.steps,loaded:parts.filter(p=>p.handle.current).length};
      }
      if(bound && report.weights.at(-1)!==strength) {
        report.weights.push(strength);
        draw(frame);
        compareBatch();
      }
    }
    return changed || uploads!==report.uploads || pool.pending || stream?.pending;
  }
  function draw(dst) {
    passes.draw={};
    try {
      r.render(scene,camera);
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,dst);
      clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(clip,camera.coordinateSystem,camera.reversedDepth);
      const count=meshes.filter(m=>frustum.intersectsObject(m)).length;
      const error=gl.getError(),calls=passes.draw.main?.calls, actual=r.info.memory.textures-before;
      if(error!==gl.NO_ERROR || gl.isContextLost() || !dst.some(x=>x) || !count ||
         calls!==count || passes.draw.shadow?.calls || actual!==live.size)
        throw Error('Unexpected room draw or allocation '+JSON.stringify({error,calls,count,actual,live:live.size}));
      return count;
    } finally {passes.draw=null;}
  }
  function inspect() {
    if(!bound)throw Error('Lighting missing during motion');
    const calls=draw(frame);
    const previous=versions();
    layer.apply();
    report.fullVersions+=versions()-previous;
    draw(control);
    for(let i=0;i<frame.length;i++)if(frame[i]!==control[i])
      throw Error('Material refresh changed pixel '+(i>>2)+' '+frame[i]+' '+control[i]);
    report.comparisons++;
    return calls;
  }
  async function settle() {
    const end=performance.now()+60000;
    let idle=0;
    while(idle<32) {
      if(performance.now()>end)throw Error('Room did not settle');
      idle=tick()?0:idle+1;
      await wait();
    }
  }
  async function capture(side) {
    await settle();
    inspect();
    const sizes=parts.map(p=>p.handle.current?.size??0);
    if(fixed && sizes.some(n=>n!==fixed))throw Error('Incomplete fixed reference');
    const error=compare(side,side==='left');
    report.settled.push({side,sizes,active,hash:await hash(frame),error});
    if(protectBases && report.settled.length<=2)
      png[prefix+'-'+side]=r.domElement.toDataURL('image/png').split(',')[1];
  }
  async function move(to) {
    for(let i=1;i<=16;i++) {
      const x=-to*Math.cos(Math.PI*i/16);
      pose(x);
      const old=report.uploads, volume=report.bytes;
      const synced=report.versions, refreshed=report.fullVersions, start=performance.now();
      tick(true,movingCap);
      const elapsed=performance.now()-start;
      const calls=fixed?draw(frame):inspect();
      const error=compare(report.motion.length,x<0);
      if(i===12) {
        const label=packed||fixed?prefix:protectBases?'held':'released';
        const key='turn-'+label+'-'+(to===1?'right':'left');
        png[key]=r.domElement.toDataURL('image/png').split(',')[1];
      }
      const missing=parts.filter(p=>p.pixels && !p.handle.current).length;
      report.missed+=missing;
      report.motion.push({x,calls,missing,active,error,uploads:report.uploads-old,bytes:report.bytes-volume,
        synced:report.versions-synced,refreshed:report.fullVersions-refreshed,
        updateMs:elapsed,sizes:parts.map(p=>p.handle.current?.size??0)});
      await wait();
    }
  }
  function compareBatch() {
    stream.render(r,scene,camera);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,control);
    if(gl.getError()!==gl.NO_ERROR || gl.isContextLost() || r.info.memory.textures!==before+live.size)
      throw Error('Invalid batch during arrival');
    for(let i=0;i<frame.length;i++)if(frame[i]!==control[i])
      throw Error('Batch changed arrival pixel '+(i>>2)+' at step '+report.steps);
    report.batchCalls.push(r.info.render.calls);
  }
  async function concurrent() {
    const start=performance.now();
    preview.pin(pool);
    stream=streamBoxLight(pool,meshes,{...light.input,pageSize:full?8:4,chartStorage:'texels',batch:true},{
      minFreeBytes:12*surfaceBytes(64,full,true),onError:e=>errors.push(e),
    });
    report.weights=[];
    report.batchCalls=[];
    for(const p of parts)p.material.roughness=preview.get(p.recipe).roughness/255;
    tick(true,64);
    report.submitMs=performance.now()-start;
    report.firstCalls=draw(frame);
    compareBatch();
    if(bound || active || preview.current || !stream.pending)throw Error('Expected cold geometry');
    png['arrival-source']=r.domElement.toDataURL('image/png').split(',')[1];
    report.firstHash=await hash(frame);
    await settle();
    if(!bound || stream.pending || report.weights.at(-1)!==1)throw Error('Incomplete lighting');
    if(meshes.some(m=>!(m.geometry.attributes.osageFaceUV?.array instanceof Uint16Array)))
      throw Error('Expected compact chart storage');
    draw(frame);
    compareBatch();
    report.final={hash:await hash(frame),active,sizes:parts.map(p=>p.handle.current.size)};
    frames.set('weights',report.weights);
  }
  // Replay actual presentation weights against the same frozen finishes
  // so a simultaneous change of map cannot mask a lighting discontinuity.
  function ramps() {
    const weights=frames.get('weights'), lit=frame.slice();
    report.ramps={};
    layer.restore();
    draw(control);
    layer.apply({ambient:0,direct:0});
    const previous=versions(), uploads=report.uploads;
    for(const [name,weight] of Object.entries({
      instant:t=>+(t>0),linear:t=>t,quadratic:t=>t*(2-t),midpoint:t=>t*(1.5-.5*t),
      joined:t=>t<.5?4*t/3:1-4*(1-t)**2/3,stream:(_,i)=>weights[i],
    })) {
      const changes=report.ramps[name]=[];
      for(let i=0;i<weights.length;i++) {
        const amount=weight(i/(weights.length-1),i);
        layer.setStrength(amount,amount);
        draw(frame);
        if(!i && !frame.every((v,j)=>v===control[j]))throw Error('Non-neutral first draw');
        if(i) {
          for(let j=0;j<frame.length;j++)if(frame[j]>control[j]+1)throw Error('Light reversal');
          frames.set('previous',control);
          changes.push(compare('previous',true));
          frames.delete('previous');
        }
        if(name==='stream' && [0,1,3,6,9,11,12].includes(i))
          png['arrival-'+i]=r.domElement.toDataURL('image/png').split(',')[1];
        control.set(frame);
        if(name==='instant' && i===1)break;
      }
      if(!frame.every((v,j)=>v===lit[j]))throw Error('Incomplete ramp');
      layer.setStrength(0,0);
      draw(control);
    }
    if(versions()!==previous || report.uploads!==uploads)throw Error('Material churn during ramp');
    layer.setStrength(1,1);
  }
  async function enter() {
    // The static light map is identical and present before either cold
    // entry. No finish has been submitted to the worker or renderer.
    layer=await prepareBoxLight(meshes,{...light.input,pageSize:full?8:4});
    report.atlas=layer.bytes;
    pin=pool.pin(layer.map);
    tick(false);
    if(!pin.current || jobs.length || active!==layer.bytes)throw Error('Room already warm');
    const captures=[];
    async function read(name) {
      const calls=inspect();
      const maps=new Set(parts.map(p=>p.handle.current).filter(Boolean));
      const row={loaded:maps.size,calls,active,step:report.steps,hash:await hash(frame)};
      if(name)png['entry-'+name]=r.domElement.toDataURL('image/png').split(',')[1];
      captures.push({row,src:frame.slice()});
      return row;
    }
    if(preview) {
      report.mean=await read(entry==='worker'?'tint':'mean');
      preview.pin(pool);
      report.preview=preview.bytes;
    }
    const next=performance.now();
    tick(true,64);
    report.submitMs=performance.now()-next;
    const deadline=performance.now()+60000;
    while(preview && !preview.current) {
      if(performance.now()>deadline)throw Error('Missing preview after preparation');
      await wait();
      tick(true,64);
    }
    report.firstMs=performance.now()-next;
    if(preview && !preview.current)throw Error('Preview missing from first update');
    const first=await read(entry);
    report.motion.push(first);
    while(!parts.every(p=>p.handle.current)) {
      await wait();
      if(performance.now()>deadline)throw Error('Cold entry stalled');
      const old=report.uploads;
      tick(true,64);
      if(report.uploads===old)continue;
      const n=report.motion.length;
      report.motion.push(await read(n===6?entry+'-six':n===12 && entry==='bare'?'base':null));
    }
    report.worker=jobs.slice();
    if(!frames.has('base'))frames.set('base',frame.slice());
    for(const {row,src} of captures)row.error=compare('base',true,src);
    captures.length=0;
    const step=report.steps, afterBase=report.bytes, start=performance.now();
    await settle();
    report.settleMs=performance.now()-start;
    report.updates=report.steps-step;
    report.growth=report.bytes-afterBase;
    inspect();
    report.final={hash:await hash(frame),active,sizes:parts.map(p=>p.handle.current.size)};
    if(entry==='worker')ramps();
    if(entry==='preview')png['entry-settled']=r.domElement.toDataURL('image/png').split(',')[1];
    for(let i=0;i<26;i++)tick(false);
    if(active!==layer.bytes+(preview?.bytes??0) || active!==pool.usage.levelBytes)
      throw Error('Idle textures retained after entry');
    inspect();
    report.returned=await hash(frame);
    if(preview) {
      preview.dispose();
      inspect();
      report.removed=await hash(frame);
    }
  }
  try {
    pose(-1);
    if(entry==='preview' || entry==='worker' || entry==='concurrent') {
      const start=performance.now();
      preview=surfacePreview(parts.map(p=>p.recipe),{
        size:full?16:8,maxBytes:full?7776:2400,background:entry!=='preview',
      });
      report.setupMs=performance.now()-start;
    }
    for(const p of parts) {
      if(packed)detach.push(useSurfacePlane(p.material,p.recipe,full,preview));
      p.handle=pool.acquire(p.recipe);
    }
    if(checkBuffers) {
      async function prepare(chartStorage,order,batch=false) {
        layer=await prepareBoxLight(order,{...light.input,pageSize:full?8:4,chartStorage,batch});
        const handle=pool.pin(layer.map);
        await settle();
        if(!handle.current)throw Error('Missing chart texture');
        return layer;
      }
      const inputs={meshes,pose,prepare,draw,frame};
      report.charts=await checkBuffers(inputs);
      report.shared=await checkBuffers(inputs,true);
      pose(-1);
      await prepare('texels',meshes,true);
      report.batches=await checkBatches({meshes,pose,scene,camera,layer,frame,png});
      return report;
    }
    if(entry) {
      if(entry==='concurrent')await concurrent();
      else await enter();
      return report;
    }
    await settle();
    draw(frame);
    report.unlit=compare('source',true);
    report.before=active;
    // Force late arrival after material growth to exercise reclamation.
    layer=await prepareBoxLight(meshes,{...light.input,pageSize:full?8:4});
    report.atlas=layer.bytes;
    pin=pool.pin(layer.map);
    if(pin!==pool.pin(layer.map))throw Error('Repeated reservation');
    await capture('left');
    await move(1);
    await capture('right');
    await move(-1);
    await capture('left');
    for(let i=0;i<26;i++)tick(false);
    if(active!==layer.bytes || pool.usage.levelBytes!==layer.bytes)
      throw Error('Idle textures retained');
    layer.dispose();
    if(active || pin.current || pool.usage.levelBytes)throw Error('Layer retained');
    report.transferred=jobs.reduce((sum,j)=>sum+(j.bytes??0),0);
    report.cloned=jobs.reduce((sum,j)=>sum+j.copy,0);
    return report;
  } finally {
    stream?.dispose();
    layer?.dispose();
    preview?.dispose();
    for(const p of parts) {
      p.material.map=p.material.bumpMap=p.material.roughnessMap=null;
      p.handle?.release();
    }
    pool.dispose();
    for(const restore of detach)restore();
    passes.surfaceJobs=undefined;
    r.initTexture=original;
    if(active || live.size || r.info.memory.textures!==before)throw Error('Travel leak');
  }
}
