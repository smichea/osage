// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeMask, observeFile, observeRaw} from './observation.mjs';

const file = (name, data) => Object.assign(new Blob([data]), {name});
const maskOf = (w,h,pixel) => Uint8Array.from({length:w*h}, (_,i) => pixel(i%w, Math.floor(i/w)));
const square = (size,pixel) => maskOf(size,size,pixel);
const pixels = (width,height,rgba) => {
  const data = new Uint8ClampedArray(width*height*4);
  for (let y=0; y<height; y++) for (let x=0; x<width; x++) data.set(rgba(x,y),4*(x+y*width));
  return {name:'input.png',kind:'image',width,height,data};
};

test('translation and integer scaling leave the centred mask unchanged', () => {
  const small=maskOf(7,3,(x,y) => y===1 && x>=1 && x<=4);
  const large=maskOf(24,16,(x,y) => y>=9 && y<12 && x>=8 && x<20);
  const expected=square(24,(x,y) => x>=4 && x<20 && y>=10 && y<14);
  assert.deepEqual(normalizeMask(small,7,3,24),expected);
  assert.deepEqual(normalizeMask(large,24,16,24),expected);
  const partial=normalizeMask(Uint8Array.of(1,2,1),3,1,11);
  assert.deepEqual(partial.slice(5*11+4,5*11+7),Uint8Array.of(1,2,1));
});

test('mask validation rejects unsupported labels, bounds and missing subjects', () => {
  for (const size of [0,8,13.2,513,NaN]) assert.throws(()=>normalizeMask(Uint8Array.of(1),1,1,size));
  assert.throws(()=>normalizeMask(Uint8Array.of(1),1,2),/buffer/);
  assert.throws(()=>normalizeMask(Uint8Array.of(3),1,1),/label/);
  assert.throws(()=>normalizeMask(Uint8Array.of(0,2),1,2),/Empty/);
  assert.throws(()=>normalizeMask(Uint8Array.of(1),8192,8192),/dimensions/);
});

test('transparent edges select alpha even when the subject and border have identical RGB', () => {
  const raw=pixels(5,5,(x,y)=>[101,12,100,y===1 && x<4 ? 128 : 0]);
  const a=observeRaw(raw,{size:24,yaw:-0.75});
  assert.equal(a.raw,raw);
  assert.equal(a.kind,'image');
  assert.equal(a.name,raw.name);
  assert.equal(a.preview,null);
  assert.equal(a.views.length,1);
  assert.equal(a.views[0].yaw,-0.75);
  assert.deepEqual(a.views[0].mask,square(24,(x,y)=>x>=4 && x<20 && y>=10 && y<14));
});

test('RGB distance to a robust border estimate is adjustable without mutating the pixels', () => {
  const raw=pixels(9,9,(x,y) => {
    if (y===0 && x<3) return [10,10,10,255];
    if (x===4 && y===4) return [100,10,10,255];
    if (x===5 && y===4) return [40,50,10,255]; // Exactly 50 away.
    return [10,10,10,255];
  });
  const before=raw.data.slice();
  const first=observeRaw(raw,{size:24,threshold:49});
  const second=observeRaw(first.raw,{size:24,threshold:50});
  assert.equal(first.views[0].mask.reduce((a,b)=>a+b),16*8);
  assert.equal(second.views[0].mask.reduce((a,b)=>a+b),16*16);
  assert.throws(()=>observeRaw(raw,{threshold:90}),/Empty/);
  assert.deepEqual(raw.data,before);
  assert.throws(()=>observeRaw(raw,{threshold:-1}),/threshold/);
  assert.throws(()=>observeRaw(raw,{yaw:Infinity}),/yaw/);
  assert.throws(()=>observeRaw({...raw,data:raw.data.subarray(4)}),/RGBA/);
});

// The front is concave. The other polygon spans the YZ plane.
const model=`
mtllib unused.mtl
v 0 0 0
v 4 0 0
v 4 4 0
v 3 4 0
v 3 1 0
v 0 1 0
f 1 2 3 4 5 6
v 0 0 2
v 0 4 2
v 0 4 0
vt 0 0
vn 1 0 0
f -9//1 -3/1/1 -2/1 -1 # relative and mixed references
v 900 800 700 # unused vertex
`;
test('OBJ projects concave faces in Y-up coordinates, independently fitting each view', async () => {
  const a=await observeFile(file('local.OBJ',model.replaceAll('\n','\r\n')),{size:24});
  assert.equal(a.kind,'obj');
  assert.equal(a.name,'local.OBJ');
  assert.deepEqual(a.views.map(v=>v.yaw),[0,Math.PI/2]);
  const front=square(24,(x,y) => x>=4 && x<20 && y>=4 && y<20 && (y>=16 || x>=16));
  const side=square(24,(x,y) => x>=8 && x<16 && y>=4 && y<20);
  assert.deepEqual(a.views[0].mask,front);
  assert.deepEqual(a.views[1].mask,side);
  const b=observeRaw(a.raw,{size:24,yaw:Math.PI/2});
  assert.deepEqual(b.views[0].mask,side);
  assert.deepEqual(b.views[1].mask,square(24,(x,y)=>front[y*24+23-x]));
  assert.deepEqual(observeRaw(a.raw,{size:24}).views,a.views);
});

test('OBJ limits apply to input, polygons and actual overlap work', async () => {
  const vertices='v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\n';
  for (const face of ['f 1 2','f 0 2 3','f -5 1 3','f 2 3 5','f 1 2 3.2','f 1 2 3//','f '+'1 '.repeat(129)]) {
    await assert.rejects(observeFile(file('test.obj',vertices+face)),/OBJ/);
  }
  await assert.rejects(observeFile(file('test.obj','v 1e500 0 0')),/coordinate/);
  await assert.rejects(observeFile(file('test.obj',vertices)),/no polygon/);
  await assert.rejects(observeFile(file('test.obj',vertices+'f 1 2 3 4')),/Empty/);
  await assert.rejects(observeFile(file('test.obj',vertices+'f 1 2 3 4\n'.repeat(30)),{size:512}),/budget/);
  await assert.rejects(observeFile('not a file'),/local file/);
  await assert.rejects(observeFile(file('test.svg','<svg/>')),/Expected/);
  await assert.rejects(observeFile(file('test.obj',new Uint8Array(8*1024*1024+1))),/8 MiB/);
});

// Exercise the decoder boundary with synthetic headers. Node has no browser
// decoder here, so only verify admission, MIME handling and bitmap lifetime.
function headers() {
  const png=new Uint8Array(45);
  png.set([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,5,0,0,0,5]);
  png.set([73,68,65,84],37);
  const jpeg=Uint8Array.of(255,216,255,224,0,2,255,194,0,8,8,0,5,0,5,1);
  const webp=new Uint8Array(26);
  webp.set([82,73,70,70,18,0,0,0,87,69,66,80,86,80,56,76,5,0,0,0,47,4,0,1,0]);
  return [png,jpeg,webp];
}

test('excessive encoded dimensions fail before decoding', async () => {
  const [png,jpeg,webp]=headers();
  png[16]=1;
  jpeg[13]=255;
  webp[22]=63;
  for (const data of [png,jpeg,webp]) await assert.rejects(observeFile(file('bad.png',data)),/dimensions/);
});

test('browser paths return previews and close each bitmap even when segmentation fails', async t => {
  const originals=[globalThis.document,globalThis.createImageBitmap];
  t.after(() => {
    for (const [i,key] of ['document','createImageBitmap'].entries()) {
      if (originals[i]===undefined) delete globalThis[key];
      else globalThis[key]=originals[i];
    }
  });
  let closed=0, empty=false;
  const types=[];
  globalThis.createImageBitmap=async blob=>{
    types.push(blob.type);
    return {width:5,height:5,close(){closed++}};
  };
  globalThis.document={createElement(tag){
    assert.equal(tag,'canvas');
    return {getContext(){return {
      drawImage(){}, createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}), putImageData(){},
      getImageData:()=>pixels(5,5,(x,y)=>[255,0,0,!empty && x===2 && y===2 ? 255 : 0]),
    }}};
  }};
  for (const data of headers()) {
    const photo=await observeFile(file('image',data));
    assert.equal(photo.preview.width,5);
    assert.equal(photo.views[0].mask.length,96*96);
  }
  assert.deepEqual(types,['image/png','image/jpeg','image/webp']);
  const geometry=await observeFile(file('tree.obj',model));
  assert.equal(geometry.preview.width,96);
  empty=true;
  await assert.rejects(observeFile(file('empty.png',headers()[0])),/Empty/);
  assert.equal(closed,4);
});
