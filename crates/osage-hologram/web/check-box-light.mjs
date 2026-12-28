// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Run inside the same browser and with the same resident materials as
// the pool control. Keep the two lighting channels independently testable.
export async function boxCheck(T,scene,camera,sun,full) {
  const {prepareBoxLight}=await import('/crates/osage-hologram/web/box-layer.mjs');
  const {r,motion:{width,height,bytes,hash}}=window.passes;
  const meshes=scene.children.filter(m=>m.isMesh);
  const hemisphere=scene.children.find(m=>m.isHemisphereLight);
  const gl=r.getContext();
  const options={sun:sun.position.toArray(),radius:.65,halfAngle:.018,
    density:full?56:28,ambient:full?128:48,direct:full?64:16,pairedSun:true,
    maxBytes:(full?4:1)*1024*1024};
  const t=performance.now(), layer=await prepareBoxLight(meshes,options);
  const ms=performance.now()-t;
  const boxes=meshes.map(mesh=>{
    const bounds=new T.Box3().setFromObject(mesh,true);
    return [...bounds.min.toArray(),...bounds.max.toArray()];
  });
  const image=layer.map.image;
  const report={input:{boxes,...options},ms,width:image.width,height:image.height,
    bytes:image.data.byteLength,hash:await hash(image.data),views:[]};
  const {shadowMap}=r;
  const {enabled,type,autoUpdate,needsUpdate}=shadowMap;
  const states=meshes.map(m=>[m,m.castShadow,m.receiveShadow]);
  const originalUpdate=sun.shadow.autoUpdate;
  function dynamic(on,size=full?2048:1024) {
    for(const [m,cast,receive] of states) {
      m.castShadow=on || cast;
      m.receiveShadow=on || receive;
    }
    sun.castShadow=on;
    if(on) {
      Object.assign(shadowMap,{enabled:true,autoUpdate:true,type:T.PCFShadowMap,needsUpdate:true});
      sun.shadow.autoUpdate=true;
      sun.shadow.mapSize.set(size,size);
      Object.assign(sun.shadow.camera,{left:-8,right:8,top:8,bottom:-8,near:.1,far:22});
      sun.shadow.camera.updateProjectionMatrix();
      sun.shadow.normalBias=.003;
      sun.shadow.bias=-.00015;
    } else {
      Object.assign(shadowMap,{enabled,type,autoUpdate,needsUpdate});
      sun.shadow.autoUpdate=originalUpdate;
      sun.shadow.dispose();
      sun.shadow.map=null;
    }
  }
  function footprint() {
    const target=sun.shadow.map, saved=r.getRenderTarget();
    try {
      r.setRenderTarget(target);
      const bits=(attachment,name)=>gl.getFramebufferAttachmentParameter(
        gl.FRAMEBUFFER,attachment,gl['FRAMEBUFFER_ATTACHMENT_'+name+'_SIZE']);
      const depth=bits(gl.DEPTH_ATTACHMENT,'DEPTH');
      const colour=['RED','GREEN','BLUE','ALPHA'].map(k=>bits(gl.COLOR_ATTACHMENT0,k));
      const bpp=depth+colour.reduce((s,n)=>s+n,0);
      if(gl.getError()!==gl.NO_ERROR || !depth || !bpp)throw Error('Missing shadow attachment');
      return {size:target.width,depth,colour,bpp,bytes:target.width*target.height*bpp/8};
    } finally {r.setRenderTarget(saved);}
  }
  function difference(frame,ref) {
    let count=0,over8=0,max=0,sum=0,brighter=0;
    for(let i=0;i<frame.length;i+=4) {
      const dr=frame[i]-ref[i],dg=frame[i+1]-ref[i+1],db=frame[i+2]-ref[i+2];
      const d=Math.max(Math.abs(dr),Math.abs(dg),Math.abs(db));
      max=Math.max(d,max);
      sum+=d;
      count+=d>0;
      over8+=d>8;
      brighter+=Math.max(dr,dg,db)>1;
    }
    return {count,over8,max,mean:sum/(width*height),brighter};
  }
  const frame=bytes(),control=bytes(),direct=bytes();
  const alternatives=[];
  function dispose() {
    layer.dispose();
    for(const l of alternatives)l.dispose();
  }
  function draw(dst) {
    passes.draw={};
    const t=performance.now();
    try {
      r.render(scene,camera);
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,dst);
      if(gl.getError()!==gl.NO_ERROR || gl.isContextLost())throw Error('Box light readback failed');
      return {main:passes.draw.main?.calls,shadow:passes.draw.shadow?.calls??0,ms:performance.now()-t};
    } finally {passes.draw=null;}
  }
  async function check(index,side,ref,png) {
    const row={side};
    const base=await hash(ref);
    const save=name=>{if(index<2)png['light-'+name+'-'+side]=r.domElement.toDataURL('image/png').split(',')[1];};
    function identical(reason,dst,other) {
      const diff=difference(dst,other);
      if(diff.count)throw Error(reason+' '+JSON.stringify(diff));
    }
    function isolate(object,key,value,weights,reason) {
      const old=object[key];
      try {
        object[key]=value;
        draw(control);
        layer.apply(weights);
        draw(frame);
        identical(reason,frame,control);
      } finally {object[key]=old;layer.restore();}
    }
    try {
      if(!index) {
        isolate(sun,'intensity',0,{ambient:0},'Direct mask changed ambient');
        isolate(hemisphere,'intensity',0,{direct:0},'Ambient mask changed direct');
        isolate(sun.position,'x',-sun.position.x,{ambient:0},'Moved sun was masked');
        layer.apply({ambient:0,direct:0});
        draw(frame);
        identical('Disabled visibility changed source',frame,ref);
        layer.restore();
      }
      if(index<2) {
        layer.apply({direct:0});
        row.ambient={...draw(frame),delta:difference(frame,ref)};
        save('ambient');
        layer.apply({ambient:0});
        row.direct={...draw(direct),delta:difference(direct,ref)};
        save('direct');
        layer.restore();
        dynamic(true);
        row.dynamic={...draw(frame),target:footprint(),delta:difference(frame,ref),
          againstDirect:difference(frame,direct)};
        save('dynamic');
        sun.shadow.autoUpdate=false;
        row.cached=draw(control);
        identical('Cached shadow changed the reference',control,frame);
        dynamic(false);
        // Keep the large reference in control and match the byte
        // ceiling of the two-channel atlas with a smaller shadow map.
        const sideLength=Math.floor(Math.sqrt(8*report.bytes/row.dynamic.target.bpp));
        dynamic(true,sideLength);
        row.compact={...draw(frame),target:footprint(),againstDynamic:difference(frame,control)};
        save('compact');
        sun.shadow.autoUpdate=false;
        row.compact.cached=draw(control);
        identical('Cached compact shadow changed the reference',control,frame);
        if(!index) {
          const x=camera.position.x;
          try {
            camera.position.x+=.38;
            row.translated={cached:draw(control)};
            sun.shadow.autoUpdate=true;
            row.translated.fresh=draw(frame);
            identical('Cached shadow changed after camera translation',control,frame);
          } finally {
            camera.position.x=x;
            camera.updateMatrixWorld();
          }
        }
        dynamic(false);
      }
      layer.apply();
      row.both={...draw(frame),delta:difference(frame,ref),hash:await hash(frame)};
      save('both');
      layer.restore();
      if(!index) {
        for(const settings of [{...options,pageSize:full?8:4},{...options,density:full?17:10}])
          alternatives.push(await prepareBoxLight(meshes,settings));
        report.storage=alternatives.map(l=>({bytes:l.bytes,pages:l.pages}));
        report.storage[0].hash=await hash(alternatives[0].map.image.data);
      }
      if(index<2)for(const [k,l] of alternatives.entries()) {
        const key=k?'coarse':'paged';
        l.apply();
        try {
          row[key]={...draw(control),againstDense:difference(control,frame)};
          save(key);
        } finally {l.restore();}
      }
      row.restored=draw(frame);
      row.restored.hash=await hash(frame);
      if(row.restored.hash!==base)throw Error('Room lighting was not reversible');
      report.views.push(row);
    } finally {
      layer.restore();
      if(sun.castShadow)dynamic(false);
    }
  }
  return {report,check,dispose,get textures(){return 1+alternatives.length;}};
}
