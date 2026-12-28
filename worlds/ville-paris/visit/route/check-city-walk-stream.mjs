// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import * as T from 'three';
import {loadCityAtlas} from './city-skyline.mjs';

const [path,trajectory] = process.argv.slice(2);
const inventory = basename(path,'.json');
const read = (layer,key) => readFile(join(dirname(path),layer,key));
async function pinned(file) {
  const bytes = await readFile(file);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),basename(file,'.json'));
  return JSON.parse(bytes);
}
const report = await pinned(path), trace = await pinned(trajectory);
const {manifests} = report;
assert.ok(['osage.paris.walk-trace/1','osage.paris.walk-trace/2'].includes(trace.format));
assert.equal(trace.visit,report.visit);
assert.equal(trace.footprint,manifests.footprint.sha256);
assert.equal(trace.streets,manifests.streets.sha256);
assert.equal(trace.step_s,1/60);
assert.ok(trace.runs.length);
const root = layer => pinned(join(dirname(path),layer,manifests[layer].sha256+'.json'));
const city = await root('footprint'), buildings = await root('buildings'), crossing = await root('crossing');
const geometry = [...buildings.pages,...crossing.pages];
if (report.canopy) geometry.push(report.canopy);
const material = new T.MeshBasicMaterial();
const crossingMaterial = new T.MeshBasicMaterial({vertexColors:true});
const options = {inventory,read,material,crossingMaterial};
const windowAt = ([x,z]) => [x-70,z-70,x+70,z+70];
const atlas = await loadCityAtlas({...options,windowXZ:windowAt(trace.runs[0].xz[0])});
let steps = 0, changes = 0, previous, buffers;
const cells = new Map(), decoded = new Set(), seen = new Set();
for (const {route,direction,ticks,xz,feet_ign69_m} of trace.runs) {
  assert.equal(xz.length,ticks+1);
  if (trace.format.endsWith('/2')) {
    assert.equal(feet_ign69_m.length,xz.length);
    assert.ok(feet_ign69_m.every(Number.isFinite));
  }
  assert.ok(['forward','reverse'].includes(direction));
  assert.ok(!seen.has(route+direction));
  seen.add(route+direction);
  for (const [x,z] of xz) {
    ++steps;
    const windowXZ = windowAt([x,z]);
    assert.ok(await atlas.update(windowXZ));
    const [west,north,east,south] = windowXZ;
    const expected = [];
    for (const {bounds:[l,,t,r,,b],sha256,kind} of geometry) {
      const intersects = kind === 'landmark'
        ? Math.hypot(Math.max(0,l-east,west-r),Math.max(0,t-south,north-b)) <= 2*buildings.page_m
        : l <= east && t <= south && r >= west && b >= north;
      if (intersects) expected.push(sha256);
    }
    for (const [i,j,,,digest] of city.pages) {
      if (i*729 > east || j*729 > south || (i+1)*729 <= west || (j+1)*729 <= north) continue;
      expected.push(digest);
      if (!decoded.has(digest)) {
        for (const [u,v,parts] of await pinned(join(dirname(path),'footprint',digest+'.json')))
          cells.set([u,v].join(),parts);
        decoded.add(digest);
      }
    }
    assert.deepEqual(atlas.visibleDigests(),expected);
    const cell = atlas.cell(x,z);
    assert.ok(cell.parts.length);
    assert.deepEqual(cell.parts,cells.get([Math.floor(x/81),Math.floor(z/81)].join()));
    const key = expected.join();
    if (previous !== key) {
      ++changes;
      const fresh = await loadCityAtlas({...options,windowXZ});
      assert.deepEqual(fresh.visibleDigests(),expected);
      buffers = fresh.snapshot().buffers;
      fresh.dispose();
      previous = key;
    }
    assert.equal(atlas.snapshot().buffers,buffers);
  }
}
const stats = atlas.selectionStats();
assert.equal(stats.scans+stats.reused,steps+1);
assert.ok(stats.scans < steps/10);
console.log(JSON.stringify({steps,changes,...stats,...atlas.snapshot()}));
atlas.dispose();
assert.equal(atlas.snapshot().buffers,0);
// Exact inclusivity and changing window sizes near each type of page edge.
const skyline = buildings.pages[0], tower = crossing.pages.find(p => p.kind === 'landmark');
const [west,,north] = skyline.bounds;
const near = async (x,z) => {
  const view = await loadCityAtlas({...options,windowXZ:[x-1,z,x-1,z]});
  for (const delta of [-.5,-.001,0,.001,0,-.001]) {
    const windowXZ = [x-1,z,x+delta,z+.01];
    const reference = await loadCityAtlas({...options,windowXZ});
    assert.ok(await view.update(windowXZ));
    assert.deepEqual(view.visibleDigests(),reference.visibleDigests());
    reference.dispose();
  }
  view.dispose();
};
await near(west,north);
await near(tower.bounds[0]-2*buildings.page_m,tower.bounds[2]);
await near(729,-729);
if (report.canopy?.coarse && trace.format.endsWith('/2')) {
  const {coarse, ...canopy} = report.canopy;
  const header = Buffer.from(JSON.stringify({...report,canopy}));
  const config = {...options,windowXZ:windowAt(trace.runs[0].xz[0]),cacheBytes:8192};
  const reference = await loadCityAtlas({...config,inventory:createHash('sha256').update(header).digest('hex'),
    read:(layer,name) => layer ? read(layer,name) : header});
  const streamed = await loadCityAtlas(config);
  const camera = new T.PerspectiveCamera(64,640/335,.1,2500);
  const left = camera.clone(), right = camera.clone(), rig = new T.ArrayCamera([camera,left,right]);
  const origin = new T.Vector3().fromArray(canopy.origin);
  let coarseTicks = 0, nearTicks = 0, saved = 0;
  for (const {ticks,xz,feet_ign69_m} of trace.runs) {
    for (let i=0;i<=ticks;++i) {
      const [x,z] = xz[i], y = feet_ign69_m[i]+1.65;
      const a = xz[Math.max(i-3,0)], b = xz[Math.min(i+3,ticks)];
      camera.position.set(x,y,z);
      camera.lookAt(x+b[0]-a[0],y,z+b[1]-a[1]);
      left.copy(camera).rotateY(Math.PI/3);
      right.copy(camera).rotateY(-Math.PI/3);
      const window = windowAt(xz[i]);
      assert.ok(await reference.update(window,rig));
      assert.ok(await streamed.update(window,rig));
      const actual = streamed.visibleDigests();
      assert.deepEqual(actual.map(d => d === coarse.sha256 ? canopy.sha256 : d).sort(),
        reference.visibleDigests().sort());
      const delta = reference.snapshot().buffers-streamed.snapshot().buffers;
      if (actual.includes(coarse.sha256)) {
        assert.ok(camera.position.distanceTo(origin) > 110);
        assert.equal(delta,437107);
        ++coarseTicks;
        saved += delta;
      } else {
        assert.equal(delta,0);
        if (actual.includes(canopy.sha256)) {
          assert.ok(camera.position.distanceTo(origin) <= 135);
          ++nearTicks;
        }
      }
    }
  }
  assert.ok(coarseTicks && nearTicks);
  const stats = view => ({reads:view.snapshot().reads,bytes:view.cacheStats().readBytes,
    peak:view.snapshot().peakBuffers});
  console.log(JSON.stringify({coarseTicks,nearTicks,meanSaved:saved/steps,
    reference:stats(reference),streamed:stats(streamed)}));
  for (const view of [reference,streamed]) {
    view.dispose();
    assert.equal(view.snapshot().buffers,0);
  }
}
material.dispose();
crossingMaterial.dispose();
