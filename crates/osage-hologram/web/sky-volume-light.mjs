// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as THREE from 'three';
import {prepareSkyVolume, skyVolumeLayout} from './sky-volume.mjs';

const installed = new WeakSet();
const hemi = 'getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal )';
const include = '#include <lights_fragment_begin>';

// Normalised by pi. For the sky, twice the order-two Legendre expansion
// of max(0, dot(n,d)) is 1/2 + n.d + 15/16 ((n.d)^2 - 1/3).
const quadratic = `
  vec4 b = (texture(osageVolume, uv + vec3(0.,0.,1./3.)) - zero)/3.;
  vec4 c = texture(osageVolume, uv + vec3(0.,0.,2./3.));
  vec3 diag = vec3(b.x, -b.x-b.y, b.y);
  vec3 off = vec3(b.z, b.w, (c.r-zero)/3.);
  loss.x += (15./16.)*(dot(diag,n*n)+2.*dot(off,n.xyz*n.yzx));
  loss.y = (1.-sky)*c.g + .5*dot(c.ba-zero,n.xz);
`;

// A floor sample already includes the canopy. Replace its upward
// estimate once. Return to the ordinary field over one coarse cell
// at the perimeter and one fine vertical interval above the floor.
const groundLoss = `
  vec2 groundSize = vec2(textureSize(osageGroundMap,0));
  vec2 groundUV = (clamp(p.xz/last.xz,0.,1.)*(groundSize-1.)+.5)/groundSize;
  float ground = texture(osageGroundMap,groundUV).r;
  float subdivisions = (groundSize.x-1.)/last.x;
  float planar = (1.-smoothstep(0.,1.,abs(p.y)*subdivisions))*smoothstep(.9,1.,n.y);
  float interior = smoothstep(0.,1.,min(edge.x,edge.z));
  loss.x = mix(clamp(loss.x,0.,sky),sky*(1.-ground),planar*interior);
`;

function transfer(full,ground) {
  return `
uniform highp sampler3D osageVolume;
${ground ? 'uniform sampler2D osageGroundMap;' : ''}
uniform float osageVolumeBias, osageVolumeStrength;
uniform vec3 osageVolumeMin, osageVolumeScale, osageVolumeSize;
vec3 osageVolumeLight(vec3 position, vec3 normalView, vec3 upper, vec3 lower) {
  vec3 world = (position - viewMatrix[3].xyz) * mat3(viewMatrix);
  vec3 n = normalize(normalView * mat3(viewMatrix));
  vec3 p = (world-osageVolumeMin)*osageVolumeScale;
  vec3 last = osageVolumeSize-1.;
  vec3 edge = min(p,last-p);
  float fade = clamp(1.+min(min(edge.x,edge.z),edge.y),0.,1.);
  vec3 uv = ((clamp(p+n*osageVolumeBias,vec3(0.),last)+.5)/osageVolumeSize).xzy;
  uv.z *= ${full ? '1./3.' : '1.'};
  float sky = .5+.5*n.y;
  const float zero = 128./255.;
  vec4 a = texture(osageVolume, uv);
  vec3 m = .5*(a.gba-vec3(zero,0.,zero));
  vec2 loss = vec2(.5*a.r + dot(m,n), 0.);
  ${full ? quadratic : ''}
  ${ground ? groundLoss : ''}
  vec2 hemi = vec2(sky,1.-sky);
  vec2 weight = hemi - (fade*osageVolumeStrength)*clamp(loss,vec2(0.),hemi);
  return upper*weight.x + lower*weight.y;
}
`;
}

// Keep the stock path for no hemisphere, several hemispheres or a
// tilted sky. Geometry position already includes skinning, batching,
// morphs and instance transforms. Normal maps enter before this hook.
const replacement = `
#if NUM_HEMI_LIGHTS == 1
  (osageVolumeStrength > 0. && dot(hemisphereLights[ i ].direction, viewMatrix[1].xyz) > .99999
    ? osageVolumeLight(geometryPosition, geometryNormal,
        hemisphereLights[ i ].skyColor, hemisphereLights[ i ].groundColor)
    : ${hemi})
#else
  ${hemi}
#endif
`;

function volumeTexture(pixels, width, height, depth) {
  const texture = new THREE.Data3DTexture(pixels,width,height,depth);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function fieldTexture({pixels,size}, count, full) {
  if (!(pixels instanceof Uint8Array) || pixels.length !== 12*count)
    throw new TypeError('Invalid sky volume data');
  return volumeTexture(full ? pixels : pixels.subarray(0,4*count),
    size[0], size[2], size[1]*(full ? 3 : 1));
}

function groundTexture(pixels,{width,depth}) {
  if (!(pixels instanceof Uint8Array) || pixels.length!==width*depth)
    throw new TypeError('Invalid sky ground data');
  const texture = new THREE.DataTexture(pixels,width,depth,THREE.RedFormat);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// One volume and optional floor shared by all registered materials.
// A material must have one owner. Restore inner hooks after removing outer ones.
function binding({min,size}, spacing, full, map, strength, groundMap) {
  const uniforms = {
    osageVolume: map,
    osageVolumeStrength: strength,
    osageVolumeMin: {value:new THREE.Vector3(...min)},
    osageVolumeScale: {value:new THREE.Vector3(...spacing.map(s => 1/s))},
    osageVolumeSize: {value:new THREE.Vector3(...size)},
  };
  const owners = new Map();
  let disposed = false;
  function apply(material, {normalBias = 0, ground = false} = {}) {
    if (typeof ground!=='boolean' || (ground && (!groundMap || normalBias!==0)))
      throw new TypeError('A level ground receiver requires a ground map and zero normal bias');
    if (!Number.isFinite(normalBias) || normalBias<0 || normalBias>1)
      throw new RangeError('Expected normal bias in grid cells from zero to one');
    if (disposed || !material?.isMeshStandardMaterial || installed.has(material))
      throw new TypeError('Expected an available standard material');
    const compile = material.onBeforeCompile, key = material.customProgramCacheKey;
    const name = key.call(material)+'-osage-volume-2-'+(full?'quadratic':'linear')+(ground?'-ground':'');
    const cacheKey = () => name;
    let bound = false;
    function released() {
      bound = false;
      material.removeEventListener('dispose', released);
    }
    function patch(shader, renderer) {
      if (this !== material || disposed || owners.get(material)?.remove !== remove)
        throw new Error('Sky volume requires its registered material');
      compile.call(this, shader, renderer);
      const frag = shader.fragmentShader.replace(include, THREE.ShaderChunk.lights_fragment_begin);
      if (frag.indexOf(hemi) < 0 || frag.indexOf(hemi) !== frag.lastIndexOf(hemi) ||
          /\bosage(?:Volume|SkyVisibility)/.test(frag))
        throw new Error('Unsupported or already occluded hemisphere shader');
      Object.assign(shader.uniforms, uniforms);
      if (ground) shader.uniforms.osageGroundMap = groundMap;
      shader.uniforms.osageVolumeBias = {value:normalBias};
      shader.fragmentShader = transfer(full,ground) + frag.replace(hemi,replacement);
      if (!bound) {
        bound = true;
        material.addEventListener('dispose', released);
      }
    }
    function check() {
      if (material.onBeforeCompile !== patch || material.customProgramCacheKey !== cacheKey)
        throw new Error('Remove the outer material hook before sky volume');
    }
    function remove() {
      if (owners.get(material)?.remove !== remove) return;
      check();
      owners.delete(material);
      installed.delete(material);
      material.onBeforeCompile = compile;
      material.customProgramCacheKey = key;
      material.needsUpdate = true;
      if (bound) material.dispose();
    }
    material.onBeforeCompile = patch;
    material.customProgramCacheKey = cacheKey;
    material.needsUpdate = true;
    installed.add(material);
    owners.set(material,{check,remove});
    return remove;
  }
  function dispose() {
    if (disposed) return;
    for (const owner of owners.values()) owner.check();
    disposed = true;
    for (const owner of owners.values()) owner.remove();
    map.value.dispose();
    groundMap?.value.dispose();
  }
  return {apply,dispose};
}

function isQuadratic(quality) {
  if (quality === 'linear') return false;
  if (quality === 'quadratic') return true;
  throw new RangeError('Unknown sky volume quality');
}

export function skyVolumeLight(field, {quality = 'quadratic'} = {}) {
  const {count, spacing, ground} = skyVolumeLayout(field);
  const full = isQuadratic(quality);
  const map = {value:fieldTexture(field,count,full)};
  const groundMap = ground && {value:groundTexture(field.ground.pixels,ground)};
  return binding(field,spacing,full,map,{value:1},groundMap);
}

// Attach before scene warm-up. Call update(dt) once before all views,
// with local presentation seconds. The worker only queues the result.
// update returns null while waiting, then a strength from zero to one.
// A duration of zero explicitly switches at the next update. Dispose
// on departure, including when a bake fails or is still pending.
export function streamSkyVolume(options, {quality = 'quadratic', duration = .3} = {}) {
  if (!Number.isFinite(duration) || duration<0)
    throw new RangeError('Expected a non-negative sky volume duration');
  const {count, spacing, ground} = skyVolumeLayout(options);
  const full = isQuadratic(quality);
  const owner = new AbortController();
  const map = {value:volumeTexture(new Uint8Array(4),1,1,1)};
  const strength = {value:0};
  const groundMap = ground && {value:groundTexture(new Uint8Array([255]),{width:1,depth:1})};
  const layer = binding(options,spacing,full,map,strength,groundMap);
  let queued = null, elapsed = null;
  const prepared = prepareSkyVolume(options,owner.signal).then(field => {
    if (!field || owner.signal.aborted) return false;
    queued = field;
    return true;
  });
  function update(dt) {
    if (!Number.isFinite(dt) || dt<0) throw new RangeError('Invalid presentation interval');
    if (owner.signal.aborted) return null;
    if (queued) {
      const placeholder = map.value;
      map.value = fieldTexture(queued,count,full);
      if (ground) {
        const initial = groundMap.value;
        groundMap.value = groundTexture(queued.ground.pixels,ground);
        initial.dispose();
      }
      queued = null;
      placeholder.dispose();
      elapsed = 0;
      if (duration===0) strength.value = 1;
    } else if (elapsed===null) {
      return null;
    } else if (strength.value<1) {
      // Cap long gaps and slow the final steps in very dark shade.
      elapsed += Math.min(dt,.05);
      const t = elapsed/duration;
      strength.value = t>=1-1e-12 ? 1 : Math.sin(t*Math.PI/2);
    }
    return strength.value;
  }
  function dispose() {
    if (owner.signal.aborted) return;
    layer.dispose();
    owner.abort();
    queued = null;
  }
  return {apply:layer.apply, prepared, update, dispose};
}
