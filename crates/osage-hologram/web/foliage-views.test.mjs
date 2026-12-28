// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {directionalAtlas,crossedAtlas} from './directional-atlas.mjs';
import {foliageAreaThresholds} from './check-foliage-reflection.mjs';
import {foliageLayout} from './foliage-layout.mjs';
import {prepareFoliage,foliageViews,foliageBudget,prepareFoliageBatch} from './foliage-views.mjs';
import {replaceIndexedTail} from './indexed-replacement.mjs';
import {shadowReplacement} from './shadow-replacement.mjs';

function panel(lean=0){
  return {
    positions:new Float64Array([-1,0,0, 1,0,0, lean-1,2,0, lean+1,2,0]),
    colors:new Float32Array(Array(4).fill([1,.5,0]).flat()),
    ids:new Uint16Array([0,1,2, 2,1,3]),
  };
}

const atlas=directionalAtlas(panel(1));
const layerBytes=4*128**2;

test('all directions have one complete mip pyramid and one reusable raster',()=>{
  for(const [size,layers,bytes] of [[128,12,1048560],[128,8,699040],[64,12,262128],[64,8,174752]]){
    const layout=foliageLayout({size,layers});
    assert.equal(layout.baseBytes,size*size*4*layers);
    assert.equal(layout.textureBytes,bytes);
    assert.equal(layout.rasterBytes,64*size*size);
  }
  assert.equal(foliageLayout({size:64,filter:'box'}).rasterBytes,1114112);
  for(const bad of [{layers:4},{layers:16},{size:32},{size:256},{size:128,filter:'box'},{filter:'unknown'}])
    assert.throws(()=>directionalAtlas(panel(),true,bad),RangeError);
});

test('compact projections keep the planted frame and average all four associated samples',()=>{
  for(const layers of [8,12]){
    const input=panel(1);
    input.colors.set([.17,.23,.46,.91,.11,.73],3);
    const high=directionalAtlas(input,true,{layers});
    const low=directionalAtlas(input,true,{layers,size:64});
    const box=directionalAtlas(input,true,{layers,size:64,filter:'box'});
    for(const result of [high,low,box]){
      for(const field of ['half','axis','centre'])assert.deepEqual(result[field],atlas[field]);
      assert.equal(result.rgba.length,result.size**2*layers*4);
    }
    // Independent RGBA8 box reference, including transparent texels at
    // the edge and empty layers when the panel is seen edge on.
    const expected=new Uint8Array(box.rgba.length);
    for(let i=0;i<high.rgba.length;i+=4){
      const x=(i/4)%128,y=Math.floor(i/512)%128;
      if((x|y)&1)continue;
      const j=4*(Math.floor(i/layerBytes)*64**2+(y/2)*64+x/2);
      for(let c=0;c<4;c++){
        const sum=[0,4,512,516].reduce((s,k)=>s+high.rgba[i+c+k],0);
        expected[j+c]=Math.round(sum/4);
      }
    }
    assert.deepEqual(box.rgba,expected);
    for(const {rgba} of [box,low])for(let i=0;i<rgba.length;i+=4){
      const x=i/4%64,y=Math.floor(i/256)%64;
      if(!x || !y || x===63 || y===63)assert.equal(rgba[i+3],0);
      if(rgba[i]>rgba[i+3] || rgba[i+1]>rgba[i+3] || rgba[i+2]>rgba[i+3])
        assert.fail('Unassociated colour');
    }
  }
});

test('eight and twelve projections agree at the four common compass directions',()=>{
  const eight=directionalAtlas(panel(1),true,{layers:8});
  const layer=(map,i)=>map.rgba.subarray(i*layerBytes,(i+1)*layerBytes);
  for(let i=0;i<4;i++)assert.deepEqual(layer(eight,2*i),layer(atlas,3*i));
});

test('a narrow twig can miss either sample grid without moving the root',()=>{
  // Two unused points fix the frame to u=32+31*x. Avoid placing
  // any edge directly on a sample. Each twig fills 62 texel rows.
  for(const [left,right,direct,box] of [[3,7,128,64],[5,9,0,64],[3,5,128,0]]){
    const a=left/(16*31),b=right/(16*31);
    const input={positions:new Float64Array([-1,0,0,1,2,0,a,0,0,b,0,0,a,2,0,b,2,0]),
      colors:new Float32Array(18).fill(1),ids:new Uint16Array([2,3,4,4,3,5])};
    for(const filter of ['direct','box']){
      const {rgba}=directionalAtlas(input,false,{size:64,filter});
      const expected=filter==='box'?box:direct;
      for(let y=1;y<=62;y++)assert.equal(rgba[4*(64*y+32)+3],expected);
    }
  }
});

test('a fitted lean leaves the same projections, foot and two-texel guard band',()=>{
  const upright=directionalAtlas(panel());
  assert.deepEqual(atlas.centre,[.5,1,0]);
  assert.deepEqual(atlas.axis,[128/124,256/124,0]);
  assert.equal(atlas.half,128/124);
  assert.equal(atlas.rgba.byteLength,12*layerBytes);
  assert.deepEqual(atlas.rgba,upright.rgba);
  const front=atlas.rgba.subarray(0,layerBytes);
  let covered=0;
  for(let i=3;i<front.length;i+=4)if(front[i])covered++;
  assert.equal(covered,124*124);
  assert.deepEqual([...front.slice((128*2+2)*4,(128*2+3)*4)],[255,128,0,255]);
  for(let i=3;i<atlas.rgba.length;i+=4)
    if(atlas.rgba[i-3]>atlas.rgba[i] || atlas.rgba[i-2]>atlas.rgba[i])assert.fail('Unassociated colour');
});

test('the nearest face changes with the direction of the projection',()=>{
  const {positions:p,ids}=panel();
  const face=z=>p.map((v,i)=>i%3===2?z:v);
  const a=directionalAtlas({
    positions:new Float32Array([...face(-1),...face(1)]),
    colors:new Float32Array(Array(8).fill(0).flatMap((_,i)=>i<4?[1,0,0]:[0,1,0])),
    ids:new Uint32Array([...ids,...ids.map(i=>i+4)]),
  });
  const centre=k=>Array.from(a.rgba.slice(layerBytes*k+4*8256,layerBytes*k+4*8257));
  assert.deepEqual(centre(0),[0,255,0,255]);
  assert.deepEqual(centre(6),[255,0,0,255]);
});

test('both diagonals of an opaque panel cover every interior sample for either winding',()=>{
  const input={...panel(),minY:0,maxY:2};
  for(const bake of [crossedAtlas,directionalAtlas]){
    for(const [a,b,c,d] of [[0,1,2,3],[1,0,3,2]]){
      for(const [p,q] of [[b,c],[c,b]])for(const [r,s] of [[b,c],[c,b]]){
        const ids=new Uint16Array([a,p,q,d,r,s]);
        const {rgba,size}=bake({...input,ids});
        for(let y=0;y<size;y++)for(let x=0;x<size;x++){
          const inside=x>=2 && y>=2 && x<size-2 && y<size-2;
          if(rgba[4*(y*size+x)+3] !== (inside?255:0))
            assert.fail(bake.name+' '+ids+' at '+x+','+y);
        }
      }
    }
  }
});

test('reject invalid indices, bounds and coordinates outside the Float32 path',()=>{
  const input=panel();
  for(const bad of [{positions:new Float32Array(12)},{ids:new Uint32Array([0,1,4])},
                    {colors:input.colors.map(()=>1.01)},{positions:input.positions.map(()=>NaN)},
                    {ids:[0,1,2]}, {positions:input.positions.map((x,i)=>i%3?x:x*1e306)},
                    {positions:input.positions.map((x,i)=>i%3?x:x*1e-250)}]){
    assert.throws(()=>directionalAtlas({...input,...bad}),RangeError);
  }
  assert.throws(()=>crossedAtlas({...input,minY:1,maxY:1}),RangeError);
});

test('directional preparation transfers only the input slices and ignores late replies',t=>{
  const saved=Object.getOwnPropertyDescriptor(globalThis,'Worker');
  t.after(()=>{
    if(saved)Object.defineProperty(globalThis,'Worker',saved);
    else delete globalThis.Worker;
  });
  let active,workers=0,stopped=0,called=0;
  const source=panel();
  source.ids=new Uint16Array([42,...source.ids,42]).subarray(1,7);
  globalThis.Worker=class{
    constructor(){active=this;workers++;}
    postMessage(data,transfer){
      this.data=structuredClone(data,{transfer});
    }
    terminate(){stopped++;}
  };
  const prepare=signal=>prepareFoliage(source,signal,data=>{called++;assert.equal(data,atlas);});
  prepare(AbortSignal.abort());
  assert.equal(workers,0);
  for(const event of ['abort','onerror','onmessageerror','onmessage']){
    const controller=new AbortController();
    prepare(controller.signal);
    const late=active.onmessage;
    assert.deepEqual(active.data,source);
    assert.equal(active.data.ids.buffer.byteLength,12);
    if(event==='abort')controller.abort();
    else active[event]({data:atlas});
    assert.equal(active.onmessage,null);
    late({data:atlas});
    controller.abort();
    assert.equal(workers,stopped);
    assert.equal(called,event==='onmessage'?1:0);
  }
  assert.equal(source.ids.buffer.byteLength,16);
  prepareFoliage({},new AbortController().signal,()=>assert.fail('Invalid input'));
  assert.equal(stopped,5);
});

const yaw=new T.Matrix4().makeRotationY(.75).scale(new T.Vector3(2,2,2)).setPosition(3,5,7);

test('a shared allowance includes complete mip chains, input slices and worker overlap',()=>{
  const input=panel(),full=foliageLayout(),box=foliageLayout({size:64,filter:'box'});
  const scratch=96+48+12+48;
  for(const limit of [-1,0.5,NaN,Number.MAX_SAFE_INTEGER+1])
    assert.throws(()=>foliageBudget({maxTextureBytes:limit}),RangeError);
  const pool=foliageBudget({maxCpuBytes:full.rasterBytes+full.baseBytes+scratch,
    maxTextureBytes:full.textureBytes+box.textureBytes});
  const a=pool.reserve(input);
  assert.deepEqual(a.layout,full);
  assert.equal(pool.reserve(input),undefined);
  a.settle();
  a.settle();
  const b=pool.reserve(input);
  assert.equal(b.layout.size,64);
  assert.equal(b.layout.filter,'direct');
  assert.equal(pool.reserve(input),undefined);
  assert.deepEqual(pool.usage(),{cpuBytes:full.baseBytes+458752+scratch,textureBytes:1310688});
  a.release();
  a.release();
  b.settle();
  assert.deepEqual(pool.usage(),{cpuBytes:196608,textureBytes:262128});
  b.release();
  b.settle();
  assert.deepEqual(pool.usage(),{cpuBytes:0,textureBytes:0});
  for(const [bytes,filter] of [[1310720,'box'],[1310719,'direct'],[458752,'direct'],[458751,undefined]]){
    const p=foliageBudget({maxCpuBytes:bytes+scratch,maxTextureBytes:262128});
    assert.equal(p.reserve(input)?.layout.filter,filter);
  }
  assert.equal(foliageBudget({maxTextureBytes:262127}).reserve(input),undefined);
});

test('a known group can fill four small slots per MiB before upgrading any model',()=>{
  const input=panel(),cap=1024**2;
  for(let n=1;n<=8;n++)for(const maxTextureBytes of [262127,cap,2*cap,3*cap,4*cap]){
    const pool=foliageBudget({maxTextureBytes}),jobs=Array(n).fill(input),later=pool.plan(jobs);
    const slots=[];
    for(let i=0;i<n;i++){
      const slot=pool.reserve(jobs[i],later[i]);
      if(!slot)continue;
      slot.settle();
      slots.push(slot);
    }
    const small=262128,large=1048560,count=Math.min(n,Math.floor(maxTextureBytes/small));
    const upgrades=Math.min(count,Math.floor((maxTextureBytes-count*small)/(large-small)));
    assert.equal(slots.length,count);
    assert.equal(slots.filter(s=>s.layout.size===128).length,upgrades);
    for(const slot of slots)slot.release();
    assert.deepEqual(pool.usage(),{cpuBytes:0,textureBytes:0});
  }
});

test('skip an impossible middle job while protecting later models and prior grants',()=>{
  const small=panel(),huge={...small,ids:new Uint16Array(2100000)};
  const pool=foliageBudget({maxCpuBytes:4*1024**2,maxTextureBytes:2*1048560+262128});
  const prior=pool.reserve(small);
  prior.settle();
  const later=pool.plan([small,huge,small]);
  assert.deepEqual(later[0],{cpuBytes:458956,textureBytes:262128});
  const first=pool.reserve(small,later[0]);
  assert.equal(first.layout.size,128);
  first.settle();
  assert.equal(pool.reserve(huge,later[1]),undefined);
  const last=pool.reserve(small,later[2]);
  assert.equal(last.layout.size,64);
  for(const slot of [first,last,prior])slot.release();
  assert.deepEqual(pool.usage(),{cpuBytes:0,textureBytes:0});
});

test('a fresh suffix plan admits a larger model after an early release',()=>{
  const small=panel(),large={...small,ids:new Uint16Array(600000)};
  const pool=foliageBudget({maxCpuBytes:1900000}),inputs=[small,small,large];
  const original=pool.plan(inputs);
  assert.equal(original[1].cpuBytes,0);
  pool.reserve(small,original[0]).release();
  const remaining=pool.plan(inputs.slice(1));
  const a=pool.reserve(small,remaining[0]);
  assert.equal(a.layout.size,64);
  a.settle();
  const b=pool.reserve(large,remaining[1]);
  assert.equal(b.layout.size,64);
  b.release();
  a.release();
  assert.deepEqual(pool.usage(),{cpuBytes:0,textureBytes:0});
});

test('compare serial allowances to every layout sequence at its byte boundaries',()=>{
  const small=panel(),large={...small,ids:new Uint16Array(600000)};
  // Independent forward simulation in preference order. Only bases
  // accumulate after each job. Treat the two 64-wide peaks separately.
  const types=[
    {key:'128direct',base:786432,peak:1835008,texture:1048560},
    {key:'64box',base:196608,peak:1310720,texture:262128},
    {key:'64direct',base:196608,peak:458752,texture:262128},
  ];
  for(const jobs of [[small,large,small,small],[large,small,small,large],[small,small,small,large]]){
    const all=[];
    function enumerate(i,keys,kept,peak,gpu){
      if(i===jobs.length){all.push({keys,peak,gpu});return;}
      const input=192+jobs[i].ids.byteLength;
      for(const type of types)
        enumerate(i+1,[...keys,type.key],kept+type.base,Math.max(peak,kept+input+type.peak),gpu+type.texture);
    }
    enumerate(0,[],0,0,0);
    const limits=field=>new Set(all.flatMap(a=>[a[field],a[field]-1]));
    for(const maxCpuBytes of limits('peak'))for(const maxTextureBytes of limits('gpu')){
      const best=all.find(s=>s.peak<=maxCpuBytes && s.gpu<=maxTextureBytes);
      const pool=foliageBudget({maxCpuBytes,maxTextureBytes}),keys=[],later=pool.plan(jobs);
      for(const [i,input] of jobs.entries()){
        const slot=pool.reserve(input,later[i]);
        if(!slot)continue;
        const {cpuBytes,textureBytes}=pool.usage();
        assert(cpuBytes<=maxCpuBytes && textureBytes<=maxTextureBytes);
        slot.settle();
        keys.push(slot.layout.size+slot.layout.filter);
      }
      if(best)assert.deepEqual(keys,best.keys);
      else assert(keys.length<jobs.length);
    }
  }
});

test('a failed or cancelled batch always returns its full allowance',async t=>{
  const prior=Object.getOwnPropertyDescriptor(globalThis,'Worker');
  t.after(()=>{
    if(prior)Object.defineProperty(globalThis,'Worker',prior);
    else delete globalThis.Worker;
  });
  const input=panel(),pool=foliageBudget({maxTextureBytes:262128});
  const empty=()=>assert.deepEqual(pool.usage(),{cpuBytes:0,textureBytes:0});
  let worker,started=0,stopped=0,broken=false;
  globalThis.Worker=class{
    constructor(){worker=this;started++;}
    postMessage(data,transfer){
      if(broken)throw Error('Transfer failed');
      this.data=structuredClone(data,{transfer});
    }
    terminate(){stopped++;}
  };
  const unexpected=()=>assert.fail('Installed a rejected batch');
  const prepare=(signal,install=unexpected,positions=[yaw])=>
    prepareFoliageBatch(input,positions,signal,pool,install);
  assert.equal(await prepare(AbortSignal.abort()),false);
  assert.equal(await prepareFoliageBatch(input,[yaw],new AbortController().signal,
    foliageBudget({maxTextureBytes:0}),unexpected),false);
  assert.equal(started,0);
  const image=directionalAtlas(input,true,{size:64,filter:'box'});
  for(const event of ['abort','onerror','onmessageerror','wrong-size','wrong-bytes','oversized','invalid-batch']){
    const c=new AbortController();
    const done=prepare(c.signal,unexpected,event==='invalid-batch'?[]:[yaw]);
    const late=worker.onmessage,fail=worker.onerror;
    assert.equal(worker.data.layout.filter,'box');
    assert.deepEqual(pool.usage(),{cpuBytes:1310924,textureBytes:262128});
    if(event==='abort')c.abort();
    else if(event==='wrong-size')late({data:atlas});
    else if(event==='wrong-bytes')late({data:{...image,rgba:new Uint8Array(10)}});
    else if(event==='oversized')late({data:{...image,rgba:new Uint8Array(196610).subarray(1,196609)}});
    else if(event==='invalid-batch')late({data:image});
    else worker[event]();
    late({data:image});
    fail();
    assert.equal(await done,false);
    empty();
  }
  broken=true;
  assert.equal(await prepare(new AbortController().signal),false);
  empty();
  broken=false;
  for(const accept of [false,true,'throw']){
    const c=new AbortController();
    let batch,released=0;
    const done=prepare(c.signal,b=>{
      batch=b;
      b.mesh.geometry.addEventListener('dispose',()=>released++);
      if(accept==='throw')throw Error('Install failed');
      return accept;
    });
    const complete=worker.onmessage;
    complete({data:image});
    if(accept==='throw')await assert.rejects(done,/Install failed/);
    else assert.equal(await done,accept);
    c.abort();
    if(accept===true){
      assert.deepEqual(pool.usage(),{cpuBytes:196608,textureBytes:262128});
      assert.equal(released,0);
      assert.equal(await prepare(new AbortController().signal),false);
      assert.equal(worker.onmessage,null);
    }
    batch.dispose();
    batch.dispose();
    assert.equal(released,1);
    empty();
  }
  for(const event of ['abort','reject','decline','accept','dispose']){
    const c=new AbortController(),pending=Promise.withResolvers();
    let batch,released=0;
    const done=prepare(c.signal,b=>{
      batch=b;
      b.mesh.geometry.addEventListener('dispose',()=>released++);
      return pending.promise;
    });
    worker.onmessage({data:image});
    await Promise.resolve();
    if(event==='abort')c.abort();
    assert.deepEqual(pool.usage(),{cpuBytes:196608,textureBytes:262128});
    if(event==='dispose')batch.dispose();
    if(event==='reject'){
      pending.reject(Error('Late error'));
      await assert.rejects(done,/Late error/);
    }else{
      pending.resolve(event!=='decline');
      assert.equal(await done,event==='accept');
    }
    assert.equal(released,event==='accept'?0:1);
    batch.dispose();
    assert.equal(released,1);
    empty();
  }
  assert.equal(started,stopped);
  assert.equal(input.positions.byteLength,96);
  const source=new T.Mesh(),shadowCamera=new T.OrthographicCamera();
  source.castShadow=true;
  let layer;
  const declined=prepare(new AbortController().signal,b=>{
    layer=shadowReplacement(source,b.mesh,{view:new T.PerspectiveCamera(),shadowCamera,
      layer:30,release:b.dispose});
    assert(layer.active(true));
    return false;
  });
  worker.onmessage({data:image});
  assert.equal(await declined,false);
  assert.equal(source.layers.mask,1);
  assert.equal(shadowCamera.layers.mask,1);
  assert.equal(source.children.length,0);
  layer.dispose();
  empty();
  let released=0,brokenBatch;
  const done=prepare(new AbortController().signal,b=>{
    brokenBatch=b;
    const shader={...T.ShaderLib.standard,uniforms:{}};
    b.mesh.material.onBeforeCompile(shader);
    b.mesh.geometry.addEventListener('dispose',()=>{throw Error('Broken listener');});
    for(const resource of [b.mesh.material,shader.uniforms.foliageImages.value])
      resource.addEventListener('dispose',()=>released++);
  });
  worker.onmessage({data:image});
  assert.equal(await done,true);
  assert.throws(()=>brokenBatch.dispose(),/Broken listener/);
  assert.equal(released,2);
  empty();
  delete globalThis.Worker;
  assert.equal(await prepare(new AbortController().signal),false);
  empty();
});

test('shader selection follows texture depth across changes of atlas size',()=>{
  let key;
  for(const [layers,size] of [[12,128],[8,64],[12,64]]){
    const a=directionalAtlas(panel(1),true,{size,layers});
    const batch=foliageViews([yaw],a),m=batch.mesh.material;
    const shader={...T.ShaderLib.standard,uniforms:{}};
    m.onBeforeCompile(shader);
    const {foliageImages}=shader.uniforms;
    assert.equal(m.defines.FOLIAGE_LAYERS,layers.toFixed(1));
    assert.equal(foliageImages.value.image.depth,layers);
    assert.equal(foliageImages.value.image.width,size);
    assert.equal(foliageImages.value.image.height,size);
    key??=m.customProgramCacheKey();
    assert.equal(m.customProgramCacheKey(),key);
    batch.dispose();
  }
});

test('the foot stays planted and the bounds contain every yaw',()=>{
  const batch=foliageViews([yaw],atlas);
  const {geometry:g}=batch.mesh;
  const {position,normal,foliageFrame}=g.attributes;
  const centre=new T.Vector3().fromBufferAttribute(position,0);
  const axis=new T.Vector3().fromBufferAttribute(normal,0);
  assert(centre.clone().addScaledVector(axis,-.5+2/128).distanceTo(new T.Vector3(3,5,7))<1e-6);
  assert(Math.abs(foliageFrame.getY(0)-Math.sin(.75))<1e-6);
  assert(Math.abs(foliageFrame.getZ(0)-Math.cos(.75))<1e-6);
  for(const end of [-.5,.5])for(let i=0;i<32;i++){
    const v=new T.Vector3(Math.cos(i),0,Math.sin(i)).multiplyScalar(foliageFrame.getX(0));
    v.add(centre).addScaledVector(axis,end);
    assert(g.boundingBox.containsPoint(v) && g.boundingSphere.containsPoint(v));
  }
  batch.dispose();
});

test('ten thousand sites fit in a single indexed mesh with 16-bit indices',()=>{
  const batch=foliageViews(Array(10000).fill(yaw),atlas);
  const {geometry:g}=batch.mesh;
  assert.equal(g.attributes.position.count,40000);
  assert.equal(g.index.count,60000);
  assert(g.index.array instanceof Uint16Array);
  assert.equal(Object.values(g.attributes).reduce((s,a)=>s+a.array.byteLength,g.index.array.byteLength),2040000);
  batch.dispose();
});

test('switch index width before a vertex would use the primitive restart value',()=>{
  for(const n of [16383,16384]){
    const batch=foliageViews(Array(n).fill(yaw),atlas);
    const {array}=batch.mesh.geometry.index;
    assert.equal(array.BYTES_PER_ELEMENT,n===16383?2:4);
    assert.equal(array.at(-1),4*n-1);
    batch.dispose();
  }
});

test('directly generated quads match a separately compacted tail, including an odd prefix',()=>{
  const g=new T.BufferGeometry(),keep=405;
  // 305 distinct source slots in a permuted stream with holes and seams.
  const slots=Array.from({length:keep},(_,i)=>(i*31%305)*2);
  g.setIndex([...slots,0,1,2]);
  g.setAttribute('position',new T.Float32BufferAttribute(Array.from({length:610*3},(_,i)=>i%17),3));
  g.setAttribute('normal',new T.Float32BufferAttribute(new Float32Array(610*3).fill(.25),3));
  g.setAttribute('color',new T.Uint8BufferAttribute(Uint8Array.from({length:610*4},(_,i)=>i%251),4,true));
  const base=new T.Mesh(g,new T.MeshStandardMaterial({side:T.DoubleSide,vertexColors:true}));
  const saved=g.toJSON();
  for(const n of [110,10000,16307,16308]){
    const poses=Array.from({length:n},(_,i)=>i%2?yaw:new T.Matrix4().makeTranslation(i%32,0,-1));
    const standalone=foliageViews(poses,atlas);
    const reference=replaceIndexedTail(g,keep,standalone.mesh.geometry);
    const direct=foliageViews(poses,atlas,{base,keep});
    const packed=direct.mesh.geometry;
    assert.equal(packed.attributes.position.count,305+4*n);
    assert.equal(packed.index.array.BYTES_PER_ELEMENT,n<16308?2:4);
    assert.deepEqual(packed.index.array,reference.index.array);
    for(const [name,attr] of Object.entries(reference.attributes)){
      const actual=packed.getAttribute(name);
      assert.equal(actual.normalized,attr.normalized);
      assert.equal(actual.gpuType,attr.gpuType);
      assert.deepEqual(actual.array,attr.array);
    }
    // The largest placement has scale two. Subtracting two nearly
    // identical sphere radii would lose precision on a wide layout.
    const margin=2*atlas.half+Math.hypot(...atlas.axis);
    reference.boundingBox.expandByScalar(margin);
    for(const corner of ['min','max'])
      assert(reference.boundingBox[corner].distanceTo(packed.boundingBox[corner])<1e-10);
    assert(reference.boundingSphere.center.equals(packed.boundingSphere.center));
    assert(Math.abs(reference.boundingSphere.radius+margin-packed.boundingSphere.radius)<1e-10);
    reference.dispose();
    standalone.dispose();
    direct.dispose();
  }
  assert.deepEqual(g.toJSON(),saved);
});

test('the mirror orders private quads by transformed depth and uploads only a changed tail',()=>{
  const g=new T.PlaneGeometry();
  g.setAttribute('color',new T.BufferAttribute(new Uint8Array(16).fill(255),4,true));
  const base=new T.Mesh(g,new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide}));
  const scene=new T.Scene(),eye=new T.PerspectiveCamera(),target=new T.WebGLRenderTarget();
  for(const n of [3,16384]){
    const poses=Array.from({length:n},(_,i)=>new T.Matrix4().makeTranslation(i,0,0));
    const {mesh,drawReflection,dispose}=foliageViews(poses,atlas,{base,keep:3,sortedReflection:true});
    const {geometry,material}=mesh,saved=geometry.index.array.slice();
    scene.add(mesh);
    mesh.rotation.y=-Math.PI/2;
    mesh.updateMatrixWorld();
    let proxy,layer,released=0;
    function inspect(reverse,version){
      eye.rotation.y=reverse?Math.PI:0;
      eye.updateMatrixWorld();
      const result=drawReflection(scene,target,()=>{
        scene.onBeforeRender(null,scene,eye,target);
        assert(Array.isArray(mesh.material));
        if(!proxy){
          proxy=mesh.geometry;
          layer=mesh.material[1];
          for(const obj of [geometry,material,proxy,layer])obj.addEventListener('dispose',()=>released++);
          assert.notEqual(proxy.index.array.buffer,saved.buffer);
          assert.notEqual(proxy.index.array.buffer,geometry.index.array.buffer);
          for(const [name,a] of Object.entries(geometry.attributes))assert.equal(proxy.attributes[name],a);
          assert.deepEqual(proxy.groups,[{start:0,count:3,materialIndex:0},{start:3,count:n*6,materialIndex:1}]);
          assert(layer.transparent && layer.forceSinglePass && layer.depthTest && !layer.depthWrite);
          assert(!layer.alphaToCoverage && !layer.premultipliedAlpha);
        }
        assert.equal(mesh.geometry,proxy);
        assert.equal(mesh.material[0],material);
        assert.equal(mesh.material[1],layer);
        const {index}=proxy;
        assert.equal(index.version,version);
        assert.equal(index.array.BYTES_PER_ELEMENT,n===3?2:4);
        assert.deepEqual(index.array.subarray(0,3),saved.subarray(0,3));
        for(let i=0;i<n;i++)for(let j=0;j<6;j++)
          assert.equal(index.array[3+6*i+j],saved[3+6*(reverse?n-1-i:i)+j]);
        if(index.version)assert.deepEqual(index.updateRanges,[{start:3,count:n*6}]);
        return 17;
      });
      assert.equal(result,17);
      assert.equal(mesh.material,material);
      assert.equal(mesh.geometry,geometry);
      assert.deepEqual(geometry.index.array,saved);
      assert(!Object.hasOwn(scene,'onBeforeRender'));
    }
    inspect(false,0);
    inspect(true,1);
    inspect(true,1);
    inspect(false,2);
    dispose();
    assert.equal(released,4);
    assert.equal(proxy.attributes.position,geometry.attributes.position);
  }
  target.dispose();
  g.dispose();
  base.material.dispose();
});

test('a reflected order uses at most one shift per card on average before a full sort',t=>{
  const scene=new T.Scene(),eye=new T.PerspectiveCamera(),target=new T.WebGLRenderTarget();
  const native=t.mock.method(Object.getPrototypeOf(Uint16Array.prototype),'sort');
  // The final zero needs four shifts. The first two prefixes have
  // one and two inversions, so the second runs out mid-insertion.
  for(const [depths,fallbacks] of [
    [[2,1,3,4,0],0],[[2,3,1,4,0],1],[[4,3,2,2,0],1],
  ]){
    const poses=depths.map(z=>new T.Matrix4().makeTranslation(0,0,z-20));
    const batch=foliageViews(poses,atlas,{sortedReflection:true});
    const {mesh}=batch,source=mesh.geometry.index.array;
    const slots=depths.map((_,i)=>i).sort((a,b)=>depths[a]-depths[b] || a-b);
    const expected=source.map((_,i)=>source[6*slots[Math.floor(i/6)]+i%6]);
    scene.add(mesh);
    const calls=native.mock.callCount();
    batch.drawReflection(scene,target,()=>{
      scene.onBeforeRender(null,scene,eye,target);
      assert.equal(native.mock.callCount()-calls,fallbacks);
      const {index}=mesh.geometry;
      assert.deepEqual(index.array,expected);
      assert.equal(index.version,1);
      assert.deepEqual(index.updateRanges,[{start:0,count:30}]);
    });
    batch.dispose();
  }
  target.dispose();
});

test('translation, tight turns, exact ties and parent motion agree with a fresh full sort',()=>{
  const scene=new T.Scene(),eye=new T.PerspectiveCamera(),target=new T.WebGLRenderTarget();
  // Permute each row so neither turn direction matches slot order.
  const poses=Array.from({length:110},(_,i)=>new T.Matrix4().makeTranslation(i*7%11,i%3,Math.floor(i/11)));
  const batch=foliageViews(poses,atlas,{sortedReflection:true});
  const {mesh}=batch,{geometry}=mesh,group=new T.Group();
  scene.add(group);
  group.add(mesh);
  const source=geometry.index.array,expected=source.slice();
  let version=0;
  for(const [parent,turn,move] of [[0,0,0],[0,1e-10,0],[0,1e-10,500],[0,1e-9,500],
    [0,0,500],[0,-1e-10,0],[.4,0,0],[.4,.001,4],[.4,.001,-4],[-1.3,1.2,0],[0,0,0]]){
    group.rotation.y=parent;
    group.position.z=move;
    scene.updateMatrixWorld();
    eye.rotation.y=turn;
    eye.position.x=-move;
    eye.updateMatrixWorld();
    const view=new T.Matrix4().multiplyMatrices(eye.matrixWorldInverse,mesh.matrixWorld);
    const depths=poses.map((_,i)=>new T.Vector3().fromBufferAttribute(geometry.attributes.position,i*4)
      .applyMatrix4(view).z);
    const slots=poses.map((_,i)=>i).sort((a,b)=>depths[a]-depths[b] || a-b);
    const sorted=source.map((_,i)=>source[slots[Math.floor(i/6)]*6+i%6]);
    if(sorted.some((v,i)=>v!==expected[i]))version++;
    expected.set(sorted);
    batch.drawReflection(scene,target,()=>{
      scene.onBeforeRender(null,scene,eye,target);
      assert.deepEqual(mesh.geometry.index.array,expected);
      assert.equal(mesh.geometry.index.version,version);
    });
  }
  assert(version>=5);
  batch.dispose();
  target.dispose();
});

test('a reflected layer restores the main batch before another pass and after a throw',()=>{
  const batch=foliageViews([yaw],atlas,{sortedReflection:true});
  const {mesh,drawReflection}=batch,{geometry,material}=mesh;
  const scene=new T.Scene(),camera=new T.PerspectiveCamera();
  const mirror=new T.WebGLRenderTarget(),other=new T.WebGLRenderTarget();
  scene.add(mesh);
  let visits=0;
  const packed=()=>{
    assert.equal(mesh.geometry,geometry);
    assert.equal(mesh.material,material);
  };
  const before=scene.onBeforeRender=function(){
    assert.equal(this,scene);
    packed();
    visits++;
  };
  function pass(target){
    scene.onBeforeRender(null,scene,camera,target);
  }
  for(const nested of [false,true]){
    assert.throws(()=>drawReflection(scene,mirror,()=>{
      pass(other);
      packed();
      pass(mirror);
      assert.notEqual(mesh.geometry,geometry);
      assert.equal(mesh.geometry.groups.length,1);
      if(nested){
        pass(other);
        packed();
      }
      throw Error('interrupted draw');
    }),/interrupted draw/);
    assert.equal(scene.onBeforeRender,before);
    packed();
  }
  assert.equal(visits,5);
  mirror.samples=4;
  drawReflection(scene,mirror,()=>{pass(mirror);packed();});
  mirror.samples=0;
  mesh.geometry.setDrawRange(0,3);
  drawReflection(scene,mirror,()=>{pass(mirror);packed();});
  mesh.geometry.setDrawRange(0,Infinity);
  batch.dispose();
  drawReflection(scene,mirror,()=>{pass(mirror);packed();});
  mirror.dispose();
  other.dispose();
});

test('unsupported transforms and atlas layouts leave the full mesh alone',()=>{
  for(const matrix of [new T.Matrix4().makeRotationX(.1),new T.Matrix4().makeScale(1,2,1),
                       new T.Matrix4().makeScale(-1,-1,-1),new T.Matrix4().makeScale(1e40,1e40,1e40)]){
    assert.equal(foliageViews([matrix],atlas),undefined);
  }
  for(const bad of [{axis:[0,-1,0]},{centre:[0,Infinity,0]},{rgba:new Uint8Array(4)},{layers:11}])
    assert.equal(foliageViews([yaw],{...atlas,...bad}),undefined);
});

test('the prefix is static and opaque, with no change to the original material or attributes',()=>{
  const g=new T.PlaneGeometry();
  g.setAttribute('color',new T.BufferAttribute(new Uint8Array(16).fill(200),4,true));
  const mat=new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide});
  const base=new T.Mesh(g,mat);
  const build=()=>foliageViews([yaw],atlas,{base,keep:3});
  const batch=build();
  const {geometry,material}=batch.mesh;
  assert.notEqual(material,mat);
  assert.equal(mat.alphaToCoverage,false);
  assert.equal(geometry.index.count,9);
  for(let i=0;i<3;i++){
    assert.equal(geometry.attributes.foliageFrame.getX(i),0);
    assert.equal(geometry.attributes.color.getX(i),200/255);
    assert.equal(geometry.attributes.position.getX(i),g.attributes.position.getX(g.index.getX(i)));
  }
  assert(geometry.attributes.foliageFrame.getX(3)>0);
  batch.dispose();
  assert.equal(g.index.count,6);
  assert(!g.attributes.foliageFrame);
  base.material=Object.assign(mat.clone(),{premultipliedAlpha:true,
    blendEquation:T.ReverseSubtractEquation,blendEquationAlpha:T.SubtractEquation});
  const mixed=build();
  assert.equal(mixed.mesh.material.alphaToCoverage,true);
  assert.equal(mixed.mesh.material.premultipliedAlpha,false);
  assert.equal(mixed.mesh.material.blendEquation,T.AddEquation);
  assert.equal(mixed.mesh.material.blendEquationAlpha,T.AddEquation);
  assert.equal(base.material.premultipliedAlpha,true);
  assert.equal(base.material.blendEquation,T.ReverseSubtractEquation);
  assert.equal(base.material.blendEquationAlpha,T.SubtractEquation);
  mixed.dispose();
  for(const props of [{alphaHash:true},{alphaMap:new T.Texture()},{alphaToCoverage:true},{transparent:true},
                      {emissiveMap:new T.Texture()},{roughnessMap:new T.Texture()},{normalMap:new T.Texture()}]){
    base.material=Object.assign(mat.clone(),props);
    assert.equal(build(),undefined);
  }
  base.material=Object.assign(mat.clone(),{envMap:new T.CubeTexture()});
  const sky=build();
  assert.equal(sky.mesh.material.envMap,base.material.envMap);
  sky.dispose();
  const custom=()=>{};
  base.material=mat.clone();
  base.material.onBeforeCompile=custom;
  assert.equal(build(),undefined);
  assert.equal(base.material.onBeforeCompile,custom);
  base.material=mat;
  for(const name of ['normal','color']){
    const saved=g.getAttribute(name);
    g.deleteAttribute(name);
    assert.equal(build(),undefined);
    g.setAttribute(name,saved);
  }
  g.setAttribute('foliageFrame',g.attributes.position);
  assert.equal(build(),undefined);
});

test('the offline area control clamps each layer separately and leaves the atlas untouched',()=>{
  const rgba=new Uint8Array(4*4*4*2);
  const image={rgba,size:4,layers:2};
  // An opaque layer next to an empty one passes exactly half everywhere.
  rgba.fill(255,0,4*4*4);
  assert.deepEqual(foliageAreaThresholds(image),[.5,.5,.5]);
  // One bright column in every layer. The 2x2 level is [128,0] in
  // both rows. Only the leftmost quarter may pass the binary test.
  for(let i=0;i<32;i++)rgba[i*4+3]=i%4?0:255;
  const saved=rgba.slice();
  assert.deepEqual(foliageAreaThresholds(image),[.5,.5,.5]);
  // A dimmer stripe still passes at the centre, but after filtering,
  // even a clamped bilinear sample stays below the original threshold.
  for(let i=3;i<rgba.length;i+=16)rgba[i]=192;
  assert.deepEqual(foliageAreaThresholds(image),[.5,(96*16-.5)/(16*255),.5]);
  for(let i=3;i<rgba.length;i+=16)rgba[i]=255;
  assert.deepEqual(rgba,saved);
});

test('area cutoffs reach the closest attainable count under direct bilinear sampling',()=>{
  const size=8,layers=8,rgba=new Uint8Array(4*size*size*layers);
  for(let i=0;i<rgba.length/4;i++)rgba[i*4+3]=(i*73 ^ i*i>>>4)&255;
  const saved=rgba.slice(),levels=foliageAreaThresholds({rgba,size,layers});
  assert.deepEqual(rgba,saved);
  let images=Array.from({length:layers},(_,k)=>Array.from({length:size},(_,y)=>
    Array.from({length:size},(_,x)=>rgba[4*((k*size+y)*size+x)+3])));
  let fraction;
  for(const [level,cutoff] of levels.entries()){
    const n=size>>level,clamp=x=>Math.min(n-1,Math.max(0,x)),samples=[];
    for(const image of images)for(let y=-.25;y<n-.5;y+=.5)for(let x=-.25;x<n-.5;x+=.5){
      const u=Math.floor(x),v=Math.floor(y);
      function row(j){
        const values=image[clamp(j)],t=x-u;
        return (1-t)*values[clamp(u)]+t*values[clamp(u+1)];
      }
      samples.push(((1-(y-v))*row(v)+(y-v)*row(v+1))/255);
    }
    assert.equal(samples.length,4*n*n*layers);
    const count=value=>samples.filter(a=>a>=value).length;
    if(level===0)fraction=count(.5)/samples.length;
    const error=value=>Math.abs(count(value)-fraction*samples.length);
    const choices=[1,...new Set(samples.filter(v=>v>0))];
    assert.equal(error(Math.fround(cutoff)),Math.min(...choices.map(error)));
    if(n===1)break;
    images=images.map(image=>Array.from({length:n/2},(_,y)=>
      Array.from({length:n/2},(_,x)=>{
        const a=image[2*y],b=image[2*y+1];
        return Math.round((a[2*x]+a[2*x+1]+b[2*x]+b[2*x+1])/4);
      })));
  }
});

test('the footprint option follows only selected single-sample targets',()=>{
  assert.equal(foliageViews([yaw],atlas,{footprintTarget:true}),undefined);
  const first={samples:0},second={samples:1},multi={samples:4};
  let selected;
  for(const coverage of [true,false])for(const footprintTarget of [undefined,t=>t===selected]){
    const batch=foliageViews([yaw],atlas,{coverage,footprintTarget});
    const m=batch.mesh.material,shader={...T.ShaderLib.standard,uniforms:{}};
    try{
      m.onBeforeCompile(shader);
      const {foliageSingleTarget:single,foliageSamples:samples}=shader.uniforms;
      assert.equal(!!single,!!footprintTarget);
      assert.equal(!!m.defines.FOLIAGE_FOOTPRINT,!!single);
      for(const [target,current,expected] of [[first,null,false],[first,first,true],[first,second,false],
        [second,second,true],[multi,multi,false],[null,null,false],[second,first,false],[first,first,true]]){
        selected=current;
        const attrs=target?null:{antialias:coverage};
        m.onBeforeRender({getRenderTarget:()=>target,getContextAttributes:()=>attrs});
        assert.equal(samples.value,coverage && (target?target.samples>1:!!attrs?.antialias));
        if(single)assert.equal(single.value,expected);
      }
    }finally{batch.dispose();}
  }
});

test('detail selects only the antialiased canvas and requested four-sample targets',()=>{
  assert.equal(foliageViews([yaw],atlas,{detailTarget:true}),undefined);
  const first={samples:4},other={samples:4},calls=[];
  let selected=null;
  const batch=foliageViews([yaw],atlas,{detailTarget:t=>{
    calls.push(t);
    return t===selected?true:1;
  },footprintTarget:()=>true});
  const m=batch.mesh.material,shader={...T.ShaderLib.standard,uniforms:{}};
  try{
    m.onBeforeCompile(shader);
    assert.equal(m.defines.FOLIAGE_DETAIL,1);
    const {foliageDetail,foliageSamples,foliageSingleTarget}=shader.uniforms;
    function draw(target,attrs,expected){
      m.onBeforeRender({getRenderTarget:()=>target,getContextAttributes:()=>attrs});
      assert.equal(foliageDetail.value,expected);
      assert.equal(foliageSamples.value,target?target.samples>1:!!attrs?.antialias);
      assert.equal(foliageSingleTarget.value,!!target && target.samples<=1);
    }
    draw(null,{antialias:true},true);
    draw(null,null,false);
    draw(null,{antialias:false},false);
    draw(first,null,false);
    selected=first;
    draw(first,null,true);
    draw(other,null,false);
    draw(null,{antialias:true},false);
    selected=other;
    draw(other,null,true);
    for(const samples of [0,1,2,8]){
      selected={samples};
      draw(selected,null,false);
    }
    draw(null,{antialias:true},false);
    assert.deepEqual(calls,[null,first,first,other,null,other,null]);
  }finally{batch.dispose();}
});

test('disabled coverage and the sorted reflection cannot inherit detail from a source material',()=>{
  const g=new T.PlaneGeometry();
  g.setAttribute('color',new T.BufferAttribute(new Uint8Array(16).fill(255),4,true));
  const base=new T.Mesh(g,new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide}));
  base.material.defines.FOLIAGE_DETAIL=1;
  const scene=new T.Scene(),eye=new T.PerspectiveCamera(),mirror=new T.WebGLRenderTarget();
  function excluded(m){
    const shader={...T.ShaderLib.standard,uniforms:{}};
    m.onBeforeCompile(shader);
    assert(!Object.hasOwn(m.defines,'FOLIAGE_DETAIL'));
    assert(!Object.hasOwn(shader.uniforms,'foliageDetail'));
    m.onBeforeRender({getRenderTarget:()=>({samples:4})});
  }
  try{
    for(const options of [{},{coverage:false,detailTarget:()=>assert.fail('disabled detail')}]){
      const batch=foliageViews([yaw],atlas,{base,keep:3,...options});
      try{excluded(batch.mesh.material);}finally{batch.dispose();}
    }
    const batch=foliageViews([yaw],atlas,{base,keep:3,sortedReflection:true,
      detailTarget:()=>assert.fail('sorted detail')});
    const {mesh}=batch,main=mesh.material;
    scene.add(mesh);
    try{
      batch.drawReflection(scene,mirror,()=>{
        scene.onBeforeRender(null,scene,eye,mirror);
        const layer=mesh.material[1];
        excluded(layer);
        assert(layer.transparent && !layer.depthWrite && !layer.alphaToCoverage);
      });
      assert.equal(mesh.material,main);
      assert.equal(main.defines.FOLIAGE_DETAIL,1);
      assert.equal(base.material.defines.FOLIAGE_DETAIL,1);
    }finally{batch.dispose();}
  }finally{g.dispose();base.material.dispose();mirror.dispose();}
});

test('the same material chooses sample coverage per render target and releases private data',()=>{
  const batch=foliageViews([yaw],atlas),{mesh}=batch;
  const {material}=mesh;
  new T.Scene().add(mesh);
  const shader={...T.ShaderLib.standard,uniforms:{}};
  material.onBeforeCompile(shader);
  const {foliageSamples,foliageImages}=shader.uniforms;
  assert.equal(material.blending,T.CustomBlending);
  assert.equal(material.blendSrcAlpha,T.ZeroFactor);
  assert.equal(material.blendDstAlpha,T.OneFactor);
  for(const [target,aa,expected] of [[null,true,true],[{samples:0},true,false],[{samples:4},false,true],[null,false,false]]){
    material.onBeforeRender({getRenderTarget:()=>target,getContextAttributes:()=>({antialias:aa})});
    assert.equal(foliageSamples.value,expected);
  }
  for(const attrs of [{antialias:true},null,{antialias:true}]){
    material.onBeforeRender({getRenderTarget:()=>null,getContextAttributes:()=>attrs});
    assert.equal(foliageSamples.value,!!attrs);
  }
  let released=0;
  for(const resource of [mesh.geometry,material,foliageImages.value])resource.addEventListener('dispose',()=>released++);
  batch.dispose();
  assert.equal(mesh.parent,null);
  assert.equal(released,3);
});
