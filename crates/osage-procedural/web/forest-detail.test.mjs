// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {OrthographicCamera, PerspectiveCamera, Vector3} from 'three';
import {forestPlan} from './forest.mjs';
import {forestPages, forestBatch} from './forest-pages.mjs';
import {forestDetail} from './forest-detail.mjs';

const empty = new Map();
test('projection demand is independent of mesh residency and includes an orthographic plan',()=>{
  const trees = [4,20].map((height,i)=>({height,radius:1,position:[0,-height/2,-(i?200:10)]}));
  const projected = new Float32Array(2);
  const camera = new PerspectiveCamera(90,1,.1,1000);
  camera.updateMatrixWorld();
  const options = {height:1000, full:1, reduced:1, projected, active:new Map([[0,{}]])};
  const {visible,target} = forestPlan(trees,camera,options);
  assert.deepEqual([...projected],[200,50]);
  assert.deepEqual([...target],[[0,0]]);
  const detail = forestDetail(2,1,()=>{});
  detail.select(visible,empty,{projected});
  assert.deepEqual([...detail.slots],[0,-1]);
  const map = new OrthographicCamera(-50,50,50,-50,.1,1000);
  map.updateMatrixWorld();
  forestPlan(trees,map,options);
  assert.deepEqual([...projected],[40,200]);
  detail.select(visible,empty,{projected});
  assert.deepEqual([...detail.slots],[-1,0]);
  assert.throws(()=>forestPlan(trees,map,{...options,projected:[]}));
});

test('draw base during a capped refill, keep hits and reuse warm layers after a cut',()=>{
  const writes = [];
  const cache = forestDetail(6,3,(i,layer)=>writes.push([i,layer]));
  const demand = {projected:[80,80,40,120,100,10],limit:1};
  const select = (...visible)=>cache.select(visible,empty,demand);
  for (let k=1; k<=3; k++) {
    assert.deepEqual(select(2,1,0),{writes:1,pending:3-k,refined:k});
  }
  assert.deepEqual(writes,[[0,0],[1,1],[2,2]]);
  assert.equal(select(0,1,2).writes,0);
  assert.equal(select(3,0).writes,1);
  assert.deepEqual(writes.at(-1),[3,1]);
  assert.deepEqual([...cache.slots],[0,-1,-1,1,-1,-1]);
  assert.equal(select().refined,0);
  assert.equal(select(2,0,3).writes,0);
  assert.equal(select(5).refined,0);
  assert.equal(cache.select([3,5],empty,{...demand,focus:5}).refined,2);
  assert(cache.slots[5]>=0);
});

test('focus, occupancy and modest hysteresis respect the hard cap during a handover',()=>{
  const cache = forestDetail(4,1,()=>{});
  const visible = [3,2,1,0], projected = [60,60,30,30];
  const check = (idx,active=empty,focus=-1)=>{
    assert.equal(cache.select(visible,active,{projected,focus}).refined,1);
    assert.equal(cache.slots.indexOf(0),idx);
  };
  check(0);
  projected[1] = 67;
  check(0);
  projected[1] = 68;
  check(1);
  check(2,empty,2);
  check(2,new Map([[2,{coverage:.5}]]),2);
  check(1,new Map([[2,{coverage:1}]]),2);
  check(0,new Map([[1,{}]]));
  for (const n of [0,-1,.5,5,NaN]) assert.throws(()=>forestDetail(4,n,()=>{}));
  for (const input of [{projected,limit:0},{projected:[0]},{projected:[1,2,3,NaN]}])
    assert.throws(()=>cache.select(visible,empty,input));
});

const entry = {offset:0,position:[0,0,0],height:2,radius:1,bottom:0,yaw:0,variation:1,
  palette:[[244,95,21],[0,255,0],[21,52,239]]};

test('a streamed atlas fits 2,000 trees into 48 MiB and charges every visible card once',()=>{
  const entries = Array.from({length:2000},()=>entry);
  const pages = forestPages(new Uint8Array(12288),entries,'streamed');
  assert.equal(pages.bytes,50331640);
  assert.equal(pages.layout.slots[1999],-2000);
  const visible = entries.map((_,i)=>i), eye = new Vector3(0,1,5);
  const batch = forestBatch(entries,pages,{},true);
  const demand = {projected:visible.map(i=>i+1)};
  const active = new Map([[1999,{coverage:1}],[1998,{coverage:.5}]]);
  for (let k=1; k<=8; k++) {
    assert.equal(batch.select(visible,active,eye,demand),1999);
    assert.deepEqual(batch.updates,{writes:32,pending:256-k*32,refined:k*32});
    assert.equal(batch.single,1999-k*32);
    const near = batch.mesh.children[2].geometry;
    assert.equal(near.instanceCount,k*32);
    assert.equal(near.attributes.phase.getX(near.instanceCount-1),.5);
    assert.equal(pages.detail.texture.layerUpdates.size,32);
    pages.detail.texture.clearLayerUpdates();
  }
  const version = pages.detail.texture.version;
  assert.equal(batch.select(visible,active,eye,demand),1999);
  assert.equal(batch.updates.writes,0);
  assert.equal(pages.detail.texture.version,version);
  assert.equal(batch.select([],empty,eye,demand),0);
  assert(batch.mesh.children.every(m=>!m.visible));
  let disposed=0;
  for (const t of [pages.texture,pages.detail.texture]) t.addEventListener('dispose',()=>disposed++);
  batch.dispose();
  assert.equal(disposed,2);
});

test('every replacement resolves three complete source tiles with no stale texels',()=>{
  const entries = Array.from({length:451},(_,i)=>({...entry,offset:12288*i}));
  const pixels = new Uint8Array(12288*entries.length);
  for (const [i,e] of entries.entries()) for (let v=0; v<3; v++)
    pixels[e.offset+4096*v+(i*99+v)%4096] = (v<<6)+1+i%15;
  const pages = forestPages(pixels,entries,'streamed');
  const full = forestPages(pixels,entries,64);
  const {cache,texture} = pages.detail;
  const demand = {projected:entries.map((_,i)=>600-i),limit:256};
  const check = indices=>{
    cache.select(indices,empty,demand);
    for (const i of indices) {
      const layer = cache.slots[i];
      assert(layer>=0);
      for (let v=0; v<3; v++) for (let y=0; y<64; y++) {
        const k=3*i+v, row=(k>>4)*64+y;
        const a=4*(row*1024+k%16*64);
        const b=4*((layer*3+v)*64+y)*64;
        assert.deepEqual(texture.image.data.subarray(b,b+256),full.texture.image.data.subarray(a,a+256));
      }
    }
  };
  check(Array.from({length:256},(_,i)=>i));
  check([256,1,2]);
  assert.equal(cache.slots[0],-1);
  texture.dispose();
  pages.texture.dispose();
  full.texture.dispose();
  const small=forestPages(pixels,[entry],'streamed');
  assert.equal(small.detail,null);
  assert.equal(small.layout.slots[0],0);
  const single=forestBatch([entry],small,{});
  assert.equal(single.select([0],empty),1);
  assert.equal(single.single,1);
  assert.equal(single.updates.refined,1);
  single.dispose();
  assert.throws(()=>forestPages(pixels,[],'streamed'));
});

test('both sparse arrays take the pure path with the right frame and keep partial ownership blended',()=>{
  const entries=Array.from({length:2000},()=>entry);
  const pixels=new Uint8Array(12288);
  for (let v=0; v<3; v++) pixels[v*4096+64*16+8*v+4]=81;
  const pages=forestPages(pixels,entries,'sparse');
  const batch=forestBatch(entries,pages,{},true);
  const visible=entries.map((_,i)=>i);
  const demand={projected:visible.map(()=>64),limit:256};
  assert.equal(pages.bytes,50331640);
  for (const [v,eye] of [[0,[0,1,-5]],[1,[5,1,0]],[2,[0,5,0]]]) {
    assert.equal(batch.select(visible,empty,new Vector3(...eye),demand),2000);
    assert.equal(batch.single,2000);
    assert.equal(batch.updates.refined,256);
    assert.equal(batch.updates.writes,v===0 ? 256 : 0);
    assert.deepEqual(batch.mesh.children.map(m=>m.geometry.instanceCount),[1744,0,0,256]);
    for (const m of batch.mesh.children.filter(m=>m.visible)) {
      const a=m.geometry.attributes.region;
      assert.deepEqual(Array.from(a.array.subarray(0,4)),[(2*v+.5)/16,3.5/16,(2*v+2.5)/16,5.5/16]);
    }
  }
  batch.select(visible,new Map([[1,{coverage:.5}]]),new Vector3(0,10,0),demand);
  assert.equal(batch.single,1999);
  assert.equal(batch.mesh.children[2].geometry.instanceCount,1);
  batch.select(visible,empty,new Vector3(1,1,1),demand);
  assert.equal(batch.single,0);
  batch.dispose();
});
