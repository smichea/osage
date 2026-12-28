// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {Vector3} from 'three';
import {clipPolygon} from './reflection-window.mjs';

function crossY(a,b,c) {
  return (b.z-a.z)*(c.x-a.x)-(b.x-a.x)*(c.z-a.z);
}

function* triangles(values,minArea) {
  if (!Number.isSafeInteger(values.length) || values.length%9)
    throw new RangeError('Expected complete world-space triangles');
  for (let i=0;i<values.length;i+=9) {
    for (let j=i;j<i+9;j++)if (!Number.isFinite(values[j]))
      throw new RangeError('Non-finite surface vertex');
    const points=[0,3,6].map(k=>new Vector3().fromArray(values,i+k));
    if (Math.abs(crossY(...points))>2*minArea) yield points;
  }
}

function edgePlane(a,b,c) {
  // Only signs and ratios are used. Relative coordinates give both
  // endpoints a zero value even for a translated, oblique edge.
  const sign=Math.sign(crossY(a,b,c));
  return {distanceToPoint:p=>sign*crossY(a,b,p)};
}

// Offline comparison of two sets of world-space triangles, Y up. A
// positive gap puts the upper surface above the lower one. Pair areas
// sum to union area only for disjoint interiors within each input.
export function surfaceClearance(upper,lower,{minArea=0,requireDisjoint=false}={}) {
  if (!(Number.isFinite(minArea) && minArea>=0))throw new RangeError('Invalid area threshold');
  if (typeof requireDisjoint!=='boolean')throw new TypeError('Expected a disjointness flag');
  const top=Array.from(triangles(upper,minArea)),base=Array.from(triangles(lower,minArea));
  if (requireDisjoint) {
    measure(top,top,minArea,true);
    measure(base,base,minArea,true);
  }
  return measure(top,base,minArea,false);
}

function measure(upper,lower,minArea,checkSelf) {
  // Each half-plane adds at most one corner to the clipped triangle.
  const scratch=()=>Array.from({length:6},()=>new Vector3());
  const first=scratch(),second=scratch(),delta=new Vector3();
  let minimum=Infinity,maximum=-Infinity,pairArea=0,pairs=0;
  for (let k=0;k<upper.length;k++) {
    const [a,b,c]=upper[k];
    const normal=new Vector3().subVectors(b,a).cross(delta.subVectors(c,a));
    const planes=[edgePlane(a,b,c),edgePlane(b,c,a),edgePlane(c,a,b)];
    for (let j=checkSelf?k+1:0;j<lower.length;j++) {
      let n=clipPolygon(lower[j],3,first,planes[0]);
      if (n<3)continue;
      n=clipPolygon(first,n,second,planes[1]);
      if (n<3)continue;
      n=clipPolygon(second,n,first,planes[2]);
      let twice=0;
      for (let i=2;i<n;i++)twice+=crossY(first[0],first[i-1],first[i]);
      const area=Math.abs(twice)/2;
      if (area<=minArea)continue;
      if (checkSelf)throw new RangeError('Overlapping projected faces in one surface');
      pairs++;
      pairArea+=area;
      // The height difference is affine over the intersection. Its
      // extrema occur at corners, including new edge intersections.
      for (let i=0;i<n;i++) {
        const gap=delta.subVectors(a,first[i]).dot(normal)/normal.y;
        minimum=Math.min(minimum,gap);
        maximum=Math.max(maximum,gap);
      }
    }
  }
  return pairs ? {minimum,maximum,pairArea,pairs} : null;
}
