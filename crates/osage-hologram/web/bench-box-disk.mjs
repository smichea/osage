// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Test angular coverage independently of the shadow atlas storage.
// Input the light and full room records from the surface oracle.
import {readFile} from 'node:fs/promises';
import {boxVisibility} from './box-visibility.mjs';
import {samplePoint,exposed,rayVisibility,byte} from './box-reference.mjs';

const angle=Math.PI*(3-Math.sqrt(5));
function spiral(n) {
  return Array.from({length:n},(_,i)=>{
    const r=Math.sqrt((i+.5)/n);
    return [r*Math.cos(angle*i),r*Math.sin(angle*i)];
  });
}
function paired(n) {
  return Array.from({length:n/2},(_,i)=>{
    const r=Math.sqrt((i+.5)/(n/2));
    const x=r*Math.cos(angle*i/2),y=r*Math.sin(angle*i/2);
    return [[x,y],[-x,-y]];
  }).flat();
}
function concentric(n) {
  // Centre a base-two Hammersley set in the elementary intervals.
  return Array.from({length:n},(_,i)=>{
    let b=.5/n;
    for(let j=i,w=.5;j;j>>=1,w/=2)if(j&1)b+=w;
    const x=2*(i+.5)/n-1,y=2*b-1;
    const r=Math.abs(x)>Math.abs(y)?x:y;
    const theta=Math.PI*.25*(r===x ? y/x : 2-x/y);
    return [r*Math.cos(theta),r*Math.sin(theta)];
  });
}

function distribution(errors) {
  errors.sort((a,b)=>a-b);
  return {mean:errors.reduce((a,b)=>a+b)/errors.length,
    p95:errors[Math.ceil(.95*errors.length)-1],max:errors.at(-1)};
}

function segments(points) {
  const errors=[];
  for(let i=0;i<180;i++) {
    const a=i*Math.PI/180;
    const p=points.map(([x,y])=>x*Math.cos(a)+y*Math.sin(a));
    for(let j=-100;j<=100;j++) {
      const t=j/100,exact=(Math.acos(t)-t*Math.sqrt(1-t*t))/Math.PI;
      const shadow=p.filter(value=>value>=t).length/p.length;
      errors.push(Math.abs(255*(shadow-exact)));
    }
  }
  return distribution(errors);
}

function directions({sun,halfAngle},points) {
  const unit=v=>v.map(x=>x/Math.hypot(...v));
  const [x,y,z]=unit(sun),[a,,b]=unit([-z,0,x]);
  const radius=Math.tan(halfAngle);
  return points.map(([u,v])=>unit([x+radius*(a*u+y*b*v),y+radius*(z*a-x*b)*v,
    z+radius*(b*u-y*a*v)]));
}

for(const file of process.argv.slice(2)) {
  const {input}=JSON.parse(await readFile(file,'utf8')).records.pool.lighting;
  // Freeze candidate positions using the original 16 or 32-ray mask.
  const n=input.density===28?16:32;
  const field=boxVisibility({...input,direct:n,pairedSun:false});
  const candidates=[],probes=[],reference=directions(input,spiral(2048));
  for(const c of field.charts)for(let y=0;y<c.h;y++)for(let x=0;x<c.w;x++) {
    const v=byte(field,c,x,y,1);
    if((v!==0 && v!==255) || (x && byte(field,c,x-1,y,1)!==v) ||
        (y && byte(field,c,x,y-1,1)!==v))candidates.push([c,x,y]);
  }
  const count=Math.min(512,candidates.length);
  for(let i=0;i<count;i++) {
    const [c,x,y]=candidates[Math.floor((i+.5)*candidates.length/count)];
    const p=samplePoint(input.boxes,c,x,y);
    if(exposed(input.boxes,c,p))probes.push([c,p,rayVisibility(input.boxes,c,p,reference,Infinity)]);
  }
  for(const [name,points] of [['spiral',spiral(n)],['paired',paired(n)],
    ['concentric',concentric(n)],['more',spiral(n*2)],['pairedMore',paired(n*2)]]) {
    const rays=directions(input,points);
    const errors=probes.map(([c,p,exact])=>
      Math.abs(Math.round(rayVisibility(input.boxes,c,p,rays,Infinity))-exact));
    console.log(JSON.stringify({name,density:input.density,rays:rays.length,
      segments:segments(points),samples:probes.length,room:distribution(errors)}));
  }
}
