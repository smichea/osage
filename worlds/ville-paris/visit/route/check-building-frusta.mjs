// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {basename, dirname, resolve} from 'node:path';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {batchBuildings} from './building-batches.js';
import {createWalker, pointOnRoute, speed, stepTime} from './walker.js';

const [manifestPath, pairedPath, output, sweepOutput, selectionsPath] = process.argv.slice(2);
assert(output, 'Usage: node check-building-frusta.mjs MANIFEST PAIRED_BUILDING_BATCHES_JSON OUTPUT_JSON [CELL_SWEEP_JSON [SELECTED_POSES_JSON]]');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const manifestBytes = await readFile(manifestPath), pairedBytes = await readFile(pairedPath);
const digest = hash(manifestBytes), paired = JSON.parse(pairedBytes);
assert.equal(digest, basename(manifestPath, '.json'));
assert.equal(digest, paired.digest);
const {files} = JSON.parse(manifestBytes);
async function asset(name, expectedSha) {
  const {path, sha256} = files[name];
  assert.equal(sha256, expectedSha);
  const bytes = await readFile(resolve(dirname(manifestPath), '..', path));
  assert.equal(hash(bytes), sha256);
  return bytes;
}

const {candidate} = paired;
const [visual, routeBytes, contactBytes] = await Promise.all([
  asset('visual', candidate.visual), asset('route', candidate.route), asset('contact', candidate.contacts)
]);
const route = JSON.parse(routeBytes), contact = JSON.parse(contactBytes);
// No pixels are sampled in this replay. Keep the loader's material instances
// and mesh geometry while avoiding the browser-only image decoders.
const gltf = await new GLTFLoader().register(() => ({
  name: 'skip-image-decode-for-frustum-test',
  loadTexture: async () => new THREE.Texture()
})).parseAsync(visual.buffer.slice(visual.byteOffset, visual.byteOffset + visual.byteLength), '');
const ids = new Set(candidate.originalIds);
const sourceNodes = new Map();
gltf.scene.traverseVisible(node => {
  if (ids.has(node.userData.sourceId) && node.name === 'collider' + node.userData.sourceId) {
    assert(!sourceNodes.has(node.userData.sourceId));
    sourceNodes.set(node.userData.sourceId, node);
  }
});
assert.equal(sourceNodes.size, ids.size);
const originals = [...sourceNodes.values()];
const abort = new AbortController();
batchBuildings(gltf, abort.signal);
const batches = [];
gltf.scene.traverseVisible(node => { if (node.userData.buildingSourceIds) batches.push(node); });
assert.deepEqual(batches.map(m => m.userData.buildingSourceIds), candidate.batches);
const batched = [...originals.filter(m => m.visible), ...batches];
gltf.scene.updateWorldMatrix(true, true);
function triangles(mesh) {
  const g = mesh.geometry;
  // A visible qualifying primitive issues one opaque indexed draw.
  assert(g.index && !g.groups.length && g.drawRange.start === 0 && g.drawRange.count >= g.index.count);
  assert(mesh.frustumCulled && mesh.material.visible && !mesh.material.transparent && mesh.material.side === THREE.FrontSide);
  return g.index.count / 3;
}
const costs = new Map([...originals, ...batches].map(m => [m, triangles(m)]));
const camera = new THREE.PerspectiveCamera(64, 1280 / 720, .1, 900);
const projection = new THREE.Matrix4(), frustum = new THREE.Frustum();
function compare(meshes = batched) {
  camera.updateMatrixWorld();
  projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  frustum.setFromProjectionMatrix(projection, THREE.WebGLCoordinateSystem, camera.reversedDepth);
  const survives = m => camera.layers.test(m.layers) && m.intersectsFrustum(frustum);
  const draw = meshes => {
    const drawn = meshes.filter(survives);
    return {meshes: drawn, calls: drawn.length, triangles: drawn.reduce((n, m) => n + costs.get(m), 0)};
  };
  return {before: draw(originals), after: draw(meshes)};
}

const controls = {};
for (const [name, view] of Object.entries(candidate.views)) {
  assert.deepEqual([view.w, view.h, view.fov], [1280, 720, camera.fov]);
  camera.position.fromArray(view.eye);
  camera.quaternion.fromArray(view.orientation);
  const result = compare();
  for (const key of ['before','after']) {
    const {calls, triangles, meshes} = result[key];
    assert.deepEqual([calls, triangles], [view[key].buildingCalls, view[key].buildingTriangles]);
    assert.deepEqual(meshes.map(m => m.name).sort(), [...view[key].submitted].sort());
  }
  controls[name] = {before: [result.before.calls, result.before.triangles], after: [result.after.calls, result.after.triangles]};
}

const walker = await createWalker(route, contact);
let feet = walker.move(0, 0), progress = 0, segment = 1;
const routeFeet = [], samples = [];
const end = route.route.at(-1).distance_m;
const headings = {forward: 0, right: -Math.PI / 2, backward: Math.PI, left: Math.PI / 2};
const extremes = {};
while (progress < end - 1e-8) {
  progress = Math.min(end, progress + speed * stepTime);
  const next = pointOnRoute(route, progress), dx = next[0] - feet.x, dz = next[1] - feet.z;
  const scale = Math.min(1, (speed + .15) * stepTime / Math.max(1e-8, Math.hypot(dx, dz)));
  feet = walker.move(dx * scale, dz * scale);
  routeFeet.push([feet.x, feet.y, feet.z, feet.support, feet.grounded]);
  while (segment < route.route.length - 1 && progress > route.route[segment].distance_m) segment++;
  const a = route.route[segment - 1].xz, b = route.route[segment].xz;
  const heading = Math.atan2(a[0] - b[0], a[1] - b[1]);
  camera.position.set(feet.x, feet.y + 1.65, feet.z);
  const row = {step: routeFeet.length, metres: progress, segment, eye: camera.position.toArray(), heading};
  for (const [direction, offset] of Object.entries(headings)) {
    camera.rotation.set(.03, heading + offset, 0, 'YXZ');
    const {before, after} = compare();
    row[direction] = [before.calls, after.calls, before.triangles, after.triangles];
    const extra = after.triangles - before.triangles;
    if (!extremes[direction] || extra > extremes[direction].extraTriangles) {
      const individual = new Set(before.meshes.map(m => m.userData.sourceId));
      const clustered = new Set(after.meshes.flatMap(m => m.userData.buildingSourceIds ?? [m.userData.sourceId]));
      const additional = [...clustered].filter(id => !individual.has(id));
      const omitted = [...individual].filter(id => !clustered.has(id));
      const costOf = list => list.reduce((n, id) => n + costs.get(sourceNodes.get(id)), 0);
      assert.equal(costOf(additional) - costOf(omitted), extra);
      extremes[direction] = {step: row.step, metres: progress, segment, eye: row.eye, yaw: heading + offset,
        counts: row[direction], extraTriangles: extra, additional, omitted};
    }
  }
  samples.push(row);
}
const walkHash = hash(JSON.stringify({routeFeet, wallFeet: candidate.walk.wallSteps}));
assert.equal(routeFeet.length, candidate.walk.routeSteps);
assert.equal(walkHash, candidate.walk.sha256, 'the route traversal differs from the live-page control');

const statistics = {};
function distribution(values) {
  values.sort((a, b) => a - b);
  const at = p => values[Math.ceil(p * values.length) - 1];
  return {min: values[0], median: at(.5), p95: at(.95), max: values.at(-1)};
}
for (const name of Object.keys(headings)) {
  const counts = samples.map(row => row[name]);
  const changes = counts.map(([, , a, b]) => b - a);
  statistics[name] = {extraTriangles: distribution(changes), extraTriangleSamples: changes.filter(x => x > 0).length,
    extraCallSamples: counts.filter(([a,b]) => b > a).length,
    drawWithNoOriginal: counts.filter(([a,b]) => a === 0 && b > 0).length,
    sameTriangleSamples: changes.filter(x => x === 0).length, fewerTriangleSamples: changes.filter(x => x < 0).length,
    callsSaved: distribution(counts.map(([a,b]) => a - b)), worst: extremes[name]};
}
abort.abort();
await writeFile(output, JSON.stringify({manifest: digest, pairedReceiptSha256: hash(pairedBytes),
  visual: files.visual.sha256, contacts: files.contact.sha256, route: files.route.sha256, walkHash,
  threeRevision: THREE.REVISION, steps: samples.length, eyeHeight: 1.65, pitch: .03, headings,
  camera: {width: 1280, height: 720, fov: camera.fov, near: camera.near, far: camera.far},
  counts: ['originalCalls','batchedCalls','originalTriangles','batchedTriangles'], controls, statistics, samples}) + '\n');
if (sweepOutput) {
  const {compareBuildingCells} = await import('./building-cell-sweep.mjs');
  const rowsByCell = {48: {}, 64: {}};
  function observeRows(size, direction, rows) {
    if (size in rowsByCell) rowsByCell[size][direction] = rows;
  }
  const cells = compareBuildingCells({gltf, originals, sourceNodes, costs, triangles, camera, compare, samples, headings, views: candidate.views, observeRows: selectionsPath && observeRows});
  await writeFile(sweepOutput, JSON.stringify({manifest: digest, walkHash, threeRevision: THREE.REVISION,
    pairedReceiptSha256: hash(pairedBytes), profileSha256: hash(await readFile(output)),
    rows: samples.length, headings, cells}, null, 2) + '\n');
  if (selectionsPath) {
    const selections = {};
    // Prefer the first no-individual/no-48/one-64 pose on the trajectory. For the
    // opposite case, maximize 48 m's excess triangles among poses costing more draws.
    for (const [i, pose] of samples.entries()) {
      for (const [direction, offset] of Object.entries(headings)) {
        const small = rowsByCell[48][direction][i], large = rowsByCell[64][direction][i];
        const counts = [[small[0], small[2]], [small[1], small[3]], [large[1], large[3]]];
        const entry = {step: pose.step, metres: pose.metres, direction, eye: pose.eye, yaw: pose.heading+offset,
          pitch: .03, counts};
        if (!selections.empty48 && small[0] === 0 && small[1] === 0 && large[1] === 1) selections.empty48 = entry;
        const excess = small[3]-large[3];
        if (small[1]>large[1] && excess>0 && excess>(selections.costly48?.excess ?? 0)) selections.costly48 = {...entry, excess};
      }
    }
    assert(selections.empty48 && selections.costly48);
    await writeFile(selectionsPath, JSON.stringify({manifest: digest, walkHash,
      sweepSha256: hash(await readFile(sweepOutput)), selections}, null, 2)+'\n');
  }
}
console.log(JSON.stringify({steps: samples.length, controls, statistics}, null, 2));
