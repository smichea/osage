// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Linear RGBA8 albedo and RG8 (height, roughness). All positions are in
// a 1024-unit, periodic tile. The room controls palette and exposure to
// wear. A surface is a persistent key, shared across cuts in one finish.
// Illustrative black-to-white height ranges for shading. Actual surface
// variation depends on the sampled values. Geometry stays unchanged.
const recipes = {
  limestone: {id: 1, metres: [5.2, 1.92], reliefMetres:.022, sample: limestone},
  oak: {id: 2, metres: [2, .8], reliefMetres:.004, sample: oak},
  enamel: {id: 3, metres: [1, 1], reliefMetres:.0005, sample: enamel},
  aggregate: {id: 4, metres: [5,5], reliefMetres:.003, sample:aggregate},
};

function integer(value) {
  if ((value >>> 0) !== value) throw new RangeError('Expected an unsigned 32-bit key');
  return value;
}

// The shopHash mixer from passy-shops.js, indexed by location. Wrap at
// the octave's dimensions before calling it, including for negative UVs.
function lattice(seed, x, y) {
  let n = seed ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77);
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return (n ^ (n >>> 16)) >>> 0;
}

function noise(key, x, y, nx, ny = nx) {
  x *= nx / 1024;
  y *= ny / 1024;
  const i = Math.floor(x), j = Math.floor(y);
  const a = i & (nx-1), b = (i+1) & (nx-1), c = j & (ny-1), d = (j+1) & (ny-1);
  const u = x-i, v = y-j;
  const lo = (1-u)*(lattice(key,a,c) & 255) + u*(lattice(key,b,c) & 255);
  const hi = (1-u)*(lattice(key,a,d) & 255) + u*(lattice(key,b,d) & 255);
  return (lo + (hi-lo)*v - 127.5) / 128;
}

const unit = x => Math.max(0, Math.min(1, x));
const byte = x => Math.max(0, Math.min(255, Math.round(x)));

function write(level, i, r, g, b, height, roughness) {
  const {colour, relief} = level;
  colour[4*i] = byte(r);
  colour[4*i+1] = byte(g);
  colour[4*i+2] = byte(b);
  colour[4*i+3] = 255;
  relief[2*i] = byte(height);
  relief[2*i+1] = byte(roughness);
}

function joint(key, col, row) {
  return lattice(key, col & 7, row+8) % 3;
}

/** Two bits per vertical joint. Both rows of each word start at
 * column zero, independently of the half-block course offset. */
export function limestoneJoints(recipe) {
  const {key}=finish(recipe);
  if(recipe.material!=='limestone')throw new RangeError('Expected a limestone finish');
  const words=new Uint32Array(4);
  for(let row=0; row<8; row++)for(let col=0; col<8; col++)
    words[row>>1]|=joint(key,col,row) << ((row&1)*16+col*2);
  return {key,words};
}

/** Mean of the six-unit limestone bevel across a square texel.
 * The joint grid aligns with the base cells. Within a cell the two
 * distances vary independently and the noisy edge stays fixed. */
export function limestoneBevel(dx,dy,edge,pitch) {
  const width=2.7*pitch;
  const x=2.7*dx+width/2-edge+2, y=dy+pitch/2-edge+2;
  // At height t the areas still above it are the product of
  // clamp((x-t)/width) and clamp((y-t)/pitch). Integrate from 0 to 6.
  const a=x-width, b=y-pitch;
  if(a>=6 && b>=6)return 1;
  const end=Math.min(6,x,y);
  if(end<=0)return 0;
  const start=Math.max(0,Math.min(a,b));
  const both=Math.min(end,Math.max(0,a,b));
  // Full coverage up to start, then only one side recedes.
  const mid=(start+both)/2;
  const single=a<b?(x-mid)/width:(y-mid)/pitch;
  const area=start+(both-start)*single;
  if(both===end)return area/6;
  // At a corner both sides recede. The mean of their product is
  // the product at the midpoint plus the variance of the interval.
  const length=end-both, centre=(end+both)/2;
  return (area+length*((x-centre)*(y-centre)+length*length/12)/(width*pitch))/6;
}

function stoneAt(key,x,row) {
  // Joints fall on coarse cell boundaries. Vary their spacing by up to
  // two coarse texels per block, keeping the half bond at each wrap.
  const shift = col => 16 * (joint(key,col,row) - 1);
  const s = x + (row & 1)*64;
  let col = s >> 7;
  if (s < col*128 + shift(col)) col--;
  else if (s >= (col+1)*128 + shift(col+1)) col++;
  const dx = Math.min(s-col*128-shift(col), (col+1)*128+shift(col+1)-s);
  return {dx,stone:lattice(key, col & 7, row)};
}

function limestone({key, warmth, wear}, x, y, pitch, level, i, filtered=false) {
  const {dx,stone}=stoneAt(key,x,(y>>7)&7);
  const dy = Math.min(y & 127, 128-(y & 127));
  const grain = pitch < 16 ? noise(key+1, x, y, 128, 64)*unit(16/pitch-1) : 0;
  const patch = noise(key+2, x, y, 32, 16);
  const pore = pitch < 4 ? noise(key+3, x, y, 512, 256)*unit(4/pitch-1) : 0;
  writeStone(level,i,pitch,warmth,wear,filtered,dx,dy,stone,grain,patch,pore);
}

function writeStone(level,i,pitch,warmth,wear,filtered,dx,dy,stone,grain,patch,pore) {
  const edge = 3.8 + wear + 1.8*grain;
  const face = unit(.5+(dx-edge/2.7)/pitch) * unit(.5+(dy-edge)/pitch);
  const bevel = filtered ? limestoneBevel(dx,dy,edge,pitch) :
    unit((Math.min(2.7*dx, dy)-edge+2)/Math.max(6, pitch));
  const tone = 66 + face*(68 + (stone & 63) + 17*patch) + grain*11;
  write(level, i, tone + warmth + pore*12, tone*.88 + pore*11,
    tone*.69 - warmth + ((stone >>> 8) & 15) + pore*9,
    46 + 79*face + 45*bevel + patch*14 + pore*16, 233 - face*30 + grain*17);
}

function filteredLimestone(style,x,y,pitch,level,i) {
  limestone(style,x,y,pitch,level,i,true);
}

function depthSquared(plank,x) {
  const depth=46 + 27*noise(plank,x,0,4);
  return depth*depth;
}

function oak(style, x, y, pitch, level, i) {
  const plank=lattice(style.key,0,(y>>8)&3);
  writeOak(style,x,y,pitch,level,i,plank,depthSquared(plank,x),
    noise(style.key+1,x,y,4,16),noise(style.key+2,x,y,8,32));
}

function writeOak({key, warmth, wear}, x, y, pitch, level, i, plank, depth2, lineNoise, phaseNoise) {
  const v = y & 255;
  const face = unit(.5+(Math.min(v,256-v)-2)/pitch);
  // A cut near the centre of a ring has broader grain. Vary its
  // depth along each board and route fibres around a small branch.
  const across = 79 + ((plank >>> 8) & 127);
  const dx = ((x - (plank >>> 22) + 512) & 1023) - 512;
  const dy = v - 96 - ((plank >>> 16) & 63);
  const distance = dx*dx/1156 + dy*dy/676;
  const knot = (plank & 32) ? unit(1-distance*3) : 0;
  const bend = (plank & 32) ? 2*dy/(1+distance) : 0;
  const line = v + bend + 13*lineNoise;
  const cut = line-across;
  const radius = Math.sqrt(cut*cut+depth2);
  const phase = radius/(15+(plank & 7)) + .26*phaseNoise;
  const wave = 2*Math.abs(phase-Math.floor(phase)-.5);
  const late = .25+(wave**4-.25)*Math.min(1,8/pitch);
  const fibre = pitch < 8 ? noise(key+3,x,y+bend,16,256)*unit(8/pitch-1) : 0;
  const streak = noise(plank+1,x,y+bend,8,64);
  const tone = 34 + face*(95 + (plank & 31) - late*45 + fibre*18 + streak*18 - knot*65);
  write(level, i, tone+warmth, tone*.48, tone*.175,
    47+face*(107 + fibre*21 - late*15 - knot*16), 106 + wear*32 + late*25 - fibre*13);
}

function enamel({key, warmth, wear}, x, y, pitch, level, i) {
  const fleck = pitch < 8 ? noise(key, x, y, 256)*unit(8/pitch-1) : 0;
  const patch = noise(key+1, x, y, 16) + .36*noise(key+2, x, y, 64);
  writeEnamel(level,i,pitch,warmth,wear,fleck,patch);
}

function writeEnamel(level,i,pitch,warmth,wear,fleck,patch) {
  // Soften the oxide boundary over the footprint before balancing the
  // detail. A binary coarse decision clips the colour of the fine edges.
  const chip = unit(.5+(patch + .13*fleck - 1.07 + .49*wear)/(.13+.04*pitch));
  const tone = fleck*4 + patch*6;
  write(level, i, 39+warmth + tone + chip*47, 74+tone - chip*30,
    78-warmth + tone - chip*51, 165 + fleck*8 - chip*100,
    80 + wear*40 + fleck*24 + chip*93);
}

export function finish({version, room, material, surface = 0}) {
  const filtered = version === 2 && material === 'limestone';
  if ((!filtered && version !== 1) || typeof material !== 'string' || !Object.hasOwn(recipes, material))
    throw new RangeError('Unknown surface recipe');
  const recipe = recipes[material];
  const palette = lattice(integer(room), 13, 5);
  const style = {
    warmth: (palette & 15)-7,
    wear: ((palette >>> 8) & 255)/255,
    key: lattice(lattice(palette, recipe.id, 0), integer(surface), 0),
  };
  if(material==='aggregate')style.centre=centreAggregate(style.key);
  // Large-scale variation for vertex colour, addressed in cells and
  // repeating every 1024 cells independently of the fine tile.
  const variation = (x,y) => noise(style.key+4,x,y,1024);
  const sample = filtered ? filteredLimestone : recipe.sample;
  return {...style, metres:[...recipe.metres], reliefMetres:recipe.reliefMetres, sample, variation};
}

// Rows are requested in order at pixel centres. Both lattice dimensions
// divide the output size. Each interpolation weight is a power-of-two
// fraction. Even at 512² both stages fit in the 24 bits of a float.
function noiseRows(key,n,nx,ny=nx,phase=.5) {
  const count=n/nx, step=ny/n;
  let lo=new Float32Array(n), hi=new Float32Array(n);
  const values=new Float32Array(n);
  function fill(row,j) {
    let a=lattice(key,0,j) & 255;
    for(let i=0,x=0;i<nx;i++) {
      const b=lattice(key,(i+1)&(nx-1),j) & 255;
      for(let k=0;k<count;k++) {
        const u=(k+phase)/count;
        row[x++]=(1-u)*a+u*b;
      }
      a=b;
    }
  }
  fill(hi,0);
  // The next pixel row either stays between the same two lattice
  // rows or moves by exactly one. Recycle the oldest buffer.
  let current=-1;
  return y=>{
    const f=(y+phase)*step, j=Math.floor(f), v=f-j;
    if(j!==current) {
      const swap=lo;
      lo=hi;
      hi=swap;
      current=j;
      fill(hi,(j+1)&(ny-1));
    }
    for(let x=0;x<n;x++)values[x]=(lo[x]+(hi[x]-lo[x])*v-127.5)/128;
    return values;
  };
}

function stoneLevel({key,warmth,wear},level,filtered,onRow) {
  const n=level.size, pitch=1024/n;
  // On the supported pitches each noise weight is either zero or one.
  const grainRows=n>=128 ? noiseRows(key+1,n,128,64) : null;
  const patchRows=noiseRows(key+2,n,32,16);
  const poreRows=n===512 ? noiseRows(key+3,n,512,256) : null;
  // The maximum joint spacing is 160. Grid centres have integral
  // distances from the nearest edge, at most 80 recipe units.
  const offsets=new Uint8Array(n), stones=new Uint32Array(n);
  for(let y=0;y<n;y++) {
    if(y%(n/8)===0) {
      const row=8*y/n;
      for(let x=0;x<n;x++) {
        const {dx,stone}=stoneAt(key,(x+.5)*pitch,row);
        offsets[x]=dx;
        stones[x]=stone;
      }
    }
    const v=((y+.5)*pitch)&127, dy=Math.min(v,128-v);
    const grain=grainRows?.(y), patch=patchRows(y), pore=poreRows?.(y);
    const offset=onRow?0:y*n;
    for(let x=0;x<n;x++)
      writeStone(level,offset+x,pitch,warmth,wear,filtered,offsets[x],dy,stones[x],
        grain?grain[x]:0,patch[x],pore?pore[x]:0);
    onRow?.(y);
  }
}

function oakLevel(style,level,onRow) {
  const n=level.size, pitch=1024/n;
  const lines=noiseRows(style.key+1,n,4,16), phases=noiseRows(style.key+2,n,8,32);
  // One cut depth per column of the board. Fibres and streaks still
  // use each texel's own bend at the knot.
  const depth=new Float64Array(n);
  for(let board=0;board<4;board++) {
    const plank=lattice(style.key,0,board);
    for(let x=0;x<n;x++)depth[x]=depthSquared(plank,(x+.5)*pitch);
    for(let y=board*n/4;y<(board+1)*n/4;y++) {
      const line=lines(y), phase=phases(y);
      const offset=onRow?0:y*n;
      for(let x=0;x<n;x++)
        writeOak(style,(x+.5)*pitch,(y+.5)*pitch,pitch,level,offset+x,plank,depth[x],line[x],phase[x]);
      onRow?.(y);
    }
  }
}

function enamelLevel({key,warmth,wear},level,onRow) {
  const n=level.size, pitch=1024/n;
  const fleckRows=n>=256 ? noiseRows(key,n,256) : null;
  const broad=noiseRows(key+1,n,16),fine=noiseRows(key+2,n,64);
  for(let y=0;y<n;y++) {
    const a=broad(y),b=fine(y),fleck=fleckRows?.(y);
    const offset=onRow?0:y*n;
    for(let x=0;x<n;x++)
      writeEnamel(level,offset+x,pitch,warmth,wear,fleck?fleck[x]:0,a[x]+.36*b[x]);
    onRow?.(y);
  }
}

/** Sample a complete octave at pixel centres before balancing it against
 * its parent. With onRow, reuse a single row of both channels and
 * flush it before sampling the next. Keep finish().sample for points. */
export function sampleSurfaceLevel(style,level,onRow) {
  if(![64,128,256,512].includes(level.size))throw new RangeError('Unsupported surface level');
  if(style.sample===limestone || style.sample===filteredLimestone)
    return stoneLevel(style,level,style.sample===filteredLimestone,onRow);
  if(style.sample===oak)return oakLevel(style,level,onRow);
  if(style.sample===enamel)return enamelLevel(style,level,onRow);
  if(style.sample===aggregate)return aggregateLevel(style,level,onRow);
  throw new RangeError('Unknown surface sampler');
}

// Neutral five-metre aggregate. Integrating a complete periodic
// bilinear lattice gives the mean of the lattice samples.
function centreAggregate(key) {
  function mean(k,n) {
    let sum=0;
    for(let y=0;y<n;y++)for(let x=0;x<n;x++)sum+=lattice(k,x,y)&255;
    return (sum/(n*n)-127.5)/128;
  }
  return 158.5-27.5*mean(key,8)-26*mean(key+1,32);
}

function aggregateBase({key,centre},x,y,a,b) {
  const base=centre+27.5*a+26*b+18*((lattice(key+2,x,y)&255)-127.5)/128;
  return Math.max(8,Math.min(247,base));
}

// One hash supplies four predictions for a group of
// siblings. Subtract the group mean. Reduce the gain for all four
// if even one could escape the supported range, allowing room for
// the later integer rounding and balancing.
function aggregateDetail(key,x,y,size,base,row,level,offset) {
  const word=lattice(key+size,x>>1,y>>1);
  const a=word&255,b=word>>>8&255,c=word>>>16&255,d=word>>>24;
  const sum=a+b+c+d,lo=sum-4*Math.min(a,b,c,d),hi=4*Math.max(a,b,c,d)-sum;
  const sigma=size===128?16:size===256?25.8:56;
  const cap=Math.min((base-8)/Math.max(1,lo),(247-base)/Math.max(1,hi));
  const nominal=sigma/256, knee=.5*cap;
  const gain=nominal<=knee?nominal:cap-knee*knee/nominal;
  if(row) {
    // Emit the upper pair at the final split. Store the lower
    // pair in the same row until the upper row has been projected.
    if(level) {
      writeAggregate(level,offset+x,key,x,y,size,base+gain*(4*a-sum));
      writeAggregate(level,offset+x+1,key,x+1,y,size,base+gain*(4*b-sum));
    }
    const lower=level!==null || (y&1);
    row[x]=base+gain*(4*(lower?c:a)-sum);
    row[x+1]=base+gain*(4*(lower?d:b)-sum);
    return;
  }
  const lane=(x&1)+2*(y&1);
  return base+gain*(4*((word>>>(8*lane))&255)-sum);
}

function writeAggregate(level,i,key,x,y,size,tone) {
  const pit=((lattice(key-size,x,y)&255)-127.5)/128;
  const delta=tone-158.5;
  const grey=byte(tone),{colour,relief}=level;
  colour[4*i]=colour[4*i+1]=colour[4*i+2]=grey;
  colour[4*i+3]=255;
  relief[2*i]=byte(128+.55*delta+6*pit);
  relief[2*i+1]=byte(207-.229*delta+1.8*pit);
}

function aggregate(style,x,y,pitch,level,i) {
  if(pitch!==2 && pitch!==4 && pitch!==8 && pitch!==16)throw new RangeError('Unsupported aggregate pitch');
  const size=1024/pitch,ix=Math.floor(x/pitch)&(size-1),iy=Math.floor(y/pitch)&(size-1);
  const u=Math.floor(x/16)&63,v=Math.floor(y/16)&63;
  const sx=16*(u+1),sy=16*(v+1);
  let tone=aggregateBase(style,u,v,noise(style.key,sx,sy,8),noise(style.key+1,sx,sy,32));
  for(let n=128;n<=size;n*=2)
    tone=aggregateDetail(style.key,Math.floor(ix*n/size),Math.floor(iy*n/size),n,tone);
  writeAggregate(level,i,style.key,ix,iy,size,tone);
}

function aggregateLevel(style,level,onRow) {
  const n=level.size,key=style.key;
  // Shift both lattices half a base texel. At phase one, the last
  // sample lands on the periodic endpoint of the interpolation.
  const broad=noiseRows(key,64,8,8,1),clump=noiseRows(key+1,64,32,32,1);
  const row=new Float64Array(n);
  for(let y=0;y<n;y++) {
    const v=Math.floor(y*64/n);
    const a=broad(v),b=clump(v);
    for(let x=0;x<64;x++)row[x]=aggregateBase(style,x,v,a[x],b[x]);
    for(let size=128;size<=n;size*=2) {
      const j=Math.floor(y*size/n), target=size===n?level:null;
      const offset=onRow?0:y*n;
      for(let x=size-2;x>=0;x-=2)aggregateDetail(key,x,j,size,row[x>>1],row,target,offset);
    }
    if(n>64) {
      onRow?.(y);
      y++;
    }
    const offset=onRow?0:y*n;
    for(let x=0;x<n;x++)writeAggregate(level,offset+x,key,x,y,n,row[x]);
    onRow?.(y);
  }
}
