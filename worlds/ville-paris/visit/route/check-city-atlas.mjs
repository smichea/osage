// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import * as T from 'three';
import {loadCityAtlas} from './city-skyline.mjs';

const [path,reference] = process.argv.slice(2);
const inventory = basename(path,'.json'), report = JSON.parse(await readFile(path));
const material = new T.MeshBasicMaterial();
const crossingMaterial = new T.MeshBasicMaterial({vertexColors:true});
let bad = false, pages = 0, bytes = 0;
async function read(layer,key) {
  assert.notEqual(layer,'streets');
  const data = await readFile(join(dirname(path),layer,key));
  if (layer === 'footprint' && key !== report.manifests.footprint.sha256+'.json') {
    ++pages;
    bytes += data.length;
    if (bad) data[0] ^= 1;
  }
  return data;
}
const outside = [50000,50000,50000,50000];
const atlas = await loadCityAtlas({inventory,read,material,crossingMaterial,windowXZ:outside});
const select = (x,z) => atlas.update([x,z,x,z]);
assert.equal(pages,0);
assert.deepEqual(atlas.cell(50000,50000).parts,[]);
const pilot = Boolean(atlas.reviewXZ);
if (pilot) {
  assert.equal(atlas.checkpoints.length,20);
  assert.equal(Object.keys(atlas.reviewXZ).length,8);
  const bare = [];
  for (const [district,x,z] of atlas.checkpoints) {
    await select(x,z);
    assert.deepEqual(atlas.cell(x,z).parts,[[district,6561000000]]);
  }
  for (const [site,point] of Object.entries(atlas.reviewXZ)) {
    await select(...point);
    const cell = atlas.cell(...point);
    assert.ok(cell.parts.length > 0);
    if (!cell.layers.length) bare.push(site);
    if (site === 'Bastille') assert.equal(cell.parts.length,3);
  }
  assert.ok(pages <= 28);
  assert.equal(bare.length,6);
  console.log({pages,bytes,bare});
}
const directory = JSON.parse(await readFile(join(dirname(path),'footprint',report.manifests.footprint.sha256+'.json')));
const [first,last] = pilot ? [atlas.reviewXZ['Bir-Hakeim'],atlas.reviewXZ.Boulogne] :
  [[1000,-1000],[100,-100]];
await select(...first);
const warm = atlas.snapshot().buffers, meshes = [...atlas.group.children];
const initial = atlas.cell(...first);
const tower = meshes.find(m => m.userData.crossing?.kind === 'landmark');
let disposed = 0, nightDisposed = 0;
if (report.layers?.landmark) {
  assert.equal(tower.userData.crossing.sourceId,'Q243');
  assert.equal(tower.material.side,T.DoubleSide);
  assert.equal(crossingMaterial.side,T.FrontSide);
  tower.material.addEventListener('dispose',() => ++disposed);
  const day = tower.material;
  const before = atlas.snapshot();
  atlas.setLandmarkNight(true);
  const lit = tower.material;
  assert.notEqual(lit,day);
  lit.addEventListener('dispose',() => ++nightDisposed);
  atlas.setLandmarkNight(false);
  assert.equal(tower.material,day);
  atlas.setLandmarkNight(true);
  assert.equal(tower.material,lit);
  assert.deepEqual(atlas.snapshot(),before);
  const local = await loadCityAtlas({inventory,read,material,crossingMaterial,
    landmarkRange:0,windowXZ:[...first,...first]});
  assert.equal(local.group.children.length,meshes.length-1);
  assert.ok(!local.group.children.some(m => m.userData.crossing?.kind === 'landmark'));
  const eiffel = atlas.reviewXZ.Eiffel;
  await local.update([...eiffel,...eiffel]);
  assert.ok(local.cell(...eiffel).layers.includes('landmark'));
  assert.ok(local.group.children.some(m => m.userData.crossing?.kind === 'landmark'));
  local.dispose();
}
assert.equal(atlas.cell(...last),null);
bad = true;
await assert.rejects(select(...last),/digest/);
assert.equal(atlas.snapshot().buffers,warm);
assert.deepEqual(atlas.cell(...first),initial);
assert.ok(meshes.every(m => atlas.group.children.includes(m)));
bad = false;
assert.equal(disposed,0);
assert.equal(nightDisposed,0);
await select(...last);
if (tower) { assert.equal(disposed,1); assert.equal(nightDisposed,1); }
assert.equal(atlas.cell(...first),null);
await select(...first);
assert.equal(atlas.snapshot().buffers,warm);
if (tower) {
  const reloaded = atlas.group.children.find(m => m.userData.crossing?.kind === 'landmark');
  const night = reloaded.material;
  assert.equal(night.customProgramCacheKey(),'osage-q243-wash-1');
  night.addEventListener('dispose',() => ++nightDisposed);
  atlas.setLandmarkNight(false);
  assert.notEqual(reloaded.material,night);
}
await atlas.update(outside);
if (tower) assert.equal(nightDisposed,2);
assert.equal(atlas.snapshot().buffers,0);

const expected = new Map(JSON.parse(await readFile(reference)).map(([x,z,parts])=>[[x,z].join(),parts]));
const before = pages;
let checked = 0;
for (const [px,pz] of directory.pages) {
  await select(px*729,pz*729);
  for (let x=px*9;x<px*9+9;++x) for (let z=pz*9;z<pz*9+9;++z) {
    const parts = expected.get([x,z].join()) ?? [];
    assert.deepEqual(atlas.lookup(x*81,z*81),parts);
    assert.deepEqual(atlas.lookup(x*81+80.99,z*81+80.99),parts);
    if (parts.length) ++checked;
  }
}
assert.equal(pages-before,directory.pages.length);
assert.equal(checked,expected.size);
console.log({checked,warm,peak:atlas.snapshot().peakBuffers});
atlas.dispose();
assert.equal(atlas.snapshot().buffers,0);
assert.throws(() => atlas.cell(...first),/invalid municipal/);
material.dispose();
crossingMaterial.dispose();
