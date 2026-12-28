// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {Line3, Matrix4, PerspectiveCamera, Vector3} from 'three';
import {arborLOD} from '../../../../crates/osage-procedural/web/arbor.mjs';
import {skeleton} from './habit.mjs';
import {tree, treeLOD} from './tree.mjs';

const seed = 1253;
const bands = [{distance: 20, share: .15, minRadius: .01}, {distance: 50, share: .03, minRadius: .015}];
const injury = [{id: 1, year: 1, kind: 'wound', height: 1.8, turn: .5, width: .16, length: .43}];
const attributes = ['position', 'normal', 'uv', 'color'];

test('reject a broken support chain or reversed budgets before taking ownership', () => {
  const {axes} = skeleton('birch', seed);
  const base = tree('birch', seed, 0);
  const invalid = (axes, bands) => {
    assert.throws(() => arborLOD(axes, base, bands), RangeError);
    assert.equal(base.parent, null);
  };
  invalid([...axes, axes[0]], bands);
  invalid(axes.filter(a => a.path !== '/0'), bands);
  invalid(axes.slice(1), bands);
  invalid(axes, bands.toReversed());
  for (const patch of [{share: 0}, {share: .8}, {minRadius: .001}, {distance: Infinity}, {distance: 20}])
    invalid(axes, [bands[0], {...bands[1], ...patch}]);
});

test('reject incomplete blades before taking ownership of the tree', () => {
  const {axes} = skeleton('birch', seed);
  const base = tree('birch', seed, 0);
  const source = base.getObjectByName('foliage').geometry;
  const invalid = geometry => {
    assert.throws(() => arborLOD(axes, base, bands, geometry), RangeError);
    assert.equal(base.parent, null);
  };
  invalid(source.clone().setIndex(null));
  invalid(source.clone().setIndex([0, 1, source.attributes.position.count]));
  invalid(source.clone().setIndex([...source.index.array, 0, 1, 2]));
  invalid(source.clone().deleteAttribute('uv'));
  invalid(source.clone().deleteAttribute('normal'));
  assert.throws(() => treeLOD('birch', seed, bands, [], 0, 'unknown'), RangeError);
});

for (const mode of ['original', 'two-triangle']) {
  test(mode + ' selects the same far band alone and in a longer sequence', () => {
    const build = levels => treeLOD('birch', 42, levels, [], 0, mode).levels.at(-1).object;
    const a = build(bands), b = build([bands[1]]);
    for (const part of ['branches', 'foliage']) sameMesh(a.getObjectByName(part), b.getObjectByName(part));
    for (const key of ['instanceMatrix', 'instanceColor'])
      assert.deepEqual(a.getObjectByName('foliage')[key].array, b.getObjectByName('foliage')[key].array);
  });
}

function sameMesh(a, b) {
  assert.deepEqual(a.geometry.index.array, b.geometry.index.array);
  for (const key of attributes) assert.deepEqual(a.geometry.attributes[key].array, b.geometry.attributes[key].array);
}

function extent(crown) {
  const matrix = new Matrix4(), root = new Vector3(), point = new Vector3();
  const vertices = new Set(crown.geometry.index.array);
  const xs = Array.from(vertices, v => crown.geometry.attributes.position.getX(v));
  const span = Math.max(...xs) - Math.min(...xs);
  let max = 0, width = 0;
  for (let i = 0; i < crown.count; i++) {
    crown.getMatrixAt(i, matrix);
    width = Math.max(width, span * point.setFromMatrixColumn(matrix, 0).length());
    root.setFromMatrixPosition(matrix);
    for (const v of vertices) {
      point.fromBufferAttribute(crown.geometry.attributes.position, v).applyMatrix4(matrix);
      max = Math.max(max, point.distanceToSquared(root));
    }
  }
  return {reach: Math.sqrt(max), width};
}

function instanceBytes(crown) {
  return crown.instanceMatrix.array.byteLength + crown.instanceColor.array.byteLength;
}

function checkDistances(lod) {
  assert(lod.isLOD);
  assert.deepEqual(lod.levels.map(l => l.distance), [0, 20, 50]);
  const camera = new PerspectiveCamera();
  lod.updateMatrixWorld();
  // On the return journey, crossing the outward threshold alone should
  // not switch the mesh back. Only one group should be drawn at a time.
  for (const [z, level] of [[0, 0], [19, 0], [20, 1], [49, 1], [50, 2], [46, 2], [44, 1], [19, 1], [17, 0]]) {
    camera.position.z = z;
    camera.updateMatrixWorld();
    lod.update(camera);
    assert.equal(lod.getCurrentLevel(), level);
    assert.deepEqual(lod.levels.map(l => l.object.visible), [0, 1, 2].map(i => i === level));
  }
}

// Match by the actual local origin, in light-detail insertion order.
// The expected support comes from the original plant, independent of
// the ranking or any metadata emitted by the level builder.
function checkLeaves(source, crown, axes, previous, required) {
  const scale = Math.sqrt(source.count / crown.count);
  const a = source.instanceMatrix.array, b = crown.instanceMatrix.array;
  const origin = new Vector3(), base = new Vector3(), near = new Vector3(), line = new Line3();
  const slots = new Set();
  let i = 0, j = 0;
  for (const axis of axes) {
    for (let slot = 0; slot < axis.count; slot += 3, i++) {
      if (j === crown.count || !origin.fromArray(a, 16 * i + 12).equals(base.fromArray(b, 16 * j + 12))) continue;
      assert(!previous || previous.has(i), 'a coarser level introduced a new blade');
      assert(axis.points.some((p, k) => k && line.set(axis.points[k - 1], p)
        .closestPointToPoint(base, true, near).distanceToSquared(base) < 1e-12), axis.path);
      for (let c = 0; c < 3; c++) assert.equal(crown.instanceColor.array[3 * j + c], source.instanceColor.array[3 * i + c]);
      for (let c = 0; c < 12; c++) {
        const expected = Math.fround(a[16 * i + c] * scale);
        assert.equal(b[16 * j + c], expected, 'scale the basis about the insertion');
      }
      assert.equal(b[16 * j + 15], 1);
      slots.add(i);
      required.add(axis.path);
      j++;
    }
  }
  assert.equal(i, source.count);
  assert.equal(j, crown.count, 'every selected origin matches a source leaf in order');
  return slots;
}

function checkTubes(source, mesh, axes, required, minRadius) {
  for (const axis of axes) {
    if (axis.path.lastIndexOf('/') === 0 || Math.max(...axis.radii) >= minRadius) required.add(axis.path);
  }
  for (const path of required) {
    const parent = path.slice(0, path.lastIndexOf('/'));
    if (parent) required.add(parent);
  }
  // Read each ring stride from the first source quad. Reduced meshes
  // may leave unused vertices in shared buffers. Inspect only the tubes
  // actually referenced, including the duplicate vertices at the UV seam.
  const a = source.index.array, b = mesh.index.array;
  let i = 0, j = 0;
  for (const axis of axes) {
    const stride = a[i + 2] - a[i] - 1;
    const indices = 6 * (stride - 1) * (axis.points.length - 1);
    assert(stride >= 4);
    if (required.has(axis.path)) {
      const offset = b[j] - a[i];
      for (let k = 0; k < indices; k++) assert.equal(b[j + k], a[i + k] + offset, axis.path);
      for (const key of attributes) {
        const from = source.attributes[key], to = mesh.attributes[key];
        const size = stride * axis.points.length * from.itemSize;
        const start = a[i] * from.itemSize, out = b[j] * to.itemSize;
        assert.equal(from.itemSize, to.itemSize);
        assert.deepEqual(to.array.subarray(out, out + size), from.array.subarray(start, start + size), axis.path);
      }
      j += indices;
    }
    i += indices;
  }
  assert.equal(i, a.length);
  assert.equal(j, b.length);
}

for (const kind of ['oak', 'fir', 'beech', 'birch', 'willow']) {
  test(kind + ' keeps the supporting wood and anchored blades through a distance reversal', t => {
    const {axes} = skeleton(kind, seed);
    const source = tree(kind, seed, 0, injury, 1);
    const lod = treeLOD(kind, seed, bands, injury, 1, 'original');
    const paired = treeLOD(kind, seed, bands, injury, 1, 'two-triangle');
    checkDistances(lod);
    checkDistances(paired);
    const [full, ...levels] = lod.levels.map(l => l.object);
    const stem = source.getObjectByName('trunk'), leaves = source.getObjectByName('foliage');
    const wood = source.getObjectByName('branches').geometry;
    sameMesh(full.getObjectByName('branches'), source.getObjectByName('branches'));
    for (const key of ['instanceMatrix', 'instanceColor']) {
      assert.deepEqual(full.getObjectByName('foliage')[key].array, leaves[key].array);
    }
    for (const group of [full, ...levels]) {
      const trunk = group.getObjectByName('trunk');
      sameMesh(trunk, stem);
      sameMesh(group.getObjectByName('foliage'), leaves);
      for (const key of ['map', 'normalMap', 'roughnessMap']) {
        assert.deepEqual(trunk.material[key].image.data, stem.material[key].image.data);
      }
    }
    sameMesh(paired.levels[0].object.getObjectByName('foliage'), leaves);
    let previous, previousPair;
    for (const [i, group] of levels.entries()) {
      const {distance, share, minRadius} = bands[i];
      const crown = group.getObjectByName('foliage'), branches = group.getObjectByName('branches').geometry;
      assert.equal(crown.count, Math.ceil(leaves.count * share));
      const required = new Set();
      previous = checkLeaves(leaves, crown, axes, previous, required);
      const alternative = paired.levels[i + 1].object;
      const blades = alternative.getObjectByName('foliage'), supports = new Set();
      sameMesh(alternative.getObjectByName('branches'), group.getObjectByName('branches'));
      sameMesh(alternative.getObjectByName('trunk'), stem);
      assert.equal(blades.geometry.index.count, 6);
      assert(blades.count > crown.count);
      previousPair = checkLeaves(leaves, blades, axes, previousPair, supports);
      for (const slot of previous) assert(previousPair.has(slot));
      assert.deepEqual(supports, required, 'additional blades use the same supporting shoots');
      checkTubes(wood, branches, axes, required, minRadius);
      const fixed = stem.geometry.index.count + leaves.geometry.index.count * crown.count;
      const control = (fixed + wood.index.count) / 3;
      const triangles = (fixed + branches.index.count) / 3;
      assert(triangles < control);
      const pairedTriangles = (stem.geometry.index.count + branches.index.count) / 3 + 2 * blades.count;
      const original = extent(crown), fitted = extent(blades);
      const extraInstanceBytes = instanceBytes(blades) - instanceBytes(crown);
      assert(pairedTriangles <= triangles);
      assert(fitted.reach < original.reach && fitted.reach > 0);
      assert(fitted.width < original.width && fitted.width > 0);
      assert.equal(extraInstanceBytes, (blades.count - crown.count) * 19 * Float32Array.BYTES_PER_ELEMENT);
      t.diagnostic(JSON.stringify({kind, distance, leaves: crown.count, tubes: required.size, control, triangles,
        pairedLeaves: blades.count, pairedTriangles, original, fitted, extraInstanceBytes}));
    }
  });
}
