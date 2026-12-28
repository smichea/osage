// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions


import * as T from "three";
import { CrowdVisibility } from "../src/skin-visibility.ts";
import { bodies } from "./body-scene.mjs";
import { advance, movingView, observers, representation } from "./moving-scene.mjs";
import { street } from "./street-scene.mjs";

function check(ok, issue) {
  if (!ok) throw new Error(issue);
}

function contracts() {
  const camera = new T.PerspectiveCamera(60, 16 / 9, 0.1, 200);
  const wall = { ax: -4, az: -8, bx: 4, bz: -8, bottom: -3, top: 3 };
  for (const bad of [{ bx: -4 }, { bz: NaN }, { bottom: 3 }]) {
    let rejected = false;
    try { new CrowdVisibility([{ ...wall, ...bad }]); } catch (e) { rejected = e instanceof RangeError; }
    check(rejected, "unsafe wall");
  }
  const filter = new CrowdVisibility([wall]);
  function prepare() {
    camera.updateMatrixWorld();
    filter.prepare(camera, 1280, 720);
  }
  prepare();
  check(filter.classify(0, 0, -16, 1) === "occluded", "clear obstruction");
  check(filter.classify(0, 0, -16, -1) === "visible" &&
    filter.classify(0, 0, -16, 1, NaN) === "visible", "ambiguous bounds");
  check(filter.classify(0, 0, -6, 1) === "visible", "front of wall");
  check(filter.classify(0, 0, -10, 1, 2) === "visible", "surface depth in front");
  check(filter.classify(8, 0, -16, 1) === "visible", "corner");
  check(filter.classify(0, 6, -16, 1) === "visible", "over wall");
  check(filter.classify(0, 0, 8, 1) === "outside", "behind camera");
  const oblique = new CrowdVisibility([{ ...wall, bz: -16 }]);
  oblique.prepare(camera, 1280, 720);
  check(oblique.classify(0, 0, -13.5, 0.2) === "occluded", "oblique wall");
  camera.far = 14;
  camera.updateProjectionMatrix();
  oblique.prepare(camera, 1280, 720);
  check(oblique.classify(0, 0, -13.5, 0.2) === "visible", "wall crosses far clip");
  camera.far = 200;
  camera.updateProjectionMatrix();
  camera.position.z = -7.95;
  prepare();
  check(filter.classify(0, 0, -16, 1) === "visible", "wall within near clip");
  camera.position.z = -16;
  camera.lookAt(0, 0, 0);
  prepare();
  check(filter.classify(0, 0, 0, 1) === "occluded", "reverse side");
  camera.position.x = 14;
  camera.lookAt(0, 0, 0);
  prepare();
  check(filter.classify(0, 0, 0, 1) === "visible", "stale wall");
}

export async function run() {
  contracts();
  const view = await bodies(document.querySelector("canvas"), true);
  const options = movingView(view, "walls");
  view.street = await street(view);
  const report = await sweep(view, options, 720);
  report.scaled = [];
  for (const lines of [630, 540, 450]) {
    const row = await sweep(view, options, lines);
    report.scaled.push({ lines, pinned: row.walls, ratio: row.ratio });
  }
  view.street.dispose();
  view.renderer.dispose();
  return report;
}

async function preload(view, crowd, reference) {
  const { renderer, scene, camera } = view;
  const gl = renderer.getContext();
  const saved = renderer.getScissor(new T.Vector4()), enabled = renderer.getScissorTest();
  const test = new T.Vector4(7, 11, 101, 63);
  renderer.setScissor(test);
  renderer.setScissorTest(true);
  const original = renderer.render;
  try {
    let rejected = false;
    renderer.render = () => { throw new Error("interrupted"); };
    try { await crowd.preload(renderer, scene, camera, true); } catch (e) { rejected = e.message === "interrupted"; }
    check(rejected, "staging failure was swallowed");
    renderer.render = original;
    for (let i = 0; i < 2; ++i) {
      check(renderer.getScissorTest() && renderer.getScissor(new T.Vector4()).equals(test) &&
        crowd.group.children.every((m) => !m.count), "leaked staging state");
      if (i === 0) await crowd.preload(renderer, scene, camera, true);
    }
    const after = new Uint8Array(reference.length);
    gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, after);
    check(after.every((v, i) => v === reference[i]), "preload changed the display");
  } finally {
    renderer.render = original;
    renderer.setScissor(saved);
    renderer.setScissorTest(enabled);
  }
}

async function sweep(view, options, height) {
  const { renderer, scene, camera } = view;
  const gl = renderer.getContext(), width = height * 16 / 9;
  renderer.setSize(width, height, false);
  check(gl.drawingBufferHeight === height && gl.drawingBufferWidth === width, "wrong street size");
  const people = observers();
  const report = { keys: view.clip.keyCount, triangles: view.street.triangles, samples: [] };
  // A selected walker emerges at the junction and must retain detail.
  people[187].detailed = true;
  const samples = [];
  for (const mode of ["street", "frustum", "walls"]) {
    const rep = await representation(view, people, mode, options);
    if (mode === "walls") await preload(view, rep.hybrid, samples.at(-1));
    const rgba = new Uint8Array(width * height * 4);
    let pinned = 0, hidden = false, returned = false;
    for (let i = 0; i < 16; ++i) {
      const t = 20 * i / 16;
      advance(view, people, t);
      // Disable optional upgrades to isolate visibility from detail.
      const counts = rep.update(0);
      check(counts.meshes + counts.impostors + counts.outside + counts.occluded === 512 &&
        counts.full === counts.pinned, "wrong visible population");
      pinned += counts.pinned;
      if (counts.pinned === 0) hidden = true;
      else if (hidden) returned = true;
      renderer.render(scene, camera);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      const info = renderer.info.render;
      check(!gl.isContextLost() && gl.getError() === gl.NO_ERROR &&
        counts.calls + view.street.calls === info.calls &&
        counts.triangles + view.street.triangles === info.triangles, "incomplete street draw");
      if (mode === "street") {
        samples.push(rgba.slice());
        report.samples.push({ t, before: counts.triangles });
      } else {
        const original = samples[i], row = report.samples[i];
        let changed = 0;
        for (let j = 0; j < rgba.length; ++j) if (rgba[j] !== original[j]) ++changed;
        check(!changed, "visibility changed image " + JSON.stringify({ mode, t, changed, counts }));
        if (mode === "frustum") {
          row.outside = counts.outside;
          row.frustum = counts.triangles;
        } else {
          check(counts.outside === row.outside, "inconsistent frustum history");
          row.occluded = counts.occluded;
          row.walls = counts.triangles;
          row.near = counts.meshes;
          if (height === 720 && i === 3) report.png = renderer.domElement.toDataURL("image/png");
        }
      }
    }
    if (mode === "walls") check(returned && report.frustum === 16, "selected walker failed to emerge");
    report[mode] = pinned;
    rep.dispose();
  }
  const remaining = report.samples.reduce((n, r) => n + 512 - r.outside, 0);
  const hidden = report.samples.reduce((n, r) => n + r.occluded, 0);
  check(4 * hidden >= remaining && report.walls > 0 && report.walls < report.frustum,
    "ineffective culling or missing reappearance " + JSON.stringify({ hidden, remaining,
      walls: report.walls, frustum: report.frustum }));
  report.ratio = hidden / remaining;
  return report;
}
