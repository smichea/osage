// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {staticTriangles} from './sky-layer.mjs';
import {surfaceClearance} from './surface-clearance.mjs';

const flat=y=>[0,y,0, 2,y,0, 0,y,2];
const near=(a,b)=>assert(Math.abs(a-b)<1e-10,a+' instead of '+b);

test('a change of vertical order is signed and independent of winding',()=>{
  const top=flat(-1.14);
  for(const height of [-1.16,-.82]){
    const below=flat(height);
    for(const upper of [top,[...top.slice(3,6),...top.slice(0,3),...top.slice(6)]]){
      const gap=surfaceClearance(upper,below);
      near(gap.minimum,-1.14-height);
      near(gap.maximum,gap.minimum);
      assert.equal(gap.pairArea,2);
      assert.equal(gap.pairs,1);
    }
  }
});

test('two sloped faces can cross with all six input corners outside the overlap',()=>{
  const a=[0,3,-2, 3,6,1, -3,0,1];
  const b=[0,2.2,2, 3,.7,-1, -3,.7,-1];
  // The six new corners are (±2,0), (±1,1) and (±1,-1) in XZ.
  const gap=surfaceClearance(a,b);
  near(gap.pairArea,6);
  near(gap.minimum,-.2);
  near(gap.maximum,3.8);
  const inverse=surfaceClearance(b,a);
  near(inverse.minimum,-gap.maximum);
  near(inverse.maximum,-gap.minimum);
});

test('a high corner outside the intersection does not reject the visible area',()=>{
  const patch=[0,0,0, 1,0,0, 0,0,1];
  const rising=[0,-1,0, 4,1,0, 0,-1,4];
  const gap=surfaceClearance(patch,rising);
  near(gap.minimum,.5);
  near(gap.maximum,1);
  near(gap.pairArea,.5);
  assert.equal(surfaceClearance(patch,rising,{minArea:.5}),null);
});

test('empty, vertical, disjoint and edge-only intersections have no positive area',()=>{
  for(const face of [[],[0,0,0, 0,2,0, 1,0,0],[3,0,0, 3,0,2, 4,0,0],
    [0,0,2, 2,0,0, 2,0,2],[2,0,0, 3,0,0, 3,0,1]])
    assert.equal(surfaceClearance(flat(0),face),null);
});

test('a shared decimal edge leaves the gap on the neighbouring patch unchanged',()=>{
  for(const offset of [0,1000]){
    const move=points=>points.map((c,i)=>i%3===1?c:c+offset);
    const top=move([3,1,.3, 0,1,.1, 0,1.5,2]);
    const ledge=move([3,0,.3, 0,0,.1, 3,-.5,.1]);
    const base=move([3,.98,.3, 0,.98,.1, 0,1.48,2]);
    assert.equal(surfaceClearance(top,ledge),null);
    const gap=surfaceClearance(top,[...ledge,...base],{requireDisjoint:true});
    assert.equal(gap.pairs,1);
    near(gap.minimum,.02);
    near(gap.maximum,.02);
    near(gap.pairArea,2.85);
    assert(surfaceClearance(top,move([3,0,.3, 0,0,.1, 3,0,.30000001])).pairArea>0);
  }
});

test('duplicating one half cannot pay for a missing half in a disjoint comparison',()=>{
  const square=y=>[...flat(y),2,y,2, 0,y,2, 2,y,0];
  const repeated=[...flat(0),...flat(0)];
  const options={requireDisjoint:true};
  const valid=surfaceClearance(square(1),square(0),options);
  assert.equal(valid.pairArea,4);
  assert.deepEqual(surfaceClearance(square(1),repeated),valid);
  for(const inputs of [[square(1),repeated],[repeated,square(1)]])
    assert.throws(()=>surfaceClearance(...inputs,options),/Overlapping/);
});

test('world-space extraction honours the index range, parent transform and mirror scale',()=>{
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute([...flat(0),...flat(2)],3));
  geometry.setIndex([0,1,2,5,4,3]);
  geometry.setDrawRange(3,3);
  const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial());
  const parent=new T.Group();
  parent.position.set(2,-1,0);
  parent.scale.x=-1;
  parent.add(mesh);
  const upper=staticTriangles([mesh,mesh]);
  assert.equal(upper.length,9);
  const gap=surfaceClearance(upper,flat(0));
  near(gap.minimum,1);
  near(gap.maximum,1);
  near(gap.pairArea,1);
  mesh.material.dispose();
  geometry.dispose();
});

test('pair area counts multiple layers and invalid numbers cannot masquerade as a gap',()=>{
  const gap=surfaceClearance(flat(0),[...flat(-1),...flat(.25)]);
  assert.deepEqual(gap,{minimum:-.25,maximum:1,pairArea:4,pairs:2});
  for(const bad of [[1],flat(NaN),flat(Infinity)]){
    assert.throws(()=>surfaceClearance(bad,flat(1)),RangeError);
    assert.throws(()=>surfaceClearance(flat(1),bad),RangeError);
  }
  for(const minArea of [-1,NaN,Infinity])assert.throws(
    ()=>surfaceClearance(flat(0),flat(1),{minArea}),RangeError);
});
