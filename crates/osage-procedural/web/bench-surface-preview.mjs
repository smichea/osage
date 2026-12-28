// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Compare small approximations with the real area mips before upload.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {finish} from './surface-recipes.mjs';
import {surfaceTile,surfaceColourRows,surfacePlane} from './surface.mjs';
import {samplePreview,surfacePreview} from './surface-preview.mjs';
import {previewTint} from './surface-preview-data.mjs';

const materials=['limestone','oak','enamel'];
const keys=[[127,0],[127,1],[127,2],[127,3],[0,9],[17,0],[1,91],[0xffffffff,0xfffffffe]];
const methods=['flat','area','centre','base','pair','grid','box','strata','rooks','tint'];
const room=materials.flatMap(material=>Array.from({length:4},(_,surface)=>({version:1,room:127,material,surface})));
const cases=['preview','exact','background'];
function timeRoom(n,mode) {
  const start=performance.now();
  if(mode==='exact')for(const recipe of room)surfacePlane(recipe,64,n===16);
  else surfacePreview(room,{size:n,background:mode==='background'}).dispose();
  return performance.now()-start;
}
// One fresh module instance per cold observation. Exclude process and
// import time. Keep all timed calls on the rendering thread here.
if(process.argv[2]==='--cold') {
  console.log(timeRoom(Number(process.argv[3]),process.argv[4]));
  process.exit(0);
}

// Fit against disjoint keys. Remove the known signed palette tint
// first. Round the two coefficients to byte units for the startup tint.
function fitTint(material) {
  const signs=material==='oak'?[1,0,0]:[1,-1,0];
  const rows=[];
  for(let room=256;room<320;room++) {
    const recipe={version:1,room,material,surface:room-256};
    const {warmth,wear,levels}=surfaceTile(recipe,64);
    const {colour,relief}=levels.at(-1);
    const raw=[colour[0],colour[material==='oak'?1:2],relief[1]];
    rows.push({x:wear,y:raw.map((v,i)=>v-signs[i]*warmth)});
  }
  const mx=rows.reduce((s,r)=>s+r.x,0)/rows.length;
  const xx=rows.reduce((s,r)=>s+(r.x-mx)**2,0);
  return signs.map((_,i)=>{
    const my=rows.reduce((s,r)=>s+r.y[i],0)/rows.length;
    const slope=rows.reduce((s,r)=>s+(r.x-mx)*(r.y[i]-my),0)/xx;
    return [Math.round(my-slope*mx),Math.round(slope)];
  });
}
for(const material of materials) {
  const coeff=fitTint(material);
  for(const [room,surface] of keys) {
    const recipe={version:1,material,room,surface};
    const {warmth,wear}=finish(recipe);
    const shift=[warmth,material==='oak'?0:-warmth,0];
    assert.deepEqual(previewTint(recipe),coeff.map(([a,b],i)=>a+b*wear+shift[i]));
  }
}
function approximation(method,recipe,tile,n) {
  const style=finish(recipe), level=tile.levels.find(l=>l.size===n);
  const bytes=new Uint8Array(2*n*n), second=recipe.material==='oak'?1:2;
  if(method==='tint') {
    const [r,s,rough]=previewTint(recipe);
    return {bytes:Array.from(bytes,(_,i)=>i%2?s:r),rough:Math.round(rough)};
  }
  const sample={colour:new Uint8Array(4),relief:new Uint8Array(2)};
  let rough=0;
  const pitch=1024/n, q=['pair','grid','box','strata'].includes(method)?2:1;
  const count=method==='rooks'?64/n:method==='pair'?2:q*q;
  for(let y=0;y<n;y++)for(let x=0;x<n;x++) {
    const i=y*n+x;
    if(method==='area'||method==='flat') {
      const l=method==='area'?level:tile.levels.at(-1), j=method==='area'?i:0;
      bytes[2*i]=l.colour[4*j];
      bytes[2*i+1]=l.colour[4*j+second];
      rough+=l.relief[2*j+1];
      continue;
    }
    let a=0,b=0;
    for(let k=0;k<count;k++) {
      let u=((k%q)+.5)/q,v=(Math.floor(k/q)+.5)/q;
      if(method==='pair')v=(x+y)%2?1-u:u;
      // The four centres of a rotated grid alternate the sampling
      // phase on the original fine lattice.
      if(method==='strata') {
        u+=(k<2?.125:-.125);
        v+=k%2?.125:-.125;
      }
      if(method==='rooks') {
        u=((count===8?[2,5,0,7,3,6,1,4]:[1,3,0,2])[k]+.5)/count;
        v=(k+.5)/count;
      }
      const width=method==='centre'||method==='box'?pitch/q:16;
      style.sample(style,(x+u)*pitch,(y+v)*pitch,width,sample,0);
      a+=sample.colour[0];
      b+=sample.colour[second];
      rough+=sample.relief[1]/count;
    }
    bytes[2*i]=Math.round(a/count);
    bytes[2*i+1]=Math.round(b/count);
  }
  return {bytes,rough:rough/(n*n)};
}

function measure(row,recipe,tile,n,{bytes,rough}) {
  const level=tile.levels.find(l=>l.size===n), full=tile.levels[0];
  const [g,b]=surfaceColourRows(recipe);
  const error=(c,i,x,y)=>Math.max(Math.abs(x-c[4*i]),Math.abs(g[0]*x+g[1]*y+g[2]-c[4*i+1]),
    Math.abs(b[0]*x+b[1]*y+b[2]-c[4*i+2]));
  for(let i=0;i<n*n;i++)row.area+=error(level.colour,i,bytes[2*i],bytes[2*i+1])/(n*n);
  row.rough+=Math.abs(tile.levels.at(-1).relief[1]-rough);
  for(let j=0;j<64;j++)for(let i=0;i<64;i++) {
    const u=(i+.5)*n/64-.5,v=(j+.5)*n/64-.5;
    const x=Math.floor(u),y=Math.floor(v),a=u-x,b=v-y;
    const p=(x+n)%n, q=(y+n)%n, s=(p+1)%n, t=(q+1)%n;
    const fetch=k=>(1-b)*((1-a)*bytes[(q*n+p)*2+k]+a*bytes[(q*n+s)*2+k])+
      b*((1-a)*bytes[(t*n+p)*2+k]+a*bytes[(t*n+s)*2+k]);
    const d=error(full.colour,j*64+i,fetch(0),fetch(1));
    row.base+=d/4096;
    row.max=Math.max(row.max,d);
  }
  row.tiles++;
}

for(const material of materials)for(const n of [8,16]) {
  const rows=methods.map(method=>({method,area:0,base:0,max:0,rough:0,tiles:0}));
  for(const [room,surface] of keys) {
    const recipe={version:1,material,room,surface},tile=surfaceTile(recipe,64);
    for(const row of rows) {
      const sample=approximation(row.method,recipe,tile,n);
      if(row.method==='rooks') {
        const actual=samplePreview(recipe,n);
        assert.deepEqual(actual.bytes,sample.bytes);
        assert.equal(actual.roughness,Math.round(sample.rough));
      }
      measure(row,recipe,tile,n,sample);
    }
  }
  for(const {method,area,base,rough,max,tiles} of rows)
    console.log(JSON.stringify({material,n,method,area:area/tiles,base:base/tiles,rough:rough/tiles,max}));
}

function stats(a) {
  a.sort((x,y)=>x-y);
  return [a[0],a[a.length>>1],a.at(-1)].map(ms=>+ms.toFixed(3));
}
for(const n of [8,16]) {
  const warm=cases.map(()=>[]), cold=cases.map(()=>[]);
  for(let i=-4;i<15;i++)for(let j=0;j<cases.length;j++) {
    const k=(i+j+6)%cases.length;
    const ms=timeRoom(n,cases[k]);
    if(i>=0)warm[k].push(ms);
    if(i>=0 && i<7) {
      const result=execFileSync(process.execPath,[process.argv[1],'--cold',String(n),cases[k]]);
      cold[k].push(Number(result.toString()));
    }
  }
  console.log(JSON.stringify({n,cases,warm:warm.map(stats),cold:cold.map(stats)}));
}
