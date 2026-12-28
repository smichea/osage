// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Hold the two stored bytes fixed and measure the missing channel in
// linear light after reconstruction. Include off-grid room and surface keys.
import assert from 'node:assert/strict';
import {surfaceTile,surfaceColourRows,surfacePlane} from './surface.mjs';

const materials=['limestone','oak','enamel'];
const keys=[[127,0],[127,1],[127,2],[127,3],[0,9],[17,0],[1,91],[0xffffffff,0xfffffffe]];
const pairs=[[1,2],[0,2],[0,1]];

// Least squares with a constant. Centring keeps the normal equations
// small even for a coating with only a few chips on a 64² tile.
function fit({colour},k) {
  const [a,b]=pairs[k], n=colour.length/4;
  let x=0,y=0,z=0;
  for(let i=0;i<colour.length;i+=4) {
    x+=colour[i+a];y+=colour[i+b];z+=colour[i+k];
  }
  x/=n;y/=n;z/=n;
  let xx=0,yy=0,xy=0,xz=0,yz=0;
  for(let i=0;i<colour.length;i+=4) {
    const u=colour[i+a]-x,v=colour[i+b]-y,w=colour[i+k]-z;
    xx+=u*u;yy+=v*v;xy+=u*v;xz+=u*w;yz+=v*w;
  }
  const det=xx*yy-xy*xy;
  const u=det?(yy*xz-xy*yz)/det:(xx?xz/xx:0);
  const v=det?(xx*yz-xy*xz)/det:(!xx && yy?yz/yy:0);
  return [u,v,z-u*x-v*y];
}

function model(material,w) {
  if(material==='limestone')return [[1/.88,0,w],[.88,0,-.88*w]];
  if(material==='oak')return [[1/.48,0,w],[.48,0,-.48*w],[.175,0,-.175*w]];
  const u=3/14,v=1-u,c=74-u*(39+w)-v*(78-w);
  return [[1/u,-v/u,-c/u],[u,v,c],[-u/v,1/v,-c/v]];
}

function collect(row,levels,k,[u,v,c]) {
  const [a,b]=pairs[k];
  for(const {colour} of levels) {
    for(let i=0;i<colour.length;i+=4) {
      const expected=colour[i+k];
      const result=Math.min(255,Math.max(0,colour[i+a]*u+colour[i+b]*v+c));
      const d=Math.abs(result-expected);
      row.sum+=d;
      row.squares+=d*d;
      row.max=Math.max(row.max,d);
      row.n++;
      row.bin[Math.ceil(d)]++;
    }
  }
}

for(const material of materials) {
  const series=new Map();
  for(const [room,surface] of keys) {
    const recipe={version:1,material,room,surface};
    const {levels,warmth}=surfaceTile(recipe,512);
    const missing=material==='oak'?2:1;
    assert.deepEqual(surfaceColourRows(recipe)[missing-1],model(material,warmth)[missing]);
    for(const k of [0,1,2]) {
      const choices={base:fit(levels[3],k),full:fit(levels[0],k),recipe:model(material,warmth)[k]};
      for(const [method,plane] of Object.entries(choices)) {
        if(!plane)continue;
        const id=method+'-'+'RGB'[k];
        if(!series.has(id))series.set(id,{sum:0,squares:0,max:0,n:0,bin:new Uint32Array(256)});
        collect(series.get(id),levels,k,plane);
      }
    }
  }
  for(const [id,r] of series) {
    let count=0;
    const p99=r.bin.findIndex(n=>(count+=n)>=r.n*.99);
    console.log(JSON.stringify({material,id,n:r.n,mae:r.sum/r.n,
      rms:Math.sqrt(r.squares/r.n),p99Ceil:p99,max:r.max}));
  }
}

// Warm both paths and alternate the order to reduce drift. Measure a
// direct bake independently of worker startup, transfer and GPU cost.
for(const size of [128,512])for(const material of materials) {
  const times=[[],[]],bytes=[];
  for(let i=-4;i<15;i++) {
    const recipe={version:1,material,room:127,surface:i&3};
    for(const mode of [i&1,1-(i&1)]) {
      const start=performance.now();
      const detailed=size===512;
      const {levels}=mode?surfacePlane(recipe,size,detailed):surfaceTile(recipe,size);
      const ms=performance.now()-start;
      if(i>=0)times[mode].push(ms);
      bytes[mode]=levels.reduce((sum,l)=>sum+(mode?l.plane.byteLength:
        l.colour.byteLength+(detailed?l.relief.byteLength:0)),0);
    }
  }
  const stats=times.map(a=>{
    a.sort((x,y)=>x-y);
    return [a[0],a[7],a[14]].map(ms=>+ms.toFixed(3));
  });
  console.log(JSON.stringify({material,size,bytes,ms:stats}));
}
