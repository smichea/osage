// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {rank} from './inverse.mjs';
import {checkMaskSize,normalizeMask} from './observation.mjs';

/** Project a set of tapered axes in an orthographic view, preserving
 * aspect ratio. Depth order is useful for drawing but irrelevant to masks. */
export function project(segments,yaw,size) {
  if(!Number.isFinite(yaw)||!Number.isFinite(size)||size<=8)throw new RangeError('Invalid projection');
  let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
  const c=Math.cos(yaw),s=Math.sin(yaw);
  const projected=segments.map(pair=>pair.map(([x,y,z,r])=>{
    const u=x*c+z*s;
    x0=Math.min(x0,u-r); x1=Math.max(x1,u+r);
    y0=Math.min(y0,-y-r); y1=Math.max(y1,-y+r);
    return [u,-y,z*c-x*s,r];
  }));
  const scale=(size-8)/Math.max(x1-x0,y1-y0);
  if(!Number.isFinite(scale)||scale<=0)throw new RangeError('Empty or invalid extent');
  for(const pair of projected)for(const p of pair) {
    p[0]=((p[0]-x0)-(x1-x0)/2)*scale+size/2;
    p[1]=((p[1]-y0)-(y1-y0)/2)*scale+size/2;
    p[3]*=scale;
    if(!p.every(Number.isFinite)||p[3]<0)throw new RangeError('Invalid segment');
  }
  return projected;
}

/** Approximate the silhouette with discs sampled along each axis.
 * Keep a one-pixel minimum for thin structures at the matching resolution. */
export function silhouette(segments,yaw,size=96) {
  checkMaskSize(size);
  const mask=new Uint8Array(size*size);
  for(const [[x,y,,r],[u,v,,s]] of project(segments,yaw,size)){
    const count=Math.max(1,Math.ceil(2*Math.hypot(u-x,v-y)));
    for(let i=0;i<=count;i++) {
      const t=i/count, cx=x+(u-x)*t, cy=y+(v-y)*t, radius=Math.max(.71,r+(s-r)*t);
      for(let j=Math.max(0,Math.floor(cy-radius));j<Math.min(size,cy+radius);j++) {
        const half=Math.sqrt(Math.max(0,radius*radius-(cy-j-.5)**2));
        if(!half)continue;
        const lo=Math.max(0,Math.ceil(cx-half-.5));
        const hi=Math.min(size,Math.floor(cx+half-.5)+1);
        mask.fill(1,j*size+lo,j*size+hi);
      }
    }
  }
  return normalizeMask(mask,size,size,size);
}

export function combinations(program) {
  return program.parameters.reduce((rows,{key,values})=>
    rows.flatMap(row=>values.map(v=>({...row,[key]:v}))),[{}]);
}

function scorer(size) {
  let last, geometry;
  return (candidate,yaw)=>{
    if(last!==candidate){
      const {program,dna,seed,event}=candidate;
      geometry=program.segments(dna,seed,event);
      last=candidate;
    }
    return silhouette(geometry,yaw,size);
  };
}

/** Each reference gets its own best seed under the same parameters.
 * A specimen with two views still has exactly one vote. No event is
 * admitted during calibration. Report the profile samples tried. */
export async function calibrate(programs, observations, {size=96,signal,onProgress}={}) {
  if(!observations.length || !programs.length) throw new RangeError('Missing reference or program');
  const trials=[];
  for(const program of programs)for(const dna of combinations(program)) {
    const event=program.events[0];
    const group={program,dna,best:[]};
    for(const seed of program.seeds)trials.push({program,dna,seed,event,group});
  }
  const render=scorer(size);
  const results=await rank(observations,trials,render,{signal,onProgress});
  const groups=new Set();
  for(const {candidate:{seed,group},scores} of results){
    groups.add(group);
    scores.forEach((score,i)=>{
      const current=group.best[i];
      if(!current||score>current.score)group.best[i]={score,seed,seeds:[seed]};
      else if(score===current.score)current.seeds.push(seed);
    });
  }
  return [...groups].map(({program,dna,best})=>({program,dna,best,
    score:best.reduce((sum,b)=>sum+b.score,0)/best.length})).sort((a,b)=>b.score-a.score);
}

/** Fix the shared program and search only its private choices. */
export function identify(program,dna,observation,{size=96,signal,onProgress,events=program.events}={}) {
  const trials=program.seeds.flatMap(seed=>events.map(event=>({program,dna,seed,event})));
  return rank([observation],trials,scorer(size),{signal,onProgress});
}
