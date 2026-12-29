// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {Vector3} from 'three';

// Approximate directional exposure at blade insertions. Integrate
// density toward the light through a small grid in light space.
// Normalize total density across the currently retained blade slots.
// Only tints change. The input must be a fresh, unshaded geometry.
export function canopyLight(group, yaw, sun, n = 20) {
  if (!Number.isInteger(n) || n<4 || n>48 || !Number.isFinite(yaw) ||
      !sun?.isVector3 || !Number.isFinite(sun.lengthSq()) || !sun.lengthSq())
    throw new RangeError('Invalid canopy light');
  const organs = group.children.filter(m=>m.isInstancedMesh && m.instanceColor && m.count);
  const total = organs.reduce((s,m)=>s+m.count,0);
  if (!total) return {total:0};
  const up = new Vector3(0,1,0);
  const light = sun.clone().normalize().applyAxisAngle(up,-yaw);
  const right = new Vector3().crossVectors(Math.abs(light.y)>.99 ? new Vector3(0,0,1) : up,light).normalize();
  const vertical = new Vector3().crossVectors(light,right);
  const pos = new Vector3(), v = new Vector3();
  const lo = new Vector3(Infinity,Infinity,Infinity), hi = lo.clone().negate();
  const samples = new Float32Array(3*total);
  let index = 0;
  for (const m of organs) for (let i=0; i<m.count; i++) {
    pos.fromArray(m.instanceMatrix.array,16*i+12);
    v.set(pos.dot(right),pos.dot(vertical),pos.dot(light));
    lo.min(v);
    hi.max(v);
    v.toArray(samples,3*index++);
  }
  const span = hi.clone().sub(lo).max(new Vector3(.001,.001,.001));
  const grid = new Float32Array(n**3), weights = [0.25,0.5,0.25];
  const mass = n*n/total;
  const cell = x=>Math.max(0, Math.min(n-3,x*(n-3)));
  function point(i) {
    v.fromArray(samples,i*3).sub(lo).divide(span);
    v.set(cell(v.x)+1,cell(v.y)+1,cell(v.z)+1);
  }
  for (let i=0;i<total;i++) {
    point(i);
    const k = Math.round(v.x) + n*(Math.round(v.y)+n*Math.round(v.z));
    for (let y=-1;y<=1;y++) for (let x=-1;x<=1;x++)
      grid[k+x+n*y] += mass * weights[x+1]*weights[y+1];
  }
  for (let j=0;j<n*n;j++) {
    let depth=0;
    for (let z=n-1;z>=0;z--) {
      const k=z*n*n+j, layer=grid[k];
      grid[k]=depth+.5*layer;
      depth+=layer;
    }
  }
  const blend=(a,b,t)=>a+(b-a)*t;
  function slice(k,x,y) {
    return blend(blend(grid[k],grid[k+1],x),blend(grid[k+n],grid[k+n+1],x),y);
  }
  let minimum=Infinity, maximum=0, sum=0;
  index = 0;
  for (const m of organs) {
    const tint = m.instanceColor;
    for (let j=0;j<m.count;j++) {
      point(index++);
      const a=Math.floor(v.x), b=Math.floor(v.y), c=Math.floor(v.z);
      const k=a+n*(b+n*c), x=v.x-a, y=v.y-b;
      const depth = blend(slice(k,x,y),slice(k+n*n,x,y),v.z-c);
      const exposure = Math.exp(-1.65*depth);
      const factor = m.name==='flowers' ? .74+.36*exposure : .45+.80*exposure;
      minimum=Math.min(minimum,factor);
      maximum=Math.max(maximum,factor);
      sum+=factor;
      for (let channel=0;channel<3;channel++) tint.array[3*j+channel]*=factor;
    }
    tint.needsUpdate=true;
  }
  return {total,minimum,maximum,mean:sum/total};
}
