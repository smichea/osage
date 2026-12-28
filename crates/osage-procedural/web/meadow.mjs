// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

const installed=new WeakSet();
const position='#include <project_vertex>';
const colour='#include <color_fragment>';
const varying='varying highp vec3 osageMeadowPoint;\n';

const allFields=`
  float lightness = 0.20 * osageMeadowField(point.xy, 1.6, footprint, 1u)
                  + 0.11 * osageMeadowField(rotated, 0.592, footprint, 2u);
  float warmth = 0.7 * osageMeadowField(point.xy, 22.0, footprint, 3u)
               + 0.3 * osageMeadowField(rotated, 13.2, footprint, 4u);`;

// At 0.8 m per pixel the clump has faded to zero with zero slope.
// Bring the rotated patch back from zero in the same sampling slot.
const lightFields=`
  bool distant = footprint >= 0.8;
  float detail = osageMeadowField(distant ? rotated : point.xy, distant ? 13.2 : 1.6,
                                  footprint, distant ? 4u : 1u);
  float lightness = distant ? 0.0 : 0.20 * detail;
  float warmth = 0.7 * osageMeadowField(point.xy, 22.0, footprint, 3u)
               + 0.3 * detail * smoothstep(0.8, 1.0, footprint);`;

function fields(bands) {
  return `
uniform highp uint osageMeadowSeed;

// Combine the four unwrapped lattice addresses before mixing their
// bits. Adjacent cells share both values and zero boundary slopes.
float osageMeadowField(vec2 point, float metres, float footprint, uint salt) {
  float weight = 1.0 - smoothstep(0.125, 0.5, footprint / metres);
  if (weight == 0.0) return 0.0;
  vec2 p = point / metres;
  ivec2 cell = ivec2(floor(p));
  const uint column = 0x9e3779b1u, row = 0x85ebca77u;
  uint address = uint(cell.x)*column + uint(cell.y)*row;
  uvec4 h = uvec4(address, address + column, address + row, address + column + row);
  h ^= uvec4(osageMeadowSeed ^ salt);
  h = (h ^ (h >> 16u)) * 0x7feb352du;
  h = (h ^ (h >> 15u)) * 0x846ca68bu;
  vec4 corners = vec4(h >> 16u) * (2.0/65535.0) - 1.0;
  vec2 t = smoothstep(vec2(0.0), vec2(1.0), fract(p));
  vec2 edges = mix(corners.xz, corners.yw, t.x);
  return weight * mix(edges.x, edges.y, t.y);
}

vec3 osageMeadowGain(vec3 point) {
  // Take derivatives before any mask branch. The half-sum of these
  // two lengths is the largest singular value of the 2x2 Jacobian.
  vec2 a = dFdx(point.xy), b = dFdy(point.xy);
  if (point.z <= 0.0) return vec3(1.0);
  vec2 crossAxis = vec2(b.y, -b.x);
  float footprint = 0.5 * (length(a + crossAxis) + length(a - crossAxis));
  vec2 rotated = mat2(15.0, 8.0, -8.0, 15.0) * point.xy / 17.0;${bands}
  vec3 delta = vec3(lightness) + vec3(0.23, 0.05, -0.10) * warmth;
  return vec3(1.0) + min(point.z, 1.0) * delta;
}
`;
}

const fullShader=fields(allFields), lightShader=fields(lightFields);

/** Tint an opaque standard material on static meshes in metres.
 * The owner supplies a scalar osageMeadow attribute in [0,1] and
 * splits vertices at hard mask boundaries. The light variant retains
 * two of the four fields at each pixel. Install before cloning.
 * Lighting copies forward the source compile hook and cache key.
 * Dispose copies first, then detach hooks in reverse order. */
export function useMeadow(material,{seed=0,quality='full'}={}) {
  if(!material?.isMeshStandardMaterial || installed.has(material) ||
      material.transparent || material.transmission || material.alphaTest ||
      material.alphaHash || material.alphaToCoverage)
    throw new TypeError('Expected an opaque standard material without meadow variation');
  if((seed>>>0)!==seed)throw new RangeError('Expected an unsigned 32-bit meadow seed');
  if(quality!=='full' && quality!=='light')throw new RangeError('Expected full or light meadow quality');
  const before=material.onBeforeCompile,key=material.customProgramCacheKey;
  const light=quality==='light';
  const name=key.call(material)+'-osage-meadow-v1'+(light?'-light':'');
  let bound=false, active=true;
  function released(){
    bound=false;
    material.removeEventListener('dispose',released);
  }
  const cacheKey=()=>name;
  function compile(shader,renderer){
    before.call(this,shader,renderer);
    if(!shader.vertexShader.includes(position) || !shader.fragmentShader.includes(colour))
      throw new Error('Unsupported meadow shader');
    shader.uniforms.osageMeadowSeed={value:seed};
    shader.vertexShader='attribute float osageMeadow;\n'+varying+
      shader.vertexShader.replace(position,position+`
        osageMeadowPoint = vec3((modelMatrix * vec4(transformed, 1.0)).xz, osageMeadow);
      `);
    shader.fragmentShader=varying+(light?lightShader:fullShader)+shader.fragmentShader.replace(colour,
      colour+'\n diffuseColor.rgb *= osageMeadowGain(osageMeadowPoint);');
    if(active && this===material && !bound){
      bound=true;
      material.addEventListener('dispose',released);
    }
  }
  material.onBeforeCompile=compile;
  material.customProgramCacheKey=cacheKey;
  installed.add(material);
  material.needsUpdate=true;
  return ()=>{
    if(!active)return;
    if(material.onBeforeCompile!==compile || material.customProgramCacheKey!==cacheKey)
      throw new Error('Remove the outer material hook before meadow colour');
    active=false;
    installed.delete(material);
    material.onBeforeCompile=before;
    material.customProgramCacheKey=key;
    material.needsUpdate=true;
    // A cached program can retain the previous seed after reattachment.
    if(bound)material.dispose();
  };
}
