// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {shareBoxPages} from './box-pages.mjs';
import {boxVisibility} from './box-visibility.mjs';

function image(width,height,get) {
  const pixels=new Uint8Array(2*width*height);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)pixels.set(get(x,y),2*(y*width+x));
  return {pixels,width,height};
}

// Look up every pair of neighbours needed at every fractional coordinate.
// Read back both channels independently, including the outermost cell.
function verify(field,side) {
  const snapshot=field.pixels.slice();
  const result=shareBoxPages(field,side);
  assert(result.pages);
  assert.deepEqual(field.pixels,snapshot);
  const {pixels,width,height,pages}=result;
  assert.equal(pixels.length,2*width*height);
  assert(pixels.length<snapshot.length);
  assert.deepEqual([pages.width,pages.height,pages.side],[field.width,field.height,side]);
  const addresses=new Set();
  for(let y=0;y<field.height;y+=side)for(let x=0;x<field.width;x+=side) {
    const table=2*(x/side+width*(y/side));
    const u=pixels[table]*(side+1),v=pages.rows+pixels[table+1]*(side+1);
    assert(u+side<width && v+side<height);
    addresses.add(v*width+u);
    for(let j=0;j<=side;j++)for(let i=0;i<=side;i++)for(let c=0;c<2;c++) {
      const expected=2*(Math.min(y+j,field.height-1)*field.width+Math.min(x+i,field.width-1))+c;
      assert.equal(pixels[2*((v+j)*width+u+i)+c],snapshot[expected]);
    }
  }
  assert.equal(addresses.size,pages.count);
  return result;
}

test('repeated visibility includes both neighbours and the diagonal at a page corner',()=>{
  const field=image(181,109,(x,y)=>[x%16===0?153:254,y%24===0?17:4]);
  for(const s of [4,8,16]) {
    const packed=verify(field,s);
    assert.deepEqual(packed,shareBoxPages(field,s));
    assert.throws(()=>shareBoxPages(packed,s));
  }
});

test('same interiors with distinct neighbours never alias',()=>{
  for(const [x,y] of [[4,3],[3,4],[4,4]]) {
    const field=image(96,96,(i,j)=>[0,i===x && j===y?17:0]);
    const packed=verify(field,4);
    assert.notDeepEqual(packed.pixels.slice(0,2),packed.pixels.slice(20,22));
  }
});

test('unaligned chart edges, partial pages and byte offsets retain RG order',()=>{
  const field=boxVisibility({boxes:[[-2,-.01,-2,2,0,2],[0,0,0,.7,.5,.5],[-1,0,.1,.4,.7,.23]],
    density:27,sun:[1,3,-2]});
  const data=new Uint8Array(field.pixels.length+8);
  data.set(field.pixels,4);
  const packed=verify({...field,pixels:data.subarray(4,-4)},8);
  assert.equal(packed.charts,field.charts);
  assert.equal(packed.sun,field.sun);
  verify(image(2,933,()=>[23,91]),4);
});

test('dense fallback for many unique samples or an input too small to benefit',()=>{
  for(const field of [image(32,32,(i,j)=>[i,j]),image(1,1,()=>[4,5]),image(1,933,()=>[23,91])]) {
    for(const side of [4,8,16])assert.equal(shareBoxPages(field,side),field);
    for(const side of [0,1,3,NaN])assert.throws(()=>shareBoxPages(field,side));
    assert.throws(()=>shareBoxPages({...field,width:0},4));
    assert.throws(()=>shareBoxPages({...field,pixels:field.pixels.slice(1)},8));
  }
});
