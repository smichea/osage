// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {basename, dirname, join} from 'node:path';
import {inflateSync} from 'node:zlib';
import * as THREE from 'three';
import {loadCitySkyline} from './city-skyline.mjs';

const [root, sky, path, mode, sourceCounts] = process.argv.slice(2);
const header = JSON.parse(await readFile(path));
const material = new THREE.MeshBasicMaterial();
const crossingMaterial = new THREE.MeshBasicMaterial({vertexColors:true});
const read = name => readFile(join(dirname(path),name));
const reads = [];
let corrupt;
const banks = header.pages.filter(p => p.kind === 'bank');
const near = banks.length ? [1500,-1200,1500,-1200] : [1000,-1000,1000,-1000];
const view = await loadCitySkyline({
  footprint:basename(root,'.json'), skyline:basename(sky,'.json'), crossing:basename(path,'.json'),
  material, crossingMaterial, windowXZ:near,
  readBoundary:name => readFile(join(dirname(root),name)),
  readSkyline:name => readFile(join(dirname(sky),name)),
  async readCrossing(name) {
    reads.push(name);
    const bytes = await read(name);
    if (name === corrupt) bytes[0] ^= 1;
    return bytes;
  }
});
let disposedMaps = 0, disposedMaterials = 0, disposedBase = 0;
crossingMaterial.addEventListener('dispose', () => ++disposedBase);
const meshes = () => view.group.children.filter(m => m.userData.crossing);
const initial = meshes();
await assert.rejects(view.reload(basename(sky,'.json'),near),/linked skyline/);
if (banks.length) {
  const local = banks.filter(p => reads.includes(p.sha256+'.z'));
  assert.deepEqual(local.map(p => p.object).sort(), ['visual/Eiffel-bank','visual/Grenelle-bank']);
  const selected = local.reduce((n,p) => n+p.bytes,0);
  const all = banks.reduce((n,p) => n+p.bytes,0);
  assert.ok(selected < all * (mode === 'fixture' ? .5 : .02));
  console.log({selected,all});
} else {
  assert.equal(reads.length, 3);
  assert.deepEqual(initial.map(m => m.userData.crossing.kind).sort(), ['bridge','water']);
}
const warm = view.snapshot().buffers;
const full = [-10000,-10000,10000,10000];
corrupt = header.pages.findLast(p => p.kind === (banks.length ? 'bank' : 'water') && !reads.includes(p.sha256+'.z')).sha256+'.z';
await assert.rejects(view.update(full), /digest/);
assert.equal(view.snapshot().buffers,warm);
assert.ok(initial.every(m => meshes().includes(m)));
corrupt = undefined;
await view.update(full);
assert.equal(meshes().length,header.pages.length);
assert.ok(view.group.children.some(m => m.userData.buildings));
const seams = new Map(), ids = new Set(), byObject = {};
let error = 0, bridgeTriangles = 0, bankTriangles = 0;
for (const mesh of meshes()) {
  const {kind,digest,ranges} = mesh.userData.crossing;
  const rows = JSON.parse(inflateSync(await read(digest+'.z')));
  const {position,color} = mesh.geometry.attributes;
  let offset = 0;
  for (const [part,[id,rgb,points,indices,codes,uv]] of rows.entries()) {
    const range = ranges[part];
    assert.equal(range.id,id);
    if (uv) {
      const [base, owned] = mesh.material;
      assert.equal(base,crossingMaterial);
      const map = owned.map;
      assert.equal(map.colorSpace,THREE.SRGBColorSpace);
      assert.equal(map.wrapS,THREE.RepeatWrapping);
      assert.equal(map.wrapT,THREE.RepeatWrapping);
      assert.equal(map.flipY,false);
      assert.equal(map.generateMipmaps,true);
      assert.equal(map.minFilter,THREE.LinearMipmapLinearFilter);
      assert.deepEqual(mesh.geometry.groups.filter(g => g.materialIndex === 1),
        [{start:range.start,count:range.count,materialIndex:1}]);
      const pixels = map.image.data;
      const gray = new Uint8Array(256*256);
      for (let i=0; i<gray.length; ++i) {
        gray[i] = pixels[4*i];
        assert.equal(gray[i],pixels[4*i+1]);
        assert.equal(gray[i],pixels[4*i+2]);
        assert.equal(pixels[4*i+3],255);
      }
      assert.equal(createHash('sha256').update(gray).digest('hex'),
        'b6d73501440d1f8cdb5e6008c27a2f87baf85b6c81d553d9669290b52dd8266d');
      for (const [i,pair] of uv.entries())
        assert.deepEqual(new THREE.Vector2().fromBufferAttribute(mesh.geometry.attributes.uv,offset+i).toArray(),
          pair.map(Math.fround));
      map.addEventListener('dispose', () => ++disposedMaps);
      owned.addEventListener('dispose', () => ++disposedMaterials);
      console.log({rgba:pixels.byteLength,uv:mesh.geometry.attributes.uv.array.byteLength});
    }
    if (kind === 'bank') {
      assert.equal(mesh.userData.crossing.role, 'illustrative');
      assert.equal(banks.find(p => p.sha256 === digest).object,id);
      bankTriangles += indices.length/3;
    }
    if (kind === 'bridge') {
      ids.add(id);
      byObject[id]=(byObject[id]??0)+indices.length/3;
      bridgeTriangles += indices.length/3;
    }
    for (let i=0;i<indices.length;++i)
      assert.equal(mesh.geometry.index.getX(range.start+i),offset+indices[i]);
    if (kind === 'water') {
      const area = (a,b,c) => (b[0]-a[0])*(c[2]-a[2])-(b[2]-a[2])*(c[0]-a[0]);
      for (let i=0; i<indices.length; i+=3) {
        const face = indices.slice(i,i+3);
        const original = face.map(j => points[j]);
        const actual = face.map(j => new THREE.Vector3().fromBufferAttribute(position,offset+j).toArray());
        assert.ok(area(...original)*area(...actual) > 0);
      }
    }
    for (const [i,p] of points.entries()) {
      const actual = new THREE.Vector3().fromBufferAttribute(position,offset+i).add(mesh.position).toArray();
      assert.deepEqual(new THREE.Vector3().fromBufferAttribute(color,offset+i).toArray(),(codes ? rgb[codes[i]] : rgb).map(Math.fround));
      for (let k=0;k<3;++k) error = Math.max(error,Math.abs(actual[k]-p[k]));
      if (kind === 'water' && (p[0]%729 === 0 || p[2]%729 === 0)) {
        const key = p.join();
        const copies = seams.get(key) ?? [];
        if (copies.length) assert.deepEqual(actual,copies[0]);
        copies.push(actual);
        seams.set(key,copies);
      }
    }
    offset += points.length;
  }
}
assert.equal(bankTriangles,banks.length ? (mode === 'fixture' ? 6 : 13081) : 0);
if(mode==='source') assert.deepEqual(byObject,JSON.parse(sourceCounts));
else assert.equal(bridgeTriangles,mode === "fixture" ? 3 : 5358);
assert.deepEqual([...ids].sort(),['collider/rail','collider/road','visual/viaduct']);
assert.ok(error < .001);
assert.ok(seams.size > 0);
for (const copies of seams.values()) assert.ok(copies.length === 2 || copies.length === 4);
await view.update(near);
assert.equal(disposedMaps,header.pages.some(p => p.masonry_part !== undefined) ? 1 : 0);
assert.equal(disposedMaterials,disposedMaps);
assert.equal(disposedBase,0);
assert.equal(view.snapshot().buffers,warm);
assert.ok(initial.every(m => meshes().includes(m)));
console.log({bankTriangles, bridgeTriangles, shared:seams.size, error, warm});
view.dispose();
material.dispose();
crossingMaterial.dispose();
