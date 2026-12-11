// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import * as THREE from 'three';

export function installDoor(scene, spec) {
  const frame = new THREE.Group();
  frame.position.fromArray(spec.hinge);
  frame.rotation.y = THREE.MathUtils.degToRad(spec.frame_yaw_deg ?? 0);
  scene.add(frame);
  const doorLeaf = new THREE.Group();
  doorLeaf.name = spec.id;
  frame.add(doorLeaf);
  for (const part of spec.parts) {
    const [red, green, blue] = part.rgb;
    const color = new THREE.Color().setRGB(red / 255, green / 255, blue / 255, THREE.SRGBColorSpace);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...part.size), new THREE.MeshStandardMaterial({color}));
    mesh.position.fromArray(part.center);
    (part.leaf ? doorLeaf : frame).add(mesh);
  }
  return doorLeaf;
}
