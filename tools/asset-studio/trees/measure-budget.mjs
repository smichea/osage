// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// D-1269. Compare two admission policies for exactly the same collection.
import * as T from 'three';
import {planTreeCell, treeLevel} from '../../../assets/procedural/trees/web/tree.mjs';
import {stemBounds} from '../../../assets/procedural/trees/web/habit.mjs';
import {barkCost} from '../../../crates/osage-procedural/web/bark-budget.mjs';

const width = 768, height = 432;
const history = [{id: 1, year: 1, kind: 'wound', height: 1.8, turn: .5, width: .16, length: .43}];
const positions = [[-2.2, 0, -5], [1.5, 0, -11], [11, 0, -21], [-22, 0, -28], [41, 0, -48]];

function error(reference, image) {
  let occupied = 0, sum = 0, peak = 0, above16 = 0;
  for (let i = 0; i < reference.length; i += 4) {
    if (reference[i+3] !== image[i+3]) throw Error('Coverage changed');
    if (!reference[i+3]) continue;
    occupied++;
    let max = 0;
    for (let c = 0; c < 3; c++) {
      const delta = Math.abs(image[i+c] - reference[i+c]);
      sum += delta;
      max = Math.max(max, delta);
    }
    peak = Math.max(peak, max);
    if (max > 16) above16++;
  }
  if (!occupied) throw Error('Empty image');
  return {occupied, mean: sum / (3 * occupied), peak, above16};
}

export function measureBudget(seed = 1253) {
  const renderer = new T.WebGLRenderer({alpha: true, antialias: true, preserveDrawingBuffer: true});
  renderer.setSize(width, height);
  const gl = renderer.getContext(), storage = gl.texStorage2D;
  let allocated = 0, baseBytes = 0, maps = 0;
  gl.texStorage2D = function (target, levels, format, w, h) {
    if (target === gl.TEXTURE_2D && (format === gl.RGBA8 || format === gl.SRGB8_ALPHA8)) {
      maps++;
      baseBytes += 4 * w * h;
      // WebGL converts the supplied level count to GLsizei.
      for (let i = 0; i < Math.trunc(levels); i++)
        allocated += 4 * Math.max(1, w >> i) * Math.max(1, h >> i);
    }
    return storage.apply(this, arguments);
  };
  const camera = new T.PerspectiveCamera(60, width / height, .1, 150);
  camera.position.set(0, 2.4, 0);
  const entries = ['birch', 'oak', 'fir', 'beech', 'willow'].map((species, i) =>
    ({id: species, species, seed, position: positions[i]}));
  const uniform = [0, 1, 2, 3].map(textureMip => {
    const costs = entries.map(({species}) => barkCost(stemBounds(species, seed).height, textureMip));
    return {levels: entries.map(({id}) => ({id, textureMip})),
      bytes: costs.reduce((total, c) => total + c.bytes, 0),
      baseBytes: costs.reduce((total, c) => total + c.baseBytes, 0)};
  });
  const cache = new Map();
  function render(plan) {
    const lookup = new Map(plan.levels.map(l => [l.id, l.textureMip]));
    const mips = entries.map(e => lookup.get(e.id));
    const key = mips.join(',');
    if (cache.has(key)) return cache.get(key);
    const scene = new T.Scene(), sun = new T.DirectionalLight(0xfff9eb, 2.1);
    sun.position.set(1, 2, 1.3);
    scene.add(sun, new T.HemisphereLight(0xfffffa, 0xb7bd9e, 1.6));
    const leaves = [];
    for (const [i, {species, position}] of entries.entries()) {
      const tree = treeLevel(species, seed, {distance: 20, share: .15, minRadius: .01,
        textureMip: mips[i]}, history, 2);
      tree.position.fromArray(position);
      tree.rotation.y = .3 * i;
      leaves.push(tree.getObjectByName('foliage'));
      scene.add(tree);
    }
    function frame(calls) {
      renderer.render(scene, camera);
      const rgba = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR || renderer.info.render.calls !== calls)
        throw Error('Incomplete budget render');
      return rgba;
    }
    allocated = baseBytes = maps = 0;
    const full = frame(3 * entries.length), {triangles} = renderer.info.render;
    for (const mesh of leaves) mesh.visible = false;
    const wood = frame(2 * entries.length);
    if (maps !== 6 * entries.length || allocated !== plan.bytes || baseBytes !== plan.baseBytes)
      throw Error('Unexpected storage: ' + JSON.stringify({maps, allocated, baseBytes, expected: plan.bytes}));
    scene.traverse(m => {
      if (!m.isMesh) return;
      if (m.isInstancedMesh) m.dispose();
      m.geometry.dispose();
      for (const name of ['map', 'roughnessMap', 'normalMap']) m.material[name]?.dispose();
      m.material.dispose();
    });
    const result = {full, wood, mips, triangles, allocated, baseBytes};
    cache.set(key, result);
    return result;
  }

  try {
    const ref = render(uniform[0]);
    const results = [];
    for (const mib of [1, 2, 4, 8]) {
      const maxBytes = mib * 1024 ** 2;
      const best = uniform.find(level => level.bytes <= maxBytes);
      const selected = planTreeCell(entries, camera, {width, height, maxBytes,
        maxTextureSize: renderer.capabilities.maxTextureSize});
      if (!selected.ok || !best || selected.bytes > maxBytes) throw Error('Invalid allocation');
      for (const [policy, plan] of [['uniform', best], ['adaptive', selected]]) {
        const {full, wood, triangles, ...cost} = render(plan);
        if (triangles !== ref.triangles) throw Error('Geometry changed');
        results.push({seed, mib, policy, ...cost, triangles, referenceBytes: ref.allocated,
          full: error(ref.full, full), wood: error(ref.wood, wood)});
      }
    }
    return results;
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
