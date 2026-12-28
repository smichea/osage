// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {finish,sampleSurfaceLevel} from './surface-recipes.mjs';

// Accept views created by other realms (such as iframes). Calling the
// typed array getter directly ignores an object's own toStringTag.
const arrayTag = Object.getOwnPropertyDescriptor(
  Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag).get;
const bytes = value => arrayTag.call(value) === 'Uint8Array';

function storage(size,rows=size) {
  return {size, colour: new Uint8Array(4*size*rows), relief: new Uint8Array(2*size*rows)};
}

// Share an integer sum between two bounded integers, favouring the
// predicted difference. Ties to even avoid favouring one side of a pair.
function split(sum, difference, limit) {
  const twice = sum + difference;
  // Add the parity of the lower integer before halving. On odd
  // inputs this rounds up exactly when that integer is odd.
  const first = (twice + ((twice >> 1) & 1)) >> 1;
  // Both sides share the same lower bound, so the upper bound
  // for one is the sum minus the lower bound for the other.
  const lower = Math.max(0, sum-limit);
  return Math.max(lower, Math.min(sum-lower, first));
}

// Round ties away from zero so that reversing the slope also
// reverses its integer correction.
function signedRound(v) {
  return Math.sign(v)*Math.round(Math.abs(v));
}

function refine(parent, child, channels, stride, aggregate) {
  const small = parent[channels], large = child[channels];
  const row = child.size * stride;
  const mask=parent.size-1;
  const sloped=aggregate ? (channels==='colour'?3:stride) : 0;
  for (let y=0; y<parent.size; ++y) {
    for (let x=0; x<parent.size; ++x) {
      const first = stride*(y*parent.size+x), left = 2*(row*y+stride*x);
      for (let k=0; k<stride; ++k) {
        const p = left+k;
        const a = large[p], b = large[p+stride], c = large[p+row], d = large[p+row+stride];
        const sum = small[first+k]*4;
        if(k<sloped && sum>=8 && sum<=1012) {
          // Each child moves 0.15 times the difference between
          // opposite parent neighbours. Top vs bottom spans four
          // shifts, left vs right two. Reserve two codes per end
          // to avoid concentrating clipped highlights. Opaque alpha
          // and any out-of-range parents keep the original splitter.
          const dx=small[stride*(y*parent.size+((x+1)&mask))+k]-small[stride*(y*parent.size+((x-1)&mask))+k];
          const dy=small[stride*(((y+1)&mask)*parent.size+x)+k]-small[stride*(((y-1)&mask)*parent.size+x)+k];
          const sx=signedRound(0.3*dx),sy=signedRound(0.6*dy);
          const top=split(sum-8,a+b-c-d-sy,502)+4,bottom=sum-top;
          large[p]=split(top-4,a-b-sx,251)+2;
          large[p+stride]=top-large[p];
          large[p+row]=split(bottom-4,c-d-sx,251)+2;
          large[p+row+stride]=bottom-large[p+row];
          continue;
        }
        const top = split(sum, a+b-c-d, 510), bottom = sum-top;
        large[p] = split(top, a-b, 255);
        large[p+stride] = top-large[p];
        large[p+row] = split(bottom, c-d, 255);
        large[p+row+stride] = bottom-large[p+row];
      }
    }
  }
}

function area(base, mip, channels, stride) {
  const src = base[channels], dst = mip[channels];
  const span = base.size/mip.size;
  for (let y=0; y<mip.size; ++y) {
    for (let x=0; x<mip.size; ++x) {
      const start = stride*span*(y*base.size+x);
      for (let k=0; k<stride; ++k) {
        let sum = 0;
        for (let v=0; v<span; ++v) {
          const offset = start+k+v*stride*base.size;
          for (let u=0; u<span; ++u) sum += src[offset+u*stride];
        }
        dst[stride*(y*mip.size+x)+k] = Math.round(sum/(span*span));
      }
    }
  }
}

function octave(style, n, parent) {
  const level = storage(n);
  sampleSurfaceLevel(style,level);
  if (parent) {
    refine(parent, level, 'colour', 4, style.centre!==undefined);
    refine(parent, level, 'relief', 2, style.centre!==undefined);
  }
  return level;
}

/** Add only the next finer level. The caller retains the whole coarse
 * chain and must use the same recipe that generated its first level. */
export function refineSurface(recipe, parent) {
  const n = parent?.size;
  if (![64,128,256].includes(n) || !bytes(parent.colour) || !bytes(parent.relief) ||
      parent.colour.length!==4*n*n || parent.relief.length!==2*n*n)
    throw new RangeError('Invalid surface parent');
  return octave(finish(recipe), 2*n, parent);
}

/** Generate highest requested level first in the returned array, through 1×1.
 * Keep version, room, material and surface as the durable recipe identity.
 * Use the same key and UV origin for every part of a continuous finish. */
export function surfaceTile(recipe, size) {
  if (![64,128,256,512].includes(size)) throw new RangeError('Unsupported tile size');
  const style = finish(recipe);
  const levels = [];
  for (let n=64; n<=size; n*=2) levels.unshift(octave(style,n,levels[0]));
  const base = levels.at(-1);
  for (let n=32; n; n>>=1) {
    const level = storage(n);
    area(base, level, 'colour', 4);
    area(base, level, 'relief', 2);
    levels.push(level);
  }
  return {metres: style.metres, warmth: style.warmth, wear: style.wear, levels};
}

// The per-channel balancing in refine() does not mix channels. Keep
// only the components that will be sampled before refining the next
// octave. The optional relief pair uses Three's native R and G slots.
function project({colour,relief},plane,second,stride,start) {
  for(let i=0;i<colour.length/4;i++) {
    const p=start+i*stride;
    if(stride===4) {
      plane[p]=relief[2*i];
      plane[p+1]=relief[2*i+1];
    }
    plane[p+stride-2]=colour[4*i];
    plane[p+stride-1]=colour[4*i+second];
  }
}

function projectPlane(level, second, detailed) {
  const {size,colour,relief}=level, stride=detailed?4:2;
  const plane=new Uint8Array(size*size*stride);
  project(level,plane,second,stride,0);
  const packed={size,plane};
  // Keep the original material tint and scalar roughness, including the
  // omitted colour, as six scalar metadata values for the whole chain.
  if(size===1)packed.mean={size,colour:Array.from(colour),relief:Array.from(relief)};
  return packed;
}

/** One RG8 or RGBA8 plane per level. With a matching packed parent,
 * return just its next octave. Without a parent return the full chain. */
export function surfacePlane(recipe,size,detailed,parent) {
  if(![64,128,256,512].includes(size) || typeof detailed!=='boolean')
    throw new RangeError('Invalid surface plane');
  const style=finish(recipe), stride=detailed?4:2;
  const second=recipe.material==='oak'?1:2;
  function next(base) {
    // The full six channels are needed only until their projection.
    // Balance the retained bytes once all neighbouring rows are present.
    const size=base.size*2, plane=new Uint8Array(size*size*stride);
    const row=storage(size,1);
    sampleSurfaceLevel(style,row,y=>project(row,plane,second,stride,y*size*stride));
    const child={size,plane};
    refine(base,child,'plane',stride,recipe.material==='aggregate');
    return child;
  }
  if(parent) {
    if(size===64 || parent.size!==size/2 || !bytes(parent.plane) ||
        parent.plane.length!==parent.size**2*stride)
      throw new RangeError('Invalid surface plane parent');
    return {levels:[next(parent)]};
  }
  const tile=surfaceTile(recipe,64);
  tile.levels=tile.levels.map(l=>projectPlane(l,second,detailed));
  while(tile.levels[0].size<size)tile.levels.unshift(next(tile.levels[0]));
  return tile;
}

/** Rows mapping [stored R, second byte, 1] to linear G and B,
 * in byte units. The same transform applies to every level and view. */
export function surfaceColourRows(recipe) {
  const {warmth:w}=finish(recipe);
  switch(recipe.material) {
    case 'oak': return [[0,1,0],[.175,0,-.175*w]];
    case 'aggregate':return [[1,0,0],[0,1,0]];
    case 'limestone': return [[.88,0,-.88*w],[0,1,0]];
    case 'enamel': {
      // Cancel the oxide fraction between R (+47) and B (-51).
      const u=3/14,v=1-u;
      return [[u,v,74-u*(39+w)-v*(78-w)],[0,1,0]];
    }
    default: throw new RangeError('No plane for this material');
  }
}
