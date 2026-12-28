// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';
import {surfaceColourRows} from './surface.mjs';
import {finish} from './surface-recipes.mjs';
import {surfaceProbes} from './surface-relief.mjs';

/** One asynchronous bake per unique finish. The caller shares its result
 * across meshes and can cancel the job when the owning scene goes away. */
export function bakeSurface(recipe, size, signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const worker = new Worker(new URL('./surface-worker.mjs', import.meta.url), {type:'module'});
    function done(callback, value) {
      worker.terminate();
      signal?.removeEventListener('abort', abort);
      callback(value);
    }
    function abort() { done(reject, signal.reason); }
    signal?.addEventListener('abort', abort, {once:true});
    worker.onmessage = event => done(resolve, event.data);
    worker.onerror = event => done(reject, new Error(event.message || 'Surface bake failed'));
    worker.onmessageerror = () => done(reject, new Error('Surface transfer failed'));
    try { worker.postMessage({recipe, size}); }
    catch (error) { done(reject, error); }
  });
}

/** Hand the exact pyramid to Three. No automatic mip generation or sRGB
 * conversion. RG shares one allocation for bump (R) and roughness (G). */
export function surfaceMaps(tile, deviceLimit = 1, detailed = true, maxAnisotropy = 4) {
  if(!Number.isSafeInteger(maxAnisotropy) || maxAnisotropy<1)
    throw new RangeError('Invalid surface anisotropy');
  function texture(channel, format) {
    const mips = tile.levels.map(l => ({width:l.size, height:l.size, data:l[channel]}));
    const {width, height, data} = mips[0];
    const map = new T.DataTexture(data, width, height, format);
    map.mipmaps = mips;
    map.wrapS = map.wrapT = T.RepeatWrapping;
    map.magFilter = T.LinearFilter;
    map.minFilter = T.LinearMipmapLinearFilter;
    map.anisotropy = Math.min(maxAnisotropy, Math.max(1, deviceLimit));
    map.needsUpdate = true;
    return map;
  }
  if(tile.levels[0].plane) {
    if(tile.levels.some(l=>l.plane?.byteLength!==l.size*l.size*(detailed?4:2)))
      throw new RangeError('Unexpected surface plane layout');
    const map=texture('plane',detailed?T.RGBAFormat:T.RGFormat);
    return {map,relief:detailed?map:null,dispose(){map.dispose();}};
  }
  const map = texture('colour', T.RGBAFormat);
  const relief = detailed ? texture('relief', T.RGFormat) : null;
  return {map, relief, dispose() { map.dispose(); relief?.dispose(); }};
}

const prepared=new WeakSet();
const paired=new WeakSet();
const mapFlag='#include <map_fragment>';
const roughFlag='#include <roughnessmap_fragment>';

// Two perpendicular shears in a frame turned by 13 degrees. Differentiate
// each at the pixel centre. Differencing the displaced coordinates across
// a 2x2 quad changes the filter when the camera moves by one pixel.
const aggregateFrame=`
      const vec2 grainT = vec2(0.9743700648, 0.2249510543);
      const vec2 grainN = vec2(-grainT.y, grainT.x);
      vec2 osageUV = vMapUv;
      float grainX = 0.8 * dot(grainN, osageUV) + osagePhase.x;
      osageUV += grainT * (0.3375 * sin(grainX));
      float grainY = -0.8 * dot(grainT, osageUV) + osagePhase.y;
      osageUV += grainN * (0.3375 * sin(grainY));
      vec2 slopes = vec2(0.27 * cos(grainX), -0.27 * cos(grainY));
      vec2 osageDx = dFdx(vMapUv), osageDy = dFdy(vMapUv);
      osageDx += grainT * (slopes.x * dot(grainN, osageDx));
      osageDx += grainN * (slopes.y * dot(grainT, osageDx));
      osageDy += grainT * (slopes.x * dot(grainN, osageDy));
      osageDy += grainN * (slopes.y * dot(grainT, osageDy));
`;

// The two planes returned by surfaceMaps have matching UVs and levels.
// A packed read supplies the colour and roughness together.
function sampleChannels(shader,colour,{packed=false,varied=false,filter=true}={}) {
  const {fragmentShader:source}=shader;
  if(!source.includes(mapFlag) || !source.includes(roughFlag))
    throw Error('Unsupported surface channel shader');
  const derivatives=varied?'osageDx, osageDy':'dFdx(osageUV), dFdy(osageUV)';
  const centre=filter?`
      vec3 pair = osageProbes(${derivatives}, float(textureSize(map,0).x));
      vec4 osageTile = 0.5 * (textureLod(map, osageUV-pair.xy, pair.z) +
                              textureLod(map, osageUV+pair.xy, pair.z));
`:'vec4 osageTile = textureGrad(map, osageUV, osageDx, osageDy);';
  const read=`
    #ifdef USE_MAP
      ${varied?aggregateFrame:'vec2 osageUV = vMapUv;'}
      ${centre}
      ${colour}
    #endif
  `;
  const rough=`
    float roughnessFactor = roughness;
    #ifdef USE_ROUGHNESSMAP
      roughnessFactor *= ${packed?'osageTile.g':`0.5 * (
        textureLod(roughnessMap, osageUV-pair.xy, pair.z).g +
        textureLod(roughnessMap, osageUV+pair.xy, pair.z).g)`};
    #endif
  `;
  shader.fragmentShader=(varied?'#define OSAGE_AGGREGATE_FRAME\nuniform vec2 osagePhase;\n':'')+
    (filter && !source.includes(surfaceProbes)?surfaceProbes:'')+
    source.replace(mapFlag,read).replace(roughFlag,rough);
}

/** Filter the colour and roughness of an opaque procedural tile together.
 * Bind both maps from the same detailed surfaceMaps result, with matching
 * transforms. Install on the source before making lighting variants.
 * Either hook order works with useSurfacePlane and useMetricRelief. */
export function usePairedChannels(material) {
  if(!material?.isMeshStandardMaterial || paired.has(material) || material.transparent ||
      material.transmission || material.alphaTest || material.alphaHash || material.alphaToCoverage)
    throw new TypeError('Expected an opaque standard material without paired channels');
  const compile=material.onBeforeCompile, key=material.customProgramCacheKey;
  const name=key.call(material)+'-osage-paired-channels-v1';
  material.customProgramCacheKey=()=>name;
  material.onBeforeCompile=function(shader,renderer) {
    compile.call(this,shader,renderer);
    if(this.map && !prepared.has(material))
      sampleChannels(shader,'diffuseColor *= osageTile;');
  };
  paired.add(material);
  material.needsUpdate=true;
  let active=true;
  return ()=>{
    if(!active)return;
    active=false;
    paired.delete(material);
    material.onBeforeCompile=compile;
    material.customProgramCacheKey=key;
    material.needsUpdate=true;
  };
}

// The unbound variant has no vMapUv. Reuse the same metric UV0 and
// evaluate derivatives before wrapping to avoid seams at each repeat.
function previewShader(shader) {
  const flag='#include <uv_vertex>';
  if(!shader.vertexShader.includes(flag))throw Error('Unsupported surface UV shader');
  const varying='varying vec2 osagePreviewUv;\n';
  shader.vertexShader=varying+shader.vertexShader.replace(flag,flag+'\n osagePreviewUv = uv;');
  shader.fragmentShader=varying+`
    uniform sampler2D osagePreviewMap;
    uniform vec4 osagePreviewRect;
    uniform vec2 osagePreviewMean;
    uniform float osagePreviewWidth;
    vec2 osagePreviewColour() {
      vec2 span = fwidth(osagePreviewUv) * osagePreviewWidth;
      float weight = clamp(2.0 - max(span.x, span.y), 0.0, 1.0);
      if (osagePreviewWidth == 0.0) return osagePreviewMean;
      vec2 at = osagePreviewRect.xy + fract(osagePreviewUv) * osagePreviewRect.zw;
      return mix(osagePreviewMean, texture2D(osagePreviewMap, at).rg, weight);
    }
  `+shader.fragmentShader;
}

/** Install once on the opaque source material, before preparing any
 * static light variants. Detach all maps and variants before undoing.
 * Undo releases compiled source programs through material.dispose().
 * Vary aggregate only on continuous UVs with coincident packed maps. */
export function useSurfacePlane(material,recipe,detailed,preview,{varyAggregate=false}={}) {
  if(!material?.isMeshStandardMaterial || material.map || material.bumpMap || material.roughnessMap ||
      material.transparent || material.transmission ||
      material.alphaTest || material.alphaHash || material.alphaToCoverage ||
      prepared.has(material) || typeof detailed!=='boolean')
    throw new TypeError('Expected an unbound opaque standard material');
  if(typeof varyAggregate!=='boolean' || (varyAggregate && (recipe.material!=='aggregate' || preview)))
    throw new TypeError('Expected continuous aggregate without an atlas preview');
  const seed=varyAggregate?finish(recipe).key:0;
  const phase=varyAggregate?new T.Vector2(seed&1023,(seed>>>10)&1023).multiplyScalar(Math.PI/512):null;
  const [green,blue]=surfaceColourRows(recipe).map(([a,b,c])=>new T.Vector3(a,b,c/255));
  const slot=preview?.get(recipe);
  const compile=material.onBeforeCompile, key=material.customProgramCacheKey;
  const name=key.call(material)+(detailed?'-osage-rgba-plane-v1':'-osage-rg-plane-v1')+
    (slot?'-preview-v1':'')+(phase?'-aggregate-frame-v1':'');
  let bound=false;
  function released(){
    bound=false;
    material.removeEventListener('dispose',released);
  }
  material.customProgramCacheKey=()=>name;
  material.onBeforeCompile=function(shader,renderer) {
    compile.call(this,shader,renderer);
    if(!shader.fragmentShader.includes(mapFlag))throw Error('Unsupported surface colour shader');
    if(this===material && !bound){
      bound=true;
      material.addEventListener('dispose',released);
    }
    shader.uniforms.osageGreen={value:green};
    shader.uniforms.osageBlue={value:blue};
    if(phase)shader.uniforms.osagePhase={value:phase};
    // Three r187 caches several programs but keeps one uniform dictionary
    // per material. Eviction can reuse the previous preview program with
    // the most recently compiled dictionary. Keep bindings in both, but
    // declare and sample the extra texture only in the fallback program.
    if(slot)Object.assign(shader.uniforms,{
      osagePreviewMap:slot.sampler,osagePreviewWidth:slot.scale,
      osagePreviewRect:{value:slot.region},osagePreviewMean:{value:slot.mean},
    });
    const showPreview=slot && !this.map;
    if(showPreview)previewShader(shader);
    const filter=!!this.map && detailed && paired.has(material);
    const sample=showPreview?'osagePreviewColour()':
      (filter || phase?'osageTile':'texture2D(map, vMapUv)')+(detailed?'.ba':'.rg');
    const colour=`
      vec3 planeValue = vec3(${sample}, 1.0);
      diffuseColor.rgb *= clamp(vec3(planeValue.x, dot(osageGreen, planeValue),
                                     dot(osageBlue, planeValue)), 0.0, 1.0);
    `;
    if(filter || phase)sampleChannels(shader,colour,{packed:true,varied:!!phase,filter});
    else shader.fragmentShader=shader.fragmentShader.replace(mapFlag,showPreview?colour:'#ifdef USE_MAP\n'+colour+'\n#endif');
    shader.fragmentShader='uniform vec3 osageGreen;\nuniform vec3 osageBlue;\n'+shader.fragmentShader;
  };
  prepared.add(material);
  material.needsUpdate=true;
  let active=true;
  return ()=>{
    if(!active)return;
    active=false;
    prepared.delete(material);
    material.onBeforeCompile=compile;
    material.customProgramCacheKey=key;
    material.needsUpdate=true;
    // On the same material r187 may reuse the program and its old
    // decoder uniforms without ever invoking the next compile hook.
    if(bound)material.dispose();
  };
}
