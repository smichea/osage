// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Evaluated in the browser by measureRelief. Show one real room preview,
// then its first resident map. Hold the camera still during each comparison.
export async function checkSurfaceEntry() {
  const T=await import('three');
  const {useMetricRelief}=await import('/crates/osage-procedural/web/surface-relief.mjs');
  const {surfaceStream}=await import('/crates/osage-procedural/web/surface-stream.mjs');
  const {finish}=await import('/crates/osage-procedural/web/surface-recipes.mjs');
  const {surfacePreview}=await import('/crates/osage-procedural/web/surface-preview.mjs');
  const {surfacePlane}=await import('/crates/osage-procedural/web/surface.mjs');
  const {surfaceMaps,usePairedChannels,useSurfacePlane}=await import('/crates/osage-procedural/web/surface-maps.mjs');
  const {surfaceBytes}=await import('/crates/osage-procedural/web/surface-budget.mjs');
  const {r}=window.passes, gl=r.getContext(), old=r.getSize(new T.Vector2());
  const w=192,h=108, scene=new T.Scene(), camera=new T.OrthographicCamera(-1,1,1,-1,.05,30);
  const sun=new T.DirectionalLight(0xffefd7,5);
  sun.position.set(.1,2,.34);
  scene.add(sun,new T.HemisphereLight(0xf1f8ff,0xd3c5b5,.46));
  camera.position.z=10;
  const before=r.info.memory.textures, rows=[];
  function draw() {
    const data=new Uint8Array(4*w*h);
    r.render(scene,camera);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
    if(gl.getError()!==gl.NO_ERROR || gl.isContextLost() || r.info.render.calls!==1 ||
        r.info.render.triangles!==2 || !data.some(x=>x))throw Error('Invalid entry draw');
    return data;
  }
  function delta(a,b) {
    let sum=0,max=0;
    for(let i=0;i<a.length;i+=4) {
      const d=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]));
      max=Math.max(max,d);
      sum+=d;
    }
    return {mean:sum/(w*h),max};
  }
  // Deliberately leave the preview active on unit one with the surface
  // still cached on unit zero. Verify actual GL bindings on both units.
  function checkFloor(map,slot,value) {
    const texture=r.properties.get(map).__webglTexture;
    r.state.activeTexture(slot);
    r.state.bindTexture(gl.TEXTURE_2D,texture,slot);
    if(!texture || gl.getParameter(gl.ACTIVE_TEXTURE)!==slot ||
        gl.getParameter(gl.TEXTURE_BINDING_2D)!==texture ||
        gl.getTexParameter(gl.TEXTURE_2D,gl.TEXTURE_MIN_LOD)!==Math.fround(value || -1000))
      throw Error('Wrong texture or minimum mip');
  }
  async function measure(recipe,filter,yaw) {
    const {reliefMetres,metres:[u,v]}=finish(recipe);
    const preview=surfacePreview([recipe]), errors=[];
    const maxBytes=surfaceBytes(64,true,true)+preview.bytes;
    const pool=surfaceStream(r,{maxBytes,maxSize:64,packed:true,fadeBase:true,onError:e=>errors.push(e)});
    const g=new T.PlaneGeometry(6*u,6*v), uv=g.attributes.uv;
    for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*6-2.5,uv.getY(i)*6-2.5);
    const m=new T.MeshStandardMaterial({roughness:preview.get(recipe).roughness/255});
    const unplane=useSurfacePlane(m,recipe,true,preview);
    const unpair=filter==='paired'?usePairedChannels(m):null;
    const unheight=useMetricRelief(m,reliefMetres,filter);
    const mesh=new T.Mesh(g,m);
    scene.add(mesh);
    mesh.rotation.y=yaw*Math.PI/180;
    camera.left=-.25*u;
    camera.right=.25*u;
    camera.top=.25*u*h/w;
    camera.bottom=-camera.top;
    camera.updateProjectionMatrix();
    try {
      preview.pin(pool);
      pool.advance();
      if(!preview.current)throw Error('Missing room preview');
      const start=draw(), handle=pool.acquire(recipe), deadline=performance.now()+8000;
      const advance=()=>{
        handle.request(50);
        const changed=pool.advance();
        if(errors.length)throw errors[0];
        return changed;
      };
      while(!handle.current) {
        if(performance.now()>deadline)throw Error('Missing base map');
        advance();
        if(!handle.current)await new Promise(resolve=>setTimeout(resolve,2));
      }
      const maps=handle.current;
      m.map=maps.map;
      m.roughnessMap=m.bumpMap=maps.relief;
      m.roughness=1;
      m.needsUpdate=true;
      const steps=[];
      let previous=start, programs;
      for(let i=0;i<=6;i++) {
        if(i && !advance())throw Error('Entry stopped early');
        if(maps!==handle.current || Math.abs(maps.reliefScale-i/6)>1e-12 ||
            pool.usage.textureBytes!==maxBytes || r.info.memory.textures!==before+2)
          throw Error('Unexpected base allocation or height');
        m.bumpScale=reliefMetres*maps.reliefScale;
        const now=draw();
        programs??=r.info.programs.length;
        if(r.info.programs.length!==programs)throw Error('Extra program during entry');
        steps.push(delta(previous,now));
        previous=now;
        checkFloor(maps.map,gl.TEXTURE0,maps.floor);
        checkFloor(preview.current,gl.TEXTURE1,0);
      }
      if(maps.floor!==0 || advance())throw Error('Unsettled base');
      // Same full-resolution colour and roughness, only slope varies.
      m.bumpScale=0;
      const flat=draw();
      let last=flat, slopePeak=0;
      for(let i=1;i<=6;i++) {
        m.bumpScale=reliefMetres*(i/6);
        const frame=draw();
        slopePeak=Math.max(slopePeak,delta(last,frame).mean);
        last=frame;
      }
      if(delta(last,previous).max)throw Error('Different final base image');
      // Outside the entry budget, make a fresh, directly baked reference.
      // A stale clamp on the stream must not also affect the control.
      const control=surfaceMaps(surfacePlane(recipe,64,true),maps.map.anisotropy,true);
      try {
        m.map=m.roughnessMap=m.bumpMap=control.map;
        if(delta(draw(),previous).max)throw Error('Base differs from fixed bake');
      } finally {control.dispose();}
      rows.push({...recipe,filter,yaw,cut:delta(start,last),slopeCut:delta(flat,last),
        slopePeak,steps,peak:Math.max(...steps.map(d=>d.mean))});
    } finally {
      scene.remove(mesh);
      m.map=m.roughnessMap=m.bumpMap=null;
      unheight();
      unpair?.();
      unplane();
      m.dispose();
      g.dispose();
      pool.dispose();
      preview.dispose();
    }
  }
  r.setSize(w,h,false);
  try {
    for(const [room,surface] of [[127,0],[431,9]])for(const material of ['limestone','oak','enamel'])
      for(const filter of ['native','paired'])for(const yaw of [0,55])
        await measure({version:1,room,surface,material},filter,yaw);
    if(r.info.memory.textures!==before)throw Error('Leaked entry texture');
    return rows;
  } finally {r.setSize(old.x,old.y,false);}
}
