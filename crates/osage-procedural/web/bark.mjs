// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Build one periodic square metre. Asset code supplies the layer order,
// colour and relief. A field uses a fixed random stream at every resolution.
const unit = x => Math.max(0, Math.min(1, x));
const byte = x => Math.max(0, Math.min(255, Math.round(x)));
const smooth = x => x * x * (3 - 2*x);

// Same 32-bit mixer as surface-recipes, here indexed by consecutive samples.
function stream(seed) {
  let state = (seed ^ Math.floor(seed / 4294967296)) >>> 0;
  return () => {
    state = (state + 0x9e3779b1) >>> 0;
    let n = Math.imul(state ^ (state >>> 16), 0x7feb352d);
    n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
}

// Interpolate a wrapped lattice of signed values. Each axis is a power of two.
function noise(random, nx, ny = nx) {
  for (const n of [nx, ny])
    if (!Number.isInteger(n) || n < 1 || n > 1024 || (n & (n-1)))
      throw new RangeError('Invalid bark lattice');
  const field = new Float32Array(nx*ny);
  for (let i=0; i<field.length; i++) field[i] = 2*random()-1;
  return (u,v) => {
    const x = u*nx, y = v*ny, i = Math.floor(x), j = Math.floor(y);
    const a = i & (nx-1), b = (i+1) & (nx-1);
    const c = nx*(j & (ny-1)), d = nx*((j+1) & (ny-1));
    const s = smooth(x-i), t = smooth(y-j);
    const lo = field[c+a] + s*(field[c+b]-field[c+a]);
    const hi = field[d+a] + s*(field[d+b]-field[d+a]);
    return lo + t*(hi-lo);
  };
}

// The gap between the two nearest sites vanishes at cell boundaries.
// Pad by one periodic neighbour. Sites stay 0.2 cells inside their square,
// so the omitted rings cannot affect distances capped at 1.2 cells.
function cells(random, nx, ny) {
  for (const n of [nx, ny])
    if (!Number.isInteger(n) || n < 1 || n > 256)
      throw new RangeError('Invalid bark cells');
  const stride = 2*(nx+2), sites = new Float32Array(stride*(ny+2));
  for (let j=1; j<=ny; j++) {
    const start = stride*j;
    for (let k=2; k<stride-2; k++) sites[start+k] = .2 + .6*random();
    sites.copyWithin(start, start+stride-4, start+stride-2);
    sites.copyWithin(start+stride-2, start+2, start+4);
  }
  sites.copyWithin(0, ny*stride, (ny+1)*stride);
  sites.copyWithin((ny+1)*stride, stride, 2*stride);
  return (u,v) => {
    const x = (u-Math.floor(u))*nx, y = (v-Math.floor(v))*ny;
    const i = Math.floor(x), j = Math.floor(y);
    const a = x-i+1, b = y-j+1;
    let near = 1.44, next = 1.44;
    for (let row=0; row<3; row++) {
      let k = (j+row)*stride + 2*i;
      for (let col=0; col<3; col++, k+=2) {
        const dx = a-col-sites[k], dy = b-row-sites[k+1];
        const d = dx*dx + dy*dy;
        if (d < near) { next = near; near = d; }
        else if (d < next) next = d;
      }
    }
    return Math.sqrt(next) - Math.sqrt(near);
  };
}

// Lay short tapered horizontal cuts in a periodic field. Integrate the
// vertical coverage of each cut over one texel, including subpixel marks.
// Generate all random parameters per mark, never per covered pixel.
function strokes(random, size, layers) {
  const core = new Float32Array(size*size), rim = new Float32Array(size*size);
  const ripple = noise(random, 128, 128), grit = noise(random, 512, 256);
  const mask = size-1;
  for (const {count, length, width, slant=.06, bow=.35, strength=1} of layers) {
    for (let k=0; k<count; k++) {
      const u = random(), v = random();
      const half = .5*(length[0] + (length[1]-length[0])*random()**2);
      const radius = .5*(width[0] + (width[1]-width[0])*random());
      const tilt = slant*(2*random()-1), curve = bow*(2*random()-1);
      const opacity = strength*(.6+.4*random());
      for (let i=Math.floor((u-half)*size); i<(u+half)*size; i++) {
        const x = (i+.5)/size, t = (x-u)/half;
        if (Math.abs(t) >= 1) continue;
        const taper = Math.sqrt(1-t*t);
        const wiggle = ripple(x,v), cut = grit(x,v);
        const centre = size*(v + tilt*(x-u) + radius*(curve*t*t + .42*wiggle + .23*cut));
        const r = size*radius*taper*(1 + .33*wiggle - .37*cut);
        const outer = 1.85*r + .0007*size*taper;
        for (let j=Math.floor(centre-outer); j<centre+outer; j++) {
          const index = (j & mask)*size + (i & mask);
          const dy = j-centre;
          const cover = Math.min(dy+1,r) - Math.max(dy,-r);
          const lip = Math.min(dy+1,outer) - Math.max(dy,-outer);
          core[index] = Math.max(core[index], opacity*cover);
          rim[index] = Math.max(rim[index], opacity*lip);
        }
      }
    }
  }
  return {core, rim};
}

/** A trusted recipe builds its fields once and returns a sampler writing
 * [sRGB red, green, blue, height in mm, roughness in 0..1] to a reused row.
 * Store rows in increasing V order. Normal axes point along +U and +V. */
export function barkTile(seed, size, prepare) {
  if (!Number.isSafeInteger(seed)) throw new RangeError('Expected an integer bark seed');
  if (![256,512,1024].includes(size)) throw new RangeError('Unsupported bark size');
  const random = stream(seed);
  const sample = prepare({
    noise: (x,y) => noise(random,x,y),
    cells: (x,y) => cells(random,x,y),
    strokes: layers => strokes(random,size,layers),
    size,
  });
  const color = new Uint8Array(4*size*size), normal = new Uint8Array(color.length);
  const roughness = new Uint8Array(color.length), height = new Float32Array(size*size);
  const pixel = new Float64Array(5);
  for (let y=0; y<size; y++) {
    for (let x=0; x<size; x++) {
      const i = y*size+x, p = 4*i;
      sample((x+.5)/size, (y+.5)/size, i, pixel);
      color[p] = byte(pixel[0]);
      color[p+1] = byte(pixel[1]);
      color[p+2] = byte(pixel[2]);
      height[i] = pixel[3];
      roughness[p] = roughness[p+1] = roughness[p+2] = Math.round(255*unit(pixel[4]));
      color[p+3] = roughness[p+3] = normal[p+3] = 255;
    }
  }
  // The signed central differences span two texels on a 1,000 mm square.
  const mask = size-1, scale = size/2000;
  for (let y=0; y<size; y++) {
    const row = y*size, down = ((y-1)&mask)*size, up = ((y+1)&mask)*size;
    for (let x=0; x<size; x++) {
      const p = 4*(row+x);
      const dx = scale*(height[row+((x-1)&mask)] - height[row+((x+1)&mask)]);
      const dy = scale*(height[down+x] - height[up+x]);
      const length = 127.5/Math.sqrt(1 + dx*dx + dy*dy);
      normal[p] = Math.round(127.5 + length*dx);
      normal[p+1] = Math.round(127.5 + length*dy);
      normal[p+2] = Math.round(127.5 + length);
    }
  }
  return {size,color,normal,roughness};
}
