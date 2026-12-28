// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// This function also runs as a standalone browser expression. Start
// with an empty geometry cache for this assembly on every trial.
export async function checkBoxBuffers({meshes,pose,prepare,draw,frame},shared=false) {
  const T=await import('three');
  const {r,motion:{hash}}=window.passes;
  const gl=r.getContext();
  const sources=meshes.map(m=>m.geometry);
  const scales=meshes.map(m=>m.scale.clone());
  const reference=new Map(), reports={};
  for(const g of sources)g.dispose();
  const before=r.info.memory.geometries;
  function observe() {
    const saved={}, sizes=new Map(), buffers=new Set(), arrays=new Set();
    let live=0,peak=0,uploads=0,updates=0,bytes=0,drops=0;
    function after(name,record) {
      const original=gl[name];
      saved[name]=Object.getOwnPropertyDescriptor(gl,name);
      gl[name]=function(...args) {
        const value=original.apply(this,args);
        record(value,...args);
        return value;
      };
    }
    function binding(target) {
      // The element array binding belongs to the active vertex array.
      const id=gl.getParameter(target===gl.ARRAY_BUFFER?gl.ARRAY_BUFFER_BINDING:gl.ELEMENT_ARRAY_BUFFER_BINDING);
      if(!buffers.has(id))throw Error('Unexpected room buffer');
      return id;
    }
    after('createBuffer',id=>buffers.add(id));
    after('deleteBuffer',(_,id)=>{
      if(!buffers.delete(id))throw Error('Invalid buffer deletion');
      live-=sizes.get(id)??0;
      sizes.delete(id);
      drops++;
    });
    after('createVertexArray',id=>arrays.add(id));
    after('deleteVertexArray',(_,id)=>arrays.delete(id));
    after('bufferData',(_,target,data)=>{
      const id=binding(target), n=gl.getBufferParameter(target,gl.BUFFER_SIZE);
      if(n!==data.byteLength || sizes.has(id))throw Error('Unexpected buffer allocation');
      sizes.set(id,n);
      live+=n;
      peak=Math.max(peak,live);
      uploads++;
      bytes+=n;
    });
    after('bufferSubData',(_,target,offset,data,start=0,length=0)=>{
      const n=(length||data.length-start)*data.BYTES_PER_ELEMENT;
      if(offset+n>sizes.get(binding(target)))throw Error('Out of bounds update');
      updates++;
      bytes+=n;
    });
    return {
      read:()=>({live,peak,bytes,uploads,updates,drops,buffers:buffers.size,arrays:arrays.size,
        geometries:r.info.memory.geometries-before}),
      stop(){
        for(const [name,descriptor] of Object.entries(saved)) {
          if(descriptor)Object.defineProperty(gl,name,descriptor);
          else delete gl[name];
        }
      },
    };
  }
  for(const storage of ['copy','uv','texels']) {
    const probe=observe(), result=reports[storage]={views:[]};
    const unit=shared?new T.BoxGeometry():null;
    for(const [i,m] of meshes.entries()) {
      m.geometry=unit??sources[i].clone();
      if(shared) {
        const {width,height,depth}=sources[i].parameters;
        m.scale.set(Math.fround(width),Math.fround(height),Math.fround(depth)).multiply(scales[i]);
      }
    }
    let layer;
    function render(key) {
      const calls=draw(frame);
      if(storage==='copy')reference.set(key,frame.slice());
      const ref=reference.get(key);
      let changed=0,max=0;
      for(let j=0;j<frame.length;j+=4) {
        const d=Math.max(Math.abs(frame[j]-ref[j]),Math.abs(frame[j+1]-ref[j+1]),Math.abs(frame[j+2]-ref[j+2]));
        changed+=d!==0;
        max=Math.max(max,d);
      }
      result.views.push({key,calls,changed,max});
    }
    try {
      pose(-1);
      layer=await prepare(storage,meshes);
      render('source');
      const plain=frame.slice();
      result.source=probe.read();
      layer.apply();
      render('bound');
      result.bound=probe.read();
      result.hash=await hash(frame);
      // Keep exactly the same maps during motion, including roughness.
      for(let i=1;i<=8;i++) {
        pose(-Math.cos(i*Math.PI/8));
        render('move-'+i);
      }
      pose(-1);
      layer.restore();
      draw(frame);
      if(!frame.every((v,i)=>plain[i]===v))throw Error('Restore changed original material');
      layer.apply();
      render('return');
      result.returned=probe.read();
      layer.dispose();
      draw(frame);
      if(!frame.every((v,i)=>plain[i]===v))throw Error('Disposal changed original material');
      result.released=probe.read();
      for(const [label,order] of [['repeat',meshes],['reorder',[...meshes].reverse()]]) {
        layer=await prepare(storage,order);
        layer.apply();
        render(label);
        result[label]=probe.read();
        layer.dispose();
      }
    } finally {
      layer?.dispose();
      unit?.dispose();
      for(const [i,m] of meshes.entries()) {
        if(!shared)m.geometry.dispose();
        m.geometry=sources[i];
        m.scale.copy(scales[i]);
      }
      result.end=probe.read();
      probe.stop();
    }
  }
  return reports;
}
