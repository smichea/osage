// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {foliageLayout} from './foliage-layout.mjs';

function rasterize(ids,x,y,z,colors,depth,rgb,n){
  depth.fill(-Infinity);
  rgb.fill(0);
  for(let j=0;j<ids.length;j+=3){
    const a=ids[j],b=ids[j+1],d=ids[j+2];
    const ax=x[a],ay=y[a],az=z[a];
    const bx=x[b]-ax,by=y[b]-ay,cx=x[d]-ax,cy=y[d]-ay;
    const bz=z[b],cz=z[d];
    const det=bx*cy-cx*by;
    if(Math.abs(det)<1e-8)continue;
    // Clip the loop bounds even if supplied extents miss some vertices.
    const lo=Math.max(0,Math.ceil(Math.min(x[a],x[b],x[d])));
    const hi=Math.min(n-1,Math.floor(Math.max(x[a],x[b],x[d])));
    const bottom=Math.max(0,Math.ceil(Math.min(y[a],y[b],y[d])));
    const top=Math.min(n-1,Math.floor(Math.max(y[a],y[b],y[d])));
    for(let v=bottom;v<=top;v++){
      const mx=(v-ay)*cx,hx=(v-ay)*bx;
      for(let u=lo;u<=hi;u++){
        const m=((u-ax)*cy-mx)/det;
        const h=(hx-(u-ax)*by)/det;
        let w=1-m-h;
        if(m<0 || h<0 || w < -Number.EPSILON)continue;
        // Two rounded quotients can put the shared edge just outside
        // both triangles. Only re-evaluate the uncertain sign. The
        // tolerance selects the calculation, never the coverage.
        if(w<=Number.EPSILON){
          const edge=(x[b]-u)*(y[d]-v)-(y[b]-v)*(x[d]-u);
          w=edge/det;
          if(w<0)continue;
        }
        const t=v*n+u,value=w*az+m*bz+h*cz;
        if(value<=depth[t])continue;
        depth[t]=value;
        for(let l=0;l<3;l++)rgb[3*t+l]=w*colors[3*a+l]+m*colors[3*b+l]+h*colors[3*d+l];
      }
    }
  }
}

function downsample(k,depth,rgb,rgba,size){
  const n=2*size;
  for(let v=0;v<size;v++)for(let u=0;u<size;u++){
    const i=2*(v*n+u),o=4*((k*size+v)*size+u);
    const covered=(depth[i]>-Infinity)+(depth[i+1]>-Infinity)+
      (depth[i+n]>-Infinity)+(depth[i+n+1]>-Infinity);
    if(!covered)continue;
    rgba[o+3]=Math.round(255/4*covered);
    for(let l=0;l<3;l++){
      const j=i*3+l;
      rgba[o+l]=Math.min(255,Math.round(255/4*(rgb[j]+rgb[j+3]+rgb[j+3*n]+rgb[j+3*n+3])));
    }
  }
}

// Rasterise an indexed model once per orientation. Pixel centres lie
// on integer coordinates, so the first sample is half a pixel inside.
export function crossedAtlas({positions,colors,ids,minY,maxY}){
  if(!(maxY>minY && Number.isFinite(maxY-minY)))throw new RangeError('Invalid vertical span');
  const size=256,n=size*2;
  const count=positions.length/3;
  const rgba=new Uint8Array(3*size*size*4);
  const x=new Float32Array(count),y=new Float32Array(count),z=new Float32Array(count);
  const depth=new Float32Array(n*n),rgb=new Float32Array(n*n*3);
  const views=[];
  for(let k=0;k<3;k++){
    const c=Math.cos(k*Math.PI/3),s=Math.sin(k*Math.PI/3);
    let left=Infinity,right=-Infinity;
    for(let i=0;i<count;i++){
      x[i]=positions[3*i]*c-positions[3*i+2]*s;
      z[i]=positions[3*i]*s+positions[3*i+2]*c;
      left=Math.min(left,x[i]);
      right=Math.max(right,x[i]);
    }
    const dx=(right-left)/(n-8),dy=(maxY-minY)/(n-8);
    left-=4*dx;
    const bottom=minY-4*dy;
    views.push({c,s,left,bottom,width:n*dx,height:n*dy});
    for(let i=0;i<count;i++){
      x[i]=(x[i]-left)/dx-.5;
      y[i]=(positions[3*i+1]-bottom)/dy-.5;
    }
    rasterize(ids,x,y,z,colors,depth,rgb,n);
    downsample(k,depth,rgb,rgba,size);
  }
  return {rgba,views,size};
}

// Horizontal orthographic projections for an upright mesh. The foot
// is on the local Y axis. Preserve a leaning centre line in 3D so a
// rotating image need only represent the residual horizontal spread.
export function directionalAtlas({positions,colors,ids},fit=true,options){
  const {size,layers,filter,grid:n,baseBytes}=foliageLayout(options);
  if(!(positions instanceof Float32Array || positions instanceof Float64Array) ||
     !(colors instanceof Float32Array || colors instanceof Float64Array) ||
     !(ids instanceof Uint16Array || ids instanceof Uint32Array) ||
     !positions.length || positions.length%3 || colors.length!==positions.length ||
     !ids.length || ids.length%3 || !positions.every(p=>Number.isFinite(Math.fround(p))) ||
     !colors.every(c=>c>=0 && c<=1) || !ids.every(i=>i<positions.length/3))
    throw new RangeError('Expected finite indexed positions and linear RGB');
  const count=positions.length/3;
  let min=Infinity,max=-Infinity;
  for(let i=1;i<positions.length;i+=3){
    min=Math.min(min,positions[i]);
    max=Math.max(max,positions[i]);
  }
  const span=max-min;
  if(!(span>0 && Number.isFinite(span)))throw new RangeError('Invalid vertical span');
  let dx=0,dz=0,sum=0;
  if(fit){
    for(let i=0;i<positions.length;i+=3){
      const t=(positions[i+1]-min)/span;
      dx+=t*positions[i];
      dz+=t*positions[i+2];
      sum+=t*t;
    }
    dx/=sum;
    dz/=sum;
  }
  // Keep the frame invariant. Two guard texels at 128 become one at 64.
  const pad=n/64;
  const x=new Float32Array(count),y=new Float32Array(count),z=new Float32Array(count);
  let radius=0;
  for(let i=0;i<count;i++){
    const t=(positions[3*i+1]-min)/span;
    radius=Math.max(radius,Math.hypot(positions[3*i]-t*dx,positions[3*i+2]-t*dz));
    y[i]=pad+t*(n-2*pad)-.5;
  }
  const scale=n/(n-2*pad),half=radius*scale;
  const centre=[dx/2,(max+min)/2,dz/2],axis=[dx*scale,span*scale,dz*scale];
  // The consumer stores the dimensions in Float32. A zero width marks
  // the retained geometry and must never be emitted for a card.
  if(!(Math.fround(half)>0 && Math.fround(axis[1])>0) ||
     ![half,...centre,...axis].every(p=>Number.isFinite(Math.fround(p))))
    throw new RangeError('Invalid card dimensions');
  const depth=new Float32Array(n*n),rgb=new Float32Array(n*n*3);
  const rgba=new Uint8Array(baseBytes);
  const fine=filter==='box'?new Uint8Array(4*128*128):null;
  for(let k=0;k<layers;k++){
    const angle=2*Math.PI*k/layers,c=Math.cos(angle),s=Math.sin(angle);
    for(let i=0;i<count;i++){
      const u=positions[3*i],v=positions[3*i+2],t=(positions[3*i+1]-min)/span;
      x[i]=(n-1)/2+((u-t*dx)*c-(v-t*dz)*s)*n/(2*half);
      z[i]=u*s+v*c;
      if(!Number.isFinite(z[i]))throw new RangeError('Invalid projected depth');
    }
    rasterize(ids,x,y,z,colors,depth,rgb,n);
    if(fine){
      // Reuse a single layer. Uncovered samples are transparent black.
      fine.fill(0);
      downsample(0,depth,rgb,fine,128);
      let out=k*size*size*4;
      for(let v=0;v<size;v++)for(let u=0;u<size;u++){
        const start=8*(128*v+u);
        for(let i=start;i<start+4;i++)
          rgba[out++]=(fine[i]+fine[i+4]+fine[i+512]+fine[i+516]+2)>>2;
      }
    }else downsample(k,depth,rgb,rgba,size);
  }
  return {rgba,size,layers,half,centre,axis};
}
