// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Geometric measurement only. The ordinary visit walker supplies the foot trajectory.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import * as T from 'three';

import {FootstepCadence} from './prediction.js';
import {installDoor} from './door-mesh.js';
import {createWalker, stepTime, walkCamera, walkNear} from './walker.js';

const [input, wasm, output, mode, cameraMode, nativeCamera, reference, traceFlag] = process.argv.slice(2);
assert(['physical', 'registered-grid'].includes(mode));
const data = JSON.parse(await readFile(input));
const {route, contact, courtyard, bollard, walkHeader} = data;
const v = (a) => new T.Vector3().fromArray(a);
const triangle = (a, b, c) => new T.Triangle(a, b, c);
const buildingName = 'collider/' + courtyard.building;
const building = contact.shapes.find(s => s.name === buildingName);
assert(building, 'missing mapped building');
const roofY = Math.max(...building.positions.filter((_, i) => i % 3 === 1));
const groups = new Map();
function add(group, mesh, indices, a, b, c) {
  const tri = triangle(a, b, c);
  if (tri.getArea() === 0) return;
  const box = new T.Box3().setFromPoints([a, b, c]);
  if (!groups.has(group)) groups.set(group, []);
  groups.get(group).push({tri, box, mesh, indices});
}
function append(source, s) {
  const vs = [];
  for (let i = 0; i < s.positions.length; i += 3) vs.push(new T.Vector3().fromArray(s.positions, i));
  for (let i = 0; i < s.indices.length; i += 3) {
    const [a, b, c] = [vs[s.indices[i]], vs[s.indices[i + 1]], vs[s.indices[i + 2]]];
    const up = Math.abs(T.Triangle.getNormal(a, b, c, new T.Vector3()).y);
    let kind = 'other';
    if (s.name === 'collider/courtyard-floor') kind = 'courtyard floor';
    if (s.name === 'collider/courtyard-passage') kind = up > .5 ? 'passage ceiling' : 'passage walls';
    if (s.name === buildingName) {
      const roof = [a, b, c].every(p => Math.abs(p.y - roofY) < .001);
      kind = roof ? 'roof around courtyard' :
          up > .5 ? 'other building horizontal faces' :
                    'courtyard building walls';
    }
    if (s.name.startsWith('furnish/')) kind = 'decoration';
    add(source + '/' + kind, s.name, i / 3, a, b, c);
  }
}
data.visual.forEach(s => append('visual', s));
contact.shapes.forEach(s => append('contact', s));
for (const source of ['visual', 'contact']) {
  for (const required
           of ['passage walls', 'passage ceiling', 'courtyard floor', 'roof around courtyard',
               'courtyard building walls']) {
    assert(groups.has(source + '/' + required), 'missing triangle coverage: ' + source + '/' + required);
  }
}

// Include the door frame and closed leaf as drawn by the ordinary visit.
const scene = new T.Scene();
installDoor(scene, data.door);
scene.updateMatrixWorld(true);
scene.traverse(o => {
  if (!o.isMesh) return;
  const {index, attributes: {position}} = o.geometry;
  const vertices = Array.from(
      {length: position.count},
      (_, i) => new T.Vector3().fromBufferAttribute(position, i).applyMatrix4(o.matrixWorld));
  for (let i = 0; i < index.count; i += 3)
    add('props/closed door', 'door', i / 3, ...[0, 1, 2].map(k => vertices[index.getX(i + k)]));
});
const post = data.post;
assert.equal(post.length, 1);
const postRot = new T.Quaternion().fromArray(bollard.detached_rotation_xyzw);
const postShift = v(bollard.detached_pivot_m);
for (let i = 0; i < post[0].indices.length; i += 3) {
  add('props/detached bollard', 'bollard', i / 3,
      ...[0, 1, 2].map(
          k => new T.Vector3()
                   .fromArray(post[0].positions, 3 * post[0].indices[i + k])
                   .applyQuaternion(postRot)
                   .add(postShift)));
}

function tree(rows) {
  const box = new T.Box3();
  for (const r of rows) box.union(r.box);
  if (rows.length <= 8) return {box, rows};
  const size = box.getSize(new T.Vector3());
  const axis = size.x > size.y && size.x > size.z ? 'x' : size.y > size.z ? 'y' : 'z';
  rows.sort((a, b) => (a.box.min[axis] + a.box.max[axis]) - (b.box.min[axis] + b.box.max[axis]));
  const mid = Math.floor(rows.length / 2);
  return {box, left: tree(rows.slice(0, mid)), right: tree(rows.slice(mid))};
}
async function visitWalker() {
  const walker = await createWalker(route, contact);
  const {positions, indices} = post[0];
  const vertices = Float32Array.from(positions), ix = Uint32Array.from(indices);
  walker.movableMesh(bollard.id, vertices, ix).place(postShift, postRot);
  const module = await WebAssembly.compile(await readFile(wasm));
  const floor = {...walkHeader, heights: Float32Array.from(walkHeader.heights, h => h === null ? NaN : h)};
  walker.installBollardMotion({module, spec: bollard, vertices, indices: ix, floor}).select(true);
  return walker;
}
const physical = mode === 'physical' ? await visitWalker() : null;

const join = route.route.findIndex(
    s => Math.hypot(s.xz[0] - courtyard.route_xz[0][0], s.xz[1] - courtyard.route_xz[0][1]) < .001);
assert(join > 0);
const approach = [...route.route.slice(1, join + 1).map(s => s.xz), ...courtyard.route_xz.slice(1)];
const start = route.route[0].xz;
const end = courtyard.passy_xz;
assert(Array.isArray(end) && end.length === 2);
const legs = [
  ['court', approach], ['court-return', [...approach.slice(0, -1).reverse(), start]], ['passy', [end]],
  ['passy-return', [start]]
];
const eyeHeight = 1.65;
const near = .10, fov = 64, aspect = 16 / 9;
const halfHeight = near * Math.tan(T.MathUtils.degToRad(fov / 2));
const radius = Math.hypot(near, halfHeight, halfHeight * aspect);
// Independently project the authored XZ centreline to the published region grid.
function terrain(x, z) {
  const {origin, cell, columns, rows, heights} = walkHeader;
  const gx = (x - origin[0]) / cell, gz = (z - origin[1]) / cell;
  const at = (c, r) => c >= 0 && r >= 0 && c < columns && r < rows ? heights[r * columns + c] : null;
  const own = at(Math.floor(gx), Math.floor(gz));
  assert(Number.isFinite(own), 'route missing grid support at ' + [x, z]);
  const c = Math.floor(gx - .5), r = Math.floor(gz - .5), fx = gx - .5 - c, fz = gz - .5 - r;
  let sum = 0, weight = 0;
  for (const [dc, dr, w] of [
           [0, 0, (1 - fx) * (1 - fz)], [1, 0, fx * (1 - fz)], [0, 1, (1 - fx) * fz], [1, 1, fx * fz]]) {
    const h = at(c + dc, r + dr);
    if (Number.isFinite(h) && Math.abs(h - own) <= .4) {
      sum += h * w;
      weight += w;
    }
  }
  return {x, z, y: weight ? sum / weight : own, grounded: true, support: 'visit walk grid'};
}
let state = mode === 'physical' ? physical.move(0, 0) : terrain(...start);
assert.equal(walkNear(aspect,fov),near);
const camera=walkCamera(physical ?? await createWalker(route,contact));
const eyes=[], stations=[], anchors=[];
const feetTrace=physical && !nativeCamera && cameraMode==='eyes' && traceFlag==='--trace';
const cadence=new FootstepCadence(), strikes=[], feet=[];
function recordFeet(previous) {
  const shape=contact.shapes.findIndex(row=>row.name===state.support);
  assert(shape>=0 && shape<32768,'unmapped support '+state.support);
  feet.push([state.x,state.y,state.z,shape+(state.grounded?32768:0)]);
  if(!previous) return;
  const id=cadence.advance(previous,state,true);
  if(id) strikes.push({id,sample:eyes.length,speed:cadence.speed,material:cadence.material});
}
if(feetTrace) recordFeet();
function sample(goal) {
  const yaw=Math.atan2(state.x-goal[0],state.z-goal[1]);
  if(nativeCamera) anchors.push([state.x,state.y+eyeHeight,state.z,yaw]);
  return new T.Vector3().copy(camera.sample(state,yaw,0,cameraMode==='follow',eyes.length*1000/60));
}
eyes.push(sample(approach[0]));
let maxStep = 0, total = 0;
const ground = {
  unsupported: 0,
  not_grounded: 0,
  first_unsupported: null
};
for (const [leg, goals] of legs) {
  for (const goal of goals) {
    let previousDistance = Infinity;
    for (let i = 0;; i++) {
      const dx = goal[0] - state.x, dz = goal[1] - state.z, d = Math.hypot(dx, dz);
      if (d <= .018) break;
      if (i % 180 === 0) {
        assert(previousDistance - d > .01, 'physical walker blocked ' + JSON.stringify({
          leg,
          goal,
          state,
          ground,
          i,
          d,
          previousDistance,
          sample: eyes.length,
          previous: eyes.at(-180)
        }));
        previousDistance = d;
      }
      assert(eyes.length < 60000, 'route did not converge');
      const scale = Math.min(1, 1.4 * stepTime / d);
      const previous=state;
      state = mode === 'physical' ? physical.move(dx * scale, dz * scale) :
                                    terrain(state.x + dx * scale, state.z + dz * scale);
      if(feetTrace) recordFeet(previous);
      if (!state.grounded) ground.not_grounded++;
      if (!state.support) {
        ground.unsupported++;
        ground.first_unsupported ??= {leg, sample: eyes.length, state};
      }
      eyes.push(sample(goal));
    }
    stations.push(
        {leg, requested: goal, feet:[state.x,state.y,state.z], sample: eyes.length - 1, eye: eyes.at(-1).toArray(), support: state.support});
  }
}
let browserDifference;
if(nativeCamera) {
  // Feed the same eye anchors to the production Rust rig. Check its output
  // independently against the complete visual scene below.
  const triangles=[];
  for(const [name,rows] of groups) if(!name.startsWith('visual/')) {
    for(const {tri} of rows) triangles.push([tri.a.toArray(),tri.b.toArray(),tri.c.toArray()]);
  }
  const run=spawnSync(nativeCamera,[],{
    input:JSON.stringify({anchors,triangles,follow:cameraMode==='follow'}),
    maxBuffer:16*1024*1024,encoding:'utf8',
  });
  if(run.error) throw run.error;
  assert.equal(run.status,0,run.stderr);
  const native=JSON.parse(run.stdout);
  assert.equal(native.length,eyes.length);
  browserDifference=0;
  native.forEach((point,i)=>{
    assert(point.length===3 && point.every(Number.isFinite));
    const at=v(point);
    browserDifference=Math.max(browserDifference,eyes[i].distanceTo(at));
    eyes[i]=at;
  });
  for(const station of stations) station.eye=eyes[station.sample].toArray();
}
for(let i=1;i<eyes.length;i++) {
  const step=eyes[i].distanceTo(eyes[i-1]);
  maxStep=Math.max(maxStep,step);
  total+=step;
}
if (mode === 'physical')
  assert(
      stations
          .find(
              s => s.leg === 'court' &&
                  Math.hypot(s.feet[0] - courtyard.arrival_xz[0], s.feet[2] - courtyard.arrival_xz[1]) < .018)
          ?.support === 'collider/' + courtyard.support_id);
assert(maxStep < .05, JSON.stringify({maxStep, ground}));
const hash = createHash('sha256');
const bytes = Buffer.alloc(24);
const trace = traceFlag === '--trace' ? Buffer.alloc(24 * eyes.length) : null;
for (const [index, p] of eyes.entries()) {
  [p.x, p.y, p.z].forEach((x, i) => bytes.writeDoubleLE(x, 8 * i));
  hash.update(bytes);
  if (trace) bytes.copy(trace, index * 24);
}
const trajectory = hash.digest('hex');
const shapeHash = createHash('sha256').update(JSON.stringify(contact.shapes)).digest('hex');
if (reference) {
  const previous = JSON.parse(await readFile(reference));
  assert.equal(previous.path_mode, mode);
  assert.equal(previous.camera_backend ?? 'browser',nativeCamera?'native':'browser');
  assert.equal(previous.camera_mode ?? 'eyes',cameraMode);
  assert.equal(previous.contact_shapes_sha256, shapeHash, 'decoration changed physics');
  assert.equal(trajectory, previous.trajectory_sha256, 'decoration changed the registered path');
  assert(groups.has('visual/decoration'), 'missing dressed scenery');
}

// For each group find the closest actual triangle to ANY sampled eye. Pruning
// at the smallest distance already measured preserves the exact pair of witnesses.
const scratch = new T.Vector3();
function clearance(rows) {
  const root = tree([...rows]);
  let best = Infinity, witness;
  function search(node, eye, i) {
    if (node.box.distanceToPoint(eye) >= best) return;
    if (!node.rows) {
      const dl = node.left.box.distanceToPoint(eye), dr = node.right.box.distanceToPoint(eye);
      search(dl < dr ? node.left : node.right, eye, i);
      search(dl < dr ? node.right : node.left, eye, i);
      return;
    }
    for (const r of node.rows) {
      if (r.box.distanceToPoint(eye) >= best) continue;
      r.tri.closestPointToPoint(eye, scratch);
      const d = scratch.distanceTo(eye);
      if (d < best) {
        best = d;
        witness =
            {sample: i, eye: eye.toArray(), surface: scratch.toArray(), node: r.mesh, triangle: r.indices};
      }
    }
  }
  for (const [i, eye] of eyes.entries()) search(root, eye, i);
  // The distance to any fixed set is 1-Lipschitz. Every point on a straight
  // segment lies within half its length of one of the two measured endpoints.
  return {
    triangles: rows.length,
    minimum_sample_m: best,
    continuous_lower_bound_m: best - maxStep / 2,
    witness
  };
}
function legForSample(i) {
  return stations.find(station => station.sample >= i).leg;
}
const distances = Object.fromEntries([...groups].map(([name, rows]) => [name, clearance(rows)]));
for (const r of Object.values(distances)) r.witness.leg = legForSample(r.witness.sample);
const all = [...groups.values()].flat();
// A clear ray from the initial eye to infinity supplies an exterior starting
// point even for a closed shell; unsigned distance alone cannot establish this.
const dirs = [
  [0, 1, 0], [0, 1, 1], [0, 1, -1], [1, 1, 0], [-1, 1, 0], [1, .5, 1], [-1, .5, 1], [-1, .5, -1], [1, .5, -1]
];
const sky = dirs.find(dir => {
  const ray = new T.Ray(eyes[0], v(dir).normalize());
  return all.every(({tri}) => ray.intersectTriangle(tri.a, tri.b, tri.c, false, scratch) === null);
});
assert(sky, 'could not certify an exterior starting eye');

// Close the verified open entrance using its two lowest jamb corners, extending
// to the existing ceiling. Check a real segment crossing as well as sample distance.
const shell = contact.shapes.find(s => s.name === 'collider/courtyard-passage');
const pts = [];
for (let i = 0; i < shell.positions.length; i += 3) pts.push(new T.Vector3().fromArray(shell.positions, i));
const lowY = Math.min(...pts.map(p => p.y)), jamb = courtyard.route_xz.at(-2);
const low = [...new Map(pts.filter(p => p.y === lowY).map(p => [p.toArray().join(','), p])).values()];
low.sort((a, b) => Math.hypot(a.x - jamb[0], a.z - jamb[1]) - Math.hypot(b.x - jamb[0], b.z - jamb[1]));
const [a, b] = low;
const top = p => pts.find(q => q.x === p.x && q.z === p.z && q.y > p.y);
const centre = v([courtyard.arrival_xz[0] - jamb[0], 0, courtyard.arrival_xz[1] - jamb[1]]).normalize();
const projectedWidth = Math.abs((a.x - b.x) * centre.z - (a.z - b.z) * centre.x);
assert(Math.abs(projectedWidth - courtyard.authored_clear_width_m) < .01);
assert(top(a) && top(b));
const seal = [triangle(a, b, top(b)), triangle(a, top(b), top(a))];
const sealRows = seal.map(
    (tri, i) =>
        ({tri, mesh: 'sealed portal', indices: i, box: new T.Box3().setFromPoints([tri.a, tri.b, tri.c])}));
const negative = clearance(sealRows), crossings = [];
for (let i = 1; i < eyes.length; i++) {
  const length = eyes[i].distanceTo(eyes[i - 1]);
  if (!length) continue;
  const ray = new T.Ray(eyes[i - 1], eyes[i].clone().sub(eyes[i - 1]).normalize());
  if (seal.some(
          t => ray.intersectTriangle(t.a, t.b, t.c, false, scratch) &&
              scratch.distanceTo(eyes[i - 1]) <= length))
    crossings.push(i);
}
const min = Math.min(...Object.values(distances).map(r => r.continuous_lower_bound_m));
const report = {
  manifest: data.manifest,
  path_mode: mode,
  camera_mode: cameraMode,
  camera_backend: nativeCamera?'native':'browser',
  max_browser_difference_m:browserDifference,
  contact_shapes_sha256: shapeHash,
  trajectory_sha256: trajectory,
  hz: 60,
  samples: eyes.length,
  path_length_m: total,
  max_step_m: maxStep,
  eye_height_m: eyeHeight,
  near_m: near,
  vertical_fov_deg: fov,
  aspect,
  near_corner_radius_m: radius,
  clear_start_ray: sky,
  ground,
  continuous_clearance_lower_bound_m: min,
  near_plane_margin_m: min - radius,
  distances,
  stations,
  closed_portal: {...negative, intersected_segments: crossings}
};
if (trace) {
  await writeFile(output + '.xyz', trace);
  const digest = async path => createHash('sha256').update(await readFile(path)).digest('hex');
  report.walker_sha256 = await digest(new URL('./walker.js', import.meta.url));
  report.oracle_sha256 = await digest(new URL(import.meta.url));
  if (mode === 'physical') report.wasm_sha256 = await digest(wasm);
  if(feetTrace) {
    const raw=Buffer.alloc(26*feet.length);
    feet.forEach(([x,y,z,flags],i)=>{
      raw.writeDoubleLE(x,26*i);
      raw.writeDoubleLE(y,26*i+8);
      raw.writeDoubleLE(z,26*i+16);
      raw.writeUInt16LE(flags,26*i+24);
    });
    await writeFile(output+'.feet',raw);
    report.footsteps={feet_sha256:createHash('sha256').update(raw).digest('hex'),
      cadence_sha256:await digest(new URL('./prediction.js',import.meta.url)),strikes};
  }
  if (nativeCamera) report.native_sha256 = await digest(nativeCamera);
}
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
assert(
    negative.minimum_sample_m < radius && crossings.some(i => legForSample(i) === 'court') &&
        crossings.some(i => legForSample(i) === 'court-return'),
    'closed portal failed to reject outbound and return');
assert.equal(ground.unsupported, 0, 'route lost ground support');
if(nativeCamera) assert(browserDifference<.001,
    'native eye diverged by at least one sweep skin from browser eye: '+browserDifference);
assert(min > radius, 'registered near plane approaches a solid; see receipt ' + output);
console.log(JSON.stringify({
  manifest: data.manifest,
  samples: eyes.length,
  lower_bound_m: min,
  near_plane_margin_m: min - radius,
  closed_portal_crossings: crossings.length
}));
