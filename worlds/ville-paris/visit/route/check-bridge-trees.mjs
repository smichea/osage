// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {bridgeTrees} from './conditions.js';

test('distant daylight cards preserve transforms, hysteresis, other meshes and resource ownership',()=>{
  const root=new THREE.Group(),model=new THREE.BoxGeometry(2,10,2);
  model.computeBoundingBox();
  const material=new THREE.MeshStandardMaterial();
  const meshes=['Cygnes-tree-0','Grenelle-tree-2','Cygnes-tree-4','tower'].map((name,i)=>{
    const mesh=new THREE.Mesh(model,material);
    mesh.name=name;
    mesh.userData.name='visual/'+name;
    mesh.position.x=i;
    mesh.visible=i!==2;
    root.add(mesh);
    return mesh;
  });
  root.updateMatrixWorld(true);
  const views=[0,1,2].map(angle=>({c:Math.cos(angle),s:Math.sin(angle),left:-1,bottom:-5,width:2,height:10}));
  const bridge=bridgeTrees(meshes,model,views,material);
  const cards=root.children.slice(4);
  assert.equal(cards.length,2);
  assert.equal(cards[0].geometry,cards[1].geometry);
  assert.equal(cards[0].geometry.index.count,18);
  const camera=new THREE.PerspectiveCamera(90,1,.1,500);
  function check(depth,height,far){
    camera.position.z=depth;
    bridge.draw(camera,height);
    for(const [i,card] of cards.entries()){
      assert(card.matrix.equals(meshes[i].matrix));
      assert.equal(card.visible,far);
      assert.equal(meshes[i].visible,!far);
    }
    assert(!meshes[2].visible && meshes[3].visible);
  }
  check(105,300,false);
  check(111,300,true);
  check(105,300,true);
  check(100,300,false);
  check(120,800,false);
  check(120,750,true);
  check(120,800,true);
  check(120,880,false);
  check(120,300,true);
  bridge.draw(null);
  assert(meshes[0].visible && !cards[0].visible);
  check(120,300,true);
  // The actual motion grids put a 10 m tree at 120 m on opposite
  // sides of the 32/36 pixel band, even with no change in distance.
  camera.fov=47;
  camera.updateProjectionMatrix();
  check(120,420,false);
  check(120,273,true);
  check(120,273,true);
  check(120,420,false);
  let freed=0;
  cards[0].geometry.addEventListener('dispose',()=>freed++);
  for(const shared of [material,model])shared.addEventListener('dispose',()=>assert.fail('shared resource disposed'));
  bridge.dispose();
  assert.equal(freed,1);
  assert.deepEqual(root.children,meshes);
  assert(meshes[0].visible && meshes[1].visible);
});

test('bridge coverage uses complementary ranks, shared variants and exact endpoints',()=>{
  const model=new THREE.BoxGeometry(2,10,2);
  model.computeBoundingBox();
  const original=new THREE.MeshStandardMaterial(),proxy=new THREE.MeshStandardMaterial();
  proxy.defines.USE_UV='';
  const root=new THREE.Group(),ranks=new THREE.Texture();
  const trees=[0,1].map(i=>{
    const mesh=new THREE.Mesh(model,original);
    mesh.name='tree-'+i;
    mesh.userData.name='visual/Grenelle-tree-'+i;
    root.add(mesh);
    return mesh;
  });
  const views=[0,1,2].map(angle=>({c:Math.cos(angle),s:Math.sin(angle),left:-1,bottom:-5,width:2,height:10}));
  const bridge=bridgeTrees(trees,model,views,proxy,ranks);
  const camera=new THREE.PerspectiveCamera(90,1,.1,500);
  const cards=root.children.slice(2);
  let disposed=0;
  const seen=new Set();
  for(const sign of [1,-1]){
    for(let i=0;i<=16;i++){
      const level=sign===1?i:16-i;
      camera.position.z=110-10*level/16;
      bridge.draw(camera,300);
      assert.equal(cards[0].visible,level<16);
      assert.equal(trees[0].visible,level>0);
      if(level===0 || level===16){
        assert.equal(trees[0].material,original);
        assert.equal(cards[0].material,proxy);
        continue;
      }
      for(const meshes of [trees,cards]){
        const material=meshes[0].material;
        assert.equal(material,meshes[1].material);
        if(!seen.has(material)){
          material.addEventListener('dispose',()=>disposed++);
          seen.add(material);
        }
        const shader={uniforms:{},fragmentShader:'#include <clipping_planes_fragment>'};
        material.onBeforeCompile(shader);
        assert.equal(shader.uniforms.bridgeLevel.value,level);
        assert.equal(shader.uniforms.bridgeRanks.value,ranks);
        assert(shader.fragmentShader.includes(meshes===trees?'bridgeRank >=':'bridgeRank <'));
      }
      assert.equal(cards[0].material.defines.USE_UV,'');
    }
  }
  assert.equal(seen.size,30);
  camera.position.z=120;
  bridge.draw(camera,816);
  assert(trees[0].visible && cards[0].visible);
  bridge.draw(null);
  assert.equal(trees[0].material,original);
  assert(!cards[0].visible);
  bridge.dispose();
  assert.equal(disposed,30);
});

test('radial selection respects a parented camera, zoom and translation but ignores pure rotations',()=>{
  const model=new THREE.BoxGeometry(2,10,2);
  model.computeBoundingBox();
  const root=new THREE.Group(),tree=new THREE.Mesh(model,new THREE.MeshStandardMaterial());
  tree.userData.name='visual/Cygnes-tree-2';
  root.add(tree);
  const pivot=new THREE.Group(),camera=new THREE.PerspectiveCamera(90,1,.1,500);
  pivot.add(camera);
  pivot.position.z=105;
  const views=[0,1,2].map(angle=>({c:Math.cos(angle),s:Math.sin(angle),left:-1,bottom:-5,width:2,height:10}));
  const bridge=bridgeTrees([tree],model,views,new THREE.MeshStandardMaterial(),new THREE.Texture(),true);
  const card=root.children[1];
  bridge.draw(camera,300);
  const detail=tree.material,proxy=card.material;
  for(let i=0;i<24;i++){
    camera.rotation.set(.5*Math.sin(i),i*Math.PI/12,0);
    bridge.draw(camera,300);
    assert(card.visible && tree.visible);
    assert.equal(tree.material,detail);
    assert.equal(card.material,proxy);
  }
  pivot.position.z=130;
  bridge.draw(camera,300);
  assert(card.visible && !tree.visible);
  camera.zoom=4;
  camera.updateProjectionMatrix();
  bridge.draw(camera,300);
  assert(tree.visible && !card.visible);
  bridge.dispose();
});

test('mean depth tracks horizontal field of view independently of camera heading',()=>{
  const geometry=new THREE.BoxGeometry(2,10,2);
  geometry.computeBoundingBox();
  const tree=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial());
  tree.userData.name='visual/Grenelle-tree-3';
  const root=new THREE.Group();
  root.add(tree);
  const views=[0,1,2].map(angle=>({c:Math.cos(angle),s:Math.sin(angle),left:-1,bottom:-5,width:2,height:10}));
  const bridge=bridgeTrees([tree],geometry,views,new THREE.MeshStandardMaterial(),new THREE.Texture(),true,true);
  const camera=new THREE.PerspectiveCamera(90,1,.1,500);
  const card=root.children[1];
  camera.position.z=116;
  for(const [aspect,detail,proxy] of [[.25,false,true],[1,true,true],[2,true,false]]){
    camera.aspect=aspect;
    camera.updateProjectionMatrix();
    for(let i=0;i<24;i++){
      camera.rotation.y=i*Math.PI/12;
      bridge.draw(camera,300);
      assert.equal(tree.visible,detail);
      assert.equal(card.visible,proxy);
    }
  }
  bridge.dispose();
});
