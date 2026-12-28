// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';

// Replace only the drawing indices of the access. The original first
// six vertices still define the projection frame for the planted verge.
export function islandStairs(geometry){
  const {position,normal}=geometry.attributes;
  if(!geometry.index || position.count<6 || !normal)return false;
  const point=i=>new T.Vector3().fromBufferAttribute(position,i);
  const a=point(0),b=point(1),c=point(2),d=point(5);
  if(!a.equals(point(3)) || !c.equals(point(4)) || a.y!==d.y || b.y!==c.y ||
      Math.abs(a.y-b.y-3.595)>.001 || Math.abs(a.distanceTo(d)-4)>.001 ||
      ![0,1,2,3,4,5].every(i=>geometry.index.getX(i)===i))return false;
  const diagonal=c.clone().sub(a);
  const cross=(p,q)=>p.x*q.z-p.z*q.x;
  function section(t,y){
    return [a.clone().lerp(b,t).setY(y),d.clone().lerp(c,t).setY(y)];
  }
  function centreHeight(t){
    const [left,right]=section(t,0);
    const across=right.sub(left);
    const diagonalT=cross(left.sub(a),across)/cross(diagonal,across);
    return a.y+diagonal.y*(t+diagonalT)/2;
  }
  const pos=Array.from(position.array),norm=Array.from(normal.array);
  const index=Array.from(geometry.index.array.subarray(6));
  const color=new Array(pos.length).fill(1);
  function strip(from,to,tone){
    // The two bevel ends can have different slopes on the twisted
    // support. Keep the actual normal of each triangle.
    for(const tri of [[from[0],to[0],to[1]],[from[0],to[1],from[1]]]){
      const n=T.Triangle.getNormal(...tri,new T.Vector3());
      for(const v of tri){
        index.push(pos.length/3);
        pos.push(v.x,v.y,v.z);
        norm.push(n.x,n.y,n.z);
        color.push(tone,tone,tone);
      }
    }
  }
  const edges=[],bevels=[];
  const count=32,rise=(a.y-b.y)/count;
  let previous=section(0,a.y);
  for(let i=0;i<count;i++){
    const top=a.y-i*rise,bottom=top-rise;
    let lo=0,hi=1;
    for(let j=0;j<22;j++){
      const mid=(lo+hi)/2;
      if(centreHeight(mid)>top-rise/2)lo=mid;
      else hi=mid;
    }
    const edge=section(lo-.001,top),lip=section(lo,top-.012),foot=section(lo,bottom);
    edges.push(lip);
    bevels.push(edge);
    strip(previous,edge,1);
    strip(edge,lip,1.12);
    strip(lip,foot,.72);
    previous=foot;
  }
  strip(previous,section(1,b.y),1);
  for(const [name,data] of Object.entries({position:pos,normal:norm,color}))
    geometry.setAttribute(name,new T.Float32BufferAttribute(data,3));
  geometry.setIndex(index);
  geometry.userData.islandRisers=count;
  geometry.userData.treadEdges=edges;
  geometry.userData.treadBevels=bevels;
  return true;
}
