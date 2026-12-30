// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {treeDNA, skeleton, stemBounds, treeSchema} from './habit.mjs';
import {defaultGrowth} from './growth.mjs';
import {defaultBloom, seasons} from './bloom.mjs';
import {inSeason, projectionSeasons} from './life.mjs';
import {seasonalGreen} from './flowers.mjs';
import {treeGeometry, treeLevel, treeLOD, treeTransition} from './tree.mjs';

const traits={maturity:.47,asymmetry:.8,bearing:.15,vigour:.62};
const life={...traits,season:'spring',habit:'deciduous',autumn:'#a84526'};
const growth={...defaultGrowth('birch'),height:7,branches:5};
const seed=1253;
const blade=m=>m.getObjectByName('foliage');

test('one complete calendar per tree, with older schemas unaffected',()=>{
  const dna=treeDNA('birch',{growth,life});
  assert(Object.isFrozen(dna.life) && dna.life!==life);
  assert.equal(treeSchema(dna),'osage.tree/6');
  assert.equal(treeSchema({growth}),'osage.tree/3');
  assert.throws(()=>treeDNA('birch',{life}));
  for (const patch of [{maturity:NaN},{bearing:-1},{vigour:1.1},{age:3},{season:'fall'},
    {habit:'bare'},{autumn:'#xxx'},{asymmetry:undefined}])
    assert.throws(()=>treeDNA('birch',{growth,life:{...life,...patch}}));
  assert.throws(()=>treeDNA('birch',{growth,life,bloom:defaultBloom}));
  assert.throws(()=>treeDNA('palm',{life}));
  const cherry=treeDNA('birch',{growth,bloom:defaultBloom,life:traits});
  assert.deepEqual(projectionSeasons(cherry),seasons);
  assert.equal(inSeason(cherry,'winter').bloom.season,'winter');
  assert.equal(cherry.bloom.season,'spring');
  assert.throws(()=>inSeason(cherry,'fall'));
});

test('an age and sector edit changes wood while preserving addresses, support and height in all habits',()=>{
  for (const name of ['oak','beech','birch','willow','fir','palm','fan','fern']) {
    const d=treeDNA(name,['palm','fan','fern'].includes(name) ? {} : {growth:defaultGrowth(name)});
    const build=maturity=>skeleton(name,seed,{...d,life:{...life,habit:'evergreen',maturity}});
    const a=build(0), b=build(1);
    assert(b.stem.radii[0]>a.stem.radii[0]);
    assert.equal(b.axes.length,a.axes.length);
    const parents=new Map([['',b.stem]]);
    let top=0;
    for (const [i,axis] of b.axes.entries()) {
      assert.equal(axis.path,a.axes[i].path);
      assert.equal(axis.seed,a.axes[i].seed);
      assert.equal(axis.count,a.axes[i].count);
      const parent=parents.get(axis.path.slice(0,axis.path.lastIndexOf('/')));
      assert.equal(axis.points[0],parent.points[axis.knot]);
      parents.set(axis.path,axis);
      for (const p of axis.points) top=Math.max(top,p.y);
    }
    assert(Math.abs(top-d.growth.height)<1e-8);
    assert(Math.max(...b.stem.radii)*2*Math.PI<=stemBounds(name,seed,b.dna).circumference);
    assert(a.axes.at(-1).points.at(-1).distanceTo(b.axes.at(-1).points.at(-1))>1e-6);
    assert.deepEqual(projectionSeasons(b.dna),[null]);
    assert.equal(new Set(seasons.map(s=>seasonalGreen(inSeason(b.dna,s)).getHex())).size,4);
  }
});

test('leaf fall changes the blade set without altering wood or inventing flowers',()=>{
  const dna=treeDNA('birch',{growth,life});
  const models=seasons.map(s=>treeGeometry('birch',seed,inSeason(dna,s)));
  const [spring,summer,autumn,winter]=models.map(m=>blade(m).count);
  assert(summer>spring && spring>autumn && autumn>winter && winter===0);
  for (const m of models) {
    assert(!m.getObjectByName('flowers'));
    for (const name of ['trunk','branches']) assert.deepEqual(
      m.getObjectByName(name).geometry.attributes.position.array,
      models[0].getObjectByName(name).geometry.attributes.position.array);
  }
  const band={distance:10,share:.12,minRadius:.03};
  const lod=treeLOD('birch',seed,[band],[],0,'two-triangle',dna);
  const level=treeLevel('birch',seed,band,[],0,'two-triangle',dna);
  assert.deepEqual(blade(lod.levels[1].object).instanceMatrix.array,blade(level).instanceMatrix.array);
  const transition=treeTransition('birch',seed,[band],[],0,4,inSeason(dna,'winter'));
  for (const d of [0,9.5,10]) {
    transition.setDistance(d);
    assert(transition.group.children.every(m=>!m.isInstancedMesh || !m.count));
  }
});
