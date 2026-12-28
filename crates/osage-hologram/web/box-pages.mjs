// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Lossless single-level RG8 storage. A page owns all bilinear samples
// whose lower texel is inside it, plus one positive neighbour per axis.
// Edge padding and the page table live in the same texture.
function layout(nx,ny,count,stride,limit) {
  let best;
  const min=Math.max(Math.ceil(nx/stride),Math.ceil(count/256));
  for(let cols=min;cols<=256;cols++) {
    const width=cols*stride, height=ny+Math.ceil(count/cols)*stride;
    const bytes=width*height*2;
    if(width<=4096 && height<=4096 && bytes<limit) {
      best={cols,width,height};
      limit=bytes;
    }
  }
  return best;
}

/** Preserve the dense chart coordinates. Return the original packet
 * for incompressible inputs or if two 8-bit address components do not
 * suffice. The caller budgets the dense bake and the upload separately. */
export function shareBoxPages(field,side) {
  const {pixels,width,height}=field;
  if(![4,8,16].includes(side) || field.pages || !(pixels instanceof Uint8Array) ||
      ![width,height].every(x=>Number.isInteger(x) && x>0 && x<=4096) ||
      pixels.byteOffset%2 || pixels.length!==width*height*2)
    throw new RangeError('Invalid dense visibility or page size');
  const nx=Math.ceil(width/side), ny=Math.ceil(height/side), stride=side+1;
  const capacity=Math.min(65536,nx*ny,Math.floor((width*height-nx*ny)/(stride*stride)));
  if(!capacity)return field;
  // Treat RG as one word for equality, retaining the original byte order.
  const source=new Uint16Array(pixels.buffer,pixels.byteOffset,width*height);
  const addresses=new Uint16Array(nx*ny), origins=new Uint32Array(capacity);
  const heads=new Int32Array(65536).fill(-1), next=new Int32Array(capacity);
  let count=0;
  function collect(at,buffer) {
    const x=at%width, y=(at-x)/width;
    for(let j=0;j<stride;j++) {
      const row=Math.min(y+j,height-1)*width;
      for(let i=0;i<stride;i++)buffer[j*stride+i]=source[row+Math.min(width-1,x+i)];
    }
  }
  const tile=new Uint16Array(stride*stride), candidate=new Uint16Array(tile.length);
  function same(at) {
    collect(at,candidate);
    for(let i=0;i<tile.length;i++)if(tile[i]!==candidate[i])return false;
    return true;
  }
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++) {
    const at=(j*width+i)*side;
    collect(at,tile);
    let hash=0;
    for(let k=0;k<tile.length;k++)hash=Math.imul(hash^tile[k],16777619);
    const bucket=(hash^(hash>>>16))&65535;
    let id=heads[bucket];
    while(id!==-1 && !same(origins[id]))id=next[id];
    if(id===-1) {
      if(count===capacity)return field;
      id=count++;
      next[id]=heads[bucket];
      heads[bucket]=id;
      origins[id]=at;
    }
    addresses[j*nx+i]=id;
  }
  const out=layout(nx,ny,count,stride,pixels.length);
  if(!out)return field;
  const data=new Uint8Array(2*out.width*out.height), words=new Uint16Array(data.buffer);
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++) {
    const id=addresses[j*nx+i], at=2*(j*out.width+i);
    data[at]=id%out.cols;
    data[at+1]=Math.floor(id/out.cols);
  }
  for(let id=0;id<count;id++) {
    collect(origins[id],tile);
    const x=(id%out.cols)*stride, y=ny+Math.floor(id/out.cols)*stride;
    for(let j=0;j<stride;j++)
      words.set(tile.subarray(j*stride,(j+1)*stride),(y+j)*out.width+x);
  }
  return {...field,width:out.width,height:out.height,pixels:data,
    pages:{side,count,width,height,rows:ny}};
}
