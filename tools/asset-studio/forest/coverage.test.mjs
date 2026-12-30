// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import test from 'node:test';
import assert from 'node:assert/strict';
import {silhouette, signature, overlap, conflictLeader} from './coverage.mjs';
import {reuseLayout} from './catalogue.mjs';

test('half-covered mask is independent of organ and light at every analysis scale', () => {
  for (const size of [8,16,32,64]) {
    const p = new Uint8Array(3*4096);
    for (let v=0; v<3; v++) {
      for (let y=0; y<64/size; y++) for (let x=0; x<64/size; x++) {
        const a = v*4096+y*64+x;
        p[a] = (v<<6)|15;
        p[a+64/size] = (v<<6)|17;
      }
    }
    const result = silhouette(p,size);
    for (let v=0; v<3; v++) assert.equal(result[v*size**2/32],2);
  }
});

test('smaller masks pool raw coverage before the threshold', () => {
  const p = new Uint8Array(12288);
  p[0]=p[1]=0x71;
  p[4096]=0x71;
  p[4097]=0x61;
  const mask = silhouette(p,32);
  assert.equal(mask[0],1);
  assert.equal(mask[32],0);
  assert.throws(()=>silhouette(p,30));
  assert.throws(()=>silhouette(p.subarray(1),64));
});

test('conflicts prioritize shared endpoints and permit an alternate when constrained', () => {
  const p = new Uint8Array(12288);
  assert.throws(()=>signature(p));
  p[31]=p[46]=0x71;
  const a=signature(p);
  assert.equal(a.area,2);
  p[31]=0;
  p[250]=0x7f;
  const b=signature(p);
  assert.equal(overlap(a,b),1/3);
  assert.equal(overlap(a,a),1);
  const edges=[[0,1],[2,1],[3,2]];
  assert.equal(conflictLeader(edges,new Set()),2);
  assert.equal(conflictLeader(edges,new Set([2])),1);
  assert.equal(conflictLeader([],new Set()),undefined);
});

test('reuse the original planting by id after crown or order changes', () => {
  const a={id:'a',position:[3,4,5],yaw:.4}, b={id:'b',position:[1,2,3],yaw:1};
  const plan={schema:'osage.forest/1',seed:1253,trees:[a,b]};
  const profiles=[b,a], frames=[[{radius:2},{radius:4}],[{radius:1}]];
  const slots=reuseLayout(plan,profiles,frames);
  assert.deepEqual(slots,[{...b,index:0,radius:4},{...a,index:1,radius:1}]);
  slots[0].position[0]=100;
  assert.equal(b.position[0],1);
  for (const patch of [{trees:[a,a]},{trees:[a]},{seed:2},{trees:[a,{...b,yaw:NaN}]}])
    assert.throws(()=>reuseLayout({...plan,...patch},profiles,frames));
});

test('forest budgets retain the V7 blade share and keep historical styles available',async ()=>{
  const {forestBand}=await import('./trees.mjs');
  const dna={growth:{height:16}};
  const original={distance:30,share:.025,minRadius:.035};
  assert.deepEqual(forestBand('oak',dna,6),original);
  const middle={...original,share:.08};
  assert.deepEqual(forestBand('oak',dna,7),middle);
  assert.deepEqual(forestBand('oak',{},8),middle);
  assert.deepEqual(forestBand('oak',dna,8),{...middle,woodError:16/256});
  assert.deepEqual(forestBand('fir',dna,8),{...middle,woodError:16/512});
});
