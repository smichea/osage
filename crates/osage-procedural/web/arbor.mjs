// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {
  BufferAttribute, BufferGeometry, Color, DataTexture, DoubleSide, InstancedMesh,
  LinearFilter, LinearMipmapLinearFilter, Matrix4, MeshStandardMaterial, RepeatWrapping,
  SRGBColorSpace, Vector3,
} from 'three';

// Domain-separated visual choices. Keep slot paths as identities, since
// this 32-bit mixer can collide. No dependence on global random state.
export function derive(seed, slot) {
  let x = seed ^ Math.imul(slot + 1, 0x9e3779b9);
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
}

export function choices(seed) {
  let n = 0;
  return (lo = 0, hi = 1) => lo + (hi - lo) * (derive(seed, n++) / 4294967296);
}

// Author the full set of anchors once. Every support is a real knot on
// its parent curve. A generator may prune at a path before building a mesh.
export function axis(parent, knot, slot, seed, points, radii, count = 0) {
  if (parent) {
    points[0] = parent.points[knot];
    seed = derive(parent.seed, slot);
  }
  return {seed, path: parent ? parent.path + '/' + slot : '', knot, points, radii, count};
}

export function material(tile, strength) {
  function texture(pixels, colour = false) {
    const map = new DataTexture(pixels, tile.width ?? tile.size, tile.height ?? tile.size);
    map.wrapS = map.wrapT = RepeatWrapping;
    map.magFilter = LinearFilter;
    map.minFilter = LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    if (colour) map.colorSpace = SRGBColorSpace;
    map.needsUpdate = true;
    return map;
  }
  const m = new MeshStandardMaterial({
    vertexColors: true, roughness: 1, map: texture(tile.color, true),
    normalMap: texture(tile.normal), roughnessMap: texture(tile.roughness),
  });
  m.normalScale.setScalar(strength);
  return m;
}

// Variable-radius, parallel-transported rings. At each join the two
// tubes overlap. The unique stem chart has its seam on the back (-Z).
export function sweep(axes, detail, tint, chartHeight = 0) {
  const sides = a => chartHeight ? (detail ? 48 : 16)
    : a.radii[0] > .065 ? (detail ? 12 : 7) : a.radii[0] > .018 ? (detail ? 7 : 4) : (detail ? 4 : 3);
  let vertices = 0, triangles = 0;
  for (const a of axes) {
    vertices += (sides(a) + 1) * a.points.length;
    triangles += 2 * sides(a) * (a.points.length - 1);
  }
  const positions = new Float32Array(3 * vertices), normals = new Float32Array(3 * vertices);
  const colors = new Float32Array(3 * vertices), uvs = new Float32Array(2 * vertices);
  const indices = vertices > 65535 ? new Uint32Array(3 * triangles) : new Uint16Array(3 * triangles);
  const x = new Vector3(), z = new Vector3(), tangent = new Vector3(), out = new Vector3();
  const point = new Vector3(), colour = new Color();
  let v = 0, k = 0;
  for (const a of axes) {
    const n = sides(a), end = a.points.length - 1;
    const random = choices(derive(a.seed, 0x776f6f64));
    const offset = random(), phase = random(0, 6.28);
    let distance = 0;
    z.set(0, 0, 1);
    for (let i = 0; i <= end; i++) {
      const centre = a.points[i], r = a.radii[i];
      if (i) distance += centre.distanceTo(a.points[i - 1]);
      const prev = Math.max(0, i - 1), next = Math.min(end, i + 1);
      tangent.subVectors(a.points[next], a.points[prev]);
      const slope = (a.radii[prev] - a.radii[next]) / Math.max(1e-6, tangent.length());
      tangent.normalize();
      if (chartHeight) {
        x.set(1, 0, 0);
        z.set(0, 0, 1);
      } else {
        if (Math.abs(tangent.dot(z)) > .999) z.set(1, 0, 0);
        x.crossVectors(tangent, z).normalize();
        z.crossVectors(x, tangent).normalize();
      }
      tint(colour, a, i);
      for (let j = 0; j <= n; j++, v++) {
        const u = j / n, angle = ((j % n) / n - .5) * 2 * Math.PI;
        out.copy(z).multiplyScalar(Math.cos(angle)).addScaledVector(x, Math.sin(angle));
        const relief = chartHeight ? (.025 + .17 * Math.exp(-centre.y * 2.8)) *
          (Math.sin(7 * angle + phase + centre.y * .38) + .36 * Math.sin(13 * angle + phase)) : 0;
        point.copy(centre).addScaledVector(out, r * (1 + relief)).toArray(positions, 3 * v);
        const along = chartHeight ? (slope - out.dot(tangent)) / Math.max(.1, tangent.y) : slope;
        if (chartHeight) out.y += along;
        else out.addScaledVector(tangent, along);
        out.normalize().toArray(normals, 3 * v);
        colour.toArray(colors, 3 * v);
        uvs[2 * v] = chartHeight ? u : u + offset;
        uvs[2 * v + 1] = chartHeight ? centre.y / chartHeight : distance + offset;
        if (i && j) {
          const left = v - n - 2;
          indices[k++] = left; indices[k++] = left + 1; indices[k++] = v;
          indices[k++] = left; indices[k++] = v; indices[k++] = v - 1;
        }
      }
    }
  }
  const geometry = new BufferGeometry();
  for (const [name, data, size] of [['position', positions, 3], ['normal', normals, 3],
    ['color', colors, 3], ['uv', uvs, 2]]) geometry.setAttribute(name, new BufferAttribute(data, size));
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.computeBoundingBox();
  return geometry;
}

// Count before allocating. The chosen addresses at the cheaper detail
// are a subset of the full set. Scaling a proxy never moves its insertion.
export function foliage(shoots, blade, detail, pose, limit = 180000) {
  const stride = detail ? 1 : 3;
  let count = 0;
  for (const a of shoots) count += Math.ceil(a.count / stride);
  if (!Number.isSafeInteger(count) || count < 1 || count > limit) throw new RangeError('Foliage budget exceeded');
  const material = new MeshStandardMaterial({vertexColors: true, side: DoubleSide, roughness: .82});
  const result = new InstancedMesh(blade, material, count);
  const matrix = new Matrix4(), color = new Color(), start = new Vector3(), direction = new Vector3();
  let index = 0;
  for (const a of shoots) {
    const steps = a.points.length - 1;
    for (let j = 0; j < a.count; j += stride) {
      const seed = derive(derive(a.seed, 0x4c454146), j);
      const random = choices(seed);
      const t = a.begin + (1 - a.begin) * (j + random(.1, .9)) / a.count;
      const s = t * steps, knot = Math.min(steps - 1, Math.floor(s));
      start.lerpVectors(a.points[knot], a.points[knot + 1], s - knot);
      direction.subVectors(a.points[knot + 1], a.points[knot]).normalize();
      pose(matrix, color, start, direction, random, j, a);
      if (!detail) matrix.scale(proxy);
      result.setMatrixAt(index, matrix);
      result.setColorAt(index++, color);
    }
  }
  result.name = 'foliage';
  result.castShadow = result.receiveShadow = true;
  result.computeBoundingBox();
  result.computeBoundingSphere();
  return result;
}

const proxy = new Vector3(1.7, 1.53, 1);
