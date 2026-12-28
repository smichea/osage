// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import * as T from 'three';
import {sampleMotion} from './sample-motion.mjs';

// A strip is the open interval between two consecutive sample lines.
// Keep the boundary region for raster snapping and projection roundoff.
function strip(value, margin) {
  // The lens and dot-product bounds below keep both shifted coordinates
  // inside (0, 32767), including the diagonals. Crossing a line gives
  // lo - hi = -1, reserving the high bit for uncertain labels.
  const shifted = value + 8192;
  const lo = (shifted - margin) | 0, hi = (shifted + margin) | 0;
  return lo | (lo - hi);
}

function between(labels, a, b, c) {
  // Two 16-bit directions per word. A half is zero iff all three
  // labels match and are valid. Only ask whether either half is zero.
  const x = labels[a];
  const different = (x ^ labels[b]) | (x ^ labels[c]) | (x & 0x80008000);
  return ((different - 0x10001) & ~different & 0x80008000) !== 0;
}

function compact(labels, points, indices, matrix, width, height, output, diagonal, motion) {
  const [axes, slopes] = labels, m = matrix.elements;
  const ox = .5 + (motion?.x.offset ?? 0), oy = .5 + (motion?.y.offset ?? 0);
  const mx = .08 + (motion?.x.pad ?? 0), my = .08 + (motion?.y.pad ?? 0);
  for (let j = 0, i = 0; j < points.length; j += 3, ++i) {
    const x = points[j], y = points[j+1], z = points[j+2];
    const iw = 1 / (m[3]*x + m[7]*y + m[11]*z + m[15]);
    // Shift half-integer sample centres to the integer lattice.
    const a = width * .5 * (1 + (m[0]*x + m[4]*y + m[8]*z + m[12])*iw) + ox;
    const b = height * .5 * (1 + (m[1]*x + m[5]*y + m[9]*z + m[13])*iw) + oy;
    // Cover a 1/16-pixel snap plus transformation error on each axis.
    axes[i] = (strip(a, mx) & 65535) | (strip(b, my) << 16);
    if (diagonal) slopes[i] = (strip(a + b, mx + my) & 65535) | (strip(a - b, mx + my) << 16);
  }
  let n = 0;
  for (let j = 0; j < indices.length; j += 3) {
    const a = indices[j], b = indices[j+1], c = indices[j+2];
    if (between(axes,a,b,c) || (diagonal && between(slopes,a,b,c))) continue;
    if (n === output.length) return -1;
    output[n++] = a;
    output[n++] = b;
    output[n++] = c;
  }
  return n;
}

function eligible(mesh, source) {
  const m = mesh.material;
  return mesh.isMesh && mesh.visible && mesh.geometry === source &&
    !mesh.isSkinnedMesh && !mesh.isInstancedMesh && !mesh.isBatchedMesh &&
    !mesh.morphTargetInfluences && m?.isMeshStandardMaterial && m.visible &&
    !m.displacementMap && !m.wireframe && !m.transparent && !m.transmission;
}

function borrow(source, capacity) {
  const proxy = new T.BufferGeometry();
  for (const [key, a] of Object.entries(source.attributes)) proxy.setAttribute(key, a);
  proxy.boundingSphere = source.boundingSphere.clone();
  proxy.setIndex(new T.BufferAttribute(new Uint16Array(capacity), 1).setUsage(T.DynamicDrawUsage));
  return proxy;
}

// Static, indexed meshes with standard clip positions in a synchronous,
// single-sample WebGL pass. Limit each index buffer to 40% of its source.
export function sampleFilter(source, meshes, reuse = 'exact') {
  const position = source?.attributes.position, index = source?.index;
  if (!position?.isBufferAttribute || position.itemSize !== 3 || position.normalized ||
      !(position.array instanceof Float32Array) || position.count > 65535 ||
      !index?.isBufferAttribute || index.itemSize !== 1 || index.normalized ||
      !(index.array instanceof Uint16Array || index.array instanceof Uint32Array) ||
      !index.count || index.count % 3 || index.array.some(i => i >= position.count) ||
      source.groups.length || source.isInstancedBufferGeometry || source.morphAttributes.position ||
      !meshes.length || source.drawRange.start || source.drawRange.count < index.count) return null;
  const rows = [...new Set(meshes)].map((mesh, i) => ({mesh, phase:i % 4}));
  const points = position.array, indices = index.array;
  const capacity = Math.floor(index.count * .4 / 3) * 3;
  const pv = position.version, iv = index.version;
  let extent = 0;
  for (const x of points) extent = Math.max(extent, Math.abs(x));
  if (!Number.isFinite(extent) || !capacity) return null;
  if (!source.boundingSphere) source.computeBoundingSphere();
  const {center, radius} = source.boundingSphere;
  const maxRadius = .25 * Math.sqrt(index.count / 3);
  const labels = [new Int32Array(position.count), new Int32Array(position.count)];
  const view = new T.Matrix4(), matrix = new T.Matrix4(), frustum = new T.Frustum();
  const changed = [];
  let active = false, disposed = false;

  function select(renderer, scene, camera, target, diagonal) {
    const {width, height, viewport} = target;
    if (!renderer.isWebGLRenderer || renderer.capabilities.precision !== 'highp' ||
        renderer.shadowMap.enabled && (renderer.shadowMap.autoUpdate || renderer.shadowMap.needsUpdate) ||
        scene.overrideMaterial || !camera.isPerspectiveCamera || camera.isArrayCamera ||
        camera.coordinateSystem !== T.WebGLCoordinateSystem || camera.reversedDepth ||
        source.attributes.position !== position || source.index !== index ||
        position.version !== pv || index.version !== iv || source.groups.length ||
        source.drawRange.start || source.drawRange.count < index.count ||
        target.samples !== 0 || !(width > 0 && width <= 1024 && height > 0 && height <= 1024) ||
        viewport.x || viewport.y || viewport.z !== width || viewport.w !== height) return;
    const p = camera.projectionMatrix.elements;
    if (p[3] || p[7] || p[11] !== -1 || p[15] || p[1] || p[4] || p[12] || p[13] ||
        !(Math.abs(p[0])*width <= 2048 && Math.abs(p[5])*height <= 2048 &&
          Math.abs(p[8]) <= 1 && Math.abs(p[9]) <= 1)) return;
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const focal = .5 * Math.max(Math.abs(p[0])*width, Math.abs(p[5])*height);
    for (const row of rows) {
      const {mesh} = row;
      if (!eligible(mesh, source) || !camera.layers.test(mesh.layers) ||
          (mesh.frustumCulled && !frustum.intersectsObject(mesh))) continue;
      view.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
      const m = view.elements;
      // Avoid scanning a large placement unlikely to fit the index budget.
      const depth = -(m[2]*center.x + m[6]*center.y + m[10]*center.z + m[14]);
      if (!(radius * view.getMaxScaleOnAxis() * focal <= maxRadius * depth)) continue;
      // Bound the absolute dot products and keep every w positive.
      const span = extent * (Math.abs(m[2]) + Math.abs(m[6]) + Math.abs(m[10]));
      const near = -m[14] - span;
      if (!(near >= 2 && -m[14] + span <= 3*near &&
          Math.abs(m[12]) + extent*(Math.abs(m[0])+Math.abs(m[4])+Math.abs(m[8])) <= 3*near &&
          Math.abs(m[13]) + extent*(Math.abs(m[1])+Math.abs(m[5])+Math.abs(m[9])) <= 3*near)) continue;
      const proxy = row.proxy ??= borrow(source, capacity);
      matrix.multiplyMatrices(camera.projectionMatrix, view);
      if (reuse === 'motion' || reuse === 'fixed')
        row.motion ??= sampleMotion(extent, reuse === 'fixed', row.phase);
      const anchor = row.width === width && row.height === height && row.diagonal === diagonal
        ? row.matrix : null;
      const hit = row.motion
        ? row.motion.reuse(anchor, matrix, width, height, row.count >= 0 && row.count < capacity * .8, row.count < 0)
        : anchor && matrix.equals(anchor);
      if (!hit) {
        row.count = compact(labels, points, indices, matrix, width, height, proxy.index.array, diagonal, row.motion);
        (row.matrix ??= new T.Matrix4()).copy(matrix);
        row.width = width;
        row.height = height;
        row.diagonal = diagonal;
        if (row.count > 0) {
          proxy.index.clearUpdateRanges();
          proxy.index.addUpdateRange(0, row.count);
          proxy.index.needsUpdate = true;
        }
      }
      if (row.count < 0) continue;
      proxy.setDrawRange(0, row.count);
      changed.push(mesh);
      mesh.geometry = proxy;
    }
  }

  return {
    draw(scene, target, render, diagonal = true) {
      if (disposed || active || !target?.isWebGLRenderTarget) return render();
      // Reflector builds its oblique camera inside render(). Wait for
      // the actual camera, after matrix updates and before draw sorting.
      const previous = scene.onBeforeRender, own = Object.hasOwn(scene, 'onBeforeRender');
      let selected = false;
      function before(renderer, root, camera, current) {
        previous.apply(this, arguments);
        if (!selected && root === scene && current === target) {
          selected = true;
          select(renderer, scene, camera, target, diagonal);
        }
      }
      scene.onBeforeRender = before;
      active = true;
      try {
        return render();
      } finally {
        if (scene.onBeforeRender === before) {
          if (own) scene.onBeforeRender = previous;
          else delete scene.onBeforeRender;
        }
        for (const mesh of changed) mesh.geometry = source;
        changed.length = 0;
        active = false;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const {proxy} of rows) if (proxy) {
        for (const key of Object.keys(proxy.attributes)) proxy.deleteAttribute(key);
        proxy.dispose();
      }
    },
  };
}
