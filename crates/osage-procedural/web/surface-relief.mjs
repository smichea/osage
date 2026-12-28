// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {finish,limestoneJoints} from './surface-recipes.mjs';

// Preserve the normal-map branches of Three's MeshStandardMaterial.
// The displacement is the full black-to-white height in scene units.
const flag='#include <normal_fragment_maps>';
const nativeTaps=`
  vec2 slope = bumpScale / span * vec2(
    textureGrad(bumpMap, uv+u, dx, dy).r - textureGrad(bumpMap, uv-u, dx, dy).r,
    textureGrad(bumpMap, uv+v, dx, dy).r - textureGrad(bumpMap, uv-v, dx, dy).r
  );`;

// Two probes on the principal axis of the UV footprint. Its direction
// is independent of which screen edge is longer. Their sum is invariant
// under a sign flip, and the separation vanishes for circular footprints.
export const surfaceProbes=`
vec3 osageProbes(vec2 dx, vec2 dy, float side) {
  vec2 diag = dx*dx + dy*dy;
  vec2 axes = vec2(diag.x-diag.y, 2.0*(dx.x*dx.y + dy.x*dy.y));
  float major2 = max(1e-25, max(dot(dx,dx),dot(dy,dy)));
  float cosine = clamp(axes.x/max(length(axes),1e-25), -1.0, 1.0);
  vec2 axis = sqrt(0.5*major2*(1.0 + vec2(cosine,-cosine)));
  if (axes.y < 0.0) axis.y = -axis.y;
  float ratio = abs(dx.x*dy.y - dx.y*dy.x) / major2;
  vec2 offsetUV = 0.25*axis*(1.0 - smoothstep(0.5, 0.8, ratio));
  // Only the level depends on the resident size. The sampler still
  // applies the floor used by the progressive texture stream.
  float lod = log2(side*sqrt(major2)*max(ratio,1.0/3.0));
  return vec3(offsetUV, lod);
}
`;

const pairedTaps=`
  vec3 probes = osageProbes(dx, dy, float(textureSize(bumpMap,0).x));
  vec2 offsetUV = probes.xy;
  float lod = probes.z;
  vec2 slope = 0.5*bumpScale / span * vec2(
    (textureLod(bumpMap,uv+u-offsetUV,lod).r + textureLod(bumpMap,uv+u+offsetUV,lod).r) -
    (textureLod(bumpMap,uv-u-offsetUV,lod).r + textureLod(bumpMap,uv-u+offsetUV,lod).r),
    (textureLod(bumpMap,uv+v-offsetUV,lod).r + textureLod(bumpMap,uv+v+offsetUV,lod).r) -
    (textureLod(bumpMap,uv-v-offsetUV,lod).r + textureLod(bumpMap,uv-v+offsetUV,lod).r)
  );`;

// The two Y probes straddle a height step and a bevel, repeated every
// eighth of the material. Remove the bilinear slope already in the maps.
const courseSlope=`
  float footprint = 1024.0 * max(length(dx),length(dy));
  if (osageCourse[0].y > 0.0 && footprint < 8.0) {
    vec2 grid = fract(uv)*8.0;
    int row = int(grid.y) & 7;
    float centre = (fract(grid.y + 0.5) - 0.5) * 128.0;
    float x = grid.x + float(row & 1)*0.5;
    // The correction reaches less than 30 recipe units. Even with
    // a 16-unit shift, the contributing edge rounds to this column.
    int col = int(x + 0.5);
    uint bits = osageEnds[row >> 1] >> uint((row & 1)*16 + (col & 7)*2);
    float end = (x - float(col))*128.0 - (float(bits & 3u) - 1.0)*16.0;
    float gain = 0.75 * (1.0 - smoothstep(2.0, 8.0, footprint))*bumpScale/255.0;
    if (abs(centre) < 24.0 + 512.0*span.y) {
      vec2 d = abs(centre + vec2(512.0,-512.0)*span.y);
      vec2 t = d - osageCourse[0].x;
      vec2 fine = 79.0*clamp(0.5 + t*0.25, 0.0, 1.0)
                + 45.0*clamp((t + 2.0)/6.0, 0.0, 1.0);
      vec2 delta = osageCourse[0].y*fine
                 + osageCourse[0].z*clamp(1.5 - d/16.0, 0.0, 1.0)
                 + osageCourse[1].x*clamp(1.5 - d/8.0, 0.0, 1.0)
                 + osageCourse[1].y*clamp(1.5 - d/4.0, 0.0, 1.0)
                 + osageCourse[1].z*clamp(2.5 - d/4.0, 0.0, 1.0);
      slope.y += gain*(delta.x - delta.y)*smoothstep(0.0, 4.0, abs(end))/span.y;
    }
    if (abs(end) < 24.0 + 512.0*span.x) {
      vec2 d = abs(end + vec2(512.0,-512.0)*span.x);
      // The end profile is 2.7 times narrower. Its missing height
      // fits one coarse texel even at pitch four.
      float inner = 79.0*osageCourse[0].x/5.4 + 45.0*clamp((osageCourse[0].x + 1.3)/6.0, 0.0, 1.0);
      float deficit = osageCourse[1].y + 2.0*osageCourse[1].z;
      vec2 delta = osageCourse[0].y*inner*clamp((d-1.0)*0.5, 0.0, 1.0)
         + (osageCourse[0].z*clamp(1.5 - d/16.0, 0.0, 1.0)
          + osageCourse[1].x*clamp(1.5 - d/8.0, 0.0, 1.0)
          + deficit*clamp(1.5 - d/4.0, 0.0, 1.0))/2.7;
      slope.x += gain*(delta.x - delta.y)*smoothstep(2.0, 8.0, abs(centre))/span.x;
    }
  }`;

function courseLevel(map) {
  return Math.log2((map.image?.width??0)/64)-(map.userData?.osageMipFloor??0);
}

// Each weight has radius one around octave 0, 1 or 2. Distinguish an
// absent map so that a transition to a full tile also updates USE_BUMPMAP.
function courseMode(map) {
  if(!map)return 2;
  const q=courseLevel(map);
  return q<=-1 || q>=3 ? 1 : 0;
}

const selectors=new WeakMap();

function setMode(material,mode) {
  if(material.defines.OSAGE_COURSE_PLAIN!==mode) {
    material.defines.OSAGE_COURSE_PLAIN=mode;
    material.needsUpdate=true;
  }
}

function selectCourses(material) {
  if('OSAGE_COURSE_PLAIN' in material.defines)
    throw new TypeError('OSAGE_COURSE_PLAIN is already in use');
  const before=material.onBeforeRender;
  // Keep the define in one position while other material hooks toggle
  // their own defines. r187 includes insertion order in the program key.
  material.defines.OSAGE_COURSE_PLAIN=courseMode(material.bumpMap);
  const selector={pass:null};
  selectors.set(material,selector);
  material.onBeforeRender=function(renderer){
    before.apply(this,arguments);
    const pass=selector.pass;
    if(pass && this===material) {
      checkBinding(pass);
      if(pass.renderer && pass.renderer!==renderer)
        throw Error('Limestone renderer changed during warm-up');
      pass.renderer=renderer;
      pass.targets.add(renderer.getRenderTarget());
      setMode(this,pass.mode);
    } else {
      setMode(this,courseMode(this.bumpMap));
    }
  };
  return ()=>{
    selectors.delete(material);
    material.onBeforeRender=before;
    delete material.defines.OSAGE_COURSE_PLAIN;
  };
}

function checkBinding({material,selector,map,bumpMap,roughnessMap,level}) {
  if(selectors.get(material)!==selector || material.map!==map ||
     material.bumpMap!==bumpMap || material.roughnessMap!==roughnessMap ||
     courseLevel(bumpMap)!==level)
    throw Error('Limestone binding changed during warm-up');
}

/** Call draw twice during loading, first with the opposite program on
 * each specialized source, then with its actual program. Supply a stable
 * batch with detailed maps already attached. Submit all intended targets
 * synchronously on the same renderer each time. Refresh cached mirrors
 * on both draws. The first draw can write incorrect pixels.
 * The caller owns pass state and must keep both draws off the live view.
 * The callbacks cannot detect a target absent from both draws, measure
 * driver readiness or confirm visible fragments. */
export function warmLimestoneRelief(materials,draw) {
  if(!Array.isArray(materials) || !materials.length || new Set(materials).size!==materials.length ||
     typeof draw!=='function')throw new TypeError('Expected distinct limestone sources and a draw function');
  const passes=Array.from(materials,material=>{
    const selector=selectors.get(material);
    if(!selector || selector.pass || !material.bumpMap?.isTexture)
      throw new TypeError('Expected an idle specialized limestone source with a bump map');
    const {map,bumpMap,roughnessMap}=material;
    const level=courseLevel(bumpMap);
    if(!Number.isFinite(level))throw new TypeError('Expected a resident limestone tile');
    return {material,selector,map,bumpMap,roughnessMap,level,
      mode:courseMode(bumpMap),renderer:null,targets:null};
  });
  let disposed=false;
  function invalidate(){disposed=true;}
  try {
    for(const pass of passes){
      pass.selector.pass=pass;
      pass.material.addEventListener('dispose',invalidate);
    }
    for(let i=0;i<2;i++){
      for(const pass of passes){
        pass.mode=1-pass.mode;
        pass.previous=pass.targets;
        pass.targets=new Set();
      }
      const result=draw();
      if(typeof result?.then==='function'){
        Promise.resolve(result).catch(()=>{});
        throw new TypeError('Expected a synchronous loading draw');
      }
      if(disposed)throw Error('Limestone source disposed during warm-up');
      for(const pass of passes){
        checkBinding(pass);
        const {targets,previous}=pass;
        if(!targets.size)throw Error('Loading draw missed a limestone source');
        // A cached reflection can silently skip just the second pass.
        if(previous && (targets.size!==previous.size || [...targets].some(t=>!previous.has(t))))
          throw Error('Limestone targets changed during warm-up');
      }
    }
  } finally {
    for(const {material,selector} of passes){
      selector.pass=null;
      material.removeEventListener('dispose',invalidate);
      if(selectors.get(material)===selector)setMode(material,courseMode(material.bumpMap));
    }
  }
}

function courseUniform(material,edge) {
  const weights=new Float32Array(6);
  weights[0]=edge;
  // Integrated deficit of a straight joint relative to a flat face.
  const deficit=79*edge+45*(edge+1);
  // At pitch four the bevel spans two cells. Fold the small remaining
  // tail into the second cell to preserve the integrated deficit.
  const inner=(79*Math.min(4,edge)+45*(4-(6-edge)**2/12))/4;
  const outer=deficit/4-inner;
  return {get value(){
    const map=material.bumpMap;
    // At a promotion both log2(side) and the minimum mip increase by
    // one. Blend the same two residuals as the underlying mip pair.
    const q=map?courseLevel(map):-Infinity;
    const a=Math.max(0,1-Math.abs(q)), b=Math.max(0,1-Math.abs(q-1));
    // At 256 the map already describes most of the profile. A full
    // correction there made small camera translations less stable.
    const c=.5*Math.max(0,1-Math.abs(q-2));
    weights[1]=a+b+c;
    weights[2]=a*deficit/16;
    weights[3]=b*deficit/8;
    weights[4]=c*(inner-outer);
    weights[5]=c*outer;
    return weights;
  }};
}

const gradient=(taps,correction)=>`
#if defined(USE_BUMPMAP) && !defined(USE_NORMALMAP_OBJECTSPACE) && !defined(USE_NORMALMAP_TANGENTSPACE)
{
  #if defined(OSAGE_AGGREGATE_FRAME) && defined(USE_MAP)
    vec2 uv = osageUV, dx = osageDx, dy = osageDy;
  #else
    vec2 uv = vBumpMapUv;
    vec2 dx = dFdx(uv), dy = dFdy(uv);
  #endif
  // One projected pixel or one cell of the finest procedural recipe.
  // Never derive this support from the currently resident level.
  vec2 span = max(sqrt(dx*dx + dy*dy), vec2(1.0/512.0));
  vec2 u = vec2(0.5*span.x, 0.0), v = vec2(0.0, 0.5*span.y);
  ${taps}${correction}
  vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
  vec3 x = cross(py, normal), y = cross(normal, px);
  float area = dot(px, x) * faceDirection;
  if (abs(area) > max(1e-20, 1e-6 * length(px) * length(py))) {
    vec3 grad = (dot(slope, dx)*x + dot(slope, dy)*y) / area;
    normal = normalize(normal - grad);
  }
}
#else
#include <normal_fragment_maps>
#endif
`;

const installed=new WeakSet();

/** Interpret a procedural bump map as a height in metres. Install on
 * the source material before making lighting variants. Detach in reverse
 * order after disposing variants. A missing map leaves shading alone.
 * The paired filter targets square procedural tiles on renderers where
 * explicit gradients are expensive. Select it only after measurement. */
export function useMetricRelief(material,metres,filter='native') {
  return install(material,metres,filter);
}

/** Recover joints on magnified version 2 limestone. Bind only
 * the matching recipe's detailed maps, including during mip transitions.
 * As with metric relief, multiply bumpScale by the stream's reliefScale.
 * With {specialize:true}, use warmLimestoneRelief or draw both full
 * and coarse tiles for each target before presentation. Direct draws
 * and compile() bypass the material's program selection callback.
 * Detaching releases compiled programs via material.dispose(). Textures
 * remain with their owner. Dispose lighting variants before detaching. */
export function useLimestoneRelief(material,recipe,filter='native',{specialize=false}={}) {
  if(recipe?.version!==2 || recipe.material!=='limestone')
    throw new RangeError('Expected version 2 limestone');
  if(typeof specialize!=='boolean')throw new TypeError('Expected a boolean specialize option');
  const {reliefMetres,wear}=finish(recipe);
  return install(material,reliefMetres,filter,3.8+wear,limestoneJoints(recipe).words,specialize);
}

function install(material,metres,filter,edge,joints,specialize=false) {
  if(!material?.isMeshStandardMaterial || installed.has(material))
    throw new TypeError('Expected an unbound standard material');
  if(!Number.isFinite(metres) || metres<0)throw new RangeError('Invalid relief height');
  if(filter!=='native' && filter!=='paired')throw new RangeError('Invalid relief filter');
  const taps=filter==='paired'?pairedTaps:nativeTaps;
  const plain=gradient(taps,''), fragment=edge?gradient(taps,courseSlope):plain;
  const compile=material.onBeforeCompile, key=material.customProgramCacheKey;
  const name=key.call(material)+'-osage-metric-relief-v3-'+filter+
    (edge?'-courses-v1':'')+(specialize?'-specialized':'');
  const scale=material.bumpScale;
  const restoreSelector=specialize?selectCourses(material):null;
  let bound=false;
  function released(){
    bound=false;
    material.removeEventListener('dispose',released);
  }
  material.customProgramCacheKey=()=>name;
  material.onBeforeCompile=function(shader,renderer) {
    compile.call(this,shader,renderer);
    if(!shader.fragmentShader.includes(flag))throw Error('Unsupported surface normal shader');
    if(filter==='paired' && !shader.fragmentShader.includes(surfaceProbes))
      shader.fragmentShader=surfaceProbes+shader.fragmentShader;
    let selected=plain;
    if(edge) {
      if(this===material && !bound) {
        bound=true;
        material.addEventListener('dispose',released);
      }
      // On a cache hit r187 can use the dictionary from the last variant.
      // Keep bindings available even while the shader has no joint code.
      shader.uniforms.osageEnds={value:joints};
      shader.uniforms.osageCourse=courseUniform(this,edge);
      // A lighting clone without the selector uses the complete shader
      // and its own live weights, independent of the source's texture.
      if(!specialize || !this.defines.OSAGE_COURSE_PLAIN) {
        selected=fragment;
        shader.fragmentShader='uniform vec3 osageCourse[2]; uniform highp uvec4 osageEnds;\n'+shader.fragmentShader;
      }
    }
    shader.fragmentShader=shader.fragmentShader.replace(flag,selected);
  };
  installed.add(material);
  material.bumpScale=metres;
  material.needsUpdate=true;
  let active=true;
  return ()=>{
    if(!active)return;
    active=false;
    installed.delete(material);
    restoreSelector?.();
    material.onBeforeCompile=compile;
    material.customProgramCacheKey=key;
    material.bumpScale=scale;
    material.needsUpdate=true;
    // r187 can otherwise reuse this material's cached program with the
    // previous wear uniform or with a different uniform dictionary.
    if(bound)material.dispose();
  };
}
