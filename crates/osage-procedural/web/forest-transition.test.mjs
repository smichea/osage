// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {BoxGeometry, Color, Group, InstancedMesh, Matrix4, MeshLambertMaterial, Vector3} from 'three';
import {forestResidency} from './forest.mjs';
import {forestTransition, fadeMaterial, topWeight} from './forest-transition.mjs';
import {forestBatch, forestPages} from './forest-pages.mjs';
import {canopyLight} from './canopy-light.mjs';

test('admission, reversal and demotion share a single resident slot', async () => {
  const dropped = [];
  const pool = forestResidency((i,l)=>[i,l],v=>dropped.push(v));
  const fade = forestTransition(pool,200);
  let clock=0;
  const frame = async (target,visible=[1,2],snap=false)=>{
    fade.update(new Map(target),visible,clock+=80,snap);
    await pool.ready();
    assert(pool.active.size<=1);
  };
  await frame([[1,0]]);
  for (const step of [.25,.5,.75,1]) {
    await frame([[1,0]]);
    assert.equal(pool.active.get(1).coverage,step);
    assert.equal(fade.moving,step<1);
  }
  await frame([[2,1]]);
  assert.equal(pool.active.get(1).coverage,.75);
  await frame([[1,0]]);
  assert.equal(pool.active.get(1).coverage,1);
  assert.deepEqual(dropped,[]);
  for (const step of [.75,.5,.25]) {
    await frame([[1,1]]);
    assert.equal(pool.active.get(1).coverage,step);
    assert.equal(pool.active.get(1).level,0);
  }
  await frame([[1,1]]);
  assert.equal(pool.active.get(1).level,1);
  assert.deepEqual(dropped,[[1,0]]);
  await frame([[1,1]]);
  await frame([[2,0]],[2]);
  assert(!pool.active.has(1));
  assert(pool.active.has(2));
  await frame([[2,0]],[2],true);
  assert.equal(pool.active.get(2).coverage,1);
  await frame([],[],true);
  assert(!fade.moving && !pool.active.size);
  assert.deepEqual(dropped,[[1,0],[1,1],[2,0]]);
  assert.throws(()=>forestTransition(pool,-1));
  assert.throws(()=>fade.update(new Map(),[],NaN));
});

test('each transition step hands over at most a quarter of coincident pixels', () => {
  function rank(x,y) {
    let v=0;
    for (let k=0;k<3;k++) {
      v=v*4+2*((x^y)&1)+(y&1);
      x>>=1; y>>=1;
    }
    return (v+.5)/64;
  }
  const thresholds = Array.from({length:64},(_,i)=>rank(i%8,i>>3));
  assert.equal(new Set(thresholds).size,64);
  for (let step=0; step<=64; step++) {
    const w=step/64;
    assert.equal(thresholds.filter(t=>t<w).length,step);
    assert.equal(thresholds.filter(t=>t>=w).length,64-step);
    assert(thresholds.filter(t=>t>=w && t<w+.25).length<=16);
  }
  const material = new MeshLambertMaterial(), coverage={value:.5};
  fadeMaterial(material,coverage);
  const shader={uniforms:{},fragmentShader:'#define LAMBERT\n#include <clipping_planes_fragment>\n'};
  material.onBeforeCompile(shader);
  assert(shader.fragmentShader.includes('\n#define LAMBERT'));
  assert(shader.fragmentShader.includes('>= treeCoverage'));
  assert.equal(shader.uniforms.treeCoverage,coverage);
});

test('side and overhead masks meet on a single card at the seam', () => {
  const entry = {offset:0,position:[0,0,0],height:2,radius:1,bottom:0,yaw:0,variation:1,
    palette:[[0,0,0],[0,255,0],[255,0,0]]};
  const pages = forestPages(new Uint8Array(12288),[entry],32);
  const batch = forestBatch([entry],pages,{},true);
  const eye = t=>new Vector3(Math.sqrt(1-t*t),1+t,0);
  const phase = batch.mesh.geometry.attributes.phase;
  const active = new Map([[0,{coverage:.5}]]);
  assert.equal(batch.select([0],active,eye(.2)),1);
  assert.equal(phase.getY(0),0);
  assert.equal(batch.select([0],active,eye(.695)),1);
  assert.equal(phase.getX(0),.5);
  assert.equal(phase.getY(0),.5);
  assert.equal(batch.select([0],active,eye(.9)),1);
  assert.equal(phase.getY(0),1);
  assert.equal(batch.select([0],new Map([[0,{coverage:1}]]),eye(.695)),0);
  for (let k=1;k<=1000;k++) {
    const d=topWeight(k/1000)-topWeight((k-1)/1000);
    assert(d>=0 && d<=.008);
  }
  batch.dispose();
});

function canopy() {
  const group = new Group();
  const mesh = new InstancedMesh(new BoxGeometry(),undefined,9);
  for (let i=0;i<9;i++) {
    mesh.setMatrixAt(i,new Matrix4().makeTranslation(0,i,0));
    mesh.setColorAt(i,new Color(1,1,1));
  }
  mesh.name='foliage';
  group.add(mesh);
  return group;
}
test('exposure follows the light and preserves blade attachments and original geometry', () => {
  const tree=canopy(), below=canopy(), twin=canopy();
  const matrix=tree.children[0].instanceMatrix.array.slice();
  const sun=new Vector3(0,1,0);
  const s=canopyLight(tree,0,sun,6);
  canopyLight(twin,0,sun,6);
  canopyLight(below,0,sun.clone().negate(),6);
  assert.deepEqual(tree.children[0].instanceMatrix.array,matrix);
  assert.deepEqual(sun.toArray(),[0,1,0]);
  assert.equal(s.total,9);
  assert(s.maximum>s.minimum && s.minimum>=.45 && s.maximum<=1.25);
  const t=tree.children[0].instanceColor;
  assert.deepEqual(t.array,twin.children[0].instanceColor.array);
  assert(t.getX(0)<t.getX(8));
  assert(t.getX(0)<below.children[0].instanceColor.getX(0));
  assert.deepEqual(canopyLight(new Group(),0,sun),{total:0});
  assert.throws(()=>canopyLight(tree,0,new Vector3()));
  assert.throws(()=>canopyLight(tree,0,sun,0));
});

test('eight slow steps retain the same replacement and can be skipped for reduced motion',()=>{
  const active=new Map([[3,{level:1,coverage:0}]]), target=new Map([[3,1]]);
  const pool={active,reconcile(){}};
  const fade=forestTransition(pool,240,8);
  for (let k=0; k<=8; k++) {
    fade.update(target,[3],k*100);
    assert.equal(active.get(3).coverage,k/8);
  }
  fade.update(new Map(),[3],900,true);
  assert.equal(active.get(3).coverage,0);
  for (const steps of [-1,0,.25,65,Infinity]) assert.throws(()=>forestTransition(pool,240,steps));
});
