// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';

// Compare projected coverage at pixel centres in the same 5 metre box.
function mask(pos, ix, h, v, hit) {
  const pixels = new Uint8Array(128 * 128);
  const x = new Float32Array(pos.length / 3), y = new Float32Array(x.length);
  const offset = [2.5, .4, 1.6];
  for (let i = 0; i < x.length; i++) {
    x[i] = (pos[3 * i + h] + offset[h]) * 25.6 - .5;
    y[i] = (pos[3 * i + v] + offset[v]) * 25.6 - .5;
    assert(x[i] >= -.5 && x[i] < 127.5 && y[i] >= -.5 && y[i] < 127.5);
  }
  for (let i = 0; i < ix.length; i += 3) {
    const a = ix[i], b = ix[i + 1], c = ix[i + 2];
    const ux = x[b] - x[a], uy = y[b] - y[a], vx = x[c] - x[a], vy = y[c] - y[a];
    const det = ux * vy - uy * vx;
    if (!det) continue;
    const xmax = Math.max(x[a], x[b], x[c]), ymax = Math.max(y[a], y[b], y[c]);
    for (let j = Math.ceil(Math.min(y[a], y[b], y[c])); j <= ymax; j++) {
      for (let k = Math.ceil(Math.min(x[a], x[b], x[c])); k <= xmax; k++) {
        const s = ((k - x[a]) * vy - (j - y[a]) * vx) / det, t = (ux * (j - y[a]) - uy * (k - x[a])) / det;
        if (s >= 0 && t >= 0 && s + t <= 1) {
          pixels[128 * j + k] = 1;
          hit?.(i/3,128*j+k);
        }
      }
    }
  }
  return pixels;
}

// Oblique views are held out from the three-axis candidate selection.
function oblique(pos,ix,angle,hit){
  const rotated=new Float32Array(pos.length);
  for(let i=0;i<pos.length;i+=3){
    rotated[i]=(pos[i]*Math.cos(angle)-(pos[i+2]-.9)*Math.sin(angle))*5/6;
    rotated[i+1]=(pos[i+1]-2.1)*5/6+2.1;
  }
  return mask(rotated,ix,0,1,hit);
}

function overlap(a,b){
  let common=0,union=0;
  for(let i=0;i<a.length;i++){
    common+=a[i]&b[i];
    union+=a[i]|b[i];
  }
  return common/union;
}

export {mask, oblique, overlap};
