// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';

export async function installBollard(content, walker, scene, signal) {
  const [spec, bytes] = await Promise.all([content.json('bollard'), content.file('bollardModel')]);
  const finite = (v, size) => Array.isArray(v) && v.length === size && v.every(Number.isFinite);
  if (spec.version !== 1 || spec.id !== 'grenelle-bollard' || spec.model_sha256 !== content.sha256('bollardModel') ||
      spec.contact_sha256 !== content.sha256('contact') || !finite(spec.anchor_m,3) || !finite(spec.detached_pivot_m,3) ||
      !finite(spec.detached_rotation_xyzw,4) || Math.abs(Math.hypot(...spec.detached_rotation_xyzw)-1) > 1e-6) {
    throw Error('La borne ne correspond pas à cette visite.');
  }
  const gltf = await new GLTFLoader().parseAsync(bytes,'');
  signal.throwIfAborted();
  const root = gltf.scene;
  const mesh = root.getObjectByName('bollard');
  if (!mesh?.isMesh || !mesh.geometry.index || mesh.userData.osage?.collision?.[0]?.material !== 'cast_iron') {
    throw Error('Maillage de collision de la borne absent.');
  }
  root.name = spec.id;
  root.visible = false;
  scene.add(root);
  // The fixture declares the very same indexed mesh for presentation and collision.
  const collider = walker.movableMesh(spec.id, mesh.geometry.attributes.position, mesh.geometry.index);
  let applied;
  function update(row) {
    if (!row) {
      applied = undefined;
      root.visible = false;
      collider.hide();
      return;
    }
    const {state, anchor, model} = row;
    if (model !== spec.model_sha256 || Math.hypot(...[anchor.x,anchor.y,anchor.z].map((v,i)=>v-spec.anchor_m[i])) > 0.001) {
      throw Error('La borne publiée diffère de sa géométrie locale.');
    }
    if (applied === state.revision) return;
    root.position.fromArray(state.detached ? spec.detached_pivot_m : spec.anchor_m);
    if (state.detached) root.quaternion.fromArray(spec.detached_rotation_xyzw);
    else root.quaternion.identity();
    collider.place(root.position,root.quaternion);
    root.visible = true;
    applied = state.revision;
    root.userData.revision = String(applied);
  }
  signal.addEventListener('abort',()=>{
    collider.hide();
    root.removeFromParent();
    mesh.geometry.dispose();
    mesh.material.dispose();
  },{once:true});
  return update;
}
