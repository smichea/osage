// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

const pitch=2.74;
function panel(){
  const parts=[];
  function paint(g,tone){
    const count=g.attributes.position.count;
    g.setAttribute('color',new T.BufferAttribute(new Float32Array(count*3).fill(tone),3));
    parts.push(g);
  }
  function box(x,y,z,w,h,d,tone){
    paint(new T.BoxGeometry(w,h,d).translate(x,y,z),tone);
  }
  // The local origin lies on the upper edge of the road slab.
  box(0,-.8,.018,pitch-.006,1.56,.04,.68);
  for(const y of [-.09,-1.51]){
    box(0,y,.09,pitch,.092,.18,1.12);
    box(0,y,.052,pitch-.006,.17,.05,.84);
  }
  for(const side of [-1,1]){
    const x=side*(pitch/2-.063);
    box(x,-.8,.068,.107,1.33,.06,1);
    box(side*(pitch/2-.025),-.8,.127,.032,1.33,.064,.89);
    for(let i=0;i<6;i++){
      const head=new T.CylinderGeometry(.021,.034,.024,6);
      // The bottom cap sits against the rib. Omit those hidden faces.
      const bottom=head.groups.find(group=>group.materialIndex===2);
      head.setIndex(Array.from(head.index.array.subarray(0,bottom.start)));
      paint(head.rotateX(Math.PI/2).translate(x-side*.013,-.246-i*.221,.11),1.32);
    }
  }
  const geometry=mergeGeometries(parts);
  for(const part of parts)part.dispose();
  geometry.computeBoundingBox();
  return geometry;
}

export function cygnesGirders(rail){
  const positions=rail.geometry.attributes.position;
  if(positions.count!==96 || rail.material.name!=='Cygnes iron')return;
  const point=i=>new T.Vector3().fromBufferAttribute(positions,i);
  // Two split rails followed by the landing posts in cygnes_access.py.
  const along=point(3).sub(point(0)).normalize();
  const up=new T.Vector3(0,1,0),out=new T.Vector3().crossVectors(along,up);
  const gap=point(72).sub(point(48));
  if(Math.abs(gap.dot(along)-4)>.001 || Math.abs(gap.dot(out))>.001 ||
      Math.abs(gap.y)>.001 || Math.abs(along.y)>.001)return;
  const matrices=[];
  for(const [post,end,sign] of [[51,0,-1],[75,27,1]]){
    const start=point(post).addScaledVector(along,.04*sign);
    const length=sign*point(end).sub(start).dot(along);
    if(!(length>pitch && length<165))return;
    const count=Math.round(length/pitch),width=length/count;
    const basis=new T.Matrix4().makeBasis(along,up,out).scale(new T.Vector3(width/pitch,1,1));
    for(let i=0;i<count;i++){
      const centre=start.clone().addScaledVector(along,sign*(i+.5)*width);
      matrices.push(basis.clone().setPosition(centre));
    }
  }
  const material=new T.MeshStandardMaterial({color:rail.material.color,vertexColors:true,
    roughness:.64,metalness:.18});
  const mesh=new T.InstancedMesh(panel(),material,matrices.length);
  mesh.name='Cygnes deck girders';
  matrices.forEach((m,i)=>mesh.setMatrixAt(i,m));
  mesh.computeBoundingSphere();
  return mesh;
}

// The pinned viaduct stores ten rail sections and 47 posts per side.
// cygnes_access.py removes one post from the index but leaves its vertices.
export function bridgeLattice(rail,iron){
  const pos=iron?.geometry.attributes.position,opening=rail.geometry.attributes.position;
  if(pos?.count!==8352 || iron.material.name!=='iron' || opening.count!==96)return;
  const point=i=>new T.Vector3().fromBufferAttribute(pos,i);
  const gap=i=>new T.Vector3().fromBufferAttribute(opening,i);
  const axis=gap(72).sub(gap(48));
  if(Math.abs(axis.length()-4)>.001 || Math.abs(axis.y)>.001)return;
  axis.normalize();
  const out=new T.Vector3(-axis.z,0,axis.x),centre=gap(48).lerp(gap(72),.5);
  const bars=[];
  function bar(a,b,width,depth,offset=0){
    const x=b.clone().sub(a),y=new T.Vector3().crossVectors(out,x).setLength(width);
    const mid=a.clone().lerp(b,.5).addScaledVector(out,offset);
    bars.push(new T.Matrix4().makeBasis(x,y,out.clone().multiplyScalar(depth)).setPosition(mid));
  }
  function fill(a,b){
    const length=b.foot.clone().sub(a.foot).dot(axis);
    const bays=Math.round(length/1.37);
    if(bays<1 || bays>5)return false;
    const at=(t,h)=>a.foot.clone().lerp(b.foot,t).lerp(a.head.clone().lerp(b.head,t),h);
    bar(at(0,.1),at(1,.1),.072,.081);
    bar(at(0,.8),at(1,.8),.048,.07);
    for(let i=0;i<bays;i++){
      const left=i/bays,right=(i+1)/bays;
      if(i)bar(at(left,.1),at(left,.89),.055,.084);
      // Cross on opposite faces so the two straps meet without coplanar faces.
      bar(at(left,.1),at(right,.8),.039,.021,.011);
      bar(at(left,.8),at(right,.1),.039,.021,-.011);
      const t=(left+right)/2;
      bar(at(t,.38),at(t,.52),.098,.066);
    }
    return true;
  }
  for(const base of [0,1368]){
    const posts=[];
    for(let j=0;j<47;j++){
      const i=base+240+24*j;
      const foot=point(i).lerp(point(i+2),.5),head=point(i+4).lerp(point(i+6),.5);
      const delta=foot.clone().sub(centre);
      if(Math.abs(delta.dot(out)+(base ? .25 : 24.45))>.002 ||
         head.y-foot.y<.6 || head.y-foot.y>.8)return;
      if(i===2208){
        if(Math.abs(delta.dot(axis))>=2)return;
        // The two landing piers replace the removed post.
        for(const sign of [-1,1]){
          const p=centre.clone().addScaledVector(out,-.25).addScaledVector(axis,sign*2.08);
          posts.push({foot:p.clone().setY(foot.y),head:p.setY(head.y),breakBefore:sign===1});
        }
      }else posts.push({foot,head});
    }
    // Continue the end grades to the first and last handrail faces.
    for(const first of [true,false]){
      const a=first?posts[0]:posts.at(-1),b=first?posts[1]:posts.at(-2);
      const end=point(base+(first?2:216));
      const t=end.sub(a.foot).dot(axis)/b.foot.clone().sub(a.foot).dot(axis);
      if(t>=0 || t< -1.2)return;
      const foot=a.foot.clone().lerp(b.foot,t),head=a.head.clone().lerp(b.head,t);
      bar(foot,head,.09,.1);
      if(first)posts.unshift({foot,head});
      else posts.push({foot,head});
    }
    for(let i=1;i<posts.length;i++)
      if(!posts[i].breakBefore && !fill(posts[i-1],posts[i]))return;
  }
  const geometry=new T.BoxGeometry();
  geometry.clearGroups();
  const material=new T.MeshStandardMaterial({color:rail.material.color,metalness:.22,roughness:.52});
  const lattice=new T.InstancedMesh(geometry,material,bars.length);
  lattice.name='Bir-Hakeim railing';
  bars.forEach((m,i)=>lattice.setMatrixAt(i,m));
  lattice.computeBoundingSphere();
  return lattice;
}
