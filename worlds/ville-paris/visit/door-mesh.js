// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import * as THREE from 'three';

function boxAssembly(parts) {
  const positions = [], normals = [], indices = [];
  for (const part of parts) {
    const geometry = new THREE.BoxGeometry(...part.size);
    geometry.translate(...part.center);
    const p = geometry.attributes.position, n = geometry.attributes.normal;
    const offset = positions.length / 3;
    for (let i = 0; i < p.count; i++) {
      positions.push(p.getX(i), p.getY(i), p.getZ(i));
      normals.push(n.getX(i), n.getY(i), n.getZ(i));
    }
    for (const index of geometry.index.array) indices.push(offset + index);
    geometry.dispose();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  return geometry;
}

export function installDoor(scene, spec, {decorate=true}={}) {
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
  if (!decorate) return doorLeaf;
  // Shallow applied mouldings make the two recessed fields legible at close range.
  const trim = [];
  for (const [bottom, top, width] of [[1.70, 3.03, 1.53], [0.405, 1.415, 1.53]]) {
    const left = (1.8 - width) / 2, right = left + width;
    const z = 0.085;
    trim.push(
      {size:[0.045, top - bottom, 0.035], center:[left, (bottom + top) / 2, z]},
      {size:[0.045, top - bottom, 0.035], center:[right, (bottom + top) / 2, z]},
      {size:[width, 0.045, 0.035], center:[0.9, bottom, z]},
      {size:[width, 0.045, 0.035], center:[0.9, top, z]}
    );
  }
  doorLeaf.add(new THREE.Mesh(boxAssembly(trim), new THREE.MeshStandardMaterial({color:0x9a7650, roughness:0.72})));
  // A slim brass escutcheon and lever stay within the existing leaf envelope.
  const brass = [
    {size:[0.075, 0.25, 0.025], center:[1.58, 1.02, 0.095]},
    {size:[0.20, 0.035, 0.055], center:[1.49, 1.04, 0.125]},
    {size:[0.055, 0.055, 0.055], center:[1.40, 1.04, 0.125]}
  ];
  doorLeaf.add(new THREE.Mesh(boxAssembly(brass), new THREE.MeshStandardMaterial({color:0xb39152, metalness:0.72, roughness:0.32})));
  return doorLeaf;
}
