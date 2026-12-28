// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import * as T from 'three';
import {loadCitySurvey} from './city-skyline.mjs';

const [path,expected] = process.argv.slice(2);
const points = JSON.parse(await readFile(expected));
const inventory = basename(path,'.json'), report = JSON.parse(await readFile(path));
const material = new T.MeshBasicMaterial();
const crossingMaterial = new T.MeshBasicMaterial({vertexColors:true});
const options = {inventory,material,crossingMaterial,halfWidth:70};
let streetReads=0, freshReads=0, reads=0;
const read = (layer,key) => readFile(join(dirname(path),layer,key));
const tour = await loadCitySurvey({...options,read(layer,key) {
  if (key.endsWith('.z')) {
    if (layer === 'streets') ++streetReads;
    else ++reads;
  }
  return read(layer,key);
}});
assert.equal(streetReads,report.island_path.shared_pages.length);
let station = 0;
for (const [i,p] of points.entries()) {
  if (i) station += Math.hypot(p[0]-points[i-1][0],p[1]-points[i-1][1]);
  assert.deepEqual(tour.at(station),p);
}
assert.equal(tour.length,station);
assert.throws(() => tour.at(NaN),/station/);
await assert.rejects(tour.move(-1),/station/);
await assert.rejects(tour.move(station+1),/station/);
const selection = view => view.group.children.map(m => m.userData.crossing?.digest ??
  m.userData.buildings.map(r => r.id).join()).sort();
for (let step=0;step<=36;++step) {
  const start = station*(Math.min(step,36-step)/18);
  const fresh = await loadCitySurvey({...options,start,read(layer,key) {
    if (key.endsWith('.z') && layer !== 'streets') ++freshReads;
    return read(layer,key);
  }});
  assert.deepEqual(await tour.move(start),tour.at(start));
  assert.deepEqual(selection(tour),selection(fresh));
  assert.equal(tour.snapshot().buffers,fresh.snapshot().buffers);
  fresh.dispose();
}
assert.ok(reads < freshReads);
assert.equal(streetReads,report.island_path.shared_pages.length);
console.log({reads,freshReads,streetReads,station});
const first = tour.move(station);
const second = tour.move(0);
assert.equal(await first,null);
assert.deepEqual(await second,points[0]);
tour.dispose();
assert.equal(tour.snapshot().buffers,0);
await assert.rejects(tour.move(0),/disposed/);

await assert.rejects(loadCitySurvey({...options,async read(layer,key) {
  const bytes = await read(layer,key);
  if (layer === 'streets' && key.endsWith('.z')) bytes[0] ^= 1;
  return bytes;
}}),/digest/);
async function altered(change,pattern) {
  const copy = structuredClone(report);
  change(copy);
  const bytes = Buffer.from(JSON.stringify(copy));
  const digest = createHash('sha256').update(bytes).digest('hex');
  await assert.rejects(loadCitySurvey({...options,inventory:digest,
    read:(layer,key) => layer ? read(layer,key) : bytes}),pattern);
}
await altered(r => { r.visit = 'other'; },/mixed survey/);
await altered(r => { r.island_path.route.directory = 'other'; },/revision/);
await altered(r => { r.island_path.route.links[1][1] = 'reverse'; },/traversal/);
await altered(r => { r.island_path.route.distance_um++; },/summary/);
await altered(r => { r.island_path.route.surface_verified = true; },/unverified/);
material.dispose();
crossingMaterial.dispose();
