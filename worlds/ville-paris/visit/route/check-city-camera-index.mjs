// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import * as T from 'three';
import {cityCameraIndex} from './city-skyline.mjs';

const path = process.argv[2];
async function pinned(file) {
  const bytes = await readFile(file);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),basename(file,'.json'));
  return JSON.parse(bytes);
}
const report = await pinned(path);
const object = (layer,key=report.manifests[layer].sha256) =>
  pinned(join(dirname(path),layer,key+'.json'));
const city = await object('footprint');
const pages = [];
for (const [,,count,,key] of city.pages) {
  const rows = await object('footprint',key);
  assert.equal(rows.length,count);
  for (const [i,j] of rows) {
    const x = i*city.tile_m, z = j*city.tile_m;
    const terrain = pages.length%5 === 0;
    pages.push({terrain,bounds:[x,terrain ? 0 : 25,z,x+city.tile_m,
      terrain ? 0 : 30+pages.length%80,z+city.tile_m]});
  }
}
assert.equal(pages.length,city.tiles);
for (const layer of ['buildings','crossing']) pages.push(...(await object(layer)).pages);

// Independent exhaustive reference using the original camera test.
let flatTests = 0;
function flat(local,camera,padding) {
  camera.updateWorldMatrix(true,false);
  const clip = new T.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
  const frustum = new T.Frustum().setFromProjectionMatrix(clip);
  const box = new T.Box3(), extent = new T.Box3();
  for (const x of [-1,1]) for (const y of [-1,1]) for (const z of [-1,1])
    extent.expandByPoint(new T.Vector3(x,y,z).unproject(camera));
  const result = new Set(local);
  for (const page of pages) {
    if (local.has(page)) continue;
    ++flatTests;
    box.min.fromArray(page.bounds);
    box.max.fromArray(page.bounds,3);
    if (page.terrain) {
      box.min.y = extent.min.y;
      box.max.y = extent.max.y;
    }
    if (frustum.intersectsBox(box.expandByScalar(.01+padding))) result.add(page);
  }
  return result;
}
const local = new Set([pages.at(-1),pages[0],pages[333]]);
const first = new T.PerspectiveCamera(64,240/135,.1,2500);
first.position.set(0,40,0);
first.lookAt(50,32,100);
function same(actual,expected) {
  assert.equal(actual.size,expected.size);
  const iter = actual.values();
  for (const page of expected) assert.equal(iter.next().value,page);
}
const start = performance.now();
const index = cityCameraIndex(pages);
const initial = index.select(local,first);
const firstMs = performance.now()-start;
assert.equal(index.stats().nodes,0);
assert.ok(index.stats().pending);
const reference = flat(local,first,0);
same(initial,reference);
await new Promise(resolve => setTimeout(resolve,0));
assert.ok(index.stats().slices > 0);
if (index.stats().pending) same(index.select(local,first),reference);
while (index.stats().pending) await new Promise(resolve => setTimeout(resolve,1));
const readyMs = performance.now()-start;
same(index.select(local,first),reference);
const startup = index.stats();
const syncStart = performance.now();
const immediate = cityCameraIndex(pages,null);
const buildMs = performance.now()-syncStart;
const syncFirst = immediate.select(local,first);
const syncFirstMs = performance.now()-syncStart;
const initialTests = immediate.stats().tests;
const shared = cityCameraIndex(pages,null);
same(syncFirst,reference);
assert.equal(startup.nodes,immediate.stats().nodes);
flatTests = 0;
let eyes = 0, selected = 0, flatMs = 0, indexedMs = 0;
function compare(cameras,padding) {
  let actual = local, expected = local;
  for (const camera of cameras) {
    ++eyes;
    const prior = actual;
    const t = performance.now();
    expected = flat(expected,camera,padding);
    const u = performance.now();
    actual = index.select(actual,camera,padding);
    const v = performance.now();
    flatMs += u-t;
    indexedMs += v-u;
    same(actual,expected);
    same(immediate.select(prior,camera,padding),expected);
  }
  same(shared.select(local,new T.ArrayCamera(cameras),padding),expected);
  selected += actual.size;
}
const extreme = sign => pages.slice(0,city.tiles).reduce((a,b) =>
  sign*a.bounds[0] > sign*b.bounds[0] ? a : b);
const positions = [extreme(-1),extreme(1),...pages.filter((_,i) => i%149 === 0)];
for (const [i,{bounds:[x,,z]}] of positions.entries()) {
  const camera = new T.PerspectiveCamera(64,240/135,.1,2500);
  camera.position.set(x+40,32+i%41,z+40);
  camera.lookAt(x+40+100*Math.sin(i),i%2 ? 40 : 0,z+40+100*Math.cos(i));
  compare([camera,camera.clone().rotateY(Math.PI/3),camera.clone().rotateY(-Math.PI/3)],i%2 ? 5 : 0);
}
const walk = {tests:index.stats().tests-startup.tests,flatTests,eyes,selected,flatMs,indexedMs,
  sharedBoxes:shared.stats().boxes,sharedTests:shared.stats().tests};
assert.equal(walk.sharedTests,walk.tests);
assert.ok(walk.sharedBoxes < walk.tests);
assert.equal(walk.tests,immediate.stats().tests-initialTests);
assert.ok(walk.tests*2 < flatTests);
for (const x of [-1e6,0,5000,1e6]) {
  const camera = new T.OrthographicCamera(-500,500,500,-500,.1,5000);
  camera.position.set(x,1200,0);
  camera.lookAt(x,1200,100);
  compare([camera],0);
  camera.lookAt(x,0,0);
  compare([camera],5);
}
const high = new T.OrthographicCamera(-500,500,500,-500,.1,2500);
high.position.set(0,1000,0);
high.lookAt(50,1000,100);
compare([high,first,high],5);
compare([...Array(29).fill(high),first,first.clone().rotateY(Math.PI)],0);
assert.equal(local.size,3);
shared.dispose();
index.dispose();
immediate.dispose();
console.log(JSON.stringify({descriptors:pages.length,firstMs,readyMs,startup,buildMs,syncFirstMs,walk,eyes}));

// Run each policy in a fresh headless tab with real idle deadlines. The
// import map and descriptor fixture are local and no site is required.
async function measureStartup(imports,pages,policy,motion) {
  const map = document.createElement('script');
  map.type = 'importmap';
  map.textContent = JSON.stringify({imports});
  document.head.append(map);
  const T = await import('three');
  const {cityCameraIndex} = await import('city');
  const camera = new T.PerspectiveCamera(64,240/135,.1,2500);
  camera.position.set(0,40,0);
  camera.lookAt(50,32,100);
  const local = new Set([pages.at(-1),pages[0],pages[333]]);
  const ids = new Map(pages.map((page,i) => [page,i]));
  const left = camera.clone(), right = camera.clone();
  const rig = new T.ArrayCamera([camera,left,right]);
  const started = performance.now();
  const index = cityCameraIndex(pages,policy === 'sync' ? null : undefined);
  // Same idle build for both deferred cases. Keep an unstarted reader for
  // the exhaustive control until the shared construction policy completes.
  const control = policy === 'flat' ? cityCameraIndex(pages,() => () => {}) : undefined;
  const first = [...index.select(local,camera)];
  const firstMs = performance.now()-started;
  const initial = index.stats();
  let frames = 0, worstQueryMs = 0;
  let movingMs = 0, readyMs;
  const costs = [];
  while (index.stats().pending || frames < motion.length) {
    if (performance.now()-started > 30000) throw Error('idle build timed out');
    await new Promise(resolve => requestAnimationFrame(resolve));
    const sample = motion.length ? motion[frames%motion.length] : undefined;
    if (sample) {
      const [x,y,z,dx,dz] = sample.pose;
      camera.position.set(x,y,z);
      camera.lookAt(x+dx,y,z+dz);
      left.copy(camera).rotateY(Math.PI/3);
      right.copy(camera).rotateY(-Math.PI/3);
    }
    const reader = control && index.stats().pending ? control : index;
    const begin = performance.now();
    let next;
    if (sample && policy === 'shared') next = reader.select(local,rig);
    else {
      next = reader.select(local,camera);
      if (sample) next = reader.select(reader.select(next,left),right);
    }
    const cost = performance.now()-begin;
    if (frames < motion.length) { movingMs += cost; costs.push(cost); }
    if (!index.stats().pending) readyMs ??= performance.now()-started;
    worstQueryMs = Math.max(worstQueryMs,cost);
    const expected = sample?.expected ?? first;
    if (next.size !== expected.length || [...next].some((p,i) => (sample ? ids.get(p) : p) !== expected[i]))
      throw Error('selection changed at '+frames);
    ++frames;
  }
  costs.sort((a,b) => a-b);
  const result = {policy,readyMs,movingMs,p95:costs[Math.floor(.95*costs.length)],
    firstMs,initialNodes:initial.nodes,frames,worstQueryMs,
    elapsedMs:performance.now()-started,...index.stats()};
  if (control) {
    result.flatQueries += control.stats().flatQueries;
    result.tests += control.stats().tests;
    result.boxes += control.stats().boxes;
    control.dispose();
  }
  index.dispose();
  return {result,selection:first.map(p => ids.get(p))};
}

const motion = [];
const arg = process.argv.indexOf('--motion');
if (arg >= 0) {
  const trace = await pinned(process.argv[arg+1]);
  assert.equal(trace.format,'osage.paris.walk-trace/2');
  assert.equal(trace.footprint,report.manifests.footprint.sha256);
  assert.equal(trace.visit,report.visit);
  const ids = new Map(pages.map((page,i) => [page,i]));
  for (const {xz,feet_ign69_m:heights} of trace.runs) {
    for (let j=0;j<24;++j) {
      const i = Math.round(j*(xz.length-1)/23);
      const [x,z] = xz[i], y = heights[i]+1.65;
      const a = xz[Math.max(0,i-3)], b = xz[Math.min(i+3,xz.length-1)];
      const dx = b[0]-a[0], dz = b[1]-a[1];
      assert.ok(Math.hypot(dx,dz)>0);
      const camera = first.clone();
      camera.position.set(x,y,z);
      camera.lookAt(x+dx,y,z+dz);
      let expected = local;
      for (const angle of [0,Math.PI/3,-Math.PI/3])
        expected = flat(expected,camera.clone().rotateY(angle),0);
      motion.push({pose:[x,y,z,dx,dz],expected:[...expected].map(page => ids.get(page))});
    }
  }
  assert.ok(motion.length);
  // Hold the builder at a deterministic checkpoint to compare exactly
  // the same 288 eye queries, independent of browser scheduling.
  let resume;
  const preview = cityCameraIndex(pages,step => { resume = step; return () => { resume = undefined; }; });
  assert.equal(preview.stats().covered,0);
  const mixed = new T.ArrayCamera([first,high,first.clone().rotateY(Math.PI)]);
  const mixedReference = mixed.cameras.reduce((set,eye) => flat(set,eye,5),local);
  same(preview.select(local,mixed,5),mixedReference);
  for (let n=0;preview.stats().covered < pages.length && n<pages.length;++n) {
    resume({timeRemaining:() => 0});
    if (n%16 === 0) {
      same(preview.select(local,first),reference);
      same(preview.select(local,mixed,5),mixedReference);
    }
  }
  assert.equal(preview.stats().covered,pages.length);
  assert.ok(preview.stats().pending);
  const before = preview.stats().tests;
  let jointBoxes = 0, jointTests = 0;
  const beforeFlat = flatTests;
  for (const {pose:[x,y,z,dx,dz]} of motion) {
    const camera = first.clone();
    camera.position.set(x,y,z);
    camera.lookAt(x+dx,y,z+dz);
    let actual = local, expected = local;
    const rig = new T.ArrayCamera();
    for (const angle of [0,Math.PI/3,-Math.PI/3]) {
      const eye = camera.clone().rotateY(angle);
      rig.cameras.push(eye);
      actual = preview.select(actual,eye);
      expected = flat(expected,eye,0);
      same(actual,expected);
    }
    const prior = preview.stats();
    same(preview.select(local,rig),expected);
    jointBoxes += preview.stats().boxes-prior.boxes;
    jointTests += preview.stats().tests-prior.tests;
  }
  const grouped = preview.stats().tests-before-jointTests, exhaustive = flatTests-beforeFlat;
  assert.ok(grouped*2 < exhaustive);
  assert.ok(jointBoxes < grouped);
  assert.equal(jointTests,grouped);
  console.log(JSON.stringify({poses:motion.length,grouped,exhaustive,jointBoxes}));
  preview.dispose();
  assert.equal(preview.stats().covered,0);
}
if (process.argv.includes('--browser')) {
  const {spawn} = await import('node:child_process');
  const {mkdtemp,rm} = await import('node:fs/promises');
  const {tmpdir} = await import('node:os');
  const {setTimeout:pause} = await import('node:timers/promises');
  const {openTab} = await import('./browser-tab.mjs');
  const core = new URL('./three.core.js',import.meta.resolve('three'));
  const moduleURL = source => 'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
  const imports = {core:moduleURL(await readFile(core)),
    three:moduleURL((await readFile(new URL('./three.module.js',core),'utf8')).replaceAll('./three.core.js','core')),
    city:moduleURL(await readFile(new URL('./city-skyline.mjs',import.meta.url)))};
  const profile = await mkdtemp(join(tmpdir(),'osage-camera-'));
  const browser = spawn('chromium',['--headless','--disable-background-networking','--disable-gpu',
    '--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
  const stopped = new Promise(resolve => browser.once('close',resolve));
  try {
    let port;
    for (let i=0;i<100 && !port;++i) {
      await pause(50);
      port = (await readFile(join(profile,'DevToolsActivePort'),'utf8').catch(()=>'')).split('\n')[0];
    }
    assert.ok(port);
    const policies = process.argv.includes('--paired') ? ['groups','shared'] :
      motion.length ? ['sync','flat','groups','shared'] : ['sync','groups'];
    if (process.argv.includes('--reverse')) policies.reverse();
    for (const policy of policies) {
      const tab = await openTab('http://127.0.0.1:'+port);
      try {
        const {selection,result} = await tab.evaluate('('+measureStartup+')(...'+JSON.stringify([imports,pages,policy,motion])+')');
        assert.deepEqual(selection,[...reference].map(page => pages.indexOf(page)));
        assert.equal(result.nodes,startup.nodes);
        if (policy !== 'sync') {
          assert.equal(result.initialNodes,0);
          assert.ok(result.frames && result.slices);
        }
        console.log(JSON.stringify(result));
      } finally { await tab.close(); }
    }
  } finally {
    browser.kill();
    await stopped;
    await rm(profile,{recursive:true,force:true,maxRetries:3});
  }
}
