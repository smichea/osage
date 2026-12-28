// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// D-1270. Check the planned resources in a mixed WebGL2 scene.
import * as T from 'three';
import {treeDetails, treeLevel} from '../../../assets/procedural/trees/web/tree.mjs';
import {budgetDetail} from '../../../crates/osage-procedural/web/detail-budget.mjs';
import {latheDetail} from '../../../crates/osage-procedural/web/lathe-detail.mjs';
import {surfaceDetail} from '../../../crates/osage-procedural/web/surface-budget.mjs';
import {surfaceMaps} from '../../../crates/osage-procedural/web/surface-maps.mjs';
import {finish} from '../../../crates/osage-procedural/web/surface-recipes.mjs';
import {surfaceView} from '../../../crates/osage-procedural/web/surface-view.mjs';
import {surfaceTile} from '../../../crates/osage-procedural/web/surface.mjs';

const width = 768, height = 432;
const walls = [[-.3, 1.6, -20], [6.6, 1.6, -10]];
const posts = [[1, 0, -4.8], [-.6, 0, -12]];
const profile = [[.21, 0], [.21, .3], [.12, .5], [.09, 3.4], [.16, 3.6]]
  .map(([r, y]) => new T.Vector2(r, y));
const wound = {id: 1, year: 1, kind: 'wound', height: 1.8, turn: .5, width: .16, length: .43};

function measure(renderer, camera, scene, tree, wall, pole, plan, copies) {
  const gl = renderer.getContext(), storage = gl.texStorage2D, buffer = gl.bufferData;
  const actual = {bark: 0, stone: 0, pole: 0};
  const arrays = new Set([pole.index, ...Object.values(pole.attributes)].map(a => a.array));
  const wallDraws = new Set(), poleDraws = new Set();
  for (const mesh of scene.children) if (mesh.geometry === pole)
    mesh.onAfterRender = () => poleDraws.add(mesh);
  let owner, barkMaps = 0, stoneMaps = 0;
  for (const mesh of tree.children) mesh.onBeforeRender = () => { owner = 'bark'; };
  for (const mesh of scene.children) if (mesh.material === wall) {
    mesh.onBeforeRender = () => { owner = 'stone'; };
    mesh.onAfterRender = () => wallDraws.add(mesh);
  }
  // Attribute texture storage to its first draw. Geometry uploads can
  // precede the draw, so identify the lathe by its four source arrays.
  gl.texStorage2D = function (target, levels, format, w, h) {
    if (target === gl.TEXTURE_2D && (format === gl.RG8 || format === gl.RGBA8 || format === gl.SRGB8_ALPHA8)) {
      if (owner === 'stone') stoneMaps++;
      else if (owner === 'bark') barkMaps++;
      else throw Error('Unexpected texture owner');
      const stride = format === gl.RG8 ? 2 : 4;
      for (let i = 0; i < Math.trunc(levels); i++)
        actual[owner] += stride * Math.max(1, w >> i) * Math.max(1, h >> i);
    }
    return storage.apply(this, arguments);
  };
  gl.bufferData = function (target, data, usage) {
    if (arrays.has(data)) actual.pole += data.byteLength;
    return buffer.apply(this, arguments);
  };
  try {
    renderer.render(scene, camera);
    const {calls, triangles: sceneTriangles} = renderer.info.render;
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR || calls !== 5 + copies ||
        wallDraws.size !== 2 || poleDraws.size !== copies || barkMaps !== 6 || stoneMaps !== 2)
      throw Error('Incomplete or unshared mixed draw');
    if (plan.levels.length !== 3 || plan.levels.some(l => l.bytes !== actual[l.id]) ||
        actual.bark + actual.stone + actual.pole !== plan.bytes)
      throw Error('Resource bytes differ: ' + JSON.stringify({actual, plan}));
    const poleTriangles = poleDraws.size * pole.index.count / 3;
    if (poleTriangles !== plan.triangles) throw Error('Incorrect lathe triangle cost');
    return {actual, calls, sceneTriangles, poleTriangles, barkMaps, stoneMaps};
  } finally {
    gl.texStorage2D = storage;
    gl.bufferData = buffer;
  }
}

export function measureDetail(seed = 1253, copies = 1) {
  if (copies !== 1 && copies !== 2) throw new RangeError('Expected one or two posts');
  const renderer = new T.WebGLRenderer();
  renderer.setSize(width, height);
  try {
    const camera = new T.PerspectiveCamera(60, width / height, .1, 150);
    camera.position.set(0, 2.4, 0);
    camera.updateMatrixWorld();
    const birch = {id: 'bark', species: 'birch', seed, position: [-2.4, 0, -6]};
    const recipe = {version: 2, material: 'limestone', room: seed, surface: 7};
    const {metres} = finish(recipe);
    const tile = surfaceView([new T.Sphere(new T.Vector3(), .5 * Math.hypot(...metres))], metres);
    const density = surfaceView([new T.Sphere(new T.Vector3(0, 1.8, 0), 1.83)], [1]);
    const project = (view, position) => view(renderer, camera, new T.Matrix4().makeTranslation(...position));
    const wallPixels = walls.map(p => project(tile, p));
    const placements = posts.slice(0, copies);
    const entries = [...treeDetails([birch], camera, {width, height}),
      ...wallPixels.map(p => surfaceDetail('stone', p)),
      ...placements.map(p => latheDetail('pole', profile, project(density, p)))];
    const allocate = (maxBytes, maxTriangles) => budgetDetail(entries,
      {maxBytes, maxTriangles, maxTextureSize: renderer.capabilities.maxTextureSize});
    const {minimumBytes} = allocate(0);
    const mib = 1024 ** 2, coarse = copies * 2 * 8 * (profile.length - 1);
    const caps = [[minimumBytes], [mib], [10 * mib, coarse], [10 * mib]];
    const rows = caps.map(([maxBytes, maxTriangles = 1024]) => {
      const plan = allocate(maxBytes, maxTriangles);
      if (!plan.ok || plan.bytes > maxBytes || plan.triangles > maxTriangles) throw Error('Mixed plan exceeded budget');
      const keys = Object.fromEntries(plan.levels.map(l => [l.id, l.key]));
      const scene = new T.Scene();
      const tree = treeLevel(birch.species, seed, {distance: 20, share: .15, minRadius: .01,
        textureMip: keys.bark}, [wound], 2);
      tree.position.fromArray(birch.position);
      const maps = surfaceMaps(surfaceTile(recipe, keys.stone));
      const wall = new T.MeshStandardMaterial({map: maps.map, roughnessMap: maps.relief});
      const plane = new T.PlaneGeometry(...metres);
      for (const p of walls) {
        const mesh = new T.Mesh(plane, wall);
        mesh.position.fromArray(p);
        scene.add(mesh);
      }
      const pole = new T.LatheGeometry(profile, keys.pole);
      const metal = new T.MeshStandardMaterial();
      for (const p of placements) {
        const mesh = new T.Mesh(pole, metal);
        mesh.position.fromArray(p);
        scene.add(mesh);
      }
      scene.add(tree, new T.HemisphereLight(0xfffffa, 0xb7bd9e, 2));
      try {
        return {seed, copies, maxBytes, maxTriangles, bytes: plan.bytes, levels: plan.levels, wallPixels,
          ...measure(renderer, camera, scene, tree, wall, pole, plan, copies)};
      } finally {
        for (const m of tree.children) {
          if (m.isInstancedMesh) m.dispose();
          for (const key of ['map', 'roughnessMap', 'normalMap']) m.material[key]?.dispose();
          m.material.dispose();
          m.geometry.dispose();
        }
        plane.dispose();
        wall.dispose();
        maps.dispose();
        metal.dispose();
        pole.dispose();
      }
    });
    if (rows[0].bytes >= rows[3].bytes || rows[2].poleTriangles >= rows[3].poleTriangles ||
        rows[2].actual.bark !== rows[3].actual.bark || rows[2].actual.stone !== rows[3].actual.stone ||
        rows[2].sceneTriangles - rows[2].poleTriangles !== rows[3].sceneTriangles - rows[3].poleTriangles)
      throw Error('Expected only the pole tessellation to change at the same byte ceiling');
    return rows;
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
