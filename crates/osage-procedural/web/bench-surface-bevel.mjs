// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Compare the progressive chain to unconstrained samples at the same
// coordinates. Pin the version-one reference for both versions.
import assert from 'node:assert/strict';
import {finish,limestoneJoints} from './surface-recipes.mjs';
import {surfaceTile} from './surface.mjs';

const keys=[[127,0],[22,99],[4021,7],[0,19],[37921,19],[0xffffffff,19]];
const n=512;

function direct(recipe) {
  const style=finish(recipe);
  const level={colour:new Uint8Array(4*n*n),relief:new Uint8Array(2*n*n)};
  for(let i=0;i<n*n;i++)
    style.sample(style,2*(i%n)+1,2*(i>>9)+1,2,level,i);
  return level.relief;
}

// Signed differences of two adjoining strips past the bevel. Vertical
// joints lie on staggered courses. Stay away from the perpendicular edges.
function steps(recipe,relief) {
  const {words}=limestoneJoints(recipe);
  const height=(x,y)=>relief[2*(((y&1023)>>1)*n+((x&1023)>>1))];
  let vertical=0,horizontal=0;
  for(let row=0;row<8;row++)for(let col=0;col<8;col++) {
    const shift=((words[row>>1]>>>((row&1)*16+2*col))&3)-1;
    const x=128*col+16*shift-64*(row&1), y=128*row;
    for(const side of [-1,1]) {
      for(let t=33;t<96;t+=2)for(const d of [5,7])
        vertical+=height(x+side*d,y+t)-height(x+side*(d+4),y+t);
      const joint=side>0?y:y+128;
      for(let t=33;t<64;t+=2)for(const d of [13,15])
        horizontal+=height(x+t,joint+side*d)-height(x+t,joint+side*(d+4));
    }
  }
  return [vertical/8192,horizontal/4096];
}

function error(recipe,relief,reference) {
  const before=steps(recipe,reference);
  const excess=steps(recipe,relief).map((v,i)=>v-before[i]);
  // Physical central differences, including wrap, before lighting.
  const {metres,reliefMetres}=finish(recipe);
  const [sx,sy]=metres.map(length=>n*reliefMetres/(2*255*length));
  const delta=(x,y)=>{
    const i=2*((y&511)*n+(x&511));
    return relief[i]-reference[i];
  };
  let height=0,slope=0;
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    height+=delta(x,y)**2;
    slope+=((delta(x+1,y)-delta(x-1,y))*sx)**2+((delta(x,y+1)-delta(x,y-1))*sy)**2;
  }
  return {excess,heightRms:Math.sqrt(height)/n,slopeRms:Math.sqrt(slope)/n};
}

for(const [room,surface] of keys) {
  const a={version:1,room,surface,material:'limestone'}, b={...a,version:2};
  const raw=direct(a), old=surfaceTile(a,n).levels[0].relief;
  const prior=error(a,old,raw);
  if(process.argv.includes('--baseline')){
    console.log(JSON.stringify({room,surface,prior}));
    continue;
  }
  const next=surfaceTile(b,n).levels[0].relief;
  const current=error(b,next,raw), own=error(b,next,direct(b));
  console.log(JSON.stringify({room,surface,prior,current,own}));
  for(const field of [current,own])for(const axis of field.excess)assert(Math.abs(axis)<3);
  assert(current.heightRms<prior.heightRms && current.slopeRms<prior.slopeRms);
}

if(process.argv.includes('--time')) {
  for(const size of [64,128,256,512]) {
    const times=[[],[]];
    let bytes;
    for(let i=0;i<24;i++)for(const version of i%2?[1,2]:[2,1]) {
      const recipe={version,material:'limestone',room:127,surface:0};
      const start=performance.now();
      const tile=surfaceTile(recipe,size);
      if(i>=3) times[version-1].push(performance.now()-start);
      bytes=tile.levels.reduce((sum,l)=>sum+l.colour.byteLength+l.relief.byteLength,0);
    }
    console.log(JSON.stringify({size,bytes,ms:times.map(a=>{
      a.sort((x,y)=>x-y);
      return {p50:a[10],p95:a[19]};
    })}));
  }
}
