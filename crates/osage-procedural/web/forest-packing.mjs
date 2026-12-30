// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Each large tile occupies one of 16x16 slots. A layer of smaller
// tiles holds 32x32. Put the largest half of the projected subjects
// in the first layers. Preserve identity in the placement arrays.
export function packedLayout(entries) {
  const count = entries.length;
  if (!Number.isInteger(count) || count < 1 || count > 2000) throw new RangeError('Bad atlas size');
  const spans = entries.map(({radius,height})=>Math.max(2*radius,height));
  if (spans.some(x=>!(x>0 && Number.isFinite(x)))) throw new RangeError('Bad profile span');
  const indices = entries.map((_,i)=>i).sort((a,b)=>spans[b]-spans[a] || a-b);
  const largeLayers = Math.ceil(3*Math.ceil(count/2)/256);
  const large = Math.min(count,Math.floor(largeLayers*256/3));
  const layers = largeLayers + Math.ceil(3*(count-large)/1024);
  const full = Math.ceil(3*count/256);
  const split = layers < full;
  const slots = new Int32Array(count);
  // Negative codes represent small ordinals, including zero.
  for (const [k,i] of indices.entries()) slots[i] = split ? (k<large ? k : large-k-1) : i;
  return {slots, large:split ? large : count, firstSmall:split ? largeLayers : full, layers:split ? layers : full};
}

// A tilted sheet needs to hold a full side view and a rotated roof.
// Bound every occupied 4x4 mip block, allowing one block from its
// centre for bilinear support at the coarsest permitted footprint.
// A radial bound is independent of the rotation in the shader.
export function roofSpan(pixels, offset) {
  let squared = 64;
  for (let y=0; y<64; y++) {
    const dy = Math.abs((y>>2)-7.5)+1;
    for (let x=0; x<64; x++) {
      if (!pixels[offset+y*64+x]) continue;
      const dx = Math.abs((x>>2)-7.5)+1;
      squared = Math.max(squared,dx*dx+dy*dy);
    }
  }
  return Math.min(Math.SQRT2,Math.sqrt(squared)/8);
}

// Reserve the simple shader for a single endpoint of the directional
// blend. A small guard keeps Float32 ties on the full shader.
export function singleView(x,z,distance,yaw,top,coverage) {
  if (coverage || (top>0 && top<1)) return false;
  if (top===1) return true;
  const c=Math.cos(yaw), s=Math.sin(yaw);
  return Math.abs(Math.abs(c*x-s*z)-Math.abs(s*x+c*z)) > .2401*distance;
}

// Conservative support for pure cards. The coarsest allowed samples
// interpolate between centres of four-pixel blocks, on both arrays.
export function viewSupport(pixels, offset, target, start) {
  let left=15, bottom=15, right=0, top=0;
  for (let i=0; i<4096; i++) {
    if (!pixels[offset+i]) continue;
    const x=(i&63)>>2, y=i>>8;
    left=Math.min(left,x);
    right=Math.max(right,x);
    bottom=Math.min(bottom,y);
    top=Math.max(top,y);
  }
  if (right<left) { left=bottom=0; right=top=15; }
  target[start]=Math.max(0,(left-.5)/16);
  target[start+1]=Math.max(0,(bottom-.5)/16);
  target[start+2]=Math.min(1,(right+1.5)/16);
  target[start+3]=Math.min(1,(top+1.5)/16);
}
