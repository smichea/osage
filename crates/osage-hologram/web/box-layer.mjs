// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';
import {boxBatch,boxDraw} from './box-batches.mjs';

const unit=new T.BoxGeometry(2,2,2);
const retained=new WeakMap();
const lightMaterials=new WeakSet();

// Removing a shared attribute with a temporary geometry would also
// invalidate the source's WebGL buffer. Keep its identity until the
// source itself is disposed. Only one active chart may use this slot.
function available(source,owner) {
  const slot=retained.get(source);
  const uv=source.attributes.osageFaceUV;
  if(!slot)return uv===undefined;
  return uv===slot.attribute && uv.array===slot.array && uv.itemSize===2 &&
    !uv.normalized && (!slot.owner || slot.owner===owner);
}

function bindChart(entry,owner) {
  const {source,coordinates}=entry;
  let slot=retained.get(source);
  if(!slot) {
    slot={attribute:new T.BufferAttribute(coordinates,2),array:coordinates};
    retained.set(source,slot);
    source.setAttribute('osageFaceUV',slot.attribute);
  } else if(slot.array!==coordinates && coordinates.some((x,i)=>x!==slot.array[i])) {
    // Keep an inactive layer's own values intact for a later apply().
    slot.attribute.array=slot.array=coordinates;
    slot.attribute.needsUpdate=true;
  } else {
    // Reuse the existing CPU array for an identical bake as well.
    entry.coordinates=slot.array;
  }
  slot.owner=owner;
}

// All of these views are private to the same layer and die together.
// The first copy owns independent buffers so disposal can never delete
// the caller's index, normals, positions or material coordinates.
function temporaryShape(source,copies) {
  if(!copies)return source.clone();
  const first=copies.get(source);
  if(!first) {
    const shape=new T.BufferGeometry().copy(source);
    copies.set(source,shape);
    return shape;
  }
  const view=new T.BufferGeometry();
  view.setIndex(first.index);
  for(const [name,attr] of Object.entries(first.attributes))
    if(name!=='osageFaceUV')view.setAttribute(name,attr);
  view.groups=first.groups;
  view.drawRange=first.drawRange;
  view.boundingBox=first.boundingBox;
  view.boundingSphere=first.boundingSphere;
  view.userData=first.userData;
  view.name=first.name;
  return view;
}

function opaque(mesh,m) {
  for(let node=mesh;node;node=node.parent)if(!node.visible)return false;
  return m?.isMeshStandardMaterial && m.visible && m.colorWrite && !m.wireframe &&
    !m.transparent && !m.transmission && !m.alphaTest && !m.alphaHash &&
    !m.displacementMap && !m.clippingPlanes?.length && m.side===T.FrontSide;
}

function capture(mesh) {
  const g=mesh.geometry, m=mesh.material;
  if(!mesh.isMesh || mesh.isSkinnedMesh || mesh.isBatchedMesh || mesh.isInstancedMesh ||
      mesh.morphTargetInfluences || !opaque(mesh,m) ||
      g.type!=='BoxGeometry' || !available(g) || lightMaterials.has(m) ||
      g.attributes.position?.count!==24 || g.attributes.normal?.count!==24 ||
      g.index?.count!==36 || g.drawRange.start || g.drawRange.count<36)
    throw new TypeError('Expected an opaque static box');
  mesh.updateWorldMatrix(true,false);
  const matrix=mesh.matrixWorld.clone(), a=matrix.elements;
  if(!a.every(Number.isFinite) || [1,2,3,4,6,7,8,9,11].some(i=>a[i]!==0) || a[15]!==1)
    throw new RangeError('Expected axis-aligned world transform');
  const {width,height,depth}=g.parameters;
  const half=[width,height,depth].map(x=>Math.fround(x/2));
  if(!half.every(x=>Number.isFinite(x) && x>0))throw new RangeError('Invalid box dimensions');
  for(let i=0;i<36;i++) {
    if(g.index.getX(i)!==unit.index.getX(i))throw new TypeError('Modified box topology');
  }
  for(const name of ['position','normal']) {
    const attr=g.attributes[name], ref=unit.attributes[name];
    for(let i=0;i<24;i++)for(let j=0;j<3;j++){
      const expected=ref.getComponent(i,j)*(name==='position'?half[j]:1);
      if(attr.getComponent(i,j)!==expected)throw new TypeError('Modified box shape');
    }
  }
  const box=[-1,1].flatMap(sign=>half.map((x,k)=>a[k+12]+sign*Math.abs(a[5*k])*x));
  return {mesh,source:g,material:m,matrix,box};
}

function chartCoordinates({matrix},offset,charts,width,height,texels) {
  const uv=texels?new Uint16Array(48):new Float32Array(48);
  for(let i=0;i<24;i++) {
    const face=i>>2;
    const mirrored=matrix.elements[(face>>1)*5]<0;
    const chart=charts[offset+(mirrored ? face^1 : face)];
    function along(axis) {
      const corner=unit.attributes.position.getComponent(i,axis);
      return corner*matrix.elements[axis*5]>0 ? 1 : 0;
    }
    const x=chart.x+along(chart.u)*chart.w, y=chart.y+along(chart.v)*chart.h;
    uv[2*i]=texels?x:x/width;
    uv[2*i+1]=texels?y:y/height;
  }
  return uv;
}

function variant(source,uniforms) {
  const m=source.clone();
  lightMaterials.add(m);
  const key=source.customProgramCacheKey();
  const paged=!!uniforms.osageBoxPage, texels=!!uniforms.osageBoxSize;
  m.customProgramCacheKey=()=>key+(paged?'-osage-box-pages-v1':'-osage-box-light-v1')+
    (texels?'-texels':'');
  m.onBeforeCompile=function(shader,renderer) {
    source.onBeforeCompile.call(this,shader,renderer);
    const vertex='#include <project_vertex>', begin='#include <lights_fragment_begin>';
    const end='#include <lights_fragment_end>';
    const light='getDirectionalLightInfo( directionalLight, directLight );';
    const chunk=T.ShaderChunk.lights_fragment_begin;
    if(!shader.vertexShader.includes(vertex) || !shader.fragmentShader.includes(begin) ||
       !shader.fragmentShader.includes(end) || !chunk.includes(light))
      throw new Error('Unsupported lighting shader');
    Object.assign(shader.uniforms,uniforms);
    const uv='varying vec2 vOsageFace;\n';
    shader.vertexShader=uv+'attribute vec2 osageFaceUV;\n'+
      (texels?'uniform vec2 osageBoxSize;\n':'')+
      shader.vertexShader.replace(vertex,vertex+'\n vOsageFace = osageFaceUV'+
        (texels?' / osageBoxSize':'')+';');
    // Keep material shading live. Only the matching directional light
    // receives this static shadow. Do not mask emissive or local lights.
    shader.fragmentShader=uv+`
      uniform sampler2D osageBoxMap;
      uniform vec2 osageBoxStrength;
      uniform vec3 osageBoxSun;
    `+(paged?`
      uniform vec4 osageBoxPage;
      vec2 osageFaceAddress() {
        vec2 p = clamp(vOsageFace * osageBoxPage.xy - 0.5, vec2(0.), osageBoxPage.xy - 1.);
        float side = osageBoxPage.z;
        vec2 cell = floor(p / side);
        vec2 page = floor(texelFetch(osageBoxMap, ivec2(cell), 0).rg * 255. + 0.5);
        vec2 at = page * (side + 1.) + (p - cell * side) + vec2(0.5, 0.5 + osageBoxPage.w);
        return at / vec2(textureSize(osageBoxMap, 0));
      }
    `:'')+shader.fragmentShader.replace(begin,`
      vec2 osageVisibility = mix(vec2(1.), texture2D(osageBoxMap,
        ${paged?'osageFaceAddress()':'vOsageFace'}).rg, osageBoxStrength);
    `+chunk.replace(light,light+`
      if (dot(directionalLight.direction, mat3(viewMatrix)*osageBoxSun) > .999999)
        directLight.color *= osageVisibility.g;
    `)).replace(end,end+'\n reflectedLight.indirectDiffuse *= osageVisibility.r;');
  };
  return m;
}

function layer(entries,field,signal,chartStorage,batch) {
  const {width,height,pixels,charts,sun,pages}=field;
  if(!(pixels instanceof Uint8Array) || pixels.length!==width*height*2 ||
      charts.length!==entries.length*6) throw new RangeError('Invalid box visibility packet');
  const map=new T.DataTexture(pixels,width,height,T.RGFormat);
  map.minFilter=map.magFilter=T.LinearFilter;
  map.needsUpdate=true;
  const strength=new T.Vector2(1,1);
  const uniforms={osageBoxMap:{value:map},osageBoxSun:{value:new T.Vector3(...sun)},
    osageBoxStrength:{value:strength}};
  if(pages)uniforms.osageBoxPage={value:new T.Vector4(pages.width,pages.height,pages.side,pages.rows)};
  const texels=chartStorage==='texels', w=pages?.width??width, h=pages?.height??height;
  if(texels)uniforms.osageBoxSize={value:new T.Vector2(w,h)};
  const owner=Symbol();
  const variants=new Map(), bindings=[], batches=[];
  let disposed=false;
  function restore() {
    for(const entry of entries) {
      const {mesh,source,material,geometry}=entry;
      const slot=retained.get(source);
      if(slot?.owner===owner)slot.owner=undefined;
      if(mesh.geometry===geometry)mesh.geometry=source;
      if(mesh.material===variants.get(material))mesh.material=material;
    }
  }
  function release() {
    if(disposed)return;
    disposed=true;
    map.removeEventListener('dispose',release);
    signal?.removeEventListener('abort',dispose);
    restore();
    for(const {geometry,source} of entries)if(geometry!==source)geometry.dispose();
    for(const b of batches)b.dispose();
    batches.length=0;
    for(const [,m] of bindings)m.dispose();
  }
  function dispose() {
    if(!disposed)map.dispose();
  }
  function setStrength(ambient,direct) {
    if(disposed)throw new Error('Box light layer disposed');
    if(![ambient,direct].every(x=>Number.isFinite(x) && x>=0 && x<=1))
      throw new RangeError('Invalid visibility strength');
    strength.set(ambient,direct);
  }
  const claimed=new Set(), copies=chartStorage==='copy'?null:new Map();
  const groups=new Map();
  for(const [i,entry] of entries.entries()) {
    if(!groups.has(entry.material))groups.set(entry.material,[]);
    groups.get(entry.material).push(entry);
    const {source}=entry;
    const uv=chartCoordinates(entry,i*6,charts,w,h,texels);
    const slot=retained.get(source);
    if(chartStorage!=='copy' && !claimed.has(source) &&
       (!slot || slot.array.constructor===uv.constructor)) {
      claimed.add(source);
      entry.geometry=source;
      entry.coordinates=uv;
    } else {
      // Repeated shapes need distinct coordinates for each placement.
      entry.geometry=temporaryShape(source,copies).setAttribute('osageFaceUV',new T.BufferAttribute(uv,2));
    }
  }
  // Keep the relative order of opaque material ids for depth ties.
  for(const source of [...groups.keys()].sort((a,b)=>a.id-b.id)) {
    const make=()=>{
      const m=variant(source,uniforms);
      bindings.push([source,m]);
      return m;
    };
    const ordinary=make();
    variants.set(source,ordinary);
    const group=batch && boxBatch(groups.get(source),ordinary,make);
    if(group)batches.push(group);
  }
  // The pool can close or reject an upload independently of the scene.
  map.addEventListener('dispose',release);
  signal?.addEventListener('abort',dispose,{once:true});
  return {
    map,
    pages,
    bytes:pixels.byteLength,
    restore,
    dispose,
    setStrength,
    render:boxDraw(batches),
    // Keep an applied layer bound while surfaceStream replaces its
    // standard data textures. Other source edits still require apply.
    syncSurfaces() {
      if(disposed)throw new Error('Box light layer disposed');
      for(const [source,m] of bindings) {
        let changed=false;
        for(const name of ['map','bumpMap','roughnessMap']) {
          if(m[name]===source[name])continue;
          if(m[name]?.channel!==source[name]?.channel)changed=true;
          m[name]=source[name];
        }
        m.bumpScale=source.bumpScale;
        m.roughness=source.roughness;
        if(changed)m.needsUpdate=true;
      }
    },
    // Apply after the material stream changes its source maps. Refresh
    // each shared variant once, then swap complete geometry/material pairs.
    apply({ambient=1,direct=1}={}) {
      setStrength(ambient,direct);
      for(const {mesh,matrix,geometry,source,material,coordinates} of entries) {
        mesh.updateWorldMatrix(true,false);
        const slot=retained.get(source);
        if(!mesh.matrixWorld.equals(matrix) || !opaque(mesh,material) ||
            !available(source,owner) || (coordinates && slot && slot.array.constructor!==coordinates.constructor) ||
            (mesh.geometry!==source && mesh.geometry!==geometry) ||
            (mesh.material!==material && mesh.material!==variants.get(material))) {
          restore();
          throw new Error('Static box assembly changed');
        }
      }
      for(const [source,m] of bindings) {
        m.copy(source);
        m.needsUpdate=true;
      }
      for(const entry of entries) {
        const {mesh,geometry,material}=entry;
        if(entry.coordinates)bindChart(entry,owner);
        mesh.geometry=geometry;
        mesh.material=variants.get(material);
      }
    },
  };
}

/** Bake a set of opaque static Three.js boxes without mutating the scene.
 * Call apply only after the bake, restore before discarding source maps
 * and dispose on scene removal. Abort covers both preparation and use.
 * chartStorage defaults to 'copy'. 'uv' and 'texels' keep one extra
 * attribute on the source after first use, owned by that geometry.
 * With batch:true use layer.render(renderer,scene,camera) for a single
 * default-sorted WebGL view of immutable direct scene children. Use
 * renderer.render directly for nested rendering and custom passes. */
export async function prepareBoxLight(meshes,{chartStorage='copy',batch=false,...options}={},signal) {
  signal?.throwIfAborted();
  if(typeof batch!=='boolean')throw new TypeError('Invalid box batching option');
  if(!['copy','uv','texels'].includes(chartStorage))throw new RangeError('Invalid chart storage');
  const unique=[...new Set(meshes)];
  if(!unique.length || unique.length>512)throw new RangeError('Invalid box count');
  const entries=unique.map(capture);
  const worker=new Worker(new URL('./box-worker.mjs',import.meta.url),{type:'module'});
  let abort,timer;
  try {
    const field=await new Promise((resolve,reject)=>{
      abort=()=>reject(signal.reason);
      signal?.addEventListener('abort',abort,{once:true});
      worker.onmessage=e=>resolve(e.data);
      worker.onerror=worker.onmessageerror=e=>reject(new Error(e.message || 'Box visibility failed'));
      timer=setTimeout(()=>reject(new Error('Box visibility timed out')),30000);
      worker.postMessage({...options,boxes:entries.map(e=>e.box)});
    });
    signal?.throwIfAborted();
    return layer(entries,field,signal,chartStorage,batch);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort',abort);
    worker.terminate();
  }
}

/** Start alongside the surface stream. Keep drawing the source meshes.
 * After each pool.advance() and source rebind, call update(dt,changed)
 * with local presentation seconds. It returns null before binding or
 * after disposal, then a strength from 0 to 1. Keep updating after 1
 * to follow material changes. Dispose before releasing the assembly.
 * The pool reports upload errors. A failed bake or reservation leaves
 * the sources visible and reports through onError. */
export function streamBoxLight(pool,meshes,options,{
  duration=.2,minFreeBytes=0,signal,onError=e=>console.warn('Box light unavailable',e),
}={}) {
  if(!Number.isFinite(duration) || duration<0 || !Number.isSafeInteger(minFreeBytes) ||
      minFreeBytes<0 || typeof onError!=='function' || typeof pool?.pin!=='function')
    throw new RangeError('Invalid box light stream');
  const owner=new AbortController();
  let layer,pin,amount=null,elapsed=0;
  function dispose() {
    if(owner.signal.aborted)return;
    signal?.removeEventListener('abort',dispose);
    layer?.map.removeEventListener('dispose',dispose);
    owner.abort();
    layer=pin=undefined;
    amount=null;
  }
  signal?.throwIfAborted();
  signal?.addEventListener('abort',dispose,{once:true});
  const prepared=prepareBoxLight(meshes,options,owner.signal).then(result=>{
    if(owner.signal.aborted)return;
    layer=result;
    pin=pool.pin(layer.map,minFreeBytes);
    layer.map.addEventListener('dispose',dispose);
  }).catch(error=>{
    if(owner.signal.aborted)return;
    dispose();
    onError(error);
  });
  return {
    prepared,
    dispose,
    render(renderer,scene,camera) {
      return amount===null?renderer.render(scene,camera):layer.render(renderer,scene,camera);
    },
    get pending(){return !owner.signal.aborted && amount!==1;},
    update(dt,changed=true) {
      if(!Number.isFinite(dt) || dt<0)throw new RangeError('Invalid presentation interval');
      if(!pin?.current)return null;
      if(amount===null) {
        // Time spent waiting for the worker and the upload never consumes
        // the transition. A duration of zero explicitly opts into a cut.
        const initial=duration===0?1:0;
        try { layer.apply({ambient:initial,direct:initial}); }
        catch(error) { dispose(); throw error; }
        amount=initial;
      } else {
        if(changed)layer.syncSurfaces();
        if(amount<1 && dt>0) {
          elapsed+=dt;
          const t=elapsed/duration;
          // A sinusoidal ease-out slows the last change in deep shade.
          amount=t>=1-1e-12?1:Math.sin(t*Math.PI/2);
          layer.setStrength(amount,amount);
        }
      }
      return amount;
    },
  };
}
