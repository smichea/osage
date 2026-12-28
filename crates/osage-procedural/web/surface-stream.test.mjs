// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import * as T from 'three';
import {surfaceStream,surfaceVariants} from './surface-stream.mjs';
import {surfaceBytes} from './surface-budget.mjs';
import {surfaceView} from './surface-view.mjs';
import {useLimestoneRelief} from './surface-relief.mjs';
import {refineSurface, surfaceTile, surfacePlane} from './surface.mjs';
import {streamBoxLight} from '../../osage-hologram/web/box-layer.mjs';
import {boxVisibility} from '../../osage-hologram/web/box-visibility.mjs';

const stone = {version:1, room:127, material:'limestone'};
const oak = {...stone, material:'oak'};
const originalWorker = Object.getOwnPropertyDescriptor(globalThis,'Worker');

test('direct refinement accepts offset byte views across realms and rejects detached or forged parents',()=>{
  const foreign=runInNewContext(`src=>{
    const bytes=new Uint8Array(src.length+7).subarray(7);
    bytes.set(src);
    return bytes;
  }`);
  const parent=surfaceTile(oak,64).levels[0];
  for(const key of ['colour','relief']){
    const bytes=foreign(parent[key]);
    const refine=view=>refineSurface(oak,{...parent,[key]:view});
    assert.deepEqual(refine(bytes),refineSurface(oak,parent));
    assert.deepEqual([...bytes],[...parent[key]]);
    structuredClone(bytes.buffer,{transfer:[bytes.buffer]});
    assert.throws(()=>refine(bytes),RangeError);
    const forged=new Uint16Array(parent[key].length);
    Object.defineProperty(forged,Symbol.toStringTag,{value:'Uint8Array'});
    assert.throws(()=>refine(forged),RangeError);
  }
  for(const detailed of [true,false]){
    const packed=surfacePlane(oak,64,detailed).levels[0];
    const refine=plane=>surfacePlane(oak,128,detailed,{...packed,plane});
    assert.deepEqual(refine(foreign(packed.plane)),refine(packed.plane));
    assert.throws(()=>refine(new Uint8ClampedArray(packed.plane)),RangeError);
  }
});

function harness(t,options={}) {
  const workers=[], jobs=[], uploads=[], errors=[], disposed=new Set(), live=new Set();
  const memory={live:0,peak:0};
  t.after(()=>{
    if (originalWorker) Object.defineProperty(globalThis,'Worker',originalWorker);
    else delete globalThis.Worker;
  });
  globalThis.Worker=class {
    constructor() { workers.push(this); }
    postMessage(data) {
      assert(!this.stopped);
      const {recipe,size,parent,packed,detailed,boxes}=structuredClone(data);
      const complete=this.onmessage;
      if(boxes) {
        jobs.push({complete:()=>complete({data:boxVisibility({...data,boxes})})});
        return;
      }
      jobs.push({recipe,size,parent,complete:()=>{
        if(packed) {
          const tile=surfacePlane(recipe,size,detailed,parent);
          complete({data:structuredClone(tile,{transfer:tile.levels.map(l=>l.plane.buffer)})});
          return;
        }
        const tile=parent ? {levels:[refineSurface(recipe,parent)]} : surfaceTile(recipe,size);
        complete({data:structuredClone(tile,{transfer:tile.levels.flatMap(l=>[l.colour.buffer,l.relief.buffer])})});
      }});
    }
    terminate(){ this.stopped=true; }
  };
  let bound,active;
  const gl={TEXTURE_2D:1,TEXTURE_MIN_LOD:2,TEXTURE0:3,
    texParameterf(target,key,value) {
      assert.equal(active,gl.TEXTURE0);
      assert(live.has(bound));
      assert.equal(target,1);
      assert.equal(key,2);
      bound.minLod=value;
    }};
  const r={capabilities:{getMaxAnisotropy:()=>8},
    getContext:()=>gl, properties:{get:map=>({__webglTexture:map})},
    state:{
      activeTexture(slot){active=slot;},
      bindTexture(t,texture){bound=texture;},
      unbindTexture(){bound=null;},
    },
    initTexture(map) {
      assert(!disposed.has(map) && !live.has(map));
      live.add(map);
      uploads.push(map);
      const length=map.mipmaps.reduce((sum,m)=>sum+m.data.byteLength,0)||map.image.data.byteLength;
      memory.live+=length;
      memory.peak=Math.max(memory.peak,memory.live);
      map.addEventListener('dispose',()=>{
        assert(live.delete(map));
        memory.live-=length;
        disposed.add(map);
      });
    }};
  const pool=surfaceStream(r,{holdFrames:3,fadeFrames:2,onError:e=>errors.push(e),...options});
  t.after(()=>{
    pool.dispose();
    assert.equal(live.size,0);
    assert.equal(memory.live,0);
    assert.deepEqual(pool.usage,{textureBytes:0,levelBytes:0});
    assert(workers.every(w=>w.stopped));
    assert(!bound);
  });
  function advance(frame) {
    const n=uploads.length;
    // A cached binding on unit zero need not make that unit active.
    active=gl.TEXTURE0+1;
    const changed=pool.advance(frame);
    assert(uploads.length-n<=1);
    assert(memory.peak<=(options.maxBytes??Infinity));
    assert.equal(pool.usage.textureBytes,memory.live);
    return changed;
  }
  let delivered=0;
  function tick(pairs,options) {
    while (delivered<jobs.length) jobs[delivered++].complete();
    for (const [handle,pixels] of pairs) handle.request(pixels);
    return advance(options);
  }
  return {r,pool,workers,jobs,uploads,errors,disposed,live,advance,tick,memory};
}

test('incremental packets preserve every byte of the monolithic bake',()=>{
  for (const recipe of [stone,{...stone,version:2},oak,{...stone,material:'enamel',surface:777},
    {...stone,material:'aggregate'}]) {
    const expected=surfaceTile(recipe,512);
    const levels=surfaceTile(recipe,64).levels;
    for (let n=128;n<=512;n*=2) levels.unshift(refineSurface(recipe,levels[0]));
    for (let i=0;i<levels.length;i++) for (const name of ['colour','relief']) {
      const match=Buffer.from(levels[i][name]).equals(expected.levels[i][name]);
      assert(match,recipe.material+' '+name+' '+levels[i].size);
    }
    assert.throws(()=>refineSurface(recipe,levels[0]),RangeError);
    assert.throws(()=>refineSurface(recipe,{size:128}),RangeError);
  }
});

test('aggregate variation is opt-in and follows the recipe across copies and tiers',()=>{
  const source=new T.MeshStandardMaterial();
  const recipe={...stone,material:'aggregate'};
  const compile=source.onBeforeCompile,key=source.customProgramCacheKey;
  function check(detailed,surface,varied){
    const group=surfaceVariants(source,{...recipe,surface},detailed,{varyAggregate:varied});
    const copy=source.clone();
    group.include(copy);
    function shader(material){
      const result={fragmentShader:T.ShaderLib.standard.fragmentShader,uniforms:{}};
      source.onBeforeCompile.call(material,result);
      return result;
    }
    const {fragmentShader:src,uniforms}=shader(copy);
    const phase=uniforms.osagePhase?.value.toArray();
    assert.deepEqual(phase,shader(source).uniforms.osagePhase?.value.toArray());
    if(varied){
      assert.equal(src.match(/textureGrad\(map,/g)?.length,1);
      assert(!src.includes('texture2D(map, vMapUv)'));
      assert(!src.includes('#include <roughnessmap_fragment>'));
      assert(src.includes('roughnessFactor *= osageTile.g'));
      assert(src.includes(detailed?'osageTile.ba':'osageTile.rg'));
      assert.equal(src.includes('vec2 uv = osageUV, dx = osageDx, dy = osageDy'),detailed);
      assert.equal((src.match(/textureGrad\(bumpMap,/g)??[]).length,detailed?4:0);
    }else{
      assert.equal(phase,undefined);
      assert(!src.includes('#define OSAGE_AGGREGATE_FRAME'));
      assert(src.includes('texture2D(map, vMapUv)'));
    }
    const program=source.customProgramCacheKey();
    copy.dispose();
    group.dispose();
    assert.equal(source.onBeforeCompile,compile);
    assert.equal(source.customProgramCacheKey,key);
    return {program,phase};
  }
  for(const [input,varyAggregate] of [[oak,true],[recipe,1]]){
    assert.throws(()=>surfaceVariants(source,input,true,{varyAggregate}),TypeError);
    assert.equal(source.map,null);
    assert.equal(source.onBeforeCompile,compile);
  }
  for(const detailed of [false,true]){
    const plain=check(detailed,0,false);
    const a=check(detailed,0,true),b=check(detailed,1,true);
    assert.notEqual(a.program,plain.program);
    assert.equal(a.program,b.program);
    assert.notDeepEqual(a.phase,b.phase);
    assert.deepEqual(a.phase,[285,224].map(n=>n*Math.PI/512));
  }
  source.dispose();
});

for(const detailed of [false,true]){
  test('packed copies follow the first map, fades, eviction and return, detailed='+detailed,t=>{
    const recipe={...stone,material:'aggregate'};
    const {pool,tick,workers,live,errors}=harness(t,{
      packed:true,detailed,maxSize:128,maxBytes:128*1024,fadeBase:true,
    });
    const handle=pool.acquire(recipe);
    const source=new T.MeshStandardMaterial({roughness:.72,bumpScale:.38});
    const group=surfaceVariants(source,recipe,detailed);
    const fallback=source.map;
    let releases=0;
    fallback.addEventListener('dispose',()=>releases++);
    assert.deepEqual([...fallback.image.data],detailed?[128,207,159,159]:[159,159]);
    assert.equal(source.roughness,detailed?1:207/255);
    const early=source.clone();
    group.include(early);
    group.include(early);
    const late=source.clone();
    const dormant={map:{value:fallback},bumpMap:{value:early.bumpMap},roughnessMap:{value:early.roughnessMap}};
    source.onBeforeCompile.call(early,{
      uniforms:dormant,fragmentShader:T.ShaderLib.standard.fragmentShader,
    });
    let members=[source,early];
    function check(){
      const current=handle.current;
      if(current)assert(live.has(current.map));
      for(const m of members){
        assert.equal(m.map,current?.map??fallback);
        assert.equal(m.bumpMap,detailed?m.map:null);
        assert.equal(m.roughnessMap,m.bumpMap);
        assert.equal(m.bumpScale,detailed ? .003*(current?.reliefScale??0) : .38);
      }
      assert.equal(dormant.map.value,source.map);
      assert.equal(dormant.bumpMap.value,source.bumpMap);
      assert.equal(dormant.roughnessMap.value,source.roughnessMap);
    }
    function frame(visible=true){
      if(tick(visible?[[handle,125]]:[]))group.update(handle.current);
      check();
    }
    check();
    frame();
    frame();
    assert.equal(handle.current.size,64);
    assert.equal(handle.current.reliefScale,0);
    group.include(late);
    members.push(late);
    check();
    frame();
    assert.equal(handle.current.reliefScale,.5);
    for(let i=0;i<6;i++)frame();
    assert.equal(handle.current.size,128);
    assert.equal(workers.length,1);
    assert.throws(()=>group.update({map:source.map,relief:detailed?null:source.map}),TypeError);
    late.dispose();
    members=[source,early];
    late.map=null;
    for(let i=0;i<6;i++)frame(false);
    assert.equal(handle.current,undefined);
    assert.equal(source.map,fallback);
    for(let i=0;i<9;i++)frame();
    assert.equal(handle.current.size,128);
    assert.equal(late.map,null);
    early.dispose();
    group.dispose();
    group.dispose();
    assert.equal(releases,1);
    assert.equal(source.map,null);
    assert.equal(source.bumpScale,.38);
    assert.equal(source.roughness,.72);
    assert(live.has(handle.current.map));
    assert.throws(()=>group.include(source),/disposed/);
    assert.throws(()=>group.update(),/disposed/);
    handle.release();
    source.dispose();
    assert.deepEqual(errors,[]);
  });
}

test('directional filtering remains within the device and pool limits through promotion',t=>{
  for(const [cap,device,expected] of [[undefined,8,4],[5,8,5],[5,4,4],[5,0,1],[1,8,1]]){
    const {pool,r,tick,uploads}=harness(t,{packed:true,maxSize:128,maxAnisotropy:cap});
    r.capabilities.getMaxAnisotropy=()=>device;
    const h=pool.acquire({...stone,material:'aggregate'});
    for(let i=0;i<8;i++)tick([[h,128]]);
    assert.deepEqual(uploads.map(tex=>tex.anisotropy),[expected,expected]);
    h.release();
  }
  for(const maxAnisotropy of [-1,0,NaN,2.5,Infinity])
    assert.throws(()=>surfaceStream({}, {maxAnisotropy}),RangeError);
});

test('reject non-byte channels before constrained refinement and before staging a worker reply',t=>{
  const parent=surfaceTile(oak,64).levels[0];
  for(const name of ['colour','relief']){
    const level={...parent,[name]:new Uint16Array(parent[name].length).fill(300)};
    assert.throws(()=>refineSurface(oak,level),RangeError);
    const {pool,workers,advance,uploads,errors}=harness(t,{maxBytes:1<<20});
    const h=pool.acquire(oak);
    h.request(40);
    advance();
    workers[0].onmessage({data:{levels:[level,...surfaceTile(oak,64).levels.slice(1)]}});
    h.request(40);
    advance();
    assert.equal(errors.length,1);
    assert.equal(uploads.length,0);
    assert(!h.current);
    h.release();
  }
});

test('different limestone versions share their colour but refine separate heights',t=>{
  const {pool,tick,errors}=harness(t);
  const recipes=[stone,{...stone,version:2}];
  const [a,b]=recipes.map(recipe=>pool.acquire(recipe));
  for(let i=0;i<24 && (a.current?.size!==128 || b.current?.size!==128);i++)
    tick([[a,100],[b,100]]);
  assert.deepEqual(errors,[]);
  assert.deepEqual([a.current?.size,b.current?.size],[128,128]);
  assert.deepEqual(a.current.map.image.data,b.current.map.image.data);
  assert.notDeepEqual(a.current.relief.image.data,b.current.relief.image.data);
  for(const [i,entry] of [a,b].entries())
    assert.deepEqual(entry.current.relief.image.data,surfaceTile(recipes[i],128).levels[0].relief);
  a.release();
  assert.equal(b.current.size,128);
  b.release();
});

test('one shared handle per recipe, demand across views, atomic pairs and delayed eviction', t=>{
  const {pool,jobs,workers,live,advance,uploads}=harness(t);
  const a=pool.acquire(stone), b=pool.acquire({...stone,surface:0});
  assert.equal(workers.length,1);
  jobs[0].complete();
  assert(!advance());
  assert.equal(a.current,undefined);
  assert(advance());
  assert(a.current===b.current && a.current.size===64);
  const base=a.current;
  b.request(160);
  b.request(10);
  a.request(0);
  advance();
  assert.equal(jobs[1].size,128);
  assert(jobs[1].parent.colour.buffer!==base.map.image.data.buffer);
  a.release();
  assert(!workers[0].stopped);
  assert(!a.current && b.current===base);
  jobs[1].complete();
  b.request(100);
  assert(!advance());
  assert(b.current===base);
  assert.equal(live.size,3);
  b.request(100);
  assert(advance());
  assert.equal(live.size,2);
  assert.deepEqual([b.current.size,b.current.map.minLod,b.current.relief.minLod],[128,1,1]);
  b.request(90);
  advance();
  assert.equal(b.current.floor,.5);
  advance();
  assert.equal(b.current.floor,0);
  assert.equal(b.current.map.minLod,-1000);
  advance();
  assert.equal(b.current.size,128);
  advance();
  assert.equal(b.current.size,128);
  advance();
  assert.equal(b.current.size,64);
  assert.equal(uploads.length,6);
  assert.equal(jobs.length,2);
  assert.equal(b.current.map.image.data,base.map.image.data);
  b.release();
  b.release();
  assert.equal(live.size,0);
  pool.dispose();
  assert.throws(()=>pool.acquire(stone),/disposed/);
});

test('a late packet cannot revive a released surface or disturb the next recipe',t=>{
  const {pool,workers,jobs,advance,uploads,live}=harness(t);
  const a=pool.acquire(stone), b=pool.acquire(oak);
  a.release();
  assert(workers[0].stopped && !workers[1].stopped);
  jobs[0].complete();
  advance();
  assert.equal(uploads.length,0);
  jobs[1].complete();
  advance();
  assert.equal(live.size,1);
  b.release();
  assert.equal(live.size,0);
  assert.equal(b.current,undefined);
});

test('cancel an obsolete promotion between plane uploads and bound light detail', t=>{
  const {pool,jobs,advance,live}=harness(t,{maxSize:128});
  const a=pool.acquire(stone);
  jobs[0].complete();
  advance();
  a.request(Infinity);
  advance();
  jobs[1].complete();
  a.request(Infinity);
  advance();
  assert.equal(live.size,3);
  a.request(12);
  advance();
  assert.equal(live.size,2);
  assert.equal(a.current.size,64);
  a.request(Infinity);
  advance();
  jobs[2].complete();
  for(let i=0;i<10;i++){ a.request(Infinity); advance(); }
  assert.equal(a.current.size,128);
  assert.equal(jobs.length,3);
});

test('light users keep one colour plane, shared across surfaces during motion',t=>{
  const {pool,workers,jobs,advance,live}=harness(t,{detailed:false,maxSize:128});
  const a=pool.acquire(stone), b=pool.acquire(oak);
  assert.equal(jobs.length,1);
  jobs[0].complete(); advance();
  assert.equal(jobs.length,2);
  assert.equal(jobs[1].recipe.material,'oak');
  jobs[1].complete(); a.request(200); advance();
  assert.equal(jobs.length,3);
  assert.equal(workers.length,1);
  jobs[2].complete(); a.request(200); advance();
  assert.equal(a.current.relief,null);
  assert.equal(b.current.size,64);
  assert.equal(live.size,2);
  assert.throws(()=>a.request(NaN),RangeError);
  b.release();
  a.release();
  assert.equal(live.size,0);
});

test('a stalled worker gets one delayed retry and stale messages are ignored', async t=>{
  const {pool,workers,jobs,advance,errors,live}=harness(t,{timeout:10});
  const a=pool.acquire(stone);
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.match(errors[0].message,/timed out/);
  assert(workers[0].stopped);
  for(let i=0;i<29;i++)advance();
  assert.equal(jobs.length,1);
  advance();
  assert.equal(jobs.length,2);
  jobs[0].complete();
  advance();
  assert.equal(live.size,0);
  workers[1].onmessage({data:{levels:[]}});
  assert.match(errors[1].message,/Invalid surface level/);
  for(let i=0;i<60;i++)advance();
  assert.equal(workers.length,2);
  assert(!a.current);
  a.release();
  const b=pool.acquire(stone);
  jobs[2].complete();
  advance(); advance();
  assert.equal(b.current.size,64);
});

test('a failed refinement leaves the resident maps usable for eviction', t=>{
  const {pool,workers,jobs,advance,errors}=harness(t,{detailed:false,fadeFrames:0});
  const a=pool.acquire(stone);
  jobs[0].complete(); a.request(512); advance();
  jobs[1].complete(); a.request(512); advance();
  assert.equal(jobs[2].size,256);
  workers[0].onerror({message:'Lost worker'});
  assert.equal(errors[0].message,'Lost worker');
  assert.equal(a.current.size,128);
  for(let i=0;i<3;i++)advance();
  assert.equal(a.current.size,64);
  assert.equal(jobs.length,3);
});

test('a base fade follows the finish through immediate refinement without delaying uploads',t=>{
  for(const packed of [false,true]) {
    const {pool,tick,jobs,uploads,errors}=harness(t,{packed,maxSize:128,fadeFrames:6,fadeBase:true});
    const a=pool.acquire(stone), b=pool.acquire({...stone});
    const advance=()=>tick([[a,100],[b,20]]);
    if(!packed) {
      assert(!advance());
      assert(!a.current);
    }
    assert(advance());
    const base=a.current;
    assert.equal(base.size,64);
    assert.equal(base.floor,2);
    assert.equal(base.relief.userData.osageMipFloor,2);
    assert.equal(base.reliefScale,0);
    assert.equal(base,b.current);
    assert.equal(jobs.length,2);
    const promotion=packed?1:2;
    for(let i=1;i<=promotion+6;i++) {
      assert(advance());
      const m=a.current;
      assert.equal(m,b.current);
      assert.equal(m.size,i<promotion?64:128);
      const extra=i<promotion?0:1-(i-promotion)/6;
      const floor=extra+2*Math.max(0,1-i/6)**2;
      assert(Math.abs(m.floor-floor)<1e-12);
      assert(Math.abs(m.reliefScale-Math.min(1,i/6))<1e-12);
      assert.equal(m.map.minLod,m.floor||-1000);
      assert.equal(m.relief.minLod,m.map.minLod);
      assert.equal(m.relief.userData.osageMipFloor,m.floor);
      if(!packed)assert.equal(m.map.userData.osageMipFloor,undefined);
    }
    assert(!advance());
    assert.equal(uploads.length,packed?2:4);
    assert.deepEqual(errors,[]);
    pool.dispose();
  }
});

test('a late user joins the same fade and a new residency starts flat again',t=>{
  const {pool,tick,uploads}=harness(t,{packed:true,maxSize:64,maxBytes:65536,fadeBase:true});
  const a=pool.acquire(stone);
  tick([[a,15]]);
  tick([[a,15]]);
  const first=a.current;
  assert.equal(first.reliefScale,0);
  assert(tick([[a,15]]));
  const b=pool.acquire(stone);
  assert.equal(b.current,first);
  assert.equal(b.current.reliefScale,.5);
  assert.equal(b.current.floor,.5);
  assert.equal(first.relief.userData.osageMipFloor,.5);
  a.release();
  assert(tick([[b,15]]));
  assert.equal(b.current.reliefScale,1);
  assert.equal(b.current.floor,0);
  assert.equal(first.relief.userData.osageMipFloor,0);
  assert(!tick([[b,15]]));
  for(let i=0;i<3;i++)tick([]);
  assert(!b.current);
  tick([[b,15]]);
  tick([[b,15]]);
  assert.notEqual(b.current,first);
  assert.equal(b.current.reliefScale,0);
  assert.equal(b.current.floor,2);
  assert.equal(b.current.relief.userData.osageMipFloor,2);
  assert.equal(first.relief.userData.osageMipFloor,0);
  assert.deepEqual(b.current.map.image.data,first.map.image.data);
  assert.equal(uploads.length,2);
});

test('a forced reduction carries the remaining entry fade across the smaller upload',t=>{
  for(const packed of [true,false]) {
    const bytes=n=>surfaceBytes(n,true,packed);
    const {pool,tick,errors}=harness(t,{packed,maxSize:128,maxBytes:bytes(64)+bytes(128),
      fadeBase:true,fadeFrames:6});
    const a=pool.acquire(stone), show=()=>tick([[a,Infinity]]);
    for(let i=0;i<5 && a.current?.size!==128;i++)show();
    assert.equal(a.current.size,128);
    const pin=pool.pin(fixedMap(2));
    for(let i=packed?2:3;i<=6;i++) {
      assert(show());
      const {size,floor,reliefScale}=a.current;
      assert.equal(a.current.relief.userData.osageMipFloor,floor);
      // The first step on two planes still draws the 128² chain.
      assert.equal(size,!packed && i===3?128:64);
      assert(Math.abs(Math.log2(size)-floor-(6-2*(1-i/6)**2))<1e-12);
      assert(Math.abs(reliefScale-i/6)<1e-12);
    }
    assert(pin.current);
    assert.equal(a.current.map.minLod,-1000);
    assert.deepEqual(errors,[]);
    pool.dispose();
  }
});

test('base fading is optional and height can still rise without a mip clamp',t=>{
  assert.throws(()=>surfaceStream({},{fadeBase:1}),RangeError);
  assert.throws(()=>surfaceStream({},{holdRefinements:1}),RangeError);
  for(const options of [{},{fadeBase:true,fadeFrames:0},{fadeBase:true}]) {
    const {r,pool,tick}=harness(t,{packed:true,maxSize:64,...options});
    r.properties.get=()=>({});
    const a=pool.acquire(stone);
    const draw=()=>tick([[a,18]]);
    assert(draw());
    assert.equal(a.current.floor,0);
    assert.equal(a.current.relief.userData.osageMipFloor,undefined);
    if(options.fadeBase && options.fadeFrames!==0) {
      assert.equal(a.current.reliefScale,0);
      assert(draw());
      assert.equal(a.current.reliefScale,.5);
      assert(draw());
    }
    assert.equal(a.current.reliefScale,1);
    assert(!draw());
    pool.dispose();
  }
});

test('a base fade retries the final mip reset when the renderer recovers',t=>{
  const {pool,r,tick}=harness(t,{packed:true,maxSize:64,fadeBase:true});
  const a=pool.acquire(stone), show=()=>tick([[a,20]]);
  show();
  show();
  const get=r.properties.get;
  r.properties.get=()=>({});
  assert(show());
  assert.equal(a.current.reliefScale,1);
  assert.equal(a.current.floor,.5);
  assert.equal(a.current.relief.userData.osageMipFloor,.5);
  assert(!show());
  r.properties.get=get;
  assert(show());
  assert.equal(a.current.floor,0);
  assert.equal(a.current.map.minLod,-1000);
  assert.equal(a.current.relief.userData.osageMipFloor,0);
  assert(!show());
});

test('missing WebGL handles disable the fade for both maps', t=>{
  const {r,pool,jobs,advance,live}=harness(t);
  const a=pool.acquire(stone);
  r.properties.get=map=>map.format===T.RGFormat ? {} : {__webglTexture:map};
  jobs[0].complete(); advance(); a.request(100); advance();
  jobs[1].complete(); a.request(100); advance(); a.request(100); advance();
  assert.equal(a.current.size,128);
  assert.equal(a.current.floor,0);
  assert.equal(a.current.map.minLod,undefined);
  assert.equal(a.current.relief.userData.osageMipFloor,undefined);
  a.release();
  assert.equal(live.size,0);
});

test('the projected tile uses the active viewport, clips bounds and tracks mirrored scale',()=>{
  const proj=new T.PerspectiveCamera(60,2,1,600);
  const view=new T.Matrix4(), r={getCurrentViewport:v=>v.set(0,0,1600,800)};
  const bound=new T.Sphere(new T.Vector3(0,0,-100),1);
  const pixels=surfaceView([bound],[5.2,1.92]);
  const d=pixels(r,proj,view);
  assert(d>36 && d<37);
  assert.equal(pixels(r,proj,new T.Matrix4().makeScale(-1,1,1)),d);
  r.getCurrentViewport=v=>v.set(0,0,800,400);
  assert.equal(pixels(r,proj,view),d/2);
  bound.center.x=80;
  assert(pixels(r,proj,view)>d/2);
  bound.center.x=300;
  assert.equal(pixels(r,proj,view),0);
  bound.center.set(0,0,-1.5);
  assert.equal(pixels(r,proj,view),Infinity);
  bound.center.z=100;
  assert.equal(pixels(r,proj,view),0);
  const ortho=new T.OrthographicCamera(-4,4,2,-2,.1,500);
  bound.center.z=-100;
  assert.equal(pixels(r,ortho,view),520);
});

test('the ceiling counts both pairs, even for one byte below the last promotion',t=>{
  for (const detailed of [true,false]) {
    const exact=surfaceBytes(256,detailed)+surfaceBytes(512,detailed);
    for(const maxBytes of [exact-1,exact]){
      const {pool,memory,errors,tick,uploads}=harness(t,{detailed,maxBytes});
      const a=pool.acquire(stone);
      for(let i=0;i<17;i++)tick([[a,Infinity]]);
      const size=maxBytes===exact?512:256;
      assert.equal(a.current.size,size);
      assert.equal(pool.usage.levelBytes,surfaceBytes(size));
      assert.equal(memory.peak,surfaceBytes(size,detailed)+surfaceBytes(size/2,detailed));
      const count=uploads.length;
      for(let i=0;i<9;i++)tick([[a,Infinity]]);
      assert.equal(uploads.length,count);
      assert.deepEqual(errors,[]);
      pool.dispose();
    }
  }
  for(const maxBytes of [-1,1.2,NaN,null])assert.throws(()=>surfaceStream({},{maxBytes}),RangeError);
  assert.throws(()=>surfaceBytes(32),RangeError);
});

test('under pressure reduce visible detail gradually before switching priority',t=>{
  const small=surfaceBytes(64), large=surfaceBytes(128);
  const {pool,memory,errors,tick,uploads}=harness(t,{maxBytes:small*2+large});
  const a=pool.acquire(stone), b=pool.acquire(oak);
  for(let i=0;i<14;i++)tick([[a,120],[b,85]]);
  assert.deepEqual([a.current.size,b.current.size],[128,64]);
  const count=uploads.length;
  for(let i=0;i<16;i++)tick([[a,100],[b,i%2?104:96]]);
  assert.equal(uploads.length,count);
  tick([[a,85],[b,120]]);
  assert.equal(a.current.floor,.5);
  assert.equal(a.current.relief.userData.osageMipFloor,.5);
  assert.equal(b.current.relief.userData.osageMipFloor,undefined);
  tick([[a,85],[b,120]]);
  assert.equal(a.current.floor,1);
  assert.equal(a.current.relief.userData.osageMipFloor,1);
  for(let i=0;i<10;i++)tick([[a,85],[b,120]]);
  assert.deepEqual([a.current.size,b.current.size],[64,128]);
  assert.equal(a.current.relief.userData.osageMipFloor,undefined);
  assert.equal(b.current.relief.userData.osageMipFloor,0);
  assert.equal(memory.peak,small*2+large);
  assert.deepEqual(errors,[]);
});

test('fallback below one base per user is deterministic, shared and reclaimable',t=>{
  for(const reverse of [false,true]) {
    const {pool,jobs,memory,tick}=harness(t,{maxBytes:surfaceBytes(64,false)*2,detailed:false});
    const make=surface=>pool.acquire({...oak,surface});
    const keys=[1,2,3];
    if(reverse)keys.reverse();
    const entries=new Map(keys.map(id=>[id,make(id)]));
    const a=entries.get(1), b=entries.get(2), c=entries.get(3), also=make(3);
    assert.equal(jobs.length,0);
    for(let i=0;i<5;i++)tick([[c,0],[also,Infinity],[b,120],[a,120]]);
    assert(a.current && !b.current && c.current===also.current && !!c.current);
    assert.equal(jobs.length,2);
    also.release();
    for(let i=0;i<4;i++)tick([[a,70],[b,70]]);
    assert(a.current && b.current && !c.current);
    assert.equal(memory.peak,2*surfaceBytes(64,false));
    for(let i=0;i<3;i++)tick([]);
    assert.equal(memory.live,0);
    assert.equal(pool.usage.levelBytes,0);
    pool.dispose();
  }
  const {pool,jobs,tick}=harness(t,{maxBytes:0});
  const a=pool.acquire(oak);
  tick([[a,Infinity]]);
  assert(!a.current && !jobs.length);
});

// Two visible finishes compete for one base. The starting view has
// already settled so the first turn also tests leaving the stable plan.
function lastBase(t,{packed=false,reverse=false,...options}={}){
  const cost=surfaceBytes(64,true,packed);
  const h=harness(t,{holdFrames:24,fadeFrames:6,fadeBase:true,maxBytes:cost,packed,...options});
  const make=surface=>h.pool.acquire({...stone,version:2,surface});
  const handles=(reverse?[2,1]:[1,2]).map(make);
  const [a,b]=reverse?handles.reverse():handles;
  const step=(x,y)=>h.tick([[a,x],[b,y]]);
  for(let i=0;i<32;i++)step(50,40);
  assert.equal(a.current.reliefScale,1);
  assert(!b.current);
  return {...h,a,b,step,cost};
}

test('a brief exchange at the last visible base keeps the whole texture and its relief',t=>{
  for(const packed of [false,true])for(const protectBases of [false,true])for(const reverse of [false,true]){
    const {pool,a,b,step,cost,jobs,uploads,errors,memory}=lastBase(t,{packed,protectBases,reverse});
    const initial=a.current,made=jobs.length,sent=uploads.length;
    let active=0,relief=0,served=0;
    for(let i=0;i<60;i++){
      const x=i%4<2?50:40,y=90-x;
      step(x,y);
      if(a.current || b.current)active++;
      if((a.current || b.current)?.reliefScale>0)relief++;
      served+=a.current?x:b.current?y:0;
      if(protectBases)assert(a.current===initial);
    }
    assert.deepEqual([active,relief,served,jobs.length-made,uploads.length-sent],
      protectBases?[60,60,2700,0,0]:[packed?31:3,3,packed?1260:140,29,28]);
    assert.equal(memory.peak,cost);
    assert.deepEqual(errors,[]);
    pool.dispose();
  }
});

test('a larger visible base wins despite brief recoveries from the retention bonus',t=>{
  for(const packed of [false,true])for(const protectBases of [false,true]){
    const {pool,a,b,step,jobs,uploads,live,cost,memory,errors}=lastBase(t,{packed,protectBases});
    const initial=a.current,sent=uploads.length,planes=packed?1:2;
    // At 44 px B still beats 40 px in raw width but falls below 40 × 1.125.
    // The first three losses for A are at offsets 1, 3 and 4.
    const loss=protectBases?4:1;
    for(let i=0;i<60;i++){
      step(40,i%3===0?50:44);
      assert(a.current===(i<loss?initial:undefined));
      assert.equal(!!b.current,i>=loss+planes);
      assert.equal(uploads.length-sent,Math.max(0,Math.min(i-loss,planes)));
    }
    assert.deepEqual(jobs.map(j=>j.recipe.surface),[1,2]);
    assert(live.has(b.current.map) && live.has(b.current.relief));
    assert.equal(b.current.reliefScale,1);
    assert.equal(memory.live,cost);
    assert.deepEqual(errors,[]);
    pool.dispose();
  }
});

test('a raw tie or reversal on recovery clears the losses at the last base',t=>{
  for(const packed of [false,true])for(const low of [40,39]){
    const {pool,a,b,step,jobs,uploads,live,errors}=lastBase(t,{packed});
    const initial=a.current,sent=uploads.length;
    for(let i=0;i<60;i++){
      step(40,[50,44,low][i%3]);
      assert(a.current===initial && !b.current);
    }
    assert(live.has(initial.map) && live.has(initial.relief));
    assert.equal(initial.reliefScale,1);
    assert.equal(jobs.length,1);
    assert.equal(uploads.length,sent);
    assert.deepEqual(errors,[]);
    pool.dispose();
  }
});

test('a slower reversal retains the base but a lasting loss yields after two extra updates',t=>{
  for(const packed of [false,true]){
    const {pool,a,b,step,jobs,uploads,errors}=lastBase(t,{packed});
    const initial=a.current,sent=uploads.length;
    for(let i=0;i<64;i++){
      const offset=5*Math.cos(Math.PI*i/4);
      step(45+offset,45-offset);
      assert(a.current===initial);
    }
    assert.equal(uploads.length,sent);
    // Reset the previous request and the two-update maximum.
    step(50,40);step(50,40);
    for(let i=0;i<3;i++){step(40,50);assert(a.current===initial);}
    step(40,50);
    assert(!a.current && !b.current);
    assert.equal(jobs.length,2);
    step(40,50);
    assert.equal(!!b.current,packed);
    step(40,50);
    assert.equal(b.current.size,64);
    assert.equal(uploads.length-sent,packed?1:2);
    assert.deepEqual(errors,[]);
    pool.dispose();
  }
});

test('only the last pair can wait, including one byte short of a third grant',t=>{
  for(const packed of [false,true])for(const shortfall of [0,1]){
    const cost=surfaceBytes(64,true,packed),maxBytes=3*cost-shortfall;
    const {pool,tick,jobs,uploads,errors,memory}=harness(t,{holdFrames:24,packed,maxBytes});
    const [a,b,c]=[1,2,3].map(surface=>pool.acquire({...stone,surface}));
    for(let i=0;i<32;i++)tick([[a,50],[b,40],[c,52]]);
    const base=a.current,first=c.current,made=jobs.length,sent=uploads.length;
    assert(base && first);
    for(let i=0;i<60;i++){
      const x=i%4<2?50:40;
      tick([[a,x],[b,90-x],[c,52]]);
      assert(a.current===base && c.current===first);
      assert.equal(!!b.current,shortfall===0);
    }
    assert.equal(jobs.length,made);
    assert.equal(uploads.length,sent);
    // Drop the winner while the boundary is contested. No hold remains.
    a.release();
    for(let i=0;i<3;i++)tick([[b,50],[c,52]]);
    assert(b.current && c.current===first);
    assert.equal(memory.peak,Math.floor(maxBytes/cost)*cost);
    assert.deepEqual(errors,[]);
    pool.dispose();
  }
});

test('a cut, double demand, a new finish or settlement bypasses base confirmation',t=>{
  for(const [x,y,holdFrames,loss] of [[0,50,24,2],[40,80,24,1],[40,50,1,1],[40,50,2,2]]){
    const {pool,a,step,jobs}=lastBase(t,{holdFrames});
    if(loss===2){step(x,y);assert(a.current);}
    step(x,y);
    assert(!a.current);
    assert.equal(jobs.length,2);
    pool.dispose();
  }
  const {pool,a,b,step,jobs,cost}=lastBase(t);
  step(40,50);step(40,50);
  const c=pool.acquire(oak);
  c.request(60);
  step(40,50);
  assert(!a.current && !b.current);
  assert.equal(jobs.at(-1).recipe.material,'oak');
  c.release();
  for(let i=0;i<4;i++)step(50,40);
  assert(a.current);
  const fixed=fixedMap(cost),pinned=pool.pin(fixed);
  step(40,50);
  assert(!a.current && !b.current && pinned.current===fixed);
  fixed.dispose();
  pool.dispose();
});

test('a demotion can overlap a slow job and keep the returned packet',t=>{
  const {pool,jobs,advance,tick,errors}=harness(t,{maxBytes:1<<20,holdFrames:1});
  const a=pool.acquire(stone), b=pool.acquire(oak);
  for(let i=0;i<11;i++)tick([[a,100]]);
  assert.equal(a.current.size,128);
  a.request(100); b.request(20); advance();
  assert.equal(jobs.at(-1).recipe.material,'oak');
  a.request(15); b.request(20); advance();
  assert.equal(pool.usage.textureBytes,surfaceBytes(128)+surfaceBytes(64,false));
  jobs.at(-1).complete();
  for(let i=0;i<3;i++){a.request(15); b.request(20); advance();}
  assert.deepEqual([a.current.size,b.current.size],[64,64]);
  assert.equal(jobs.length,3);
  assert.deepEqual(errors,[]);
});

test('a rolling view over twenty finishes stays bounded and settles after the turn',t=>{
  const maxBytes=7*surfaceBytes(64),{pool,jobs,tick,memory,errors}=harness(t,{maxBytes});
  const handles=Array.from({length:20},(_,surface)=>pool.acquire({...stone,surface}));
  for(let frame=0;frame<32;frame++) {
    tick(handles.map((h,i)=>[h,(i+frame)%20<8?Infinity:0]));
  }
  const focus=handles.slice(-3).map((h,i)=>[h,i?32:Infinity]);
  for(let i=0;i<18;i++)tick(focus);
  assert.deepEqual(handles.slice(-3).map(h=>h.current?.size),[64,64,64]);
  assert(handles.slice(0,-3).every(h=>!h.current));
  const n=jobs.length;
  for(let i=0;i<10;i++)tick(focus);
  assert.equal(jobs.length,n);
  assert(memory.peak<=maxBytes);
  assert.deepEqual(errors,[]);
});

test('alternating visibility does not start repeated uploads at the pressure boundary',t=>{
  const {pool,tick,jobs,uploads,errors}=harness(t,{maxBytes:2752506});
  const a=pool.acquire(stone), b=pool.acquire(oak);
  for(let i=0;i<20;i++)tick([[a,450],[b,450]]);
  assert.deepEqual([a.current.size,b.current.size],[256,256]);
  const count=uploads.length;
  for(let i=0;i<32;i++)tick([[a,450],[b,i%2?450:0]]);
  assert.equal(uploads.length,count);
  assert.equal(jobs.length,6);
  assert.deepEqual(errors,[]);
});

test('one missed view and jitter about an octave boundary keep the same worker',t=>{
  const {pool,jobs,workers,tick,advance}=harness(t,{maxBytes:1024*1024});
  const a=pool.acquire(stone);
  a.request(112);advance();
  advance();
  assert(!workers[0].stopped);
  for(let i=0;i<16;i++)tick([[a,i%2?111:112]]);
  assert.equal(a.current.size,256);
  assert.equal(jobs.length,3);
  assert.equal(workers.length,1);
});

test('the nearest of two oversize requests receives the last level',t=>{
  const maxBytes=surfaceBytes(128)+2*surfaceBytes(64);
  const {pool,tick}=harness(t,{maxBytes,maxSize:128});
  const a=pool.acquire(stone), b=pool.acquire(oak);
  for(let i=0;i<14;i++)tick([[a,135],[b,500]]);
  assert.deepEqual([a.current.size,b.current.size],[64,128]);
  for(let i=0;i<14;i++)tick([[b,135],[a,Infinity]]);
  assert.deepEqual([a.current.size,b.current.size],[128,64]);
});

test('a failed texture upload leaves the fallback available and rearms after absence',t=>{
  const {pool,r,tick,errors,memory}=harness(t,{maxBytes:200000});
  const a=pool.acquire(stone);
  const init=r.initTexture;
  r.initTexture=map=>{
    if(map.format===T.RGFormat)throw Error('Rejected upload');
    init(map);
  };
  for(let i=0;i<6;i++)tick([[a,50]]);
  assert.equal(errors.length,1);
  assert(!a.current && memory.live===0);
  r.initTexture=init;
  for(let i=0;i<3;i++)tick([]);
  for(let i=0;i<5;i++)tick([[a,50]]);
  assert.equal(a.current.size,64);
});

test('after a turn the same still view converges independently of earlier choices',t=>{
  const {pool,tick,uploads}=harness(t,{maxBytes:surfaceBytes(128)+2*surfaceBytes(64)});
  const a=pool.acquire(stone), b=pool.acquire(oak);
  function settle(x,y){
    for(let i=0;i<16;i++)tick([[a,x],[b,y]]);
    return [a.current.size,b.current.size];
  }
  assert.deepEqual(settle(104,100),[128,64]);
  assert.deepEqual(settle(80,125),[64,128]);
  assert.deepEqual(settle(104,100),[128,64]);
  const count=uploads.length;
  settle(104,100);
  assert.equal(uploads.length,count);
});

function fixedMap(bytes) {
  const map=new T.DataTexture(new Uint8Array(bytes),bytes/2,1,T.RGFormat);
  map.needsUpdate=true;
  return map;
}

test('late fixed texture waits for a shrink and releases its budget on disposal', t=>{
  const big=surfaceBytes(128), small=surfaceBytes(64), limit=big+small;
  const {pool,tick,memory,uploads,errors}=harness(t,{maxBytes:limit});
  const handle=pool.acquire(stone), show=()=>tick([[handle,Infinity]]);
  for(let i=0;i<14;i++)show();
  assert.equal(handle.current.size,128);
  const texture=fixedMap(big);
  assert.throws(()=>pool.pin(texture,small+1),RangeError);
  const pinned=pool.pin(texture,small);
  assert.equal(pool.pin(texture),pinned);
  assert.equal(pool.usage.levelBytes,2*big);
  show();
  assert(!pinned.current && handle.current.size===128);
  for(let i=0;i<8;i++)show();
  assert.equal(pinned.current,texture);
  assert.equal(handle.current.size,64);
  assert.equal(memory.live,limit);
  assert.equal(uploads.filter(x=>x===texture).length,1);
  texture.dispose();
  assert(!pinned.current);
  for(let i=0;i<12;i++)show();
  assert.equal(handle.current.size,128);
  assert.deepEqual(errors,[]);
});

test('admission between planes drops obsolete growth and never mixes the pair',t=>{
  const small=surfaceBytes(64), big=surfaceBytes(128);
  const {pool,tick,uploads,memory,errors}=harness(t,{maxBytes:small+big});
  const handle=pool.acquire(stone);
  for(let i=0;i<4;i++)tick([[handle,Infinity]]);
  assert.equal(uploads.length,3);
  assert.equal(handle.current.size,64);
  const old=handle.current;
  const texture=fixedMap(big), pinned=pool.pin(texture);
  for(let i=0;i<12;i++) {
    tick([[handle,Infinity]]);
    assert.equal(handle.current,old);
  }
  assert.equal(pinned.current,texture);
  assert.equal(memory.live,small+big);
  assert.deepEqual(errors,[]);
});

test('fixed uploads are serial, recover on failure and cancel before submission',t=>{
  const {pool,r,advance,errors,uploads}=harness(t,{maxBytes:1024});
  const a=fixedMap(512),b=fixedMap(512),c=fixedMap(512);
  assert.throws(()=>pool.pin(new T.Texture()),TypeError);
  assert.throws(()=>pool.pin(fixedMap(40),-1),RangeError);
  const pending=pool.pin(c);
  c.dispose();
  const first=pool.pin(a), second=pool.pin(b);
  assert.throws(()=>pool.pin(fixedMap(2)),RangeError);
  const init=r.initTexture;
  r.initTexture=map=>{init(map);if(map===a)throw Error('rejected upload');};
  advance();
  assert(!first.current && !second.current && !pending.current);
  assert.equal(errors.length,1);
  advance();
  assert.equal(second.current,b);
  assert.deepEqual(uploads,[a,b]);
  pool.dispose();
  assert(!second.current);
  assert.throws(()=>pool.pin(fixedMap(4)),/disposed/);
});

test('multiple fixed reservations and changing views release all overlap space on return',t=>{
  for(const detailed of [false,true]) {
    const base=surfaceBytes(64,detailed),limit=24*base;
    const {pool,tick,memory,errors}=harness(t,{detailed,maxBytes:limit,maxSize:128});
    const users=Array.from({length:6},(_,surface)=>pool.acquire({...stone,surface}));
    const pending=[];
    for(let i=0;i<120;i++) {
      if(i%13===5) {
        const map=fixedMap(base*4);
        pending.push([map,pool.pin(map)]);
      }
      if(pending.length>2)pending.shift()[0].dispose();
      tick(users.map((u,k)=>[u,((k+2)*7+i)%15<7?Infinity:32]));
    }
    const settled=users.map((u,i)=>[u,i%2?40:140]);
    for(let i=0;i<72;i++)tick(settled);
    assert(!pool.pending && pending.every(([m,h])=>h.current===m));
    assert(users.every(u=>u.current));
    const withFixed=memory.live;
    for(const [map] of pending)map.dispose();
    for(let i=0;i<72;i++)tick(settled);
    assert(!pool.pending && memory.live>withFixed-8*base,JSON.stringify({
      detailed,withFixed,base,usage:pool.usage,pending:pool.pending,sizes:users.map(u=>u.current?.size),
      errors:errors.map(e=>e.message)}));
    assert.deepEqual(users.map(u=>u.current.size),[128,64,128,64,128,64]);
    assert.deepEqual(errors,[]);
    pool.dispose();
  }
});

test('a short turn holds the distant base before adding an extra octave',t=>{
  for(const detailed of [false,true]) {
    const small=surfaceBytes(64,detailed),big=surfaceBytes(128,detailed);
    const {pool,errors,tick,uploads}=harness(t,{detailed,holdFrames:7,maxBytes:big+small});
    const near=pool.acquire(stone),far=pool.acquire(oak);
    for(let i=0;i<16;i++)tick([[near,140],[far,20]]);
    assert.equal(near.current.size,64);
    const base=far.current,n=uploads.length;
    for(let i=0;i<6;i++)tick([[near,140]]);
    assert.equal(far.current,base);
    tick([[near,140],[far,110]]);
    assert.equal(far.current,base);
    assert.equal(uploads.length,n);
    for(let i=0;i<14;i++)tick([[near,140]]);
    assert.equal(far.current,undefined);
    assert.equal(near.current.size,128);
    assert.deepEqual(errors,[]);
    pool.dispose();
  }
});

test('visible detail can take the previous offscreen priority explicitly',t=>{
  const limit=surfaceBytes(128)+surfaceBytes(64);
  const {pool,tick,errors}=harness(t,{holdFrames:12,maxBytes:limit,protectBases:false});
  const a=pool.acquire(stone),b=pool.acquire(oak);
  for(let i=0;i<16;i++)tick([[a,200],[b,20]]);
  assert.equal(b.current.size,64);
  for(let i=0;i<7;i++)tick([[a,200]]);
  assert.equal(b.current,undefined);
  assert.equal(a.current.size,128);
  assert.deepEqual(errors,[]);
  assert.throws(()=>surfaceStream({},{protectBases:1}),RangeError);
});

test('a packed plane has a single upload and a single disposal for both sampler roles',t=>{
  for(const detailed of [false,true]) {
    const bytes=n=>surfaceBytes(n,detailed,true);
    const fixed=fixedMap(322);
    const {uploads,pool,memory,tick,errors,disposed,jobs}=harness(t,{
      packed:true,detailed,maxSize:256,maxBytes:bytes(256)+bytes(128)+322,
    });
    const h=pool.acquire(stone), also=pool.acquire(stone);
    const ready=pool.pin(fixed);
    for(let i=0;i<16;i++)tick([[h,Infinity],[also,34]]);
    assert.equal(ready.current,fixed);
    assert.deepEqual(jobs.map(j=>j.size),[64,128,256]);
    assert.equal(jobs.at(-1).parent.plane.length,128**2*(detailed?4:2));
    assert.deepEqual([h.current.size,uploads.length,disposed.size],[256,4,2]);
    assert.equal(h.current,also.current);
    assert.equal(h.current.relief,detailed?h.current.map:null);
    assert.equal(memory.peak,bytes(256)+bytes(128)+322);
    const expected=surfaceTile(stone,256).levels.at(-1);
    assert.deepEqual(h.current.mean.relief,Array.from(expected.relief));
    const total=bytes(256)+322;
    assert.deepEqual(pool.usage,{textureBytes:total,levelBytes:total});
    h.release();
    for(let i=0;i<10;i++)tick([[also,8]]);
    assert.equal(uploads.length,5);
    assert.equal(also.current.size,64);
    assert.equal(also.current.floor,0);
    assert.equal(memory.live,bytes(64)+322);
    assert.deepEqual(errors,[]);
    pool.dispose();
    assert.equal(disposed.size,5);
  }
  assert.throws(()=>surfaceStream({},{packed:1}),RangeError);
});

test('a temporary growth cap retains existing detail and admits new finishes',t=>{
  for(const packed of [true,false]) {
    const bytes=n=>surfaceBytes(n,true,packed);
    const moving={maxGrowthSize:128};
    const {pool,tick,uploads,memory,jobs,errors}=harness(t,{
      packed,maxSize:256,maxBytes:2*bytes(256)+bytes(128),
    });
    const h=pool.acquire(stone);
    for(let i=0;i<18;i++)tick([[h,Infinity]]);
    const retained=h.current;
    assert.equal(retained.size,256);
    const first=uploads.length;
    const k=pool.acquire(oak);
    for(let i=0;i<20;i++)tick([[h,Infinity],[k,Infinity]],moving);
    assert.equal(h.current,retained);
    assert.equal(k.current.size,128);
    assert.deepEqual(jobs.map(x=>x.size),[64,128,256,64,128]);
    assert(uploads.slice(first).every(map=>map.image.width<=128));
    for(let i=0;i<9;i++)tick([[h,Infinity],[k,Infinity]]);
    assert.equal(k.current.size,256);
    assert.equal(memory.peak,2*bytes(256)+bytes(128));
    for(let i=0;i<7;i++)tick([[h,8],[k,Infinity]],moving);
    assert.equal(h.current.size,64);
    assert.equal(k.current.size,256);
    for(let i=0;i<7;i++)tick([[k,Infinity]],moving);
    assert.equal(h.current,undefined);
    assert.deepEqual(errors,[]);
  }
});

test('slow refinements survive repeated short dips without speculative uploads',t=>{
  const maxBytes=surfaceBytes(128,true,true)+surfaceBytes(256,true,true);
  for(const [low,holdRefinements] of [[4,false],[24,true],[4,true]]){
    const {pool,jobs,advance,tick,uploads,memory,workers,errors}=harness(t,{
      packed:true,holdFrames:24,fadeFrames:0,maxBytes,holdRefinements,
    });
    const h=pool.acquire(stone);
    for(let i=0;i<8;i++)tick([[h,110]]);
    assert.equal(h.current.size,128);
    let task,age,first=0,frame=0;
    for(let cycle=0;cycle<10;cycle++)for(let i=0;i<low+2;i++){
      frame++;
      const pixels=i<2?112:110;
      h.request(pixels);
      advance();
      if(!first && h.current.size===256){
        first=frame;
        assert.equal(pixels,112);
      }
      if(jobs.at(-1)!==task){
        task=jobs.at(-1);
        assert.equal(task.size,256);
        age=0;
      }
      // Delivery follows the fourth update, too late for one high burst.
      if(++age===4 && !workers.at(-1).stopped)task.complete();
    }
    const requests=jobs.filter(j=>j.size===256).length;
    const transfers=uploads.filter(m=>m.image.width===256).length;
    t.diagnostic(JSON.stringify({low,holdRefinements,requests,transfers,first,peak:memory.peak}));
    assert.deepEqual(errors,[]);
    assert.equal(pool.pending,false);
    const reused=holdRefinements && low===4;
    assert.equal(requests,reused?1:10);
    assert.equal(transfers,reused?1:0);
    assert.equal(first,reused?7:0);
    assert.equal(h.current.size,reused?256:128);
    if(first)assert.equal(memory.peak,maxBytes);
    h.release();
  }
});

test('a retained CPU refinement yields to bases, fixed maps, caps and expiry',t=>{
  for(const action of ['base','fixed','cap','hidden','small','expiry','release']){
    const {pool,jobs,advance,tick,workers,uploads,errors}=harness(t,{
      packed:true,holdFrames:6,fadeFrames:0,maxBytes:458748,holdRefinements:true,
    });
    const h=pool.acquire(stone);
    for(let i=0;i<6;i++)tick([[h,110]]);
    const step=(p,frame)=>{h.request(p);advance(frame);};
    step(112);
    const old=jobs.at(-1);
    assert.equal(old.size,256);
    step(110);
    step(110);
    assert(!workers[0].stopped && pool.pending);
    const count=uploads.length;
    const other=action==='base'?pool.acquire(oak):null;
    other?.request(50);
    const fixed=action==='fixed'?new T.DataTexture(new Uint8Array(4),1,1):null;
    if(fixed)pool.pin(fixed);
    if(action==='release')h.release();
    else if(action==='expiry'){
      // A continually changing view must also respect the hold limit.
      for(let i=0;i<5;i++)step(109+i%2);
    }else step(action==='hidden'?0:action==='small'?95:110,action==='cap'?{maxGrowthSize:128}:{});
    assert(workers[0].stopped,action);
    old.complete();
    if(other){
      assert.equal(jobs.at(-1).size,64);
      jobs.at(-1).complete();
      other.request(50);
      step(110);
      assert.equal(other.current.size,64);
      other.release();
    }
    if(fixed){
      assert.equal(uploads.at(-1),fixed);
      fixed.dispose();
    }
    assert.equal(uploads.length,count+Number(!!(fixed||other)));
    assert.deepEqual(errors,[]);
    assert.equal(pool.pending,false);
    h.release();
  }
});

test('a base arriving on the return update precedes a retained refinement',t=>{
  for(const holdRefinements of [false,true])for(const delivered of [false,true]){
    const {pool,jobs,advance,tick,workers,memory,errors}=harness(t,{
      packed:true,holdFrames:6,fadeFrames:0,maxBytes:458748,holdRefinements,
    });
    const h=pool.acquire(stone);
    for(let i=0;i<6;i++)tick([[h,110]]);
    const step=p=>{h.request(p);advance();};
    step(112);
    const old=jobs.at(-1);
    step(110);
    step(110);
    assert.equal(!!workers[0].stopped,!holdRefinements);
    if(delivered)old.complete();
    const other=pool.acquire(oak);
    other.request(50);
    step(112);
    assert.equal(jobs.at(-1).size,64);
    assert.equal(h.current.size,128);
    if(!delivered)old.complete();
    for(const size of [64,256]){
      assert.equal(jobs.at(-1).size,size);
      jobs.at(-1).complete();
      other.request(50);
      step(112);
      assert.equal(other.current.size,64);
    }
    assert.equal(h.current.size,256);
    assert.equal(memory.peak,458748);
    assert.deepEqual(errors,[]);
  }
});

test('a brief drop between colour and relief can reuse the computed octave without the GPU pair',t=>{
  const maxBytes=surfaceBytes(128)+surfaceBytes(256);
  for(const holdRefinements of [false,true]){
    const {pool,jobs,advance,tick,uploads,memory,disposed,errors}=harness(t,{
      holdFrames:6,fadeFrames:0,maxBytes,holdRefinements,
    });
    const h=pool.acquire(stone);
    for(let i=0;i<8;i++)tick([[h,97.5]]);
    const base=h.current;
    assert.equal(base.size,128);
    let task,age,first=0;
    for(let frame=1;frame<=40;frame++){
      h.request((frame-1)%4<2?120:97.5);
      advance();
      if(h.current.size===256 && !first)first=frame;
      if(!first)assert.equal(h.current,base);
      if(task!==jobs.at(-1)){
        task=jobs.at(-1);
        assert.equal(task.size,256);
        age=0;
      }
      if(++age===2)task.complete();
      if(frame===4){
        assert(disposed.has(uploads.at(-1)));
        assert.deepEqual(pool.usage,{textureBytes:surfaceBytes(128),
          levelBytes:surfaceBytes(holdRefinements?256:128)});
      }
    }
    const requests=jobs.filter(j=>j.size===256).length;
    const transfers=uploads.filter(m=>m.image.width===256).length;
    t.diagnostic(JSON.stringify({holdRefinements,requests,transfers,first,peak:memory.peak}));
    assert.equal(requests,holdRefinements?1:10);
    assert.equal(transfers,holdRefinements?3:10);
    assert.equal(first,holdRefinements?6:0);
    assert.equal(h.current.size,holdRefinements?256:128);
    assert.equal(pool.pending,false);
    assert.deepEqual(errors,[]);
  }
});

test('a cancelled pair yields to a neighbour and releases its CPU packet on expiry or release',t=>{
  for(const action of ['shrink','return','base','expiry','release']){
    const {pool,jobs,advance,tick,uploads,disposed,errors}=harness(t,{
      holdFrames:6,fadeFrames:0,maxBytes:2*surfaceBytes(256),holdRefinements:true,
    });
    const h=pool.acquire(stone),other=pool.acquire(oak);
    for(let i=0;i<16;i++)tick([[h,110],[other,110]]);
    const original=h.current;
    assert.equal(original.size,128);
    assert.equal(other.current.size,128);
    // The neighbour reaches its sixth low sample either when the
    // colour is discarded or on the next grant for the first finish.
    const lead=action==='shrink'?3:action==='return'?2:0;
    const step=p=>{h.request(p);other.request(lead?40:110);advance();};
    for(let i=0;i<lead;i++)step(110);
    step(112);
    assert.equal(jobs.at(-1).size,256);
    jobs.at(-1).complete();
    step(110);
    const colour=uploads.at(-1),count=uploads.length;
    step(110);
    assert.equal(h.current,original);
    assert(disposed.has(colour));
    assert.equal(uploads.length,count);
    assert.equal(pool.usage.textureBytes,2*surfaceBytes(128));
    assert.equal(pool.usage.levelBytes,surfaceBytes(128)+surfaceBytes(action==='shrink'?128:256));
    if(lead){
      step(112);
      assert.equal(uploads.at(-1).image.width,64);
      step(112);
      assert.equal(other.current.size,64);
      assert.equal(h.current,original);
    }else if(action==='base'){
      const newBase=pool.acquire({...oak,room:57});
      newBase.request(64);
      step(112);
      assert.equal(jobs.at(-1).size,64);
      assert.equal(uploads.length,count);
    }else if(action==='expiry'){
      for(let i=0;i<6;i++)step(110);
      assert(!pool.pending);
      assert.equal(uploads.length,count);
      assert.equal(pool.usage.levelBytes,2*surfaceBytes(128));
    }else{
      h.release();
      assert(!pool.pending);
      assert.equal(pool.usage.levelBytes,surfaceBytes(128));
      assert.equal(other.current.size,128);
    }
    assert.deepEqual(errors,[]);
  }
});

test('a lower ceiling discards a half-uploaded pair even with refinement retention',t=>{
  const maxBytes=surfaceBytes(128)+surfaceBytes(256);
  const {pool,jobs,advance,tick,uploads,memory,disposed}=harness(t,{
    holdFrames:6,fadeFrames:0,maxBytes,holdRefinements:true,
  });
  const h=pool.acquire(stone);
  for(let i=0;i<8;i++)tick([[h,110]]);
  const original=h.current,n=uploads.length;
  assert.equal(original.size,128);
  h.request(112);
  advance();
  jobs.at(-1).complete();
  h.request(112);
  advance();
  const colour=uploads.at(-1);
  assert.equal(memory.live,surfaceBytes(128)+surfaceBytes(256,false));
  h.request(112);
  advance({maxGrowthSize:128});
  assert.equal(h.current,original);
  assert.equal(uploads.length,n+1);
  assert(disposed.has(colour));
  assert.deepEqual(pool.usage,{textureBytes:surfaceBytes(128),levelBytes:surfaceBytes(128)});
  assert(!pool.pending);
});

test('motion cancels a late growth packet without evicting its base',t=>{
  const {pool,workers,jobs,advance,uploads,tick,errors}=harness(t,{packed:true,maxSize:128});
  const h=pool.acquire(oak);
  tick([[h,Infinity]]);
  const base=h.current;
  assert.equal(base.size,64);
  assert.deepEqual(jobs.map(j=>j.size),[64,128]);
  h.request(Infinity);
  assert.throws(()=>advance({maxGrowthSize:32}),RangeError);
  advance({maxGrowthSize:64});
  assert(workers[0].stopped);
  jobs[1].complete();
  assert.equal(h.current,base);
  assert.equal(uploads.length,1);
  for(let i=0;i<8;i++)tick([[h,Infinity]],{maxGrowthSize:512});
  assert.equal(h.current.size,128);
  assert.deepEqual(jobs.map(j=>j.size),[64,128,128]);
  assert.deepEqual(errors,[]);
});

test('the cap discards a half-uploaded pair before publishing a new resolution',t=>{
  const {pool,tick,uploads,live,errors}=harness(t,{maxSize:128,fadeFrames:0});
  const h=pool.acquire(stone);
  for(let i=0;i<3;i++)tick([[h,Infinity]]);
  assert.equal(h.current.size,64);
  assert.equal(uploads.length,3);
  assert.equal(live.size,3);
  tick([[h,Infinity]],{maxGrowthSize:64});
  assert.equal(h.current.size,64);
  assert.equal(live.size,2);
  assert.equal(uploads.length,3);
  for(let i=0;i<5;i++)tick([[h,Infinity]]);
  assert.equal(h.current.size,128);
  assert.equal(live.size,2);
  assert.deepEqual(errors,[]);
});

const sunlight={sun:[-2,3,1],density:4,ambient:8,direct:8};

test('box light variants track a shared height fade without recompilation',async t=>{
  for(const lightFirst of [true,false]) {
    const {pool,jobs,advance,errors}=harness(t,{fadeBase:true,fadeFrames:6,maxSize:64});
    const source=new T.MeshStandardMaterial(), geometry=new T.BoxGeometry();
    const mesh=new T.Mesh(geometry,source);
    const recipe={...stone,version:2}, restore=useLimestoneRelief(source,recipe);
    const handle=pool.acquire(recipe);
    const light=streamBoxLight(pool,[mesh],sunlight,{onError:e=>errors.push(e)});
    function show() {
      handle.request(50);
      const changed=advance(), maps=handle.current;
      if(changed) {
        source.map=maps?.map??null;
        source.roughnessMap=source.bumpMap=maps?.relief??null;
        source.bumpScale=.022*(maps?.reliefScale??1);
      }
      light.update(1/60,changed);
    }
    async function illuminate() {
      jobs[1].complete();
      await light.prepared;
      show();
    }
    if(lightFirst)await illuminate();
    jobs[0].complete();
    show();
    show();
    if(!lightFirst)await illuminate();
    const variant=mesh.material, {version}=variant;
    assert.notEqual(variant,source);
    const shader={...T.ShaderLib.standard,uniforms:{}};
    variant.onBeforeCompile(shader);
    const {osageCourse,osageBoxMap}=shader.uniforms;
    assert(osageCourse && osageBoxMap);
    for(let i=lightFirst?0:1;i<=6;i++) {
      assert.equal(mesh.material,variant);
      assert.equal(variant.bumpMap,handle.current.relief);
      assert(Math.abs(variant.bumpScale-.022*i/6)<1e-12);
      const expected=Math.max(0,1-2*(1-i/6)**2);
      assert(Math.abs(osageCourse.value[1]-expected)<1e-6);
      assert.equal(variant.version,version);
      show();
    }
    light.dispose();
    source.map=source.roughnessMap=source.bumpMap=null;
    restore();
    geometry.dispose();
    source.dispose();
    pool.dispose();
    assert.deepEqual(errors,[]);
  }
});

test('box visibility starts with an admitted neutral draw and follows presentation time',async t=>{
  const {pool,workers,jobs,uploads,advance,memory,errors}=harness(t);
  const source=new T.MeshStandardMaterial(), geometry=new T.BoxGeometry();
  const mesh=new T.Mesh(geometry,source);
  const start=opts=>streamBoxLight(pool,[mesh],sunlight,opts);
  for(const duration of [-1,NaN,Infinity])assert.throws(()=>start({duration}),/Invalid/);
  for(const hz of [30,60,120]) {
    const owner=new AbortController();
    const entry=start({signal:owner.signal});
    assert.equal(entry.update(30),null);
    assert(!advance());
    jobs.at(-1).complete();
    await entry.prepared;
    assert(workers.at(-1).stopped && entry.pending);
    assert.equal(entry.update(30),null);
    assert.equal(mesh.material,source);
    assert.equal(memory.live,0);
    assert(advance());
    assert.equal(entry.update(30),0);
    const m=mesh.material, version=m.version;
    assert.notEqual(m,source);
    const shader={...T.ShaderLib.standard,uniforms:{}};
    m.onBeforeCompile(shader);
    const strength=shader.uniforms.osageBoxStrength.value;
    assert.deepEqual(strength.toArray(),[0,0]);
    assert.throws(()=>entry.update(-1),/interval/);
    assert.throws(()=>entry.update(Infinity),/interval/);
    const end=hz/5;
    let last=0;
    for(let i=1;i<=end;i++) {
      assert(!advance());
      const amount=entry.update(1/hz,false);
      assert(amount>last && amount<=1);
      assert.deepEqual(strength.toArray(),[amount,amount]);
      assert.equal(entry.pending,i<end);
      if(i===end/2)assert(Math.abs(amount-Math.SQRT1_2)<1e-12);
      assert.equal(entry.update(0),amount);
      last=amount;
    }
    assert.equal(m.version,version);
    assert.equal(entry.update(10),1);
    source.map=new T.Texture();
    assert.equal(entry.update(0,true),1);
    assert.equal(m.map,source.map);
    assert.equal(m.version,version+1);
    source.map.dispose();
    source.map=null;
    owner.abort();
    entry.dispose();
    assert.equal(mesh.material,source);
    assert.equal(mesh.geometry,geometry);
    assert.equal(entry.update(1),null);
    assert.equal(memory.live,0);
  }
  assert.equal(uploads.length,3);
  assert.deepEqual(errors,[]);
});

test('release during bake, rejection, failed upload and closure keep the original boxes',async t=>{
  const {r,pool,jobs,workers,advance,uploads,errors}=harness(t,{maxBytes:8192});
  const source=new T.MeshStandardMaterial(), mesh=new T.Mesh(new T.BoxGeometry(),source);
  const geometry=mesh.geometry;
  const start=opts=>streamBoxLight(pool,[mesh],{...sunlight,chartStorage:'texels'},
    {onError:e=>errors.push(e),...opts});
  const cancelled=start();
  cancelled.dispose();
  jobs.at(-1).complete();
  await cancelled.prepared;
  assert(!cancelled.pending && workers.at(-1).stopped);
  const controller=new AbortController();
  controller.abort();
  assert.throws(()=>start({signal:controller.signal}),{name:'AbortError'});
  const racing=start();
  jobs.at(-1).complete();
  await Promise.resolve();
  racing.dispose();
  await racing.prepared;
  assert(!racing.pending && !pool.pending && !errors.length);
  const excess=start({minFreeBytes:8192});
  jobs.at(-1).complete();
  await excess.prepared;
  assert(!excess.pending && !pool.pending && !advance());
  assert.match(errors.shift().message,/budget/);
  const stale=start();
  jobs.at(-1).complete();
  await stale.prepared;
  assert(advance());
  mesh.position.x++;
  assert.throws(()=>stale.update(0),/changed/);
  assert(!stale.pending && mesh.material===source);
  assert.equal(pool.usage.levelBytes,0);
  const fail=start();
  workers.at(-1).onerror({message:'bake failed'});
  await fail.prepared;
  assert(!fail.pending && !pool.pending);
  assert.equal(errors.shift().message,'bake failed');
  const rejected=start();
  jobs.at(-1).complete();
  await rejected.prepared;
  const init=r.initTexture;
  r.initTexture=()=>{throw Error('rejected upload');};
  assert(advance());
  r.initTexture=init;
  assert.equal(errors.shift().message,'rejected upload');
  assert.equal(rejected.update(1),null);
  assert(!rejected.pending && !pool.pending && mesh.material===source);
  assert.equal(geometry.attributes.osageFaceUV,undefined);
  const close=start({duration:0});
  jobs.at(-1).complete();
  await close.prepared;
  assert(advance());
  assert.equal(geometry.attributes.osageFaceUV,undefined);
  assert.equal(close.update(0),1);
  assert(!close.pending && mesh.material!==source);
  assert.equal(mesh.geometry,geometry);
  const attribute=geometry.attributes.osageFaceUV;
  assert(attribute.array instanceof Uint16Array);
  pool.dispose();
  assert.equal(mesh.material,source);
  assert.equal(geometry.attributes.osageFaceUV,attribute);
  assert.equal(close.update(0),null);
  assert.equal(uploads.length,2);
  assert.deepEqual(errors,[]);
});

test('surface and light workers can finish in either order without bypassing admission',async t=>{
  const {pool,jobs,advance,uploads,errors}=harness(t,{detailed:false,maxSize:64,maxBytes:65536});
  for(const lightFirst of [true,false]) {
    const source=new T.MeshStandardMaterial(), mesh=new T.Mesh(new T.BoxGeometry(),source);
    const handle=pool.acquire(stone);
    const stream=streamBoxLight(pool,[mesh],sunlight,{onError:e=>errors.push(e)});
    function step() {
      handle.request(64);
      const changed=advance();
      source.map=handle.current?.map??null;
      const weight=stream.update(.1,changed);
      assert.equal(mesh.material.map,source.map);
      return weight;
    }
    const before=uploads.length;
    assert.equal(step(),null);
    const pair=jobs.slice(-2);
    const light=pair.find(job=>!job.recipe), base=pair.find(job=>job.recipe);
    const lightReady=async()=>{
      light.complete();
      await stream.prepared;
    };
    if(lightFirst)await lightReady();
    else base.complete();
    assert.equal(step(),lightFirst?0:null);
    assert.equal(!!mesh.material.map,!lightFirst);
    assert.equal(uploads.length,before+1);
    if(lightFirst)base.complete();
    else await lightReady();
    assert.equal(step(),lightFirst?Math.sin(Math.PI/4):0);
    assert.equal(uploads.length,before+2);
    assert(mesh.material!==source && mesh.material.map);
    step();
    assert.equal(step(),1);
    stream.dispose();
    assert.equal(mesh.material,source);
    source.map=null;
    handle.release();
    assert.equal(pool.usage.textureBytes,0);
  }
  assert.deepEqual(errors,[]);
});

test('streamed box draws follow admission, strength, surface changes and pool shutdown',async t=>{
  const {pool,jobs,advance,errors}=harness(t);
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(60,1,.1,20);
  camera.position.z=5;
  const g=new T.BoxGeometry(), m=new T.MeshStandardMaterial();
  const a=new T.Mesh(g,m), b=new T.Mesh(g,m);
  b.position.x=1;
  scene.add(a,b);
  const stream=streamBoxLight(pool,[a,b],{...sunlight,chartStorage:'texels',batch:true});
  t.after(()=>stream.dispose());
  const renderer={isWebGLRenderer:true,sortObjects:true,capabilities:{maxVertexUniforms:256},
    render:()=>scene.children.find(x=>x!==a && x!==b)?.material};
  const draw=()=>stream.render(renderer,scene,camera);
  assert.equal(draw(),undefined);
  jobs.at(-1).complete();
  await stream.prepared;
  assert.equal(draw(),undefined);
  assert(advance());
  assert.equal(stream.update(1),0);
  const grouped=draw(), shader={...T.ShaderLib.standard,uniforms:{}};
  grouped.onBeforeCompile(shader);
  const strength=shader.uniforms.osageBoxStrength.value;
  assert.deepEqual(strength.toArray(),[0,0]);
  assert.match(shader.vertexShader,/gl_VertexID/);
  const map=new T.Texture();
  t.after(()=>map.dispose());
  m.map=m.bumpMap=m.roughnessMap=map;
  const amount=stream.update(.1,true);
  assert(amount>0 && amount<1);
  assert.equal(draw(),grouped);
  assert.equal(grouped.map,map);
  assert.equal(grouped.bumpMap,map);
  assert.equal(grouped.roughnessMap,map);
  assert.deepEqual(strength.toArray(),[amount,amount]);
  pool.dispose();
  assert.equal(draw(),undefined);
  assert.equal(a.material,m);
  assert.equal(b.geometry,g);
  assert.deepEqual(errors,[]);
});

test('a lower cap drops a delivered packet but completes a compatible colour and relief pair',t=>{
  const {pool,workers,jobs,uploads,live,errors,advance,tick}=harness(t,{maxSize:256,fadeFrames:0});
  const handle=pool.acquire(stone);
  const show=maxGrowthSize=>{handle.request(Infinity);advance({maxGrowthSize});};
  for(let i=0;i<2;i++)tick([[handle,Infinity]]);
  const base=handle.current;
  assert.equal(base.size,64);

  // Release a delivered packet before either plane reaches the GPU.
  jobs[1].complete();
  assert.equal(pool.usage.levelBytes,surfaceBytes(128));
  show(64);
  assert.equal(handle.current,base);
  assert.equal(uploads.length,2);
  assert.equal(pool.usage.levelBytes,surfaceBytes(64));
  assert(!pool.pending);

  // Reuse the idle worker. Drop the cap again between the two uploads.
  show(256);
  assert.equal(workers.length,1);
  jobs[2].complete();
  show(256);
  assert.equal(handle.current,base);
  assert.equal(uploads.length,3);
  show(128);
  const pair=handle.current;
  assert.equal(pair.size,128);
  assert.equal(pair.map,uploads[2]);
  assert.equal(pair.relief,uploads[3]);
  assert.equal(live.size,2);
  assert(!pool.pending);

  // The cap limits promotion. It must leave the published level intact.
  show(64);
  assert.equal(handle.current,pair);
  show(256);
  assert.deepEqual(jobs.map(j=>j.size),[64,128,128,256]);
  assert.deepEqual(errors,[]);
});

test('finishing a shrink cannot extend the hold of a hidden surface while another keeps moving',t=>{
  const holdFrames=7;
  const snapshot=maps=>[...new Set([maps.map,maps.relief])].map(map=>
    Buffer.concat(map.mipmaps.map(level=>level.data)));
  for(const packed of [false,true])for(const changing of [false,true])for(const demand of [20,120]){
    const cost=size=>surfaceBytes(size,true,packed);
    const label=JSON.stringify({packed,changing,demand});
    const {pool,tick,errors,uploads,jobs}=harness(t,{holdFrames,packed,fadeFrames:0,
      maxBytes:2*cost(64)+cost(128)});
    const hidden=pool.acquire(stone),visible=pool.acquire(oak);
    const sizes=()=>[hidden.current?.size,visible.current?.size];
    for(let i=0;i<14;i++)tick([[hidden,demand],[visible,85]]);
    assert.deepEqual(sizes(),demand===20?[64,128]:[128,64],label);
    const turn=i=>tick([[visible,changing?120+i%2:120]]);
    for(let i=1;i<holdFrames;i++)turn(i);
    assert.deepEqual(sizes(),[64,128],label);
    const before=snapshot(hidden.current);
    turn(holdFrames);
    assert.deepEqual(sizes(),[undefined,128],label);
    assert.equal(pool.usage.textureBytes,cost(128),label);
    // On return the same seed must reproduce every resident mip byte.
    const made=jobs.length,sent=uploads.length;
    for(let i=0;i<3;i++)tick([[hidden,20],[visible,120+i%2]]);
    assert.equal(jobs.length,made+1,label);
    assert.deepEqual(jobs[made].recipe,{...stone,surface:0},label);
    assert.equal(jobs[made].size,64,label);
    assert.equal(uploads.length-sent,packed?1:2,label);
    assert.deepEqual(snapshot(hidden.current),before,label);
    assert.equal(pool.usage.textureBytes,cost(128)+cost(64),label);
    assert.deepEqual(errors,[],label);
    pool.dispose();
  }
});

test('a different user of the same finish can renew the hold on the expiry update',t=>{
  const holdFrames=7;
  const {pool,tick,uploads,errors}=harness(t,{holdFrames,fadeFrames:0,
    maxBytes:2*surfaceBytes(64)+surfaceBytes(128)});
  const first=pool.acquire(stone),second=pool.acquire({...stone}),near=pool.acquire(oak);
  for(let i=0;i<14;i++)tick([[first,120],[near,85]]);
  assert.equal(first.current.size,128);
  const turn=i=>tick([[near,120+i%2]]);
  for(let i=1;i<holdFrames;i++)turn(i);
  const base=first.current,n=uploads.length;
  assert.equal(base.size,64);
  tick([[near,120],[second,20]]);
  for(let i=1;i<holdFrames;i++)turn(i);
  assert.equal(first.current,base);
  assert.equal(second.current,base);
  assert.equal(uploads.length,n);
  turn(holdFrames);
  assert.equal(first.current,undefined);
  assert.equal(second.current,undefined);
  assert.deepEqual(errors,[]);
});
