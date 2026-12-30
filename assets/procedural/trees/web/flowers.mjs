// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {
  BufferGeometry, Color, DoubleSide, Float32BufferAttribute, InstancedMesh,
  Matrix4, MeshStandardMaterial, Vector3,
} from 'three';
import {choices, derive} from '../../../../crates/osage-procedural/web/arbor.mjs';
import {bloomPlan} from './bloom.mjs';

const turn = 2 * Math.PI;

// Model a single representative head along +Z. All parts share a draw.
// Petals have a folded cross section, a darker throat and a pale margin.
export function flowerHead({form, petals, colour}, detail) {
  const pos = [], rgb = [], uv = [], indices = [];
  const petal = new Color(colour), cream = new Color('#fff8db'), gold = new Color('#ffbb35');
  const throat = petal.clone().multiplyScalar(.37), tip = petal.clone().lerp(cream, .29);
  const stem = new Color('#657733');
  function point(x, y, z, tint, u, v) {
    pos.push(x, y, z);
    rgb.push(tint.r, tint.g, tint.b);
    uv.push(u, v);
    return pos.length / 3 - 1;
  }
  function polar(angle, r, z, tint, u = .5, v = 0, offset = 0) {
    const x = Math.cos(angle), y = Math.sin(angle);
    return point(x * r - y * offset, y * r + x * offset, z, tint, u, v);
  }
  function join(a, b) {
    for (let i = 1; i < a.length; i++) indices.push(a[i-1], b[i-1], a[i], a[i], b[i-1], b[i]);
  }
  function tube(z0, z1, r0, r1, colour, sides) {
    const a = [], b = [];
    for (let i = 0; i <= sides; i++) {
      const t = i / sides;
      a.push(polar(t * turn, r0, z0, colour, t, 0));
      b.push(polar(t * turn, r1, z1, colour, t, 1));
    }
    join(b, a);
  }
  const spray = form === 'raceme' || form === 'brush';
  const base = .34;
  tube(0, spray ? 2.12 : base, .036, spray ? .015 : .075, stem, detail ? 6 : 3);
  if (spray) {
    const brush = form === 'brush';
    const count = petals * (brush ? (detail ? 6 : 3) : 1);
    for (let i = 0; i < count; i++) {
      const t = (i + .5) / count, a = i * 2.399963, r = (brush ? .62 : .52) * (1 - .45 * t);
      const z = .31 + 1.77 * t, end = z + .24 + .18 * t;
      const root = polar(a, 0, z, throat);
      if (brush) {
        const w = detail ? .049 : .092;
        const l = polar(a, r, end, tip, 0, 1, -w), h = polar(a, r, end, tip, 1, 1, w);
        indices.push(root, l, h);
        if (detail) indices.push(l, polar(a, r + .09, end + .06, gold), h);
      } else {
        if (!detail) {
          const left = polar(a, r, end, tip, 0, 1, -.62 * r);
          const right = polar(a, r, end, petal, 1, 1, .62 * r);
          const top = polar(a, r * .8, end + .63 * r, tip);
          const lip = polar(a, 1.28 * r, end - .27 * r, petal);
          indices.push(root, left, lip, root, lip, right, root, right, top, root, top, left);
          continue;
        }
        const n = 10;
        const centre = polar(a, r, end, gold);
        const ring = [];
        for (let j = 0; j < n; j++) {
          const s = j * turn / n, d = (j % 2 ? .46 : .68) * r;
          ring.push(polar(a, r + .11 - .55 * d * Math.sin(s), end + d * Math.sin(s),
            j % 2 ? petal : tip, j / n, 1, d * Math.cos(s)));
        }
        for (let j = 0; j < n; j++) {
          const l = ring[j], h = ring[(j + 1) % n];
          indices.push(root, h, l, centre, l, h);
        }
      }
    }
  } else {
    const bell = form === 'bell', cup = form === 'cup', pointed = form === 'sabre';
    const rows = detail ? 6 : 2;
    for (let i = 0; i < petals; i++) {
      const angle = turn * i / petals, phase = i * 2.4;
      if (!detail && !bell) {
        const half = Math.PI / petals;
        const root = polar(angle, .04, base, throat);
        const mid = cup ? .51 : pointed ? .26 : .69;
        const z = base + (cup ? .62 : pointed ? .76 : .16);
        const left = polar(angle - half, mid, z, petal, 0, .6);
        const right = polar(angle + half, mid, z, petal, 1, .6);
        const end = base + (cup ? 1.07 : pointed ? 1.43 : .28 + .1 * Math.sin(phase));
        const r = cup || pointed ? .63 : .99;
        const w = pointed ? .06 : .55;
        const a = polar(angle - w * half, r, end, tip, 0, 1);
        const b = polar(angle + w * half, r, end, tip, 1, 1);
        indices.push(root, left, right, left, a, right, right, a, b);
        continue;
      }
      let previous;
      for (let j = 0; j <= rows; j++) {
        const t = j / rows;
        const tint = t < .55 ? throat.clone().lerp(petal, t / .55) : petal.clone().lerp(tip, (t - .55) / .45);
        const r = bell ? .07 + .24 * t + .52 * t ** 3 : cup ? .065 + .62 * Math.sin(t * 1.96)
          : pointed ? .06 + .57 * t ** 2 : .055 + .94 * t;
        const z = base + (bell ? 1.5 * t : cup ? 1.07 * t : pointed ? t * (1.72 - .29 * t)
          : .28 * t * t + .1 * Math.sin(phase) * t);
        const arc = Math.PI / petals;
        const width = arc * (bell ? 1 : pointed ? .22 + 1.65 * (1 - t)
          : 1.4 - .91 * t ** 3);
        const row = [];
        const cols = detail ? 4 : 1;
        for (let k = 0; k <= cols; k++) {
          const x = k / cols * 2 - 1, edge = detail ? x * x : 0;
          const radius = r * (1 - (bell ? 0 : .16) * t ** 3 * edge);
          const fold = bell ? -.17 * t ** 4 * edge : .11 * Math.sin(t * 2.7) * edge;
          row.push(polar(angle + x * width, radius, z + fold, tint, k / cols, t));
        }
        if (j) join(previous, row);
        previous = row;
      }
    }
    const n = detail ? 14 : 6, z = base + (bell ? .72 : .11);
    const centre = point(0, 0, z + .085, cream, .5, .5);
    for (let i = 0; i < n; i++) {
      const a = turn * i / n, r = bell ? .23 : .19;
      indices.push(centre, polar(a, r, z - .084, gold), polar(a + turn / n, r, z - .084, gold));
      if (detail) {
        const end = z + .13 * (1 + .3 * Math.sin(i * 5));
        indices.push(polar(a, .04, z, gold), polar(a, .23, end, cream, 0, 1, -.024),
          polar(a, .23, end, gold, 1, 1, .024));
      }
    }
  }
  const geometry = new BufferGeometry()
    .setAttribute('position', new Float32BufferAttribute(pos, 3))
    .setAttribute('uv', new Float32BufferAttribute(uv, 2))
    .setAttribute('color', new Float32BufferAttribute(rgb, 3))
    .setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function seasonalGreen({green, life, bloom=life}) {
  const colour = new Color(green);
  if (bloom.season === 'autumn') colour.lerp(new Color(bloom.autumn), bloom.habit === 'evergreen' ? .08 : .93);
  if (bloom.season === 'winter') colour.multiplyScalar(.62);
  if (bloom.season === 'spring') colour.lerp(new Color('#b0d935'), .24);
  return colour;
}

// Compact in draw order. A prefix ending after k source slots now
// ends after the number of retained members among those k slots.
function batch(crown, order, counts, mask, geometry, material, name, pose) {
  const slots = new Uint32Array(crown.count);
  const limits = counts && new Uint32Array(counts.length);
  let n = 0, j = 0;
  for (let i = 0; i < crown.count; i++) {
    while (counts && counts[j] === i) limits[j++] = n;
    if (mask[order ? order[i] : i]) slots[n++] = i;
  }
  if (limits) limits.fill(n, j);
  if (!n && name === 'flowers') return;
  const mesh = new InstancedMesh(geometry, material, n);
  mesh.name = name;
  mesh.castShadow = mesh.receiveShadow = true;
  const matrix = new Matrix4(), colour = new Color();
  for (let k = 0; k < n; k++) {
    const i = slots[k];
    crown.getMatrixAt(i, matrix);
    if (pose) pose(matrix, colour, order ? order[i] : i);
    else crown.getColorAt(i, colour);
    mesh.setMatrixAt(k, matrix);
    mesh.setColorAt(k, colour);
  }
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  return {mesh, counts: limits};
}

export function flowerLayers({axes, dna}, detail) {
  const bloom = dna?.bloom;
  if (!bloom) {
    if (!dna?.life || dna.life.habit==='evergreen' || dna.life.season==='summer') return;
    const {leaves} = bloomPlan(axes, detail, dna.life);
    return (crown, order, counts) =>
      [batch(crown, order, counts, leaves, crown.geometry, crown.material, 'foliage')];
  }
  const {leaves, heads, seeds} = bloomPlan(axes, detail, bloom);
  const radius = dna.growth.height * .0165 * bloom.size;
  const x = new Vector3(), y = new Vector3(), z = new Vector3(), up = new Vector3(0, 1, 0);
  const origin = new Vector3(), size = new Vector3();
  let head, surface;
  function pose(matrix, colour, source) {
    const random = choices(derive(seeds[source], 2));
    origin.setFromMatrixPosition(matrix);
    const angle = Math.atan2(origin.z, origin.x) + random(-1.75, 1.75);
    const pitch = {up: .93, down: -.66, out: .12}[bloom.pose] + random(-.72, .72);
    z.set(Math.cos(angle), pitch, Math.sin(angle)).normalize();
    x.crossVectors(up, z).normalize().applyAxisAngle(z, random(0, turn));
    y.crossVectors(z, x);
    size.setScalar(radius * random(.72, 1.27));
    matrix.makeBasis(x, y, z).scale(size).setPosition(origin);
    colour.setRGB(random(.77, 1), random(.71, 1), random(.78, 1));
  }
  return (crown, order, counts) => {
    const foliage = batch(crown, order, counts, leaves, crown.geometry, crown.material, 'foliage');
    if (!heads.includes(1)) return [foliage];
    head ??= flowerHead(bloom, detail);
    surface ??= new MeshStandardMaterial({vertexColors: true, side: DoubleSide, roughness: .78});
    const flowers = batch(crown, order, counts, heads, head, surface, 'flowers', pose);
    return flowers ? [foliage, flowers] : [foliage];
  };
}
