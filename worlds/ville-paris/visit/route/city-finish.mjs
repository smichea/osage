// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';

async function roadTexture(read,key,signal,anisotropy,decode){
  const bytes=await read(key);
  signal.throwIfAborted();
  const image=await decode(new Blob([bytes],{type:'image/jpeg'}),
    {imageOrientation:'flipY',colorSpaceConversion:'none'});
  try{
    signal.throwIfAborted();
    if(image.width!==1024 || image.height!==1024)throw Error('Taille de chaussée incompatible.');
    const texture=new T.Texture(image);
    texture.wrapS=texture.wrapT=T.RepeatWrapping;
    texture.anisotropy=Math.min(8,anisotropy);
    if(key==='roadAlbedo' || key==='walkAlbedo')texture.colorSpace=T.SRGBColorSpace;
    texture.needsUpdate=true;
    return texture;
  }catch(error){
    image.close();
    throw error;
  }
}

// One pool per pinned inventory. The atlas pump loads one page at a time.
export function roadColour(anisotropy,decode=createImageBitmap,role='roadAlbedo'){
  let active;
  return async (read,signal)=>{
    signal.throwIfAborted();
    if(!active){
      const texture=await roadTexture(read,role,signal,anisotropy,decode);
      active={texture,bytes:1024*1024*4,users:0};
    }
    const shared=active;
    shared.users++;
    let held=true;
    return {shared,release(){
      if(!held)return;
      held=false;
      if(--shared.users)return;
      shared.texture.dispose();
      shared.texture.image.close();
      active=undefined;
    }};
  };
}

// The crossing encoder retains the primitive order and local vertex offsets.
// Group index spans without reordering triangles or changing their positions.
export async function finishBridge(mesh,read,signal,anisotropy,{albedoOnly=false,decode=createImageBitmap,acquire}={}) {
  const ranges=mesh.userData.crossing.ranges;
  const ids=['collider/road','collider/rail','visual/viaduct','visual/viaduct','visual/viaduct','visual/viaduct'];
  if (ranges.length!==ids.length || ranges.some((r,i)=>r.id!==ids[i]))
    throw Error('Géométrie du pont incompatible.');
  const textures=[],materials=[];
  let colour;
  function dispose() {
    colour?.release();
    for (const material of materials) material.dispose();
    for (const texture of textures) {
      texture.dispose();
      texture.image.close();
    }
  }
  try {
    if(acquire)colour=await acquire(read,signal);
    else textures.push(await roadTexture(read,'roadAlbedo',signal,anisotropy,decode));
    signal.throwIfAborted();
    const map=colour?.shared.texture??textures[0];
    const maps=[];
    if(!albedoOnly)for(const key of ['roadNormal','roadArm']){
      const texture=await roadTexture(read,key,signal,anisotropy,decode);
      textures.push(texture);
      maps.push(texture);
      signal.throwIfAborted();
    }
    const [normalMap=null,roughnessMap=null]=maps;
    const surface={flatShading:true,side:T.DoubleSide};
    const road=new T.MeshStandardMaterial({...surface,map,normalMap,roughnessMap});
    road.normalScale.setScalar(.68);
    const iron=new T.MeshStandardMaterial({...surface,vertexColors:true,roughness:.48});
    materials.push(road,iron);
    const geometry=mesh.geometry,position=geometry.getAttribute('position');
    const uv=new T.BufferAttribute(new Float32Array(2*position.count),2);
    for(let i=0;i<position.count;++i)
      uv.setXY(i,position.getX(i)/4,-position.getZ(i)/4);
    geometry.setAttribute('uv',uv);
    geometry.addGroup(0,ranges[0].count,1);
    geometry.addGroup(ranges[1].start,ranges[4].start-ranges[1].start,2);
    geometry.addGroup(ranges[4].start,geometry.index.count-ranges[4].start,0);
    mesh.material=[mesh.material,road,iron];
    return {dispose,shared:colour?.shared,bytes:textures.length*1024*1024*4};
  } catch(error) {
    dispose();
    throw error;
  }
}

// Skyline pages share vertices across roofs and adjacent walls. Split only
// the four corners of each recognised vertical panel in its original range.
export function wallBays(positions,indices,ranges) {
  let values=new Uint8Array(positions.length+2*indices.length);
  let bays=new T.BufferAttribute(values,3);
  for(const {id,start,count} of ranges) {
    const seed=1+(Number(id.slice(-6))||0)%251;
    for(let i=start;i+5<start+count;i+=3) {
      const a=indices[i],b=indices[i+1],c=indices[i+2],d=indices[i+4];
      if(indices[i+3]!==b || indices[i+5]!==c) continue;
      const x=j=>positions[3*j], y=j=>positions[3*j+1], z=j=>positions[3*j+2];
      if(x(a)!==x(c) || z(a)!==z(c) || x(b)!==x(d) || z(b)!==z(d) ||
         y(a)!==y(b) || y(c)!==y(d)) continue;
      const height=y(c)-y(a),width=Math.hypot(x(b)-x(a),z(b)-z(a));
      if(height<8 || width<2.1) continue;
      const cols=Math.round(width/3.05),rows=Math.round(height/3.2);
      if(cols>65535 || rows>65535) continue;
      if((cols>255 || rows>255) && values.BYTES_PER_ELEMENT===1) {
        values=new Uint16Array(values);
        bays=new T.BufferAttribute(values,3);
      }
      const k=positions.length/3;
      for(const j of [a,b,c,d]) positions.push(x(j),y(j),z(j));
      bays.setXYZ(k,0,0,seed);
      bays.setXYZ(k+1,cols,0,seed);
      bays.setXYZ(k+2,0,rows,seed);
      bays.setXYZ(k+3,cols,rows,seed);
      indices[i]=k;indices[i+1]=indices[i+3]=k+1;
      indices[i+2]=indices[i+5]=k+2;indices[i+4]=k+3;
      i+=3;
    }
  }
  return new T.BufferAttribute(values.slice(0,positions.length),3);
}

export function finishWalls(material) {
  material.userData.wallBays=wallBays;
  material.customProgramCacheKey=()=> 'paris-wall-bays-1';
  material.onBeforeCompile=shader=>{
    shader.vertexShader='attribute vec3 bay; varying vec3 vBay;\n'+shader.vertexShader
      .replace('#include <begin_vertex>','#include <begin_vertex>\n vBay=bay;');
    shader.fragmentShader='varying vec3 vBay;\n'+shader.fragmentShader
      .replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 footprint=max(fwidth(vBay.xy),vec2(.0001));
      if(vBay.z>.5) {
        vec2 cell=floor(vBay.xy),p=fract(vBay.xy);
        float seed=floor(vBay.z+.5);
        float tone=mod(seed,5.);
        float tint=mod(seed+cell.x*7.+cell.y*3.+cell.x*cell.y*5.,4.)/3.;
        vec3 plaster=mix(vec3(.48,.37,.28),vec3(.76,.71,.62),tone*.25);
        vec3 glass=mix(vec3(.04,.065,.09),vec3(.18,.24,.29),tint);
        vec2 d=abs(p-vec2(.5,.54));
        vec2 edge=vec2(cell.y<.5?.38:.265,.32);
        vec2 aa=.5*footprint;
        vec2 trim=1.-smoothstep(edge+.04-aa,edge+.04+aa,d);
        vec2 pane=1.-smoothstep(edge-aa,edge+aa,d);
        vec2 bars=smoothstep(vec2(.014)-aa,vec2(.014)+aa,abs(p-vec2(.5,.69)));
        vec3 stone=vec3(.75,.68,.56);
        vec3 wall=mix(plaster,stone,trim.x*trim.y);
        wall=mix(wall,mix(stone,glass,bars.x*bars.y),pane.x*pane.y);
        float band=1.-smoothstep(.034-aa.y,.034+aa.y,abs(p.y-.08));
        wall=mix(wall,plaster*.53,band);
        float fade=smoothstep(.15,.55,max(footprint.x,footprint.y));
        diffuseColor.rgb=mix(wall,mix(plaster,vec3(.11,.15,.18),.31),fade);
      }
    `);
  };
}
