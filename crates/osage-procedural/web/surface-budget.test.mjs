// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {budgetSurfaces, surfaceDetail} from './surface-budget.mjs';
import {surfacePlane, surfaceTile} from './surface.mjs';

// Independent resident and replacement costs for a colour/relief pair.
// Sum the actual squares, including the 1x1 tail of each mip chain.
function bytes(plan){
  function chain(width){
    let total=0;
    for(let n=width;n>=1;n/=2)total+=6*n*n;
    return total;
  }
  const largest=Math.max(...plan);
  return plan.reduce((sum,n)=>sum+chain(n),largest>64?chain(largest/2):0);
}

const levels=[0,64,128,256,512];

function allocate(pixels,ceiling){
  const entries=pixels.map((p,i)=>({
    id:String(i),pixels:p,size:0,target:0,ideal:levels.find(n=>n>=1.15*p)??512,
  }));
  budgetSurfaces(entries,ceiling,512,true,true);
  return entries.map(row=>row.target);
}

test('settled visible bases and worst demand per texel against exhaustive allocations',()=>{
  for(const pixels of [[401,200,200],[511,201,57],[130,170,208],[40,70,100]]){
    const choices=pixels.map(p=>levels.filter(n=>!n || n===64 || n/2<1.15*p));
    const covered=plan=>plan.filter(Boolean).length;
    const worst=plan=>Math.max(...pixels.map((p,i)=>p/plan[i]));
    const all=[];
    for(const a of choices[0])for(const b of choices[1])for(const c of choices[2]){
      const plan=[a,b,c];
      all.push({plan,cost:bytes(plan)});
    }
    const limits=new Set(all.flatMap(({cost})=>cost?[cost-1,cost]:[0]));
    for(const limit of limits){
      const got=allocate(pixels,limit);
      assert(got.every((n,i)=>choices[i].includes(n)));
      assert(bytes(got)<=limit);
      const feasible=all.filter(row=>row.cost<=limit).map(row=>row.plan);
      assert.equal(covered(got),Math.max(...feasible.map(covered)));
      if(covered(got)===pixels.length)assert.equal(worst(got),Math.min(...feasible.map(worst)));
    }
  }
});

test('one more byte can trade two smaller promotions for one larger one',()=>{
  const pixels=[401,200,200];
  const boundary=bytes([256,64,64]);
  assert.equal(boundary,720888);
  assert.deepEqual(allocate(pixels,boundary-1),[128,128,128]);
  assert.deepEqual(allocate(pixels,boundary),[256,64,64]);
  assert.deepEqual(allocate(pixels.toReversed(),boundary),[64,64,256]);
});

test('mixed detail offers charge the exact stored channels of each material pyramid', () => {
  const recipe = {version: 2, material: 'limestone', room: 20, surface: 7};
  for (const packed of [false, true]) for (const detailed of [false, true]) {
    const {id, levels} = surfaceDetail('wall', 240, {detailed, packed});
    assert.equal(id, 'wall');
    assert.deepEqual(levels.map(l => l.key), [64, 128, 256, 512]);
    for (const {key, textureSize, bytes, error} of levels) {
      const tile = packed ? surfacePlane(recipe, key, detailed) : surfaceTile(recipe, key);
      const measured = tile.levels.reduce((sum, l) => sum + (packed ? l.plane.byteLength :
        l.colour.byteLength + (detailed ? l.relief.byteLength : 0)), 0);
      assert.equal(bytes, measured);
      assert.equal(textureSize, key);
      assert.equal(error, 240 / key);
    }
  }
  assert(surfaceDetail('wall', Infinity).levels.every(l => Number.isFinite(l.error)));
  for (const bad of [-1, '10', NaN, -Infinity])
    assert.throws(() => surfaceDetail('wall', bad), RangeError);
});
