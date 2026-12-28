// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {basename, dirname, join} from 'node:path';
import * as THREE from 'three';
import {cityCameraIndex,loadCitySkyline} from './city-skyline.mjs';

const [root, path] = process.argv.slice(2);
const material = new THREE.MeshBasicMaterial();
const windowFor = (first, last) => [100+729*first, 0, 110+729*last, 50];
const pages = JSON.parse(await readFile(path)).pages;
const names = pages.map(p => p.sha256+'.z');
let roots = 0, active = 0, corrupt, gate;
const reads = [];
function pause(index) {
  let resume;
  const wait = new Promise(resolve => { resume = resolve; });
  gate = {index, wait, resume};
  return gate;
}

const options = {
  footprint:basename(root,'.json'), skyline:basename(path,'.json'), material, windowXZ:windowFor(0,1),
  readBoundary(name) {
    ++roots;
    assert.equal(name, basename(root));
    return readFile(root);
  },
  async readSkyline(name, signal) {
    if (name === basename(path)) {
      ++roots;
      return readFile(path);
    }
    const index = names.indexOf(name);
    assert.ok(index >= 0);
    assert.equal(++active, 1);
    reads.push(index);
    try {
      if (gate?.index === index) {
        const stalled = gate;
        gate = undefined;
        stalled.signal = signal;
        await stalled.wait; // Deliberately ignore cancellation.
      }
      const bytes = await readFile(join(dirname(path), name));
      if (index === corrupt) bytes[0] ^= 1;
      return bytes;
    } finally {
      --active;
    }
  }
};
const view = await loadCitySkyline(options);
const visible = () => view.group.children.map(m => m.userData.buildings[0].id).sort().join('');
const initial = view.snapshot();
assert.equal(visible(), 'AB');
const [a,b] = view.group.children;
let releases = 0;
a.geometry.addEventListener('dispose', () => ++releases);
assert.equal(await view.update(windowFor(1,2)), true);
assert.equal(visible(), 'BC');
assert.ok(view.group.children.includes(b));
assert.equal(releases, 1);
assert.deepEqual(reads, [0,1,2]);

const route = [2,3,2,1,0];
for (let cycle=0; cycle<10; ++cycle) {
  if (cycle) await view.update(windowFor(1,2));
  for (const i of route) {
    assert.equal(await view.update(windowFor(i,i+1)), true);
    assert.equal(visible(), 'ABCDE'.slice(i,i+2));
    assert.equal(view.snapshot().buffers, initial.buffers);
  }
}
assert.equal(roots, 2);
assert.equal(reads.length, 62);
assert.equal(view.snapshot().peakBuffers, initial.buffers*1.5);
console.log({windows:61, freshReads:122, ...view.snapshot()});

// Staging C succeeds and D fails. Both old meshes must still be visible.
const before = [...view.group.children];
corrupt = 3;
await assert.rejects(view.update(windowFor(2,3)), /digest/);
assert.equal(view.snapshot().buffers, initial.buffers);
assert.ok(before.every(m => view.group.children.includes(m)));
corrupt = undefined;
const shared = pause(2);
const first = view.update(windowFor(1,2));
assert.equal(view.update(windowFor(1,2)), first);
const next = view.update(windowFor(2,3));
assert.equal(await first, false);
assert.equal(shared.signal.aborted, false);
assert.equal(visible(), 'AB');
shared.resume();
assert.equal(await next, true);
assert.deepEqual(reads.slice(-2), [2,3]);
assert.equal(visible(), 'CD');

const obsolete = pause(4);
const stale = view.update(windowFor(3,4));
const latest = view.update(windowFor(0,1));
assert.equal(await stale, false);
assert.equal(obsolete.signal.aborted, true);
assert.equal(visible(), 'CD');
obsolete.resume();
assert.equal(await latest, true);
assert.equal(visible(), 'AB');
await assert.rejects(view.update([1,0,-1,0]), /window/);
assert.equal(visible(), 'AB');
await view.update([0,0,1,1]);
assert.equal(view.snapshot().buffers, 0);
assert.equal(visible(), '');
const pending = pause(2);
const cancelled = view.update(windowFor(2,2));
view.dispose();
assert.equal(await cancelled, false);
assert.equal(pending.signal.aborted, true);
pending.resume();
while (view.snapshot().pending) await new Promise(resolve => setImmediate(resolve));
assert.equal(view.snapshot().buffers, 0);
assert.equal(visible(), '');
assert.equal(roots, 2);
await assert.rejects(view.update(windowFor(0,1)), /disposed/);
for (const cacheBytes of [-1, 0.5, Infinity]) {
  await assert.rejects(loadCitySkyline({...options,cacheBytes}), /cache budget/);
}
const tiny = await loadCitySkyline({...options,cacheBytes:1});
await tiny.update([0,0,1,1]);
await tiny.update(windowFor(0,1));
assert.equal(tiny.snapshot().reads, 4);
assert.equal(tiny.cacheStats().peak, 0);
tiny.dispose();

const sizes = pages.map(p => p.bytes);
const capacity = 2*Math.max(...sizes);
assert.ok(3*Math.min(...sizes) > capacity);
let supplied;
const cached = await loadCitySkyline({...options,cacheBytes:capacity,windowXZ:windowFor(0,0),
  async readSkyline(name,signal) {
    const data = await options.readSkyline(name,signal);
    if (name === names[0]) supplied = data;
    return data;
  }
});
supplied.fill(0); // The reader can reuse its own buffer after delivery.
for (const i of [1,0,2,0,1]) await cached.update(windowFor(i,i));
assert.deepEqual(reads.slice(-4), [0,1,2,1]);
assert.equal(cached.snapshot().reads, 4);
const stats = cached.cacheStats();
assert.equal(stats.hits, 2);
assert.equal(stats.evictions, 2);
assert.equal(stats.readBytes, sizes[0]+2*sizes[1]+sizes[2]);
assert.equal(stats.retained, sizes[0]+sizes[1]);
assert.ok(stats.peak <= capacity);
corrupt = 3;
await assert.rejects(cached.update(windowFor(3,3)), /digest/);
assert.equal(cached.cacheStats().retained, stats.retained);
assert.equal(cached.cacheStats().evictions, stats.evictions);
assert.equal(cached.group.children[0].userData.buildings[0].id, 'B');
corrupt = undefined;
await cached.update(windowFor(3,3));
assert.deepEqual(reads.slice(-2), [3,3]);
const late = pause(4);
const request = cached.update(windowFor(4,4));
cached.dispose();
assert.equal(await request, false);
assert.equal(cached.cacheStats().retained, 0);
late.resume();
while (cached.snapshot().pending) await new Promise(resolve => setImmediate(resolve));
assert.equal(cached.cacheStats().retained, 0);
assert.ok(cached.cacheStats().peak <= capacity);
// Exercise the indexed path through the real loader, including a local page
// outside the camera and overlapping views requested in reverse spatial order.
assert.equal(pages.length,36);
const farView = await loadCitySkyline({...options,windowXZ:windowFor(0,0)});
function eye(i) {
  const camera = new THREE.OrthographicCamera(-750,750,20,-20,.1,100);
  camera.position.set(105+729*i,35,50);
  camera.lookAt(105+729*i,35,10);
  return camera;
}
await farView.update(windowFor(0,0),new THREE.ArrayCamera([eye(33),eye(31)]));
assert.deepEqual(farView.visibleDigests(),[0,32,33,34,30,31].map(i => pages[i].sha256));
await farView.update(windowFor(0,0));
assert.deepEqual(farView.visibleDigests(),[pages[0].sha256]);
farView.dispose();
for (const n of [32,33,1024]) {
  const stacked = Array.from({length:n},() => ({bounds:pages[0].bounds}));
  const index = cityCameraIndex(stacked,null);
  assert.deepEqual([...index.select(new Set(),eye(0))],stacked);
  assert.equal(index.stats().nodes > 0,n > 32);
  assert.equal(index.select(new Set(),eye(10)).size,0);
}
// Even an exhausted idle deadline must make bounded progress. Exercise
// cancellation after preparation has begun and a stale callback after close.
const stacked = Array.from({length:1024},() => ({bounds:pages[0].bounds}));
let queued, cancelledBuild = 0;
const schedule = callback => {
  assert.equal(queued,undefined);
  queued = callback;
  return () => { ++cancelledBuild; queued = undefined; };
};
function advance() {
  const step = queued;
  queued = undefined;
  step({didTimeout:true,timeRemaining:() => 0});
}
const delayed = cityCameraIndex(stacked,schedule);
assert.equal(delayed.stats().nodes,0);
while (!delayed.stats().nodes) advance();
assert.ok(delayed.stats().pending);
assert.equal(delayed.select(new Set(),eye(0)).size,stacked.length);
const staleStep = queued;
delayed.dispose();
delayed.dispose();
staleStep({timeRemaining:() => 100});
assert.equal(queued,undefined);
assert.equal(cancelledBuild,1);
assert.equal(delayed.stats().pending,false);
assert.throws(() => delayed.select(new Set(),eye(0)),/disposed/);
const completed = cityCameraIndex(stacked,schedule);
for (let n=0;queued && n<1000;++n) advance();
assert.equal(completed.stats().pending,false);
assert.ok(completed.stats().slices > 1);
assert.equal(completed.select(new Set(),eye(0)).size,stacked.length);
completed.dispose();
assert.equal(cancelledBuild,1);
// Deliberately scatter neighbouring boxes. A straddling group must still
// filter every member, and the 513th descriptor is a one-element group.
const scattered = Array.from({length:513},(_,i) => {
  const x = 100+729*((i*17)%36);
  return {bounds:[x,30,10,x+10,40,15],terrain:i%7 === 0};
});
const shuffled = cityCameraIndex(scattered,schedule);
const fixed = new Set([scattered[27],scattered[7]]);
let partial = false, grouped = false;
for (let n=0;queued && n<1000;++n) {
  const {covered} = shuffled.stats();
  partial ||= covered > 0 && covered < scattered.length;
  grouped ||= covered === scattered.length;
  const ordered = new Set(fixed);
  const eyes = [eye(0),eye(28),eye(35)];
  for (const i of [0,28,35]) {
    const expected = new Set(fixed);
    for (const page of scattered)
      if (Math.abs(page.bounds[0]-100-729*i) <= 729) expected.add(page);
    for (const page of expected) ordered.add(page);
    const actual = shuffled.select(fixed,eye(i));
    assert.equal(actual.size,expected.size);
    const it = actual.values();
    for (const page of expected) assert.equal(it.next().value,page);
  }
  const union = shuffled.select(fixed,new THREE.ArrayCamera(eyes));
  assert.equal(union.size,ordered.size);
  const iter = union.values();
  for (const page of ordered) assert.equal(iter.next().value,page);
  advance();
}
assert.ok(partial && grouped);
assert.equal(shuffled.stats().pending,false);
assert.equal(shuffled.stats().covered,0);
shuffled.dispose();
material.dispose();
