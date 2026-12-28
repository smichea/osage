// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {supportRig} from './cygnes-legs.js';

export function horizontalFaces(road,x,z,endX,endZ){
  const {indices,positions:p}=road;
  const triangles=[];
  for(let i=0;i<indices.length;i+=3){
    const a=3*indices[i],b=3*indices[i+1],c=3*indices[i+2];
    const ax=p[a],az=p[a+2],h=p[a+1];
    if(Math.max(ax,p[b],p[c])<Math.min(x,endX)-2 || Math.min(ax,p[b],p[c])>Math.max(x,endX)+2 ||
       Math.max(az,p[b+2],p[c+2])<Math.min(z,endZ)-2 || Math.min(az,p[b+2],p[c+2])>Math.max(z,endZ)+2)continue;
    const bx=p[b]-ax,bz=p[b+2]-az,cx=p[c]-ax,cz=p[c+2]-az;
    const det=bx*cz-bz*cx;
    if(Math.abs(det)<1e-8)continue;
    const u=p[b+1]-h,v=p[c+1]-h;
    const gx=(u*cz-v*bz)/det,gz=(bx*v-cx*u)/det;
    triangles.push({gx,gz,
      contains(q){
        const s=((q.x-ax)*cz-(q.z-az)*cx)/det;
        const t=((q.z-az)*bx-(q.x-ax)*bz)/det;
        return s>=-1e-6 && t>=-1e-6 && s+t<=1.000001;
      },
      height:q=>h+(q.x-ax)*gx+(q.z-az)*gz
    });
  }
  return triangles;
}

// Only the continuous, lowered strip between the two crossing targets.
// Work in horizontal barycentric coordinates so no scene ray is necessary
// for each vertex of each sole.
export function crossingStance(route,contact){
  const targets=route.passy_walk_xz;
  const road=contact.shapes.find(s=>s.name==='collider/passy-avenue');
  if(!road || !targets?.[4])return;
  const [x,z]=targets[3],[endX,endZ]=targets[4];
  const span=Math.hypot(endX-x,endZ-z);
  if(!(span>0))return;
  const dx=(endX-x)/span,dz=(endZ-z)/span;
  const near=p=>{
    const along=(p.x-x)*dx+(p.z-z)*dz;
    return along>=0 && along<=span && Math.abs((p.x-x)*dz-(p.z-z)*dx)<.65;
  };
  const triangles=horizontalFaces(road,x,z,endX,endZ);
  const find=q=>triangles.find(face=>face.contains(q));
  const surface=supportRig({
    near,approach:near,stopBalance:true,
    height(q,contact,vertex){
      const face=vertex?.face?.contains(q)?vertex.face:find(q);
      if(vertex)vertex.face=face;
      return face?face.height(q):-Infinity;
    },
    shadow(shoe,place){
      let x=0,z=0,n=0;
      for(const v of shoe)if(v.clearance<.04){
        x+=v.world.x;
        z+=v.world.z;
        n++;
      }
      if(!n)return;
      x/=n;
      z/=n;
      const face=find({x,z});
      if(face)place(x,face.height({x,z})+.006,z,0,.115,.115,face);
    }
  });
  return {
    contains:surface.contains,
    bind(body,template){
      return crossingLegs(body,surface.bind(body,template));
    }
  };
}

// Preserve the last displayed local pose before leg fitting. A reversal
// during the blend starts there too, independent of the clip sampler.
function crossingLegs(body,legs,pivot=false){
  const joints=body.getObjectsByProperty('isBone',true);
  const buffer=()=>joints.map(j=>({p:j.position.clone(),q:j.quaternion.clone()}));
  const source=buffer(),raw=buffer(),last=buffer();
  const previous=body.position.clone();
  const base=body.position.clone(),planted=base.clone();
  let age=0,releasing=false;
  let moving,elapsed=.2,blended=false;
  function reset(){
    moving=undefined;
    elapsed=.2;
    legs.reset();
  }
  return {
    get active(){return legs.active;},
    shadows:legs.shadows,
    reset,
    restore(){
      legs.restore();
      if(pivot && blended)body.position.copy(base);
      // The mixer can skip unchanged channels on the next evaluation.
      if(blended)for(const [i,j] of joints.entries()){
        j.position.copy(raw[i].p);
        j.quaternion.copy(raw[i].q);
      }
      blended=false;
    },
    apply(root,speed,dt){
      if(dt>.12 || previous.distanceTo(root.position)>.35)reset();
      previous.copy(root.position);
      if(pivot){
        age+=dt;
        // A stopped stream must not leave the swing foot in the air.
        releasing ||= speed>.2 || age>.8;
        if(releasing && moving===undefined)return false;
      }
      const walking=pivot?releasing:speed>.2;
      if(moving!==undefined && walking!==moving){
        elapsed=0;
        for(const [i,pose] of last.entries()){
          source[i].p.copy(pose.p);
          source[i].q.copy(pose.q);
        }
      }
      moving=walking;
      elapsed=Math.min(.2,elapsed+dt);
      const t=elapsed/.2,weight=t*t*(3-2*t);
      blended=elapsed<.2;
      for(const [i,j] of joints.entries()){
        if(blended){
          raw[i].p.copy(j.position);
          raw[i].q.copy(j.quaternion);
          j.position.lerp(source[i].p,1-weight);
          j.quaternion.slerp(source[i].q,1-weight);
        }
        last[i].p.copy(j.position);
        last[i].q.copy(j.quaternion);
      }
      if(releasing){
        base.copy(body.position);
        body.position.lerp(planted,1-weight);
        return blended;
      }
      const {x,y,z,w}=root.quaternion;
      legs.apply(root,speed,dt,Math.atan2(2*(x*z+w*y),1-2*(x*x+y*y)));
      if(pivot){
        // Begin the return to locomotion at the solved joint rotations.
        planted.copy(body.position);
        for(const [i,j] of joints.entries())last[i].q.copy(j.quaternion);
        return true;
      }
    }
  };
}

// Only for the stationary pivot immediately following a level road rise.
const level=supportRig({pivot:true,near:()=>true});
export function recoveryPivot(body,template,ground,profile){
  return crossingLegs(body,level.bind(body,template,ground,profile),true);
}

// A local promenade runs at the same 30 Hz as the district pose reader.
// Arc length is continuous through both turns. The observer never moves
// as a result of a pedestrian step.
export function bridgePromenade(route,contact){
  const road=contact.shapes.find(s=>s.name==='collider/road');
  if(!road || !route.support_ids.includes('cygnes') || !route.passy_walk_xz?.length)return;
  const [ox,oz]=route.bridge_end_xz,[u,v]=route.bridge_direction_xz;
  const lo=-245,hi=-15,span=hi-lo,r=.63,arc=Math.PI*r,half=span+arc,loop=2*half;
  const x=ox+10.95*v,z=oz-10.95*u;
  const faces=horizontalFaces(road,x+lo*u,z+lo*v,x+hi*u,z+hi*v);
  const count=10;
  const people=Array.from({length:count},(_,i)=>({
    id:'bridge-'+i,look:BigInt(i+11),distance:(165+i*loop/count)%loop,active:false
  }));
  function locate(person){
    const d=person.distance%half,sign=person.distance<half?1:-1;
    const turn=Math.max(0,d-span)/r;
    const forward=sign*Math.cos(turn),across=sign*Math.sin(turn);
    const station=(sign===1?lo:hi)+sign*Math.min(d,span)+r*across;
    const p={x:x+station*u-r*forward*v,z:z+station*v+r*forward*u};
    person.dx=forward*u+across*v;
    person.dz=forward*v-across*u;
    person.point=p;
  }
  for(const person of people)locate(person);
  const clearance=.51;
  const sameLevel=(person,visitor)=>visitor.y===undefined || Math.abs(person.y-visitor.y)<1.74;
  // Closest point on a step. An initial overlap after loading may only shrink.
  function crosses(a,b,dx,dz){
    const t=Math.max(0,Math.min(1,-(a*dx+b*dz)/(dx*dx+dz*dz || 1)));
    return (a+t*dx)**2+(b+t*dz)**2<Math.min(clearance**2,a*a+b*b)-1e-10;
  }
  let tick=0n,receive;
  return {
    onDistrictWalker(callback){receive=callback;},
    clear(){
      for(const person of people){
        if(person.active)receive?.(person.id,undefined);
        person.active=false;
      }
    },
    clip(visitor,dx,dz,loaded){
      if(!dx && !dz)return [0,0];
      const near=[];
      for(const person of people){
        if(!person.active || !sameLevel(person,visitor))continue;
        const a=visitor.x-person.point.x,b=visitor.z-person.point.z;
        const d=Math.hypot(a,b);
        if(d>clearance+Math.hypot(dx,dz) || !d || !loaded(person.id))continue;
        near.push([a,b]);
        // Keep the tangent component when the requested step reaches the disc.
        const inward=Math.min(0,clearance-d)-(a*dx+b*dz)/d;
        if(inward>0){
          dx+=inward*a/d;
          dz+=inward*b/d;
        }
      }
      return near.some(([a,b])=>crosses(a,b,dx,dz))?[0,0]:[dx,dz];
    },
    step(visitor){
      tick++;
      for(const [i,person] of people.entries()){
        const {point:p,dx,dz,distance}=person;
        const ahead=(people[(i+1)%count].distance-distance+loop)%loop;
        let free=ahead-1.25;
        const a=visitor.x-p.x,b=visitor.z-p.z,along=a*dx+b*dz;
        if(along>0 && Math.abs(a*dz-b*dx)<clearance && sameLevel(person,visitor))free=Math.min(free,along-.95);
        person.travel=Math.min(1.28,Math.max(0,free*2))/30;
      }
      for(const person of people){
        const {point:old,distance}=person;
        person.distance=(distance+person.travel)%loop;
        locate(person);
        if(person.active && sameLevel(person,visitor) &&
            crosses(old.x-visitor.x,old.z-visitor.z,person.point.x-old.x,person.point.z-old.z)){
          person.distance=distance;
          locate(person);
        }
        const {id,look,point:p,dx,dz}=person;
        const near=Math.hypot(visitor.x-p.x,visitor.z-p.z)<(person.active?49:42);
        if(!near){
          if(person.active)receive?.(id,undefined);
          person.active=false;
          continue;
        }
        let height=-Infinity;
        for(const face of faces)if(face.contains(p))height=Math.max(height,face.height(p));
        if(!Number.isFinite(height)){
          if(person.active)receive?.(id,undefined);
          person.active=false;
          continue;
        }
        person.y=height;
        person.active=true;
        const angle=Math.atan2(-dx,-dz)/2;
        receive?.(id,{look,tick,pose:{translation:{...p,y:height},
          rotation:{x:0,y:Math.sin(angle),z:0,w:Math.cos(angle)}}});
      }
    }
  };
}
