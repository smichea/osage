// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {Box3, Matrix4} from 'three';

export const tileSize = 64;
export const views = 3;
const side = 2 * tileSize, area = side * side;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// Three orthographic z buffers in one pass over indexed, instanced
// geometry. Horizontal +X, -Z, +X and vertical +Y, +Y, -Z respectively.
// The origin stays on the centre line even in asymmetric crowns.
function frame() {
  const z = new Float32Array(area).fill(-Infinity);
  const pigment = new Uint8Array(area), intensity = new Float32Array(area);
  function face(ax, ay, az, bx, by, bz, cx, cy, cz, colour, light) {
    const y0 = Math.ceil(Math.min(ay, by, cy) - .5), y1 = Math.floor(Math.max(ay, by, cy) - .5);
    if (y0 > y1) return;
    const x0 = Math.ceil(Math.min(ax, bx, cx) - .5), x1 = Math.floor(Math.max(ax, bx, cx) - .5);
    if (x0 > x1) return;
    const dx = bx - ax, dy = by - ay, ex = cx - ax, ey = cy - ay;
    const det = dx * ey - dy * ex;
    if (Math.abs(det) < 1e-10) return;
    for (let y = y0; y <= y1; y++) {
      const t = y + .5 - ay;
      for (let x = x0; x <= x1; x++) {
        const s = x + .5 - ax;
        const u = (s * ey - t * ex) / det, v = (t * dx - s * dy) / det;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const i = y * side + x, depth = az + (bz - az) * u + (cz - az) * v;
        if (depth <= z[i]) continue;
        z[i] = depth;
        pigment[i] = colour;
        intensity[i] = light;
      }
    }
  }
  return {z, pigment, intensity, face};
}

// Two bits for organ, two for multisample coverage minus one and
// four for illumination. Zero is reserved for transparent background.
function resolve({z, pigment, intensity}, output, offset, view, radius, height, top) {
  const kinds = new Uint8Array(4), light = new Float32Array(4);
  const row = [0, 1, side, side + 1];
  for (let y = 0; y < side; y += 2) for (let x = 0; x < side; x += 2) {
    const origin = y * side + x;
    let n = 0, winner = 0;
    kinds.fill(0);
    light.fill(0);
    for (const sample of row) {
      const i = origin + sample, d = z[i];
      if (d === -Infinity) continue;
      const k = pigment[i];
      n++;
      kinds[k]++;
      if (kinds[k] >= kinds[winner]) winner = k;
      const v = (y + .5 - 4) / (side - 8);
      const h = view === 2 ? d / height : v;
      const a = view === 1 ? side / 2 + d * (side - 8) / (2 * radius) : x;
      const b = view === 0 ? side / 2 - d * (side - 8) / (2 * radius) : view === 1 ? x : y;
      const j = Math.floor(b) * side + Math.floor(a);
      let cover = 0;
      for (const t of [-1, 0, 1]) {
        const ceiling = top[j + t - side];
        if (ceiling > height * (h + .04)) cover++;
      }
      const shade = .71 + .42 * h - .085 * cover + .12 * (.5 - x / side);
      light[k] += intensity[i] * shade;
    }
    if (n) {
      const l = Math.round((light[winner] / kinds[winner] - .28) * 13);
      output[offset] = (winner << 6) | ((n - 1) << 4) | clamp(l, 1, 15);
    }
    offset++;
  }
}

/** Return three packed tiles and exact light draw counts for an upright
 * tree in local coordinates. The outer two texels are a transparent guard. */
export function projectCrown(group, bounds = new Box3().setFromObject(group)) {
  if (!bounds.containsBox(new Box3().setFromObject(group)))
    throw new RangeError('Crown outside shared frame');
  const {min, max} = bounds;
  const height = max.y + Math.max(0, -min.y);
  const bottom = Math.min(0, min.y);
  const radius = Math.max(-min.x, max.x, -min.z, max.z);
  if (!(height > 0 && radius > 0 && Number.isFinite(radius + height)))
    throw new RangeError('Invalid crown bounds');
  const horizontal = (side - 8) / (2 * radius), vertical = (side - 8) / height;
  const front = frame(), right = frame(), above = frame();
  const matrix = new Matrix4();
  let triangles = 0, bytes = 0;
  for (const mesh of group.children) {
    if (!mesh.count) continue;
    const g = mesh.geometry, p = g.attributes.position.array, ix = g.index.array;
    const kind = mesh.name === 'flowers' ? 2 : mesh.name === 'foliage' ? 1 : 0;
    const count = mesh.isInstancedMesh ? mesh.count : 1;
    triangles += count * ix.length / 3;
    bytes += ix.byteLength + Object.values(g.attributes).reduce((sum, a) => sum + a.array.byteLength, 0);
    if (mesh.isInstancedMesh) bytes += mesh.instanceMatrix.array.byteLength + (mesh.instanceColor?.array.byteLength ?? 0);
    const x = new Float32Array(p.length / 3), y = new Float32Array(x.length), z = new Float32Array(x.length);
    for (let copy = 0; copy < count; copy++) {
      if (mesh.isInstancedMesh) mesh.getMatrixAt(copy, matrix);
      else matrix.identity();
      const m = matrix.elements;
      for (let i = 0, j = 0; i < p.length; i += 3, j++) {
        const a = p[i], b = p[i+1], c = p[i+2];
        x[j] = a*m[0] + b*m[4] + c*m[8] + m[12];
        y[j] = a*m[1] + b*m[5] + c*m[9] + m[13] - bottom;
        z[j] = a*m[2] + b*m[6] + c*m[10] + m[14];
      }
      for (let i = 0; i < ix.length; i += 3) {
        const a = ix[i], b = ix[i+1], c = ix[i+2];
        const ax = x[a], ay = y[a], az = z[a], bx = x[b], by = y[b], bz = z[b], cx = x[c], cy = y[c], cz = z[c];
        const ux = bx-ax, uy = by-ay, uz = bz-az, vx = cx-ax, vy = cy-ay, vz = cz-az;
        const nx = uy*vz-uz*vy, ny = uz*vx-ux*vz, nz = ux*vy-uy*vx;
        const length = Math.sqrt(nx*nx + ny*ny + nz*nz);
        const diffuse = Math.abs(-.53*nx + .78*ny + .33*nz) / (length || 1);
        const l = .63 + .62 * diffuse;
        const xa = side/2 + horizontal*ax, xb = side/2 + horizontal*bx, xc = side/2 + horizontal*cx;
        const za = side/2 - horizontal*az, zb = side/2 - horizontal*bz, zc = side/2 - horizontal*cz;
        const ya = 4 + vertical*ay, yb = 4 + vertical*by, yc = 4 + vertical*cy;
        front.face(xa, ya, az, xb, yb, bz, xc, yc, cz, kind, l);
        right.face(za, ya, ax, zb, yb, bx, zc, yc, cx, kind, l);
        above.face(xa, za, ay, xb, zb, by, xc, zc, cy, kind, l);
      }
    }
  }
  const pixels = new Uint8Array(views * tileSize ** 2);
  for (const [view, layer] of [front, right, above].entries())
    resolve(layer, pixels, view * tileSize ** 2, view, radius, height, above.z);
  return {pixels, radius, height, bottom, triangles, bytes};
}
