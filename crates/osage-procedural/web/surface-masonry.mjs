// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {limestoneJoints} from './surface-recipes.mjs';
import {surfaceCellView} from './surface-view.mjs';

const installed=new WeakSet();
const flag='#include <color_fragment>';
const classic=`
  // XOR, odd multiplication and translation each permute six bits.
  uint j = (((i ^ (k >> 12u)) * (k | 1u)) + (k >> 6u)) & 63u;`;
const cross=`
  // Translate, mix each axis into the other, then relabel them.
  // The two tables in bench-masonry-palette.mjs account for the
  // half-block stagger. Keep three bits from each shifted entry.
  uint x = (i + k) & 7u;
  uint y = ((i >> 3u) + (k >> 3u)) & 7u;
  uint s = y ^ (0xef2a60u >> (3u*x));
  uint t = x ^ (0x50faf0u >> (3u*y));
  s = (s*((k >> 6u) | 1u) + (k >> 9u)) & 7u;
  t = (t*((k >> 12u) | 1u) + (k >> 15u)) & 7u;
  uint j = t*8u+s;`;
const shaderCode=palette=>`
#ifdef USE_MAP
uniform highp uint osageStoneKey;
uniform highp uvec4 osageJoints;

// Match the lattice used to bake the stone. Unsigned arithmetic wraps
// at 32 bits, including when a group lies on a negative part of the wall.
uint osageStone(ivec2 cell) {
  uint h = osageStoneKey ^ (uint(cell.x)*0x9e3779b1u) ^ (uint(cell.y)*0x85ebca77u);
  h = (h ^ (h >> 16u)) * 0x7feb352du;
  h = (h ^ (h >> 15u)) * 0x846ca68bu;
  return h ^ (h >> 16u);
}

float osageJoint(uint row, int col) {
  return (float((row >> uint((col & 7)*2)) & 3u) - 1.0) * 0.125;
}

vec3 osageStoneDelta(vec2 uv) {
  // Bound the footprint before any discontinuous coordinate operations.
  vec2 grid = uv*8.0;
  vec2 span = fwidth(grid);
  float strength = 1.0 - smoothstep(0.125, 0.5, max(span.x, span.y));
  if (strength == 0.0) return vec3(0.0);

  int row = int(floor(grid.y));
  grid.x += float(row & 1)*0.5;
  int col = int(floor(grid.x));
  vec2 f = fract(grid);
  uint shifts = osageJoints[(row & 7) >> 1] >> uint((row & 1)*16);
  float left = f.x - osageJoint(shifts,col);
  float right = 1.0 + osageJoint(shifts,col+1) - f.x;
  // A displaced joint is at most 1/8 block from the nominal edge.
  // Outside the nominal block that same joint is still the nearest.
  col += int(right < 0.0) - int(left < 0.0);
  vec2 distanceToJoint = vec2(abs(min(left,right)), min(f.y,1.0-f.y));
  // Fade from the centre of the joint. Starting beyond its edge
  // retains a bright rim when a dark stone replaces a pale one.
  // Keep the minimum transition independent of mip residency.
  vec2 coverage = smoothstep(vec2(0.0), max(span,vec2(4.0,6.0)/128.0), distanceToJoint);

  ivec2 block = ivec2(col,row);
  uint original = osageStone(block & 7);
  uint i = uint((row & 7)*8 + (col & 7));
  uint k = osageStone((block >> 3) ^ ivec2(71,113));
  ${palette==='cross'?cross:classic}
  uint replacement = osageStone(ivec2(j & 7u,j >> 3u));

  float tone = float(replacement & 63u) - float(original & 63u);
  float blue = float((replacement >> 8u) & 15u) - float((original >> 8u) & 15u);
  return vec3(tone, 0.88*tone, 0.69*tone + blue) *
         (strength*coverage.x*coverage.y/255.0);
}
#endif
`;

const apply=`
#ifdef USE_MAP
  diffuseColor.rgb += diffuse * osageStoneDelta(vMapUv);
#endif
${flag}
`;

function selectProgram(material,{geometry,bounds,switchPixels=16384}) {
  if(!Number.isFinite(switchPixels) || switchPixels<0)
    throw new RangeError('Expected a finite nonnegative switching budget');
  const project=surfaceCellView(geometry,8,bounds);
  const distant=new WeakSet(),before=material.onBeforeRender;
  const work={area:0,maxStep:0};
  let pending=0;
  material.onBeforeRender=function(renderer,scene,camera,shape,object,group) {
    before.call(this,renderer,scene,camera,shape,object,group);
    const map=this.map;
    const supported=shape===geometry && map?.channel===0 && map.matrixAutoUpdate &&
      map.repeat.x===1 && map.repeat.y===1 && !map.rotation && !this.displacementMap;
    const repeating=!!this.defines.OSAGE_MASONRY_REPEAT;
    work.maxStep=distant.has(camera)?1.75:1.5;
    const pixels=supported?project(renderer,camera,object,
      repeating || !switchPixels?undefined:work):Infinity;
    // Both thresholds leave headroom below two pixels. Keep history
    // per camera so that a reflection cannot hold back the main view.
    const skip=pixels>0 && pixels<=work.maxStep;
    if(skip) {
      distant.add(camera);
      if(repeating)return;
      // The program belongs to the material. Tiny reflections between
      // resolved draws should not invalidate it twice every frame.
      if(switchPixels) {
        pending+=work.area;
        if(pending<switchPixels)return;
      }
    } else {
      distant.delete(camera);
    }
    pending=0;
    if(skip===repeating)return;
    if(skip)this.defines.OSAGE_MASONRY_REPEAT=1;
    else delete this.defines.OSAGE_MASONRY_REPEAT;
    this.needsUpdate=true;
  };
  return ()=>{
    material.onBeforeRender=before;
    delete material.defines.OSAGE_MASONRY_REPEAT;
  };
}

/** Vary the albedo of an opaque limestone finish (v1 or v2). Supply
 * continuous, unwrapped map UVs across cuts in the same wall. Install
 * before creating lighting variants and remove hooks in reverse order.
 * Pass {geometry, bounds?, switchPixels?} to omit unresolved tint on
 * a static mesh. Zero switches on the first eligible submission.
 * The optional palette ('classic' or 'cross') belongs to the finish
 * and stays fixed across cameras, texture sizes and wall pieces. */
export function useMasonryColour(material,recipe,options) {
  if(!material?.isMeshStandardMaterial || installed.has(material) ||
      material.transparent || material.transmission || material.alphaTest ||
      material.alphaHash || material.alphaToCoverage)
    throw new TypeError('Expected an opaque standard material without masonry colour');
  const {palette='classic',...wall}=options??{};
  if(palette!=='classic' && palette!=='cross')throw new RangeError('Unknown masonry palette');
  const {key,words}=limestoneJoints(recipe);
  const restore=Object.keys(wall).length?selectProgram(material,wall):undefined;
  const compile=material.onBeforeCompile, cache=material.customProgramCacheKey;
  const name=cache.call(material)+'-osage-masonry-colour-v1'+(palette==='cross'?'-cross':'');
  material.customProgramCacheKey=()=>name;
  material.onBeforeCompile=function(shader,renderer) {
    compile.call(this,shader,renderer);
    if(!shader.fragmentShader.includes(flag))throw Error('Unsupported masonry colour shader');
    shader.uniforms.osageStoneKey={value:key};
    shader.uniforms.osageJoints={value:words};
    // Defines already participate in the WebGL program key. Three
    // reuses the most recent uniform dictionary when switching back.
    if(this.defines.OSAGE_MASONRY_REPEAT)return;
    shader.fragmentShader=shaderCode(palette)+shader.fragmentShader.replace(flag,apply);
  };
  installed.add(material);
  material.needsUpdate=true;
  let active=true;
  return ()=>{
    if(!active)return;
    active=false;
    restore?.();
    installed.delete(material);
    material.onBeforeCompile=compile;
    material.customProgramCacheKey=cache;
    material.needsUpdate=true;
  };
}
