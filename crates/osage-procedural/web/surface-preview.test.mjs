// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {surfaceStream} from './surface-stream.mjs';
import {surfaceBytes} from './surface-budget.mjs';
import {surfaceTile,surfacePlane} from './surface.mjs';
import {fillPreview,previewTint} from './surface-preview-data.mjs';
import {surfacePreview,samplePreview} from './surface-preview.mjs';
import {useSurfacePlane} from './surface-maps.mjs';

const stone={version:1,room:127,material:'limestone'};
const room=['limestone','oak','enamel'].flatMap(material=>
  Array.from({length:4},(_,surface)=>({...stone,material,surface})));

function poolFor(limit,fail=false) {
  const renderer={capabilities:{getMaxAnisotropy:()=>1},initTexture(texture){
    assert(texture.isDataTexture);
    if(fail)throw Error('Texture allocation failed');
  }};
  const errors=[];
  const pool=surfaceStream(renderer,{maxBytes:limit,packed:true,onError:e=>errors.push(e)});
  return {pool,errors};
}

for(const size of [8,16]) {
  const count=12*2*(size+2)**2;
  test('the '+size+' preview samples the actual parent lattice and keeps the finish key',()=>{
    for(const recipe of [...room,{...stone,material:'aggregate'},{...stone,room:0xffffffff,surface:0xfffffffe}]) {
      const expected=surfaceTile(recipe,64).levels[0];
      const {bytes,mean,roughness}=samplePreview(recipe,size);
      const n=64/size,offsets=n===8?[2,5,0,7,3,6,1,4]:[1,3,0,2];
      const second=recipe.material==='oak'?1:2;
      let red=0,other=0,rough=0;
      for(let y=0;y<size;y++)for(let x=0;x<size;x++) {
        let a=0,b=0;
        for(let i=0;i<n;i++) {
          const index=(y*n+i)*64+x*n+offsets[i];
          a+=expected.colour[4*index];
          b+=expected.colour[4*index+second];
          rough+=expected.relief[2*index+1];
        }
        const index=y*size+x;
        assert.equal(bytes[2*index],Math.round(a/n));
        assert.equal(bytes[2*index+1],Math.round(b/n));
        red+=a;
        other+=b;
      }
      assert.deepEqual(mean,[red/(64*size),other/(64*size)]);
      assert.equal(roughness,Math.round(rough/(64*size)));
    }
  });

  test('the '+size+' atlas wraps every edge and corner without sampling another finish',()=>{
    const {pool}=poolFor(count);
    const atlas=surfacePreview([stone,...room],{size,maxBytes:count});
    assert.equal(atlas.bytes,count);
    assert.equal(atlas.get(stone),atlas.get(room[0]));
    atlas.pin(pool);
    assert(pool.advance());
    const {width,height,data}=atlas.current.image;
    assert.equal(atlas.current.format,T.RGFormat);
    assert.equal(atlas.current.magFilter,T.LinearFilter);
    assert.equal(atlas.current.minFilter,T.LinearFilter);
    assert.equal(atlas.current.generateMipmaps,false);
    for(const recipe of room) {
      const {region:r}=atlas.get(recipe), {bytes}=samplePreview(recipe,size);
      const x0=Math.round(width*r.x), y0=Math.round(height*r.y);
      assert.equal(Math.round(width*r.z),size);
      assert.equal(Math.round(height*r.w),size);
      for(let y=-1;y<=size;y++)for(let x=-1;x<=size;x++) {
        const a=2*((y+y0)*width+x+x0), b=2*(((y+size)%size)*size+(x+size)%size);
        assert.equal(data[a],bytes[b]);
        assert.equal(data[a+1],bytes[b+1]);
      }
      // Coordinates across a negative wrap need both gutter and edge.
      for(const u of [-12.00001,-1.5,-1,-.00001,0,.00001,1,22.99999]) {
        const position=(r.x+(u-Math.floor(u))*r.z)*width-.5;
        const lo=Math.floor(position);
        assert(lo>=x0-1 && lo+1<=x0+size);
        const j=(lo-x0+size)%size;
        for(const k of [0,1]) {
          assert.equal(data[2*(y0*width+lo)+k],bytes[2*j+k]);
          assert.equal(data[2*(y0*width+lo+1)+k],bytes[2*((j+1)%size)+k]);
        }
      }
    }
    pool.dispose();
    assert.equal(atlas.get(stone).sampler.value,null);
    assert.equal(atlas.get(stone).scale.value,0);
    atlas.dispose();
  });
}

test('provisional colour remains available through refusal, admission, disposal and a failed upload',()=>{
  const cost=200, base=surfaceBytes(64,true,true);
  const {pool}=poolFor(cost+base);
  const atlas=surfacePreview([stone]);
  const slot=atlas.get(stone);
  assert.throws(()=>atlas.pin(pool,base+1),RangeError);
  assert.equal(pool.usage.levelBytes,0);
  atlas.pin(pool,base);
  assert.throws(()=>atlas.pin(pool),/pinned/);
  assert.deepEqual(pool.usage,{textureBytes:0,levelBytes:cost});
  assert.equal(slot.sampler.value,null);
  assert.equal(slot.scale.value,0);
  assert(slot.mean.x>0);
  pool.advance();
  assert.equal(slot.scale.value,8);
  assert.equal(slot.sampler.value,atlas.current);
  assert.deepEqual(pool.usage,{textureBytes:cost,levelBytes:cost});
  let disposals=0;
  atlas.current.addEventListener('dispose',()=>disposals++);
  atlas.dispose();
  atlas.dispose();
  assert.equal(disposals,1);
  assert.equal(slot.scale.value,0);
  assert.equal(slot.sampler.value,null);
  assert.deepEqual(pool.usage,{textureBytes:0,levelBytes:0});
  assert.throws(()=>atlas.pin(pool),/disposed/);
  pool.dispose();

  const failed=poolFor(cost,true), other=surfacePreview([stone]);
  other.pin(failed.pool);
  failed.pool.advance();
  assert.equal(failed.errors.length,1);
  assert.equal(other.get(stone).sampler.value,null);
  assert.deepEqual(failed.pool.usage,{textureBytes:0,levelBytes:0});
  failed.pool.dispose();
  other.dispose();
});

test('reject invalid sizes, unregistered finishes and unaffordable atlas padding',()=>{
  assert.throws(()=>samplePreview(stone,32),RangeError);
  assert.throws(()=>surfacePreview([]),RangeError);
  assert.throws(()=>surfacePreview([stone],{size:7}),RangeError);
  assert.throws(()=>surfacePreview(room,{maxTextureSize:39}),RangeError);
  assert.throws(()=>surfacePreview(room,{maxBytes:2399}),RangeError);
  assert.throws(()=>surfacePreview(room.slice(0,5),{maxBytes:1000}),RangeError);
  const atlas=surfacePreview([stone]);
  assert.throws(()=>atlas.get({...stone,surface:42}),RangeError);
  assert.throws(()=>atlas.get({...stone,room:'127'}),RangeError);
  atlas.dispose();
});

test('both uniform dictionaries support eviction but only the unbound shader reads the preview',()=>{
  const atlas=surfacePreview([stone]);
  const material=new T.MeshStandardMaterial();
  const prior=material.customProgramCacheKey();
  const undo=useSurfacePlane(material,stone,true,atlas);
  assert.notEqual(material.customProgramCacheKey(),prior);
  const shader=()=>({vertexShader:'#include <uv_vertex>',fragmentShader:'#include <map_fragment>',uniforms:{}});
  const first=shader();
  material.onBeforeCompile(first);
  assert.equal(first.uniforms.osagePreviewMap,atlas.get(stone).sampler);
  assert(first.vertexShader.includes('osagePreviewUv = uv'));
  assert(first.fragmentShader.includes('fwidth(osagePreviewUv)'));
  assert(!first.fragmentShader.includes('vMapUv'));
  material.map=new T.Texture();
  const resident=shader();
  material.onBeforeCompile(resident);
  assert.equal(resident.uniforms.osagePreviewMap,first.uniforms.osagePreviewMap);
  assert.equal(resident.uniforms.osagePreviewWidth,first.uniforms.osagePreviewWidth);
  assert.equal(resident.uniforms.osagePreviewRect.value,first.uniforms.osagePreviewRect.value);
  assert.equal(resident.uniforms.osagePreviewMean.value,first.uniforms.osagePreviewMean.value);
  assert(!resident.fragmentShader.includes('osagePreview'));
  assert(resident.fragmentShader.includes('vMapUv).ba'));
  material.map.dispose();
  material.map=null;
  undo();
  assert.equal(material.customProgramCacheKey(),prior);
  material.dispose();
  atlas.dispose();
});

function jobsFor(t) {
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'Worker');
  const jobs=[],workers=[];
  t.after(()=>{
    if(descriptor)Object.defineProperty(globalThis,'Worker',descriptor);
    else delete globalThis.Worker;
  });
  globalThis.Worker=class {
    constructor(){workers.push(this);}
    postMessage(data,transfer=[]) {
      const request=structuredClone(data,{transfer});
      if(request.preview)assert.equal(data.preview.data.byteLength,0);
      const done=this.onmessage;
      jobs.push({request,done,finish(){
        if(request.preview) {
          const packet=fillPreview(request.preview);
          done({data:structuredClone(packet,{transfer:[packet.data.buffer,packet.means.buffer]})});
        } else done({data:surfacePlane(request.recipe,request.size,true)});
      }});
    }
    terminate(){this.stopped=true;}
  };
  return {jobs,workers};
}

test('the preview and base share a worker and single-upload cadence',t=>{
  const {jobs,workers}=jobsFor(t);
  const bytes=2400, cost=surfaceBytes(64,true,true);
  const {pool,errors}=poolFor(bytes+cost);
  const source={...stone};
  const atlas=surfacePreview([source,...room],{background:true});
  source.room=1001;
  const direct=surfacePreview(room), immediate=poolFor(bytes);
  direct.pin(immediate.pool);
  immediate.pool.advance();
  const slot=atlas.get(stone);
  const tint=previewTint(stone);
  assert.deepEqual(slot.mean.toArray(),[tint[0]/255,tint[1]/255]);
  atlas.pin(pool,cost);
  const h=pool.acquire(stone);
  h.request(60);
  pool.advance({maxGrowthSize:64});
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].request.preview.recipes.length,12);
  assert.equal(slot.sampler.value,null);
  assert.deepEqual(pool.usage,{textureBytes:0,levelBytes:bytes});
  jobs[0].finish();
  assert.equal(atlas.current,undefined);
  assert.equal(pool.usage.textureBytes,0);
  h.request(60);
  assert(pool.advance({maxGrowthSize:64}));
  assert.equal(h.current,undefined);
  assert.equal(slot.sampler.value,atlas.current);
  assert.deepEqual(atlas.current.image.data,direct.current.image.data);
  for(const k of room) {
    assert.deepEqual(atlas.get(k).mean,direct.get(k).mean);
    assert.equal(atlas.get(k).roughness,direct.get(k).roughness);
  }
  assert.equal(jobs.length,2);
  assert.equal(jobs[1].request.size,64);
  assert.equal(workers.length,1);
  jobs[1].finish();
  h.request(60);
  assert(pool.advance({maxGrowthSize:64}));
  assert.equal(h.current.size,64);
  assert.equal(pool.usage.textureBytes,bytes+cost);
  assert.deepEqual(errors,[]);
  let disposals=0;
  atlas.current.addEventListener('dispose',()=>disposals++);
  pool.dispose();
  atlas.dispose();
  assert.equal(disposals,1);
  assert.equal(slot.sampler.value,null);
  assert(workers[0].stopped);
  immediate.pool.dispose();
});

test('release cancels the sole in-flight preview and ignores late replies',t=>{
  const {jobs,workers}=jobsFor(t);
  const {pool,errors}=poolFor(200);
  const a=surfacePreview([stone],{background:true});
  const b=surfacePreview([room[5]],{background:true});
  a.pin(pool);
  pool.advance();
  assert.equal(jobs.length,1);
  a.dispose();
  assert(workers[0].stopped);
  assert.equal(pool.usage.levelBytes,0);
  b.pin(pool);
  pool.advance();
  jobs[0].finish();
  assert.equal(pool.advance(),false);
  assert.equal(a.current,undefined);
  assert.equal(b.current,undefined);
  assert.equal(pool.usage.textureBytes,0);
  jobs[1].finish();
  assert(pool.advance());
  assert.equal(b.get(room[5]).sampler.value,b.current);
  assert.equal(pool.usage.textureBytes,200);
  assert.deepEqual(errors,[]);
  pool.dispose();
  assert(workers[1].stopped);
});

test('a malformed preview frees its reservation without losing the tint or blocking bases',t=>{
  const {jobs,workers}=jobsFor(t);
  const {pool,errors}=poolFor(surfaceBytes(64,true,true)+200);
  const atlas=surfacePreview([stone],{background:true}), slot=atlas.get(stone);
  const tint=slot.mean.clone();
  atlas.pin(pool);
  pool.advance();
  jobs[0].done({data:{data:new Uint8Array(200),means:new Float32Array([0,1,NaN])}});
  assert(workers[0].stopped);
  assert.equal(errors.length,1);
  assert.equal(pool.usage.levelBytes,0);
  assert.equal(pool.pending,false);
  assert.equal(slot.sampler.value,null);
  assert.deepEqual(slot.mean,tint);
  const h=pool.acquire(stone);
  h.request(30);
  pool.advance();
  jobs[1].finish();
  h.request(30);
  pool.advance();
  assert.equal(h.current.size,64);
  pool.dispose();
});

test('a preview waits for a pending base while a ready fixed map can still upload',t=>{
  const {jobs,workers}=jobsFor(t);
  const bytes=surfaceBytes(64,true,true);
  const {pool,errors}=poolFor(bytes+202);
  const h=pool.acquire(stone);
  h.request(20);
  pool.advance();
  assert.equal(jobs[0].request.size,64);
  const atlas=surfacePreview([stone],{background:true});
  atlas.pin(pool);
  const light=new T.DataTexture(new Uint8Array(2),1,1,T.RGFormat);
  const pin=pool.pin(light);
  h.request(20);
  assert(pool.advance());
  assert.equal(pin.current,light);
  assert.equal(jobs.length,1);
  jobs[0].finish();
  h.request(20);
  assert(pool.advance());
  assert.equal(h.current.size,64);
  assert.equal(pool.usage.textureBytes,bytes+2);
  assert.equal(jobs.length,2);
  assert.equal(jobs[1].request.preview.data.byteLength,200);
  assert.equal(workers.length,1);
  h.release();
  assert(!workers[0].stopped);
  jobs[1].finish();
  assert(pool.advance());
  assert(atlas.current);
  assert.deepEqual(pool.usage,{textureBytes:202,levelBytes:202});
  assert.deepEqual(errors,[]);
  pool.dispose();
  assert(workers[0].stopped);
});

test('closing the pool while preparing an atlas cannot revive a disposed map',t=>{
  const {jobs,workers}=jobsFor(t);
  const {pool,errors}=poolFor(200);
  const atlas=surfacePreview([stone],{background:true});
  atlas.pin(pool);
  pool.advance();
  assert(pool.pending);
  pool.dispose();
  assert(workers[0].stopped);
  jobs[0].finish();
  assert.equal(pool.pending,false);
  assert.equal(atlas.current,undefined);
  assert.equal(atlas.get(stone).sampler.value,null);
  assert.deepEqual(pool.usage,{textureBytes:0,levelBytes:0});
  assert.deepEqual(errors,[]);
});
