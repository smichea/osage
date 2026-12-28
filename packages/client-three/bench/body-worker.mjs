// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions


import { Matrix4 } from "three";
import { bodies, crowd, distant, simplify } from "./body-scene.mjs";
import { inStreet, street } from "./street-scene.mjs";
import { advance, movingView, observers, population, prepareCrowd, representation } from "./moving-scene.mjs";

const actors = population;
let render;

self.onmessage = async ({ data }) => {
  try {
    if (data.canvas) {
      const prepared = __OSAGE_CAMERA__ ? await moving(data.canvas, __OSAGE_CAMERA__) : await prepare(data);
      render = prepared.draw;
      self.postMessage(prepared.stats);
    } else {
      const { serial, snapshot, time } = data;
      self.postMessage({ serial, time, ...render(snapshot, time) });
    }
  } catch (error) {
    self.postMessage({ error: String(error.stack ?? error) });
  }
};

async function prepare({ canvas, mode, detail }) {
  const started = performance.now();
  const view = await bodies(canvas);
  const { renderer, scene, camera, rig, clip } = view;
  const gl = renderer.getContext();
  const sheet = mode === "impostor" ? distant(view, actors) : null;
  const meshes = sheet ? [sheet.mesh] : detail ? rig.meshes : await simplify(rig.meshes);
  const group = sheet ? null : crowd(view, meshes, mode, actors);
  const calls = (mode === "individual" ? actors : 1) * meshes.length;
  const vertices = meshes.reduce((sum, m) => sum + m.geometry.attributes.position.count, 0);
  const triangles = actors * meshes.reduce((sum, m) => sum + m.geometry.index.count / 3, 0);
  const sample = new Uint8Array(4), transform = new Matrix4();
  const stats = {
    actors, calls, triangles, vertices, adapter: view.adapter, keys: clip.keyCount,
    textureBytes: sheet?.targetBytes ?? group.textureBytes, captureBytes: sheet?.captureBytes,
    setupMs: Math.round((performance.now() - started) * 10) / 10,
  };
  let origin;
  function draw(snapshot, time) {
    if (snapshot.length !== actors * 2) throw new RangeError("incomplete population");
    const start = performance.now();
    origin ??= time;
    const shift = (time - origin) / (1000 * rig.duration);
    for (let i = 0; i < actors; ++i) {
      const phase = ((i * 197 % actors) / actors + shift) % 1;
      const x = (snapshot[2 * i] - 320) * 0.1, y = (170 - snapshot[2 * i + 1]) * 0.1;
      if (sheet) sheet.push(x, y, 0, 0, phase);
      else group.set(i, transform.makeRotationY(1).setPosition(x, y, 0), phase);
    }
    (sheet ?? group).commit();
    renderer.render(scene, camera);
    // Wait for this draw before asking for another snapshot. A queued
    // command buffer on its own is not a completed frame.
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, sample);
    const info = renderer.info.render;
    if (info.calls !== calls || info.triangles !== triangles || gl.isContextLost() || gl.getError() !== gl.NO_ERROR) {
      throw new Error("incomplete WebGL draw " + JSON.stringify(info));
    }
    return { renderMs: performance.now() - start };
  }
  return { stats, draw };
}

// Identify the watched root in the active instance range after the
// draw. The Rust region independently checks the reported position.
function instance(group, person, clip, { views, frames }) {
  if (!person) throw new Error("missing public walker");
  const x = Math.fround(person.x), y = Math.fround(person.y), z = Math.fround(person.z);
  for (const mesh of group.hybrid.group.children) {
    const matrix = mesh.instanceMatrix.array;
    for (let i = 12; i < mesh.count * 16; i += 16) {
      if (matrix[i] === x && matrix[i + 1] === y && matrix[i + 2] === z) {
        const row = (i - 12) / 16;
        const { osageCell, osagePose } = mesh.geometry.attributes;
        if (osageCell) {
          const columns = Math.ceil(Math.sqrt(frames * views));
          const cell = osageCell.getY(row) * columns + osageCell.getX(row);
          if (cell % frames !== Math.round(person.phase * frames) % frames) throw new Error("wrong walking cell");
        } else {
          const expected = new Float32Array(3);
          clip.writeBlend(person.phase * clip.lastTick, expected, 0);
          if (!expected.every((v, j) => v === osagePose.getComponent(row, j))) throw new Error("wrong walking blend");
        }
        return [matrix[i], matrix[i + 1], matrix[i + 2], person.phase];
      }
    }
  }
}

async function moving(canvas, mode) {
  const width = 1280, height = 720;
  canvas.width = width;
  canvas.height = height;
  const started = performance.now();
  const view = await bodies(canvas);
  const { renderer, scene, rig, clip } = view;
  const gl = renderer.getContext();
  if (gl.drawingBufferWidth !== canvas.width || gl.drawingBufferHeight !== canvas.height) {
    throw new Error("wrong WebGL drawing buffer");
  }
  const people = observers();
  const options = movingView(view, mode);
  if (inStreet(mode)) view.street = await street(view, mode);
  const group = await representation(view, people, mode, options);
  const regional = mode === "regional";
  if (regional) {
    people.length = 0;
    await prepareCrowd(view, group);
  }
  const sample = new Uint8Array(4);
  const frame = (seconds) => {
    const w = Math.round(width * group.scale), h = Math.round(height * group.scale);
    if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false);
    if (gl.drawingBufferWidth !== w || gl.drawingBufferHeight !== h) throw new Error("incorrect internal size");
    // The regional path advances only camera and lighting here.
    advance(view, regional ? [] : people, seconds);
    const counts = group.update();
    counts.lines = h;
    if (view.street) {
      counts.calls += view.street.calls;
      counts.triangles += view.street.triangles;
      counts.staticTriangles = view.street.triangles;
      counts.indexBytes = view.street.updateBytes;
      if (counts.outside + counts.occluded + counts.meshes + counts.impostors !== people.length) {
        throw new Error("street lost an actor");
      }
    }
    renderer.render(scene, view.camera);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, sample);
    const info = renderer.info.render;
    const error = gl.getError();
    if (info.calls !== counts.calls || info.triangles !== counts.triangles ||
        gl.isContextLost() || error !== gl.NO_ERROR) {
      const meshes = group.hybrid?.group.children.map((mesh) =>
        [mesh.count, mesh.geometry.index.count / 3, mesh.boundingSphere?.radius]);
      throw new Error("incomplete moving crowd draw " + JSON.stringify({ seconds, counts, info, error, meshes }));
    }
    return counts;
  };
  const setupMs = performance.now() - started;
  const first = frame(0);
  const stats = {
    actors, calls: first.calls, moving: mode, width, height, setup: regional ? __OSAGE_SETUP__ : undefined,
    scenery: regional ? __OSAGE_STATIC__ : undefined,
    adapter: view.adapter, duration: rig.duration, keys: clip.keyCount,
    textureBytes: group.textureBytes, captureBytes: group.peakTextureBytes,
    setupMs: Math.round(setupMs * 10) / 10, readyMs: Math.round((performance.now() - started) * 10) / 10,
  };
  let origin;
  function draw(snapshot, time) {
    if (snapshot.length !== (regional ? actors : actors * 2)) throw new RangeError("incomplete population");
    origin ??= time;
    const start = performance.now();
    if (regional) {
      for (let i = 0; i < actors; ++i) people[i] = snapshot[i];
    }
    const counts = frame((time - origin) / 1000);
    const observed = regional ? instance(group, people.find((actor) => actor.id === 188n), clip, options) : undefined;
    const renderMs = performance.now() - start;
    group.finish(renderMs, counts);
    return { renderMs, counts, observed };
  }
  return { stats, draw };
}
