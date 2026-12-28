// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

const installed = new WeakSet();
const project = '#include <project_vertex>';
const maps = '#include <normal_fragment_maps>';
const attribute = 'attribute float osageSkyGloss;';
const varying = 'varying float vOsageSkyGloss;';
const assign = 'vOsageSkyGloss = osageSkyGloss;';

const field = `
uniform highp uint osagePaintSeed;

// Rotate the volume by a half turn about (1,1,1). Its transpose
// takes the lattice gradient back to world coordinates.
vec3 osagePaintFrame(vec3 p) {
  return dot(p, vec3(2.0 / 3.0)) - p;
}

vec4 osagePaintRow(uint base) {
  const uint x = 0x9e3779b1u, y = 0x85ebca77u;
  uvec4 h = uvec4(base, base+x, base+y, base+x+y) ^ uvec4(osagePaintSeed);
  h = (h ^ (h >> 16u)) * 0x7feb352du;
  h = (h ^ (h >> 15u)) * 0x846ca68bu;
  return vec4(h >> 16u) * (2.0 / 65535.0) - 1.0;
}

// XYZ are derivatives per cell, W is the signed height.
vec4 osagePaintField(vec3 p) {
  uvec3 cell = uvec3(ivec3(floor(p)));
  const uint z = 0xc2b2ae3du;
  uint address = cell.x * 0x9e3779b1u + cell.y * 0x85ebca77u + cell.z * z;
  vec3 t = fract(p);
  vec3 w = t * t * t * (10.0 + t * (6.0 * t - 15.0));
  vec4 a = osagePaintRow(address), b = osagePaintRow(address + z);
  vec4 xy = mix(a, b, w.z);
  vec2 rows = mix(xy.xz, xy.yw, w.x);
  vec4 dz = b - a;
  vec2 zRows = mix(dz.xz, dz.yw, w.x);
  vec3 diff = vec3(mix(xy.y-xy.x, xy.w-xy.z, w.y), rows.y-rows.x, mix(zRows.x, zRows.y, w.y));
  vec3 u = t * (1.0 - t);
  return vec4(diff * (30.0 * u * u), mix(rows.x, rows.y, w.y));
}
`;

function relief(masked) {
  return `
  {
    // vViewPosition includes batching and instancing. Its Jacobian
    // has the same singular values in a rigid view as in world space.
    vec3 a = dFdx(vViewPosition), b = dFdy(vViewPosition);
    float aa = dot(a,a), bb = dot(b,b);
    float span = sqrt(0.5 * (aa + bb + length(vec2(aa - bb, 2.0 * dot(a,b)))));
    float gain = (1.0 - smoothstep(0.004, 0.012, span))${masked?' * clamp(vOsageSkyGloss, 0.0, 1.0)':''};
    if (gain > 0.0) {
      vec3 world = cameraPosition - vViewPosition * mat3(viewMatrix);
      vec4 grain = osagePaintField(osagePaintFrame(world) / 0.032);
      vec3 slope = mat3(viewMatrix) * osagePaintFrame(grain.xyz);
      vec3 tangentSlope = slope - normal * dot(slope, normal);
      normal = normalize(normal - faceDirection * (0.024 * gain) * tangentSlope);
      roughnessFactor += 0.06 * gain * grain.w;
    }
  }
`;
}

function unique(text, token) {
  return text.includes(token) && text.indexOf(token) === text.lastIndexOf(token);
}

function patch(shader, seed, masked) {
  const {vertexShader:v, fragmentShader:f} = shader;
  const hasMask = masked && /\b(?:osageSkyGloss|vOsageSkyGloss)\b/.test(v + '\n' + f);
  if (!unique(f, maps) || !f.includes('varying vec3 vViewPosition;') ||
      (masked && !unique(v, project)) || f.includes('osagePaint') || 'osagePaintSeed' in shader.uniforms ||
      (hasMask && !(unique(v, attribute) && unique(v, varying) && unique(v, assign) && unique(f, varying))))
    throw new Error('Unsupported or already modified paint grain shader');

  // Share one attribute and interpolator with masked sky gloss, in either order.
  if (masked && !hasMask)
    shader.vertexShader = attribute + '\n' + varying + '\n' + v.replace(project, project + '\n ' + assign);
  shader.uniforms.osagePaintSeed = {value:seed};
  shader.fragmentShader = (masked && !hasMask ? varying + '\n' : '') + field + f.replace(maps, maps + relief(masked));
}

/** Add metric paint relief to opaque static meshes in a local metre frame.
 * With masked:true, supply one osageSkyGloss scalar per vertex, split at
 * the paint boundary. Install on the source before forwarding to lighting
 * copies. Dispose copies, then remove the hooks in reverse order. */
export function usePaintGrain(material, {seed=0, masked=false}={}) {
  if (!material?.isMeshStandardMaterial || material.isMeshPhysicalMaterial || material.isNodeMaterial ||
      material.transparent || material.alphaTest || material.alphaHash || material.alphaToCoverage ||
      installed.has(material))
    throw new TypeError('Expected an opaque standard material without paint grain');
  if (typeof masked !== 'boolean') throw new TypeError('Expected a boolean paint mask');
  if ((seed >>> 0) !== seed) throw new RangeError('Expected an unsigned 32-bit paint seed');

  const before = material.onBeforeCompile, key = material.customProgramCacheKey;
  const name = key.call(material) + (masked ? '-osage-paint-grain-mask-v1' : '-osage-paint-grain-v1');
  const cacheKey = () => name;
  let active = true, compiled = false;
  function disposed() {
    compiled = false;
    material.removeEventListener('dispose', disposed);
  }
  function compile(shader, renderer) {
    before.call(this, shader, renderer);
    patch(shader, seed, masked);
    if (active && this === material && !compiled) {
      compiled = true;
      material.addEventListener('dispose', disposed);
    }
  }
  material.onBeforeCompile = compile;
  material.customProgramCacheKey = cacheKey;
  installed.add(material);
  material.needsUpdate = true;

  return () => {
    if (!active) return;
    if (material.onBeforeCompile !== compile || material.customProgramCacheKey !== cacheKey)
      throw new Error('Remove the outer material hook before paint grain');
    active = false;
    installed.delete(material);
    material.onBeforeCompile = before;
    material.customProgramCacheKey = key;
    material.needsUpdate = true;
    // A cached program could otherwise retain the old seed on reattachment.
    if (compiled) material.dispose();
  };
}
