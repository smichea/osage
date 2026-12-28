// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {earlyDepth} from './early-depth.mjs';

function fixture() {
  const mesh = new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial());
  const renderer = {isWebGLRenderer: true, sortObjects: true, capabilities: {}};
  const pass = earlyDepth(mesh, renderer);
  return {mesh, renderer, pass, proxy: mesh.children[0]};
}

test('borrows the current geometry and transform without changing colour, picking or shadows', () => {
  const {mesh, pass, proxy} = fixture();
  assert.equal(proxy.visible, false);
  mesh.position.set(1,2,-3);
  mesh.rotation.y = .3;
  mesh.layers.set(4);
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  mesh.geometry = new T.PlaneGeometry();
  mesh.material.side = T.DoubleSide;
  pass.update(true);
  mesh.updateMatrixWorld();
  assert.equal(proxy.visible, true);
  assert.equal(proxy.geometry, mesh.geometry);
  assert.deepEqual(proxy.matrixWorld, mesh.matrixWorld);
  assert.equal(proxy.layers.mask, mesh.layers.mask);
  assert.equal(proxy.frustumCulled, false);
  assert.equal(proxy.material.side, T.DoubleSide);
  assert.equal(proxy.material.colorWrite, false);
  assert.equal(proxy.material.depthWrite, true);
  assert(proxy.material.polygonOffset && proxy.material.polygonOffsetUnits > 0);
  assert(-1 < proxy.renderOrder && proxy.renderOrder < mesh.renderOrder);
  assert.equal(mesh.renderOrder, 0);
  assert.equal(proxy.castShadow, false);
  assert.equal(proxy.receiveShadow, false);
  const hits = [];
  proxy.raycast(null, hits);
  assert.deepEqual(hits, []);
  pass.update(false);
  assert.equal(proxy.visible, false);
  let releases = 0;
  proxy.material.addEventListener('dispose', () => releases++);
  mesh.material.addEventListener('dispose', () => assert.fail('source material released'));
  mesh.geometry.addEventListener('dispose', () => assert.fail('source geometry released'));
  pass.dispose();
  assert.equal(releases, 1);
  assert.equal(mesh.children.length, 0);
});

test('follows manual transforms even if the caller skips the child traversal', () => {
  const {mesh, pass, proxy} = fixture();
  const scene = new T.Scene();
  scene.matrixWorldAutoUpdate = false;
  scene.add(mesh);
  scene.matrixWorld.makeTranslation(0, 0, 3);
  for (const x of [7, -2]) {
    mesh.position.x = x;
    mesh.updateWorldMatrix(true, false);
    pass.update(true);
    assert(proxy.visible);
    assert.equal(proxy.matrixWorld.elements[12], x);
    assert.equal(proxy.matrixWorld.elements[14], 3);
    assert.notEqual(proxy.matrixWorld, mesh.matrixWorld);
    pass.update(false);
  }
  pass.update(true);
  const clone = mesh.clone();
  clone.position.x = 5;
  clone.updateMatrixWorld();
  assert.equal(clone.children[0].matrixWorld.elements[12], 5);
  assert.equal(proxy.matrixWorld.elements[12], -2);
  pass.dispose();
});

test('a recursive copy has ordinary picking and no uncontrolled depth draw',()=>{
  for(const active of [true,false]){
    const {mesh,renderer,pass,proxy}=fixture();
    const sibling=new T.Object3D();
    sibling.position.y=3;
    mesh.add(sibling);
    pass.update(active);
    const group=new T.Group();
    group.add(mesh);
    const copy=group.clone().children[0];
    copy.updateMatrixWorld();
    const ray=new T.Raycaster(new T.Vector3(.2,.1,2),new T.Vector3(0,0,-1));
    const hits=ray.intersectObject(copy);
    assert.equal(hits.length,1);
    assert.equal(hits[0].object,copy);
    assert.equal(copy.children.length,2);
    assert.equal(copy.children[1].position.y,3);
    assert.equal(copy.children[0].material,undefined);
    assert(!copy.children[0].isMesh);
    assert.equal(proxy.visible,active);
    pass.dispose();
    const next=earlyDepth(copy,renderer);
    next.update(true);
    assert(copy.children[2].visible);
    copy.material.alphaTest=.5;
    next.update(true);
    assert(!copy.children.some(o=>o.isMesh && o.visible));
    next.dispose();
  }
});

test('rejects changed coverage, depth state and alternate rendering paths on update', () => {
  const {mesh, renderer, pass, proxy} = fixture();
  function reject(object, key, value) {
    pass.update(true);
    assert.equal(proxy.visible, true, key);
    const original = object[key];
    object[key] = value;
    pass.update(true);
    assert.equal(proxy.visible, false, key);
    object[key] = original;
  }
  for (const [key, value] of Object.entries({
    visible: false, transparent: true, alphaTest: .1, alphaHash: true,
    alphaToCoverage: true, clippingPlanes: [new T.Plane()], displacementMap: new T.Texture(),
    depthTest: false, depthWrite: false, depthFunc: T.LessDepth, colorWrite: false,
    polygonOffset: true, stencilWrite: true, wireframe: true, blending: T.AdditiveBlending,
    precision: 'mediump',
  })) reject(mesh.material, key, value);
  reject(mesh, 'material', [mesh.material]);
  reject(mesh, 'material', new T.MeshPhysicalMaterial({transmission: 1}));
  reject(mesh, 'material', new T.ShaderMaterial());
  reject(mesh, 'renderOrder', 1);
  for (const key of ['isSkinnedMesh','isInstancedMesh','isBatchedMesh']) reject(mesh, key, true);
  reject(mesh.geometry.morphAttributes, 'position', [mesh.geometry.attributes.position]);
  reject(renderer, 'sortObjects', false);
  reject(renderer.capabilities, 'reversedDepthBuffer', true);
  reject(renderer.capabilities, 'logarithmicDepthBuffer', true);
  assert.equal(earlyDepth(undefined, renderer), undefined);
  assert.equal(earlyDepth(mesh, {}), undefined);
  pass.dispose();
});
