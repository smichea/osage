// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {
  BufferAttribute, BufferGeometry, DataTexture, Matrix3, Matrix4, Mesh,
  RGBAFormat, UnsignedByteType, Vector3,
} from 'three';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';

// Three r187 can write raw RGBA data directly to PNG. Its normal
// inversion and roughness merge paths expect drawable images instead.
// See research/trees-glb.md for the two colour conventions.
function wood(source) {
  const part = source.clone(false);
  const m = part.material = source.material.clone();
  for (const map of [m.map, m.normalMap, m.roughnessMap]) {
    if (!map?.isDataTexture || map.flipY || map.format !== RGBAFormat || map.type !== UnsignedByteType)
      throw new TypeError('Expected unflipped RGBA8 bark data');
  }
  if (m.metalness !== 0 || m.metalnessMap || m.normalScale.x !== m.normalScale.y || m.normalScale.x <= 0)
    throw new TypeError('Expected dielectric bark with positive isotropic normal scale');

  // Roughness already occupies G. A zero metallic factor makes B immaterial.
  m.metalnessMap = m.roughnessMap;
  if (!part.geometry.hasAttribute('tangent')) {
    const n = m.normalMap;
    const {width, height} = n.image;
    const data = n.image.data.slice();
    for (let i = 1; i < data.length; i += 4) data[i] = 255 - data[i];
    m.normalMap = new DataTexture(data, width, height, n.format, n.type,
      n.mapping, n.wrapS, n.wrapT, n.magFilter, n.minFilter);
    // Green has already been converted for glTF's tangent convention.
    // The writer uses the absolute X scale and now skips its own flip.
    m.normalScale.y *= -1;
  }
  return part;
}

// Keep vertex RGB within [0,1] even where the blade uses a light vein
// multiplier above one. Readers ignoring _COLOR_0 see a tinted blade.
function colouredCrown(source) {
  const crown = source.clone(false);
  crown.geometry = source.geometry.clone();
  const tints = crown.instanceColor.array;
  const colours = crown.geometry.attributes.color.array;
  const peak = [0, 0, 0];
  for (let i = 0; i < tints.length; i++) {
    const c = i % 3;
    if (!(tints[i] >= 0 && Number.isFinite(tints[i]))) throw new RangeError('Invalid leaf tint');
    peak[c] = Math.max(peak[c], tints[i]);
  }
  for (let i = 0; i < colours.length; i++) {
    colours[i] *= peak[i % 3];
    if (!(colours[i] >= 0 && colours[i] <= 1)) throw new RangeError('Leaf colour outside glTF range');
  }
  for (let i = 0; i < tints.length; i++) tints[i] /= peak[i % 3] || 1;
  return crown;
}

// Bake only the instance transforms. The mesh and root keep their own
// transforms in the scene graph. The generated instances have positive
// scales and no shear. Each indexed blade carries position, normal, UV, RGB.
function expandedCrown(crown) {
  const {count, geometry, instanceColor} = crown;
  const {position, normal, color, uv} = geometry.attributes;
  const vertices = position.count * count;
  const stride = geometry.index.count;
  const positions = new Float32Array(vertices * 3);
  const normals = new Float32Array(vertices * 3);
  const colours = new Float32Array(vertices * 3);
  const uvs = new Float32Array(vertices * 2);
  const indices = new Uint32Array(stride * count);
  const transform = new Matrix4(), directions = new Matrix3();
  const tint = new Vector3(), v = new Vector3();
  for (let i = 0; i < count; i++) {
    const first = i * position.count;
    crown.getMatrixAt(i, transform);
    directions.getNormalMatrix(transform);
    tint.fromBufferAttribute(instanceColor, i);
    for (let j = 0; j < position.count; j++) {
      const offset = (first + j) * 3;
      v.fromBufferAttribute(position, j).applyMatrix4(transform).toArray(positions, offset);
      v.fromBufferAttribute(normal, j).applyNormalMatrix(directions).toArray(normals, offset);
      v.fromBufferAttribute(color, j).multiply(tint).toArray(colours, offset);
    }
    uvs.set(uv.array, first * 2);
    for (let j = 0; j < stride; j++) indices[i * stride + j] = first + geometry.index.getX(j);
  }
  const mesh = new Mesh().copy(crown, false);
  mesh.geometry = new BufferGeometry()
    .setAttribute('position', new BufferAttribute(positions, 3))
    .setAttribute('normal', new BufferAttribute(normals, 3))
    .setAttribute('color', new BufferAttribute(colours, 3))
    .setAttribute('uv', new BufferAttribute(uvs, 2))
    .setIndex(new BufferAttribute(indices, 1));
  return mesh;
}

/** Export a static, complete tree group, independent of viewer visibility.
 * Returns a GLB ArrayBuffer. Requires the browser's image and FileReader APIs.
 * The portable mode expands all leaf instances and needs more temporary RAM. */
export async function treeGLB(root, mode = 'compact') {
  if (mode !== 'compact' && mode !== 'portable') throw new RangeError('Unknown tree encoding');
  if (!root?.isGroup) throw new TypeError('Expected a tree group');
  if (root.children.filter(child => child.name === 'foliage').length > 1)
    throw new TypeError('Export a static tree level instead of a transition view');
  const snapshot = root.clone(false);
  const names = ['trunk', 'branches', 'foliage'];
  if (root.children.some(c => c.name === 'flowers')) names.push('flowers');
  for (const name of names) {
    const part = root.children.find(child => child.name === name);
    if (!part?.isMesh || !part.material.isMeshStandardMaterial || !part.geometry.index)
      throw new TypeError('Missing tree mesh ' + name);
    if (name === 'trunk' || name === 'branches') {
      snapshot.add(wood(part));
      continue;
    }
    // A deciduous winter has no leaf accessor. glTF forbids count 0.
    if (name === 'foliage' && part.isInstancedMesh && part.count === 0 &&
        (root.userData.dna?.bloom || root.userData.dna?.life?.habit==='deciduous' &&
          root.userData.dna.life.season==='winter')) continue;
    if (!part.isInstancedMesh || !part.count || part.instanceColor?.count !== part.count
      || part.instanceColor.itemSize !== 3 || part.geometry.attributes.color?.itemSize !== 3)
      throw new TypeError('Expected an instanced crown with RGB tints');
    const crown = colouredCrown(part);
    snapshot.add(mode === 'portable' ? expandedCrown(crown) : crown);
  }
  return new GLTFExporter().parseAsync(snapshot, {binary: true, onlyVisible: false});
}
