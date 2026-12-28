// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import * as THREE from 'three';
import {cygnesStone,visitConditions} from './conditions.js';

const tile=cygnesStone(8);
const {data,width,height}=tile.image;
assert.equal(width,512);
assert.equal(height,512);
assert.equal(tile.anisotropy,4);
assert.equal(tile.wrapS,THREE.RepeatWrapping);
assert.equal(tile.wrapT,THREE.RepeatWrapping);
assert.equal(tile.minFilter,THREE.LinearMipmapLinearFilter);
assert(tile.generateMipmaps);
assert.equal(tile.colorSpace,THREE.NoColorSpace);
const low=cygnesStone(1);
assert.equal(low.anisotropy,1);
assert.deepEqual(low.image.data,data);
const red=(x,y)=>data[4*(y*width+x)];
for(let row=0;row<8;row++){
  const y=row*64+32;
  for(let col=0;col<8;col++){
    const x=col*64+32*(row%2);
    assert(red(x,y)+20<red((x+32)%512,y));
    assert(red((x+32)%512,y-32)+20<red((x+32)%512,y));
  }
}
let bytes=0;
for(let n=width;n>=1;n/=2)bytes+=4*n*n;
assert(bytes<1.5*1024*1024);
console.log({bytes,digest:createHash('sha256').update(data).digest('hex')});
tile.dispose();
low.dispose();

// A long island must not reduce the shelter resolution on the bridge.
globalThis.matchMedia=()=>({matches:true});
const scene=new THREE.Scene(), root=new THREE.Group(), select=new EventTarget();
const stop=new AbortController();
const conditions=visitConditions(scene,{shapes:[]},'day',select,stop.signal);
const meshes=['road','cygnes','cygnes-wall'].map((name,i)=>{
  const geometry=new THREE.PlaneGeometry(i===1?700:4,4).rotateX(-Math.PI/2);
  const material=new THREE.MeshStandardMaterial();
  const mesh=new THREE.Mesh(geometry,material);
  mesh.userData.name='collider/'+name;
  root.add(mesh);
  return {mesh,geometry,material};
});
conditions.visual(root);
const [road,path,wall]=meshes.map(row=>row.mesh);
const stone=path.material.map;
assert(stone && stone===wall.material.map);
let disposed=0;
stone.addEventListener('dispose',()=>disposed++);
const switchTo=value=>{
  select.value=value;
  select.dispatchEvent(new Event('change'));
};
const uniforms=mesh=>{
  const shader={uniforms:{},vertexShader:'',fragmentShader:''};
  mesh.material.onBeforeCompile(shader);
  return shader.uniforms;
};
switchTo('rain');
const bridge=uniforms(road),island=uniforms(path);
assert.equal(bridge.coverGrid.value.z,.2);
assert(island.coverGrid.value.z>.45);
assert.notEqual(bridge.coverHeights.value,island.coverHeights.value);
assert.equal(island.coverHeights.value,uniforms(wall).coverHeights.value);
for(const value of ['night','night-rain','day']){
  switchTo(value);
  for(const {mesh,geometry} of meshes.slice(1)){
    assert.equal(mesh.material.map,stone);
    assert.deepEqual(mesh.geometry.attributes.position.array,geometry.attributes.position.array);
    assert.equal(mesh.material.roughness,value==='night-rain'?.28:.81);
  }
}
stop.abort();
assert.equal(disposed,1);
for(const {mesh,geometry,material} of meshes){
  assert.equal(mesh.geometry,geometry);
  assert.equal(mesh.material,material);
}
console.log('Shared limestone, independent shelter grids and teardown passed');
