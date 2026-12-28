// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Accelerated fixed-step municipal reader circuit. No renderer or wall clock pacing.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import * as T from 'three';
import {loadCityAtlas} from './city-skyline.mjs';
import {traceReader} from './city-trace.mjs';

const [inventory,directory,receipt,budget='8192'] = process.argv.slice(2);
const cacheBytes = Number(budget);
assert.ok([0,8192].includes(cacheBytes));
const hash = data => createHash('sha256').update(data).digest('hex');
async function pinned(path) {
  const data = await readFile(path);
  assert.equal(hash(data)+'.json',basename(path));
  return JSON.parse(data);
}
const report = await pinned(inventory), walk = await pinned(directory);
const sources = {};
for (const name of ['check-city-circuit.mjs','city-trace.mjs','city-skyline.mjs','content.js'])
  sources[name] = hash(await readFile(new URL(name,import.meta.url)));
const lifetime = new AbortController();
const reader = traceReader(walk,walk.source,report,null,lifetime.signal,async (_,name,key,size,signal) => {
  const data = await readFile(join(dirname(directory),name),{signal});
  assert.equal(data.byteLength,size);
  assert.equal(hash(data),key);
  return data;
});
const material = new T.MeshLambertMaterial({flatShading:true,side:T.DoubleSide});
const crossingMaterial = new T.MeshLambertMaterial({flatShading:true,vertexColors:true,side:T.DoubleSide});
const camera = new T.PerspectiveCamera(64,640/335,.1,2500);
const left = camera.clone(), right = camera.clone(), rig = new T.ArrayCamera([camera,left,right]);
const windowAt = ([x,z]) => [x-70,z-70,x+70,z+70];
const first = await reader.pose(walk.runs[0],0);
const atlas = await loadCityAtlas({inventory:basename(inventory,'.json'),cacheBytes,material,crossingMaterial,
  windowXZ:windowAt(first.xz),read:(layer,name,signal) => readFile(join(dirname(inventory),layer,name),{signal})});
const steps = 7200*60;
const lap = walk.runs.reduce((n,run) => n+run.ticks+1,0);
const states = [], ids = new Map(), spans = [];
let previous, step = -lap;
const start = performance.now();
while (step < steps) {
  for (const [runId,run] of walk.runs.entries()) {
    for (let tick=0;tick<=run.ticks && step<steps;++tick,++step) {
      const {xz:[x,z],feet,a,b} = await reader.pose(run,tick);
      camera.position.set(x,feet+1.65,z);
      camera.lookAt(x+b[0]-a[0],feet+1.65,z+b[1]-a[1]);
      left.copy(camera).rotateY(Math.PI/3);
      right.copy(camera).rotateY(-Math.PI/3);
      assert.ok(await atlas.update(windowAt([x,z]),rig));
      assert.ok(atlas.cell(x,z)?.parts.length);
      const snap = atlas.snapshot(), cache = atlas.cacheStats(), trace = reader.stats();
      assert.ok(!snap.pending && cache.retained <= cacheBytes);
      const active = atlas.visibleDigests().sort();
      const key = active.join();
      if (!ids.has(key)) {
        ids.set(key,states.length);
        states.push(active);
      }
      const state = ids.get(key);
      if (!previous || previous.run !== runId || !tick || previous.state !== state ||
          previous.block !== trace.digest || previous.geometry !== snap.buffers ||
          previous.cache !== cache.retained || previous.samples !== trace.resident) {
        previous = {step,run:runId,tick,state,block:trace.digest,geometry:snap.buffers,
          cache:cache.retained,samples:trace.resident};
        spans.push(previous);
      }
    }
  }
}
const elapsed = performance.now()-start;
const result = {format:'osage.paris.reader-circuit/1',inventory:basename(inventory,'.json'),
  directory:basename(directory,'.json'),sources,three:T.REVISION,node:process.version,
  lap,steps,elapsed,states,spans,atlas:atlas.snapshot(),cache:atlas.cacheStats(),trace:reader.stats()};
lifetime.abort();
atlas.dispose();
material.dispose();
crossingMaterial.dispose();
result.released = [atlas.snapshot().buffers,atlas.cacheStats().retained,reader.stats().resident,atlas.group.children.length];
assert.deepEqual(result.released,[0,0,0,0]);
await writeFile(receipt,JSON.stringify(result),{flag:'wx'});
console.log(JSON.stringify({lap,steps,elapsed,states:states.length,spans:spans.length,cache:result.cache}));
