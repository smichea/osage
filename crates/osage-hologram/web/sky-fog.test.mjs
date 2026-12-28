// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {useSkyFog} from './sky-fog.mjs';
import {skyLayer} from './sky-layer.mjs';

const day = () => ({horizon: new T.Color(0xcadfee), zenith: new T.Color(0x397bb0)});
const dusk = () => ({horizon: new T.Color(0xffead1), zenith: new T.Color(0x4782b0)});

function compile(material, renderer) {
  const {vertexShader, fragmentShader} = material.isMeshPhysicalMaterial ? T.ShaderLib.physical : T.ShaderLib.standard;
  const shader = {vertexShader, fragmentShader, uniforms: {}};
  material.onBeforeCompile(shader, renderer);
  return shader;
}

test('standard and physical haze mix linear RGB once, preserving alpha, depth and the fallback', () => {
  for (const material of [new T.MeshStandardMaterial(), new T.MeshPhysicalMaterial()]) {
    const original = compile(material), key = material.customProgramCacheKey();
    const undo = useSkyFog(material, day());
    assert.notEqual(material.customProgramCacheKey(), key);
    const {vertexShader, fragmentShader: source, uniforms} = compile(material);
    assert.equal(vertexShader, original.vertexShader);
    assert.equal(uniforms.osageFogFalloff.value, 5.5);
    assert.match(source, /defined\(USE_FOG\) && defined\(FOG_EXP2\)\s+if \(!isOrthographic\)/);
    assert.match(source, /vec3 ray = -vViewPosition;/);
    assert.match(source, /dot\(ray, viewMatrix\[1\]\.xyz\)/);
    assert.match(source, /-fogDensity \* fogDensity \* range2/);
    const order = ['<opaque_fragment>', 'gl_FragColor.rgb = mix(', '<tonemapping_fragment>',
      '<colorspace_fragment>', '<fog_fragment>', '<premultiplied_alpha_fragment>'];
    let last = -1;
    for (const token of order) {
      const index = source.indexOf(token);
      assert.ok(index > last && index === source.lastIndexOf(token), token);
      last = index;
    }
    assert.match(source, /#ifdef FOG_EXP2\s+if \(isOrthographic\)\s+#endif\s+\{\s+#include <fog_fragment>/);
    assert.doesNotMatch(source, /linearToOutputTexel|gl_FragDepth|gl_FragColor\.a\s*=|fogColor/);
    undo();
    assert.equal(material.customProgramCacheKey(), key);
    assert.deepEqual(compile(material), original);
  }
});

test('lighting copies share live colours and preserve a previous hook with its own receiver', () => {
  const source = new T.MeshStandardMaterial(), renderer = {};
  source.customProgramCacheKey = () => 'original';
  source.onBeforeCompile = function(shader, r) {
    assert.equal(r, renderer);
    shader.uniforms.marker = {value: this.id};
  };
  const colours = day();
  const undo = useSkyFog(source, colours);
  const mesh = new T.Mesh(new T.PlaneGeometry(), source);
  const layer = skyLayer([mesh], {pixels: new Uint8Array([128]), columns: 1, rows: 1, u:[1,0,0], v:[0,1,0]});
  layer.apply();
  const copy = mesh.material;
  assert.notEqual(copy, source);
  assert.ok(copy.customProgramCacheKey().startsWith(source.customProgramCacheKey()));
  const first = compile(source, renderer), second = compile(copy, renderer);
  assert.equal(first.uniforms.marker.value, source.id);
  assert.equal(second.uniforms.marker.value, copy.id);
  assert.match(second.fragmentShader, /osageSkyVisibility\(\)/);
  assert.match(second.fragmentShader, /osageFogHorizon/);
  const next = dusk();
  colours.horizon.copy(next.horizon);
  colours.zenith.copy(next.zenith);
  for (const shader of [first, second]) {
    assert.equal(shader.uniforms.osageFogHorizon.value, colours.horizon);
    assert.equal(shader.uniforms.osageFogZenith.value, colours.zenith);
  }
  layer.dispose();
  assert.equal(mesh.material, source);
  undo();
  assert.equal(source.customProgramCacheKey(), 'original');
  assert.equal(compile(source, renderer).uniforms.marker.value, source.id);
  mesh.geometry.dispose();
});

test('reinstalling with another gradient releases only a live compiled program and ignores stale undo', () => {
  const material = new T.MeshStandardMaterial();
  let disposed = 0;
  material.addEventListener('dispose', () => disposed++);
  useSkyFog(material, day())();
  assert.equal(disposed, 0);
  const detach = useSkyFog(material, day()), key = material.customProgramCacheKey();
  compile(material);
  compile(material);
  detach();
  assert.equal(disposed, 1);
  const colours = dusk();
  const next = useSkyFog(material, {...colours, falloff: 0});
  detach();
  assert.equal(material.customProgramCacheKey(), key);
  const {uniforms} = compile(material);
  assert.equal(uniforms.osageFogZenith.value, colours.zenith);
  assert.equal(uniforms.osageFogFalloff.value, 0);
  material.dispose();
  next();
  assert.equal(disposed, 2);
});

test('invalid inputs and conflicting hooks cannot silently apply a second fog', () => {
  const material = new T.MeshStandardMaterial(), key = material.customProgramCacheKey();
  for (const bad of [null, new T.MeshBasicMaterial(), new T.MeshStandardMaterial({transparent:true}),
    new T.MeshPhysicalMaterial({transmission:.2})])
    assert.throws(() => useSkyFog(bad, day()), TypeError);
  for (const falloff of [-1, NaN, Infinity, 1e100])
    assert.throws(() => useSkyFog(material, {...day(), falloff}), RangeError);
  assert.throws(() => useSkyFog(material, {...day(), horizon:0}), TypeError);
  assert.throws(() => useSkyFog(material, {...day(), zenith:new T.Color(NaN, 0, 0)}), TypeError);
  assert.equal(material.customProgramCacheKey(), key);
  const undo = useSkyFog(material, day());
  assert.throws(() => useSkyFog(material, day()), TypeError);
  const fragment = T.ShaderLib.standard.fragmentShader;
  for (const token of ['#include <fog_fragment>', '#include <tonemapping_fragment>']) {
    for (const fragmentShader of [fragment.replace(token,''), fragment + token])
      assert.throws(() => material.onBeforeCompile({fragmentShader, uniforms:{}}), /Unsupported/);
  }
  undo();
});

// Double-precision check of the fragment's view-space construction against
// world rays. The WebGL colour check separately exercises the emitted GLSL.
test('a fixed point keeps range and sky colour through yaw, pitch, roll and a reflected eye', () => {
  const camera = new T.PerspectiveCamera(70, 16/9, .1, 1500);
  const density = .00135, close = (x,y) => assert.ok(Math.abs(x-y) < 1e-10, x+' vs '+y);
  const sample = (point, colours) => {
    camera.updateMatrixWorld();
    const ray = point.clone().applyMatrix4(camera.matrixWorldInverse);
    const up = new T.Vector3().setFromMatrixColumn(camera.matrixWorldInverse, 1);
    const range2 = ray.lengthSq();
    const elevation = T.MathUtils.clamp(ray.dot(up)/Math.sqrt(Math.max(range2,1e-12)), 0, 1);
    const sky = colours.horizon.clone().lerp(colours.zenith, 1-Math.exp(-5.5*elevation));
    return {sky, weight:1-Math.exp(-density*density*range2), axial:1-Math.exp(-((density*ray.z)**2))};
  };
  const unit = T.MathUtils.degToRad;
  for (const colours of [day(), dusk()]) {
    for (const y of [6,-6]) {
      camera.position.set(13,y,-9);
      for (const height of [-12,0,200,600]) {
        const direction = new T.Vector3(0,height,-Math.sqrt(600**2-height**2));
        const point = direction.clone().add(camera.position);
        for (const turn of [-30,-15,0,15,30]) {
          camera.rotation.set(unit(12),unit(turn),unit(24),'YXZ');
          const {weight,sky} = sample(point,colours);
          close(weight,1-Math.exp(-.6561));
          const t = Math.exp(-5.5*Math.max(0,height/600));
          for (const c of ['r','g','b']) close(sky[c],t*colours.horizon[c]+(1-t)*colours.zenith[c]);
        }
      }
    }
  }
  camera.rotation.set(0,0,0);
  const point = camera.position.clone().add(new T.Vector3(0,0,-600));
  const centre = sample(point,day());
  close(centre.weight,centre.axial);
  camera.rotation.y = unit(30);
  const side = sample(point,day());
  assert.ok(centre.axial-side.axial > .08);
  close(centre.weight,side.weight);
  close(sample(camera.position,day()).weight,0);
});

test('contrast calibration is optional and its coefficients belong to the material', () => {
  const m = new T.MeshStandardMaterial(), key = m.customProgramCacheKey();
  for (const contrastReference of [0, .009, 1.01, NaN, Infinity, null, '.18']) {
    assert.throws(() => useSkyFog(m, {...day(), contrastReference}), RangeError);
    assert.equal(m.customProgramCacheKey(), key);
  }
  const ordinary = useSkyFog(m, day()), radialKey = m.customProgramCacheKey();
  assert.doesNotMatch(compile(m).fragmentShader, /osageFogSlopes/);
  ordinary();
  const detach = useSkyFog(m, {...day(), contrastReference:.18});
  const first = compile(m), calibratedKey = m.customProgramCacheKey();
  assert.notEqual(calibratedKey, radialKey);
  assert.match(first.fragmentShader, /weight \+= weight \* \(1.0 - weight\) \* mix\(osageFogSlopes.x, osageFogSlopes.y, weight\)/);
  detach();
  const next = useSkyFog(m, {...dusk(), contrastReference:.5});
  const second = compile(m);
  assert.equal(m.customProgramCacheKey(), calibratedKey);
  assert.notDeepEqual(first.uniforms.osageFogSlopes.value, second.uniforms.osageFogSlopes.value);
  next();
  assert.equal(m.customProgramCacheKey(), key);
});

test('neutral fog ramps retain both limits and recover the displayed blend at every distance', () => {
  const srgb = x => 1.055 * x ** (1 / 2.4) - .055;
  for (const r of [.01, .05, .18, .5, .9, 1-Number.EPSILON]) {
    const m = new T.MeshStandardMaterial();
    const detach = useSkyFog(m, {...day(), contrastReference:r});
    const {x,y} = compile(m).uniforms.osageFogSlopes.value;
    const curve = w => w + w*(1-w)*(x*(1-w)+y*w);
    assert.equal(curve(0),0);
    assert.equal(curve(1),1);
    // Compare the same r=.18 card with a single density fitted to
    // reproduce the encoded result at 600 m, under the same Exp2 law.
    const blend = w => srgb(r)*(1-w)+w;
    const weight = 1-Math.exp(-((.00135*600)**2));
    const linear = ((blend(weight)+.055)/1.055)**2.4;
    const factor = Math.log((1-linear)/(1-r))/Math.log1p(-weight);
    const peak = [0,0,0];
    let last = -1;
    for (let i=0; i<=4096; i++) {
      const w=i/4096, calibrated=curve(w);
      assert.ok(calibrated>last && calibrated<=w+1e-14);
      last=calibrated;
      if (r!==.18) continue;
      [w, 1-(1-w)**factor, calibrated].forEach((q,j)=>{
        const error=255*Math.abs(srgb(r+(1-r)*q)-blend(w));
        peak[j]=Math.max(peak[j],error);
      });
    }
    if (r===.18) {
      assert.ok(peak[0]>16 && peak[1]>6);
      assert.ok(peak[2]<.05);
    }
    detach();
  }
});
