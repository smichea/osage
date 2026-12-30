// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, PerspectiveCamera} from 'three';
import {plantForest, forestPlan, forestResidency} from './forest.mjs';
import {projectCrown} from './forest-atlas.mjs';
import {pageLayout, forestBatch, forestPages} from './forest-pages.mjs';

const entries = Array.from({length: 50}, (_,i) => ({id:'t'+i, radius:1+i%3}));
const options = {seed:1253, halfWidth:40, halfDepth:30, spacing:3.2,
  field:(x,z) => x < 1 ? -Infinity : Math.sin(z), elevation:(x,z) => x-z};

test('reproducible slots keep order, clearances and elevations through placement sorting', () => {
  const slots = plantForest(entries, options);
  assert.deepEqual(slots, plantForest(entries, options));
  assert.notDeepEqual(slots, plantForest(entries, {...options, seed:19}));
  for (const [i,{id,index,position:[x,y,z],yaw}] of slots.entries()) {
    assert.equal(i,index);
    assert.equal(entries[i].id,id);
    assert(x>=1 && x<=40 && Math.abs(z)<=30 && y===x-z);
    assert(yaw >= 0 && yaw <= 2*Math.PI);
    for (let j=0; j<i; j++) {
      const [a,,b] = slots[j].position;
      assert(Math.hypot(x-a,z-b)>=3.2);
    }
  }
});

test('reject duplicate identity, malformed extent and impossible field', () => {
  for (const list of [[],[{id:'t',radius:0}],[entries[0],entries[0]]])
    assert.throws(()=>plantForest(list,options),RangeError);
  for (const patch of [{spacing:0},{seed:1.5},{field:()=>-Infinity},{elevation:()=>NaN}])
    assert.throws(()=>plantForest(entries,{...options,...patch}),RangeError);
});

test('culling and global budgets use projected span, incumbency and visible focus', () => {
  const camera = new PerspectiveCamera(90,1,.1,1000);
  camera.updateMatrixWorld();
  const trees = [20,21,24,50,100,-30,30].map((z,i) =>
    ({height:8,radius:2,position:[i===6 ? 55 : 0,-4,-z]}));
  const select = args => forestPlan(trees,camera,{height:1000, full:1, reduced:2,...args});
  assert.deepEqual(select().visible, [0,1,2,3,4]);
  assert.deepEqual([...select().target],[[0,0],[1,1],[2,1]]);
  assert.deepEqual([...select({active:new Map([[1,{}]])}).target],[[1,0],[0,1],[2,1]]);
  assert.deepEqual([...select({focus:4}).target],[[4,0],[0,1],[1,1]]);
  assert(!select({focus:5}).target.has(5));
  assert.equal(select({full:0,reduced:0,focus:2}).target.size,0);
  assert.equal(select({height:300}).target.size,0);
  assert.throws(()=>select({reduced:-1}),RangeError);
});

test('one pending load, old levels and late seasons are released exactly once', async () => {
  const jobs = [], released = [];
  const pool = forestResidency((i,l)=>new Promise(resolve=>jobs.push({i,l,resolve})), v=>released.push(v));
  const yieldJob = () => new Promise(resolve=>setImmediate(resolve));
  pool.reconcile([[1,1],[2,1]]);
  await yieldJob();
  assert(pool.loading && !pool.active.size && jobs.length === 1);
  pool.reconcile([[1,0],[2,1]]);
  jobs.shift().resolve('coarse');
  await yieldJob();
  assert.equal(jobs[0].l,0);
  assert.deepEqual(released,['coarse']);
  jobs.shift().resolve('fine');
  await yieldJob();
  assert.equal(pool.active.get(1).value,'fine');
  pool.clear();
  pool.reconcile([[2,1]]);
  jobs.shift().resolve('spring');
  await yieldJob();
  jobs.shift().resolve('winter');
  await pool.ready();
  assert.deepEqual([...pool.active],[[2,{level:1,value:'winter'}]]);
  assert(!pool.loading);
  pool.clear();
  assert.deepEqual(released,['coarse','fine','spring','winter']);
});

test('a late rejection cannot break a new season, current failures are observable', async () => {
  const pool = forestResidency(i => {
    if (i===1) throw Error('rejected');
    return i;
  },()=>{});
  pool.reconcile([[1,0]]);
  pool.clear();
  pool.reconcile([[2,0]]);
  await pool.ready();
  assert.equal(pool.active.get(2).value,2);
  pool.reconcile([[1,0]]);
  await assert.rejects(pool.ready(),/rejected/);
  assert(pool.error);
  pool.clear();
  assert(!pool.error);
});

test('three projections honour depth, instanced translations, organ and guard', () => {
  const group = new Group();
  const cube = new BoxGeometry(2,2,2);
  const flowers = new InstancedMesh(cube,undefined,1);
  flowers.name = 'flowers';
  flowers.setMatrixAt(0,new Matrix4().makeTranslation(0,0,.4));
  group.add(flowers,new Mesh(cube));
  const f = projectCrown(group);
  assert.equal(f.triangles,24);
  assert.equal(f.pixels.length,3*4096);
  assert.equal(f.pixels[32*64+32]>>6,2);
  assert.equal(f.bottom,-1);
  assert.equal(f.height,2);
  for (let v=0; v<3; v++) {
    const tile = f.pixels.subarray(v*4096,(v+1)*4096);
    assert(tile.some(Boolean));
    for (let i=0; i<4096; i++)
      if (Math.min(i%64,63-i%64,i>>6,63-(i>>6))<2) assert.equal(tile[i],0);
  }
  assert.throws(()=>projectCrown(new Group()),RangeError);
});

const item = {offset:0, position:[1,2,3], bottom:-1, radius:2, height:8, yaw:1, variation:1,
  palette:[[244,95,21],[0,255,0],[21,52,239]]};
test('page budgets count all mip levels and half-size averaging uses premultiplied samples', () => {
  assert.deepEqual(pageLayout(2000,32),{layers:24,width:512,bytes:33554400});
  assert.deepEqual(pageLayout(2000,64),{layers:24,width:1024,bytes:134217696});
  for (const args of [[0,32],[2001,32],[1,128]]) assert.throws(()=>pageLayout(...args));
  const pixels = new Uint8Array(12288);
  assert.throws(()=>forestPages(pixels.subarray(5),[item],64));
  pixels[0] = 0x7f;
  pixels[4096] = 0x41;
  const full = forestPages(pixels,[item],64).texture.image.data;
  const small = forestPages(pixels,[item],32).texture.image.data;
  assert.deepEqual([...full.slice(0,4)],[0,255,0,255]);
  assert.deepEqual([...small.slice(0,4)],[0,64,0,64]);
  assert.equal(full[4*64+3],64);
  assert.equal(small[4*32+3],16);
  assert.equal(small[4*64+3],0);
});

test('a page boundary keeps the original slot, a promoted instance leaves the batch', () => {
  const pixels = new Uint8Array(12288);
  pixels[4096] = 0x7f;
  const list = Array(86).fill(item);
  const pages = forestPages(pixels,list,32);
  assert.equal(pages.texture.image.data[4*512**2+3],64);
  const batch = forestBatch(list,pages,{});
  const g = batch.mesh.geometry;
  assert.equal(batch.select([2,4,85],new Map([[4,{}]])),2);
  assert.equal(g.instanceCount,2);
  assert.equal(g.attributes.profile.getZ(1),85);
  assert.equal(g.attributes.anchor.getY(1),5);
  assert.equal(batch.select([],new Map()),0);
  assert.equal(g.instanceCount,0);
  batch.dispose();
});
