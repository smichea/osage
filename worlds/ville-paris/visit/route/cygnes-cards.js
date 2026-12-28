// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as THREE from 'three';

import {rasterCrown} from './cygnes-raster.js';

// The bank GLB already stores linear, tightly packed RGB. Preserve
// accessor semantics for other layouts without per-sample dispatch.
function packedTriples(color){
  if(!color.normalized && !color.isInterleavedBufferAttribute && color.itemSize===3)return color.array;
  const colors=new Float64Array(3*color.count);
  for(let i=0;i<color.count;i++)for(let j=0;j<3;j++)colors[3*i+j]=color.getComponent(i,j);
  return colors;
}

export function crownInput(model){
  const {position,color}=model.attributes;
  if(!model.boundingBox)model.computeBoundingBox();
  const {min,max}=model.boundingBox;
  return {positions:packedTriples(position),colors:packedTriples(color),
    ids:model.index.array,minY:min.y,maxY:max.y};
}

// Each visit owns its immutable model. Only transfer private copies:
// GLB attributes may share their backing store with unrelated meshes.
const jobs=new WeakMap();
export function prepareCrowns(model,signal,ready){
  if(signal.aborted || jobs.has(model))return;
  // A planted visit also needs the images if workers are unavailable.
  function fallback(){
    if(ready)setTimeout(()=>{if(!signal.aborted)ready();},0);
  }
  if(typeof Worker==='undefined')return fallback();
  let worker;
  function stop(){
    if(!worker)return;
    worker.onmessage=worker.onerror=worker.onmessageerror=null;
    worker.terminate();
    worker=null;
  }
  function cancel(){
    stop();
    signal.removeEventListener('abort',cancel);
    jobs.delete(model);
  }
  const job={cancel};
  try{
    worker=new Worker(new URL('./cygnes-card-worker.js',import.meta.url),{type:'module'});
    jobs.set(model,job);
    signal.addEventListener('abort',cancel,{once:true});
    worker.onmessage=({data})=>{
      job.result=data;
      stop();
      ready?.();
    };
    worker.onerror=worker.onmessageerror=()=>{cancel();fallback();};
    const input=crownInput(model);
    const transfer=[];
    for(const key of ['positions','colors','ids']){
      input[key]=input[key].slice();
      transfer.push(input[key].buffer);
    }
    worker.postMessage(input,transfer);
  }catch{
    cancel();
    fallback();
  }
}

export function crownViews(model){
  const job=jobs.get(model);
  job?.cancel();
  const {rgba,views,size}=job?.result??rasterCrown(crownInput(model));
  const map=new THREE.DataArrayTexture(rgba,size,size,3);
  map.generateMipmaps=true;
  map.magFilter=THREE.LinearFilter;
  map.minFilter=THREE.LinearMipmapLinearFilter;
  map.needsUpdate=true;
  return {map,views};
}

// Reuse twelve private vertices per tree. The original GLB and the
// cloned bank prefix remain available for other conditions and shadows.
export function crownCards(geometry,roots,start,stride,views){
  const index=geometry.index.array;
  const faces=projectCards(views,geometry,roots,i=>{
    const from=start+i*stride;
    return Array.from(new Set(index.subarray(from,from+stride)));
  });
  index.set(faces,start);
  geometry.setDrawRange(0,start+faces.length);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return faces;
}

function projectCards(views,geometry,roots,indices){
  const {position,normal,color,uv}=geometry.attributes;
  const layer=new THREE.BufferAttribute(new Uint8Array(position.count),1);
  geometry.setAttribute('crownLayer',layer);
  const faces=new geometry.index.array.constructor(roots.length*18);
  const point=new THREE.Vector3(),axis=new THREE.Vector3();
  for(const [i,{matrix}] of roots.entries()){
    const ids=indices(i);
    for(const [k,{c,s,left,bottom,width,height}] of views.entries()){
      const q=4*k;
      for(let j=0;j<4;j++){
        const id=ids[q+j],u=j%2,v=j>>1,x=left+width*u;
        point.set(x*c,bottom+height*v,-x*s).applyMatrix4(matrix);
        axis.set(x*c,height*.6,-x*s).transformDirection(matrix);
        position.setXYZ(id,point.x,point.y,point.z);
        normal.setXYZ(id,axis.x,axis.y,axis.z);
        color.setXYZW(id,1,1,1,1);
        uv.setXY(id,u,v);
        layer.setX(id,k+1);
      }
      faces.set([ids[q],ids[q+1],ids[q+2],ids[q+2],ids[q+1],ids[q+3]],18*i+6*k);
    }
  }
  return faces;
}

// The registered Eiffel bank stores one top and one wall quad per
// reach, then a closing wall. Work from the bridge towards the tower.
export function upstreamRoots(bank,rail,tower,bounds){
  const vertices=bank?.geometry.attributes.position;
  if(vertices?.count!==204 || bank.userData.waterSource!=='SURF_EAU0000000000144775' ||
     rail?.geometry.attributes.position.count!==96 || tower?.userData.sourceId!=='Q243')return [];
  const point=i=>new THREE.Vector3().fromBufferAttribute(vertices,i);
  const post=i=>bank.worldToLocal(rail.localToWorld(new THREE.Vector3()
    .fromBufferAttribute(rail.geometry.attributes.position,i)));
  const axis=post(72).sub(post(48));
  if(Math.abs(axis.length()-4)>.001)return [];
  axis.normalize();
  const eye=post(48).addScaledVector(axis,1).add(new THREE.Vector3(axis.z,0,-axis.x).multiplyScalar(12.35));
  const sight=bank.worldToLocal(tower.getWorldPosition(new THREE.Vector3())).sub(eye);
  sight.y=0;
  const range=sight.length();
  if(range<500 || range>700)return [];
  sight.normalize();
  const roots=[];
  let next=9;
  for(let i=192;i>=0;i-=8){
    const from=point(i+1),to=point(i),length=from.distanceTo(to);
    const inland=point(i+3).sub(to);
    if(!(length>0 && length<200 && inland.length()>12) || Math.abs(inland.y)>.001)return [];
    inland.normalize();
    for(;next<length;next+=12){
      const root=from.clone().lerp(to,next/length).addScaledVector(inland,7);
      const delta=root.clone().sub(eye);
      // Preserve the projected tower base and a crown radius at each site.
      if(Math.abs(delta.x*sight.z-delta.z*sight.x)<10+90*delta.dot(sight)/range)continue;
      const angle=roots.length*2.4;
      const scale=(10+1.6*Math.sin(angle))/(bounds.max.y-bounds.min.y);
      const matrix=new THREE.Matrix4().makeRotationY(angle);
      matrix.scale(new THREE.Vector3(.83*scale,scale,.83*scale));
      matrix.setPosition(root.x,root.y-bounds.min.y*scale,root.z);
      roots.push({root,matrix});
    }
    next-=length;
  }
  return roots;
}

export function upstreamCards(roots,views,material){
  const geometry=new THREE.BufferGeometry(),count=roots.length*12;
  for(const [key,size] of [['position',3],['normal',3],['uv',2]])
    geometry.setAttribute(key,new THREE.BufferAttribute(new Float32Array(count*size),size));
  geometry.setAttribute('color',new THREE.BufferAttribute(new Uint8Array(count*4),4,true));
  // Slot zero stays at full card coverage as the island detail moves.
  geometry.setAttribute('groveSlot',new THREE.BufferAttribute(new Uint8Array(count),1));
  geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(roots.length*18),1));
  const faces=projectCards(views,geometry,roots,i=>Array.from({length:12},(_,k)=>12*i+k));
  geometry.index.array.set(faces);
  const trees=new THREE.Mesh(geometry,material);
  trees.name='Eiffel bank trees';
  return trees;
}
