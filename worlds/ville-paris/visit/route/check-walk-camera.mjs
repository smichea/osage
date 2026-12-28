// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createWalker,walkCamera,walkNear} from './walker.js';

const module=await WebAssembly.compile(await readFile(process.argv[2] ??
  'target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm'));
const quad=(name,positions)=>({name,positions,indices:[0,1,2,0,2,3]});
const road=quad('collider/road',[-12,0,-12,-12,0,12,12,0,12,12,0,-12]);
const wall=quad('wall',[-6,0,3,6,0,3,6,4,3,-6,4,3]);
const ceiling=quad('ceiling',[-6,2.4,-5,6,2.4,-5,6,2.4,3,-6,2.4,3]);
const walker=await createWalker({route:[{xz:[1,-1]}]}, {shapes:[road,wall,ceiling]},
  {module,spec:{hinge:[0,0,0],size:[2,2.7,.04],frame_yaw_deg:0,angle_deg:-90}});
const camera=walkCamera(walker);
const feet=(x,z)=>({x,y:0,z});
const saved=walker.position;
const pose=(open,revision)=>walker.doorPanel.observe({id:'grenelle-door',open,revision},7n);
for(const aspect of [1,16/9,32/9,8]) {
  const near=walkNear(aspect);
  assert(near<=.1 && Math.hypot(near,near*Math.tan(32*Math.PI/180)*Math.hypot(1,aspect))<=.200001);
}
const behind=camera.sample(feet(1,-1),0,0,true,0);
assert(Math.abs(behind.z+.22)<.002,'unknown leaf must block the arm');
pose(false,1n);
const blocked=camera.sample(feet(1,1),0,0,false,16);
assert(blocked.z<-.219,'a corrected pose must not cross a closed panel');
pose(true,2n);
assert.equal(camera.sample(feet(1,1),0,0,false,32).z,1);
assert(camera.sample(feet(-1,1),0,0,false,48).x>.219,'rotated leaf');
camera.reset();
assert.equal(camera.sample(feet(-1,1),0,0,false,64).x,-1);
const against=camera.sample(feet(-1,2.6),0,0,true,1064);
assert(against.z>2.79 && against.z<=2.801,'shorten the arm against a wall');
const lifted=camera.sample(feet(-1,2.6),0,-1.3,true,2064);
assert(lifted.y>2.19 && lifted.y<=2.201,'ceiling clearance');
const low=camera.sample(feet(-1,1),0,1.3,true,3064);
assert(low.y>=.199 && low.y<.21,'floor clearance');
camera.reset();
camera.sample(feet(2,1),0,0,false,0);
const through=camera.sample(feet(3,5),0,0,false,16);
assert(through.z<=2.801 && through.z>=1,'a long correction must not tunnel through the wall');
assert.deepEqual(walker.position,saved,'camera queries must not advance the body');

function follow(hz) {
  camera.reset();
  camera.sample(feet(-3,-4),0,0,true,0);
  for(let i=1;i<=hz/5;i++) camera.sample(feet(-2.9,-4),0,0,true,i*1000/hz);
  return camera.position.x;
}
assert(Math.abs(follow(30)-follow(120))<1e-10);
assert(Math.abs(follow(60)-(-2.9-.1*Math.exp(-2.4)))<1e-10);
console.log('Camera sweeps, door poses, near corners, reset and 30/60/120 Hz damping passed.');
