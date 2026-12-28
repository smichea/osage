// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// D-1265. Draw the old and new states at the same moving eye. Compare
// with an abrupt switch and with the D-833 rank mask applied to the two
// complete RGB images. The latter is a pixel reference, not a timed pass.
import * as T from 'three';
import {treeLOD, treeTransition} from '../../../assets/procedural/trees/web/tree.mjs';
import {groveRanks} from '../../../worlds/ville-paris/visit/route/conditions.js';

const size = 320, steps = 16, ranks = groveRanks();
const bands = [{distance: 20, share: .15, minRadius: .01}, {distance: 50, share: .03, minRadius: .015}];

function changed(a, b, rank) {
  let total = 0;
  for (let y = 0, i = 0; y < size; y++) {
    for (let x = 0; x < size; x++, i += 4) {
      if (rank !== undefined && ranks[(y % 64) * 64 + x % 64] !== rank) continue;
      if (Math.abs(a[i] - b[i]) > 16 || Math.abs(a[i + 1] - b[i + 1]) > 16 ||
          Math.abs(a[i + 2] - b[i + 2]) > 16) total++;
    }
  }
  return total;
}

function series() {
  return {peak: 0, sum: 0};
}

function add(metric, n) {
  metric.peak = Math.max(metric.peak, n);
  metric.sum += n;
}

export function measureTransition(species, seed = 1253, degrees = 0) {
  const view = treeTransition(species, seed, bands);
  const fixed = treeLOD(species, seed, bands, [], 0, 'two-triangle');
  fixed.autoUpdate = false;
  const renderer = new T.WebGLRenderer({antialias: true, preserveDrawingBuffer: true});
  renderer.setSize(size, size);
  const gl = renderer.getContext();
  const camera = new T.PerspectiveCamera(64, 1, .1, 150);
  const scene = new T.Scene(), sun = new T.DirectionalLight(0xfff9eb, 2.1);
  sun.position.set(1, 2, 1.3);
  scene.background = new T.Color(0xcfdce1);
  scene.add(view.group, fixed, sun, new T.HemisphereLight(0xfffffa, 0xb7bd9e, 1.6));
  const images = Array.from({length: 4}, () => new Uint8Array(size * size * 4));
  function draw(target, level) {
    fixed.visible = level !== undefined;
    view.group.visible = !fixed.visible;
    if (fixed.visible) fixed.levels.forEach((l, i) => { l.object.visible = i === level; });
    renderer.render(scene, camera);
    gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, target);
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error('WebGL readback failed');
    const {triangles, calls} = renderer.info.render;
    if (!triangles || calls < 3 || calls > 4) throw Error('Invalid tree submission');
    return {triangles, calls};
  }
  try {
    const angle = degrees * Math.PI / 180;
    return bands.map(({distance}, level) => {
      const start = .9 * distance, stride = (distance - start) / steps;
      const out = {mask: series(), shoots: series()}, back = {mask: series(), shoots: series()};
      const [near, far, current, previous] = images;
      let endpoint = 0, maxCalls = 0, sumTriangles = 0, sumHardOut = 0, sumHardBack = 0;
      for (let k = 0; k <= steps; k++) {
        const d = start + stride * k, h = 8, r = Math.sqrt(d * d - h * h);
        camera.position.set(Math.sin(angle) * r, h, Math.cos(angle) * r);
        camera.lookAt(0, h, 0);
        const a = draw(near, level), b = draw(far, level + 1);
        if (view.update(camera) !== steps * level + k) throw Error('Unexpected distance phase');
        const cost = draw(current);
        if (cost.triangles < b.triangles || cost.triangles > a.triangles) throw Error('Outside budget');
        maxCalls = Math.max(maxCalls, cost.calls);
        sumTriangles += cost.triangles;
        sumHardOut += k === steps ? b.triangles : a.triangles;
        sumHardBack += k === 0 ? a.triangles : b.triangles;
        if (k === 0 || k === steps) {
          endpoint = Math.max(endpoint, changed(current, k ? far : near));
          (k ? out : back).hard = changed(near, far);
        }
        for (const sign of [-1, 1]) {
          if (k + sign < 0 || k + sign > steps) continue;
          view.setDistance(d + sign * stride);
          draw(previous);
          const leg = sign < 0 ? out : back;
          add(leg.shoots, changed(current, previous));
          add(leg.mask, changed(near, far, steps - k - (sign > 0 ? 1 : 0)));
        }
      }
      return {species, seed, degrees, distance, out, back, endpoint, maxCalls,
        sumTriangles, sumHardOut, sumHardBack};
    });
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

// D-1266. Count transfers on this private WebGL2 context for two fresh
// trees. Image comparison and transfer logging both force extra CPU work.
export function measurePreparation(species, seed = 1253) {
  const renderer = new T.WebGLRenderer({antialias: true});
  renderer.setSize(size, size);
  const gl = renderer.getContext();
  const camera = new T.PerspectiveCamera(64, 1, .1, 150);
  const scene = new T.Scene();
  scene.add(new T.HemisphereLight(0xfffffa, 0xb7bd9e, 1.6));
  let bytes = 0, calls = 0;
  for (const [name, offset] of [['bufferData', 1], ['bufferSubData', 2]]) {
    const original = gl[name];
    gl[name] = function (...args) {
      const data = args[offset], first = args[3] ?? 0;
      const unit = data.BYTES_PER_ELEMENT ?? 1;
      bytes += typeof data === 'number' ? data : args[4] ? args[4] * unit : data.byteLength - first * unit;
      calls++;
      return original.apply(this, args);
    };
  }
  const route = [15, 19, 25, 47.5, 55, 47.5, 25, 19, 15];
  const control = [];
  function run(prepare) {
    const view = treeTransition(species, seed, bands);
    scene.add(view.group);
    const render = () => renderer.render(scene, camera);
    const frames = route.map((d, i) => {
      camera.position.set(0, 8, Math.sqrt(d * d - 64));
      camera.lookAt(0, 8, 0);
      view.update(camera);
      bytes = calls = 0;
      if (prepare && i === 0) view.prepare(render);
      else render();
      const image = new Uint8Array(size * size * 4);
      gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, image);
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error('WebGL readback failed');
      const {triangles, calls: draws} = renderer.info.render;
      if (!triangles || draws < 3 || draws > 4) throw Error('Invalid tree submission');
      if (!prepare) control.push({triangles, draws, image});
      else {
        const a = control[i];
        if (a.triangles !== triangles || a.draws !== draws || !image.every((v, j) => a.image[j] === v))
          throw Error('Loading changed the render at frame ' + i);
      }
      return {d, bytes, calls};
    });
    scene.remove(view.group);
    return frames;
  }
  try {
    return {species, seed, cold: run(false), prepared: run(true)};
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
