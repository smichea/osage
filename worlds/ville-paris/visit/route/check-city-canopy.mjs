// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {deflateSync,inflateSync} from 'node:zlib';
import * as T from 'three';
import {loadCityAtlas} from './city-skyline.mjs';

const path = process.argv[2];
const report = JSON.parse(await readFile(path));
const hash = data => createHash('sha256').update(data).digest('hex');
const read = (layer,key) => readFile(join(dirname(path),layer,key));
const material = new T.MeshBasicMaterial();
const crossingMaterial = new T.MeshBasicMaterial({vertexColors:true});
const near = [970,-965,970,-965], outside = [1e5,1e5,1e5,1e5];
function open(canopy,override,windowXZ=near) {
  const header = Buffer.from(JSON.stringify({...report,canopy}));
  return loadCityAtlas({inventory:hash(header),material,crossingMaterial,windowXZ,
    read:(layer,key) => !layer ? header :
      override && key === canopy.sha256+'.z' ? override : read(layer,key)});
}
const page = report.canopy;
const compact = page.format === 'osage.paris.canopy/4';
const split = compact || page.format === 'osage.paris.canopy/3';
const control = await open();
const atlas = await open(page,undefined,outside);
assert.ok(await atlas.update(near));
assert.equal(atlas.snapshot().buffers-control.snapshot().buffers,401735+(split ? 39000+1024 : 0));
control.dispose();
const grove = atlas.group.children.find(mesh => mesh.isLOD);
const [nearLevel,proxy] = grove.children;
const [detail,middle] = split ? nearLevel.children : [nearLevel];
if (compact) {
  const original=inflateSync(await readFile(process.argv[3]));
  assert.deepEqual(Buffer.from(detail.geometry.attributes.position.array.buffer),original);
}
if (split) {
  assert.equal(detail.geometry.attributes.position,middle.geometry.attributes.position);
  assert.equal(detail.geometry.attributes.color,middle.geometry.attributes.color);
  assert.equal(middle.geometry.index.count,6500*3);
} else assert.equal(detail.instanceMatrix,proxy.instanceMatrix);
assert.equal(detail.count,8);
assert.equal(proxy.count,8);
assert.equal(detail.geometry.index.count,20143*3);
assert.equal(proxy.geometry.attributes.position.count,92*3);
grove.updateMatrixWorld();
const camera = new T.PerspectiveCamera();
for (const [distance,full] of [[89,true],[91,false],[85,false],[80,true]]) {
  camera.position.copy(grove.position).x += distance;
  camera.updateMatrixWorld();
  grove.update(camera);
  assert.equal(nearLevel.visible,full);
  assert.equal(proxy.visible,!full);
}
if (split) {
  const foot = new T.Matrix4(), matrix = new T.Matrix4();
  proxy.getMatrixAt(0,foot);
  for (const [distance,first] of [[17,true],[19,true],[21,false],[19,false],[17,true]]) {
    camera.position.copy(grove.position).x += distance;
    camera.updateMatrixWorld();
    grove.update(camera);
    assert.equal(detail.count+middle.count,8);
    const placements = new Set();
    let found = false;
    for (const batch of [detail,middle]) {
      assert.equal(batch.visible,batch.count > 0);
      for (let i=0;i<batch.count;i++) {
        batch.getMatrixAt(i,matrix);
        if (batch === detail && matrix.equals(foot)) found = true;
        placements.add(matrix.elements.join());
      }
    }
    assert.equal(found,first);
    for (let i=0;i<8;i++) {
      proxy.getMatrixAt(i,matrix);
      assert.ok(placements.delete(matrix.elements.join()));
    }
  }
}
assert.equal(detail.material,proxy.material);
assert.notEqual(detail.material,crossingMaterial);
const resources = [detail,proxy,detail.geometry,proxy.geometry,detail.material,...(split ? [middle,middle.geometry] : []),crossingMaterial];
const disposed = resources.map(() => 0);
resources.forEach((value,i) => value.addEventListener('dispose',() => ++disposed[i]));
assert.ok(await atlas.update(outside));
assert.equal(atlas.snapshot().buffers,0);
atlas.dispose();
assert.deepEqual(disposed,resources.map(item => item === crossingMaterial ? 0 : 1));
const data = await read('crossing',page.sha256+'.z');
const raw = inflateSync(data);
data[0] ^= 1;
await assert.rejects(open(page,data),/digest mismatch/);
if (split) {
  const damaged = Buffer.from(raw);
  const mid = 8*64+92*3*15+page.vertices*12+page.triangles*6;
  if (compact) {
    // First delta of -1 wraps to index 65535.
    const start=mid-page.triangles*6;
    damaged[start]=1;
    damaged[start+3*(page.triangles+page.middle_triangles)]=0;
  } else damaged.writeUInt16LE(page.vertices,mid);
  const invalid = deflateSync(damaged);
  await assert.rejects(open({...page,sha256:hash(invalid),bytes:invalid.length},invalid),/invalid canopy data/);
  await assert.rejects(open({...page,middle_triangles:6501}),/invalid island canopy/);
}
if (page.coarse) {
  const full = page.sha256+'.z', low = page.coarse.sha256+'.z';
  const requests = [];
  let intercept;
  const view = await loadCityAtlas({inventory:hash(await readFile(path)),material,crossingMaterial,
    windowXZ:outside,read:(layer,key,signal) => {
      if (key === full || key === low) {
        requests.push(key);
        if (intercept) return intercept(signal);
      }
      return read(layer,key);
    }});
  const eye = (distance,zoom=1) => {
    const c = new T.PerspectiveCamera(60,1,.1,1);
    c.position.fromArray(page.origin).x += distance;
    c.zoom = zoom;
    c.updateProjectionMatrix();
    return c;
  };
  const current = () => {
    const items = view.group.children.filter(m => m.userData.crossing?.kind === 'canopy');
    assert.equal(items.length,1);
    return items[0];
  };
  assert.ok(await view.update(near,eye(200)));
  const distant = current();
  assert.equal(distant.userData.bufferBytes,4652);
  assert.equal(distant.count,8);
  assert.ok(await view.update(near,eye(111)));
  assert.deepEqual(requests,[low]);
  intercept = () => data;
  await assert.rejects(view.update(near,eye(110)),/digest mismatch/);
  assert.equal(current(),distant);
  let release, pending;
  intercept = signal => new Promise(resolve => {
    pending = signal;
    release = () => resolve(read('crossing',full));
  });
  const slow = view.update(near,eye(100));
  assert.equal(current(),distant);
  const retreat = view.update(near,eye(140));
  assert.ok(pending.aborted);
  release();
  assert.equal(await slow,false);
  assert.ok(await retreat);
  assert.equal(current(),distant);
  intercept = undefined;
  let disposed = 0;
  for (const resource of [distant,distant.geometry,distant.material])
    resource.addEventListener('dispose',() => ++disposed);
  assert.ok(await view.update(near,new T.ArrayCamera([eye(200),eye(200,2)])));
  assert.equal(disposed,3);
  assert.ok(current().isLOD);
  assert.ok(await view.update(near,eye(135)));
  assert.ok(current().isLOD);
  assert.ok(await view.update(near,eye(136)));
  assert.ok(current().isInstancedMesh);
  assert.deepEqual(requests,[low,full,full,full,low]);
  view.dispose();
  assert.equal(view.snapshot().buffers,0);
}
raw.writeFloatLE(0,15*4);
const bad = deflateSync(raw);
await assert.rejects(open({...page,sha256:hash(bad),bytes:bad.length},bad),/invalid canopy placement/);
material.dispose();
crossingMaterial.dispose();
