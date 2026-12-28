// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {sampleFilter} from './sample-filter.mjs';

const gap = [[.1,.1],[.2,.1],[.1,.2]];
const hit = [[.3,.3],[.8,.4],[.4,.8]];
const slope = [[-.4,.8],[.8,-.4],[.7,-.2]];

function fixture(triangles=[hit, gap, slope], padding=64) {
  // At z = 0, one world unit is one texel. The origin lies at (32,32).
  const camera = new T.PerspectiveCamera(90, 1, .1, 200);
  camera.position.z = 32;
  camera.updateMatrixWorld();
  const target = new T.WebGLRenderTarget(64,64);
  const scene = new T.Scene();
  const renderer = {isWebGLRenderer:true, capabilities:{precision:'highp'}, shadowMap:{enabled:true}};
  const source = new T.BufferGeometry();
  const vertices = [...triangles, ...Array(padding).fill(gap)].flat();
  source.setAttribute('position',new T.Float32BufferAttribute(vertices.flatMap(([x,y,z=0])=>[x,y,z]),3));
  source.setIndex(vertices.map((_,i)=>i));
  const mesh = new T.Mesh(source,new T.MeshStandardMaterial({side:T.DoubleSide}));
  scene.add(mesh);
  const filter = sampleFilter(source,[mesh,mesh]);
  const start = () => scene.onBeforeRender(renderer,scene,camera,target);
  const draw = (diagonal=true) => filter.draw(scene,target,()=>{
    start();
    return mesh.geometry;
  },diagonal);
  return {renderer,scene,source,mesh,camera,target,filter,draw,start};
}

function kept(g) {
  return Array.from(g.index.array.subarray(0,g.drawRange.count));
}

test('retains centre hits and edge contacts but removes thin diagonals in source order',()=>{
  const edge = [[.5,.5],[.55,.65],[.6,.6]];
  const near = [[.46,.46],[.47,.45],[.42,.49]];
  const {draw,mesh,source,filter} = fixture([gap,hit,slope,edge,near]);
  assert.deepEqual(kept(draw(false)),[3,4,5,6,7,8,9,10,11,12,13,14]);
  const g=draw();
  assert.deepEqual(kept(g),[3,4,5,9,10,11,12,13,14]);
  assert.equal(g.attributes.position,source.attributes.position);
  assert.equal(mesh.geometry,source);
  assert.deepEqual(g.index.updateRanges,[{start:0,count:9}]);
  filter.dispose();
});

test('matches scalar projected bounds with offset lenses, oblique depth and rotated geometry',()=>{
  let seed=127;
  const random=()=>((seed= Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  const triangles=Array.from({length:400},()=>{
    const x=random()*5-2.5,y=random()*5-2.5,z=random()*2-1;
    return Array.from({length:3},()=>[x+random()*.6,y+random()*.6,z+random()*.1]);
  });
  const {source,camera,mesh,draw,filter}=fixture(triangles,1600);
  const v=new T.Vector3(),m=new T.Matrix4(),p=source.attributes.position;
  for(const lens of [0,.9,-.9]){
    const projection=camera.projectionMatrix.elements;
    projection[8]=lens;
    projection[9]=-lens;
    projection[6]=3;
    mesh.rotation.y=lens;
    mesh.updateMatrixWorld();
    m.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(mesh.matrixWorld);
    for(const diagonal of [false,true]){
      const expected=[];
      for(let j=0;j<p.count;j+=3){
        const values=[0,1,2].map(k=>{
          const {x,y}=v.fromBufferAttribute(p,j+k).applyMatrix4(m);
          const a=(x+1)*32+.5,b=(y+1)*32+.5;
          return [a,b,a+b,a-b];
        });
        let possible=true;
        for(let i=0;i<(diagonal?4:2);i++){
          const q=values.map(row=>row[i]),margin=i<2?.08:.16;
          if(Math.ceil(Math.min(...q)-margin)>Math.floor(Math.max(...q)+margin))possible=false;
        }
        if(possible)expected.push(j,j+1,j+2);
      }
      const result=draw(diagonal);
      assert.notEqual(result,source);
      assert.deepEqual(kept(result),expected);
    }
  }
  filter.dispose();
});

test('reuses unchanged indices and restores a failed or unrelated draw',()=>{
  const {scene,target,source,mesh,camera,filter,start,draw}=fixture();
  const proxy=draw(), version=proxy.index.version;
  assert.equal(draw().index.version,version);
  camera.position.x=.01;
  camera.updateMatrixWorld();
  assert(draw().index.version>version);
  const previous=scene.onBeforeRender;
  assert.throws(()=>filter.draw(scene,target,()=>{
    start();
    assert.equal(mesh.geometry,proxy);
    throw Error('interrupted');
  }),/interrupted/);
  assert.equal(mesh.geometry,source);
  assert.equal(scene.onBeforeRender,previous);
  assert.equal(Object.hasOwn(scene,'onBeforeRender'),false);
  let releases=0;
  proxy.addEventListener('dispose',()=>releases++);
  source.addEventListener('dispose',()=>assert.fail('released source'));
  filter.dispose();
  filter.dispose();
  assert.equal(releases,1);
  assert.deepEqual(proxy.attributes,{});
  assert.equal(draw(),source);
});

test('one placement can overflow while another keeps its own cached result',()=>{
  const {scene,target,source,mesh,camera,renderer,start,filter}=fixture();
  filter.dispose();
  const other=new T.Mesh(source,mesh.material);
  scene.add(other);
  other.position.set(.35,.35,0);
  other.updateMatrixWorld();
  const pair=sampleFilter(source,[mesh,other]);
  let visits=0;
  const prior=scene.onBeforeRender=function(){
    assert.equal(this,scene);
    visits++;
  };
  let first;
  pair.draw(scene,target,()=>{
    scene.onBeforeRender(renderer,scene,camera,null);
    assert.equal(mesh.geometry,source);
    start();
    first=mesh.geometry;
    assert.notEqual(first,source);
    assert.equal(other.geometry,source);
  });
  const version=first.index.version;
  other.position.set(0,0,0);
  other.updateMatrixWorld();
  pair.draw(scene,target,()=>{
    start();
    assert.equal(mesh.geometry,first);
    assert.equal(first.index.version,version);
    assert.notEqual(other.geometry.index,first.index);
    assert.deepEqual(kept(other.geometry),kept(first));
  });
  assert.equal(visits,3);
  assert.equal(scene.onBeforeRender,prior);
  assert.equal(mesh.geometry,source);
  assert.equal(other.geometry,source);
  pair.dispose();
});

test('keeps the original for overflow, near or large placements and incompatible state',()=>{
  const full=fixture(Array(32).fill(hit),0);
  assert.equal(full.draw(),full.source);
  full.filter.dispose();
  const {target,camera,renderer,mesh,draw,source,filter}=fixture();
  function reject(object,key,value){
    const old=object[key];
    object[key]=value;
    assert.equal(draw(),source,key);
    object[key]=old;
  }
  reject(target,'samples',4);
  reject(target.viewport,'x',1);
  reject(renderer.shadowMap,'needsUpdate',true);
  reject(renderer.shadowMap,'autoUpdate',true);
  reject(renderer.capabilities,'precision','mediump');
  reject(camera.projectionMatrix.elements,3,.001);
  reject(mesh.material,'wireframe',true);
  reject(mesh.material,'displacementMap',new T.Texture());
  reject(mesh,'isInstancedMesh',true);
  reject(source.drawRange,'start',3);
  assert.notEqual(draw(),source);
  mesh.position.z=31;
  mesh.updateMatrixWorld();
  assert.equal(draw(),source);
  mesh.position.z=0;
  mesh.scale.setScalar(12);
  mesh.updateMatrixWorld();
  assert.equal(draw(),source);
  mesh.scale.setScalar(1);
  mesh.updateMatrixWorld();
  source.attributes.position.needsUpdate=true;
  assert.equal(draw(),source);
  filter.dispose();
});

test('spreads rebuilds over four steps and invalidates on dimensions or direction set',()=>{
  const {scene,source,mesh,camera,target,start,filter}=fixture();
  filter.dispose();
  const trees=Array.from({length:14},()=>new T.Mesh(source,mesh.material));
  scene.add(...trees);
  const moving=sampleFilter(source,trees,'motion');
  let previous=trees.map(()=>0);
  function updated(step,diagonal=true){
    camera.position.x=-step*.01;
    camera.updateMatrixWorld();
    const versions=moving.draw(scene,target,()=>{
      start();
      return trees.map(tree=>{
        assert.notEqual(tree.geometry,source);
        return tree.geometry.index.version;
      });
    },diagonal);
    assert(trees.every(tree=>tree.geometry===source));
    const changes=versions.filter((v,i)=>v!==previous[i]).length;
    previous=versions;
    return changes;
  }
  assert.equal(updated(0),14);
  assert.deepEqual(Array.from({length:13},(_,i)=>updated(i+1)),[14,4,4,3,3,4,4,3,3,4,4,3,3]);
  assert.equal(updated(13),0);
  assert.equal(updated(13,false),14);
  target.setSize(63,64);
  assert.equal(updated(13,false),14);
  moving.dispose();
});

test('each reused list contains the exact selection under translation, turns and lens changes',()=>{
  let seed=812;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const triangles=Array.from({length:180},()=>{
    const x=random()*5-2.5,y=random()*5-2.5,z=random()*2-1;
    return Array.from({length:3},()=>[x+random()*.8,y+random()*.8,z+random()*.1]);
  });
  const {scene,source,mesh,camera,target,start,filter,draw}=fixture(triangles,720);
  const methods=['fixed','motion'].map(mode=>sampleFilter(source,[mesh],mode));
  for(const diagonal of [false,true]){
    let hits=0,expanded=0,previous;
    for(let i=0;i<80;i++){
      camera.position.x=.006*(i<38?i:76-i);
      camera.position.y=.003*i;
      camera.rotation.y=i>62?.01:.00006*i;
      camera.projectionMatrix.elements[8]=i<52?.0001*i:-.03;
      camera.projectionMatrix.elements[6]=.3;
      camera.updateMatrixWorld();
      const exact=kept(draw(diagonal));
      assert(exact.length && exact.length<source.index.count);
      for(const method of methods){
        const g=method.draw(scene,target,()=>{start();return mesh.geometry;},diagonal);
        assert.notEqual(g,source);
        const indices=kept(g);
        const selected=new Set(exact);
        assert.deepEqual(indices.filter(j=>selected.has(j)),exact);
        if(method===methods[1]){
          if(previous===g.index.version)++hits;
          if(indices.length>exact.length)++expanded;
          previous=g.index.version;
        }
      }
    }
    assert(hits>0 && expanded>0);
  }
  for(const method of [filter,...methods])method.dispose();
});

test('a deferred retry after overflow always draws the full source',()=>{
  const {scene,source,mesh,camera,target,start,filter}=fixture();
  filter.dispose();
  const moving=sampleFilter(source,[mesh],'motion');
  function select(step){
    camera.position.x=-step;
    camera.position.y=-step;
    camera.updateMatrixWorld();
    return moving.draw(scene,target,()=>{start();return mesh.geometry;});
  }
  const proxy=select(0), version=proxy.index.version;
  for(const step of [.35,.36,.38,.42])assert.equal(select(step),source);
  assert.equal(proxy.index.version,version);
  assert.equal(select(0),proxy);
  assert.equal(proxy.index.version,version+1);
  moving.dispose();
});
