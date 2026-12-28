// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {surfaceTile,surfacePlane,surfaceColourRows} from './surface.mjs';
import {surfaceMaps,usePairedChannels,useSurfacePlane} from './surface-maps.mjs';
import {surfaceBytes} from './surface-budget.mjs';

const stone={version:1,room:127,material:'limestone'};
for(const [material,version] of [['limestone',1],['limestone',2],['oak',1],['enamel',1],['aggregate',1]]) {
  test(material+' v'+version+' preserves stored components through incremental and direct bakes',()=>{
    const recipe={...stone,material,version,room:230091,surface:701};
    const original=surfaceTile(recipe,512), rows=surfaceColourRows(recipe);
    const second=material==='oak'?1:2;
    for(const detailed of [false,true]) {
      const tile=surfacePlane(recipe,512,detailed), stride=detailed?4:2;
      const base=surfacePlane(recipe,64,detailed);
      assert.deepEqual(tile.levels.slice(3),base.levels);
      let parent=base.levels[0];
      for(const size of [128,256,512]) {
        const {levels}=surfacePlane(recipe,size,detailed,parent);
        assert.equal(levels.length,1);
        assert.deepEqual(levels[0],tile.levels.find(l=>l.size===size));
        parent=levels[0];
      }
      const last=original.levels.at(-1);
      assert.deepEqual(tile.levels.at(-1).mean,{
        size:1,colour:Array.from(last.colour),relief:Array.from(last.relief),
      });
      assert.equal(tile.levels.reduce((n,l)=>n+l.plane.byteLength,0),surfaceBytes(512,detailed,true));
      const [a,b,c]=rows[2-second];
      let max=0, sum=0, count=0;
      for(const [index,{size,plane}] of tile.levels.entries()) {
        const {colour,relief}=original.levels[index];
        assert.equal(plane.length,stride*size*size);
        for(let i=0;i<size*size;i++) {
          const p=i*stride, x=plane[p+stride-2], y=plane[p+stride-1];
          if(x!==colour[i*4] || y!==colour[i*4+second])assert.fail('Colour changed');
          if(detailed && (plane[p]!==relief[i*2] || plane[p+1]!==relief[i*2+1]))
            assert.fail('Relief changed');
          const diff=Math.abs(a*x+b*y+c-colour[i*4+3-second]);
          max=Math.max(max,diff);
          sum+=diff;
          count++;
        }
      }
      assert(max<=7 && sum/count<1);
      const maps=surfaceMaps(tile,4,detailed);
      assert.equal(maps.map.format,detailed?T.RGBAFormat:T.RGFormat);
      assert.equal(maps.map.image.data,tile.levels[0].plane);
      assert.equal(maps.map.mipmaps.length,10);
      assert.equal(maps.map.colorSpace,T.NoColorSpace);
      assert.equal(maps.relief,detailed?maps.map:null);
      maps.dispose();
    }
  });
}

test('switching recipes clears a compiled decoder once even when the program key is reused',()=>{
  for(const detailed of [false,true]){
    const source=new T.MeshStandardMaterial();
    let releases=0;
    source.addEventListener('dispose',()=>releases++);
    useSurfacePlane(source,stone,detailed)();
    assert.equal(releases,0);
    const compile=()=>{
      const shader={uniforms:{},fragmentShader:'#include <map_fragment>'};
      source.onBeforeCompile(shader);
      return shader.uniforms.osageGreen.value.toArray();
    };
    const oak=useSurfacePlane(source,{...stone,material:'oak'},detailed);
    const key=source.customProgramCacheKey();
    assert.deepEqual(compile(),[0,1,0]);
    compile();
    oak();
    oak();
    assert.equal(releases,1);
    const aggregate=useSurfacePlane(source,{...stone,material:'aggregate'},detailed);
    assert.equal(source.customProgramCacheKey(),key);
    assert.deepEqual(compile(),[1,0,0]);
    source.dispose();
    aggregate();
    assert.equal(releases,2);
  }
});

test('reject invalid pyramid sizes and mismatched layouts',()=>{
  const base=surfacePlane(stone,64,true);
  for(const [size,mode,parent] of [[63,true],[128,1],[128,false,base.levels[0]],
    [256,true,base.levels[0]],[64,true,base.levels[1]],[128,true,{size:64,plane:new Float32Array(64**2*4)}]])
    assert.throws(()=>surfacePlane(stone,size,mode,parent),RangeError);
  assert.throws(()=>surfaceMaps(base,1,false),RangeError);
});

test('plane shader shares programs across finishes but keeps uniforms and prior hooks',()=>{
  const names=[];
  for(const detailed of [false,true]) {
    const results=[];
    for(const material of ['oak','limestone']) {
      const m=new T.MeshStandardMaterial(), recipe={...stone,material};
      m.onBeforeCompile=shader=>{shader.uniforms.prior={value:7};};
      const compile=m.onBeforeCompile, key=m.customProgramCacheKey, original=key.call(m);
      const undo=useSurfacePlane(m,recipe,detailed);
      assert.throws(()=>useSurfacePlane(m,recipe,detailed),TypeError);
      assert.throws(()=>m.onBeforeCompile({fragmentShader:'',uniforms:{}}),/Unsupported/);
      const shader={fragmentShader:'#include <map_fragment>',uniforms:{}};
      m.onBeforeCompile(shader);
      assert.equal(shader.uniforms.prior.value,7);
      assert(shader.fragmentShader.includes(detailed?').ba':').rg'));
      assert(!shader.fragmentShader.includes('diffuseColor.a'));
      const [a,b,c]=surfaceColourRows(recipe)[0];
      assert.deepEqual(shader.uniforms.osageGreen.value.toArray(),[a,b,c/255]);
      const name=m.customProgramCacheKey();
      assert.notEqual(name,original);
      results.push(name);
      undo();
      undo();
      assert.equal(m.onBeforeCompile,compile);
      assert.equal(m.customProgramCacheKey,key);
      m.dispose();
    }
    assert.equal(results[0],results[1]);
    names.push(results[0]);
  }
  assert.notEqual(names[0],names[1]);
});

test('plane decoding requires an unbound opaque standard source',()=>{
  for(const option of ['transparent','alphaTest','alphaHash','alphaToCoverage','map','roughnessMap','bumpMap']) {
    const material=new T.MeshStandardMaterial();
    material[option]=true;
    assert.throws(()=>useSurfacePlane(material,stone,true),TypeError);
    material.dispose();
  }
  assert.throws(()=>useSurfacePlane(new T.MeshBasicMaterial(),stone,false),TypeError);
});

test('paired aggregate colour and roughness share the displaced footprint in either order',()=>{
  const recipe={...stone,material:'aggregate'}, options={varyAggregate:true};
  const maps=surfaceMaps(surfacePlane(recipe,64,true),4);
  for(const first of [true,false]){
    const m=new T.MeshStandardMaterial();
    assert.throws(()=>useSurfacePlane(m,recipe,true,{},options),TypeError);
    const hooks=[()=>useSurfacePlane(m,recipe,true,undefined,options),()=>usePairedChannels(m)];
    const undo=(first?hooks:hooks.reverse()).map(fn=>fn());
    m.map=m.roughnessMap=maps.map;
    const shader={fragmentShader:T.ShaderLib.standard.fragmentShader,uniforms:{}};
    m.onBeforeCompile(shader);
    const code=shader.fragmentShader;
    assert.equal(code.match(/osageProbes\(osageDx, osageDy,/g)?.length,1);
    assert.equal(code.match(/textureLod\(map,/g)?.length,2);
    assert(code.includes('roughnessFactor *= osageTile.g'));
    assert(!code.includes('textureGrad(map,'));
    m.map=m.roughnessMap=null;
    for(const detach of undo.reverse())detach();
    m.dispose();
  }
  maps.dispose();
});
