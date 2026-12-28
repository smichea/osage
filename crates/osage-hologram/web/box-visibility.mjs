// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Axis-aligned boxes in metres, [minX,minY,minZ,maxX,maxY,maxZ].
// Keep the disk samples in world axes across adjacent charts.
const angle = Math.PI*(3-Math.sqrt(5));
const epsilon = .00001;

function unit(v) {
  const size = Math.hypot(...v);
  if (!Number.isFinite(size) || size<1e-10) throw new RangeError('Invalid direction');
  return v.map(x=>x/size);
}

function cross(a,b) {
  return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
}

export function hemisphereSamples(face, count) {
  const n = face>>1;
  return Array.from({length:count},(_,i)=>{
    const q=(i+.5)/count, r=Math.sqrt(q), d=[0,0,0];
    d[n]=(face%2 ? -1 : 1)*Math.sqrt(1-q);
    d[(n+1)%3]=r*Math.cos(i*angle);
    d[(n+2)%3]=r*Math.sin(i*angle);
    return d;
  });
}

export function sunSamples(direction, count, halfAngle, paired=true) {
  const n=unit(direction), axis=Math.abs(n[1])<.9 ? [0,1,0] : [1,0,0];
  const a=unit(cross(n,axis)), b=cross(n,a);
  if (!halfAngle || count===1) return [n];
  // Give opposite points equal weight on each annulus. Retain the
  // full spiral for odd counts and for the comparison control.
  const pairs=paired && count%2===0;
  return Array.from({length:count},(_,i)=>{
    const j=pairs?i>>1:i, theta=pairs?angle*j/2:angle*j;
    const q=pairs?(2*j+1)/count:(j+.5)/count;
    const r=Math.tan(halfAngle)*Math.sqrt(q)*(pairs && i%2 ? -1 : 1);
    return unit(n.map((x,k)=>x+r*(a[k]*Math.cos(theta)+b[k]*Math.sin(theta))));
  });
}

// +X, -X, +Y, -Y, +Z, -Z. A face on the outside of all boxes
// has constant visibility and only needs a single texel.
function faces(boxes,density) {
  const result=[];
  const extent=[0,1,2].map(n=>[
    Math.min(...boxes.map(b=>b[n])),Math.max(...boxes.map(b=>b[n+3])),
  ]);
  for (const [index,b] of boxes.entries()) {
    for (let face=0; face<6; face++) {
      const n=face>>1, sign=face%2 ? -1 : 1;
      const plane=b[n+(sign>0 ? 3 : 0)];
      let u=(n+1)%3, v=(n+2)%3;
      if (b[u+3]-b[u]<b[v+3]-b[v]) [u,v]=[v,u];
      const outside=plane===extent[n][sign>0 ? 1 : 0];
      const du=b[u+3]-b[u], dv=b[v+3]-b[v];
      const w=outside ? 1 : Math.ceil(du*density), h=outside ? 1 : Math.ceil(dv*density);
      result.push({index,face,n,sign,plane,u,v,w,h});
    }
  }
  return result;
}

// Pack descending rows, including a one-texel duplicate border.
function pack(charts,maxBytes) {
  const order=[...charts].sort((a,b)=>b.h-a.h || b.w-a.w);
  const min=Math.max(...order.map(c=>c.w+2));
  let best;
  for(let width=min;width<=4096;width+=64) {
    let x=0,y=0,height=0;
    for(const c of order) {
      if(x+c.w+2>width){y=height;x=0;}
      height=Math.max(height,y+c.h+2);
      x+=c.w+2;
    }
    const bytes=2*width*height;
    if(height<=4096 && bytes<=maxBytes && (!best || bytes<best.bytes)) best={width,height,bytes};
  }
  if(!best)throw new RangeError('Box visibility atlas exceeds budget');
  let x=0,y=0,height=0;
  for(const c of order) {
    if(x+c.w+2>best.width){y=height;x=0;}
    c.x=x+1;
    c.y=y+1;
    height=Math.max(height,y+c.h+2);
    x+=c.w+2;
  }
  return best;
}

// Coordinates in a chart put integer texel centres at 0,1,...,width-1.
// Keep the normal coordinate in metres to clip against a finite ray.
function blockers(boxes,c) {
  const {index,n,sign,plane,u,v,w,h}=c, b=boxes[index];
  const sx=w/(b[u+3]-b[u]), sy=h/(b[v+3]-b[v]);
  const list=[];
  for(const other of boxes) {
    const z1=sign*(other[n+(sign>0?3:0)]-plane);
    if(z1<=0)continue;
    const z0=Math.max(0,sign*(other[n+(sign>0?0:3)]-plane));
    const lo=(other[u]-b[u])*sx-.5, hi=(other[u+3]-b[u])*sx-.5;
    const bottom=(other[v]-b[v])*sy-.5, top=(other[v+3]-b[v])*sy-.5;
    const distance=Math.hypot(z0,Math.max(0,other[u]-b[u+3],b[u]-other[u+3]),
      Math.max(0,other[v]-b[v+3],b[v]-other[v+3]));
    list.push({z0,z1,lo,hi,bottom,top,distance});
  }
  return {list,sx,sy};
}

// Intersect the extruded rectangle with one chart row. Every height
// in the surviving interval contributes to a single continuous span.
function project(mask,w,h,box,dx,dy,dz,reach) {
  const {z0,z1,lo,hi,bottom,top}=box;
  const start=Math.max(epsilon*dz,z0), end=Math.min(reach*dz,z1);
  if(start>end)return;
  const first=Math.max(0,Math.ceil(bottom-Math.max(dy*start,dy*end)));
  const last=Math.min(h-1,Math.floor(top-Math.min(dy*start,dy*end)));
  if(first>last || hi<Math.min(dx*start,dx*end) || lo-Math.max(dx*start,dx*end)>w-1)return;
  const a=dy>0 ? bottom : top, b=dy>0 ? top : bottom;
  for(let y=first;y<=last;y++) {
    const near=dy ? Math.max(start,(a-y)/dy) : start;
    const far=dy ? Math.min(end,(b-y)/dy) : end;
    const left=Math.max(0,Math.ceil(lo-Math.max(dx*near,dx*far)));
    const right=Math.min(w-1,Math.floor(hi-Math.min(dx*near,dx*far)));
    if(left<=right)mask.fill(1,y*w+left,y*w+right+1);
  }
}

function visibility(c,occluders,directions,reach,mask,count) {
  const {n,sign,u,v,w,h}=c, {list,sx,sy}=occluders;
  const size=w*h;
  count.fill(0,0,size);
  const candidates=list.filter(b=>b.distance<=reach);
  let forward=0;
  for(const d of directions) {
    const dz=d[n]*sign;
    if(dz<=0)continue;
    forward++;
    if(!candidates.length)continue;
    mask.fill(0,0,size);
    const dx=d[u]*sx/dz, dy=d[v]*sy/dz;
    for(const b of candidates)project(mask,w,h,b,dx,dy,dz,reach);
    for(let i=0;i<size;i++)count[i]+=mask[i];
  }
  for(let i=0;i<size;i++)count[i]=Math.round(255*(forward-count[i])/directions.length);
}

// Buried texels have no visible receiver. Extend exposed values into
// their first ring so bilinear filtering does not invent a black seam.
function store(pixels,width,c,list,mask,count,channel) {
  const {w,h}=c;
  mask.fill(0,0,w*h);
  for(const b of list) {
    if(b.z0>epsilon || b.z1<=epsilon)continue;
    const left=Math.max(0,Math.ceil(b.lo)), right=Math.min(w-1,Math.floor(b.hi));
    if(left>right)continue;
    for(let y=Math.max(0,Math.ceil(b.bottom));y<=Math.min(h-1,b.top);y++)
      mask.fill(1,y*w+left,y*w+right+1);
  }
  for(let y=-1;y<=h;y++) {
    for(let x=-1;x<=w;x++) {
      const u=Math.max(0,Math.min(x,w-1)), v=Math.max(0,Math.min(y,h-1));
      const i=v*w+u;
      let value=count[i];
      if(mask[i]) {
        let n=0,sum=0;
        if(u && !mask[i-1]){sum+=count[i-1];n++;}
        if(u<w-1 && !mask[i+1]){sum+=count[i+1];n++;}
        if(v && !mask[i-w]){sum+=count[i-w];n++;}
        if(v<h-1 && !mask[i+w]){sum+=count[i+w];n++;}
        // A bilinear footprint at a concave corner can reach a buried
        // diagonal without reaching any of its four axial neighbours.
        if(!n) {
          if(u && v && !mask[i-w-1]){sum+=count[i-w-1];n++;}
          if(u<w-1 && v && !mask[i-w+1]){sum+=count[i-w+1];n++;}
          if(u && v<h-1 && !mask[i+w-1]){sum+=count[i+w-1];n++;}
          if(u<w-1 && v<h-1 && !mask[i+w+1]){sum+=count[i+w+1];n++;}
        }
        if(n)value=Math.round(sum/n);
      }
      pixels[2*((c.y+y)*width+c.x+x)+channel]=value;
    }
  }
}

/** Linear RG8. R is local cosine-weighted openness and G visibility
 * over a disk around the chosen directional light. No light colours
 * or surface parameters are baked. The caller owns the byte limit. */
export function boxVisibility({
  boxes,sun,density=20,ambient=32,direct=16,radius=.65,halfAngle=.018,pairedSun=true,maxBytes=1024*1024,
}) {
  if(!Array.isArray(boxes) || !boxes.length || boxes.length>512 ||
      !boxes.every(b=>Array.isArray(b) && b.length===6 && b.every(Number.isFinite) &&
        [0,1,2].every(k=>b[k+3]-b[k]>epsilon && b[k+3]-b[k]<=1000)) ||
      !Array.isArray(sun) || sun.length!==3 || !sun.every(Number.isFinite))
    throw new TypeError('Expected finite box bounds and sun direction');
  if(![ambient,direct].every(n=>Number.isSafeInteger(n) && n>=1 && n<=512) ||
      !(density>0 && density<=512 && radius>0 && radius<=1000 && halfAngle>=0 && halfAngle<1) ||
      ![density,radius,halfAngle].every(Number.isFinite) || typeof pairedSun!=='boolean' ||
      !Number.isSafeInteger(maxBytes) || maxBytes<1 || maxBytes>32*1024*1024)
    throw new RangeError('Invalid box visibility budget');
  const normal=unit(sun);
  const hemisphere=Array.from({length:6},(_,face)=>hemisphereSamples(face,ambient));
  const disk=sunSamples(normal,direct,halfAngle,pairedSun);
  const charts=faces(boxes,density), {width,height,bytes}=pack(charts,maxBytes);
  const area=Math.max(...charts.map(c=>c.w*c.h));
  const pixels=new Uint8Array(bytes), mask=new Uint8Array(area), count=new Uint16Array(area);
  for(const c of charts) {
    const occluders=blockers(boxes,c);
    visibility(c,occluders,hemisphere[c.face],radius,mask,count);
    store(pixels,width,c,occluders.list,mask,count,0);
    visibility(c,occluders,disk,Infinity,mask,count);
    store(pixels,width,c,occluders.list,mask,count,1);
  }
  return {width,height,pixels,charts,sun:normal};
}
