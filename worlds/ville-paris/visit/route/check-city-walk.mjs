// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import RAPIER from '@dimforge/rapier3d-compat';
import {inspect,gradeOffset,refineDeck,coverSweep,planeSweep} from './city-walk.mjs';
import {linearCertify} from './check-city-clearance.mjs';
import {Box3,Vector3} from 'three';
import {certify,triangleIndex,endpointBlocker,contacts,supportFace} from './city-clearance.mjs';
import {walkCapsule} from './walker.js';

function quad(name,a,b,c,d) {
  return {name,positions:[...a,...b,...c,...d],indices:[0,1,2,0,2,3]};
}

const shapes = [quad('collider/road',[-1,0,-2],[-1,0,12],[5,0,12],[5,0,-2])];
const paths = {};
for (const [name,z,width,height] of [
  ['clear',0,.75,1.9],['narrow',3,.55,2],['low',6,1,1.65],['overlap',9,1,1.65],
]) {
  const x = name === 'overlap' ? -.5 : 1.5;
  shapes.push(quad(name+'/ceiling',[x,height,z-1],[2.5,height,z-1],[2.5,height,z+1],[x,height,z+1]));
  for (const sign of [-1,1]) {
    const w=z+sign*width/2;
    shapes.push(quad(name+'/wall',[1.5,0,w],[1.5,2,w],[2.5,2,w],[2.5,0,w]));
  }
  paths[name] = {strict:true,path:[[0,0,0,z],[4,4,0,z]],bends:[[0,0,z],[4,4,z]]};
}
const {results,summary} = await inspect({scene_sha256:'fixture',shapes},paths,['collider/road']);
assert.equal(results.clear.collision,null);
assert.equal(results.clear.forward.failure,null);
assert.equal(results.clear.reverse.failure,null);
assert.equal(results.narrow.collision.hit,'narrow/wall');
assert.equal(results.low.collision.hit,'low/ceiling');
assert.equal(results.overlap.collision.initial,true);
for (const id of ['narrow','low']) {
  assert.ok(results[id].collision.station > 1 && results[id].collision.station < 1.5);
  assert.ok(results[id].forward.failure);
  assert.ok(results[id].reverse.failure);
}
assert.equal(summary.strict.both,1);
assert.equal(summary.strict.combined,1);
console.log(summary);

const all = triangleIndex(shapes);
for (const [id,route] of Object.entries(paths))
  assert.equal(certify(all,route.path,walkCapsule).clear,id === 'clear');
const slope = quad('collider/cygnes',[-1,-.25,-2],[-1,-.25,2],[5,1.25,2],[5,1.25,-2]);
const incline = [[0,0,0,0],[2,2,.5,0],[2,2,.5,0],[4,4,1,0]];
const adjusted = gradeOffset(incline);
assert.ok(adjusted.maximum > .009 && adjusted.maximum < .01);
assert.equal(gradeOffset([[0,0,0,0],[1,1,1,0]]),null);
assert.equal(gradeOffset([[0,0,0,0],[0,0,.001,0]]),null);
assert.equal(gradeOffset(paths.clear.path),null);
assert.equal(certify(triangleIndex([slope]),incline,walkCapsule).clear,false);
assert.equal(certify(triangleIndex([slope]),adjusted.path,walkCapsule).clear,true);
const wall = quad('wall',[1,0,-1],[1,0,1],[1,3,1],[1,3,-1]);
assert.equal(certify(triangleIndex([slope,wall]),adjusted.path,walkCapsule).clear,false);
const deck = quad('collider/road',[0,0,0],[0,0,8],[165,0,8],[165,0,0]);
const refined = refineDeck(deck);
let area = 0;
for (let i=0;i<refined.indices.length;i+=3) {
  const [a,b,c] = refined.indices.slice(i,i+3).map(j=>refined.positions.slice(3*j,3*j+3));
  const signed = (b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2]);
  assert.ok(signed > 0);
  area += signed/2;
  for (const [p,q] of [[a,b],[b,c],[c,a]]) assert.ok(Math.hypot(p[0]-q[0],p[2]-q[2])<=16);
}
assert.equal(area,165*8);

function coverGeometry(objects,path,budget) {
  const world = new RAPIER.World({x:0,y:0,z:0}), names = new Map();
  try {
    for (const {name,positions,indices} of objects) {
      const desc = RAPIER.ColliderDesc.trimesh(new Float32Array(positions),new Uint32Array(indices));
      names.set(world.createCollider(desc).handle,name);
    }
    world.updateSceneQueries();
    return coverSweep(world,names,path,budget);
  } finally {
    world.free();
  }
}
for (const [id,route] of Object.entries(paths))
  assert.equal(coverGeometry(shapes,route.path).clear,id === 'clear');
assert.equal(coverGeometry([slope],incline).clear,false);
assert.equal(coverGeometry([slope],adjusted.path).clear,true);
assert.equal(coverGeometry([slope],adjusted.path.slice().reverse()).clear,true);
assert.equal(coverGeometry([slope],adjusted.path,1).failure.reason,'budget');
assert.equal(coverGeometry([slope,wall],adjusted.path).failure.hit,'wall');
// A sheet near one end of a diagonal, away from both the midpoint and endpoints.
const sheet = quad('sheet',[1,0,.92],[1,0,1.08],[1,2,1.08],[1,2,.92]);
for (const sign of [-1,1]) {
  const diagonal = [[0,0,0,0],[6,4,0,4*sign]];
  const clear = sign === -1;
  for (const path of [diagonal,diagonal.slice().reverse()]) {
    assert.equal(coverGeometry([sheet],path).clear,clear);
    assert.equal(certify(triangleIndex([sheet]),path,walkCapsule).clear,clear);
  }
}

// A single overlap need not obstruct the entire tolerance disk.
const obstacle = (x,h=2) => quad('rail',[x,0,-1],[x,0,1],[x,h,1],[x,h,-1]);
const probe = object => endpointBlocker(triangleIndex([object]),[0,0,0,0],walkCapsule,.025,.09);
assert.equal(probe(obstacle(.28)),null);
assert.equal(probe(obstacle(.31)),null);
assert.equal(probe(obstacle(.04,.05)),null);
assert.equal(probe(obstacle(.275)),null);
assert.ok(Math.abs(probe(obstacle(.1)).margin-.174999)<1e-6);
assert.throws(()=>endpointBlocker([], [0,0,0,0],walkCapsule,.025,.6),/tolerance/);
const floor = quad('collider/road',[-2,0,-3],[-2,0,3],[3,0,3],[3,0,-3]);
const chord = {strict:true,path:[[0,-1,0,1],[1,0,0,1]],bends:[[0,-1,1],[1,0,1]],
  connector:true,plane:['collider/road',0]};
const rail = quad('rail',[.04,0,0],[.04,0,2],[.04,2,2],[.04,2,0]);
const test = await inspect({scene_sha256:'fixture',shapes:[floor,rail]},{chord},['collider/road']);
const approach = test.results.chord.approach;
assert.equal(approach.blocked.name,'rail');
assert.deepEqual(approach.rapier,{probes:15,overlaps:15});
assert.equal(approach.full.separation.clear,false);
assert.equal(approach.stop.remaining,.3);
assert.equal(approach.stop.forward.failure,null);
assert.equal(approach.stop.reverse.failure,null);
assert.equal(test.summary.strict.staticReplay,0);

// A level path across an incline has zero longitudinal grade but needs lift.
const cross = {path:[[0,0,0,-1],[2,0,0,1]],supportPlanes:[[slope.name,0],[slope.name,1]]};
assert.equal(gradeOffset(cross.path),null);
function planeCase(objects, route) {
  const world = new RAPIER.World({x:0,y:0,z:0}), names = new Map();
  try {
    for (const {name,positions,indices} of objects) {
      const desc = RAPIER.ColliderDesc.trimesh(new Float32Array(positions),new Uint32Array(indices));
      names.set(world.createCollider(desc).handle,name);
    }
    world.updateSceneQueries();
    return planeSweep(route,triangleIndex(objects),world,names);
  } finally {
    world.free();
  }
}
const raised = planeCase([slope],cross);
assert.equal(raised.clear,true);
assert.ok(Math.abs(raised.lift-adjusted.maximum)<1e-8);
const lid = quad('lid',[-1,1.752,-2],[1,1.752,-2],[1,1.752,2],[-1,1.752,2]);
const low = planeCase([slope,lid],cross);
assert.equal(low.separation.hit,'lid');
assert.equal(low.cover.failure.hit,'lid');
assert.equal(low.clear,false);
assert.throws(()=>planeCase([slope],{...cross,supportPlanes:[['unknown',0]]}),/unknown support/);
const steep = quad(slope.name,[-1,-1,-2],[-1,-1,2],[5,5,2],[5,5,-2]);
assert.equal(planeCase([steep],cross).reason,'grade');

// Multiple levels, partial groups, coincident surfaces and repeated shape names.
const grid = Array.from({length:37},(_,i) => {
  const x = (i*13)%31-15;
  return quad('wall',[x,0,0],[x,1,0],[x,1,1],[x,0,1]);
});
grid[0].indices.length = 3;
const tree = triangleIndex(grid);
assert.equal(tree.triangles.length,73);
assert.equal(supportFace(tree,'wall',0),tree.triangles[0]);
assert.equal(supportFace(tree,'wall',1),tree.triangles[2]);
for (const face of [-1,.5,2,NaN]) assert.equal(supportFace(tree,'wall',face),undefined);
for (let x=-16;x<=16;++x) {
  const point = new Vector3(x,1,1);
  const box = new Box3(point,point);
  assert.deepEqual([...contacts(tree,box)],tree.triangles.filter(t => t.box.intersectsBox(box)));
  const at = [0,x,0,.5];
  assert.deepEqual(endpointBlocker(tree,at,walkCapsule,.025,.09),
    endpointBlocker(tree.triangles,at,walkCapsule,.025,.09));
  const path = [at,[1,x+1,0,.5]];
  assert.deepEqual(certify(tree,path,walkCapsule),linearCertify(tree.triangles,path,walkCapsule));
}
