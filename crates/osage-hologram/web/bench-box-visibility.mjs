// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {boxVisibility,hemisphereSamples,sunSamples} from './box-visibility.mjs';
import {byte,exposed,rayVisibility,samplePoint} from './box-reference.mjs';

const distribution=values=>{
  const a=values.slice().sort((x,y)=>x-y);
  return {mean:a.reduce((s,n)=>s+n,0)/a.length,median:a[a.length>>1],
    p95:a[Math.ceil(.95*a.length)-1],max:a.at(-1)};
};
function directions(input,high) {
  return {sky:Array.from({length:6},(_,f)=>hemisphereSamples(f,high?2048:input.ambient)),
    sun:sunSamples(input.sun,high?512:input.direct,input.halfAngle,high?false:input.pairedSun)};
}

// The slab path skips hidden receiver samples and reuses the supplied
// chart layout. Time the entire production bake, including its padding.
function trace(input,charts,rays) {
  const values=[];
  for(const c of charts)for(let y=0;y<c.h;y++)for(let x=0;x<c.w;x++) {
    const p=samplePoint(input.boxes,c,x,y);
    if(!exposed(input.boxes,c,p))continue;
    values.push(Math.round(rayVisibility(input.boxes,c,p,rays.sky[c.face],input.radius)),
      Math.round(rayVisibility(input.boxes,c,p,rays.sun,Infinity)));
  }
  return values;
}

function compare(input) {
  const initial=boxVisibility(input), rays=directions(input,false);
  const values=trace(input,initial.charts,rays);
  let i=0;
  for(const c of initial.charts)for(let y=0;y<c.h;y++)for(let x=0;x<c.w;x++){
    if(!exposed(input.boxes,c,samplePoint(input.boxes,c,x,y)))continue;
    for(const k of [0,1]) {
      const expected=values[i++],actual=byte(initial,c,x,y,k);
      assert.equal(actual,expected,'box '+c.index+' face '+c.face+' '+[x,y,k,expected,actual]);
    }
  }
  assert.equal(values.length,i);
  const times=[[],[]],runs=[()=>boxVisibility(input),()=>trace(input,initial.charts,rays)];
  for(let trial=0;trial<9;trial++)for(const j of trial%2?[1,0]:[0,1]) {
    const t=performance.now();
    const result=runs[j]();
    times[j].push(performance.now()-t);
    assert(result);
  }
  return {compared:i,projectionMs:distribution(times[0]),slabsMs:distribution(times[1])};
}

function accuracy(input,field) {
  const rays=directions(input,true), coarse=directions(input,false);
  const errors=[[],[]], edge=[], candidates=[];
  let interior=0;
  // Sample the centre and two off-centre texels of every nonconstant
  // patch. Keep exposed receivers, including completely open samples.
  for(const c of field.charts) {
    if(c.w*c.h<=1)continue;
    for(let y=0;y<c.h;y++)for(let x=0;x<c.w;x++){
      const value=byte(field,c,x,y,1);
      if((value!==0 && value!==255) ||
        (x && byte(field,c,x-1,y,1)!==value) || (y && byte(field,c,x,y-1,1)!==value))
        candidates.push([c,x,y]);
    }
    for(const [s,t] of [[.5,.5],[.21,.71],[.79,.29]]) {
      const x=Math.floor(s*c.w),y=Math.floor(t*c.h);
      const p=samplePoint(input.boxes,c,x,y);
      if(!exposed(input.boxes,c,p)){interior++;continue;}
      for(const k of [0,1]) {
        const reach=k?Infinity:input.radius;
        const actual=byte(field,c,x,y,k);
        const same=rayVisibility(input.boxes,c,p,k?coarse.sun:coarse.sky[c.face],reach);
        assert.equal(actual,Math.round(same),'box '+c.index+' face '+c.face+' '+[x,y,k,same,actual]);
        const reference=rayVisibility(input.boxes,c,p,k?rays.sun:rays.sky[c.face],reach);
        errors[k].push(Math.abs(reference-actual));
      }
    }
  }
  // Stratify the moving edge separately. Most positions in the room
  // receive either every sun ray or none, even with very few samples.
  const n=Math.min(512,candidates.length);
  for(let i=0;i<n;i++) {
    const [c,x,y]=candidates[Math.floor((i+.5)*candidates.length/n)];
    const point=samplePoint(input.boxes,c,x,y);
    if(!exposed(input.boxes,c,point))continue;
    const actual=byte(field,c,x,y,1);
    assert.equal(actual,Math.round(rayVisibility(input.boxes,c,point,coarse.sun,Infinity)));
    edge.push(Math.abs(actual-rayVisibility(input.boxes,c,point,rays.sun,Infinity)));
  }
  assert(edge.length>100);
  return {exposed:errors[0].length,interior,ambient:distribution(errors[0]),direct:distribution(errors[1]),
    edgeSamples:edge.length,edge:distribution(edge)};
}

for(const file of process.argv.slice(2)) {
  const {input,hash}=JSON.parse(await readFile(file,'utf8')).records.pool.lighting;
  const field=boxVisibility(input);
  assert.equal(createHash('sha256').update(field.pixels).digest('hex'),hash);
  console.log(JSON.stringify({file,density:input.density,hash,atlasBytes:field.pixels.length,
    scratchBytes:3*Math.max(...field.charts.map(c=>c.w*c.h)),
    accuracy:accuracy(input,field),subset:compare({...input,boxes:input.boxes.slice(1,8)})}));
}
