// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {useMeadow} from './meadow.mjs';

const standard=()=>new T.MeshStandardMaterial({vertexColors:true});
function prepare(source,receiver=source) {
  const {vertexShader,fragmentShader}=T.ShaderLib.standard;
  const shader={vertexShader,fragmentShader,uniforms:{}};
  source.onBeforeCompile.call(receiver,shader,T);
  return shader;
}

test('the meadow modulates standard RGB in world coordinates without a texture',()=>{
  const m=standard(), undo=useMeadow(m);
  const {vertexShader:v,fragmentShader:f,uniforms}=prepare(m);
  assert.deepEqual(uniforms,{osageMeadowSeed:{value:0}});
  assert(v.includes('attribute float osageMeadow;'));
  assert(v.includes('(modelMatrix * vec4(transformed, 1.0)).xz, osageMeadow'));
  assert.equal(v.split('#include <project_vertex>').length,2);
  assert(f.includes('#include <color_fragment>\n diffuseColor.rgb *= osageMeadowGain(osageMeadowPoint);'));
  assert(f.indexOf('dFdy(point.xy)')<f.indexOf('if (point.z <= 0.0)'));
  assert(f.includes('length(a + crossAxis) + length(a - crossAxis)'));
  for(const pitch of ['0.592','1.6','13.2','22.0'])assert(f.includes(', '+pitch+', footprint,'));
  assert.equal(f.match(/\btexture\w*\(/g)?.length,T.ShaderLib.standard.fragmentShader.match(/\btexture\w*\(/g)?.length);
  assert.equal(m.map,null);
  undo();
});

test('lighting copies share the hook and program, different seeds stay independent',()=>{
  const m=standard(),receivers=[];
  m.onBeforeCompile=function(shader,renderer){
    receivers.push(this);
    assert.equal(renderer,T);
    shader.uniforms.previous={value:31};
  };
  m.customProgramCacheKey=()=>'owner';
  const before=m.onBeforeCompile, key=m.customProgramCacheKey;
  let releases=0;
  m.addEventListener('dispose',()=>releases++);
  const first=useMeadow(m,{seed:127});
  const name=m.customProgramCacheKey(),copy=m.clone();
  assert(name.startsWith('owner-'));
  const clone=prepare(m,copy);
  assert.equal(clone.uniforms.previous.value,31);
  assert.equal(clone.uniforms.osageMeadowSeed.value,127);
  assert.equal(receivers[0],copy);
  copy.dispose();
  first();
  assert.equal(releases,0);
  assert.equal(m.onBeforeCompile,before);
  assert.equal(m.customProgramCacheKey,key);

  for(const seed of [0xffffffff,0]) {
    const undo=useMeadow(m,{seed});
    assert.equal(m.customProgramCacheKey(),name);
    assert.equal(prepare(m).uniforms.osageMeadowSeed.value,seed);
    assert.equal(prepare(m).fragmentShader,clone.fragmentShader);
    if(!seed)m.dispose();
    undo();
    undo();
    assert.equal(releases,seed?1:2);
    assert.equal(m.onBeforeCompile,before);
    assert.equal(m.customProgramCacheKey,key);
  }
});

test('light meadow specialises the same material to two field evaluations',()=>{
  const m=standard(), base=m.customProgramCacheKey();
  const read=(options)=>{
    const undo=useMeadow(m,options);
    const key=m.customProgramCacheKey(),shader=prepare(m),copy=m.clone();
    assert.deepEqual(prepare(m,copy),shader);
    copy.dispose();
    undo();
    assert.equal(m.customProgramCacheKey(),base);
    return {key,...shader};
  };
  const full=read({seed:127}),light=read({seed:127,quality:'light'});
  assert.deepEqual(read({seed:127,quality:'full'}),full);
  assert.notEqual(full.key,light.key);
  assert.equal(read({seed:1,quality:'light'}).key,light.key);
  assert.deepEqual(light.uniforms,full.uniforms);
  assert.equal(light.vertexShader,full.vertexShader);
  const count=shader=>shader.fragmentShader.match(/\bosageMeadowField\(/g).length-1;
  assert.equal(count(full),4);
  assert.equal(count(light),2);
  const f=light.fragmentShader;
  assert(!f.includes('0.592'));
  assert(f.includes('distant ? rotated : point.xy, distant ? 13.2 : 1.6'));
  assert(f.includes('footprint, distant ? 4u : 1u'));
  assert(f.includes('smoothstep(0.8, 1.0, footprint)'));
  assert.equal(f.match(/\btexture\w*\(/g)?.length,full.fragmentShader.match(/\btexture\w*\(/g)?.length);
});

test('unsupported inputs fail before installing a second hook',()=>{
  for(const m of [null,new T.MeshBasicMaterial(),new T.MeshPhysicalMaterial({transmission:.5}),
    ...['alphaToCoverage','alphaHash','transparent','alphaTest'].map(k=>Object.assign(standard(),{[k]:1}))])
    assert.throws(()=>useMeadow(m),TypeError);
  const m=standard();
  for(const seed of [-1,.5,Infinity,NaN,null,'127',2**32])
    assert.throws(()=>useMeadow(m,{seed}),RangeError);
  for(const quality of [true,'',null,'low',2])
    assert.throws(()=>useMeadow(m,{quality}),RangeError);
  const undo=useMeadow(m);
  assert.throws(()=>useMeadow(m),TypeError);
  for(const token of ['vertexShader','fragmentShader'])
    assert.throws(()=>m.onBeforeCompile({...T.ShaderLib.standard,[token]:''}),/Unsupported meadow/);
  undo();
});

// Independent scalar oracle for the four lanes of the WebGL2 field.
// The S6 image oracle covers shader execution and driver rounding.
const blend=(a,b,t)=>a+(b-a)*t;
const cubic=t=>t*t*(3-2*t);
const fade=(span,pitch)=>1-cubic(Math.min(1,Math.max(0,(span/pitch-.125)/.375)));
function field(x,z,key) {
  function corner(i,j) {
    let n=(Math.imul(i,0x9e3779b1)+Math.imul(j,0x85ebca77))^key;
    n=Math.imul(n^(n>>>16),0x7feb352d);
    n=Math.imul(n^(n>>>15),0x846ca68b);
    return (n>>>16)/32767.5-1;
  }
  const i=Math.floor(x),j=Math.floor(z);
  const at=row=>blend(corner(i,row),corner(i+1,row),cubic(x-i));
  return blend(at(j),at(j+1),cubic(z-j));
}
function gain(x,z,seed,span,mask=1,quality='full') {
  const u=(15*x-8*z)/17,v=(8*x+15*z)/17;
  const octave=(i,size)=>field((i%2?x:u)/size,(i%2?z:v)/size,seed^i)*fade(span,size);
  const light=.20*octave(1,1.6)+(quality==='full' ? .11*octave(2,.592) : 0);
  const patch=quality==='full'?1:quality==='fixed'?0:cubic(Math.min(1,Math.max(0,(span-.8)/.2)));
  const warmth=.7*octave(3,22)+.3*octave(4,13.2)*patch;
  return [.23,.05,-.10].map(k=>1+mask*(light+k*warmth));
}

test('major-axis filtering preserves broad colour while fading unresolved clumps',()=>{
  for(const size of [.592,1.6,13.2,22]){
    assert.equal(fade(size/8,size),1);
    assert.equal(fade(size/2,size),0);
    assert(Math.abs(fade(size*5/16,size)-.5)<1e-14);
  }
  const major=(a,b,c,d)=>(Math.hypot(a+d,b-c)+Math.hypot(a-d,b+c))/2;
  for(const angle of [0,.5,1.4,Math.PI]){
    const x=Math.cos(angle),z=Math.sin(angle);
    for(const ratio of [1,16]){
      const span=major(x,z,-z/ratio,x/ratio);
      assert(Math.abs(span-1)<1e-12);
      assert.equal(fade(span,.592),0);
      assert.equal(fade(span,1.6),0);
      assert.equal(fade(span,13.2),1);
    }
  }
  assert(Math.abs(major(.6,.8,0,0)-1)<1e-12);
  assert(Math.abs(major(1,0,1,0)-Math.SQRT2)<1e-12);
  // A geometric-mean proxy still retains both unresolved octaves here.
  const earlier=Math.sqrt(1/16);
  assert(fade(earlier,1.6)>.95 && fade(earlier,.592)>0);
});

test('reassigning the faded clump recovers the full distant colour within a two-field budget',t=>{
  for(const seed of [0,127,0xffffffff]){
    const count=128**2;
    for(const span of [.01,.8,.9,1,3.5,6.6,11]){
      let light=0,fixed=0;
      for(let i=0;i<count;i++){
        const x=(i%128-64)*3.71,z=(Math.floor(i/128)-64)*4.13;
        const rgb=gain(x,z,seed,span);
        const error=quality=>gain(x,z,seed,span,1,quality).reduce((s,c,k)=>s+(c-rgb[k])**2,0);
        light+=error('light');
        fixed+=error('fixed');
      }
      const rms=Math.sqrt(light/(3*count)),reference=Math.sqrt(fixed/(3*count));
      t.diagnostic('seed '+seed+' span '+span+' gain RMS fixed '+reference.toFixed(5)+' light '+rms.toFixed(5));
      assert(rms<=reference && rms<.06);
      if(span<=.8)assert.equal(light,fixed);
      if(span===.9)assert(Math.abs(2*rms-reference)<1e-12);
      if(span===1)assert(reference>.01);
      if(span>=1)assert.equal(light,0);
      assert.deepEqual(gain(-3,4,seed,span,0,'light'),[1,1,1]);
    }
    for(const span of [.8,1]){
      const a=gain(-4,7,seed,span-1e-6,1,'light'),b=gain(-4,7,seed,span+1e-6,1,'light');
      assert(a.every((v,k)=>Math.abs(v-b[k])<1e-10));
    }
  }
});

test('bounded and continuous meadow signal across negative coordinates and mask cuts',t=>{
  for(const seed of [0,127,0xffffffff]){
    let sum=0,square=0,colour=0;
    const count=128**2;
    for(let i=0;i<count;i++){
      const x=(i%128-64)*3.71,z=(Math.floor(i/128)-64)*4.13;
      const rgb=gain(x,z,seed,.01), broad=gain(x,z,seed,1);
      assert(rgb.every(v=>v>0 && v<1.6));
      sum+=rgb[1];square+=rgb[1]**2;colour+=(broad[0]-broad[2])**2;
    }
    const mean=sum/count,sd=Math.sqrt(square/count-mean**2),chroma=Math.sqrt(colour/count);
    assert(Math.abs(mean-1)<.03 && sd>.05 && sd<.16 && chroma>.03);
    t.diagnostic('seed '+seed+' green mean '+mean.toFixed(5)+' SD '+sd.toFixed(5)+' broad red-blue RMS '+chroma.toFixed(5));
    const neutral=[1,1,1];
    assert.deepEqual(gain(-3,4,seed,.01,0),neutral);
    assert.deepEqual(gain(-3,4,seed,11),neutral);
    const full=gain(-3,4,seed,.01);
    assert.deepEqual(full,gain(-3,4,seed,.01));
    assert.notDeepEqual(full,gain(-3,4,(seed+1)>>>0,.01));
    const half=gain(-3,4,seed,.01,.5);
    assert(half.every((v,k)=>Math.abs(v-(1+full[k])/2)<1e-14));
    for(const x of [-22,-1.6,0,1.6,22]){
      const a=gain(x-1e-6,-3.3,seed,.01),b=gain(x+1e-6,-3.3,seed,.01);
      assert(a.every((v,k)=>Math.abs(v-b[k])<1e-5));
    }
  }
});

test('masked daylight layers preserve one another in all installation orders and release once',async()=>{
  const [{useSkyFog},{useSkyGloss},{usePaintGrain}]=await Promise.all([
    import('../../osage-hologram/web/sky-fog.mjs'),
    import('../../osage-hologram/web/sky-gloss.mjs'),
    import('./paint-grain.mjs'),
  ]);
  const sky=new T.Color(0xd7e9ff),ground=new T.Color(0xa39e92);
  for(const trio of ['mfg','mgf','fmg','fgm','gmf','gfm'])for(let i=0;i<4;i++){
    const order=trio.slice(0,i)+'p'+trio.slice(i);
    const m=standard(), before=prepare(m),name=m.customProgramCacheKey();
    const shelter={halfWidth:3.8,centres:[new T.Vector3(0,5,0),new T.Vector3(0,5,10)]};
    if(i===2)shelter.quality='light';
    const hooks={
      m:()=>useMeadow(m,{seed:127,quality:i?'light':'full'}),
      f:()=>useSkyFog(m,{horizon:ground,zenith:sky,contrastReference:i ? .09 : 1}),
      g:()=>useSkyGloss(m,{sky,ground,intensity:1,masked:true,shelter:i?shelter:undefined}),
      p:()=>usePaintGrain(m,{seed:581,masked:true}),
    };
    const undo=Array.from(order,id=>hooks[id]());
    const copy=m.clone();
    const source=prepare(m);
    assert.deepEqual(prepare(m,copy),source);
    for(const release of undo.slice(0,-1))assert.throws(release,/outer material hook/);
    assert.deepEqual(prepare(m),source);
    assert.notEqual(m.customProgramCacheKey(),name);
    assert.equal(source.uniforms.osageMeadowSeed.value,127);
    assert.equal(source.uniforms.osageFogHorizon.value,ground);
    assert.deepEqual(source.uniforms.osageGlossSky.value,sky);
    assert(source.fragmentShader.includes('osageMeadowGain(osageMeadowPoint)'));
    assert.equal(source.uniforms.osagePaintSeed.value,581);
    assert.equal(source.vertexShader.split('attribute float osageSkyGloss;').length,2);
    assert(source.fragmentShader.includes(i?'osageGlossSky * visible':'radiance += mix( osageGlossGround'));
    assert(source.fragmentShader.includes('mix(osageFogHorizon, osageFogZenith'));
    copy.dispose();
    let released=0;
    m.addEventListener('dispose',()=>released++);
    m.dispose();
    for(const release of undo.reverse())release();
    assert.equal(released,1);
    assert.equal(m.customProgramCacheKey(),name);
    assert.deepEqual(prepare(m),before);
  }
});
