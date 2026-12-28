// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0


// Pass the path to a previous foliage-views.mjs (with its sibling
// imports) to alternate the two implementations in the same process.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import * as T from 'three';
import {foliageViews} from './foliage-views.mjs';

const previous=process.argv[2] && (await import(pathToFileURL(process.argv[2]))).foliageViews;
const atlas={size:128,layers:12,rgba:new Uint8Array(128*128*12*4),
  centre:[.25,5,0],axis:[.5,10,0],half:3};
const keep=405, g=new T.BufferGeometry();
g.setIndex([...Array.from({length:keep},(_,i)=>(i*31%305)*2),0,1,2]);
for(const name of ['position','normal'])
  g.setAttribute(name,new T.BufferAttribute(Float32Array.from({length:610*3},(_,i)=>i%17),3));
g.setAttribute('color',new T.BufferAttribute(new Uint8Array(610*4).fill(170),4,true));
const base=new T.Mesh(g,new T.MeshStandardMaterial({side:T.DoubleSide,vertexColors:true}));

// Measure only the scene hook. A real submission also pays for uploads,
// transparency and rasterisation. Alternate both builders on the same poses.
function reflectionTimes(builders,matrices){
  const scene=new T.Scene(),eye=new T.PerspectiveCamera(),target=new T.WebGLRenderTarget();
  const variants=[];
  for(const [name,build] of Object.entries(builders)){
    const batch=build(matrices,atlas,{base,keep,sortedReflection:true});
    if(!batch.drawReflection){batch.dispose();continue;}
    scene.add(batch.mesh);
    variants.push({name,batch,times:[],ms:{}});
  }
  const submit=()=>scene.onBeforeRender(null,scene,eye,target);
  for(const track of ['translate','turn']){
    for(let i=-16;i<48;i++){
      eye.position.x=i*.25;
      eye.rotation.y=track==='turn'?i*.005:0;
      eye.updateMatrixWorld();
      variants.reverse();
      for(const {batch,times} of variants){
        const start=performance.now();
        batch.drawReflection(scene,target,submit);
        const elapsed=performance.now()-start;
        if(i>=0)times.push(elapsed);
      }
    }
    for(const {times,ms} of variants){
      times.sort((a,b)=>a-b);
      ms[track]=+((times[23]+times[24])/2).toFixed(5);
      times.length=0;
    }
  }
  for(const {batch} of variants)batch.dispose();
  target.dispose();
  return Object.fromEntries(variants.map(({name,ms})=>[name,ms]));
}

for(const n of [110,10000,16307,16308]){
  const matrices=Array.from({length:n},(_,i)=>new T.Matrix4().makeRotationY(i*.61).setPosition(i%100,0,i/100|0));
  const builders={direct:foliageViews};
  if(previous)builders.previous=previous;
  const times={direct:[],previous:[]};
  const geometry=foliageViews(matrices,atlas,{base,keep});
  const current=geometry.mesh.geometry;
  if(previous){
    const ref=previous(matrices,atlas,{base,keep}),old=ref.mesh.geometry;
    assert.deepEqual(current.index.array,old.index.array);
    for(const [name,a] of Object.entries(old.attributes))
      assert.deepEqual(current.getAttribute(name).array,a.array);
    assert.deepEqual(current.boundingSphere,old.boundingSphere);
    assert.deepEqual(current.boundingBox,old.boundingBox);
    ref.dispose();
  }
  const bytes=[current.index,...Object.values(current.attributes)].reduce((s,a)=>s+a.array.byteLength,0);
  geometry.dispose();
  for(let i=-4;i<20;i++){
    const order=Object.keys(builders);
    if(i%2)order.reverse();
    for(const key of order){
      const start=performance.now();
      const batch=builders[key](matrices,atlas,{base,keep});
      const elapsed=performance.now()-start;
      if(i>=0)times[key].push(elapsed);
      batch.dispose();
    }
  }
  const medianMs={};
  for(const key of Object.keys(builders)){
    const row=times[key].sort((a,b)=>a-b);
    medianMs[key]=+((row[9]+row[10])/2).toFixed(3);
  }
  // Sum geometry array allocations from both packing strategies. A
  // 32-bit remap doubles as the index buffer above the restart limit.
  const intermediate=48*4*n+6*n*(4*n<=65535?2:4);
  const scratch=current.index.array.BYTES_PER_ELEMENT===2?4*(keep+6*n):0;
  console.log(JSON.stringify({n,bytes,directAllocated:bytes+4*keep,
    genericAllocated:bytes+intermediate+scratch,medianMs,reflectionMs:reflectionTimes(builders,matrices)}));
}
base.material.dispose();
g.dispose();
