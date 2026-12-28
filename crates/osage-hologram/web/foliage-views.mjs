// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import * as T from 'three';
import {indexedPrefix} from './indexed-replacement.mjs';
import {foliageLayout} from './foliage-layout.mjs';
export {foliageBudget} from './foliage-layout.mjs';

// Each job owns its input copies and an independent worker. A missing
// worker leaves the caller's full mesh on screen, even during startup.
export function prepareFoliage(input,signal,ready,options,failed=()=>{}) {
  if(signal.aborted || typeof Worker==='undefined')return failed();
  let worker;
  function stop(){
    signal.removeEventListener('abort',cancel);
    if(!worker)return;
    worker.onmessage=worker.onerror=worker.onmessageerror=null;
    worker.terminate();
    worker=null;
  }
  function cancel(){
    if(!worker)return;
    stop();
    failed();
  }
  try{
    const layout=foliageLayout(options);
    worker=new Worker(new URL('./directional-worker.mjs',import.meta.url),{type:'module'});
    signal.addEventListener('abort',cancel,{once:true});
    worker.onmessage=({data})=>{
      if(!worker)return;
      stop();
      if(signal.aborted || data?.size!==layout.size || data.layers!==layout.layers ||
        !(data.rgba instanceof Uint8Array) || data.rgba.byteLength!==layout.baseBytes ||
        data.rgba.buffer.byteLength!==layout.baseBytes)return failed();
      ready(data);
    };
    worker.onerror=worker.onmessageerror=cancel;
    const copy={};
    for(const k of ['positions','colors','ids'])copy[k]=input[k].slice();
    const transfer=Object.values(copy).map(v=>v.buffer);
    if(options)copy.layout=layout;
    worker.postMessage(copy,transfer);
  }catch{stop();failed();}
}

/** Resolve true on handoff. The installer owns the batch until disposal,
 * including through context loss. Return false to decline. For a known
 * serial list pass the corresponding budget.plan entry in options.later. */
export async function prepareFoliageBatch(input,placements,signal,budget,install,options){
  if(signal.aborted)return false;
  const slot=budget.reserve(input,options?.later);
  if(!slot)return false;
  let batch,installed=false;
  try{
    const atlas=await new Promise(resolve=>prepareFoliage(input,signal,resolve,slot.layout,resolve));
    if(!atlas || signal.aborted)return false;
    slot.settle();
    batch=foliageViews(placements,atlas,options);
    if(!batch)return false;
    const dispose=batch.dispose;
    let live=true;
    batch.dispose=()=>{
      if(!live)return;
      live=false;
      try{dispose();}finally{slot.release();}
    };
    let result=install(batch);
    if(typeof result?.then==='function')result=await result;
    installed=live && result!==false && !signal.aborted;
    return installed;
  }finally{
    if(!batch)slot.release();
    else if(!installed)batch.dispose();
  }
}

// Each group of four vertices stores the same centre, longitudinal
// vector and yaw. A zero width marks the unchanged base triangles.
function quads(placements,atlas,first,keep) {
  const count=first+placements.length*4,origin=new T.Vector3(),axis=new T.Vector3();
  const linear=new T.Matrix3();
  const centre=new Float32Array(3*count),direction=new Float32Array(3*count);
  const frame=new Float32Array(3*count),uv=new Float32Array(2*count);
  // Four unique vertices per placement. WebGL reserves index 65535.
  const Index=count<=65535?Uint16Array:Uint32Array;
  const ids=new Index(keep+placements.length*6);
  let margin=0;
  for(const [i,m] of placements.entries()){
    if(!m?.isMatrix4 || !m.elements.every(Number.isFinite))return;
    const a=m.elements,scale=a[5],eps=scale*1e-5;
    if(!(scale>0) || a[15]!==1 ||
       [a[1],a[3],a[4],a[6],a[7],a[9],a[11],a[0]-a[10],a[2]+a[8],Math.hypot(a[0],a[8])-scale]
         .some(x=>Math.abs(x)>eps))return;
    origin.fromArray(atlas.centre).applyMatrix4(m);
    axis.fromArray(atlas.axis).applyMatrix3(linear.setFromMatrix4(m));
    const half=atlas.half*scale,j=first+4*i;
    if(!(Math.fround(half)>0 && Math.fround(axis.y)>0) ||
       ![half,...origin,...axis].every(x=>Number.isFinite(Math.fround(x))))return;
    margin=Math.max(margin,half+.5*axis.length());
    for(let k=j;k<j+4;k++){
      origin.toArray(centre,3*k);
      axis.toArray(direction,3*k);
      frame.set([half,a[8]/scale,a[0]/scale],3*k);
      uv.set([(k-j)&1,(k-j)>>1],2*k);
    }
    ids.set([j,j+1,j+2,j+2,j+1,j+3],keep+6*i);
  }
  const geometry=new T.BufferGeometry();
  for(const [name,array,size] of [['position',centre,3],['normal',direction,3],['foliageFrame',frame,3],['uv',uv,2]])
    geometry.setAttribute(name,new T.BufferAttribute(array,size));
  geometry.setAttribute('color',new T.BufferAttribute(new Uint8Array(4*count).fill(255),4,true));
  geometry.setIndex(new T.BufferAttribute(ids,1));
  return {geometry,margin};
}

const orientation=`
  #include <beginnormal_vertex>
  vec3 foliageOffset=vec3(0.);
  heading=vec3(0.);
  if(foliageFrame.x>0.){
    vec3 world=vec3(modelMatrix*vec4(position,1.));
    vec3 toEye=isOrthographic?vec3(viewMatrix[0].z,viewMatrix[1].z,viewMatrix[2].z):cameraPosition-world;
    vec2 d=(toEye*mat3(modelMatrix)).xz;
    d=dot(d,d)>1e-12?normalize(d):vec2(0.,1.);
    // Undo the planted yaw before choosing the two atlas directions.
    vec2 local=vec2(d.x*foliageFrame.z-d.y*foliageFrame.y,dot(d,foliageFrame.yz));
    float angle=local.y==0.?sign(local.x)*1.570796327:atan(local.x,local.y);
    float layer=angle*(FOLIAGE_LAYERS/6.28318530718);
    float base=floor(layer);
    if(base<0.)base+=FOLIAGE_LAYERS;
    heading=vec3(base,base<FOLIAGE_LAYERS-1.?base+1.:0.,fract(layer));
    vec3 right=vec3(d.y,0.,-d.x);
    vec3 lateral=right*((uv.x*2.-1.)*foliageFrame.x);
    foliageOffset=lateral+(uv.y-.5)*normal;
    objectNormal=normalize(lateral+vec3(0.,.6*normal.y,0.));
  }
`;

const paint=`
  if(foliageCard>0.){
    #ifdef FOLIAGE_DETAIL
      // Protect small crowns from overfiltering on the shorter axis.
      // Both controls vanish for cards at least 32 pixels across.
      vec2 sx=dFdx(vUv),sy=dFdy(vUv);
      float area=foliageDetail?max(dot(sx,sx),dot(sy,sy)):0.;
      float excess=max(0.,1024.*area-1.);
      float bias=-min(.5,excess/6.);
      #define OSAGE_LEAF(i) texture(foliageImages,vec3(vUv,i),bias)
    #else
      #define OSAGE_LEAF(i) texture(foliageImages,vec3(vUv,i))
    #endif
    #ifdef NEAREST_FOLIAGE
      vec4 leaf=OSAGE_LEAF(heading.z>=.5?heading.y:heading.x);
    #else
      vec4 leaf=OSAGE_LEAF(heading.x);
      leaf=mix(leaf,OSAGE_LEAF(heading.y),heading.z);
    #endif
    #undef OSAGE_LEAF
    float cutoff=.5;
    #ifdef FOLIAGE_FOOTPRINT
      if(foliageSingleTarget){
        // UVs keep the transition independent of the atlas resolution.
        // Lower by 1/16 per octave from 16 to 4 projected pixels.
        // Evaluate derivatives before any discard.
        vec2 dx=dFdx(vUv),dy=dFdy(vUv);
        float rho2=max(dot(dx,dx),dot(dy,dy));
        cutoff-=.03125*log2(clamp(256.*rho2,1.,16.));
      }
    #endif
    if(leaf.a<=0. || (!foliageSamples && leaf.a<cutoff))discard;
    vec3 albedo=leaf.rgb/leaf.a;
    float green=smoothstep(.0,.06,albedo.g-albedo.r);
    diffuseColor.rgb*=albedo*mix(foliageTint.x,foliageTint.y,green);
    diffuseColor.a=foliageSamples?leaf.a:1.;
    #ifdef FOLIAGE_DETAIL
      // Leave the associated texels and recovered albedo alone.
      diffuseColor.a=min(1.,diffuseColor.a*(1.+min(.15,excess/64.)));
    #endif
  }else{
    #include <map_fragment>
  }
`;

function shade(material,map,tint,nearest,coverage,footprintTarget,detailTarget,over=false) {
  const samples={value:false};
  const single=footprintTarget?{value:false}:null;
  const detail=coverage && detailTarget?{value:false}:null;
  material.defines.USE_UV='';
  // Keep the angular step constant-folded, as in the original shader.
  // Three includes defines in its program key, independently of width.
  material.defines.FOLIAGE_LAYERS=map.image.depth.toFixed(1);
  if(nearest)material.defines.NEAREST_FOLIAGE=1;
  if(single)material.defines.FOLIAGE_FOOTPRINT=1;
  else delete material.defines.FOLIAGE_FOOTPRINT;
  if(detail)material.defines.FOLIAGE_DETAIL=1;
  else delete material.defines.FOLIAGE_DETAIL;
  if(coverage || over){
    // Both paths retain the destination alpha. Use the filtered
    // coverage once, either as a sample mask or a colour weight.
    material.alphaToCoverage=!over;
    material.premultipliedAlpha=false;
    material.blending=T.CustomBlending;
    // The opaque base can have unused blend equations on its clone.
    material.blendEquation=material.blendEquationAlpha=T.AddEquation;
    material.blendSrc=material.blendDstAlpha=T.OneFactor;
    material.blendDst=material.blendSrcAlpha=T.ZeroFactor;
    if(over){
      material.transparent=true;
      material.forceSinglePass=true;
      material.depthWrite=false;
      material.blendSrc=T.SrcAlphaFactor;
      material.blendDst=T.OneMinusSrcAlphaFactor;
    }
  }
  material.customProgramCacheKey=()=>'osage-foliage-views-v3';
  material.onBeforeRender=renderer=>{
    const target=renderer.getRenderTarget();
    samples.value=over || (coverage && (target ? target.samples>1 : !!renderer.getContextAttributes()?.antialias));
    if(single)single.value=!!target && target.samples<=1 && footprintTarget(target)===true;
    if(detail)detail.value=samples.value && (!target || target.samples===4) && detailTarget(target)===true;
  };
  material.onBeforeCompile=shader=>{
    shader.uniforms.foliageImages={value:map};
    shader.uniforms.foliageTint={value:new T.Vector2(...tint)};
    shader.uniforms.foliageSamples=samples;
    if(single)shader.uniforms.foliageSingleTarget=single;
    if(detail)shader.uniforms.foliageDetail=detail;
    shader.vertexShader='attribute vec3 foliageFrame; flat out vec3 heading; flat out float foliageCard;\n'+
      shader.vertexShader.replace('#include <beginnormal_vertex>',orientation)
      .replace('#include <begin_vertex>',`
        #include <begin_vertex>
        transformed+=foliageOffset;
        foliageCard=foliageFrame.x;
      `);
    shader.fragmentShader=`
      flat in vec3 heading;
      flat in float foliageCard;
      uniform highp sampler2DArray foliageImages;
      uniform vec2 foliageTint;
      uniform bool foliageSamples;
      #ifdef FOLIAGE_DETAIL
        uniform bool foliageDetail;
      #endif
      #ifdef FOLIAGE_FOOTPRINT
        uniform bool foliageSingleTarget;
      #endif
    `+shader.fragmentShader.replace('#include <map_fragment>',paint)
      .replace('#include <color_fragment>',`
        #include <color_fragment>
        if(foliageCard==0.) diffuseColor.a=1.;
      `).replace('#include <normal_fragment_begin>',`
        #include <normal_fragment_begin>
        if(foliageCard>0. && !gl_FrontFacing)normal=-normal;
      `).replace('#include <lights_fragment_end>',`
        #include <lights_fragment_end>
        if(foliageCard>0.)reflectedLight.directSpecular=vec3(0.);
      `);
  };
}

// A mirror sorts transparent objects, not the quads inside a single
// object. Borrow the vertex streams and leave the main index untouched.
function reflectionLayer(mesh,keep,layer) {
  const {geometry:source,material}=mesh;
  const geometry=new T.BufferGeometry(),indices=source.index.array;
  for(const [name,attribute] of Object.entries(source.attributes))geometry.setAttribute(name,attribute);
  geometry.boundingSphere=source.boundingSphere;
  geometry.boundingBox=source.boundingBox;
  const index=source.index.clone().setUsage(T.DynamicDrawUsage);
  geometry.setIndex(index);
  if(keep)geometry.addGroup(0,keep,0);
  geometry.addGroup(keep,index.count-keep,1);
  const materials=[material,layer],positions=source.attributes.position.array;
  const count=(indices.length-keep)/6,depth=new Float64Array(count);
  const order=Uint16Array.from({length:count},(_,i)=>i);
  const view=new T.Matrix4(),compare=(a,b)=>depth[a]-depth[b] || a-b;
  let x,y,z;
  // Small turns often exchange only a few neighbours. Limit the total
  // shifts across the pass so even a reversed view adds linear work.
  function repair(k){
    let budget=count;
    for(;k<count;k++){
      const slot=order[k];
      let i=k;
      while(i>0 && compare(order[i-1],slot)>0){
        if(!budget){
          // A shift left a hole. Restore the permutation before sorting.
          order[i]=slot;
          order.sort(compare);
          return;
        }
        order[i]=order[i-1];
        i--;
        budget--;
      }
      if(i!==k)order[i]=slot;
    }
  }
  function sort(camera){
    const m=view.multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld).elements;
    // View z increases towards the eye. Omit the common translation.
    // The placement centres are immutable. These are all three
    // coefficients of every depth difference, even under a parent.
    if(x===m[2] && y===m[6] && z===m[10])return;
    x=m[2];y=m[6];z=m[10];
    for(let i=0;i<count;i++){
      const j=indices[keep+6*i]*3;
      depth[i]=x*positions[j]+y*positions[j+1]+z*positions[j+2];
    }
    // Only skip sorting when the whole previous permutation is
    // ordered, including the slot tie breaker at equal depth.
    let k=1;
    while(k<count && compare(order[k-1],order[k])<=0)k++;
    if(k===count)return;
    repair(k);
    for(let i=0;i<count;i++){
      const a=keep+i*6,b=keep+order[i]*6;
      if(index.array[a]===indices[b])continue;
      for(let j=0;j<6;j++)index.array[a+j]=indices[b+j];
    }
    index.clearUpdateRanges();
    index.addUpdateRange(keep,indices.length-keep);
    index.needsUpdate=true;
  }
  let active=false,disposed=false;
  return {
    draw(scene,target,render){
      if(active || disposed || !target?.isWebGLRenderTarget || target.samples!==0)return render();
      // The reflector creates its camera inside render(). Change the
      // groups after matrix updates but before the render list is built.
      const previous=scene.onBeforeRender,own=Object.hasOwn(scene,'onBeforeRender');
      let selected=false;
      function restore(){
        if(mesh.geometry===geometry)mesh.geometry=source;
        if(mesh.material===materials)mesh.material=material;
      }
      function before(renderer,root,camera,current){
        // A nested pass gets the packed draw. The first render list
        // already stores its own geometry, material and group references.
        if(selected)restore();
        previous.apply(this,arguments);
        if(selected || disposed || root!==scene || current!==target || scene.overrideMaterial ||
           !mesh.visible || mesh.castShadow ||
           mesh.material!==material || mesh.geometry!==source || !material.visible ||
           source.drawRange.start || source.drawRange.count<index.count ||
           !camera.layers.test(mesh.layers))return;
        sort(camera);
        mesh.geometry=geometry;
        mesh.material=materials;
        selected=true;
      }
      scene.onBeforeRender=before;
      active=true;
      try{return render();}
      finally{
        if(scene.onBeforeRender===before){
          if(own)scene.onBeforeRender=previous;
          else delete scene.onBeforeRender;
        }
        if(selected)restore();
        active=false;
      }
    },
    dispose(){
      disposed=true;
      // The mirror can be the only pass to upload the streams. Both
      // geometries end their lifetime together and may release them.
      try{geometry.dispose();}finally{layer.dispose();}
    },
  };
}

/** Upright opaque foliage for distant colour passes. Matrix inputs are
 * translations, Y rotations and positive uniform scales. Keep the parent
 * rigid or uniformly scaled. Caller supplies an opaque canvas background
 * and retains the original shadow caster. Optional prefix uses the same
 * untextured, double-sided standard material and normalised RGBA8 colours.
 * footprintTarget(target) can select a single-sample destination for the
 * projected-size cutoff. It must return true only for the intended pass.
 * With sortedReflection, wrap one synchronous single-sample colour render
 * in drawReflection(scene,target,render). Use one grove with no interleaved
 * transparency. Centre ordering is approximate for intersecting surfaces. */
export function foliageViews(placements,atlas,{base,keep=0,tint=[1,1],nearest=false,coverage=true,
  footprintTarget,detailTarget,sortedReflection=false}={}){
  if(footprintTarget!==undefined && typeof footprintTarget!=='function')return;
  if(detailTarget!==undefined && typeof detailTarget!=='function')return;
  if(!Array.isArray(placements) || !placements.length || placements.length>65536 ||
     ![128,64].includes(atlas?.size) || ![12,8].includes(atlas.layers) ||
     !(atlas.rgba instanceof Uint8Array) || atlas.rgba.length!==atlas.size*atlas.size*atlas.layers*4 ||
     !(atlas.half>0) || !Array.isArray(atlas.centre) || !Array.isArray(atlas.axis) ||
     atlas.centre.length!==3 || atlas.axis.length!==3 ||
     ![atlas.half,...atlas.centre,...atlas.axis].every(Number.isFinite) || !(atlas.axis[1]>0))return;
  const source=base?.material;
  const attributes=base?.geometry?.attributes;
  // A cloned material would sample its surface maps with the cards' UVs.
  // Environment maps use a direction and remain valid.
  if(base && (!base.isMesh || base.isInstancedMesh || base.isSkinnedMesh || attributes?.foliageFrame ||
     !source?.isMeshStandardMaterial || !source.vertexColors ||
     Object.entries(source).some(([name,v])=>name!=='envMap' && v?.isTexture) ||
     source.onBeforeCompile!==T.Material.prototype.onBeforeCompile ||
     !attributes?.color || (!source.flatShading && !attributes.normal) ||
     source.transparent || source.side!==T.DoubleSide || source.alphaTest || source.alphaHash ||
     source.alphaToCoverage))return;
  const prefix=base && indexedPrefix(base.geometry,keep);
  if(base && !prefix)return;
  const planes=quads(placements,atlas,prefix?.vertexCount??0,base?keep:0);
  if(!planes)return;
  const {geometry}=planes;
  if(prefix && !prefix.writeTo(geometry)){
    geometry.dispose();
    return;
  }
  // The vertex shader expands points. Bound every heading in both passes.
  if(!geometry.boundingSphere)geometry.computeBoundingSphere();
  if(!geometry.boundingBox)geometry.computeBoundingBox();
  geometry.boundingSphere.radius+=planes.margin;
  geometry.boundingBox.expandByScalar(planes.margin);
  const map=new T.DataArrayTexture(atlas.rgba,atlas.size,atlas.size,atlas.layers);
  map.generateMipmaps=true;
  map.magFilter=T.LinearFilter;
  map.minFilter=T.LinearMipmapLinearFilter;
  map.needsUpdate=true;
  const material=source?.clone()??new T.MeshStandardMaterial({side:T.DoubleSide,vertexColors:true});
  shade(material,map,tint,nearest,coverage,footprintTarget,detailTarget);
  const mesh=new T.Mesh(geometry,material);
  mesh.receiveShadow=true;
  mesh.name='Foliage views';
  let reflection;
  if(sortedReflection){
    const layer=material.clone();
    shade(layer,map,tint,nearest,false,undefined,undefined,true);
    reflection=reflectionLayer(mesh,base?keep:0,layer);
  }
  return {mesh,drawReflection:reflection?.draw,dispose(){
    // Release every private resource even if a listener throws. The
    // caller will return the texture allowance on either exit.
    try{mesh.removeFromParent();}
    finally{
      try{reflection?.dispose();}
      finally{
        try{geometry.dispose();}
        finally{
          try{material.dispose();}
          finally{map.dispose();}
        }
      }
    }
  }};
}
