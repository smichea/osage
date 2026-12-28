// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import * as T from 'three';

import {roadContacts,avenueContacts} from './road-contacts.js';
import {roadBody} from './road-body.js';
export {roadBody};

// Full intensity is the authored colour. The other lenses stay untouched.
const idleLamp=new T.Color(1,1,1),stopLamp=new T.Color(0,0,0);
function rearLights(car){
  const lamps=car.getObjectByName('Light clusters');
  const brake={value:false};
  lamps.material.customProgramCacheKey=()=> 'passy-tail-v1';
  lamps.material.onBeforeCompile=shader=>{
    shader.uniforms.brakeLamp=brake;
    shader.vertexShader='uniform bool brakeLamp;\n'+shader.vertexShader.replace('#include <color_vertex>',`
      #include <color_vertex>
      #ifdef USE_INSTANCING_COLOR
        bool braking=instanceColor.r<.5;
        vColor.rgb=color.rgb;
      #else
        bool braking=brakeLamp;
      #endif
      if(position.z<0. && position.y>0. && !braking)vColor.rgb*=.22;
    `);
  };
  return brake;
}

function slowing(accel,held){
  return accel<=(held?-.35:-1);
}

function motion(){
  const target=new T.Vector3(),rotation=new T.Quaternion(),forward=new T.Vector3();
  const position=new T.Vector3(),orientation=new T.Quaternion(),delta=new T.Vector3();
  let live,stamp,roll=0,brakeAt=-Infinity;
  return {
    forward,dt:0,
    update(row){
      const p=row?.pose?.translation,q=row?.pose?.rotation;
      if(row?.id===undefined || !p || !q || ![p.x,p.y,p.z,q.x,q.y,q.z,q.w].every(Number.isFinite) ||
          Math.abs(Math.hypot(q.x,q.y,q.z,q.w)-1)>.001){
        live=stamp=undefined;
        brakeAt=-Infinity;
        return false;
      }
      target.copy(p);
      rotation.copy(q).normalize();
      if(live!==row.id || position.distanceTo(target)>12){
        position.copy(target);
        orientation.copy(rotation);
        stamp=undefined;
        roll=0;
      }
      const m=row.motor;
      const fresh=m?.id===row.id && Number.isFinite(m.accel) && Number.isFinite(m.received);
      const held=fresh && live===row.id && m.received>=brakeAt && m.received<brakeAt+500;
      brakeAt=fresh && (m.braking??slowing(m.accel,held))?m.received:-Infinity;
      live=row.id;
      return true;
    },
    get reset(){return stamp===undefined;},
    brakeExpiry(now){return now>=brakeAt && now<brakeAt+500?brakeAt+500:0;},
    apply(car,wheels,now){
      if(live===undefined)return false;
      this.dt=stamp===undefined?0:Math.max(0,now-stamp)/1000;
      const weight=-Math.expm1(-24*this.dt);
      stamp=now;
      delta.subVectors(target,position).multiplyScalar(weight);
      position.add(delta);
      orientation.slerp(rotation,weight);
      forward.set(0,0,1).applyQuaternion(orientation);
      roll+=delta.dot(forward)/.30;
      car.position.copy(position);
      car.quaternion.copy(orientation);
      for(const wheel of wheels)wheel.rotation.x=roll;
      return true;
    }
  };
}

// A single off-scene copy borrows the lead's geometry and materials.
// Pack live slots in queue order. Each slot keeps its own wheel phase.
function convoy(scene,lead,axles,paint,packedLead){
  const model=packedLead?lead:lead.clone();
  const wheels=axles.map(w=>model.children[lead.children.indexOf(w)]);
  const white=paint.clone();
  white.onBeforeCompile=paint.onBeforeCompile;
  white.customProgramCacheKey=paint.customProgramCacheKey;
  white.color.setHex(0xffffff);
  const slots=[0xb53f32,0xc0c4c6,0x263552,0xe2d7be,0x425346,0xdaad44,0x484248]
    .map(tint=>({pose:motion(),color:new T.Color(tint)}));
  const [hatch,estate,fastback]=[[0,0],[1,0],[0,1]].map((morphTargetInfluences,index)=>
    ({morphTargetInfluences,index}));
  const profiles=[estate,fastback,hatch,fastback,estate,hatch,estate];
  slots.forEach((slot,i)=>slot.profile=profiles[i]);
  const queue=packedLead?[{pose:packedLead,color:paint.color},...slots]:slots;
  const parts=model.getObjectsByProperty('isMesh',true);
  const lamps=parts.findIndex(p=>p.name==='Light clusters');
  const batches=parts.map((part,i)=>{
    const mesh=new T.InstancedMesh(part.geometry,part.material===paint?white:part.material,queue.length);
    mesh.name='Passy convoy/'+i;
    mesh.receiveShadow=part.receiveShadow;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    // Three allocates the weight texture using count on the first write.
    if(part.morphTargetInfluences)mesh.setMorphAt(0,hatch);
    mesh.count=0;
    mesh.visible=false;
    scene.add(mesh);
    return mesh;
  });
  return {
    update(index,row){return slots[index-1]?.pose.update(row);},
    draw(now,place){
      let count=0,expiry=Infinity;
      for(const slot of queue){
        if(!slot.pose.apply(model,wheels,now))continue;
        const until=slot.pose.brakeExpiry(now);
        const profile=slot.profile??hatch;
        place?.(model,slot.color,!!until,profile.index);
        if(until)expiry=Math.min(expiry,until);
        batches[lamps].setColorAt(count,until?stopLamp:idleLamp);
        model.updateMatrixWorld(true);
        for(let i=0;i<parts.length;i++){
          batches[i].setMatrixAt(count,parts[i].matrixWorld);
          if(batches[i].morphTexture)batches[i].setMorphAt(count,profile);
          if(batches[i].material===white)batches[i].setColorAt(count,slot.color);
        }
        count++;
      }
      for(const batch of batches){
        batch.visible=count>0;
        batch.count=count;
        if(!count)continue;
        batch.instanceMatrix.needsUpdate=true;
        if(batch.morphTexture)batch.morphTexture.needsUpdate=true;
        if(batch.instanceColor)batch.instanceColor.needsUpdate=true;
        batch.computeBoundingSphere();
      }
      return expiry;
    },
    dispose(){white.dispose();for(const batch of batches){scene.remove(batch);batch.dispose();}}
  };
}

function crossingClock(){
  let grant;
  // Both regional plans allow at most 480 consecutive walking steps.
  // roadMotor preserves the original receipt time on duplicate samples.
  function walkRemaining(now){
    if(!grant)return 0;
    const age=now-grant.received;
    return age>=0 && age<1000 ? 1000-age : 0;
  }
  function update(valid,row){
    const step=row?.crossing?.step,motor=row?.motor;
    grant=valid && row.crossing?.walk===true && motor?.id===row.id &&
      typeof step==='bigint' && step>0n && typeof motor.tick==='bigint' &&
      motor.tick>=step && motor.tick-step<480n ? motor : undefined;
  }
  return {update,walkRemaining};
}

export function roadView(scene,walker) {
  const {car,cabin,wheels,paint}=roadBody();
  // Only lit surfaces participate in the detailed view's cached sun maps.
  car.traverse(part=>{
    if(part.isMesh && part.material.isMeshStandardMaterial)part.receiveShadow=true;
  });
  const brake=rearLights(car);
  scene.add(car);
  const contacts=roadContacts(scene,walker);
  let previous,mode,traffic,canRide=false;
  const casters={poses:new Float32Array(8*8),count:0};
  function place(model){
    contacts.place(model);
    const i=8*casters.count++,q=model.quaternion;
    model.position.toArray(casters.poses,i);
    casters.poses[i+4]=-q.x;
    casters.poses[i+5]=-q.y;
    casters.poses[i+6]=-q.z;
    casters.poses[i+7]=q.w;
  }
  const clock=crossingClock();
  const walkOpen=now=>clock.walkRemaining(now)>0;
  const lead=motion(),forward=lead.forward;
  function follower(index,row){
    if(row)traffic??=convoy(scene,car,wheels,paint);
    traffic?.update(index,row);
  }
  function update(row) {
    const valid=lead.update(row);
    clock.update(valid,row);
    if(lead.reset)previous=undefined;
    if(!valid)car.visible=false;
    canRide=valid && row.observer===true;
    return canRide;
  }
  function draw(camera,requested,now) {
    contacts.begin();
    casters.count=0;
    traffic?.draw(now,place);
    const riding=drawLead(camera,requested,now);
    brake.value=!!lead.brakeExpiry(now);
    if(car.visible)place(car);
    contacts.finish();
    return riding;
  }
  function drawLead(camera,requested,now) {
    if(!lead.apply(car,wheels,now)) return false;
    car.visible=true;
    cabin.visible=true;
    if(mode!==requested) {mode=requested;previous=undefined;}
    if(!canRide || (mode!=='aboard' && mode!=='chase')) {previous=undefined;return false;}
    const anchor=car.position.clone().addScaledVector(T.Object3D.DEFAULT_UP,.78);
    const yaw=Math.atan2(-forward.x,-forward.z);
    const pitch=Math.asin(T.MathUtils.clamp(forward.y,-1,1));
    let eye=anchor;
    if(mode==='chase') {
      const goal=anchor.clone().addScaledVector(forward,-5.4);
      goal.y+=1.55;
      const end=walker.sweepEye(anchor,goal);
      const damped=previous ? previous.clone().lerp(end,-Math.expm1(-12*lead.dt)) : end;
      eye=walker.sweepEye(anchor,damped);
    }
    if(previous) eye=walker.sweepEye(previous,eye,true);
    previous=new T.Vector3().copy(eye);
    camera.position.copy(eye);
    if(mode==='chase') {
      const aim=anchor.clone().addScaledVector(forward,2.4);
      camera.lookAt(aim);
      const local=previous.clone().sub(car.position).applyQuaternion(car.quaternion.clone().invert());
      if(Math.abs(local.x)<1.1 && Math.abs(local.z)<2.25 && local.y<1.15) car.visible=false;
    } else {
      cabin.visible=false;
      camera.rotation.set(pitch-.055,yaw,0,'YXZ');
    }
    return true;
  }
  function dispose() {
    contacts.dispose();
    traffic?.dispose();
    disposeBody(scene,car);
  }
  return {update,follower,draw,walkOpen,casters,dispose};
}

// The municipal camera paints on demand. A quiet stream must still
// expire a walk indication, including after an avenue page replacement.
export function cityTraffic({spec,visit,group,atlas,passySun,signal,refresh,onMotor,sky}){
  if(spec.version!==1 || typeof spec.id!=='string' || !spec.id || spec.collider!=='collider/road')
    throw Error('Véhicule de visite incompatible.');
  const traffic=new T.Group();
  traffic.name='Passy traffic';
  group.add(traffic);
  const fronts=sky && {awning:{sign:{value:null},enabled:{value:0}},
    frontSeeds:{value:new Float32Array(24)},glassLots:{value:new Float32Array(144)},glassCount:{value:0}};
  const {car,wheels,paint,reflection,coat}=roadBody(sky,fronts,true);
  if(coat)traffic.userData.coat=coat;
  if(fronts)traffic.userData.glassCount=fronts.glassCount;
  if(reflection)traffic.userData.glassReflection=reflection;
  const lead=motion(),clock=crossingClock();
  rearLights(car);
  const vehicles=convoy(traffic,car,wheels,paint,lead);
  if(passySun)for(const batch of traffic.children)passySun.install(batch.material);
  const avenue=()=>atlas.group.children.find(mesh=>mesh.userData.finish?.walk);
  const indication=()=>avenue()?.userData.finish.walk;
  const repaint=()=>{if(indication() && !signal.aborted)refresh();};
  let expiry,brakeTimer,contacts;
  visit.onRoadVehicle(spec.id,row=>{
    if(signal.aborted)return;
    const valid=lead.update(row);
    clock.update(valid,row);
    onMotor?.(0,valid?row:undefined);
    clearTimeout(expiry);
    const remaining=clock.walkRemaining(performance.now());
    if(remaining)expiry=setTimeout(repaint,Math.ceil(remaining));
    repaint();
  },(slot,row)=>{
    if(signal.aborted)return;
    const valid=vehicles.update(slot,row);
    onMotor?.(slot,valid?row:undefined);
    repaint();
  });
  signal.addEventListener('abort',()=>{
    clearTimeout(expiry);
    clearTimeout(brakeTimer);
    visit.onRoadVehicle(undefined,undefined);
    contacts?.dispose();
    vehicles.dispose();
    disposeBody(traffic,car);
    group.remove(traffic);
    const walk=indication();
    if(walk)walk.value=false;
    avenue()?.userData.finish.film?.resetCars();
  },{once:true});
  return ()=>{
    if(signal.aborted)return;
    if(fronts){
      const block=atlas.group.children.find(m=>m.visible && m.userData.finish?.fronts)?.userData.finish;
      const lots=block?.fronts;
      fronts.awning.sign.value=block?.sign??null;
      fronts.awning.enabled.value=block?.sign?1:0;
      if(block?.seeds)fronts.frontSeeds.value.set(block.seeds);
      else fronts.frontSeeds.value.fill(0);
      if(lots)fronts.glassLots.value.set(lots);
      fronts.glassCount.value=lots?12:0;
    }
    const page=avenue();
    if(contacts && contacts.avenue!==page){
      contacts.dispose();
      contacts=undefined;
    }
    traffic.visible=!!page;
    if(!page)return;
    const finish=page.userData.finish;
    if(Number.isFinite(finish.deckY))contacts??=avenueContacts(page,traffic);
    const now=performance.now();
    contacts?.begin();
    clearTimeout(brakeTimer);
    if(finish.film){
      if(!contacts)traffic.updateWorldMatrix(true,false);
      finish.film.resetCars(traffic.matrixWorld);
    }
    const until=vehicles.draw(now,(model,tint,braking,profile)=>{
      contacts?.place(model);
      finish.film?.placeCar(model,tint,braking,profile);
    });
    if(Number.isFinite(until))brakeTimer=setTimeout(repaint,Math.ceil(until-now));
    contacts?.finish();
    finish.walk.value=clock.walkRemaining(now)>0;
    return finish.walk.value;
  };
}

function disposeBody(scene,car){
  scene.remove(car);
  const materials=new Set();
  car.traverse(part=>{if(part.isMesh){part.geometry.dispose();materials.add(part.material);}});
  for(const material of materials) material.dispose();
}

// A single local car heading towards Passy. Distances increase against
// the bridge axis. Never smooth this pose away from its contact bounds.
export function islandTraffic(scene,walker,route,contact,horizontalFaces){
  const road=contact.shapes.find(shape=>shape.name==='collider/road');
  if(!road || !route.support_ids.includes('cygnes') || !route.passy_walk_xz?.length)return;
  const [ox,oz]=route.bridge_end_xz,[u,v]=route.bridge_direction_xz;
  const start=85,end=210,lane=7.2,crossing=123.13,line=crossing-6;
  const point=(d,s)=>({x:ox-d*u+s*v,z:oz-d*v-s*u});
  const a=point(start-2,lane),b=point(end+2,lane);
  const faces=horizontalFaces(road,a.x,a.z,b.x,b.z);
  function height(p){
    let h=-Infinity;
    for(const face of faces)if(face.contains(p))h=Math.max(h,face.height(p));
    return h;
  }
  const {car,wheels}=roadBody();
  car.name='Local island crossing car';
  const brake=rearLights(car);
  const shadow=roadContacts(scene,walker);
  const forward=new T.Vector3(),right=new T.Vector3(),up=new T.Vector3(),basis=new T.Matrix4();
  let distance=start,speed=0,phase='parked',floor,dirty=true;
  let tick=0n,received,previousSpeed=0;
  function pose(){
    dirty=true;
    const p=point(distance,lane);
    floor=height(p);
    if(!Number.isFinite(floor))return false;
    const rise=height(point(distance+1.28,lane))-height(point(distance-1.28,lane));
    const bank=height(point(distance,lane+.76))-height(point(distance,lane-.76));
    if(!Number.isFinite(rise+bank))return false;
    forward.set(-u,rise/2.56,-v).normalize();
    right.set(-v,-bank/1.52,u);
    up.crossVectors(forward,right).normalize();
    right.crossVectors(up,forward);
    car.quaternion.setFromRotationMatrix(basis.makeBasis(right,up,forward));
    car.position.set(p.x,floor+.658/up.y,p.z);
    for(const wheel of wheels)wheel.rotation.x=(distance-start)/.30;
    return true;
  }
  function dispose(){
    shadow.dispose();
    disposeBody(scene,car);
  }
  if(!pose()){dispose();return;}
  scene.add(car);
  car.visible=true;
  const station=p=>-(p.x-ox)*u-(p.z-oz)*v;
  const side=p=>(p.x-ox)*v-(p.z-oz)*u;
  const sameLevel=p=>p.y>floor-1.74 && p.y<floor+1.6;
  // Body half extents, visitor radius and a small pitch and skin margin.
  const length=2.43,width=1.34;
  return {
    dispose,
    get phase(){return phase;},
    get distance(){return distance;},
    get speed(){return speed;},
    motor(condition){
      if(!car.visible || phase==='parked' || phase==='arrived')return;
      return {id:4n,tick,speed,accel:60*(speed-previousSpeed),power:0,wall:0,
        wet:condition==='rain' || condition==='night-rain' || condition==='late-rain',received,point:car.position.toArray()};
    },
    clip(visitor,dx,dz){
      if(!car.visible || !sameLevel(visitor) || (!dx && !dz))return [dx,dz];
      const d=station(visitor)-distance,s=side(visitor)-lane;
      let along=-dx*u-dz*v,across=dx*v-dz*u;
      if(Math.abs(d)>length+Math.abs(along) || Math.abs(s)>width+Math.abs(across))return [dx,dz];
      // Preserve the separating plane of the nearest box face for this step.
      if(Math.abs(d)-length>=Math.abs(s)-width){
        if(d*along<0)along=Math.sign(along)*Math.min(Math.abs(along),Math.max(0,Math.abs(d)-length));
      }else if(s*across<0)across=Math.sign(across)*Math.min(Math.abs(across),Math.max(0,Math.abs(s)-width));
      return [-along*u+across*v,-along*v-across*u];
    },
    step(visitor){
      if(!car.visible || phase==='arrived')return;
      const d=station(visitor),s=side(visitor);
      if(phase==='parked'){
        if(Math.abs(d-crossing)>8 || s< -17 || s>10)return;
        phase='approach';
      }
      // A fresh control belongs to a physics tick, including idle ticks.
      // Drawing another camera frame must not renew its expiry.
      tick++;
      previousSpeed=speed;
      received=performance.now();
      if(phase==='waiting'){
        if(Math.abs(d-crossing)<4 && s>=-14 && s<=9.8 && sameLevel(visitor))return;
        phase='depart';
      }
      const target=phase==='approach'?line:end;
      let limit=target;
      if(sameLevel(visitor) && d>distance && Math.abs(s-lane)<width+.3)
        limit=Math.min(limit,d-length-.6);
      // Reserve one step at the selected speed before braking at 2.5 m/s².
      const room=Math.max(0,limit-distance),reserve=2.5/60;
      speed=Math.min(5,speed+2/60,Math.sqrt(reserve*reserve+5*room)-reserve);
      if(speed>0){
        distance+=speed/60;
        if(target-distance<1e-6){
          distance=target;
          speed=0;
          phase=phase==='approach'?'waiting':'arrived';
        }
        car.visible=pose();
      }
      brake.value=phase!=='arrived' && (speed===0 || slowing(60*(speed-previousSpeed),brake.value));
    },
    draw(){
      if(!dirty)return;
      shadow.begin();
      if(car.visible)shadow.place(car);
      shadow.finish();
      dirty=false;
    }
  };
}
