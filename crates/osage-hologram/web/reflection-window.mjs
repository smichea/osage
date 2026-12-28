// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import * as T from 'three';

// Float32 upload, products and additions in the highp vertex path.
const relative = 2 ** -20;

// Sutherland–Hodgman in local space, before the perspective divide.
// Clipping a convex triangle by six planes leaves at most nine corners.
export function clipPolygon(input, count, output, plane) {
  let n = 0, last = input[count - 1], a = plane.distanceToPoint(last);
  for (let i = 0; i < count; ++i) {
    const point = input[i], b = plane.distanceToPoint(point);
    if (a * b < 0) output[n++].lerpVectors(last, point, a / (a - b));
    if (b >= 0) output[n++].copy(point);
    last = point;
    a = b;
  }
  return n;
}

// A static, translated horizontal receiver for Three r187 Reflector.
// The caller supplies maximum absolute UV offsets over the whole cache
// lifetime. A change to the eye, receiver or offsets needs a fresh draw.
export function reflectionWindow(mesh) {
  const {geometry, matrixWorld} = mesh;
  const {index, attributes: {position}} = geometry;
  if (!index?.isBufferAttribute || index.itemSize !== 1 || index.normalized ||
      !(index.array instanceof Uint16Array || index.array instanceof Uint32Array) ||
      !position?.isBufferAttribute || position.itemSize !== 3 ||
      mesh.isSkinnedMesh || mesh.isBatchedMesh || mesh.isInstancedMesh || mesh.morphTargetInfluences ||
      !index.count || index.count % 3 || index.count > 12288 || position.count > 12288 ||
      index.array.some(i => i >= position.count) ||
      !new T.Matrix4().copyPosition(matrixWorld).equals(matrixWorld) ||
      matrixWorld.elements.slice(12,15).some(x => Math.abs(x) > 10000)) return null;
  const points = Array.from({length: position.count}, (_, i) => new T.Vector3().fromBufferAttribute(position, i));
  if (points.some(p => !(Math.abs(p.y) < 1e-7 && Math.abs(p.x) < 10000 && Math.abs(p.z) < 10000))) return null;
  const reach = points.reduce((r, p) => Math.max(r, Math.abs(p.x) + Math.abs(p.z)), 0);
  const apex = new T.Vector3(), cross = new T.Vector3();
  const model = matrixWorld.clone(), iv = index.version, pv = position.version;
  const matrix = new T.Matrix4(), frustum = new T.Frustum(), projected = new T.Vector3();
  const scratch = () => Array.from({length: 9}, () => new T.Vector3());
  const first = scratch(), second = scratch(), codes = new Uint8Array(points.length);
  const saved = new T.Vector4(), bounds = new T.Box2();
  let active = false;
  let polygon, lastHit = 0;

  function unchanged() {
    return mesh.geometry === geometry && geometry.attributes.position === position && geometry.index === index &&
      position.version === pv && index.version === iv && model.equals(mesh.matrixWorld);
  }

  function code(i) {
    let mask = 0;
    for (let j = 0; j < 6; ++j)
      if (frustum.planes[j].distanceToPoint(points[i]) < 0) mask |= 1 << j;
    return mask;
  }

  function clipped(a, b, c, mask) {
    first[0].copy(points[a]);
    first[1].copy(points[b]);
    first[2].copy(points[c]);
    polygon = first;
    let count = 3;
    for (let j = 0; count && mask && j < 6; ++j) {
      if (!(mask & (1 << j))) continue;
      const output = polygon === first ? second : first;
      count = clipPolygon(polygon, count, output, frustum.planes[j]);
      polygon = output;
    }
    return count;
  }

  function hits(i) {
    const ids = index.array, a = ids[i], b = ids[i+1], c = ids[i+2];
    if (codes[a] === 255) codes[a] = code(a);
    if (codes[b] === 255) codes[b] = code(b);
    if (codes[c] === 255) codes[c] = code(c);
    if (!codes[a] || !codes[b] || !codes[c]) return true;
    if (codes[a] & codes[b] & codes[c]) return false;
    return clipped(a, b, c, codes[a] | codes[b] | codes[c]) > 0;
  }

  // Both entry points must retain the same Float32 clip volume. Only
  // world planes are available in the visibility hook. Recover the local
  // eye from the intersection of three sides before moving any plane.
  function guard() {
    const [right, left, bottom, top, far, near] = frustum.planes;
    if (!(far.normal.dot(near.normal) < -1 + 1e-8)) return false;
    apex.crossVectors(right.normal, left.normal);
    const det = apex.dot(top.normal);
    let extra = 0, scale = reach;
    if (Math.abs(det) > 1e-6) {
      apex.multiplyScalar(-top.constant)
        .addScaledVector(cross.crossVectors(left.normal, top.normal), -right.constant)
        .addScaledVector(cross.crossVectors(top.normal, right.normal), -left.constant)
        .divideScalar(det);
      const n = -near.distanceToPoint(apex), f = far.distanceToPoint(apex);
      // z <= w subtracts two almost equal slopes. A relative error
      // in the depth row moves the far intersection by O(f^2 / n).
      const g = relative * (f + n) / (2 * n);
      if (!(n > 0 && f > n && g < 1)) return false;
      scale += apex.length();
      // The error is interpolated from the original vertices. Depth
      // can cancel across the eye while the absolute errors add.
      extra = Math.max(f * (g + relative) / (1 - g), g * scale + relative * f);
    } else {
      // An orthographic box has no perspective depth amplification.
      if (cross.crossVectors(top.normal, bottom.normal).lengthSq() ||
          apex.lengthSq() || right.normal.dot(left.normal) >= 0 ||
          top.normal.dot(bottom.normal) >= 0) return false;
      for (const plane of frustum.planes) scale = Math.max(scale, Math.abs(plane.constant));
    }
    const allowance = Math.max(.01, 3 * relative * scale);
    for (const plane of frustum.planes) plane.constant += allowance;
    far.constant += extra;
    return true;
  }

  // Refine a positive mesh test before the renderer queues the receiver.
  // Only the triangle index survives across views. Recheck all six planes
  // even when the renderer reuses the frustum object for another camera.
  function intersectsFrustum(world) {
    if (active || !unchanged() || !(world instanceof T.Frustum)) return true;
    const m = model.elements;
    for (let j = 0; j < 6; ++j) {
      const plane = frustum.planes[j].copy(world.planes[j]), n = plane.normal;
      if (!(Math.abs(n.lengthSq() - 1) < 1e-8 && Math.abs(plane.constant) < 40000)) return true;
      plane.constant += n.x*m[12] + n.y*m[13] + n.z*m[14];
    }
    if (!guard()) return true;
    // Six-bit masks leave 255 available for vertices not visited yet.
    codes.fill(255);
    if (hits(lastHit)) return true;
    for (let i = 0; i < index.count; i += 3) {
      if (i !== lastHit && hits(i)) {
        lastHit = i;
        return true;
      }
    }
    return false;
  }

  // Reflector uploads the biased matrix separately. Absolute row
  // products bound cancellation even near the edge of a large mesh.
  // The numerator rows for twice the UV are W-X and W+Y.
  function rowError(row, sign, a, b, c) {
    const m = matrix.elements;
    const x = m[3] + sign*m[row], z = m[11] + sign*m[row+8];
    const offset = m[15] + sign*m[row+12];
    return relative * (Math.abs(offset) + Math.max(
      Math.abs(x*a.x) + Math.abs(z*a.z),
      Math.abs(x*b.x) + Math.abs(z*b.z),
      Math.abs(x*c.x) + Math.abs(z*c.z))) + 1e-7*Math.abs(m[7] + sign*m[row+4]);
  }

  function project(camera) {
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(model);
    frustum.setFromProjectionMatrix(matrix);
    if (!guard()) return false;
    for (let i = 0; i < points.length; ++i) codes[i] = code(i);
    bounds.makeEmpty();
    const ids = index.array, m = matrix.elements;
    for (let i = 0; i < index.count; i += 3) {
      const a = ids[i], b = ids[i+1], c = ids[i+2];
      if (codes[a] & codes[b] & codes[c]) continue;
      const count = clipped(a, b, c, codes[a] | codes[b] | codes[c]);
      if (!count) continue;
      const ex = rowError(0, -1, points[a], points[b], points[c]);
      const ey = rowError(1, 1, points[a], points[b], points[c]);
      const ew = rowError(3, 0, points[a], points[b], points[c]);
      for (let j = 0; j < count; ++j) {
        const p = polygon[j];
        const low = m[3]*p.x + m[7]*p.y + m[11]*p.z + m[15] - ew;
        if (!(low > 0)) return false;
        const {x, y} = projected.copy(p).applyMatrix4(matrix);
        const dx = (ex + Math.abs(1-x)*ew) / low;
        const dy = (ey + Math.abs(1+y)*ew) / low;
        bounds.expandByPoint(projected.set(x-dx, y-dy, 0));
        bounds.expandByPoint(projected.set(x+dx, y+dy, 0));
      }
    }
    return true;
  }

  function draw(camera, target, du, dv, render) {
    const {width: w, height: h, viewport, scissor, texture} = target;
    const eye = camera.matrixWorld.elements, p = camera.projectionMatrix.elements;
    if (active || target.scissorTest || viewport.x || viewport.y || viewport.z !== w || viewport.w !== h ||
        texture.generateMipmaps || texture.anisotropy > 1 || texture.wrapS !== T.ClampToEdgeWrapping ||
        texture.wrapT !== T.ClampToEdgeWrapping || !(du >= 0 && du < 1 && dv >= 0 && dv < 1) ||
        !unchanged() ||
        !camera.isPerspectiveCamera || camera.isArrayCamera || camera.coordinateSystem !== T.WebGLCoordinateSystem ||
        camera.reversedDepth || !(camera.near >= .05 && Number.isFinite(camera.far)) ||
        !(eye[13] > model.elements[13]) || p[1] || p[4] || p[11] !== -1 ||
        !(Math.abs(camera.matrixWorld.determinant() - 1) < 1e-10)) return render();
    for (let i = 0; i < 12; i += 4) {
      const length = eye[i]**2 + eye[i+1]**2 + eye[i+2]**2;
      if (Math.abs(length-1) > 1e-10 || Math.abs(eye[12+i/4]) > 10000) return render();
    }

    if (!project(camera)) return render();
    // Reflector reverses screen X, including the off-centre lens offset.
    // Outward rounding plus two texels covers bilinear taps and arithmetic.
    const {min, max} = bounds;
    saved.copy(scissor);
    if (bounds.isEmpty()) scissor.set(0, 0, 0, 0);
    else {
      const x = Math.max(0, Math.floor((.5 - .5 * max.x - du) * w) - 2);
      const y = Math.max(0, Math.floor((.5 + .5 * min.y - dv) * h) - 2);
      const right = Math.min(w, Math.ceil((.5 - .5 * min.x + du) * w) + 2);
      const top = Math.min(h, Math.ceil((.5 + .5 * max.y + dv) * h) + 2);
      if (!(right > x && top > y) || (right - x === w && top - y === h)) return render();
      scissor.set(x, y, right - x, top - y);
    }
    active = target.scissorTest = true;
    try {
      return render();
    } finally {
      active = target.scissorTest = false;
      scissor.copy(saved);
    }
  }
  draw.intersectsFrustum = intersectsFrustum;
  draw.installCulling = (enabled, onCull) => {
    const previous = mesh.intersectsFrustum;
    const own = Object.hasOwn(mesh, 'intersectsFrustum');
    function test(world) {
      const admitted = previous.call(this, world);
      if (this !== mesh || !enabled()) return admitted;
      if (admitted && intersectsFrustum(world)) return true;
      onCull();
      return false;
    }
    mesh.intersectsFrustum = test;
    return () => {
      if (mesh.intersectsFrustum !== test) return;
      if (own) mesh.intersectsFrustum = previous;
      else delete mesh.intersectsFrustum;
    };
  };
  return draw;
}
