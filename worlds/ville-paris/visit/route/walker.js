// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {createDoorMotion} from './door-motion.js';
import {createBollardMotion} from './bollard-motion.js';
import {stepTime} from './prediction.js';
export {stepTime};
export const speed = 1.65;
const eyeRadius=.20;

// The sphere encloses all four corners, including on ultrawide displays.
export function walkNear(aspect,fov=64) {
  return Math.min(.10,eyeRadius/Math.hypot(1,Math.tan(fov*Math.PI/360)*Math.hypot(1,aspect)));
}

// Operate on the final presentation pose. Never feed camera corrections back
// into the physical capsule or the replay of unconfirmed inputs.
export function walkCamera(walker) {
  let previous,stamp;
  return {
    reset(){previous=stamp=undefined;},
    get position(){return previous;},
    sample(feet,yaw,pitch,follow,now) {
      const anchor={x:feet.x,y:feet.y+1.65,z:feet.z};
      let target=anchor;
      if(follow) {
        const reach=2.2*Math.cos(pitch);
        target=walker.sweepEye(anchor,{
          x:anchor.x+reach*Math.sin(yaw),
          y:anchor.y+.35-2.2*Math.sin(pitch),
          z:anchor.z+reach*Math.cos(yaw),
        });
        if(previous) {
          const dt=Math.max(0,now-stamp)/1000;
          const gap=Math.hypot(target.x-previous.x,target.y-previous.y,target.z-previous.z);
          // A half turn can swap the shoulder target by 4.4 m in one frame.
          const alpha=Math.min(-Math.expm1(-12*dt),2.8*dt/Math.max(gap,1e-9));
          // Retest the damped arm. Interpolating two free endpoints alone
          // can put the camera behind a corner when turning.
          target=walker.sweepEye(anchor,{
            x:previous.x+(target.x-previous.x)*alpha,
            y:previous.y+(target.y-previous.y)*alpha,
            z:previous.z+(target.z-previous.z)*alpha,
          });
        }
      }
      previous=previous ? walker.sweepEye(previous,target,true) : target;
      stamp=now;
      return previous;
    },
  };
}
const radius = .30;
const halfSegment = .57;
const foot = radius + halfSegment;
export const walkCapsule = Object.freeze({radius,halfSegment,foot,skin:.008});

// A vertical Passy rectangle has two horizontal edges and one shared
// diagonal. The intervening taper can shift the pairing by a triangle.
export function pairedPassyStrips({positions,indices}) {
  const edges = new Map(), strips = [];
  if (indices.length%3) throw Error('incomplete kerb face');
  for (let i=0;i<indices.length;i+=3) {
    const points = [0,1,2].map(j => {
      const k = 3*indices[i+j];
      const x = positions[k], y = positions[k+1], z = positions[k+2];
      if (![x,y,z].every(Number.isFinite)) throw Error('invalid kerb vertex');
      return {x,y,z,level:Math.round(y*1000)};
    });
    if (!points.every(p => p.level === -500 || p.level === -650)) continue;
    const j = points.findIndex((a,k) => a.level === points[(k+1)%3].level);
    const a=points[j], b=points[(j+1)%3], c=points[(j+2)%3];
    if (a.y !== b.y || a.level === c.level || (a.x === b.x && a.z === b.z)) continue;
    const atA = a.x === c.x && a.z === c.z, atB = b.x === c.x && b.z === c.z;
    if (!atA && !atB) continue;
    const [start,end] = (a.level === -650 ? [a,b] : [b,a]).map(p => [p.x,p.z]);
    const levels = a.level === -650 ? [a.y,c.y] : [c.y,a.y];
    const key = JSON.stringify([start,end,atA,levels]);
    if (!edges.has(key)) edges.set(key,[]);
    edges.get(key).push({start,end,level:a.level});
  }
  for (const pair of edges.values()) {
    if (pair.length !== 2 || pair[0].level === pair[1].level) continue;
    const {start,end} = pair[0];
    strips.push({start,end,width:.23,top:-.5,base:-.65});
  }
  return strips;
}

export function passyKerbEdges(batch){
  const edges=[];
  const {indices,positions}=batch;
  for(let i=0;i<indices.length;i+=3){
    const [tip,base,top]=[0,1,2].map(j=>{
      const k=3*indices[i+j];
      return positions.slice(k,k+3);
    }).sort((a,b)=>a[1]-b[1]);
    if(Math.round(tip[1]*1000)!==-1140 || Math.round(base[1]*1000)!==-650 ||
       Math.round(top[1]*1000)!==-500 || base[0]!==top[0] || base[2]!==top[2])continue;
    const [x,,z]=tip,u=top[0]-x,v=top[2]-z,length=u*u+v*v;
    if(length)edges.push({start:Array.from(tip),end:Array.from(top)});
  }
  return edges;
}

export async function createWalker(path, mesh, doorShape, doorReplica, {kinematicReplay=false,followIncline=true,pairedKerbs=false,taperedKerbs=false,followPassy=path.passy_kerbs==='tapered-v1'}={}) {
  if (path.scene_sha256 !== mesh.scene_sha256) throw Error('Le trajet et les appuis proviennent de versions différentes.');
  const {default:RAPIER}=await import('@dimforge/rapier3d-compat');
  await RAPIER.init();
  const world = new RAPIER.World({x:0, y:-9.81, z:0});
  world.timestep = stepTime;
  const surfaces = new Map();
  for (const shape of mesh.shapes) {
    const desc = RAPIER.ColliderDesc.trimesh(new Float32Array(shape.positions), new Uint32Array(shape.indices));
    surfaces.set(world.createCollider(desc).handle, shape);
  }
  const [x,z] = path.route[0].xz;
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, (path.route[0].y ?? 0)+foot+walkCapsule.skin, z));
  const capsule = world.createCollider(RAPIER.ColliderDesc.capsule(halfSegment, radius), body);
  const control = world.createCharacterController(walkCapsule.skin);
  control.enableSnapToGround(.065);
  world.updateSceneQueries();
  const shops=mesh.shapes.some(shape=>shape.name==='collider/passy-walls');
  // Full-height inner edges only. The lowered crossing, outer drop and
  // post boxes share this mesh but do not have this pair of levels.
  const kerbs=[],tapers=[];
  const batch=mesh.shapes.find(shape=>shape.name==='collider/passy-kerbs');
  if(batch && (pairedKerbs || taperedKerbs || followPassy)){
    for(const {start:[x,z],end:[a,b]} of pairedPassyStrips(batch)){
      const u=a-x,v=b-z;
      kerbs.push({x,z,u,v,length:u*u+v*v});
    }
  }else if(batch){
    const {indices,positions}=batch;
    for(let i=0;i<indices.length;i+=6){
      const a=3*indices[i],b=3*indices[i+1];
      const y=positions[a+1],h=positions[3*indices[i+2]+1];
      if(Math.abs(Math.max(y,h)+.5)>.001 || Math.abs(Math.min(y,h)+.65)>.001 ||
        Math.abs(y-positions[b+1])>.001 || Math.abs(h-positions[3*indices[i+5]+1])>.001)continue;
      const x=positions[a],z=positions[a+2],u=positions[b]-x,v=positions[b+2]-z;
      const length=u*u+v*v;
      if(length)kerbs.push({x,z,u,v,length});
    }
  }
  if(batch && (taperedKerbs || followPassy)){
    for(const {start:[x,tip,z],end:[a,top,b]} of passyKerbEdges(batch)){
      const u=a-x,v=b-z;
      tapers.push({x,z,u,v,length:u*u+v*v,tip,top});
    }
  }
  kerbs.push(...tapers);
  function atKerb(x,z,reach=.39){
    return kerbs.some(k=>{
      const t=Math.max(0,Math.min(1,((x-k.x)*k.u+(z-k.z)*k.v)/k.length));
      return (x-k.x-t*k.u)**2+(z-k.z-t*k.v)**2<reach*reach;
    });
  }
  const raisedShape=kerbs.length && new RAPIER.Capsule(halfSegment,radius+control.offset());
  function crossKerb(p,dx,dz,grounded){
    const x=p.x+dx,z=p.z+dz;
    if(p.y-foot<(followPassy?-1.15:-.66) || p.y-foot>-.48 || !atKerb(x,z))return;
    let target=-.5;
    if(followPassy){
      for(const k of tapers){
        const t=Math.max(0,Math.min(1,((x-k.x)*k.u+(z-k.z)*k.v)/k.length));
        if((x-k.x-t*k.u)**2+(z-k.z-t*k.v)**2<.39**2){
          target=k.tip+(k.top-k.tip)*t;
          break;
        }
      }
    }
    if(!grounded && supportAt(p).support!=='collider/passy-avenue')return;
    const floor=world.castRay(new RAPIER.Ray({x,y:p.y,z},{x:0,y:-1,z:0}),foot+.18,true,
      undefined,undefined,capsule,body);
    if(!floor || surfaces.get(floor.collider.handle)?.name!=='collider/passy-avenue')return;
    // On the pavement side only the 23 cm lip needs assistance.
    // Keep ordinary level travel around the posts beyond that strip.
    if(p.y-foot>=-.501 && p.y-floor.toi>=-.501 && !atKerb(x,z,.23))return;
    const rise=foot+target+control.offset()-p.y+.003;
    const cast=(start,delta,stop=true,shape=capsule.shape)=>world.castShape(start,{x:0,y:0,z:0,w:1},delta,shape,1,stop,
      undefined,undefined,capsule,body);
    if(rise<=0 || rise>.17 || cast(p,{x:0,y:rise,z:0},false) ||
       cast({x:p.x,y:p.y+rise,z:p.z},{x:dx,y:0,z:dz},true,raisedShape))return;
    const down=cast({x,y:p.y+rise,z},{x:0,y:-.18,z:0});
    const surface=surfaces.get(down?.collider.handle);
    if(!down || !['collider/passy-avenue','collider/passy-kerbs'].includes(surface?.name))return;
    return {x:dx,y:rise-down.toi*.18+control.offset(),z:dz};
  }
  const incline=followIncline && mesh.shapes.some(shape=>shape.name==='collider/cygnes');
  function inclineStep(dx,dz,origin=body.translation()) {
    const ray=new RAPIER.Ray(origin,{x:0,y:-1,z:0});
    const floor=world.castRayAndGetNormal(ray,foot+.03,true,undefined,undefined,capsule,body);
    const name=floor && surfaces.get(floor.collider.handle)?.name;
    if(!(incline && name==='collider/cygnes') && !(followPassy && name==='collider/passy-avenue'))return {};
    const n=floor.normal;
    if(n.y<=Math.cos(control.maxSlopeClimbAngle()))return {};
    return {floor,rise:-(dx*n.x+dz*n.z)/n.y,avenue:name==='collider/passy-avenue'};
  }
  // Server samples place the foot axis on the slope. A tangent sphere
  // needs slightly more vertical clearance than a point at that axis.
  function passyTangent(dx,dz,levelRoad=false,maxGap=.001){
    const p=body.translation(),skin=control.offset(),limit=skin+.001;
    const floor=(x,z,start=false)=>{
      const hit=world.castRayAndGetNormal(new RAPIER.Ray({x,y:p.y,z},{x:0,y:-1,z:0}),
        foot+.09,true,undefined,undefined,capsule,body);
      const name=hit && surfaces.get(hit.collider.handle)?.name;
      if(!hit && start && !levelRoad && control.computedGrounded())return avenueFloor(p);
      if(levelRoad)return name==='collider/road' && hit.normal.y===1 ? hit : null;
      return name==='collider/passy-avenue' || name==='collider/quay' || (name==='collider/road' && hit.normal.y<.99999) ? hit : null;
    };
    const a=floor(p.x,p.z,true);
    if(!a || a.normal.y<=Math.cos(control.maxSlopeClimbAngle()))return;
    if(levelRoad && (a.toi<foot-.001 || a.toi>foot+maxGap))return;
    const n=a.normal,rise=-(n.x*dx+n.z*dz)/n.y;
    const b=floor(p.x+dx,p.z+dz);
    if(!b || a.collider.handle!==b.collider.handle || Math.abs(a.toi-b.toi-rise)>.0001 ||
       Math.hypot(n.x-b.normal.x,n.y-b.normal.y,n.z-b.normal.z)>.0001)return;
    // A flat seam can put the foot inside the skin after replay. Restore
    // positive separation without exceeding the existing lift budget.
    const needed=halfSegment+(radius+skin)/n.y-a.toi;
    const lift=n.y===1 && a.toi>=foot-skin ? Math.min(limit,needed) : needed;
    if(lift<0 || lift>limit)return;
    const cast=(from,delta,stop)=>world.castShape(from,{x:0,y:0,z:0,w:1},delta,capsule.shape,1,stop,
      undefined,undefined,capsule,body);
    if(cast(p,{x:0,y:lift,z:0},false) ||
       cast({x:p.x,y:p.y+lift,z:p.z},{x:dx,y:rise,z:dz},true))return;
    return {x:dx,y:lift+rise,z:dz};
  }
  let downward = 0;
  function blockedOnGround(levelRoad=false,reach=0,requireWalkable=false) {
    const contacts = control.numComputedCollisions();
    if (!contacts || (!levelRoad && !control.computedGrounded())) return null;
    const normal = control.computedCollision(0).normal1;
    const climb = Math.cos(control.maxSlopeClimbAngle());
    const hits=Array.from({length:contacts},(_,i)=>control.computedCollision(i));
    if (!levelRoad && hits.every(hit=>hit.normal1.y>climb)) return {normal, separation:0};
    // Rapier 0.12 can return a steep edge normal on the diagonal shared by two
    // coplanar triangles. Certify every witness against the actual supporting plane.
    const p=body.translation(), ray=new RAPIER.Ray(p,{x:0,y:-1,z:0});
    const floor=world.castRayAndGetNormal(ray,foot+.09,true,undefined,undefined,capsule,body) ??
      (followPassy && !levelRoad && control.computedGrounded() ? avenueFloor(p) : null);
    const name=floor && surfaces.get(floor.collider.handle)?.name;
    if (!floor || floor.normal.y<=climb ||
        (name!=='collider/road' && !(followPassy && name==='collider/passy-avenue'))) return null;
    if(levelRoad && (name!=='collider/road' || floor.normal.y!==1 || floor.toi<foot-.001 ||
        floor.toi>foot+(reach?control.offset():.001)))return null;
    const n=floor.normal, y=p.y-floor.toi;
    let walkable=false;
    for (const hit of hits) {
      if(requireWalkable && !(hit.normal1.y>climb))return null;
      const w=hit.witness1;
      if(reach){
        if(hit.collider?.handle!==floor.collider.handle || !(hit.normal1.y>0))return null;
        const distance=Math.hypot(w.x-p.x,w.z-p.z);
        if(!Number.isFinite(distance) || !Number.isFinite(w.y))return null;
        if(distance>reach)continue;
        if(hit.normal1.y>climb)walkable=true;
      }
      if (hit.collider?.handle!==floor.collider.handle || hit.normal1.y<=0 ||
          Math.abs(n.x*(w.x-p.x)+n.y*(w.y-y)+n.z*(w.z-p.z))>.001) return null;
    }
    if(reach && !walkable)return null;
    // Restore a sub-millimetre initial penetration if a purely tangent sweep
    // still sticks. Keep this extra motion inside the controller's skin.
    return {normal:n, separation:Math.min(control.offset(), Math.max(0,foot-floor.toi)+.0005)};
  }

  // A centre ray can miss a shared triangle edge in single precision.
  // Test the same axis against the actual float32 vertices, without padding.
  function avenueFloor({x,y,z}){
    for(let i=0;i<control.numComputedCollisions();i++){
      const hit=control.computedCollision(i);
      const surface=surfaces.get(hit.collider?.handle);
      if(surface?.name!=='collider/passy-avenue' ||
         !(hit.normal1.y>Math.cos(control.maxSlopeClimbAngle())))continue;
      const p=hit.collider.vertices(),indices=hit.collider.indices();
      const side=(a,b)=>(p[a]-x)*(p[b+2]-z)-(p[a+2]-z)*(p[b]-x);
      for(let j=0;j<indices.length;j+=3){
        const a=3*indices[j],b=3*indices[j+1],c=3*indices[j+2];
        const height=p[a+1],clearance=y-foot-height;
        if(height!==p[b+1] || height!==p[c+1] || Math.abs(clearance)>control.offset() ||
           !(Math.abs(hit.witness1.y-height)<=.001))continue;
        const u=side(a,b),v=side(b,c),w=side(c,a);
        if(u+v+w!==0 && (Math.min(u,v,w)>=0 || Math.max(u,v,w)<=0))
          return {collider:hit.collider,normal:{x:0,y:1,z:0},toi:y-height};
      }
    }
  }
  function supportAt(position,grounded=false) {
    const ray = new RAPIER.Ray(position,{x:0,y:-1,z:0});
    const hit=world.castRay(ray,foot+.09,true,undefined,undefined,capsule,body);
    if(!hit && followPassy && grounded){
      const avenue=avenueFloor(position);
      if(avenue){
        const surface=surfaces.get(avenue.collider.handle);
        return {support:surface.name,footstepMaterial:surface.footstepMaterial,clearance:avenue.toi-foot};
      }
    }
    // The lower hemisphere can rest on the lip while the axis is still
    // above the carriageway. Require a second, finite-shape contact.
    if(!hit && kerbs.length && atKerb(position.x,position.z)){
      const down=world.castShape(position,{x:0,y:0,z:0,w:1},{x:0,y:-1,z:0},capsule.shape,.09,true,
        undefined,undefined,capsule,body);
      const name=surfaces.get(down?.collider.handle)?.name;
      if(down && (name==='collider/passy-avenue' || name==='collider/passy-kerbs')){
        return {support:'collider/passy-avenue',clearance:down.toi};
      }
    }
    const surface=hit && surfaces.get(hit.collider.handle);
    return {support:surface?.name ?? null,footstepMaterial:surface?.footstepMaterial,
            clearance:hit ? hit.toi-foot : null};
  }
  let motion, feet;
  const panel=doorShape && createDoorMotion(doorShape,radius,2*foot,doorReplica);
  function move(dx, dz, pose=panel?.state.pose, replay) {
    // A clipped step resets the kinematic body and fall speed. Only an
    // identical, immediately repeated sweep in this synchronous batch can
    // reuse the resulting fixed point. Any reset replaces the feet object.
    if (replay) {
      replay.reused=false;
      if (replay.feet===feet && feet && replay.panel===pose && pose?.open===false &&
          replay.dx===dx && replay.dz===dz && downward===-.6) {
        replay.reused=true;
        return {...replay.result};
      }
      replay.feet=undefined;
    }
    const before=feet;
    const candidate=moveInScene(dx,dz,replay);
    if (!before || !panel) return candidate;
    const final=panel.step(before,candidate,pose);
    if (final===candidate) return candidate;
    reset(final);
    const contact=supportAt(body.translation());
    const result={...feet,...contact,grounded:contact.clearance!==null};
    if (replay && pose?.open===false && result.grounded &&
        before.x===feet.x && before.y===feet.y && before.z===feet.z) {
      Object.assign(replay,{feet,panel:pose,dx,dz,result:{...result}});
    }
    return result;
  }
  function moveInScene(dx, dz, replay) {
    const shared = feet && motion?.step(feet,dx,dz);
    if (shared) {
      // The two dedicated colliders are the bridge road and post. Preserve collisions with
      // any other visit object that overlaps this capsule's swept volume.
      const margin = Math.hypot(shared.x-feet.x,shared.z-feet.z);
      const mid = {x:(feet.x+shared.x)/2,y:(feet.y+shared.y)/2+foot,z:(feet.z+shared.z)/2};
      const shell = new RAPIER.Capsule(halfSegment+Math.abs(shared.y-feet.y)/2,radius+margin/2+.008);
      const other = world.intersectionWithShape(mid,{x:0,y:0,z:0,w:1},shell,undefined,undefined,capsule,body,
        c=>surfaces.get(c.handle)?.name!=='collider/road' && surfaces.get(c.handle)?.name!=='grenelle-bollard');
      if (!other) {
        reset(shared);
        const contact = supportAt(body.translation());
        return {...feet,grounded:contact.clearance!==null,...contact};
      }
    }
    downward = Math.max(downward - 9.81 * stepTime, -30);
    control.computeColliderMovement(capsule, {x:dx, y:downward*stepTime, z:dz});
    let m = control.computedMovement();
    if ((dx || dz) && m.x === 0 && m.y === 0 && m.z === 0) {
      // Rapier can exhaust its slide iterations at zero displacement against the
      // same walkable face. Retry along that face, still sweeping every collider.
      const face = blockedOnGround();
      if (face) {
        const {normal,separation} = face;
        const rise = -(dx*normal.x + dz*normal.z) / normal.y;
        control.computeColliderMovement(capsule, {x:dx, y:rise, z:dz});
        m = control.computedMovement();
        if (separation && m.x===0 && m.z===0) {
          control.computeColliderMovement(capsule, {x:dx, y:rise+separation, z:dz});
          m = control.computedMovement();
        }
      }
    }
    let grounded = control.computedGrounded();
    // After an authoritative reset the capsule can start exactly on a
    // road triangle. Test a full horizontal sweep at the normal skin
    // height when the downward controller stalls on level pavement.
    const stride2=dx*dx+dz*dz, progress=dx*m.x+dz*m.z;
    // A diagonal can deflect the capsule upward and clear Rapier's
    // grounded flag even when all contacts lie on the level deck.
    if(followPassy && grounded && stride2>0 && Math.abs(m.y)>control.offset() &&
       (m.y<0 && !control.numComputedCollisions() || blockedOnGround(true,0,true))){
      // A grounded reset can drop through a level road or lift beyond
      // the skin and leave the next stride outside the retry range.
      m=passyTangent(dx,dz,true) ?? m;
    }else if(followPassy && !grounded && m.y>control.offset() && progress<.95*stride2 && blockedOnGround(true)){
      const retry=passyTangent(dx,dz,true);
      if(retry){
        m=retry;
        grounded=true;
      }
    }else if(followPassy && grounded && progress<.95*stride2){
      if(blockedOnGround())m=passyTangent(dx,dz) ?? m;
      else if(progress<.5*stride2 && blockedOnGround(true,radius+Math.sqrt(stride2)+control.offset()))
        m=passyTangent(dx,dz,true,control.offset()) ?? m;
    }
    // Use the same relative loss at walking and running speeds.
    if(grounded && (shops || stride2>.05**2) && progress<.95*stride2 && blockedOnGround()){
      const p=body.translation();
      const floor=(x,z)=>{
        const ray=new RAPIER.Ray({x,y:p.y,z},{x:0,y:-1,z:0});
        const hit=world.castRayAndGetNormal(ray,foot+.09,true,undefined,undefined,capsule,body);
        const name=hit && surfaces.get(hit.collider.handle)?.name;
        return hit && hit.normal.y>.99999 && (name==='collider/road' || (incline && name==='collider/cygnes'))
          ? hit.toi : NaN;
      };
      const height=floor(p.x,p.z);
      // A seam can leave the feet slightly below the road. Cap the
      // separation, keeping the complete cast above the same plane.
      const skin=control.offset(),limit=skin+.001;
      const lift=Math.min(limit,Math.max(0,foot+skin-height));
      if(height>=foot-skin && height<=foot+limit && Math.abs(floor(p.x+dx,p.z+dz)-height)<.0001){
        const start={x:p.x,y:p.y+lift,z:p.z};
        if(!world.castShape(start,{x:0,y:0,z:0,w:1},{x:dx,y:0,z:dz},capsule.shape,1,true,
          undefined,undefined,capsule,body))m={x:dx,y:lift,z:dz};
      }
    }
    // A downward sweep can repeatedly hit the floor and a vertical face
    // without advancing. Retry once along that face, still testing
    // the whole scene. The 0.2 mm separation stays within the skin.
    if(shops && dx*dx+dz*dz>0 && dx*m.x+dz*m.z<.9*(dx*dx+dz*dz)){
      for(let i=0;i<control.numComputedCollisions();i++){
        const hit=control.computedCollision(i);
        const name=surfaces.get(hit.collider?.handle)?.name;
        // The post batch also contains kerb sides. Only a witness above
        // the pavement can belong to a post.
        if(name!=='collider/cygnes-arch' && name!=='collider/passy-walls' && !(name==='collider/passy-kerbs' && hit.witness1.y>-.5))continue;
        const n=hit.normal1;
        if(Math.abs(n.y)>.01)continue;
        const length=Math.hypot(n.x,n.z);
        if(!length)continue;
        const x=n.x/length,z=n.z/length;
        const inward=dx*x+dz*z;
        if(inward>=0)continue;
        const tx=dx-inward*x,tz=dz-inward*z;
        if(tx*tx+tz*tz<1e-8)break;
        const bias=Math.min(.0002,-inward);
        control.computeColliderMovement(capsule,{x:tx+bias*x,y:downward*stepTime,z:tz+bias*z});
        const slide=control.computedMovement();
        if(control.computedGrounded() && dx*slide.x+dz*slide.z>dx*m.x+dz*m.z){
          m=slide;
          grounded=true;
        }
        break;
      }
    }
    // The server spends the stride in XZ. A downward request projected
    // onto an ascending face can consume part of that stride every tick.
    const lostStride=!grounded || dx*(dx-m.x)+dz*(dz-m.z)>1e-6;
    if((incline && lostStride) || (followPassy && stride2>0)){
      const {floor,rise,avenue}=inclineStep(dx,dz);
      if(followPassy && incline && grounded && m.y>0 && stride2>0 && !floor){
        const p=body.translation(),end={x:p.x+dx,y:p.y,z:p.z+dz};
        // Avoid an upward kick from the last road edge over a descending ramp.
        const ramp=inclineStep(dx,dz,end),road=supportAt(p);
        if(!ramp.avenue && ramp.rise<0 && road.support==='collider/road' &&
           road.clearance>=0 && ramp.floor.toi-foot>=road.clearance &&
           ramp.floor.toi-foot<=2*control.offset() &&
           !world.castShape(p,{x:0,y:0,z:0,w:1},{x:dx,y:0,z:dz},capsule.shape,1,true,
             undefined,undefined,capsule,body))m={x:dx,y:0,z:dz};
      }
      const stalled=m.x===0 && m.y===0 && m.z===0;
      if(followPassy && !avenue && grounded && rise<m.y && rise<0 &&
         (!control.numComputedCollisions() || stalled)){
        const p=body.translation(),skin=control.offset(),n=floor.normal;
        const clearance=floor.toi-foot;
        if(clearance>=0 && clearance<=(radius+skin)/n.y-radius+.001){
          const ray=new RAPIER.Ray({x:p.x+dx,y:p.y,z:p.z+dz},{x:0,y:-1,z:0});
          const end=world.castRayAndGetNormal(ray,foot+.09,true,undefined,undefined,capsule,body);
          if(end && end.collider.handle===floor.collider.handle && Math.abs(floor.toi-end.toi-rise)<.0001 &&
             Math.hypot(n.x-end.normal.x,n.y-end.normal.y,n.z-end.normal.z)<.0001){
            const descent=Math.fround(rise-skin/2);
            control.computeColliderMovement(capsule,{x:dx,y:descent,z:dz});
            const candidate=control.computedMovement();
            if(control.computedGrounded() && (candidate.y<m.y || (stalled && candidate.y===0)) && candidate.y>=descent &&
               dx*candidate.x+dz*candidate.z>=.95*stride2 &&
               Math.hypot(candidate.x,candidate.z)<=Math.sqrt(stride2)+.0001)m=candidate;
          }
        }
      }
      if(rise>0 && (avenue || lostStride)){
        // Keep the best grounded stride. Increase downward pressure at
        // the crest, or remove it when a supported capsule stalls.
        const skin=control.offset();
        const retry=bias=>{
          control.computeColliderMovement(capsule,{x:dx,y:rise-bias,z:dz});
          if(!control.computedGrounded())return;
          const candidate=control.computedMovement();
          if(!grounded || dx*(candidate.x-m.x)+dz*(candidate.z-m.z)>0){
            grounded=true;
            m=candidate;
          }
        };
        // Avoid accumulating the half-skin downhill component along the
        // extended Passy incline. Keep the existing grounded fallback.
        if(avenue)retry(.0002);
        retry(skin/2);
        if(!grounded)retry(4*skin);
        if(grounded && dx*m.x+dz*m.z<.5*(dx*dx+dz*dz))retry(0);
      }
    }
    const p = body.translation();
    const step=kerbs.length && (dx || dz) && crossKerb(p,dx,dz,grounded);
    if(step){
      m=step;
      grounded=true;
    }
    body.setNextKinematicTranslation({x:p.x+m.x, y:p.y+m.y, z:p.z+m.z});
    // Only the capsule has a body. During a replay keep its collider and
    // scene queries current without advancing a full world step.
    if(kinematicReplay && replay && world.bodies.len()===1){
      body.setTranslation(body.nextTranslation(),true);
      world.propagateModifiedBodyPositionsToColliders();
      world.updateSceneQueries();
      replay.commits=(replay.commits??0)+1;
    }else world.step();
    if (grounded) downward = -.6;
    const position = body.translation();
    // Identify the supporting mesh from the foot axis after the capsule's actual sweep.
    const contact = supportAt(position,grounded);
    feet = {x:position.x, y:position.y-foot, z:position.z};
    return {...feet,grounded,...contact};
  }
  for (let i=0; i<12; i++) move(0,0);
  function reset(nextFeet) {
    feet = {x:nextFeet.x,y:nextFeet.y,z:nextFeet.z};
    const centre = {x:feet.x, y:feet.y+foot, z:feet.z};
    body.setTranslation(centre, true);
    body.setNextKinematicTranslation(centre);
    world.propagateModifiedBodyPositionsToColliders();
    world.updateSceneQueries();
    downward = -.6;
  }
  // Sweep from the last displayed point without moving the physical body.
  // Keep a 3 mm side margin and 10 mm of vertical clearance at the floor.
  let displayShape;
  const displayMargin=.003;
  function sweepDisplay(from,to) {
    return sweepPanel(from,sweepScene(from,to));
  }
  function sweepPanel(from,point) {
    if (!panel) return point;
    // The leaf lives outside Rapier. Shorten the selected segment against
    // the current replica even when a replay used historical panel poses.
    const stop=panel.step(from,point,panel.state.pose,displayMargin);
    return stop===point ? point : {...point,...stop};
  }
  let eyeShape,eyePanel;
  function sweepEye(from,to,slide=false) {
    eyeShape??=new RAPIER.Ball(eyeRadius);
    const point=sweepShape(from,to,eyeShape,0,slide);
    if(!panel || panel.state.pose.available===false) return point;
    eyePanel??=createDoorMotion(doorShape,eyeRadius,2*eyeRadius);
    const bottom=p=>({x:p.x,y:p.y-eyeRadius,z:p.z});
    const end=bottom(point);
    const stop=eyePanel.step(bottom(from),end,panel.state.pose);
    return stop===end ? point : {x:stop.x,y:stop.y+eyeRadius,z:stop.z};
  }
  function sweepScene(from,to) {
    displayShape??=new RAPIER.Capsule(halfSegment-.013,radius+displayMargin);
    return sweepShape(from,to,displayShape,foot,true);
  }
  function sweepShape(from,to,shape,lift,allowSlide) {
    const start={x:from.x,y:from.y+lift,z:from.z};
    const delta={x:to.x-from.x,y:to.y-from.y,z:to.z-from.z};
    if(Math.hypot(delta.x,delta.y,delta.z)<1e-6) return to;
    const cast=v=>world.castShape(start,{x:0,y:0,z:0,w:1},v,shape,1,true,
      undefined,undefined,capsule,body);
    const hit=cast(delta);
    if(!hit) return to;
    function travel(v,contact) {
      const t=contact ? Math.max(0,contact.toi-.001/Math.max(1e-6,Math.hypot(v.x,v.y,v.z))) : 1;
      return {...to,x:from.x+v.x*t,y:from.y+v.y*t,z:from.z+v.z*t};
    }
    const direct=travel(delta,hit);
    if(!allowSlide) return direct;
    // Test a straight tangent from the same start. A bent slide path
    // could still put the chord between consecutive frames inside a corner.
    const n=hit.normal1;
    const dot=delta.x*n.x+delta.y*n.y+delta.z*n.z;
    const tangent={x:delta.x-dot*n.x,y:delta.y-dot*n.y,z:delta.z-dot*n.z};
    if(Math.hypot(tangent.x,tangent.y,tangent.z)<1e-6) return direct;
    const slide=travel(tangent,cast(tangent));
    const remaining=p=>Math.hypot(to.x-p.x,to.y-p.y,to.z-p.z);
    return remaining(slide)<remaining(direct)?slide:direct;
  }
  function movableMesh(name, vertices, indices) {
    const desc = RAPIER.ColliderDesc.trimesh(vertices, indices);
    let collider;
    return {
      place(position, rotation) {
        if (!collider) {
          collider = world.createCollider(desc);
          surfaces.set(collider.handle, {name});
        }
        collider.setTranslation(position);
        collider.setRotation(rotation);
        world.updateSceneQueries();
      },
      hide() {
        if (!collider) return;
        surfaces.delete(collider.handle);
        world.removeCollider(collider, true);
        collider = undefined;
        world.updateSceneQueries();
      },
    };
  }
  function installBollardMotion(shape) {
    const road=mesh.shapes.find(c=>c.name==='collider/road');
    if (!road) throw Error('Chaussée de la borne absente.');
    motion=createBollardMotion(shape,road,radius);
    return motion;
  }
  const roads=mesh.shapes.filter(s=>s.name==='collider/road' || s.name==='collider/passy-avenue');
  function roadBelow(position) {
    const ray=new RAPIER.Ray(position,{x:0,y:-1,z:0});
    const hit=world.castRayAndGetNormal(ray,.79,true,undefined,undefined,capsule,body);
    const name=surfaces.get(hit?.collider.handle)?.name;
    if((name==='collider/road' || name==='collider/passy-avenue') &&
       hit.normal.y>.9 && hit.toi>=.53)return {normal:hit.normal,toi:hit.toi,name,roads};
  }
  return {move, reset, followPassy, roadBelow, sweepEye, sweepDisplay, sweepPanel, doorPanel:panel?.state, movableMesh, installBollardMotion, get position(){return body.translation()}, foot, version:RAPIER.version()};
}

export function pointOnRoute(path, metres) {
  const route = path.route;
  for (let i=1; i<route.length; i++) {
    const a=route[i-1], b=route[i];
    if (metres > b.distance_m) continue;
    const t=Math.max(0,(metres-a.distance_m)/(b.distance_m-a.distance_m));
    return [a.xz[0]*(1-t)+b.xz[0]*t,a.xz[1]*(1-t)+b.xz[1]*t,(a.y??0)*(1-t)+(b.y??0)*t];
  }
  return [...route.at(-1).xz,route.at(-1).y??0];
}
