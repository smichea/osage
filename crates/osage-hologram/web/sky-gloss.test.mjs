// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {useSkyGloss} from './sky-gloss.mjs';

const lighting = () => ({
  sky: new T.Color(.25, .375, 1.5), ground: new T.Color(.0625, .25, .125), intensity: 2,
});
function standard() {
  const {vertexShader, fragmentShader} = T.ShaderLib.standard;
  return {vertexShader, fragmentShader, uniforms: {}};
}

test('standard shader adds only radiance, shares linear snapshots and restores earlier hooks', () => {
  const m = new T.MeshStandardMaterial(), receiver = m.clone();
  const renderer = {}, seen = [];
  m.onBeforeCompile = function(shader, r) {
    assert.equal(r, renderer);
    seen.push(this);
    shader.uniforms.previous = {value: 1};
  };
  const key = m.customProgramCacheKey, before = m.onBeforeCompile;
  const previous = key.call(m), version = m.version;
  const light = lighting(), remove = useSkyGloss(m, light);
  const name = m.customProgramCacheKey();
  assert(name.startsWith(previous) && name !== previous);
  assert.equal(m.version, version + 1);
  light.sky.setScalar(0);
  const first = standard(), other = standard();
  m.onBeforeCompile(first, renderer);
  m.onBeforeCompile.call(receiver, other, renderer);
  assert.deepEqual(seen, [m, receiver]);
  assert.equal(first.vertexShader, T.ShaderLib.standard.vertexShader);
  const {uniforms, fragmentShader: fragment} = first;
  assert.equal(uniforms.previous.value, 1);
  assert.equal(uniforms.osageGlossSky, other.uniforms.osageGlossSky);
  assert.deepEqual(uniforms.osageGlossSky.value.toArray(), [.5, .75, 3]);
  assert.deepEqual(uniforms.osageGlossGround.value.toArray(), [.125, .5, .25]);
  const extra = fragment.slice(fragment.indexOf('#if defined( RE_IndirectSpecular )'),
    fragment.indexOf('#include <lights_fragment_end>'));
  assert.match(extra, /!defined\( USE_ENVMAP \)/);
  assert.match(extra, /material\.roughness \* material\.roughness/);
  assert.match(extra, /viewMatrix\[ 1 \]\.xyz/);
  assert.match(extra, /radiance \+= mix\( osageGlossGround, osageGlossSky, sky \);/);
  assert.doesNotMatch(extra, /texture|irradiance|vOsageSkyGloss/i);
  remove.update({...lighting(), intensity: .5});
  assert.equal(other.uniforms.osageGlossSky.value.b, .75);
  assert.equal(m.version, version + 1);
  assert.equal(m.customProgramCacheKey(), name);
  remove();
  assert.equal(m.onBeforeCompile, before);
  assert.equal(m.customProgramCacheKey, key);
  assert.equal(m.version, version + 2);
  assert.equal(other.uniforms.osageGlossSky.value.b, 0);
  assert.throws(() => remove.update(lighting()));
});

test('one optional scalar mask, distinct cache path and no changed shader on a failed patch', () => {
  const m = new T.MeshStandardMaterial(), plain = m.clone(), more = m.clone();
  const remove = useSkyGloss(m, {...lighting(), masked: true});
  const drop = useSkyGloss(plain, lighting());
  const release = useSkyGloss(more, {...lighting(), intensity: 0, masked: true});
  assert.notEqual(m.customProgramCacheKey(), plain.customProgramCacheKey());
  assert.equal(m.customProgramCacheKey(), more.customProgramCacheKey());
  const shader = standard();
  m.onBeforeCompile(shader);
  assert.match(shader.vertexShader, /attribute float osageSkyGloss;/);
  assert.match(shader.vertexShader, /vOsageSkyGloss = osageSkyGloss;/);
  assert.match(shader.fragmentShader, /\* clamp\( vOsageSkyGloss, 0\.0, 1\.0 \)/);
  const zero = standard();
  more.onBeforeCompile(zero);
  assert.deepEqual(zero.uniforms.osageGlossSky.value.toArray(), [0,0,0]);
  remove.update({...lighting(), intensity: 1});
  assert.equal(shader.uniforms.osageGlossSky.value.b, 1.5);
  assert.equal(zero.uniforms.osageGlossSky.value.b, 0);
  assert.throws(() => remove.update({...lighting(), masked: false}));
  assert.throws(() => m.onBeforeCompile(shader));
  for (const change of [{vertexShader: ''}, {fragmentShader: ''},
    {fragmentShader: standard().fragmentShader + '\n#include <lights_fragment_end>'},
    {uniforms: {osageGlossGround: {value: 42}}}]) {
    const bad = {...standard(), ...change};
    const original = structuredClone(bad);
    assert.throws(() => m.onBeforeCompile(bad));
    assert.deepEqual(bad, original);
  }
  remove(); drop(); release();
});

test('invalid input is atomic, including failed updates and a second binding', () => {
  const m = new T.MeshStandardMaterial(), previous = m.onBeforeCompile, version = m.version;
  const map = new T.Texture();
  for (const material of [null, new T.MeshBasicMaterial(), new T.MeshPhysicalMaterial(),
    new T.MeshStandardMaterial({envMap: map}), new T.MeshStandardMaterial({transparent: true})])
    assert.throws(() => useSkyGloss(material, lighting()));
  const invalid = [null, {}, {sky: [1,2,3]}, {ground: null}, {intensity: NaN}, {intensity: -1},
    {intensity: Infinity}, {intensity: 1e40}, {sky: new T.Color(-.1,1,1)},
    {ground: new T.Color(0,NaN,1)}, {masked: 1}];
  for (const bad of invalid) {
    const opts = bad && Object.keys(bad).length ? {...lighting(), ...bad} : bad;
    assert.throws(() => useSkyGloss(m, opts));
  }
  assert.equal(m.version, version);
  assert.equal(m.onBeforeCompile, previous);
  const remove = useSkyGloss(m, lighting()), shader = standard();
  m.onBeforeCompile(shader);
  assert.throws(() => useSkyGloss(m, lighting()));
  for (const bad of invalid) {
    const opts = bad && Object.keys(bad).length ? {...lighting(), sky: new T.Color(1,1,1), ...bad} : bad;
    assert.throws(() => remove.update(opts));
  }
  assert.deepEqual(shader.uniforms.osageGlossSky.value.toArray(), [.5,.75,3]);
  assert.deepEqual(shader.uniforms.osageGlossGround.value.toArray(), [.125,.5,.25]);
  remove();
});

test('release drops a compiled source once and keeps removal in reverse hook order', () => {
  const m = new T.MeshStandardMaterial();
  let disposed = 0;
  m.addEventListener('dispose', () => disposed++);
  useSkyGloss(m, lighting())();
  assert.equal(disposed, 0);
  const remove = useSkyGloss(m, lighting());
  const initial = standard();
  m.onBeforeCompile(initial);
  const inner = m.onBeforeCompile;
  m.onBeforeCompile = () => {};
  assert.throws(remove);
  m.onBeforeCompile = inner;
  remove(); remove();
  assert.equal(disposed, 1);
  const next = useSkyGloss(m, lighting()), after = standard();
  m.onBeforeCompile(after);
  assert.notEqual(after.uniforms.osageGlossSky, initial.uniforms.osageGlossSky);
  m.dispose();
  next();
  assert.equal(disposed, 2);
});

// Integrate the sky arc of each ring of reflected directions. The change
// of variable from uniform t to polar cosine z samples the GGX density
// with V=N. The remaining PMREM weight is z. Ignore below-horizon taps.
function integrate(r, h) {
  const steps = 4096, alpha2 = r**4, horizontal = Math.sqrt(1-h*h);
  let sky = 0, all = 0;
  for (let i=0; i<steps; i++) {
    const t = (i+.5)/(steps*(1+alpha2));
    const z = (1-t-alpha2*t)/(1-t+alpha2*t);
    const amplitude = horizontal*Math.sqrt(1-z*z);
    const fraction = z*h >= amplitude ? 1 : Math.acos(-z*h/amplitude)/Math.PI;
    sky += z*fraction;
    all += z;
  }
  return sky/all;
}

test('ideal GGX sky fraction over glossy and matte lobes, including a dense horizon band', t => {
  let total = 0, peak = 0, linear = 0, count = 0;
  for (const r of [.045,.075,.15,.25,.35,.45,.48,.55,.65,.75,.85,.95,1]) {
    const a = r*r;
    const weight = h => .5 + .5*h*(1+a)/Math.sqrt((h*(1+a))**2+4*a*a*(1-h*h));
    assert.equal(weight(0), .5);
    assert.equal(weight(1), 1);
    for (const range of [1,a]) {
      let previous = .5;
      for (let i=0; i<64; i++) {
        const h = (i+.5)*range/64, predicted = weight(h), actual = integrate(r,h);
        assert(previous <= predicted && predicted <= 1);
        assert(Math.abs(weight(-h) + predicted - 1) < 1e-14);
        previous = predicted;
        const error = predicted-actual;
        total += error**2;
        linear += (.5+.5*h-actual)**2;
        peak = Math.max(peak,Math.abs(error));
        count++;
      }
    }
  }
  t.diagnostic(JSON.stringify({count,rms:Math.sqrt(total/count),peak,linearRms:Math.sqrt(linear/count)}));
  assert(Math.sqrt(total/count) < .02 && peak < .06 && total < .25*linear);
});

const roof = () => ({
  halfWidth: 3.8,
  centres: [[-6,5,-8],[0,6,0],[12,5,16]].map(p=>new T.Vector3(...p)),
});

test('shelter snapshots a rotated grade, shares the face selector and keeps ground separate', () => {
  const m = new T.MeshStandardMaterial(), plain = m.clone(), short = m.clone();
  const shelter = roof(), light = {...lighting(), masked: true};
  const drop = useSkyGloss(plain, light);
  const two = useSkyGloss(short, {...light, shelter: {...roof(),centres:roof().centres.slice(0,2)}});
  const remove = useSkyGloss(m, {...light, shelter});
  assert.equal(new Set([m, plain, short].map(o=>o.customProgramCacheKey())).size,3);
  const shader = standard(), copy = standard();
  m.onBeforeCompile(shader);
  m.onBeforeCompile.call(m.clone(),copy);
  const {vertexShader:v, fragmentShader:f, uniforms:u} = shader;
  assert.match(v, /batchingMatrix \* p/);
  assert.match(v, /instanceMatrix \* p/);
  assert.match(v, /modelMatrix \* p/);
  assert.match(f, /osageGlossGround \* \( 1\.0 - sky \) \+ osageGlossSky \* visible/);
  assert.match(f, /if \( vOsageSkyGloss > 0\.0 \)/);
  assert.doesNotMatch(f, /texture\(/);
  remove.update(lighting());
  remove.update({...light, shelter});
  assert.throws(()=>remove.update({...light, shelter:roof()}));
  shelter.centres[0].y=75;
  assert.equal(u.osageGlossRamps,copy.uniforms.osageGlossRamps);
  assert.deepEqual(u.osageGlossAxis.value,[.6,.8]);
  assert.equal(u.osageGlossHalfWidth.value,3.8);
  assert.deepEqual(u.osageGlossStart.value.toArray(),[-6,5,-8]);
  assert.deepEqual(u.osageGlossRamps.value,new Float32Array([0,.1,1,10,.05,-1]));
  const shared = standard(), original = standard();
  plain.onBeforeCompile(original);
  shared.vertexShader = original.vertexShader;
  shared.fragmentShader = 'varying float vOsageSkyGloss;\n' + shared.fragmentShader;
  m.onBeforeCompile(shared);
  assert.equal(shared.vertexShader,v);
  const mask='varying float vOsageSkyGloss;\n';
  assert.equal(shared.fragmentShader.replace(mask,''),f.replace(mask,''));
  const partial = {...standard(), vertexShader:original.vertexShader};
  assert.throws(()=>m.onBeforeCompile(partial));
  drop(); two(); remove();
});

test('the lighter opening selects a separate program without angular functions', () => {
  const m = new T.MeshStandardMaterial(), light=lighting();
  for(const quality of [0,null,'other'])
    assert.throws(()=>useSkyGloss(m,{...light,shelter:{...roof(),quality}}),TypeError);
  const remove=useSkyGloss(m,{...light,shelter:roof()});
  const key=m.customProgramCacheKey(), full=standard();
  m.onBeforeCompile(full);
  assert.match(full.fragmentShader,/atan\(/);
  remove();
  const next=useSkyGloss(m,{...light,shelter:{...roof(),quality:'light'}});
  const cheap=standard();
  m.onBeforeCompile(cheap);
  assert.notEqual(m.customProgramCacheKey(),key);
  assert.equal(cheap.vertexShader,full.vertexShader);
  assert.match(cheap.fragmentShader,/vec2 wedge = s \+ min/);
  assert.doesNotMatch(cheap.fragmentShader,/atan\(|acos\(|pow\(|texture\(/);
  next();
});

test('invalid strip configuration leaves the material untouched', () => {
  const m = new T.MeshStandardMaterial(), previous = m.onBeforeCompile, version = m.version;
  const {centres} = roof(), [a,b,c] = centres;
  for (const bad of [null, {}, ...[0,-1,'1',NaN,Infinity,1e42].map(halfWidth=>({...roof(),halfWidth})),
    ...[[],[a],Array(18).fill(a),[a,b,b,c],[a,a],[a,c,b],[a,null],[a,{x:1,y:2,z:3}],
      [a,new T.Vector3(.01,5,0),c],[a,new T.Vector3(1,Infinity,3)]].map(centres=>({...roof(),centres}))])
    assert.throws(()=>useSkyGloss(m,{...lighting(),shelter:bad}));
  assert.equal(m.onBeforeCompile,previous);
  assert.equal(m.version,version);
});

// Lobe coordinates are along the roof, up and across. Compare the
// clipped arcs with the same two openings approximated by spheres and
// with the lower bound on the intersection of two hemispheres.
function openings(r,x,y,z,gap,offset,halfWidth) {
  const width=2*r*r/(1+r*r);
  const size=(dot,len2=1)=>Math.sqrt(dot*dot*(1-width*width)+width*width*len2);
  const up=size(y), sky=.5+.5*y/up;
  x=Math.max(Math.abs(x),1e-5);
  const axial=.4*width*width*x*x/(width*width*x*x+y*y+z*z);
  let clip=sky-.5, sphere=0, lower=0, ellipse=0;
  for(const sign of [-1,1]){
    const edge=halfWidth-sign*offset, side=sign*z;
    const facing=gap*side-edge*y, length=size(facing,gap*gap+edge*edge);
    const arc=Math.atan2(x*length,-gap*y-edge*side);
    const last=Math.atan2(x*gap,edge*(x*x+z*z)+gap*y*side);
    clip+=(arc*facing/length+last)/(2*Math.PI);
    const cos=((1-width*width)*y*facing-width*width*edge)/(up*length);
    const radius2=Math.max(0,.5+.5*cos), projected=.5*(y/up+facing/length);
    sphere+=Math.max(0,(radius2+projected)/(1+Math.sqrt(radius2)));
    lower+=Math.max(0,projected);
    const b=Math.sqrt(Math.min(1,Math.max(0,.5-.5*cos))),j=1-b;
    const energy=Math.sqrt(j*j+2*b*(projected*projected/(1+b)+axial*j));
    const wedge=.5*(projected+Math.min(energy,1-.5*Math.abs(y/up-facing/length)));
    assert(wedge>=Math.max(0,projected)-1e-8 && wedge<=.5+.5*Math.min(y/up,facing/length)+1e-8);
    ellipse+=wedge;
  }
  return {clip:Math.min(sky,Math.max(0,clip)),ellipse:Math.min(sky,Math.max(0,ellipse)),sphere:Math.min(sky,sphere),
    lower:Math.min(sky,lower),constant:.45*sky,sky};
}

// Sample GGX as above. Rotate the resulting directions to the lobe
// and intersect them directly with an infinite roof, also at 2% grade.
function samples(r,n) {
  const data=new Float64Array(3*n);
  for(let i=0;i<n;i++){
    const t=(i+.5)/(n*(1+r**4)), along=(1-t-r**4*t)/(1-t+r**4*t);
    const radius=Math.sqrt(1-along*along), phi=i*Math.PI*(3-Math.sqrt(5));
    data.set([along,radius*Math.cos(phi),radius*Math.sin(phi)],3*i);
  }
  return data;
}

function visibleRays(data,y,phi,gap,offset,halfWidth) {
  const cos=Math.cos(phi),sin=Math.sin(phi),h=Math.sqrt(1-y*y);
  let total=0,level=0,grade=0;
  for(let i=0;i<data.length;i+=3){
    const w=data[i], a=data[i+1], b=data[i+2];
    total+=w;
    const up=w*y+a*h;
    if(up<=0)continue;
    const plane=w*h-a*y,side=plane*sin+b*cos,axis=plane*cos-b*sin;
    const rise=up-.02*axis;
    if(Math.abs(offset+gap*side/up)>halfWidth)level+=w;
    if(rise<=0 || Math.abs(offset+gap*side/rise)>halfWidth)grade+=w;
  }
  return [level/total,grade/total];
}

function measureStrip(t,roughness){
  const cases=[[.03,0],[.12,3.8],[.8,3.1],[2,2],[4,0],[4,3.1],[2,4.5]];
  const sums={clip:0,ellipse:0,sphere:0,lower:0,constant:0,grade:0};
  let min=0,max=0,gradeMin=0,gradeMax=0,critical,paintPeak=0,count=0;
  for(const r of roughness){
    const axial=openings(r,1,0,0,4,0,3.8);
    assert(Math.abs(axial.clip-Math.atan2(4,3.8)/Math.PI)<1e-12);
    assert.equal(axial.lower,0);
    const data=samples(r,8192);
    for(const [gap,offset] of cases)for(const y of [-1,-.5,-.05,0,.05,.5,1])
      for(let j=0;j<12;j++){
        const phi=j*Math.PI/6, h=Math.sqrt(1-y*y), x=h*Math.cos(phi),z=h*Math.sin(phi);
        const estimate=openings(r,x,y,z,gap,offset,3.8);
        const [actual,slope]=visibleRays(data,y,phi,gap,offset,3.8);
        assert(estimate.clip>=0 && estimate.clip<=estimate.sky);
        assert(Math.abs(openings(r,-x,y,-z,gap,-offset,3.8).clip-estimate.clip)<1e-12);
        const delta=estimate.clip-actual;
        min=Math.min(min,delta);max=Math.max(max,delta);
        if(Math.abs(estimate.clip-slope)>Math.max(-gradeMin,gradeMax))
          critical={r,x,y,z,gap,offset,clip:estimate.clip,slope};
        gradeMin=Math.min(gradeMin,estimate.clip-slope);
        gradeMax=Math.max(gradeMax,estimate.clip-slope);
        if(r===.48)paintPeak=Math.max(paintPeak,Math.abs(estimate.clip-slope));
        for(const name in sums)sums[name]+=(name==='grade'?estimate.clip-slope:estimate[name]-actual)**2;
        count++;
      }
  }
  const rms=Object.fromEntries(Object.entries(sums).map(([k,v])=>[k,Math.sqrt(v/count)]));
  t.diagnostic(JSON.stringify({count,rms,min,max,gradeMin,gradeMax,critical,paintPeak}));
  assert(rms.clip<.03 && rms.clip<rms.constant/2 && rms.clip<rms.sphere && rms.clip<rms.lower);
  assert(max<.04 && min>-.04);
  return {rms,gradeMin,gradeMax,paintPeak};
}

test('two clipped openings retain axial sky and track independent GGX roof rays', t=>{
  measureStrip(t,[.045,.075,.15,.25,.35,.45,.48,.55,.65,.75,.85,.95,1]);
});

test('local horizontal section at a two percent grade over the paint roughness range', t=>{
  const {rms,gradeMin,gradeMax,paintPeak}=measureStrip(t,Array.from({length:13},(_,i)=>(42+i)/100));
  assert(rms.ellipse<.02 && rms.ellipse<.7*rms.sphere);
  assert(rms.grade<.015 && gradeMin>-.05 && gradeMax<.05 && paintPeak<.04);
});
