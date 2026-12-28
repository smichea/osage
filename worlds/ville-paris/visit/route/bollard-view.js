// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {bollardPlacement} from './bollard-pose.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';

export async function installBollard(content, walker, scene, signal, thread, module) {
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
  const positions = mesh.geometry.attributes.position;
  const vertices = new Float32Array(positions.count * 3);
  for (let i = 0; i < positions.count; i++) {
    vertices.set([positions.getX(i), positions.getY(i), positions.getZ(i)], i*3);
  }
  const shape = {spec, vertices, indices:Uint32Array.from(mesh.geometry.index.array),module};
  if (module) {
    const [grid,bytes] = await Promise.all([content.json('walkHeader'),content.file('walkHeights')]);
    signal.throwIfAborted();
    const {cell,columns,rows,origin,height_encoding}=grid;
    shape.floor = {cell,columns,rows,origin,height_encoding,bytes};
  }
  thread?.bollardGeometry(shape);
  const update = bollardPlacement(walker,shape,(position,rotation,revision)=>{
    root.visible = Boolean(position);
    if (position) {
      root.position.copy(position);
      root.quaternion.set(rotation.x,rotation.y,rotation.z,rotation.w);
      root.userData.revision = String(revision);
    }
  });
  signal.addEventListener('abort',()=>{
    update();
    root.removeFromParent();
    mesh.geometry.dispose();
    mesh.material.dispose();
  },{once:true});
  return update;
}
