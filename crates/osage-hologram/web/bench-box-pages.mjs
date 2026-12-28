// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Compare storage choices on the same captured visibility input.
// The controls below omit packing slack, favouring the alternatives.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {boxVisibility} from './box-visibility.mjs';
import {shareBoxPages} from './box-pages.mjs';

const digest=data=>createHash('sha256').update(data).digest('hex');
function pixel(f,x,y) {
  const offset=2*(Math.min(f.height-1,Math.max(0,y))*f.width+Math.min(f.width-1,Math.max(0,x)));
  return f.pixels[offset]*256+f.pixels[offset+1];
}
function rectangle(f,x,y,w,h) {
  const bytes=Buffer.alloc(2*w*h);
  for(let i=0;i<w;i++)for(let j=0;j<h;j++)bytes.writeUInt16LE(pixel(f,x+i,y+j),2*(j*w+i));
  return bytes.toString('latin1');
}

function alias(f) {
  const ids=new Set(), collapsed=new Set();
  let bytes=0, reduced=0;
  for(const {x,y,w,h} of f.charts) {
    const key=w+'x'+h+':'+rectangle(f,x-1,y-1,w+2,h+2);
    if(ids.has(key))continue;
    ids.add(key);
    bytes+=2*(w+2)*(h+2);
    let sameX=true,sameY=true;
    for(let i=0;i<w;i++)for(let j=0;j<h;j++) {
      const v=pixel(f,x+i,y+j);
      if(v!==pixel(f,x,y+j))sameX=false;
      if(v!==pixel(f,x+i,y))sameY=false;
    }
    const a=sameX?1:w,b=sameY?1:h;
    const compact=a+'x'+b+':'+rectangle(f,x-1,y-1,a+2,b+2);
    if(collapsed.has(compact))continue;
    collapsed.add(compact);
    reduced+=2*(a+2)*(b+2);
  }
  return {bytes,reduced};
}

function bilateral(f,side) {
  const tiles=new Set();
  let bytes=0;
  for(let y=0;y<f.height;y+=side)for(let x=0;x<f.width;x+=side){
    tiles.add(rectangle(f,x-1,y-1,side+2,side+2));
    bytes+=2;
  }
  return bytes+2*tiles.size*(side+2)**2;
}

function verify(f,out) {
  const {side,rows}=out.pages;
  let checked=0;
  for(let y=0;y<f.height;y+=side)for(let x=0;x<f.width;x+=side) {
    const loc=pixel(out,x/side,y/side);
    const u=(loc>>8)*(side+1),v=rows+(loc&255)*(side+1);
    assert(u+side<out.width && v+side<out.height);
    for(let j=0;j<=side;j++)for(let i=0;i<=side;i++) {
      assert.equal(pixel(f,x+i,y+j),pixel(out,u+i,v+j));
      checked+=2;
    }
  }
  return checked;
}

for(const file of process.argv.slice(2)) {
  const light=JSON.parse(await readFile(file,'utf8')).records.pool.lighting;
  const f=boxVisibility(light.input);
  assert.equal(digest(f.pixels),light.hash);
  const sides=[4,8,16], series=[];
  for(const side of sides) {
    const pages=shareBoxPages(f,side);
    const checked=verify(f,pages);
    series.push({side,bytes:pages.pixels.length,width:pages.width,height:pages.height,
      unique:pages.pages.count,checked,hash:digest(pages.pixels),bilateral:bilateral(f,side),ms:[]});
  }
  for(let trial=0;trial<15;trial++) {
    for(let i=0;i<sides.length;i++) {
      const row=series[(i+trial)%sides.length];
      const start=performance.now();
      const p=shareBoxPages(f,row.side);
      row.ms.push(performance.now()-start);
      assert.equal(digest(p.pixels),row.hash);
    }
  }
  const selected=series.find(s=>s.side===light.storage[0].pages.side);
  assert.equal(selected.bytes,light.storage[0].bytes);
  if(light.storage[0].hash)assert.equal(selected.hash,light.storage[0].hash);
  for(const row of series) {
    const t=row.ms.sort((a,b)=>a-b);
    row.ms={min:t[0],median:t[7],max:t[14]};
  }
  console.log(JSON.stringify({density:light.input.density,dense:f.pixels.length,alias:alias(f),series}));
}
