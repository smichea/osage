// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {Matrix4, OrthographicCamera, PlaneGeometry} from 'three';
import {gridVisibility} from './grid-visibility.mjs';

test('grid culling preserves every intersected face, uses partial tiles and restores original order',()=>{
  const g=new PlaneGeometry(7,5,7,5), source=g.index.array.slice();
  const select=gridVisibility(g,7,5,2);
  assert.throws(()=>gridVisibility(g,7,4));
  const camera=new OrthographicCamera(-.4,.4,.4,-.4,.1,10);
  camera.position.z=3;
  for (let y=0; y<5; y++) for (let x=0; x<7; x++) {
    camera.position.set(x-3,2-y,3);
    camera.updateMatrixWorld();
    select(camera);
    const count=g.drawRange.count;
    assert.equal(count,6*(x===6 ? 1 : 2)*(y===4 ? 1 : 2));
    const drawn=g.index.array.subarray(0,count);
    const start=6*(7*y+x);
    assert(Array.from({length:count/6},(_,i)=>drawn.slice(6*i,6*i+6))
      .some(row=>row.every((v,i)=>v===source[start+i])));
    const version=g.index.version;
    select(camera);
    assert.equal(g.index.version,version);
  }
  select(camera,new Matrix4().makeTranslation(100,0,0));
  assert.equal(g.drawRange.count,0);
  select(null);
  assert.equal(g.drawRange.count,source.length);
  assert.deepEqual(g.index.array,source);
});
