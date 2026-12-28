// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {Box3, Ray, Vector3} from 'three';
import {skyVisibility} from '../../../../crates/osage-hologram/web/sky-visibility.mjs';

// Independent world-space ray queries. A box can reject a whole group
// of faces, but only a real, two-sided triangle hit can block a ray.
function obstacles(points) {
  const groups=[];
  for(let i=0;i<points.length;i+=9){
    if(i%(9*12)===0)groups.push({box:new Box3(),faces:[]});
    const group=groups.at(-1),face=[];
    for(const j of [i,i+3,i+6]){
      const p=new Vector3().fromArray(points,j);
      group.box.expandByPoint(p);
      face.push(p);
    }
    group.faces.push(face);
  }
  return groups;
}

const hit=new Vector3();
function blocked(ray,groups){
  for(const {box,faces} of groups){
    if(!ray.intersectsBox(box))continue;
    for(const [a,b,c] of faces){
      if(ray.intersectTriangle(a,b,c,false,hit))return true;
    }
  }
  return false;
}

function visibility(p,groups){
  const n=64;
  const ray=new Ray(p,new Vector3());
  let visible=0;
  // Polar stratification independent of the bake's spiral and local frame.
  for(let j=0;j<n;j++){
    const r=Math.sqrt((j+.5)/n),y=Math.sqrt(1-r*r);
    for(let i=0;i<n;i++){
      const phi=2*Math.PI*(i+.5+(j*.61803398875)%1)/n;
      ray.direction.set(r*Math.cos(phi),y,r*Math.sin(phi));
      if(!blocked(ray,groups))visible++;
    }
  }
  return visible/(n*n);
}

function sample({u,v,columns,rows,pixels},p){
  const coord=(axis,n)=>Math.max(0,Math.min(n-1,(p.x*axis[0]+p.z*axis[1]+axis[2])*n-.5));
  const x=coord(u,columns),z=coord(v,rows),i=Math.floor(x),j=Math.floor(z);
  const a=Math.min(i+1,columns-1),b=Math.min(j+1,rows-1);
  const row=k=>pixels[k*columns+i]*(1-(x-i))+pixels[k*columns+a]*(x-i);
  return (row(j)*(1-(z-j))+row(b)*(z-j))/255;
}

function stats(errors){
  const sorted=errors.map(Math.abs).sort((a,b)=>a-b);
  return {mean:sorted.reduce((a,b)=>a+b)/sorted.length,
          p95:sorted[Math.ceil(.95*sorted.length)-1],max:sorted.at(-1)};
}

export function compareSky({receivers,blockers,axis},canopy,tiers){
  const [dx,dz]=axis,road=obstacles(receivers),all=obstacles(blockers);
  const along=[],across=[];
  for(let i=0;i<receivers.length;i+=3){
    along.push(receivers[i]*dx+receivers[i+2]*dz);
    across.push(receivers[i]*dz-receivers[i+2]*dx);
  }
  const start=Math.min(...along),middle=(Math.min(...across)+Math.max(...across))/2;
  const probes=[];
  function probe(s,t,group){
    const p=new Vector3((start+s)*dx+(middle+t)*dz,20,(start+s)*dz-(middle+t)*dx);
    const ray=new Ray(p,new Vector3(0,-1,0));
    let height=-Infinity;
    for(const {faces} of road)for(const [a,b,c] of faces){
      if(ray.intersectTriangle(a,b,c,true,hit))height=Math.max(height,hit.y);
    }
    assert(Number.isFinite(height));
    p.y=height+.0001;
    probes.push({s,t,group,p,reference:visibility(p,all)});
  }
  for(const s of [.8,8,42,90,163,180,200,234,254,259.5]){
    for(const t of [-11.4,-5.7,-2,0,2,5.7,11.4])probe(s,t,'span');
  }
  // 4 to 114 cm from either side of the measured 32 cm posts.
  function post(s,group){
    for(const side of [-1,1]){
      for(const offset of [-1.3,-.48,-.2,.2,.48,1.3])probe(s,side*(3.1+offset),group);
      for(const offset of [-.65,-.255,-.215,.215,.255,.65])probe(s+offset,side*3.1,group);
    }
  }
  for(const s of [5.025,18.192,31.359,44.526])post(s,'post');
  for(const s of [70.8616,103.7796,136.6976,156.4485])post(s,'extra');
  function report(f){
    const errors=probes.map(q=>f(q.p)-q.reference);
    const group=name=>stats(errors.filter((_,i)=>probes[i].group===name));
    return {all:stats(errors),span:group('span'),post:group('post'),extra:group('extra')};
  }
  const results={unoccluded:report(()=>1)};
  for(const [name,budget] of Object.entries(tiers)){
    const begin=performance.now();
    const field=skyVisibility({receivers,axis,blockers:name==='overhead'?canopy:blockers,...budget});
    const ms=performance.now()-begin;
    results[name]={...report(p=>sample(field,p)),ms};
    for(const q of probes)q[name]=sample(field,q.p);
  }
  return {probes,results};
}
