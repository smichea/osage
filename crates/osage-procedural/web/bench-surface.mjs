// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {refineSurface, surfaceTile} from './surface.mjs';
import {finish} from './surface-recipes.mjs';

// Independent control. Integrate the raw recipe at 512, omitting the
// constraint on lower-frequency content imposed by the production pyramid.
function reference(recipe) {
  const f=finish(recipe);
  const raw={colour:new Uint8Array(4*512**2),relief:new Uint8Array(2*512**2)};
  for(let y=0; y<512; ++y) for(let x=0; x<512; ++x)
    f.sample(f,2*x+1,2*y+1,2,raw,y*512+x);
  return raw;
}

function deviation(ref, low, key, stride) {
  let total=0, count=0, max=0;
  for(let y=0; y<128; ++y) for(let x=0; x<128; ++x) {
    for(let k=0; k<Math.min(stride,3); ++k) {
      let sum=0;
      for(let j=0; j<4; ++j) for(let i=0; i<4; ++i)
        sum+=ref[key][((4*y+j)*512+4*x+i)*stride+k];
      const d=Math.abs(sum/16 - low[key][(y*128+x)*stride+k]);
      total+=d;
      ++count;
      max=Math.max(max,d);
    }
  }
  return {mean:total/count,max};
}

// The four errors are in byte units. Their reference means are exact
// multiples of 1/16, so no tolerance is needed for either identity.
function blockError(errors,parent) {
  const mean=errors.reduce((sum,e)=>sum+e,0)/4;
  assert.equal(mean,parent);
  const full=errors.reduce((sum,e)=>sum+e*e,0);
  const inherited=4*parent*parent;
  const detail=errors.reduce((sum,e)=>sum+(e-mean)**2,0);
  assert.equal(full,inherited+detail);
  return {full,inherited,detail};
}

const channels=['red','green','blue','height','roughness'];
const square=[[4,4],[12,4],[4,12],[12,12]];
const vertical=[[8,2],[8,6],[8,10],[8,14]];
const stratified=[[6,2],[14,6],[2,10],[10,14]];
const layouts={square8:[square,8],square4:[square,4],vertical4:[vertical,4],
  stratified4:[stratified,4],stratified2:[stratified,2]};

// Offline estimates only. Never put these bytes under a production key.
function sampleBase(recipe,points,pitch) {
  const style=finish(recipe);
  const base={size:64,colour:new Uint8Array(4*4096),relief:new Uint8Array(2*4096)};
  const taps={colour:new Uint8Array(16),relief:new Uint8Array(8)};
  for(let i=0;i<4096;i++){
    for(const [j,[x,y]] of points.entries())
      style.sample(style,16*(i%64)+x,16*(i>>6)+y,pitch,taps,j);
    for(const key of ['colour','relief']){
      const stride=key==='colour'?4:2;
      for(let k=0;k<stride;k++){
        let sum=0;
        for(let j=0;j<4;j++)sum+=taps[key][j*stride+k];
        base[key][i*stride+k]=Math.round(sum/4);
      }
    }
  }
  return base;
}

function oakResiduals(raw,fine,base) {
  assert.equal(base.size,64);
  return channels.map((name,channel)=>{
    const [key,stride,k]=channel<3?['colour',4,channel]:['relief',2,channel-3];
    let full=0,inherited=0,detail=0,joints=0,worst=0;
    for(let y=0;y<64;y++)for(let x=0;x<64;x++){
      let sum=0;
      const errors=[];
      for(let v=2*y;v<2*y+2;v++)for(let u=2*x;u<2*x+2;u++){
        let sample=0;
        for(let j=4*v;j<4*v+4;j++)for(let i=4*u;i<4*u+4;i++)
          sample+=raw[key][(j*512+i)*stride+k];
        sum+=sample;
        errors.push(fine[key][(v*128+u)*stride+k]-sample/16);
      }
      const block=blockError(errors,base[key][(y*64+x)*stride+k]-sum/64);
      worst=Math.max(worst,block.inherited);
      if(y%16===0 || y%16===15)joints+=block.inherited;
      full+=block.full;
      inherited+=block.inherited;
      detail+=block.detail;
    }
    return {full,inherited,detail,joints,worst};
  });
}

function oakError(first,compare) {
  assert.deepEqual(blockError([2,2,2,2],2),{full:16,inherited:16,detail:0});
  assert.deepEqual(blockError([1,-1,1,-1],0),{full:4,inherited:0,detail:4});
  const count=16,keys=compare?['v1',...Object.keys(layouts)]:['v1'];
  const samples=Object.fromEntries(keys.map(name=>[name,[]]));
  for(let surface=first;surface<first+count;surface++) {
    const room=surface?Math.imul(surface,0x9e3779b1)>>>0:127;
    const recipe={version:1,room,material:'oak',surface};
    const [fine,base]=surfaceTile(recipe,128).levels,raw=reference(recipe);
    samples.v1.push(oakResiduals(raw,fine,base));
    if(compare)for(const [name,args] of Object.entries(layouts)){
      const estimate=sampleBase(recipe,...args);
      samples[name].push(oakResiduals(raw,refineSurface(recipe,estimate),estimate));
    }
  }
  function report(name){
    return channels.map((channel,k)=>{
      const rows=samples[name].map(seed=>seed[k]);
      const sum=field=>rows.reduce((s,row)=>s+row[field],0);
      const losses=field=>rows.filter((row,i)=>row[field]>samples.v1[i][k][field]).length;
      const full=sum('full'),inherited=sum('inherited'),detail=sum('detail');
      const shares=rows.filter(r=>r.full).map(r=>r.inherited/r.full);
      assert.equal(full,inherited+detail);
      const rms=energy=>Math.sqrt(energy/(count*128**2));
      return {channel,count,rms:rms(full),base:rms(inherited),detail:rms(detail),
        share:full?inherited/full:null,
        range:shares.length?[Math.min(...shares),Math.max(...shares)]:null,
        joints:rms(8*sum('joints')),worst:Math.sqrt(Math.max(...rows.map(r=>r.worst))/4),
        losses:[losses('inherited'),losses('full')]};
    });
  }
  return compare?Object.fromEntries(keys.map(name=>[name,report(name)])):report('v1');
}

const repeats=21;
if(process.argv.includes('--oak-sampling')) {
  for(const first of [0,16])console.log(JSON.stringify({first,layouts:oakError(first,true)}));
} else if(process.argv.includes('--oak')) {
  console.log(JSON.stringify(oakError(0,false)));
} else for (const material of ['limestone','oak','enamel']) {
  const recipe={version:1,room:127,material};
  const times={128:[],512:[]}, bytes={};
  const low=surfaceTile(recipe,128).levels[0];
  const high=surfaceTile(recipe,512).levels[0];
  const raw=reference(recipe);
  for(const [key,n] of [['colour',4],['relief',2]])
    assert.equal(deviation(high,low,key,n).max,0);
  for(let i=0; i<repeats; ++i) {
    for(const n of i%2?[512,128]:[128,512]) {
      const t=performance.now();
      const tile=surfaceTile(recipe,n);
      times[n].push(performance.now()-t);
      bytes[n]=tile.levels.reduce((s,l)=>s+l.colour.length+l.relief.length,0);
    }
  }
  const distribution = a => {
    a.sort((x,y)=>x-y);
    return {median:a[repeats>>1],p95:a[Math.ceil(.95*repeats)-1]};
  };
  console.log(JSON.stringify({material,repeats,bytes,ms:{small:distribution(times[128]),
    full:distribution(times[512])},vsFullMax:0,vsRaw:{colour:deviation(raw,low,'colour',4),
    relief:deviation(raw,low,'relief',2)}}));
}
