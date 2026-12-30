// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {crc32, deflateSync} from 'node:zlib';
import {DoubleSide, Matrix3, Matrix4, Scene, Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {treeGLB} from '../../../crates/osage-procedural/web/tree-export.mjs';
import {tree, treeLevel, treeLOD, treeTransition} from '../../../assets/procedural/trees/web/tree.mjs';

// Node's stand-in for an RGBA8 canvas. Like rgba_png in
// tools/object-convert/fixtures/make_appearance.py it uses filter 0.
// Deliberately offers no drawImage on plain DataTexture records.
function png({data, width, height}) {
  const size = width * 4;
  assert.equal(data.length, size * height);
  const rows = Buffer.alloc((size + 1) * height);
  for (let y = 0; y < height; y++) rows.set(data.subarray(y * size, (y + 1) * size), y * (size + 1) + 1);
  function chunk(type, bytes) {
    const out = Buffer.alloc(bytes.length + 12);
    out.writeUInt32BE(bytes.length);
    out.write(type, 4);
    out.set(bytes, 8);
    out.writeUInt32BE(crc32(out.subarray(4, -4)), bytes.length + 8);
    return out;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 6], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

globalThis.FileReader ??= class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend();
  }
};
globalThis.OffscreenCanvas = class {
  getContext() {
    return {putImageData: image => { this.image = image; }};
  }
  async convertToBlob({type}) {
    assert.equal(type, 'image/png');
    return new Blob([png(this.image)], {type});
  }
};
globalThis.ImageData = class {
  constructor(data, width, height) { Object.assign(this, {data, width, height}); }
};
globalThis.self = globalThis;
// GLTFLoader resolves images through local blob URLs. Keep the compressed
// bytes so each material slot can be compared to the expected source PNG.
globalThis.createImageBitmap = async blob => ({png: Buffer.from(await blob.arrayBuffer())});

function verifyContainer(bytes, compact) {
  const glb = Buffer.from(bytes);
  assert.equal(glb.toString('ascii', 0, 4), 'glTF');
  assert.equal(glb.readUInt32LE(4), 2);
  assert.equal(glb.readUInt32LE(8), glb.length);
  const json = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
  assert.equal(json.buffers.length, 1);
  assert.equal(json.buffers[0].uri, undefined);
  assert.equal(json.images.length, 6);
  for (const image of json.images) {
    assert.equal(image.uri, undefined);
    assert.ok(json.bufferViews[image.bufferView]);
    assert.equal(image.mimeType, 'image/png');
  }
  assert.equal(json.cameras, undefined);
  assert.equal(json.meshes.length, 3);
  assert.equal(json.nodes.length, 4);
  const extensions = compact ? ['EXT_mesh_gpu_instancing'] : [];
  assert.deepEqual(json.extensionsRequired ?? [], extensions);
  assert.deepEqual(json.extensionsUsed ?? [], extensions);
  for (const mesh of json.meshes) {
    const c = json.accessors[mesh.primitives[0].attributes.COLOR_0];
    assert.ok(Math.min(...c.min) >= 0 && Math.max(...c.max) <= 1);
  }
}

function verifyWood(source, loaded) {
  for (const name of ['trunk', 'branches']) {
    const a = source.getObjectByName(name), b = loaded.getObjectByName(name);
    assert.deepEqual(b.geometry.index.array, a.geometry.index.array);
    for (const attr of ['position', 'color', 'normal', 'uv'])
      assert.deepEqual(b.geometry.attributes[attr].array, a.geometry.attributes[attr].array);
    for (const key of ['map', 'normalMap', 'roughnessMap']) {
      const expected = a.material[key].image;
      const data = expected.data.slice();
      if (key === 'normalMap') for (let i = 1; i < data.length; i += 4) data[i] = 255 - data[i];
      const texture = b.material[key];
      assert.equal(texture.colorSpace, a.material[key].colorSpace);
      assert.equal(texture.flipY, false);
      // Three aligns embedded image views to a four-byte boundary.
      const encoded = png({...expected, data}), bytes = texture.image.png;
      assert.ok(bytes.subarray(0, encoded.length).equals(encoded), name + ' ' + key);
      assert.ok(bytes.length - encoded.length <= 3 && bytes.subarray(encoded.length).every(n => n === 0));
    }
    assert.equal(b.material.metalness, 0);
    assert.equal(b.material.roughness, a.material.roughness);
    assert.equal(b.material.normalScale.x, a.material.normalScale.x);
    assert.equal(b.material.normalScale.y, -a.material.normalScale.y);
  }
}

function verifyCrown(a, b, compact) {
  assert.equal(b.material.side, DoubleSide);
  assert.equal(b.visible, true);
  assert.equal(Boolean(b.isInstancedMesh), compact);
  const ga = a.geometry, gb = b.geometry;
  const copies = compact ? 1 : a.count;
  if (compact) assert.equal(b.count, a.count);
  assert.equal(gb.index.count, copies * ga.index.count);
  const n = ga.attributes.position.count;
  assert.equal(gb.attributes.position.count, copies * n);
  const original = new Matrix4(), actual = new Matrix4(), normal = new Matrix3();
  const v = new Vector3(), w = new Vector3();
  let colourError = 0, spatialError = 0;
  for (let i = 0; i < a.count; i++) {
    a.getMatrixAt(i, original);
    normal.getNormalMatrix(original);
    if (compact) {
      b.getMatrixAt(i, actual);
      for (let k = 0; k < 16; k++)
        spatialError = Math.max(spatialError, Math.abs(actual.elements[k] - original.elements[k]));
    }
    const first = compact ? 0 : i * n;
    if (!compact || i === 0) {
      for (let k = 0; k < ga.index.count; k++)
        assert.equal(gb.index.getX(i * ga.index.count + k), first + ga.index.getX(k));
    }
    for (let j = 0; j < n; j++) {
      const k = first + j;
      assert.equal(gb.attributes.uv.getX(k), ga.attributes.uv.getX(j));
      assert.equal(gb.attributes.uv.getY(k), ga.attributes.uv.getY(j));
      v.fromBufferAttribute(ga.attributes.position, j);
      w.fromBufferAttribute(gb.attributes.position, k);
      if (!compact) v.applyMatrix4(original);
      spatialError = Math.max(spatialError, v.distanceTo(w));
      v.fromBufferAttribute(ga.attributes.normal, j);
      w.fromBufferAttribute(gb.attributes.normal, k);
      if (!compact) v.applyNormalMatrix(normal);
      spatialError = Math.max(spatialError, v.distanceTo(w), Math.abs(1 - w.length()));
      for (let c = 0; c < 3; c++) {
        const input = ga.attributes.color.array[3 * j + c] * a.instanceColor.array[3 * i + c];
        const output = gb.attributes.color.array[3 * k + c] * (compact ? b.instanceColor.array[3 * i + c] : 1);
        colourError = Math.max(colourError, Math.abs(input - output));
      }
    }
  }
  assert.ok(colourError < 1e-6 && spatialError < 1e-5);
  return {spatialError, colourError};
}

const injury = [{id: 1, year: 1, kind: 'wound', height: 1.8, turn: .5, width: .16, length: .43}];

test('round trip a hidden crown, six maps and the selected bark through both GLB modes', async t => {
  const source = tree('birch', 1253, 0, injury, 1);
  const scene = new Scene();
  scene.add(source);
  const crown = source.getObjectByName('foliage');
  crown.visible = false;
  const tints = crown.instanceColor.array.slice();
  const colours = crown.geometry.attributes.color.array.slice();
  const sizes = {};
  for (const mode of ['compact', 'portable']) {
    const compact = mode === 'compact';
    const bytes = await treeGLB(source, mode);
    verifyContainer(bytes, compact);
    const {scene: loaded} = await new GLTFLoader().parseAsync(bytes, '');
    assert.equal(loaded.children.length, 1);
    assert.equal(loaded.children[0].userData.year, 1);
    verifyWood(source, loaded);
    const errors = verifyCrown(crown, loaded.getObjectByName('foliage'), compact);
    sizes[mode] = bytes.byteLength;
    t.diagnostic(JSON.stringify({mode, count: crown.count, bytes: bytes.byteLength, ...errors}));
    assert.equal(source.parent, scene);
    assert.equal(crown.visible, false);
    assert.deepEqual(crown.instanceColor.array, tints);
    assert.deepEqual(crown.geometry.attributes.color.array, colours);
  }
  assert.ok(sizes.portable > sizes.compact);
  await assert.rejects(treeGLB(source, 'unknown'), RangeError);
  await assert.rejects(treeGLB(scene), TypeError);
});

test('a transition view cannot silently export a partial crown as a static tree', async () => {
  const view = treeTransition('birch', 1253, [{distance: 20, share: .15, minRadius: .01}]);
  for (const distance of [0, 19, 20]) {
    view.setDistance(distance);
    for (const mode of ['compact', 'portable']) await assert.rejects(treeGLB(view.group, mode), /static tree level/);
  }
});

test('standalone geometry and smaller wounded bark maps each reduce birch GLB size', async t => {
  const band = {distance: 50, share: .03, minRadius: .015};
  const control = treeLOD('birch', 1253, [band], injury, 1, 'two-triangle').levels[1].object;
  const source = treeLevel('birch', 1253, {...band, textureMip: 0}, injury, 1);
  const reduced = treeLevel('birch', 1253, {...band, textureMip: 2}, injury, 1);
  assert.deepEqual(source.userData.reduction, control.userData.reduction);
  assert.deepEqual(reduced.userData.reduction, {...control.userData.reduction, textureMip: 2});
  for (const name of ['trunk', 'branches']) {
    const a = source.getObjectByName(name), b = reduced.getObjectByName(name);
    assert.equal(a.geometry.index.count, control.getObjectByName(name).geometry.index.count);
    assert.deepEqual(b.geometry.index.array, a.geometry.index.array);
    for (const key of ['position', 'color', 'normal', 'uv'])
      assert.deepEqual(b.geometry.attributes[key].array, a.geometry.attributes[key].array);
    for (const key of ['map', 'normalMap', 'roughnessMap']) {
      assert.equal(b.material[key].image.width, a.material[key].image.width / 4);
      assert.equal(b.material[key].image.height, Math.floor(a.material[key].image.height / 4));
    }
  }
  for (const key of ['instanceMatrix', 'instanceColor'])
    assert.deepEqual(reduced.getObjectByName('foliage')[key].array, source.getObjectByName('foliage')[key].array);
  for (const mode of ['compact', 'portable']) {
    let previousBytes = (await treeGLB(control, mode)).byteLength;
    for (const group of [source, reduced]) {
      const bytes = await treeGLB(group, mode);
      const textureMip = group.userData.reduction.textureMip ?? 0;
      t.diagnostic(JSON.stringify({mode, textureMip, previousBytes, bytes: bytes.byteLength}));
      assert(bytes.byteLength < previousBytes, mode + ' mip ' + textureMip);
      previousBytes = bytes.byteLength;
      verifyContainer(bytes, mode === 'compact');
      const {scene} = await new GLTFLoader().parseAsync(bytes, '');
      assert.equal(scene.children[0].userData.year, 1);
      assert.deepEqual(scene.children[0].userData.reduction, group.userData.reduction);
      verifyWood(group, scene);
      verifyCrown(control.getObjectByName('foliage'), scene.getObjectByName('foliage'), mode === 'compact');
    }
  }
});

for (const [species, blades] of [['birch', 'original'], ['fir', 'two-triangle']]) {
  test('export the reduced ' + species + ' with its own indices and attached blades', async () => {
    const lod = treeLOD(species, 1253, [{distance: 50, share: .03, minRadius: .015}], [], 0, blades);
    const source = lod.levels[1].object;
    const full = lod.levels[0].object.getObjectByName('branches').geometry;
    assert(source.getObjectByName('branches').geometry.index.count < full.index.count);
    for (const mode of ['compact', 'portable']) {
      const bytes = await treeGLB(source, mode);
      verifyContainer(bytes, mode === 'compact');
      const {scene} = await new GLTFLoader().parseAsync(bytes, '');
      assert.deepEqual(scene.children[0].userData.reduction, source.userData.reduction);
      verifyWood(source, scene);
      verifyCrown(source.getObjectByName('foliage'), scene.getObjectByName('foliage'), mode === 'compact');
      assert.equal(source.parent, lod);
      assert.equal(source.visible, false);
    }
  });
}

test('both GLB modes retain a bright custom blade, a separate bark and the resolved DNA', async () => {
  const band = {distance: 50, share: .03, minRadius: .015, textureMip: 2};
  const dna = {leaf: 'oak', green: '#ffffff', leafScale: 1.25, bark: 'willow', relief: .5,
    crown: [.3, .65, .71, .47, .12], secondary: .8, girth: .48};
  const source = treeLevel('birch', 1253, band, injury, 1, 'two-triangle', dna);
  for (const mode of ['compact', 'portable']) {
    const bytes = await treeGLB(source, mode);
    const {scene} = await new GLTFLoader().parseAsync(bytes, '');
    assert.equal(scene.children[0].userData.schema, 'osage.tree/2');
    assert.deepEqual(scene.children[0].userData.dna, dna);
    verifyWood(source, scene);
    verifyCrown(source.getObjectByName('foliage'), scene.getObjectByName('foliage'), mode === 'compact');
  }
});

test('both GLB modes retain a short tree with its own structural controls and dated wound', async () => {
  const growth = {height: 4, branches: 4, start: .248, lift: .451, droop: .12, twist: .27, bend: .218};
  const source = tree('beech', 1253, 0, injury, 1, {growth});
  for (const mode of ['compact', 'portable']) {
    const bytes = await treeGLB(source, mode);
    const {scene} = await new GLTFLoader().parseAsync(bytes, '');
    assert.equal(scene.children[0].userData.schema, 'osage.tree/3');
    assert.deepEqual(scene.children[0].userData.dna.growth, growth);
    verifyWood(source, scene);
    verifyCrown(source.getObjectByName('foliage'), scene.getObjectByName('foliage'), mode === 'compact');
  }
});

test('both GLB modes retain a folded fan, its column surface and V4 profile', async () => {
  const source = tree('fan', 1253, 0, injury, 1, {green: '#ffffff'});
  for (const mode of ['compact', 'portable']) {
    const bytes = await treeGLB(source, mode);
    verifyContainer(bytes, mode === 'compact');
    const {scene} = await new GLTFLoader().parseAsync(bytes, '');
    assert.equal(scene.children[0].userData.schema, 'osage.tree/4');
    assert.deepEqual(scene.children[0].userData.dna, source.userData.dna);
    verifyWood(source, scene);
    verifyCrown(source.getObjectByName('foliage'), scene.getObjectByName('foliage'), mode === 'compact');
  }
});

test('GLB preserves flowering layers and omits empty winter accessors in both modes', async () => {
  const {defaultBloom} = await import('../../../assets/procedural/trees/web/bloom.mjs');
  const {defaultGrowth} = await import('../../../assets/procedural/trees/web/growth.mjs');
  const growth = {...defaultGrowth('birch'), branches: 4, height: 6};
  for (const season of ['spring', 'winter']) {
    const bloom = {...defaultBloom, season, colour: '#ffffff'};
    const root = tree('birch', 1253, 0, injury, 1, {growth, bloom});
    for (const m of root.children) if (m.isInstancedMesh) m.visible = false;
    for (const mode of ['compact', 'portable']) {
      const bytes = await treeGLB(root, mode);
      const {scene} = await new GLTFLoader().parseAsync(bytes, '');
      const [loaded] = scene.children;
      assert.deepEqual(loaded.userData.dna.bloom, bloom);
      assert.equal(loaded.userData.schema, 'osage.tree/5');
      assert.equal(loaded.children.length, season === 'spring' ? 4 : 2);
      for (const name of ['foliage', 'flowers']) {
        const part = loaded.getObjectByName(name);
        if (season === 'winter') assert.equal(part, undefined);
        else verifyCrown(root.getObjectByName(name), part, mode === 'compact');
      }
    }
  }
});

test('both GLB modes preserve tree life controls and omit only dormant foliage',async()=>{
  const {defaultGrowth}=await import('../../../assets/procedural/trees/web/growth.mjs');
  const growth={...defaultGrowth('birch'),branches:4,height:6};
  for (const season of ['autumn','winter']) {
    const life={maturity:.6,asymmetry:.5,bearing:.4,vigour:.8,season,habit:'deciduous',autumn:'#c54a23'};
    const source=tree('birch',1253,0,injury,1,{growth,life});
    for (const mode of ['compact','portable']) {
      const bytes=await treeGLB(source,mode);
      const {scene}=await new GLTFLoader().parseAsync(bytes,'');
      const loaded=scene.children[0];
      assert.equal(loaded.userData.schema,'osage.tree/6');
      assert.deepEqual(loaded.userData.dna.life,life);
      verifyWood(source,scene);
      if (season==='winter') assert.equal(loaded.getObjectByName('foliage'),undefined);
      else verifyCrown(source.getObjectByName('foliage'),loaded.getObjectByName('foliage'),mode==='compact');
    }
  }
});
