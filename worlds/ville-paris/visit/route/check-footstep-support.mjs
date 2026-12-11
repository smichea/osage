// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Send ordinary 60 Hz walking input across two adjacent Rapier triangle meshes.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {FootstepCadence, WalkPrediction} from './prediction.js';
import {createWalker} from './walker.js';

const path={scene_sha256:'contact-test',route:[{xz:[.2,-.755],y:0}]};
function floor(name,lo,hi,footstepMaterial) {
  return {name,footstepMaterial,positions:[-2,0,lo,-2,0,hi,2,0,hi,2,0,lo],indices:[0,1,2,0,2,3]};
}
async function world(shapes) {
  return createWalker(path,{scene_sha256:path.scene_sha256,shapes});
}

async function crosses(surfaces) {
  const walker=await world(surfaces);
  const strikes=[];
  for(const direction of [1,-1]){
    const fresh=new FootstepCadence();
    const actor=new WalkPrediction(walker,BigInt(2+direction),{x:.2,y:.008,z:-direction*.755,applied:0n});
    for(let n=1;n<=40;n++){
      const before=actor.position;
      actor.step({right:0,forward:-direction,heading:0});
      const after=actor.position;
      const id=fresh.advance(before,after,true);
      if(id){
        assert.equal(id,1);
        assert(before.z*direction<0 && after.z*direction>0,'physical threshold must straddle the material boundary');
        assert.equal(after.support,surfaces[direction===1?1:0].name);
        strikes.push(fresh.material);
      }
    }
    assert.equal(fresh.id,1);
    const before=[fresh.id,fresh.metres,fresh.material];
    // A server correction to the opposite side replays the pending inputs.
    actor.reconcile({applied:25n,x:.2,y:.008,z:-direction*1.3});
    assert.equal(Math.sign(actor.position.z),-direction);
    assert.deepEqual([fresh.id,fresh.metres,fresh.material],before);
    fresh.reset();
    assert.deepEqual([fresh.id,fresh.metres,fresh.material],[0,0,'asphalt']);
  }
  return strikes;
}
// Neither the collider names nor their coordinates encode a sound. In particular,
// swapping labels on identical triangles must swap both measured strikes.
const labels=(a,b)=>[floor('floor-a',-2,0,a),floor('floor-b',0,2,b)];
assert.deepEqual(await crosses(labels('asphalt','paving')),['paving','asphalt']);
assert.deepEqual(await crosses(labels('paving','asphalt')),['asphalt','paving']);
assert.deepEqual(await crosses(labels(undefined,'unknown')),['asphalt','asphalt']);

const inAir=new FootstepCadence();
for(let step=0;step<120;step++){
  assert.equal(inAir.advance({x:0,z:0},{x:0,z:.02,grounded:false,footstepMaterial:'paving'},true),0);
}
assert.equal(inAir.metres,0);

if(process.argv[2]){
  const module=await WebAssembly.compile(await readFile(process.argv[2]));
  const walker=await world([floor('collider/road',-2,2,'paving')]);
  const motion=walker.installBollardMotion({
    module, spec:{anchor_m:[0,0,0],detached_pivot_m:[0,0,.3],detached_rotation_xyzw:[0,0,0,1]},
    vertices:[-.05,0,0,.05,0,0,.05,.8,0,-.05,.8,0], indices:[0,1,2,0,2,3],
    floor:{cell:.25,rows:16,columns:16,origin:[-2,-2],heights:new Float32Array(256)},
  });
  for(const detached of [false,true]){
    motion.select(detached);
    const from={x:.25,y:.008,z:.12};
    walker.reset(from);
    const expected=motion.step(from,.01,0);
    assert(expected,'test must exercise the shared Wasm result');
    const after=walker.move(.01,0);
    assert.deepEqual([after.x,after.y,after.z],[expected.x,expected.y,expected.z]);
    assert.equal(after.grounded,true);
    assert.equal(after.support,'collider/road');
    assert.equal(after.footstepMaterial,'paving');
  }
}
console.log('Perpendicular Rapier crossings follow the landing shape in both directions; swapped and old labels, airborne, ACK and actor reset pass.'+
  (process.argv[2]?' Anchored and detached Wasm placements report the physical road material.':''));
