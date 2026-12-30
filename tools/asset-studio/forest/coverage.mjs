// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {tileSize, views} from '../../../crates/osage-procedural/web/forest-atlas.mjs';

// Compare shapes independently of the wood/leaf/flower code, palette,
// yaw, height and tint. Sample all three planes in their local frame.
export function silhouette(pixels, size) {
  if (pixels.length !== views*tileSize**2 || ![8,16,32,64].includes(size))
    throw new RangeError('Expected three packed projections and a power-of-two resolution');
  const step = tileSize/size;
  const mask = new Uint32Array(views*size**2/32);
  for (let v=0; v<views; v++) for (let y=0; y<size; y++) for (let x=0; x<size; x++) {
    const start = v*tileSize**2 + (y*tileSize+x)*step;
    let covered = 0;
    for (let b=0; b<step; b++) for (let a=0; a<step; a++) {
      const code = pixels[start+b*tileSize+a];
      if (code) covered += 1 + ((code>>4)&3);
    }
    const bit = v*size**2 + y*size + x;
    if (covered >= 2*step**2) mask[bit>>5] |= 1 << (bit&31);
  }
  return mask;
}

export function popcount(x) {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export function signature(bytes) {
  const shape = silhouette(bytes,64);
  const area = shape.reduce((sum,w)=>sum+popcount(w),0);
  if (!area) throw new RangeError('Empty tree');
  return {shape,area};
}

export function overlap(a,b) {
  let shared = 0;
  for (let k=0; k<a.shape.length; k++) shared += popcount(a.shape[k] & b.shape[k]);
  return shared / (a.area+b.area-shared);
}

// Greedily cover the most remaining conflicts. Replacements must
// already have been compared to every other live profile.
export function conflictLeader(edges, excluded) {
  const counts = new Map();
  for (const [a,b] of edges) for (const i of [a,b])
    if (!excluded.has(i)) counts.set(i,(counts.get(i) ?? 0)+1);
  return [...counts.keys()].sort((a,b)=>counts.get(b)-counts.get(a) || b-a)[0];
}
