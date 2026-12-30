// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {treeDNA} from './habit.mjs';
import {defaultBloom} from './bloom.mjs';
import {defaultGrowth} from './growth.mjs';
import {tree, treeLevel, treeGeometry} from './tree.mjs';
import {projectCrown} from '../../../../crates/osage-procedural/web/forest-atlas.mjs';

const seed = 1253;
const growth = {...defaultGrowth('birch'), branches:6, height:7};
const flowering = season => treeDNA('birch',{growth,bloom:{...defaultBloom,season}});
const reduced = {distance:30, share:.025, minRadius:.035};

for (const [species,dna,band] of [['birch',flowering('spring')],['birch',flowering('winter'),reduced],
  ['palm',treeDNA('palm')],['oak',treeDNA('oak'),reduced]]) {
  test('atlas input matches the indexed '+species+' '+(band ? 'reduced' : 'light')+' meshes and placement', () => {
    const actual = treeGeometry(species,seed,dna,band);
    const expected = band ? treeLevel(species,seed,band,[],0,'two-triangle',dna) : tree(species,seed,0,[],0,dna);
    assert.equal(actual.children.length,expected.children.length);
    assert.equal(actual.children[0].material.map,null);
    for (const [i,mesh] of actual.children.entries()) {
      const other = expected.children[i];
      assert.equal(mesh.name,other.name);
      assert.equal(mesh.count,other.count);
      assert.deepEqual(mesh.geometry.index.array,other.geometry.index.array);
      for (const k of Object.keys(other.geometry.attributes))
        assert.deepEqual(mesh.geometry.attributes[k].array,other.geometry.attributes[k].array);
      assert.deepEqual(mesh.instanceMatrix?.array,other.instanceMatrix?.array);
      assert.deepEqual(mesh.instanceColor?.array,other.instanceColor?.array);
    }
    const result = projectCrown(actual);
    assert.deepEqual(result,projectCrown(expected));
    if (dna.bloom) assert.equal(result.pixels.some(b => b>>6 === 2),dna.bloom.season === 'spring');
  });
}

test('thinning branch rings keeps leaf, flower and trunk data and the original frame of each ring',()=>{
  const dna=flowering('spring');
  const band={distance:30,minRadius:.035,share:.08};
  const source=treeGeometry('birch',seed,dna,band);
  const sparse=treeGeometry('birch',seed,dna,{...band,woodError:growth.height/256});
  assert.deepEqual(sparse.children.map(m=>m.name),source.children.map(m=>m.name));
  for (const [i,m] of sparse.children.entries()) {
    const old=source.children[i];
    assert.deepEqual(m.instanceMatrix?.array,old.instanceMatrix?.array);
    assert.deepEqual(m.instanceColor?.array,old.instanceColor?.array);
    const g=m.geometry, full=old.geometry;
    if (m.name!=='branches') {
      assert.deepEqual(g.index.array,full.index.array);
      for (const [name,v] of Object.entries(g.attributes))
        assert.deepEqual(v.array,full.attributes[name].array);
      continue;
    }
    assert(g.index.count>0 && g.index.count<full.index.count);
    assert(g.index.array.every(v=>v<g.attributes.position.count));
    const a=g.attributes.position,b=full.attributes.position;
    let j=0;
    for (let k=0;k<a.count;k++,j++) {
      while (j<b.count && (b.getX(j)!==a.getX(k) || b.getY(j)!==a.getY(k) || b.getZ(j)!==a.getZ(k))) j++;
      assert(j<b.count);
      for (const [name,v] of Object.entries(g.attributes))
        for (let c=0;c<v.itemSize;c++) assert.equal(v.getComponent(k,c),full.attributes[name].getComponent(j,c));
    }
  }
});
