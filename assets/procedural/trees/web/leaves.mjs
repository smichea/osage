// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {BufferGeometry, Float32BufferAttribute} from 'three';

// Blade length, width and stalk in millimetres. See research/trees-leaves.md.
const sizes = {
  oak: [80, 115, 42, 66, 3, 5],
  fir: [17, 29, 1.6, 2.5, 0, 0],
  beech: [56, 81, 29, 40, 4, 9],
  birch: [50, 71, 38, 58, 0, 0],
  willow: [78, 100, 13, 19, 4, 5],
};

const mix = (a, b, t) => a + (b - a) * t;
const ease = t => t * t * (3 - 2 * t);
const bell = x => Math.exp(-x * x);

function profile(species, seed) {
  function random() {
    let x = seed = (seed + 0x9e3779b9) >>> 0;
    x = Math.imul(x ^ x >>> 16, 0x7feb352d);
    x = Math.imul(x ^ x >>> 15, 0x846ca68b);
    return ((x ^ x >>> 16) >>> 0) / 4294967296;
  }
  const [a, b, c, d, e, f] = sizes[species];
  const size = random(), length = mix(a, b, size) / 1000;
  const radius = mix(c, d, .72 * size + .28 * random()) / 2000;
  const stalk = species === 'birch' ? length * mix(.25, .33, random()) : mix(e, f, random()) / 1000;
  const neck = Math.min(.09, .00055 / radius);
  const count = species === 'fir' ? 0 : species === 'willow' ? 13 + Math.floor(4 * random())
    : species === 'oak' ? 5 + Math.floor(2 * random()) : 6 + Math.floor(3 * random());
  const first = {oak: .048, fir: 0, beech: .12, birch: .21, willow: .09}[species];
  const last = species === 'oak' ? .79 : .90;
  const spacing = (last - first) / (count - 1);
  const ribs = Array.from({length: count}, (_, i) => first + i * spacing);
  // The basal ears, successive lateral lobes and rounded terminal lobe
  // share an outline. Pick the depths of the two sinuses independently.
  const knots = [[0, neck, neck]];
  if (species === 'oak') {
    for (let i = 0; i < count; i++) {
      const t = ribs[i], w = 1 - 2.2 * (t - .57) ** 2;
      knots.push([t, w * mix(.93, 1, random()), w * mix(.93, 1, random())]);
      const recess = i === 0 ? .22 : i === count - 1 ? .35 : w * .56;
      knots.push([t + spacing * mix(.44, .54, random()), recess * mix(.84, 1.1, random()),
        recess * mix(.84, 1.1, random())]);
    }
    knots.push([.938, .51, .51], [1, 0, 0]);
  }
  return {
    length, radius, stalk, neck, ribs, spacing, first, knots,
    sweep: mix(-.09, .09, random()), twist: mix(-.48, .48, random()),
    arch: mix(.08, .23, random()), droop: mix(.01, .13, random()),
    cup: mix(.08, .19, random()), phase: random() * Math.PI * 2, skew: mix(-.045, .045, random()),
  };
}

function lobes(knots, t, side, detail) {
  const i = knots.findIndex(k => k[0] >= t);
  const k = side < 0 ? 1 : 2;
  const a = knots[i - 1], b = knots[i];
  const f = (t - a[0]) / (b[0] - a[0]);
  // Straight edges lose area between the rounded lobes. Move each coarse
  // sinus towards its adjacent tips to compensate for the missing curvature.
  if (detail === 1 && i % 2 === 0)
    return mix(b[k], (a[k] + knots[i + 1][k]) / 2, .18);
  if (i === 1) return mix(a[k], b[k], Math.sqrt(f * (2 - f)));
  if (i === knots.length - 1) return a[k] * Math.sqrt(1 - f * f);
  const u = ease(f);
  return mix(a[k], b[k], u + Math.sign(b[k] - a[k]) * .55 * u * (1 - u));
}

// Asymmetric indentation after each tooth. Scale the same pattern twice
// on birch so every large tooth carries several smaller ones.
function tooth(x) {
  const f = x - Math.floor(x);
  return Math.min(f * 4, (1 - f) * 4 / 3);
}

function width(species, p, t, side, detail) {
  if (species === 'fir') return (.53 + .47 * ease(Math.min(1, t / .14))) * (1 - .08 * t ** 6);
  if (t <= 0) return p.neck;
  if (t >= 1) return 0;
  const phase = (t - p.first) / p.spacing;
  switch (species) {
    case 'oak':
      if (!detail) return .85 - 1.64 * (t - .56) ** 2;
      return lobes(p.knots, t, side, detail);
    case 'beech':
      return 2.35 * Math.sqrt(t) * (1 - t) ** .78 * (1 - .036 * Math.sin(Math.PI * phase) ** 2);
    case 'birch': {
      const shoulder = t < .21 ? Math.sqrt(1 - (1 - t / .21) ** 2) : ((1 - t) / .79) ** 1.17;
      return shoulder * (detail < 2 ? .925 : 1 - .11 * tooth(phase) - .073 * tooth(phase * 3));
    }
    case 'willow':
      return 3.35 * t ** .72 * (1 - t) ** 1.08 * (detail < 2 ? .97 : 1 - .06 * tooth(phase * 3));
  }
}

// Each pair gives a margin coordinate and whether to insert a central
// sample in the middle tier. Thin stems begin with a point at the origin.
function sections(species, p, detail) {
  if (!detail) return (species === 'fir' ? [.11, .94, 1] : species === 'birch' ? [0, .21, .59]
    : species === 'oak' ? [.16, .55, .82] : [.14, .46, .78]).map(t => [t, false]);
  if (detail === 1) {
    if (species === 'oak') {
      const rows = p.knots.slice(0, -1), extra = 16 - rows.length;
      return rows.map(([t], i) => [t, Math.floor((i + 1) * extra / rows.length) > Math.floor(i * extra / rows.length)]);
    }
    return (species === 'fir' ? [.04, .14, .4, .72, .94, 1] :
      [0, .047, .13, .21, .39, .58, .77, .92]).map(t => [t, true]);
  }
  if (species === 'fir') return Array.from({length: 36}, (_, i) => [(i + 1) / 36, true]);
  // Sample the shoulders of each vein explicitly. Avoid nearly coincident
  // rows where an outline landmark already supplied the sample.
  const rows = [0, ...p.ribs, ...p.knots.slice(1, -1).map(k => k[0])];
  for (const t of p.ribs) for (const delta of [-.008, -.003, .003, .008]) rows.push(t + delta);
  for (let i = 1; i < 160; i++) {
    const t = i / 160;
    if (rows.every(value => Math.abs(t - value) > .0015)) rows.push(t);
  }
  return [...new Set(rows)].sort((a, b) => a - b).map(t => [t, true]);
}

const half = [.012, .028, .055, .10, .17, .25, .34, .43, .5, .59, .68, .77, .85, .92, .97, 1];
const across = [...half.toReversed().map(x => -x), 0, ...half];
const needle = [-1, -.9, -.75, -.5, -.28, -.12, 0, .12, .28, .5, .75, .9, 1];

/** One two-sided blade, in metres, with its upper side facing +Z.
 * The attachment is at the origin. Use linear vertex colours with a tint.
 * Levels 0 and 1 are for instances, level 2 for inspecting a single leaf. */
export function leaf(species, seed, detail = 1) {
  if (typeof species !== 'string' || !Object.hasOwn(sizes, species) ||
      !Number.isSafeInteger(seed) || ![0, 1, 2].includes(detail))
    throw new RangeError('Expected a known species, an integer seed and detail 0, 1 or 2');
  const p = profile(species, seed), fir = species === 'fir', close = detail === 2;
  const positions = [], uv = [], colors = [], indices = [];
  function vertex(t, q) {
    const u = Math.abs(q);
    if (t < 0) {
      const y = .06 * p.stalk;
      positions.push(.93 * q * p.neck * p.radius, y, (1 - u) * .00009);
      uv.push(.5 + .465 * q * p.neck, y / (p.length + p.stalk));
      colors.push(1.32, 1.07, .72);
      return;
    }
    // At a given margin station, pull the inner part of the row towards
    // the base. This aligns the triangles with the arch of a lateral vein.
    const lean = species === 'oak' ? .34 : species === 'birch' ? .32 : .55;
    const a = close && !fir ? t - lean * t * (1 - t) * (1 - u) ** 2 : t;
    const w = width(species, p, a, q, detail);
    const x = q * w;
    let y = p.stalk + a * p.length;
    const sweep = p.sweep * 4 * a * (1 - a);
    let relief, brightness, vein = 0;
    if (fir) {
      const cap = Math.max(0, (a - .91) / .09);
      if (detail) y -= cap * p.radius * (.27 * Math.max(0, 1 - 2 * u) ** 2 + .55 * Math.max(0, 2 * u - 1) ** 2);
      relief = .18 * (1 - u * u) - .064 * bell(q / .18) + x * .19 * (1 - a) ** 6;
      brightness = .88 + .14 * a + .09 * (1 - u) - .11 * bell(q / .18);
    } else {
      // Skew the wings independently of the midrib. Oak lobes reach
      // towards the tip, except for the ears which turn back at the base.
      const lift = species === 'oak' ? .06 * x * x : 0;
      y += p.length * (lift + p.skew * x) * 4 * a * (1 - a);
      if (species === 'oak') y -= p.length * .12 * x * x * Math.exp(-16 * a);
      const phase = (t - p.first) / p.spacing;
      const nearest = Math.round(phase);
      const rib = close && nearest >= 0 && nearest < p.ribs.length ?
        bell((t - p.ribs[nearest]) / .0037) * (1 - .78 * u) : 0;
      const mid = close ? bell(q / .023) * (1 - a) * Math.min(1, w * 5) : 0;
      const ripple = Math.cos(phase * Math.PI * 2);
      relief = p.cup * x * x + .014 * ripple * u * w + .019 * mid + .01 * rib;
      vein = .70 * mid + .42 * rib;
      brightness = .89 + .12 * a + .045 * u + .035 * ripple * u + .022 * Math.sin(17 * a + p.phase);
    }
    const bend = p.length * a * (p.arch * (1 - a) - p.droop * a);
    const z = bend + p.radius * (relief + x * p.twist * (a - .5));
    positions.push((x + sweep) * p.radius, y, z);
    uv.push(.5 + .5 * x, y / (p.length + p.stalk));
    colors.push(brightness + 1.45 * vein, brightness + vein, brightness + .49 * vein);
  }

  // Join consecutive rows in increasing transverse order. Endpoints
  // and rows of unequal width need neither repeated vertices nor caps.
  let base = 0, count = 1;
  positions.push(0, 0, 0);
  uv.push(.5, 0);
  colors.push(1.13, 1, .84);
  function row(t, columns) {
    const start = base + count;
    for (const q of columns) vertex(t, q);
    let i = 0, j = 0;
    while (i + 1 < count || j + 1 < columns.length) {
      if (j + 1 === columns.length || (i + 1 < count && (i + 1) * (columns.length - 1) <= (j + 1) * (count - 1))) {
        indices.push(base + i, base + i + 1, start + j);
        i++;
      } else {
        indices.push(base + i, start + j + 1, start + j);
        j++;
      }
    }
    base = start;
    count = columns.length;
  }
  if (close && !fir) row(-1, [-1, 0, 1]);
  for (const [t, center] of sections(species, p, detail)) {
    if (close) row(t, fir ? needle : across);
    else if (fir && t === 1 && center) row(t, [-1, -.5, 0, .5, 1]);
    else row(t, center ? [-1, 0, 1] : [-1, 1]);
  }
  if (!fir) row(1, [0]);

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Fit a two-triangle blade in the light asset's XY plane. Keep its
 * insertion, tip centre, area, longitudinal centroid and mean linear tint.
 * A blunt blade has its insertion at the midpoint of the bottom edge. */
export function distantLeaf(source) {
  const {position: p, color: c} = source.attributes;
  const index = source.index;
  const rgb = [0, 0, 0], sum = [0, 0, 0];
  let area = 0;
  for (let k = 0; k < index.count; k += 3) {
    const a = index.getX(k), b = index.getX(k + 1), d = index.getX(k + 2);
    const weight = Math.abs((p.getX(b) - p.getX(a)) * (p.getY(d) - p.getY(a))
      - (p.getY(b) - p.getY(a)) * (p.getX(d) - p.getX(a))) / 2;
    area += weight;
    for (const i of [a, b, d]) {
      for (let j = 0; j < 3; j++) {
        sum[j] += weight * p.getComponent(i, j);
        rgb[j] += weight * c.getComponent(i, j);
      }
    }
  }
  const last = p.count - 1, length = p.getY(last);
  if (!(area > 0 && length > 0)) throw new RangeError('Degenerate light blade');
  let first = last;
  while (first > 0 && p.getY(first - 1) === length) first--;
  const tipX = (p.getX(first) + p.getX(last)) * .5;
  const tipZ = (p.getZ(first) + p.getZ(last)) * .5;
  const width = area / length;
  const y = sum[1] / area - length;
  if (!(y > 0 && y < length)) throw new RangeError('Invalid blade profile');
  const tint = rgb.map(v => v / (3 * area));
  const geometry = new BufferGeometry();
  if (first < last) {
    // A needle has a row at its tip. For a trapezoid with half-widths
    // b and t, area = (b+t)L and centroid Y = L(1+t/(b+t))/3.
    const tip = width * y / length, base = width - tip;
    geometry.setAttribute('position', new Float32BufferAttribute([
      -base, 0, 0, base, 0, 0, tipX + tip, length, tipZ, tipX - tip, length, tipZ,
    ], 3));
    geometry.setAttribute('uv', new Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  } else {
    // Both triangles share the midrib. Their centroid along Y is
    // (length + shoulder) / 3 regardless of the two widths.
    const centre = tipX * y / length;
    const x = (centre + sum[0] / area - tipX) * .5, z = sum[2] / area - tipZ;
    if (!(Math.abs(x - centre) < width)) throw new RangeError('Invalid blade profile');
    geometry.setAttribute('position', new Float32BufferAttribute([
      0, 0, 0, x + width, y, z, tipX, length, tipZ, x - width, y, z,
    ], 3));
    geometry.setAttribute('uv', new Float32BufferAttribute([.5, 0, 1, y / length, .5, 1, 0, y / length], 2));
  }
  geometry.setAttribute('color', new Float32BufferAttribute([...tint, ...tint, ...tint, ...tint], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.computeVertexNormals();
  return geometry;
}
