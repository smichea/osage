// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Run as a standalone browser expression with the same applied charts
// and settled material textures for all three renderers.
export async function checkBoxBatches({meshes,pose,scene,camera,layer,frame,png}) {
  const T=await import('three');
  const {r,motion:{width,height}}=window.passes, gl=r.getContext();
  const ext=gl.getExtension('WEBGL_multi_draw'), undo=[], ref=new Uint8Array(frame.length);
  const renders=[], groups=new Map(), controls=[];
  const initial=r.info.memory.geometries, textures=r.info.memory.textures;
  layer.apply();
  for(const mesh of meshes) {
    if(!groups.has(mesh.material))groups.set(mesh.material,[]);
    groups.get(mesh.material).push(mesh);
  }
  for(const [material,objects] of groups) {
    const n=objects.length;
    if(n===1)continue;
    const batch=new T.BatchedMesh(n,24*n,36*n,material);
    batch.frustumCulled=false;
    for(const mesh of objects) {
      const id=batch.addInstance(batch.addGeometry(mesh.geometry));
      batch.setMatrixAt(id,mesh.matrixWorld);
    }
    controls.push({batch,objects});
  }
  function library() {
    try {
      for(const {batch,objects} of controls) {
        for(const m of objects)m.visible=false;
        scene.add(batch);
      }
      r.render(scene,camera);
    } finally {
      for(const {batch,objects} of controls) {
        for(const m of objects)m.visible=true;
        batch.removeFromParent();
      }
    }
  }
  let stats,complete=false;
  function observe(target,key,record) {
    const descriptor=Object.getOwnPropertyDescriptor(target,key), original=target[key];
    target[key]=function(...args) {
      record(...args);
      return original.apply(this,args);
    };
    undo.push(()=>{
      if(descriptor)Object.defineProperty(target,key,descriptor);
      else delete target[key];
    });
  }
  observe(gl,'drawElements',(_,n)=>{stats.draws++;stats.triangles+=n/3;});
  if(ext)observe(ext,'multiDrawElementsWEBGL',(_,counts,offset,type,starts,start,n)=>{
    stats.multi++;
    stats.ranges+=n;
    for(let i=0;i<n;i++)stats.triangles+=counts[offset+i]/3;
  });
  observe(gl,'bufferData',(_,data)=>{stats.stores+=data.byteLength;});
  observe(gl,'bufferSubData',(_,offset,data,start=0,size=0)=>{
    stats.updates+=(size||data.length-start)*data.BYTES_PER_ELEMENT;
  });
  observe(gl,'uniform3fv',(_,data)=>{stats.vectors+=4*data.length;});
  function draw(method,render) {
    stats={draws:0,multi:0,ranges:0,triangles:0,stores:0,updates:0,vectors:0};
    const start=performance.now();
    render();
    stats.submit=performance.now()-start;
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,frame);
    stats.read=performance.now()-start;
    stats.calls=stats.draws+stats.multi;
    stats.textures=r.info.memory.textures-textures;
    if(gl.getError()!==gl.NO_ERROR || gl.isContextLost() || !stats.calls ||
       stats.calls!==r.info.render.calls || stats.triangles!==r.info.render.triangles)
      throw Error('Invalid box submission '+JSON.stringify([method,stats,r.info.render]));
    if(method==='single')ref.set(frame);
    else {
      let max=0,changed=0;
      for(let j=0;j<frame.length;j+=4) {
        const d=Math.max(Math.abs(frame[j]-ref[j]),Math.abs(frame[j+1]-ref[j+1]),
          Math.abs(frame[j+2]-ref[j+2]),Math.abs(frame[j+3]-ref[j+3]));
        max=Math.max(d,max);
        changed+=d>0;
      }
      Object.assign(stats,{changed,max});
    }
    return stats;
  }
  try {
    const single=()=>r.render(scene,camera), grouped=()=>layer.render(r,scene,camera);
    // Bring all original buffers onto the renderer before counting
    // extra storage. The library then adds its own two textures per batch.
    camera.position.set(0,2,11);
    camera.lookAt(0,1,0);
    const wide=draw('single',single);
    const joined=draw('grouped',grouped);
    if(png)png['batch-wide']=r.domElement.toDataURL('image/png').split(',')[1];
    const control=draw('library',library);
    renders.push({key:'wide',single:wide,grouped:joined,library:control});
    for(let i=0;i<=9;i++) {
      pose(i===9?-1:-Math.cos(i*Math.PI/8));
      const strength=i===0?0:i===1?.5:1;
      layer.setStrength(strength,strength);
      const entry={key:i,single:draw('single',single)};
      if(i%2)entry.library=draw('library',library);
      entry.grouped=draw('grouped',grouped);
      if(png && (i===4 || i===9))png[i===4?'batch-centre':'batch-return']=
        r.domElement.toDataURL('image/png').split(',')[1];
      if(!entry.library)entry.library=draw('library',library);
      renders.push(entry);
    }
    complete=true;
    return {multi:!!ext,receivers:meshes.length,groups:groups.size,batches:controls.length,renders};
  } finally {
    for(const restore of undo)restore();
    for(const {batch} of controls)batch.dispose();
    layer.dispose();
    for(const m of meshes)m.geometry.dispose();
    if(complete && (r.info.memory.geometries!==initial || r.info.memory.textures!==textures-1))
      throw Error('Box batch leaked resources '+JSON.stringify([r.info.memory,initial,textures]));
  }
}
