// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {BufferGeometry, Color, Float32BufferAttribute, Vector3} from 'three';
import {bladeFactor} from './life.mjs';
import {seasonalGreen} from './flowers.mjs';
import {choices, derive} from '../../../../crates/osage-procedural/web/arbor.mjs';

// The local Y axis is the midrib. Unit blades receive their final size
// in the instance transform. Reserve the last vertex for the central
// tip so distantLeaf can integrate the light blade in the XY plane.
export function frondBlade(species, seed, detail, density = 1) {
  const pos = [], rgb = [], uv = [], index = [];
  const rand = choices(derive(seed, 8103));
  function vertex(x, y, z, tint) {
    pos.push(x, y, z);
    uv.push(.5 + .5 * x, y);
    rgb.push(tint, tint, tint * .96);
    return pos.length / 3 - 1;
  }
  const base = vertex(0, 0, 0, .6);
  if (species === 'fan') {
    // Alternating long ridges and short valleys split the outer rim.
    const n = 2 * Math.round([7, 12, 20][detail] * Math.sqrt(density)), arc = 1.29;
    const rings = [0.24, .52, .78, 1], grid = [];
    for (let k = -n; k <= n; k++) {
      const row = [], a = arc * k / n, fold = k % 2 !== 0;
      const length = k ? rand(.91, .997) * (1 - .18 * (k / n) ** 2) : 1;
      const gap = fold ? rand(.61, .87) : 1;
      for (const t of rings) {
        const s = length * t * gap;
        const x = Math.sin(a) * s, y = Math.cos(a) * s;
        const z = (fold ? -.029 : .031) * s - (.16 + .26 * s) * x * x +
          .12 * s * (1 - s) + .038 * Math.sin(5 * a) * s ** 3;
        row.push(k === 0 && t === 1 ? -1 : vertex(x, y, z, (.7 + .28 * t) * (fold ? .86 : 1.08)));
      }
      grid.push(row);
    }
    grid[n][rings.length - 1] = vertex(0, 1, 0, 1.06);
    for (let i = 1; i < grid.length; i++) {
      const a = grid[i - 1], b = grid[i];
      index.push(base, b[0], a[0]);
      for (let j = 1; j < rings.length; j++)
        index.push(a[j-1], b[j-1], b[j], a[j-1], b[j], a[j]);
    }
  } else {
    const fern = species === 'fern', steps = [4, 10, 28][detail];
    let last;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const w = (.5 - .17 * t) * Math.sin(Math.PI * t ** (fern ? .84 : .73)) ** (fern ? .46 : .68);
      const z = -(fern ? .14 : .34) * t ** 2;
      const edge = z - .048 * w, tone = .64 + .36 * t;
      const tooth = fern && detail && i % 2 ? .72 : 1;
      const left = vertex(-w * tooth, t, edge, tone * .92);
      const mid = vertex(0, t, z, tone * 1.1);
      const right = vertex(w * tooth, t, edge, tone);
      if (last) index.push(last[0], last[1], mid, last[0], mid, left, last[1], last[2], right, last[1], right, mid);
      else index.push(base, mid, left, base, right, mid);
      last = [left, mid, right];
    }
    const tip = vertex(0, 1, fern ? -.14 : -.34, 1.07);
    index.push(last[0], last[1], tip, last[1], last[2], tip);
  }
  const geometry = new BufferGeometry();
  for (const [name, data, size] of [['position', pos, 3], ['color', rgb, 3], ['uv', uv, 2]])
    geometry.setAttribute(name, new Float32BufferAttribute(data, size));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

export function frondPlacement({species, dna}, detail) {
  const fan = species === 'fan', fern = species === 'fern';
  const green = dna.life ? seasonalGreen(dna) : new Color(dna.green), up = new Vector3(0, 1, 0);
  const x = new Vector3(), y = new Vector3(), z = new Vector3(), scale = new Vector3();
  const size = dna.leafScale * bladeFactor(dna.life);
  return (matrix, color, origin, tangent, rand, j, rib) => {
    let length, width, roll;
    if (fan) {
      // The central ridge spans the outer part of the petiole.
      origin = rib.points[rib.hub];
      y.subVectors(rib.points.at(-1), origin);
      length = y.length();
      y.normalize();
      width = length * size * 1.12;
      roll = rand(-.48, .48);
    } else {
      // Full and light strides are both odd. Alternation thus survives
      // the stride of three. The two sides converge towards the tip.
      const t = j / rib.count, sign = j % 2 ? 1 : -1;
      const taper = (.52 + .48 * Math.sin(Math.PI * t) ** .6) * (1 - .54 * t ** 3);
      length = rib.span * (fern ? .36 : .28) * size * taper * rand(.88, 1.13);
      width = rib.span / rib.count * 3.85 * Math.sqrt(taper * size) * (detail ? 1 : 2.55);
      y.crossVectors(up, rib.out).multiplyScalar(sign);
      y.addScaledVector(tangent, .32 + .75 * t + rand(-.13, .13));
      y.y += .18 - .44 * dna.growth.droop + rand(-.13, .13);
      y.normalize();
      roll = sign * rand(.02, .38);
    }
    x.crossVectors(y, up).normalize().applyAxisAngle(y, roll);
    z.crossVectors(x, y);
    // Compensate for arbor's default light proxy. A fan keeps its
    // complete span, while a thinned leaflet widens along X alone.
    scale.set(width / (detail ? 1 : 1.7), length / (detail ? 1 : 1.53), length);
    matrix.makeBasis(x, y, z).scale(scale).setPosition(origin);
    color.copy(green).multiplyScalar((.54 + .52 * rib.age) * rand(.84, 1.15));
    color.r *= 1.27 - .23 * rib.age;
    const peak = Math.max(color.r, color.g, color.b);
    if (peak > .88) color.multiplyScalar(.88 / peak);
  };
}
