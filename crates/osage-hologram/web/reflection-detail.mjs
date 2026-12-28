// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import * as THREE from 'three';

// Reflect the object instead of the eye. The horizontal flip in the mirror
// view does not change the distance to the optical axis. Keep the primary
// mesh if the sphere can meet the near plane.
function projectedError(centre, radius, error, focal, near) {
  const z = -centre.z - radius;
  if (z <= near) return Infinity;
  const lateral = Math.hypot(centre.x, centre.y) + radius;
  return error * focal / z * Math.hypot(1, lateral / z);
}

// Exact low point of a transformed local box along the world Y axis.
// Either set of triangles stays inside it because they share positions.
function lowestPoint({min, max}, {elements: m}) {
  return m[13] + m[1] * (m[1] < 0 ? max.x : min.x) +
    m[5] * (m[5] < 0 ? max.y : min.y) + m[9] * (m[9] < 0 ? max.z : min.z);
}

// The simplified list cannot represent a slice of the source index.
function fullRange(source) {
  const {start, count} = source.drawRange;
  return start === 0 && count >= source.index.count;
}

// One synchronous render of a flat horizontal mirror. Alternative indices
// borrow the immutable vertex attributes. Never dispose the main buffers.
export function reflectionDetail(source, meshes, indices, error) {
  if (!Number.isFinite(error) || error < 0 || !indices.length || indices.length % 3 ||
      indices.length >= source.index.count || !(indices instanceof Uint16Array || indices instanceof Uint32Array) ||
      indices.some(i => i >= source.attributes.position.count)) throw new RangeError('invalid reflected mesh');
  if (!source.boundingSphere) source.computeBoundingSphere();
  if (!source.boundingBox) source.computeBoundingBox();
  const proxy = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes)) proxy.setAttribute(name, attribute);
  proxy.setIndex(new THREE.BufferAttribute(indices, 1));
  proxy.boundingSphere = source.boundingSphere.clone();
  const rows = [...new Set(meshes)].map(mesh => ({mesh, coarse: false}));
  const centre = new THREE.Vector3();
  const changed = [];
  let disposed = false;

  function draw(camera, target, waterY, render) {
    if (disposed || changed.length || !camera.isPerspectiveCamera || camera.isArrayCamera ||
        !Number.isFinite(waterY) || !(target.width > 0 && target.height > 0)) return render();
    const p = camera.projectionMatrix.elements;
    const focal = Math.max(target.width * p[0], target.height * p[5]) * .5;
    // The owner can change the range during preparation or between draws.
    const whole = fullRange(source);
    try {
      for (const row of rows) {
        const {mesh, coarse} = row;
        // Retention requires an eligible placement on consecutive draws.
        row.coarse = false;
        if (!whole || !mesh.visible || mesh.geometry !== source || mesh.isSkinnedMesh || mesh.isInstancedMesh ||
            mesh.isBatchedMesh || mesh.morphTargetInfluences || !mesh.material?.isMeshStandardMaterial ||
            mesh.material.transparent || mesh.material.alphaTest || mesh.material.alphaHash ||
            mesh.material.transmission > 0 || mesh.material.displacementMap) continue;
        const m = mesh.matrixWorld;
        // The reflector clips at the water. Subpixel displacements can
        // remove an entire shallow ridge at that cut.
        if (!(lowestPoint(source.boundingBox, m) > waterY)) continue;
        const scale = m.getMaxScaleOnAxis();
        centre.copy(source.boundingSphere.center).applyMatrix4(m);
        centre.y = 2 * waterY - centre.y;
        centre.applyMatrix4(camera.matrixWorldInverse);
        const estimate = projectedError(centre, source.boundingSphere.radius * scale, error * scale, focal, camera.near);
        row.coarse = estimate <= (coarse ? .3 : .25);
        if (!row.coarse) continue;
        mesh.geometry = proxy;
        changed.push(mesh);
      }
      return render();
    } finally {
      // The owner can replace a mesh inside a render callback.
      for (const mesh of changed) if (mesh.geometry === proxy) mesh.geometry = source;
      changed.length = 0;
    }
  }

  return {
    draw,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const name of Object.keys(proxy.attributes)) proxy.deleteAttribute(name);
      proxy.dispose();
    },
  };
}

// Preparation is optional. Only accept tightly packed static coloured
// triangle meshes. Worker messages copy inputs so live arrays remain usable.
export function prepareReflection(source, meshes, signal) {
  const {position, color} = source.attributes;
  const triple = a => a?.itemSize === 3 && a.isBufferAttribute && a.array instanceof Float32Array;
  if (signal.aborted || !meshes.length || source.groups.length || !source.index?.isBufferAttribute ||
      !triple(position) || !triple(color) || position.count !== color.count ||
      source.index.count <= 6000 || source.index.count % 3 || !fullRange(source)) return Promise.resolve(null);
  return new Promise(resolve => {
    let worker;
    function done(result) {
      worker?.terminate();
      signal.removeEventListener('abort', abort);
      resolve(result);
    }
    function abort() { done(null); }
    try {
      worker = new Worker(new URL('./reflection-worker.mjs', import.meta.url), {type: 'module'});
      signal.addEventListener('abort', abort, {once: true});
      worker.onmessage = ({data}) => {
        if (signal.aborted || !data) return abort();
        try {
          const detail = reflectionDetail(source, meshes, data.indices, data.error);
          done(detail);
          signal.addEventListener('abort', () => detail.dispose(), {once: true});
        } catch { abort(); }
      };
      worker.onerror = worker.onmessageerror = abort;
      worker.postMessage({indices: source.index.array, positions: position.array, colours: color.array});
    } catch { abort(); }
  });
}
