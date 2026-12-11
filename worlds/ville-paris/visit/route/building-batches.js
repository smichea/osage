// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

const cellMetres = 64;

function eligible(node) {
  const {geometry, material, userData} = node;
  if (!node.isMesh || node.isSkinnedMesh || node.isInstancedMesh || node.isBatchedMesh ||
      node.children.length || !node.visible || !node.frustumCulled || node.castShadow || node.receiveShadow) return false;
  if (userData.layer !== 'batiment' || !/^BATIMENT[0-9]+$/.test(userData.sourceId) ||
      node.name !== 'collider' + userData.sourceId || node.matrix.determinant() <= 0) return false;
  if (material?.type !== 'MeshStandardMaterial' || material.transparent || material.alphaTest ||
      material.alphaHash || !material.depthTest || !material.depthWrite || material.side !== THREE.FrontSide ||
      material.wireframe) return false;
  return geometry?.index && !geometry.groups.length && !Object.keys(geometry.morphAttributes).length &&
    geometry.drawRange.start === 0 && geometry.drawRange.count >= geometry.index.count &&
    Object.keys(geometry.attributes).sort().join(',') === 'normal,position' &&
    ['position', 'normal'].every(name => {
      const attribute = geometry.attributes[name];
      return attribute.array instanceof Float32Array && attribute.itemSize === 3;
    });
}

// Keep each source in the scene for identity lookup and raycasts. Only sibling
// meshes sharing the same opaque material and drawing flags can share a draw.
export function batchBuildings(gltf, signal) {
  if (signal.aborted || gltf.animations?.length) return;
  const root = gltf.scene, buckets = new Map(), batches = [];
  const centre = new THREE.Vector3(), identity = new THREE.Matrix4();
  root.updateWorldMatrix(true, true);
  root.traverseVisible(node => {
    if (!eligible(node)) return;
    if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
    node.geometry.boundingBox.getCenter(centre).applyMatrix4(node.matrixWorld);
    const column = Math.floor(centre.x / cellMetres), row = Math.floor(centre.z / cellMetres);
    const key = [node.parent.id, node.material.id, node.renderOrder, node.layers.mask, column, row].join('/');
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(node);
  });
  for (const members of buckets.values()) {
    if (members.length < 2) continue;
    const first = members[0];
    // Bake into parent space only. Identity transforms preserve the authored floats.
    const parts = members.map(node => node.matrix.equals(identity)
      ? node.geometry : node.geometry.clone().applyMatrix4(node.matrix));
    const geometry = mergeGeometries(parts, false);
    parts.forEach((part, i) => {
      if (part !== members[i].geometry) part.dispose();
    });
    if (!geometry) continue;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, first.material);
    mesh.name = 'building-batch/' + first.userData.sourceId;
    mesh.userData.buildingSourceIds = members.map(node => node.userData.sourceId);
    mesh.layers.mask = first.layers.mask;
    mesh.renderOrder = first.renderOrder;
    mesh.raycast = () => {};
    first.parent.add(mesh);
    for (const node of members) node.visible = false;
    batches.push({mesh, members});
  }
  if (!batches.length) return;
  function dispose() {
    for (const {mesh, members} of batches) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      for (const node of members) node.visible = true;
    }
    batches.length = 0;
    signal.removeEventListener('abort', dispose);
  }
  signal.addEventListener('abort', dispose, {once: true});
  return dispose;
}
