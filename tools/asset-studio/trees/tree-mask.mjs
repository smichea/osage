// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// D-1262 CPU control. Adapt the half-open, centre-sampled spans from
// crates/osage-procedural/web/observation.mjs to indexed, instanced triangles.
// Fixed orthographic frame across all specimens and levels. Reject clipping.
// Every surface is opaque. Union of projected triangles needs no depth sort.
import assert from 'node:assert/strict';
import {Matrix4, Vector3} from 'three';
export const pixels = 256, sub = 4, side = pixels * sub, pitch = side / 24;
export const blank = () => new Uint8Array(side * side);

export function draw(mesh, degrees, mask) {
  const {geometry:g} = mesh;
  const p = g.getAttribute('position'), ix = g.getIndex();
  const first = g.drawRange.start, end = Math.min(ix?.count ?? p.count, first + g.drawRange.count);
  const copies = mesh.isInstancedMesh ? mesh.count : 1;
  assert(p.count <= 2e6 && copies <= 180000 && p.count * copies <= 3e6);
  assert(end >= first && (end-first)%3 === 0 && (end-first)*copies <= 6e6);
  const indices = new Uint32Array(end-first);
  for (let i=first; i<end; ++i) {
    const index = ix ? ix.getX(i) : i;
    assert(index >= 0 && index < p.count);
    indices[i-first] = index;
  }
  const theta = degrees * Math.PI / 180, c = Math.cos(theta), s = Math.sin(theta);
  const x = new Float64Array(p.count), y = new Float64Array(p.count);
  const point = new Vector3(), matrix = new Matrix4();
  let budget = 100_000_000;
  for (let n=0; n<copies; ++n) {
    if (mesh.isInstancedMesh) {
      mesh.getMatrixAt(n, matrix);
      matrix.premultiply(mesh.matrixWorld);
    } else matrix.copy(mesh.matrixWorld);
    for (let i=0; i<p.count; ++i) {
      point.fromBufferAttribute(p,i).applyMatrix4(matrix);
      x[i] = pitch * (12 + c * point.x - s * point.z);
      y[i] = pitch * (21 - point.y);
    }
    for (let j=0; j<indices.length; j+=3) {
      const a = indices[j], b = indices[j+1], d = indices[j+2];
      const low = Math.min(y[a],y[b],y[d]), high = Math.max(y[a],y[b],y[d]);
      if (!(low >= 0 && high <= side && Math.min(x[a],x[b],x[d]) >= 0 &&
          Math.max(x[a],x[b],x[d]) <= side)) throw Error('Invalid or clipped triangle: ' + mesh.name);
      for (let row=Math.ceil(low-.5); row<high-.5; ++row) {
        const v = row + .5;
        let l = side, r = 0;
        for (let edge=0, u=d; edge<3; ++edge) {
          const w = indices[j+edge];
          if ((y[u] > v) !== (y[w] > v)) {
            const cut = x[u] + (x[w]-x[u]) * (v-y[u]) / (y[w]-y[u]);
            l = Math.min(l,cut); r = Math.max(r,cut);
          }
          u = w;
        }
        const start = Math.ceil(l-.5), stop = Math.ceil(r-.5);
        if ((budget -= 3 + stop-start) < 0 || start>stop) throw Error('Invalid span or raster budget exceeded');
        mask.fill(1, row*side+start, row*side+stop);
      }
    }
  }
  return mask;
}
