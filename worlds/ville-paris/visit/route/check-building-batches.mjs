// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {batchBuildings} from './building-batches.js';

function building(parent,id,x,material){
  const geometry=new THREE.BoxGeometry(2,3,2);
  geometry.clearGroups();geometry.deleteAttribute('uv');
  const mesh=new THREE.Mesh(geometry,material);
  mesh.name='colliderBATIMENT'+id;
  Object.assign(mesh.userData,{layer:'batiment',sourceId:'BATIMENT'+id});
  mesh.position.x=x;parent.add(mesh);return mesh;
}

test('combine nearby opaque siblings in parent space and release only the new geometry',()=>{
  const scene=new THREE.Group(), parent=new THREE.Group();
  parent.position.z=18;parent.rotation.y=.1;scene.add(parent);
  const material=new THREE.MeshStandardMaterial();
  const a=building(parent,1,5,material), b=building(parent,2,12,material);
  a.rotation.z=.2; b.scale.set(2,1,.5);
  const distant=building(parent,3,150,material), masked=building(parent,4,5,material);
  masked.layers.set(2);
  const mirrored=building(parent,5,9,material);mirrored.scale.x=-1;
  const hidden=building(parent,6,16,material);hidden.visible=false;
  const translucent=material.clone();translucent.transparent=true;
  const glass=building(parent,7,8,translucent);
  const ac=new AbortController();let disposed=0,originalDisposals=0;
  for(const m of [a,b])m.geometry.addEventListener('dispose',()=>originalDisposals++);
  material.addEventListener('dispose',()=>originalDisposals++);
  const dispose=batchBuildings({scene},ac.signal);
  const batch=parent.children.find(n=>n.userData.buildingSourceIds);
  assert.deepEqual(batch.userData.buildingSourceIds,['BATIMENT1','BATIMENT2']);
  assert.equal(scene.getObjectByName(a.name),a); assert(!a.visible&&!b.visible);
  assert(distant.visible&&masked.visible&&mirrored.visible&&glass.visible&&!hidden.visible);
  batch.geometry.addEventListener('dispose',()=>disposed++);
  let offset=0;
  for(const source of [a,b]){
    const attr=source.geometry.attributes.position;
    for(let i=0;i<attr.count;i++){
      const expected=new THREE.Vector3().fromBufferAttribute(attr,i).applyMatrix4(source.matrixWorld);
      const actual=new THREE.Vector3().fromBufferAttribute(batch.geometry.attributes.position,offset+i).applyMatrix4(parent.matrixWorld);
      assert(actual.distanceTo(expected)<.00001);
    }
    offset+=attr.count;
  }
  assert(batch.frustumCulled && batch.geometry.boundingSphere.radius>0);
  ac.abort();dispose();
  assert.equal(disposed,1);assert.equal(originalDisposals,0);
  assert(a.visible&&b.visible&&!hidden.visible&&batch.parent===null);
});

test('the reference bridge without IGN building primitives keeps every original node',async()=>{
  const file=await readFile(new URL('../../fixtures/bir-hakeim.glb',import.meta.url));
  const gltf=await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset,file.byteOffset+file.length),'');
  const nodes=[];gltf.scene.traverse(n=>nodes.push([n,n.visible,n.geometry]));
  assert(nodes.length>2000);
  assert.equal(batchBuildings(gltf,new AbortController().signal),undefined);
  const after=[];gltf.scene.traverse(n=>after.push([n,n.visible,n.geometry]));
  assert.equal(after.length,nodes.length);
  nodes.forEach((a,i)=>a.forEach((v,j)=>assert.equal(v,after[i][j])));
});
