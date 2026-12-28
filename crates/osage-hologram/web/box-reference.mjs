// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Independent ray and slab control for tests and offline measurements.
// The caller supplies sample directions, including rays below the face.
function hit(point,d,box,reach) {
  let a=.00001,b=reach;
  for(let k=0;k<3;k++) {
    if(d[k]===0) {
      if(point[k]<box[k] || point[k]>box[k+3])return false;
    } else {
      const t0=(box[k]-point[k])/d[k],t1=(box[k+3]-point[k])/d[k];
      a=Math.max(a,Math.min(t0,t1));
      b=Math.min(b,Math.max(t0,t1));
      if(a>b)return false;
    }
  }
  return true;
}

export function rayVisibility(boxes,c,point,directions,reach) {
  let open=0;
  ray:for(const d of directions) {
    if(d[c.n]*c.sign<=0)continue;
    for(let i=0;i<boxes.length;i++)
      if(i!==c.index && hit(point,d,boxes[i],reach))continue ray;
    open++;
  }
  return 255*open/directions.length;
}

export function samplePoint(boxes,c,x,y) {
  const b=boxes[c.index], p=[0,0,0];
  p[c.n]=c.plane;
  p[c.u]=b[c.u]+(x+.5)*(b[c.u+3]-b[c.u])/c.w;
  p[c.v]=b[c.v]+(y+.5)*(b[c.v+3]-b[c.v])/c.h;
  return p;
}

export function exposed(boxes,c,point) {
  const p=point.slice();
  p[c.n]+=c.sign*.00001;
  return !boxes.some((b,i)=>i!==c.index && p.every((x,k)=>x>=b[k] && x<=b[k+3]));
}

export function byte(field,c,x,y,channel) {
  return field.pixels[2*((c.y+y)*field.width+c.x+x)+channel];
}
