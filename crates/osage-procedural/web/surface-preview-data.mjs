// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {finish} from './surface-recipes.mjs';

// Visit every 64² parent row and column of a cell once. The sample
// positions are the real parent texel centres, including the pitch
// used by the joint and chip coverage functions.
const permutations={8:[2,5,0,7,3,6,1,4],16:[1,3,0,2]};

/** A temporary low-frequency colour estimate, independent of the exact
 * worker chain. The mean is available even before texture admission. */
export function samplePreview(recipe,size) {
  if(size!==8 && size!==16)throw new RangeError('Expected 8 or 16 preview texels');
  const style=finish(recipe), columns=permutations[size], span=columns.length;
  const second=recipe.material==='oak'?1:2;
  const single={colour:new Uint8Array(4),relief:new Uint8Array(2)};
  const bytes=new Uint8Array(size*size*2);
  let red=0,other=0,roughness=0;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++) {
    let a=0,b=0;
    for(let k=0;k<span;k++) {
      const px=16*(x*span+columns[k])+8,py=16*(y*span+k)+8;
      style.sample(style,px,py,16,single,0);
      a+=single.colour[0];
      b+=single.colour[second];
      roughness+=single.relief[1];
    }
    const offset=2*(y*size+x);
    bytes[offset]=Math.round(a/span);
    bytes[offset+1]=Math.round(b/span);
    red+=a;
    other+=b;
  }
  const count=size*size*span;
  return {bytes,mean:[red/count,other/count],roughness:Math.round(roughness/count)};
}

/** Return the same provisional tint before any worker results. Fit to
 * the 1² means of rooms 256..319, as in bench-surface-preview.mjs. */
export function previewTint(recipe) {
  const {wear:t,warmth:w}=finish(recipe);
  switch(recipe.material) {
    case 'limestone':return [159-4*t+w,118-3*t-w,205+t];
    case 'oak':return [132+2*t+w,64+t,112+32*t];
    case 'aggregate':return [158.5,158.5,207];
    case 'enamel':return [39+5*t+w,78-5*t-w,79+50*t];
    default:throw new RangeError('Unknown preview tint');
  }
}

/** Fill the single buffer already reserved by the caller. Return the
 * measured tints and scalar roughness alongside the atlas. */
export function fillPreview({recipes,size,data}) {
  const stride=size+2, cols=Math.ceil(Math.sqrt(recipes.length));
  const width=cols*stride, height=Math.ceil(recipes.length/cols)*stride;
  if(!recipes.length || !(data instanceof Uint8Array) || data.length!==2*width*height)
    throw new RangeError('Invalid surface preview storage');
  const means=new Float32Array(recipes.length*3);
  for(const [index,recipe] of recipes.entries()) {
    const {bytes,mean,roughness}=samplePreview(recipe,size);
    const col=(index%cols)*stride+1, row=Math.floor(index/cols)*stride+1;
    means.set([...mean,roughness],index*3);
    // Repeat both edges and all four corners for filtering across wraps.
    for(let y=-1;y<=size;y++)for(let x=-1;x<=size;x++) {
      const src=2*(((y+size)%size)*size+(x+size)%size);
      const dst=2*((row+y)*width+col+x);
      data[dst]=bytes[src];
      data[dst+1]=bytes[src+1];
    }
  }
  return {data,means};
}
