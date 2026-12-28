// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {finish,limestoneJoints} from './surface-recipes.mjs';
import {surfacePlane,surfaceTile} from './surface.mjs';
import {surfaceMaps,useSurfacePlane,usePairedChannels} from './surface-maps.mjs';
import {useMasonryColour} from './surface-masonry.mjs';
import {surfacePreview} from './surface-preview.mjs';
import {useMetricRelief,useLimestoneRelief,warmLimestoneRelief} from './surface-relief.mjs';
import {meanSlopeGain} from './check-surface-relief.mjs';

const recipe={version:1,room:127,material:'oak',surface:0};

test('mean sinusoidal slope matches numerical integration over a rotated pixel',()=>{
  assert.equal(meanSlopeGain(0,0),1);
  const n=512,tau=2*Math.PI,phase=.37;
  for(const [x,y] of [[.5,.25],[-.5,.25],[0,.175],[.109,.109],[1.25,-.2]]){
    let sum=0;
    for(let i=0;i<n;i++)for(let j=0;j<n;j++){
      const u=(i+.5)/n-.5,v=(j+.5)/n-.5;
      sum+=Math.cos(tau*(u*x+v*y)+phase);
    }
    assert(Math.abs(sum/(n*n)-Math.cos(phase)*meanSlopeGain(x,y))<2e-6);
  }
});

function program(m) {
  const shader={...T.ShaderLib.standard,uniforms:{}};
  m.onBeforeCompile(shader);
  return shader;
}

const stone={...recipe,material:'limestone',version:2};

test('course relief requires a valid filtered stone and releases the shared metric hook',()=>{
  const m=new T.MeshStandardMaterial({bumpScale:.37});
  const key=m.customProgramCacheKey=()=>'-original', prior=m.onBeforeCompile;
  for(const input of [null,recipe,{...stone,version:1},{...stone,material:'oak'},
    {...stone,room:-1},{...stone,surface:1.5}])
    assert.throws(()=>useLimestoneRelief(m,input),RangeError);
  const basic=new T.MeshBasicMaterial();
  assert.throws(()=>useLimestoneRelief(basic,stone),TypeError);
  basic.dispose();
  assert.throws(()=>useLimestoneRelief(m,stone,'bad'),RangeError);
  assert.throws(()=>useLimestoneRelief(m,stone,'native',{specialize:'false'}),TypeError);
  m.defines.OSAGE_COURSE_PLAIN=0;
  const before=m.onBeforeRender,version=m.version;
  assert.throws(()=>useLimestoneRelief(m,stone,'native',{specialize:true}),/OSAGE_COURSE_PLAIN/);
  assert.equal(m.defines.OSAGE_COURSE_PLAIN,0);
  assert.equal(m.onBeforeRender,before);
  assert.equal(m.version,version);
  assert.equal(m.bumpScale,.37);
  delete m.defines.OSAGE_COURSE_PLAIN;
  assert.equal(m.onBeforeCompile,prior);
  assert.equal(m.customProgramCacheKey,key);
  const keys=new Set();
  for(const filter of ['native','paired']){
    const reset=useLimestoneRelief(m,stone,filter);
    assert.equal(m.onBeforeRender,before);
    assert.equal(m.defines.OSAGE_COURSE_PLAIN,undefined);
    keys.add(m.customProgramCacheKey());
    assert.equal(m.bumpScale,finish(stone).reliefMetres);
    assert.throws(()=>useMetricRelief(m,.1),TypeError);
    assert.throws(()=>useLimestoneRelief(m,stone),TypeError);
    const other=new T.MeshStandardMaterial(), second={...stone,room:4021};
    other.customProgramCacheKey=key;
    const undo=useLimestoneRelief(other,second,filter);
    assert.equal(other.customProgramCacheKey(),m.customProgramCacheKey());
    assert.notEqual(program(other).uniforms.osageCourse.value[0],program(m).uniforms.osageCourse.value[0]);
    undo();
    other.dispose();
    reset();
    const restore=useMetricRelief(m,.012,filter);
    reset();
    assert.equal(m.bumpScale,.012);
    assert.throws(()=>useLimestoneRelief(m,stone),TypeError);
    assert(!program(m).uniforms.osageCourse);
    keys.add(m.customProgramCacheKey());
    restore();
    assert.equal(m.onBeforeCompile,prior);
    assert.equal(m.customProgramCacheKey,key);
    assert.equal(m.bumpScale,.37);
  }
  assert.equal(keys.size,4);
  m.onBeforeCompile=shader=>{shader.fragmentShader='void main(){}';};
  const undo=useLimestoneRelief(m,stone);
  assert.throws(()=>program(m),/Unsupported/);
  undo();
  m.dispose();
});

for(const filter of ['native','paired'])test(filter+' course weights follow each lighting variant and its actual mip floor',()=>{
  const m=new T.MeshStandardMaterial(), colour=useSurfacePlane(m,stone,true);
  const restore=useLimestoneRelief(m,stone,filter), detach=usePairedChannels(m);
  const masonry=useMasonryColour(m,stone);
  const variant=m.clone();
  variant.onBeforeCompile=m.onBeforeCompile;
  const source=program(m).uniforms.osageCourse;
  const maps=surfaceMaps(surfacePlane(stone,64,true));
  variant.map=variant.roughnessMap=variant.bumpMap=maps.map;
  const {uniforms,fragmentShader}=program(variant), course=uniforms.osageCourse;
  assert.deepEqual(uniforms.osageEnds.value,limestoneJoints(stone).words);
  assert(uniforms.osageBlue && uniforms.osageGreen && fragmentShader.includes('osageTile.ba'));
  assert.equal(uniforms.osageStoneKey.value,finish(stone).key);
  assert(fragmentShader.includes('osageStoneDelta(vMapUv)'));
  assert.equal(fragmentShader.match(/vec3 osageProbes\(/g).length,1);
  assert.equal(fragmentShader.match(/textureGrad\(bumpMap/g)?.length??0,filter==='native'?4:0);
  assert.equal(fragmentShader.match(/textureLod\(bumpMap/g)?.length??0,filter==='paired'?8:0);
  assert(fragmentShader.includes('#include <normal_fragment_maps>'));
  const e=3.8+finish(stone).wear, deficit=79*e+45*(e+1);
  // Integrate the missing height over the innermost 256² cell.
  let inner=0;
  for(let i=0;i<4096;i++){
    const d=4*(i+.5)/4096;
    inner+=((d<e?79:0)+45*Math.max(0,Math.min(1,(e+4-d)/6)))/4096;
  }
  const outer=deficit/4-inner;
  const off=[e,0,0,0,0,0], base=[e,1,deficit/16,0,0,0], next=[e,1,0,deficit/8,0,0];
  const fine=[e,.5,0,0,.5*(inner-outer),.5*outer];
  const half=(a,b)=>a.map((v,i)=>(v+b[i])/2);
  const check=(uniform,expected)=>{
    const weights=uniform.value;
    assert.equal(weights.length,expected.length);
    for(let i=0;i<weights.length;i++)assert(Math.abs(weights[i]-expected[i])<.025);
  };
  check(source,off);
  check(course,base);
  const selected=new T.Texture();
  variant.bumpMap=selected;
  for(const [width,floor,expected] of [[128,1,base],[128,.5,half(base,next)],[128,0,next],
    [256,.5,half(next,fine)],[256,0,fine],[512,1,fine],[512,.5,half(fine,off)],[512,0,off]]){
    selected.image={width,height:width};
    selected.userData.osageMipFloor=floor;
    check(course,expected);
    check(source,off);
  }
  m.bumpMap=maps.map;
  check(source,base);
  variant.bumpMap=null;
  check(course,off);
  variant.dispose();
  m.bumpMap=null;
  masonry();
  detach();
  restore();
  colour();
  assert.equal(program(m).fragmentShader,T.ShaderLib.standard.fragmentShader);
  selected.dispose();
  maps.dispose();
  m.dispose();
});

for(const filter of ['native','paired'])test(filter+' selects ordinary relief only when the course weight vanishes',()=>{
  const plain=new T.MeshStandardMaterial(), undo=useMetricRelief(plain,.022,filter);
  const ordinary=program(plain).fragmentShader;
  undo();
  plain.dispose();
  const tile=size=>new T.DataTexture(null,size,size);
  const base=tile(64),next=tile(128),fine=tile(256),full=tile(512);
  for(const initial of [full,base,null]){
    const m=new T.MeshStandardMaterial({bumpMap:initial});
    const args=Array.from({length:6},()=>({}));
    let selected=initial,calls=0,releases=0;
    const prior=m.onBeforeRender=function(...actual){
      assert.equal(this,m);
      assert.equal(actual.length,args.length);
      args.forEach((value,i)=>assert.equal(actual[i],value));
      this.bumpMap=selected;
      calls++;
    };
    m.defines.UNRELATED=17;
    m.addEventListener('dispose',()=>releases++);
    const reset=useLimestoneRelief(m,stone,filter,{specialize:true});
    const key=m.customProgramCacheKey(), cache=new Map();
    // On a cache hit r187 retains the last compiled uniform dictionary.
    let uniforms;
    function draw(map,floor,mode,weight){
      selected=map;
      if(map)map.userData.osageMipFloor=floor;
      const version=m.version,previous=m.defines.OSAGE_COURSE_PLAIN,before=calls;
      m.onBeforeRender(...args);
      assert.equal(calls,before+1);
      assert.equal(m.defines.OSAGE_COURSE_PLAIN,mode);
      assert.equal(m.version,version+Number(previous!==mode));
      assert.equal(m.customProgramCacheKey(),key);
      const id=JSON.stringify(m.defines);
      if(!cache.has(id)){
        const shader=program(m);
        uniforms=shader.uniforms;
        cache.set(id,shader.fragmentShader);
      }
      const src=cache.get(id);
      if(mode)assert.equal(src,ordinary);
      else assert(src.includes('osageCourse') && src.includes('osageEnds'));
      assert.deepEqual(uniforms.osageEnds.value,limestoneJoints(stone).words);
      assert(Math.abs(uniforms.osageCourse.value[1]-weight)<1e-6);
      assert.equal(releases,0);
    }
    const first=initial===base?0:initial===full?1:2;
    assert.equal(m.defines.OSAGE_COURSE_PLAIN,first);
    draw(initial,0,first,first?0:1);
    draw(full,0,1,0);
    draw(base,0,0,1);
    draw(full,0,1,0);
    draw(full,.5,0,.25);
    draw(full,1,0,.5);
    draw(fine,0,0,.5);
    draw(next,1,0,1);
    draw(null,0,2,0);
    draw(base,2,1,0);
    draw(base,1,1,0);
    draw(base,.999,0,.001);
    draw(base,0,0,1);
    draw(null,0,2,0);
    draw(full,0,1,0);
    assert.equal(cache.size,3);
    reset();
    assert.equal(m.onBeforeRender,prior);
    assert.deepEqual(m.defines,{STANDARD:'',UNRELATED:17});
    assert.equal(releases,1);
    m.dispose();
  }
  for(const map of [base,next,fine,full])map.dispose();
});

test('warm both programs per source with a single mapped tile and its actual floor',()=>{
  const renderer={getRenderTarget:()=>null};
  const rows=[0,.5].map((floor,i)=>{
    const data=new Uint8Array(512*512*2), map=new T.DataTexture(data,512,512,T.RGFormat);
    map.userData.osageMipFloor=floor;
    const m=new T.MeshStandardMaterial({bumpMap:map,roughnessMap:map});
    let seen=0;
    m.onBeforeRender=function(){assert.equal(this,m);seen++;};
    const reset=useLimestoneRelief(m,stone,i?'paired':'native',{specialize:true});
    const {version,onBeforeRender,onBeforeCompile}=m, key=m.customProgramCacheKey();
    return {m,draw(pass){
      for(let repeat=0;repeat<2;repeat++)m.onBeforeRender(renderer);
      assert.equal(seen,pass*2);
      assert.equal(m.version,version+pass);
      assert.equal(m.onBeforeRender,onBeforeRender);
      assert.equal(m.onBeforeCompile,onBeforeCompile);
      assert.equal(m.customProgramCacheKey(),key);
      assert.equal(m.bumpMap,map);
      assert.equal(m.roughnessMap,map);
      assert.equal(map.version,0);
      assert.equal(map.image.data,data);
      assert.equal(map.userData.osageMipFloor,floor);
      const current=program(m);
      assert.equal(current.fragmentShader.includes('osageCourse'),pass===i+1);
      assert.equal(current.uniforms.osageCourse.value[1],floor/2);
    },close(){
      m.onBeforeRender(renderer);
      assert.equal(m.version,version+2);
      assert(!data.some(Boolean));
      reset();m.dispose();map.dispose();
    }};
  });
  let count=0;
  warmLimestoneRelief(rows.map(row=>row.m),(...args)=>{
    assert.equal(args.length,0);
    count++;
    for(const row of rows)row.draw(count);
  });
  assert.equal(count,2);
  for(const row of rows)row.close();
});

test('warm-up requires the same renderer and targets on both passes, including a cached mirror',()=>{
  const map=new T.DataTexture(null,64,64), m=new T.MeshStandardMaterial({bumpMap:map});
  const reset=useLimestoneRelief(m,stone,'native',{specialize:true});
  let target,reads=0;
  const renderer={getRenderTarget(){reads++;return target;}}, mirror={};
  function prepare(second,other=renderer){
    let pass=0;
    warmLimestoneRelief([m],()=>{
      const first=pass++===0;
      for(target of first?[null,mirror,mirror]:second)m.onBeforeRender(first?renderer:other);
    });
    assert.equal(pass,2);
  }
  assert.throws(()=>prepare([null]));
  assert.throws(()=>prepare([null,{}]));
  assert.throws(()=>prepare([null,mirror],{...renderer}));
  assert.equal(m.defines.OSAGE_COURSE_PLAIN,0);
  prepare([mirror,null]);
  const last=reads;
  m.onBeforeRender(renderer);
  assert.equal(reads,last);
  reset();m.dispose();map.dispose();
});

test('warming rejects missing or changed bindings and always releases the forced selection',()=>{
  const renderer={getRenderTarget:()=>null};
  const map=new T.DataTexture(null,64,64), replacement=new T.DataTexture(null,64,64);
  const a=new T.MeshStandardMaterial({bumpMap:map}), b=a.clone(), other=a.clone();
  const install=m=>useLimestoneRelief(m,stone,'native',{specialize:true});
  const reset=install(a), detach=install(b), ordinary=useLimestoneRelief(other,stone);
  const clone=a.clone();
  clone.onBeforeCompile=a.onBeforeCompile;
  const draw=()=>a.onBeforeRender(renderer);
  const warm=callback=>warmLimestoneRelief([a],callback);
  const version=a.version;
  for(const entries of [[],[a,a],[a,clone],[a,other],null])
    assert.throws(()=>warmLimestoneRelief(entries,draw));
  assert.throws(()=>warm(null));
  assert.equal(a.version,version);
  a.bumpMap=null;
  assert.throws(()=>warm(draw));
  a.bumpMap=map;
  assert.throws(()=>warm(()=>{}));
  let passes=0;
  assert.throws(()=>warmLimestoneRelief([a,b],()=>{draw();if(++passes===1)b.onBeforeRender(renderer);}));
  assert.equal(passes,2);
  assert.throws(()=>warm(()=>{draw();warm(draw);}));
  assert.throws(()=>warm(async()=>{draw();throw Error('asynchronous load');}));
  for(const name of ['map','roughnessMap','bumpMap']){
    const before=a[name];
    assert.throws(()=>warm(()=>{draw();a[name]=replacement;}));
    a[name]=before;
  }
  assert.equal(a.defines.OSAGE_COURSE_PLAIN,0);
  assert.throws(()=>warm(()=>{draw();map.userData.osageMipFloor=1;}));
  assert.equal(a.defines.OSAGE_COURSE_PLAIN,1);
  delete map.userData.osageMipFloor;
  const failure=Error('loading draw');
  assert.throws(()=>warm(()=>{draw();a.bumpMap=null;throw failure;}),error=>error===failure);
  assert.equal(a.defines.OSAGE_COURSE_PLAIN,2);
  a.bumpMap=map;
  assert.throws(()=>warm(()=>{draw();a.dispose();}));
  warm(draw);
  assert.equal(a.defines.OSAGE_COURSE_PLAIN,0);
  assert.equal(b.defines.OSAGE_COURSE_PLAIN,0);
  assert.throws(()=>warm(()=>{draw();reset();}));
  assert.equal(a.defines.OSAGE_COURSE_PLAIN,undefined);
  clone.dispose();
  ordinary();detach();reset();
  for(const item of [a,b,other,map,replacement])item.dispose();
});

test('material copies without the course selector retain the general shader',()=>{
  const full=new T.DataTexture(null,512,512), small=new T.DataTexture(null,64,64);
  const source=new T.MeshStandardMaterial({bumpMap:full}), other=new T.MeshStandardMaterial({bumpMap:small});
  const reset=useLimestoneRelief(source,stone,'native',{specialize:true});
  assert.equal(source.defines.OSAGE_COURSE_PLAIN,1);
  const variant=source.clone();
  variant.onBeforeCompile=source.onBeforeCompile;
  const first=program(variant);
  assert(first.fragmentShader.includes('osageCourse'));
  assert.equal(first.uniforms.osageCourse.value[1],0);
  variant.copy(other);
  assert.equal(variant.defines.OSAGE_COURSE_PLAIN,undefined);
  assert.equal(first.uniforms.osageCourse.value[1],1);
  assert.equal(program(variant).fragmentShader,first.fragmentShader);
  assert(!program(source).fragmentShader.includes('osageCourse'));
  source.copy(other);
  assert.equal(source.defines.OSAGE_COURSE_PLAIN,undefined);
  const version=source.version;
  source.onBeforeRender();
  assert.equal(source.version,version+1);
  assert.equal(source.defines.OSAGE_COURSE_PLAIN,0);
  assert.equal(program(source).fragmentShader,first.fragmentShader);
  variant.dispose();
  reset();
  source.dispose();
  other.dispose();
  small.dispose();
  full.dispose();
});

test('a recycled material rereads the new room after releasing only compiled course programs',()=>{
  const map=new T.DataTexture(null,64,64), m=new T.MeshStandardMaterial({bumpMap:map});
  // r187 caches the programs per material, but uses the uniform dictionary
  // of the most recently compiled program when selecting a cached one.
  const cached=new Set();
  let uniforms,releases=0,freed=0;
  m.addEventListener('dispose',()=>{releases++;cached.clear();uniforms=undefined;});
  map.addEventListener('dispose',()=>{freed++;});
  function draw(){
    const key=m.customProgramCacheKey();
    if(!cached.has(key)){
      uniforms=program(m).uniforms;
      cached.add(key);
    }
    return uniforms.osageCourse?.value[0];
  }
  const unused=useLimestoneRelief(m,stone);
  unused();
  const indirect=useLimestoneRelief(m,stone);
  const variant=m.clone();
  variant.onBeforeCompile=m.onBeforeCompile;
  program(variant);
  variant.dispose();
  indirect();
  const ordinary=useMetricRelief(m,.1);
  draw();
  ordinary();
  assert.equal(releases,0);
  for(const [index,room] of [127,4021,22].entries()){
    const input={...stone,room}, reset=useLimestoneRelief(m,input);
    assert.equal(draw(),Math.fround(3.8+finish(input).wear));
    assert.deepEqual(uniforms.osageEnds.value,limestoneJoints(input).words);
    reset();
    reset();
    assert.equal(releases,index+1);
    assert.equal(freed,0);
    assert.equal(m.bumpMap,map);
    if(room===4021)draw();
  }
  const reset=useLimestoneRelief(m,stone);
  draw();
  m.dispose();
  reset();
  assert.equal(releases,4);
  assert.equal(freed,0);
  map.dispose();
});

test('the metric hook shares programs across heights and restores its predecessor',()=>{
  const material=new T.MeshStandardMaterial({bumpScale:.37});
  const marker={value:17};
  const prior=material.onBeforeCompile=function(shader) {
    assert.equal(this,material);
    shader.uniforms.marker=marker;
  };
  const key=material.customProgramCacheKey=()=>'-prior';
  const restore=useMetricRelief(material,.003);
  const compiled=program(material), name=material.customProgramCacheKey();
  assert.equal(compiled.uniforms.marker,marker);
  assert.notEqual(name,key());
  assert.equal(material.bumpScale,.003);
  assert.throws(()=>useMetricRelief(material,1),/unbound/);
  const other=new T.MeshStandardMaterial();
  other.customProgramCacheKey=key;
  const done=useMetricRelief(other,.012);
  assert.equal(name,other.customProgramCacheKey());
  done();
  const version=material.version;
  restore();
  restore();
  assert.equal(material.version,version+1);
  assert.equal(material.bumpScale,.37);
  assert.equal(material.onBeforeCompile,prior);
  assert.equal(material.customProgramCacheKey,key);
  assert.equal(program(material).fragmentShader,T.ShaderLib.standard.fragmentShader);
});

test('a material can return to native gradients without sharing the paired program',()=>{
  const m=new T.MeshStandardMaterial({bumpScale:.1});
  const original=m.customProgramCacheKey();
  assert.throws(()=>useMetricRelief(m,.02,'unknown'),/filter/);
  assert.equal(m.customProgramCacheKey(),original);
  const undo=useMetricRelief(m,.004,'paired');
  const key=m.customProgramCacheKey(), shader=program(m);
  assert.equal(shader.fragmentShader.match(/textureLod\(bumpMap/g).length,8);
  assert(!shader.fragmentShader.includes('textureGrad(bumpMap'));
  undo();
  assert.equal(m.customProgramCacheKey(),original);
  assert.equal(m.bumpScale,.1);
  const reset=useMetricRelief(m,.004);
  assert.notEqual(m.customProgramCacheKey(),key);
  assert(!program(m).fragmentShader.includes('textureLod(bumpMap'));
  reset();
  m.dispose();
});

for(const filter of ['native','paired'])test(filter+' preserves packed colour and the bump map in both hook orders',()=>{
  for(const first of [true,false]) {
    const m=new T.MeshStandardMaterial();
    const maps=surfaceMaps(surfacePlane(recipe,64,true),1,true);
    const installColour=()=>useSurfacePlane(m,recipe,true);
    const installRelief=()=>useMetricRelief(m,finish(recipe).reliefMetres,filter);
    const undo=(first?[installColour,installRelief]:[installRelief,installColour]).map(f=>f());
    m.map=m.roughnessMap=m.bumpMap=maps.map;
    const shader=program(m);
    assert(shader.uniforms.osageBlue);
    if(filter==='native')assert.equal(shader.fragmentShader.match(/textureGrad\(bumpMap/g).length,4);
    else assert.equal(shader.fragmentShader.match(/textureLod\(bumpMap/g).length,8);
    assert(shader.fragmentShader.includes('#include <normal_fragment_maps>'));
    assert.equal(m.bumpScale,.004);
    assert.equal(m.bumpMap,maps.map);
    m.map=m.bumpMap=m.roughnessMap=null;
    for(const fn of undo.reverse())fn();
    assert.equal(program(m).fragmentShader,T.ShaderLib.standard.fragmentShader);
    maps.dispose();
    m.dispose();
  }
});

test('reject invalid heights and incompatible shader overrides',()=>{
  const m=new T.MeshStandardMaterial();
  assert.throws(()=>useMetricRelief(new T.MeshBasicMaterial(),0),/standard/);
  for(const height of [-1,NaN,Infinity,'1',undefined])
    assert.throws(()=>useMetricRelief(m,height),/height/);
  m.onBeforeCompile=shader=>{shader.fragmentShader='void main(){}';};
  const restore=useMetricRelief(m,0);
  assert.throws(()=>program(m),/Unsupported/);
  restore();
  for(const material of ['limestone','oak','enamel']){
    const a=finish({...recipe,material}),b=finish({...recipe,material,room:22,surface:99});
    assert(a.reliefMetres>0 && a.reliefMetres===b.reliefMetres);
  }
});

test('packed channels share a pair of reads in every hook order and lighting variant',()=>{
  const maps=surfaceMaps(surfacePlane(recipe,64,true),4);
  for(const order of ['pch','phc','cph','chp','hpc','hcp']) {
    const m=new T.MeshStandardMaterial(), original=m.customProgramCacheKey();
    const hooks={
      p:()=>useSurfacePlane(m,recipe,true),
      c:()=>usePairedChannels(m),
      h:()=>useMetricRelief(m,.004,'paired'),
    };
    const undo=Array.from(order,k=>hooks[k]());
    const unbound=program(m).fragmentShader;
    assert(!unbound.includes('osageTile'));
    const variant=m.clone();
    variant.onBeforeCompile=m.onBeforeCompile;
    variant.map=variant.roughnessMap=variant.bumpMap=maps.map;
    const {fragmentShader:src,uniforms}=program(variant);
    assert(uniforms.osageBlue && uniforms.osageGreen);
    assert.equal(src.match(/vec3 osageProbes\(/g).length,1);
    assert.equal(src.match(/textureLod\(map,/g).length,2);
    assert.equal(src.match(/textureLod\(bumpMap,/g).length,8);
    assert(!src.includes('textureLod(roughnessMap'));
    assert(src.includes('osageTile.ba') && src.includes('osageTile.g'));
    assert(!src.includes('#include <roughnessmap_fragment>'));
    variant.dispose();
    for(const fn of undo.reverse())fn();
    assert.equal(m.customProgramCacheKey(),original);
    assert.equal(program(m).fragmentShader,T.ShaderLib.standard.fragmentShader);
    m.dispose();
  }
  maps.dispose();
});

test('separate procedural colour and roughness share offsets, retain both samplers and detach safely',()=>{
  const maps=surfaceMaps(surfaceTile(recipe,64),4);
  const m=new T.MeshStandardMaterial({map:maps.map,roughnessMap:maps.relief});
  const old=m.customProgramCacheKey(), restore=usePairedChannels(m);
  const key=m.customProgramCacheKey();
  assert.notEqual(key,old);
  assert.throws(()=>usePairedChannels(m),TypeError);
  const src=program(m).fragmentShader;
  assert.equal(src.match(/textureLod\(map,/g).length,2);
  assert.equal(src.match(/textureLod\(roughnessMap,/g).length,2);
  assert.equal(src.match(/osageUV[-+]pair.xy, pair.z/g).length,4);
  assert(src.includes('diffuseColor *= osageTile;'));
  assert(src.includes('#include <normal_fragment_maps>'));
  restore();
  const detach=usePairedChannels(m);
  restore();
  assert.equal(m.customProgramCacheKey(),key);
  detach();
  assert.equal(m.customProgramCacheKey(),old);
  m.dispose();
  maps.dispose();
});

test('paired channels reject incompatible materials and shader hooks',()=>{
  for(const m of [new T.MeshBasicMaterial(),new T.MeshStandardMaterial({transparent:true}),
    new T.MeshStandardMaterial({alphaTest:.5}),new T.MeshPhysicalMaterial({transmission:.1})]) {
    assert.throws(()=>usePairedChannels(m),TypeError);
    m.dispose();
  }
  const m=new T.MeshStandardMaterial({map:new T.Texture()});
  m.onBeforeCompile=shader=>{shader.fragmentShader='#include <map_fragment>';};
  const restore=usePairedChannels(m);
  assert.throws(()=>program(m),/Unsupported/);
  restore();
  m.map.dispose();
  m.dispose();
});

for(const detailed of [false,true])test('evict and restore the preview with paired channels, detailed='+detailed,()=>{
  const preview=surfacePreview([recipe]), maps=surfaceMaps(surfacePlane(recipe,64,detailed),4,detailed);
  const m=new T.MeshStandardMaterial();
  const undo=useSurfacePlane(m,recipe,detailed,preview);
  const detach=usePairedChannels(m);
  const first=program(m);
  assert(first.fragmentShader.includes('osagePreviewColour()'));
  assert(!first.fragmentShader.includes('osageTile'));
  m.map=maps.map;
  m.roughnessMap=m.bumpMap=maps.relief;
  const resident=program(m);
  assert.equal(resident.uniforms.osagePreviewMap,first.uniforms.osagePreviewMap);
  assert(!resident.fragmentShader.includes('osagePreviewColour()'));
  assert.equal(resident.fragmentShader.includes('osageTile.ba'),detailed);
  if(!detailed)assert(resident.fragmentShader.includes('texture2D(map, vMapUv).rg'));
  m.map=m.roughnessMap=m.bumpMap=null;
  const evicted=program(m);
  assert.equal(evicted.fragmentShader,first.fragmentShader);
  assert.equal(evicted.vertexShader,first.vertexShader);
  assert.equal(evicted.uniforms.osagePreviewMap,first.uniforms.osagePreviewMap);
  detach();
  undo();
  preview.dispose();
  maps.dispose();
  m.dispose();
});
