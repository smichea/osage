// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {skySlices, skyVolumeCount, skyGroundLayout} from './sky-visibility.mjs';

// The first and last probes sit on the supplied corners. Place the
// ground at min.y. Stack XZ planes along texture depth, once per block.
export function skyVolumeLayout({min, max, size, ground}) {
  for (const v of [min, max]) {
    if (!Array.isArray(v) || v.length !== 3 ||
        ![0,1,2].every(i => Number.isFinite(v[i]) && Number.isFinite(Math.fround(v[i]))))
      throw new TypeError('Expected finite sky volume triples');
  }
  const count = skyVolumeCount(size);
  const spacing = min.map((v, i) => (max[i]-v)/(size[i]-1));
  if (!spacing.every((s,i) => s >= .001 && Math.fround(1/s)>0 &&
      Math.fround(min[i]+s)>Math.fround(min[i]) && Math.fround(max[i]-s)<Math.fround(max[i])))
    throw new RangeError('Invalid sky volume extent');
  const layout = {spacing,count};
  if (ground!==undefined) {
    layout.ground = skyGroundLayout(size,ground);
    // The shader must distinguish adjacent fine nodes and the end
    // of the vertical fade even when the world origin is far away.
    for (let i=0; i<3; i++) {
      const step = spacing[i]/layout.ground.subdivisions;
      if (Math.fround(min[i]+step)<=Math.fround(min[i]) ||
          Math.fround(max[i]-step)>=Math.fround(max[i]))
        throw new RangeError('Unrepresentable sky ground spacing');
    }
  }
  return layout;
}

// Equal area in height. Pair each azimuth with its opposite so the
// tangent terms vanish exactly in the absence of a lateral opening.
function directions(samples) {
  const rays = [];
  for (let i=0; i<samples/2; i++) {
    const y = (2*i+1)/samples;
    const angle = i*Math.PI*(3-Math.sqrt(5))/2;
    const radius = Math.sqrt(1-y*y);
    for (const sign of [-1,1]) {
      const x = sign*radius*Math.cos(angle), z = sign*radius*Math.sin(angle);
      rays.push({x,y,z, xx:x*x-1/3, zz:z*z-1/3, xy:x*y, yz:y*z, xz:x*z});
    }
  }
  return rays;
}

function unit(v) {
  return Math.min(255, Math.max(0, Math.round(255*v)));
}

// Signed zero must decode exactly, including just outside an opening.
function signed(v) {
  return Math.min(255, Math.max(0, 128+Math.round(255*v)));
}

// Outside the known ground patch assume open sky.
function groundAt(data, nx, nz, x, z) {
  if (x <= -1 || x >= nx || z <= -1 || z >= nz) return 0;
  const i = Math.floor(x), j = Math.floor(z);
  const u = x-i, v = z-j;
  const a = i+nx*j;
  const back = j < 0 ? 0 : (i < 0 ? 0 : data[a]*(1-u)) + (i+1 >= nx ? 0 : data[a+1]*u);
  const front = j+1 >= nz ? 0 : (i < 0 ? 0 : data[a+nx]*(1-u)) + (i+1 >= nx ? 0 : data[a+nx+1]*u);
  return back*(1-v)+front*v;
}

// Bake only geometry. A live hemisphere supplies the spectrum of the
// sky and the tint of one diffuse return from level ground. The returned
// arrays are transferable and have no dependency on a renderer.
export function skyVolume({blockers, min, max, size, samples = 128, ground}) {
  const {spacing, count, ground:detail} = skyVolumeLayout({min, max, size, ground});
  if (!Number.isInteger(samples) || samples < 16 || samples > 512 || samples%2)
    throw new RangeError('Invalid sky volume sample count');
  const [nx, ny, nz] = size;
  if (blockers?.length*(ny+(detail?1:0))*samples > 9*100_000_000 ||
      (detail && detail.width*detail.depth*samples > 32*1024*1024))
    throw new RangeError('Sky volume exceeds projection budget');
  const rays = directions(samples);
  const pixels = new Uint8Array(12*count);
  const floor = new Float64Array(nx*nz);
  // Bound scratch to the cost of the largest supported single plane.
  const batch = Math.min(ny, Math.floor(65536/(nx*nz)));
  const sums = new Float64Array(nx*nz*batch*9);
  const step = 4*count;
  const visibility = skySlices(blockers, min, spacing, size, (first, project, layers) => {
    sums.fill(0);
    for (const {x,y,z,xx,zz,xy,yz,xz} of rays) {
      const mask = project(x,y,z,Math.round(y*samples));
      for (let p=0; p<mask.length; p++) {
        if (!mask[p]) continue;
        const k = p*9;
        sums[k]++;
        sums[k+1] += x;
        sums[k+2] += y;
        sums[k+3] += z;
        sums[k+4] += xx;
        sums[k+5] += zz;
        sums[k+6] += xy;
        sums[k+7] += yz;
        sums[k+8] += xz;
      }
    }
    for (let layer=first; layer<first+layers; layer++) {
      const h = layer*spacing[1];
      for (let p=0; p<floor.length; p++) {
        const i = 4*(p+floor.length*layer), k = 9*(p+floor.length*(layer-first));
        const fraction = sums[k]/samples, closed = fraction === 1;
        pixels[i] = unit(fraction);
        pixels[i+1] = signed(2*sums[k+1]/samples);
        pixels[i+2] = unit(2*sums[k+2]/samples);
        pixels[i+3] = signed(2*sums[k+3]/samples);
        // The second moment is trace-free. The missing YY term is -XX-ZZ.
        // Eliminate finite quadrature error for an entirely blocked sky.
        for (let j=0; j<4; j++)
          pixels[i+step+j] = signed(closed ? 0 : 3*sums[k+4+j]/samples);
        pixels[i+step*2] = signed(closed ? 0 : 3*sums[k+8]/samples);
        let loss=0, east=0, south=0;
        if (layer === 0) {
          floor[p] = loss = 2*sums[k+2]/samples;
        } else {
          const col = p%nx, row = Math.floor(p/nx);
          for (const {x,y,z} of rays) {
            const s = groundAt(floor, nx, nz, col+h*x/(y*spacing[0]), row+h*z/(y*spacing[2]));
            loss += 2*y*s;
            east += x*s;
            south += z*s;
          }
          loss /= samples;
          east /= samples;
          south /= samples;
        }
        pixels[i+step*2+1] = unit(loss);
        pixels[i+step*2+2] = signed(2*east);
        pixels[i+step*2+3] = signed(2*south);
      }
    }
  }, batch, detail);
  const field = {min:[...min], max:[...max], size:[...size], pixels};
  if (detail) field.ground = {...detail,pixels:visibility};
  return field;
}

// Keep the current lighting until this resolves. A cancelled, unsupported
// or failed bake has no effect on the scene. The caller retains its arrays.
export function prepareSkyVolume({blockers,min,max,size,samples,ground}, signal) {
  if (signal?.aborted || typeof Worker === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    let worker, settled = false;
    function finish(field) {
      if (settled) return;
      settled = true;
      worker?.terminate();
      signal?.removeEventListener('abort',cancel);
      resolve(field);
    }
    function cancel() { finish(null); }
    try {
      const {count,ground:detail} = skyVolumeLayout({min,max,size,ground});
      const grid = {min:[...min],max:[...max],size:[...size]};
      if (!(blockers instanceof Float32Array || blockers instanceof Float64Array) ||
          blockers.length > 900000 || blockers.length%9) return cancel();
      const triangles = blockers.slice();
      worker = new Worker(new URL('./sky-worker.mjs',import.meta.url), {type:'module'});
      worker.onmessage = ({data}) => {
        if (signal?.aborted || !(data?.pixels instanceof Uint8Array) ||
            data.pixels.length !== 12*count) return cancel();
        for (const key of ['min','max','size']) {
          const v = data[key];
          if (!Array.isArray(v) || v.length !== 3 || !grid[key].every((n,i) => n === v[i]))
            return cancel();
        }
        if (detail) {
          const g = data.ground;
          if (!(g?.pixels instanceof Uint8Array) || g.pixels.length!==detail.width*detail.depth ||
              Object.keys(detail).some(k=>g[k]!==detail[k])) return cancel();
        } else if (data.ground!==undefined) return cancel();
        finish(data);
      };
      worker.onerror = worker.onmessageerror = cancel;
      signal?.addEventListener('abort',cancel,{once:true});
      worker.postMessage({kind:'volume',...grid,samples,ground:detail,blockers:triangles},[triangles.buffer]);
    } catch { cancel(); }
  });
}
