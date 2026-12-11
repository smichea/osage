// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import RAPIER from '@dimforge/rapier3d-compat';

import {stepTime} from './prediction.js';
export {stepTime};
export const speed = 1.65;
const radius = .30;
const halfSegment = .57;
const foot = radius + halfSegment;

export async function createWalker(path, mesh) {
  if (path.scene_sha256 !== mesh.scene_sha256) throw Error('Le trajet et les appuis proviennent de versions différentes.');
  await RAPIER.init();
  const world = new RAPIER.World({x:0, y:-9.81, z:0});
  world.timestep = stepTime;
  const owners = new Map();
  for (const shape of mesh.shapes) {
    const desc = RAPIER.ColliderDesc.trimesh(new Float32Array(shape.positions), new Uint32Array(shape.indices));
    owners.set(world.createCollider(desc).handle, shape.name);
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
    if (normal.y <= climb) return null;
    for (let i = 1; i < contacts; i++) {
      if (control.computedCollision(i).normal1.y <= climb) return null;
    }
    return normal;
  }

  function move(dx, dz) {
    downward = Math.max(downward - 9.81 * stepTime, -30);
    control.computeColliderMovement(capsule, {x:dx, y:downward*stepTime, z:dz});
    let m = control.computedMovement();
    if ((dx || dz) && m.x === 0 && m.y === 0 && m.z === 0) {
      // Rapier can exhaust its slide iterations at zero displacement against the
      // same walkable face. Retry along that face, still sweeping every collider.
      const normal = blockedOnGround();
      if (normal) {
        const rise = -(dx*normal.x + dz*normal.z) / normal.y;
        control.computeColliderMovement(capsule, {x:dx, y:rise, z:dz});
        m = control.computedMovement();
      }
    }
    const p = body.translation();
    body.setNextKinematicTranslation({x:p.x+m.x, y:p.y+m.y, z:p.z+m.z});
    world.step();
    const grounded = control.computedGrounded();
    if (grounded) downward = -.6;
    const position = body.translation();
    // Identify the supporting mesh from the foot axis after the capsule's actual sweep.
    const ray = new RAPIER.Ray(position, {x:0,y:-1,z:0});
    const hit = world.castRay(ray, foot+.09, true, undefined, undefined, capsule, body);
    return {x:position.x, y:position.y-foot, z:position.z, grounded,
            support:hit ? owners.get(hit.collider.handle) : null,
            clearance:hit ? hit.toi-foot : null};
  }
  for (let i=0; i<12; i++) move(0,0);
  function reset(feet) {
    const centre = {x:feet.x, y:feet.y+foot, z:feet.z};
    body.setTranslation(centre, true);
    body.setNextKinematicTranslation(centre);
    world.propagateModifiedBodyPositionsToColliders();
    world.updateSceneQueries();
    downward = -.6;
  }
  function movableMesh(name, positions, indices) {
    const vertices = new Float32Array(positions.count * 3);
    for (let i = 0; i < positions.count; i++) {
      vertices.set([positions.getX(i), positions.getY(i), positions.getZ(i)], i * 3);
    }
    const desc = RAPIER.ColliderDesc.trimesh(vertices, Uint32Array.from(indices.array));
    let collider;
    return {
      place(position, rotation) {
        if (!collider) {
          collider = world.createCollider(desc);
          owners.set(collider.handle, name);
        }
        collider.setTranslation(position);
        collider.setRotation(rotation);
        world.updateSceneQueries();
      },
      hide() {
        if (!collider) return;
        owners.delete(collider.handle);
        world.removeCollider(collider, true);
        collider = undefined;
        world.updateSceneQueries();
      },
    };
  }
  return {move, reset, movableMesh, get position(){return body.translation()}, foot, version:RAPIER.version()};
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
