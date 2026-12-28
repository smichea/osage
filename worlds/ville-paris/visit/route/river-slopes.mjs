// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as THREE from 'three';

export const riverWaves=[[24.3,.43,-.61],[10.1,-.19,-.46],[4.7,.16,-.23]];

// Integer wave numbers close both seams. Store the two derivatives
// together so that trilinear filtering averages slopes at a distance.
export function riverSlopes() {
  const size = 128, pixels = new Uint8Array(size * size * 2);
  let seed = 127;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const sums = new Float64Array(pixels.length);
  const cycle = new Float64Array(size);
  for (let mode = 0; mode < 64; mode++) {
    const angle = random() * Math.PI, frequency = 5 + random() * 22;
    const a = Math.round(frequency * Math.cos(angle));
    const b = Math.round(frequency * Math.sin(angle));
    const phase = random() * 2 * Math.PI, scale = 8 / Math.hypot(a, b);
    // Integer modes visit at most one tile width of distinct phases.
    for (let i = 0; i < size; i++)
      cycle[i] = scale * Math.cos(i * 2 * Math.PI / size + phase);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const wave = cycle[(a * x + b * y) & (size - 1)];
      const i = 2 * (y * size + x);
      sums[i] += a * wave;
      sums[i + 1] += b * wave;
    }
  }
  for (let i = 0; i < pixels.length; i++)
    pixels[i] = Math.round(THREE.MathUtils.clamp(127.5 + sums[i], 0, 255));
  const map = new THREE.DataTexture(pixels, size, size, THREE.RGFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}
