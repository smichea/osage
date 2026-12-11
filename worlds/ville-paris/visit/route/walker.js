// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import RAPIER from '@dimforge/rapier3d-compat';

import {createDoorMotion} from './door-motion.js';
import {createBollardMotion} from './bollard-motion.js';
import {stepTime} from './prediction.js';
export {stepTime};
export const speed = 1.65;
const radius = .30;
const halfSegment = .57;
const foot = radius + halfSegment;

export async function createWalker(path, mesh, doorShape) {
  if (path.scene_sha256 !== mesh.scene_sha256) throw Error('Le trajet et les appuis proviennent de versions différentes.');
  await RAPIER.init();
  const world = new RAPIER.World({x:0, y:-9.81, z:0});
  world.timestep = stepTime;
  const surfaces = new Map();
  for (const shape of mesh.shapes) {
    const desc = RAPIER.ColliderDesc.trimesh(new Float32Array(shape.positions), new Uint32Array(shape.indices));
    surfaces.set(world.createCollider(desc).handle, shape);
  }
  const [x,z] = path.route[0].xz;
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, (path.route[0].y ?? 0)+foot+.008, z));
  const capsule = world.createCollider(RAPIER.ColliderDesc.capsule(halfSegment, radius), body);
  const control = world.createCharacterController(.008);
  control.enableSnapToGround(.065);
  world.updateSceneQueries();
  let downward = 0;
  function blockedOnGround() {
    const contacts = control.numComputedCollisions();
    if (!contacts || !control.computedGrounded()) return null;
    const normal = control.computedCollision(0).normal1;
    const climb = Math.cos(control.maxSlopeClimbAngle());
    const hits=Array.from({length:contacts},(_,i)=>control.computedCollision(i));
    if (hits.every(hit=>hit.normal1.y>climb)) return {normal, separation:0};
    // Rapier 0.12 can return a steep edge normal on the diagonal shared by two
    // coplanar triangles. Certify every witness against the actual supporting plane.
    const p=body.translation(), ray=new RAPIER.Ray(p,{x:0,y:-1,z:0});
    const floor=world.castRayAndGetNormal(ray,foot+.09,true,undefined,undefined,capsule,body);
    if (!floor || floor.normal.y<=climb || surfaces.get(floor.collider.handle)?.name!=='collider/road') return null;
    const n=floor.normal, y=p.y-floor.toi;
    for (const hit of hits) {
      const w=hit.witness1;
      if (hit.collider?.handle!==floor.collider.handle || hit.normal1.y<=0 ||
          Math.abs(n.x*(w.x-p.x)+n.y*(w.y-y)+n.z*(w.z-p.z))>.001) return null;
    }
    // Restore a sub-millimetre initial penetration if a purely tangent sweep
    // still sticks. Keep this extra motion inside the controller's skin.
    return {normal:n, separation:Math.min(control.offset(), Math.max(0,foot-floor.toi)+.0005)};
  }

  function supportAt(position) {
    const ray = new RAPIER.Ray(position,{x:0,y:-1,z:0});
    const hit=world.castRay(ray,foot+.09,true,undefined,undefined,capsule,body);
    const surface=hit && surfaces.get(hit.collider.handle);
    return {support:surface?.name ?? null,footstepMaterial:surface?.footstepMaterial,
            clearance:hit ? hit.toi-foot : null};
  }
  let motion, feet;
  const panel=doorShape && createDoorMotion(doorShape,radius,2*foot);
  function move(dx, dz, pose=panel?.state.pose) {
    const before=feet;
    const candidate=moveInScene(dx,dz);
    if (!before || !panel) return candidate;
    const final=panel.step(before,candidate,pose);
    if (final===candidate) return candidate;
    reset(final);
    const contact=supportAt(body.translation());
    return {...feet,...contact,grounded:contact.clearance!==null};
  }
  function moveInScene(dx, dz) {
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
    const p = body.translation();
    body.setNextKinematicTranslation({x:p.x+m.x, y:p.y+m.y, z:p.z+m.z});
    world.step();
    const grounded = control.computedGrounded();
    if (grounded) downward = -.6;
    const position = body.translation();
    // Identify the supporting mesh from the foot axis after the capsule's actual sweep.
    const contact = supportAt(position);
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
  return {move, reset, doorPanel:panel?.state, movableMesh, installBollardMotion, get position(){return body.translation()}, foot, version:RAPIER.version()};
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
