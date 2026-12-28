// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Local observations for D-1255. Treat raw as read-only. Each crop discards
// absolute scale and position. A photograph's yaw is supplied by its author.
const bytesLimit = 8 * 1024 * 1024;
const verticesLimit = 100_000, cornersLimit = 360_000, polygonLimit = 128;
const check = (ok, message) => { if (!ok) throw new RangeError(message); };
const positive = n => Number.isInteger(n) && n > 0;
function dimensions(w, h) {
  check(positive(w) && positive(h) && w <= 8192 && h <= 8192 && w*h <= 12*1024*1024,
    'Invalid image dimensions or too many pixels');
}
export function checkMaskSize(size) {
  check(Number.isInteger(size) && size >= 9 && size <= 512, 'Mask size must be 9 to 512');
}

/** Centre the tight subject box using nearest pixel centres and four pixels
 * of padding. Preserve unknown samples (2) inside the crop. */
export function normalizeMask(mask, width, height, size = 96) {
  dimensions(width, height);
  checkMaskSize(size);
  check(mask instanceof Uint8Array && mask.length === width*height, 'Invalid mask buffer');
  let left = width, right = -1, top = height, bottom = -1;
  for (let y=0, i=0; y<height; y++) for (let x=0; x<width; x++, i++) {
    if (mask[i] > 2) throw new RangeError('Invalid mask label');
    if (mask[i] !== 1) continue;
    left = Math.min(left,x);
    right = Math.max(right,x);
    top = Math.min(top,y);
    bottom = y;
  }
  check(right >= 0, 'Empty mask. Check the background, threshold or viewing angle.');
  const w = right-left+1, h = bottom-top+1, scale = (size-8)/Math.max(w,h);
  const cols = Math.max(1,Math.round(w*scale)), rows = Math.max(1,Math.round(h*scale));
  const x0 = (size-cols)>>1, y0 = (size-rows)>>1;
  const out = new Uint8Array(size*size);
  for (let y=0; y<rows; y++) {
    const start = (top+Math.floor((y+0.5)*h/rows))*width + left;
    for (let x=0; x<cols; x++) out[(y0+y)*size+x0+x] = mask[start+Math.floor((x+0.5)*w/cols)];
  }
  check(out.includes(1), 'No subject samples at this mask size');
  return out;
}

// A channel-wise median tolerates a subject crossing a minority of the
// border. A transparent border instead selects the alpha silhouette.
function foreground({data, width:w, height:h}, threshold) {
  dimensions(w,h);
  check((data instanceof Uint8ClampedArray || data instanceof Uint8Array) && data.length === w*h*4,
    'Invalid RGBA pixels');
  const hist = Array.from({length:4}, () => new Uint32Array(256));
  let count = 0;
  function edge(i) {
    count++;
    for (let c=0; c<4; c++) hist[c][data[i*4+c]]++;
  }
  for (let x=0; x<w; x++) {
    edge(x);
    if (h>1) edge((h-1)*w+x);
  }
  for (let y=1; y<h-1; y++) {
    edge(y*w);
    if (w>1) edge(y*w+w-1);
  }
  const [r,g,b,a] = hist.map(channel => {
    let sum = 0;
    return channel.findIndex(n => (sum+=n) > count/2);
  });
  const mask = new Uint8Array(w*h), limit = threshold*threshold;
  for (let i=0, p=0; i<mask.length; i++, p+=4) {
    if (data[p+3]<128) continue;
    const dr = data[p]-r, dg = data[p+1]-g, db = data[p+2]-b;
    if (a<128 || dr*dr+dg*dg+db*db > limit) mask[i] = 1;
  }
  return mask;
}

// Local polygon subset. Only position indices participate, including
// references relative to the vertices defined so far. Materials, texture
// coordinates and normals never cause secondary file reads.
function parseObj(name, bytes) {
  const text = new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  const positions = [], indices = [], ends = [];
  const number = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
  const reference = /^([+-]?\d+)(?:\/[+-]?\d+|\/(?:[+-]?\d+)?\/[+-]?\d+)?$/;
  let lines = 0;
  for (let start=0; start<text.length;) {
    const newline = text.indexOf('\n',start), end = newline<0 ? text.length : newline;
    check(end-start <= 8192 && ++lines <= 300_000, 'OBJ line limit exceeded');
    const line = text.slice(start,end).split('#',1)[0].trim();
    start = end+1;
    if (!/^[vf](?:\s|$)/.test(line)) continue;
    const [tag,...values] = line.split(/\s+/);
    if (tag === 'v') {
      check(positions.length < 3*verticesLimit && values.length>=3 && values.length<=7, 'Invalid or excessive OBJ vertices');
      for (const token of values.slice(0,3)) {
        check(number.test(token) && Math.abs(Number(token)) <= 1e9, 'Invalid OBJ coordinate');
        positions.push(Number(token));
      }
    } else {
      check(values.length >= 3 && values.length <= polygonLimit && indices.length+values.length <= cornersLimit,
        'Invalid or excessive OBJ face corners');
      const count = positions.length/3;
      for (const token of values) {
        const n = Number(reference.exec(token)?.[1]);
        check(Number.isInteger(n) && n !== 0 && Math.abs(n) <= count, 'Invalid OBJ position index');
        indices.push(n<0 ? count+n : n-1);
      }
      ends.push(indices.length);
    }
  }
  check(ends.length, 'OBJ contains no polygon faces');
  return {name,kind:'obj',positions:Float64Array.from(positions),indices:Uint32Array.from(indices),ends:Uint32Array.from(ends)};
}

// Fill each projected polygon by even-odd crossings, then take the union.
// Concave faces need no fan diagonal. Crossings include the lower endpoint
// only, so a shared vertex on a sample row is never counted twice.
function projection({positions:p, indices, ends}, size, yaw) {
  check(p instanceof Float64Array && p.length%3===0 && p.length<=3*verticesLimit &&
    indices instanceof Uint32Array && indices.length<=cornersLimit && ends instanceof Uint32Array &&
    ends.length<=indices.length/3 && ends.at(-1)===indices.length, 'Invalid OBJ buffers');
  const n = p.length/3, x = new Float64Array(n), y = new Float64Array(n);
  const c = Math.cos(yaw), s = Math.sin(yaw);
  let left=Infinity, right=-Infinity, top=Infinity, bottom=-Infinity;
  for (const i of indices) {
    check(i<n, 'Invalid OBJ index');
    x[i] = p[i*3]*c+p[i*3+2]*s;
    y[i] = -p[i*3+1];
    left=Math.min(left,x[i]); right=Math.max(right,x[i]);
    top=Math.min(top,y[i]); bottom=Math.max(bottom,y[i]);
  }
  const span = Math.max(right-left,bottom-top);
  check(Number.isFinite(span) && Math.min(right-left,bottom-top)>span*1e-12, 'Empty OBJ projection');
  const side = size*2, scale = side/span, mask = new Uint8Array(side*side);
  for (let i=0; i<n; i++) {
    x[i]=(x[i]-left)*scale;
    y[i]=(y[i]-top)*scale;
  }
  // Bound actual raster work even for thousands of overlapping large faces.
  let start=0, budget=24_000_000;
  const crossings=[];
  for (const end of ends) {
    check(end-start>=3 && end-start<=polygonLimit, 'Invalid OBJ polygon');
    let low=side, high=0;
    for (let i=start; i<end; i++) {
      low=Math.min(low,y[indices[i]]);
      high=Math.max(high,y[indices[i]]);
    }
    for (let row=Math.ceil(low-0.5); row<high-0.5; row++) {
      check((budget-=end-start)>=0, 'OBJ raster budget exceeded');
      const v=row+0.5;
      crossings.length=0;
      for (let i=start, a=indices[end-1]; i<end; i++) {
        const b=indices[i];
        if ((y[a]>v)!==(y[b]>v)) crossings.push(x[a]+(v-y[a])/(y[b]-y[a])*(x[b]-x[a]));
        a=b;
      }
      crossings.sort((a,b)=>a-b);
      for (let i=0; i<crossings.length; i+=2) {
        const lo=Math.max(0,Math.ceil(crossings[i]-0.5)), hi=Math.min(side,Math.ceil(crossings[i+1]-0.5));
        check((budget-=hi-lo)>=0, 'OBJ raster budget exceeded');
        mask.fill(1,row*side+lo,row*side+hi);
      }
    }
    start=end;
  }
  return normalizeMask(mask,side,side,size);
}

function canvas(w,h) {
  if (!globalThis.document) return null;
  const result = document.createElement('canvas');
  result.width=w;
  result.height=h;
  return result;
}

function previewOf(raw, mask, size) {
  const photo=raw.kind==='image';
  const w=photo?raw.width:size, h=photo?raw.height:size;
  const result=canvas(w,h);
  if (!result) return null;
  const context=result.getContext('2d'), pixels=context.createImageData(w,h);
  if (photo) pixels.data.set(raw.data);
  else for (let i=0; i<mask.length; i++) {
    const shade=mask[i]?32:245;
    pixels.data[4*i]=pixels.data[4*i+1]=pixels.data[4*i+2]=shade;
    pixels.data[4*i+3]=255;
  }
  context.putImageData(pixels,0,0);
  return result;
}

function settings({size=96, threshold=48, yaw=0}={}) {
  checkMaskSize(size);
  check(Number.isFinite(threshold) && threshold>=0 && threshold<=442, 'Invalid RGB threshold');
  check(Number.isFinite(yaw) && Math.abs(yaw)<=1e6, 'Invalid yaw in radians');
  return {size,threshold,yaw};
}

/** Reinterpret a previous result's raw data without decoding it again. */
export function observeRaw(raw, options) {
  const {size,threshold,yaw}=settings(options);
  check(raw && typeof raw.name==='string' && (raw.kind==='image'||raw.kind==='obj'), 'Invalid observation');
  const {name,kind}=raw;
  const views=kind==='image'
    ? [{yaw,mask:normalizeMask(foreground(raw,threshold),raw.width,raw.height,size)}]
    : [yaw,yaw+Math.PI/2].map(angle=>({yaw:angle,mask:projection(raw,size,angle)}));
  return {name,kind,views,preview:previewOf(raw,views[0].mask,size),raw};
}

// Inspect the encoded dimensions before asking the platform for a decode.
// Permit static PNG, WebP and ordinary sequential or progressive JPEG.
function imageType(bytes) {
  const v=new DataView(bytes);
  const u8=i=>v.getUint8(i), u16=i=>v.getUint16(i), u32=i=>v.getUint32(i);
  const tag=i=>String.fromCharCode(u8(i),u8(i+1),u8(i+2),u8(i+3));
  if (bytes.byteLength>=33 && u32(0)===0x89504e47 && u32(4)===0x0d0a1a0a && u32(8)===13 && tag(12)==='IHDR') {
    dimensions(u32(16),u32(20));
    for (let i=33; i+12<=bytes.byteLength; i+=12+u32(i)) {
      check(tag(i+4)!=='acTL','Animated PNG is unsupported');
      if (tag(i+4)==='IDAT') return 'image/png';
    }
  }
  if (bytes.byteLength>=12 && tag(0)==='RIFF' && tag(8)==='WEBP') {
    for (let i=12; i+8<=bytes.byteLength;) {
      const kind=tag(i), len=v.getUint32(i+4,true), p=i+8;
      check(p+len<=bytes.byteLength,'Incomplete WebP chunk');
      if (kind==='VP8X') {
        check(len===10 && !(u8(p)&2), 'Animated or invalid WebP');
        dimensions((v.getUint32(p+4,true)&0xffffff)+1,(v.getUint32(p+6,true)>>>8)+1);
      } else if (kind==='VP8L') {
        check(len>=5 && u8(p)===47, 'Invalid lossless WebP');
        const bits=v.getUint32(p+1,true);
        dimensions((bits&16383)+1,((bits>>>14)&16383)+1);
        return 'image/webp';
      } else if (kind==='VP8 ') {
        check(len>=10,'Invalid lossy WebP');
        dimensions(v.getUint16(p+6,true)&16383,v.getUint16(p+8,true)&16383);
        return 'image/webp';
      }
      i=p+len+(len&1);
    }
  }
  if (bytes.byteLength>=4 && u16(0)===0xffd8) {
    for (let i=2; i+4<=bytes.byteLength && u8(i)===255;) {
      while (i<bytes.byteLength && u8(i)===255) i++;
      const marker=u8(i++), len=u16(i);
      check(len>=2 && i+len<=bytes.byteLength,'Invalid JPEG segment');
      if (marker>=0xc0 && marker<=0xc2) {
        check(len>=8,'Incomplete JPEG frame');
        dimensions(u16(i+5),u16(i+3));
        return 'image/jpeg';
      }
      if (marker===0xda || marker===0xd9) break;
      i+=len;
    }
  }
  throw new RangeError('Expected a local PNG, JPEG, WebP or OBJ file');
}

/** Read one local file. No archive members, URLs or companion files. */
export async function observeFile(file, options) {
  const config=settings(options);
  check(file instanceof Blob && typeof file.name==='string' && file.size>0 && file.size<=bytesLimit,
    'Choose a local file up to 8 MiB');
  const bytes=await file.arrayBuffer();
  check(bytes.byteLength===file.size, 'Incomplete file');
  if (/\.obj$/i.test(file.name)) return observeRaw(parseObj(file.name,bytes),config);
  const type=imageType(bytes);
  const bitmap=await createImageBitmap(new Blob([bytes],{type}));
  try {
    const {width,height}=bitmap;
    dimensions(width,height);
    const target=canvas(width,height);
    if (!target) throw new Error('Image observations require a browser canvas');
    const ctx=target.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(bitmap,0,0);
    const {data}=ctx.getImageData(0,0,width,height);
    return observeRaw({name:file.name,kind:'image',width,height,data},config);
  } finally {
    bitmap.close();
  }
}
