// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {useSkyGloss} from '../../osage-hologram/web/sky-gloss.mjs';
import {usePaintGrain} from './paint-grain.mjs';

const standard = () => new T.MeshStandardMaterial({roughness:.48,vertexColors:true});
function shader() {
  const {vertexShader,fragmentShader} = T.ShaderLib.standard;
  return {vertexShader,fragmentShader,uniforms:{}};
}
function prepare(material, copy=material) {
  const result = shader();
  material.onBeforeCompile.call(copy,result,T);
  return result;
}

test('the volume is in metres after instance placement and both derivatives precede the branch', () => {
  const m = standard(), undo = usePaintGrain(m);
  const {vertexShader:v,fragmentShader:f,uniforms} = prepare(m);
  assert.equal(v,shader().vertexShader);
  assert.deepEqual(uniforms,{osagePaintSeed:{value:0}});
  assert(!f.includes('vOsageSkyGloss'));
  assert(f.includes('cameraPosition - vViewPosition * mat3(viewMatrix)'));
  assert(f.includes('osagePaintFrame(world) / 0.032'));
  const start = f.indexOf('#include <normal_fragment_maps>'), branch = f.indexOf('if (gain > 0.0)');
  for (const token of ['dFdx(vViewPosition)','dFdy(vViewPosition)','smoothstep(0.004, 0.012, span)'])
    assert(start < f.indexOf(token) && f.indexOf(token) < branch);
  for (const token of ['(0.024 * gain) * tangentSlope','roughnessFactor += 0.06 * gain * grain.w'])
    assert(branch < f.indexOf(token) && f.indexOf(token) < f.indexOf('#include <lights_physical_fragment>'));
  assert.equal(f.match(/\btexture\w*\(/g)?.length,shader().fragmentShader.match(/\btexture\w*\(/g)?.length);
  undo();
});

test('both installation orders reuse a single scalar across paint grain and sky gloss', () => {
  for (const reversed of [false,true]) for (const masked of [true,false]) {
    const m = standard(), name = m.customProgramCacheKey(), sky = new T.Color(.5,.8,1);
    let count = 0;
    m.addEventListener('dispose',()=>count++);
    const shelter = masked ? {halfWidth:3.8,centres:[new T.Vector3(0,5,0),new T.Vector3(1,5,0)]} : undefined;
    const hooks = [
      ()=>useSkyGloss(m,{sky,ground:sky,intensity:1,masked,shelter}),
      ()=>usePaintGrain(m,{seed:127,masked:true}),
    ];
    const [inner,outer] = (reversed?hooks.reverse():hooks).map(fn=>fn());
    const copy = m.clone(), source = prepare(m);
    assert.deepEqual(prepare(m,copy),source);
    assert.equal(source.vertexShader.split('attribute float osageSkyGloss;').length,2);
    assert.equal(source.vertexShader.split('vOsageSkyGloss = osageSkyGloss;').length,2);
    for (const part of [source.vertexShader,source.fragmentShader])
      assert.equal(part.split('varying float vOsageSkyGloss;').length,2);
    assert(source.fragmentShader.includes('* clamp(vOsageSkyGloss, 0.0, 1.0)'));
    assert.equal(source.uniforms.osagePaintSeed.value,127);
    assert(source.uniforms.osageGlossSky);
    assert.throws(inner,/outer material hook/);
    copy.dispose();
    if (reversed) m.dispose();
    outer(); inner(); inner();
    assert.equal(count,1);
    assert.equal(m.customProgramCacheKey(),name);
    assert.deepEqual(prepare(m),shader());
  }
});

test('source lifetime and program variants remain independent of seed', () => {
  const m = standard(), keys = new Set();
  const receivers = [];
  m.onBeforeCompile = function(shader,renderer) {
    receivers.push(this);
    assert.equal(renderer,T);
    shader.uniforms.previous = {value:7};
  };
  m.customProgramCacheKey = ()=>'owner';
  let count = 0;
  m.addEventListener('dispose',()=>count++);
  for (const masked of [true,false]) for (const seed of [0,127,0xffffffff]) {
    const undo = usePaintGrain(m,{seed,masked});
    const key = m.customProgramCacheKey();
    assert(key.startsWith('owner-'));
    keys.add(key);
    const copy = m.clone(), {uniforms} = prepare(m,copy);
    assert.equal(receivers.at(-1),copy);
    assert.equal(uniforms.previous.value,7);
    assert.equal(uniforms.osagePaintSeed.value,seed);
    copy.dispose();
    if (seed!==0) prepare(m);
    undo(); undo();
  }
  assert.equal(keys.size,2);
  assert.equal(count,4);
});

test('invalid inputs and incomplete masks fail before changing the shader', () => {
  for (const material of [null,new T.MeshBasicMaterial(),new T.MeshPhysicalMaterial(),
    ...['alphaToCoverage','alphaHash','transparent','alphaTest'].map(k=>Object.assign(standard(),{[k]:1}))])
    assert.throws(()=>usePaintGrain(material),TypeError);
  const m = standard(), version = m.version;
  for (const seed of [-1,.5,Infinity,NaN,null,'127',2**32])
    assert.throws(()=>usePaintGrain(m,{seed}),RangeError);
  assert.throws(()=>usePaintGrain(m,{masked:1}),TypeError);
  assert.equal(m.version,version);
  const undo = usePaintGrain(m,{masked:true});
  assert.throws(()=>usePaintGrain(m),TypeError);
  for (const bad of [{vertexShader:''},{fragmentShader:''},{uniforms:{osagePaintSeed:{value:31}}},
    {vertexShader:shader().vertexShader+'\nattribute float osageSkyGloss;'},
    {fragmentShader:shader().fragmentShader+'\nvarying float vOsageSkyGloss;'}]) {
    const value = {...shader(),...bad}, before = structuredClone(value);
    assert.throws(()=>m.onBeforeCompile(value),/paint grain shader/);
    assert.deepEqual(value,before);
  }
  undo();
});

// Independent scalar oracle. Sum each corner's contribution to the
// value and each partial, then compare to centred height probes.
function rotate(x,y,z) {
  const s = 2*(x+y+z)/3;
  return [s-x,s-y,s-z];
}
function sample(x,y,z,seed) {
  const p = rotate(x,y,z).map(q=>q/.032);
  const cell = p.map(Math.floor), t = p.map((q,i)=>q-cell[i]);
  const w = t.map(q=>q**3*(10+q*(6*q-15)));
  const dw = t.map(q=>30*q*q*(1-q)**2);
  const gradient = [0,0,0];
  let height = 0;
  for (let k=0;k<8;k++) {
    const [i,j,l] = cell.map((c,r)=>c+((k>>r)&1));
    let n = (Math.imul(i,0x9e3779b1)+Math.imul(j,0x85ebca77)+Math.imul(l,0xc2b2ae3d))^seed;
    n = Math.imul(n^(n>>>16),0x7feb352d);
    n = Math.imul(n^(n>>>15),0x846ca68b);
    const corner = (n>>>16)/32767.5-1;
    const q = w.map((v,r)=>(k>>r)&1?v:1-v);
    height += corner*q[0]*q[1]*q[2];
    for (let r=0;r<3;r++) {
      const sign = (k>>r)&1?1:-1;
      gradient[r] += sign*dw[r]*corner*q[(r+1)%3]*q[(r+2)%3];
    }
  }
  return {height:.000768*height, slope:rotate(...gradient).map(v=>.024*v), roughness:.48+.06*height};
}

test('the metric slope on three plane orientations agrees with dense centred probes', t => {
  const count = 1024;
  for (const seed of [0,127,0xffffffff]) {
    let squared = 0, fine = 0, pixel = 0;
    for (let i=0;i<count;i++) {
      const point = [i%32-16,Math.floor(i/32)-16,i%7-3].map(q=>q*.0271);
      const {slope,roughness} = sample(...point,seed);
      assert(roughness>=.42 && roughness<=.54);
      for (const axis of [i%3,(i+1)%3]) {
        const height = offset=>sample(...point.map((q,j)=>j===axis?q+offset:q),seed).height;
        const centred = span=>(height(span/2)-height(-span/2))/span;
        squared += slope[axis]**2;
        fine += (slope[axis]-centred(1e-6))**2;
        pixel += (centred(.004)-centred(1e-6))**2;
      }
    }
    const [rms,error,probes] = [squared,fine,pixel].map(v=>Math.sqrt(v/count));
    t.diagnostic('seed '+seed+' RMS slope '+rms+' dense error '+error+' pixel error '+probes);
    assert(rms>.015 && rms<.05);
    assert(error<1e-5 && error<probes*.5);
  }
});
