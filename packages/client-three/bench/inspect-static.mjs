// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import * as T from "three";
import { StaticTriangles } from "../src/static-triangles.ts";
import { bodies } from "./body-scene.mjs";
import { advance, movingView, observers, representation } from "./moving-scene.mjs";
import { street } from "./street-scene.mjs";

function check(ok, issue) {
  if (!ok) throw new Error(issue);
}

function contracts() {
  const mesh = new T.BufferGeometry();
  const xyz = [];
  for (const x of [0, -6, 1, 7, -0.5]) xyz.push(x, 0, -2, x + 0.1, 0, -2, x, 0.1, -2);
  mesh.setAttribute("position", new T.Float32BufferAttribute(xyz, 3));
  mesh.setIndex(Array.from({ length: 15 }, (_, i) => i));
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.updateMatrixWorld();
  const view = new StaticTriangles(mesh, 1), index = view.geometry.index;
  const transform = new T.Matrix4();
  const update = () => view.present(camera, transform);
  const original = mesh.index.array.slice();
  check(update() === 3 && view.updateBytes === 12 && index.updateRanges[0].start === 3 &&
    index.array.slice(0, 9).join() === "0,1,2,6,7,8,12,13,14", "order or clipping at the edge");
  const version = index.version;
  camera.position.y = 0.01;
  camera.updateMatrixWorld();
  check(update() === 3 && !view.updateBytes && index.version === version, "unnecessary upload");
  transform.makeTranslation(0, 0, 5);
  check(update() === 0 && !view.updateBytes && !view.geometry.drawRange.count, "empty draw");
  transform.makeScale(0.1, 0.1, 1);
  check(update() === 5 && index.array.join() === original.join() &&
    index.updateRanges.length === 1 && index.updateRanges[0].count === 15, "restoring full draw");
  transform.makeTranslation(6, 0, 0);
  check(update() === 1 && index.array[0] === 3, "translated object");
  transform.makeTranslation(-7, 0, 0);
  check(update() === 1 && index.array[0] === 9 && view.updateBytes === 6, "same length, changed set");
  check(mesh.index.array.join() === original.join() && mesh.drawRange.count === Infinity &&
    !mesh.index.version, "changed another camera's source");
  view.dispose();
  let disposed = false;
  try { update(); } catch { disposed = true; }
  check(disposed, "disposed view");
  for (const change of [
    (g) => g.setIndex(null), (g) => g.setIndex([0, 1]), (g) => g.setIndex([0, 1, 15]),
    (g) => g.addGroup(0, 3), (g) => g.setDrawRange(3, 3), (g) => g.attributes.position.setY(0, NaN),
    (g) => { g.morphAttributes.position = [g.attributes.position]; },
    (g) => g.setAttribute("skinIndex", g.attributes.position),
  ]) {
    const bad = mesh.clone();
    change(bad);
    let rejected = false;
    try { new StaticTriangles(bad).dispose(); } catch (e) { rejected = e instanceof RangeError; }
    check(rejected, "unsafe geometry");
    bad.dispose();
  }
  // A tail can vanish while an earlier edit still awaits the renderer.
  const tail = new T.BufferGeometry();
  tail.setAttribute("position", new T.Float32BufferAttribute([
    0, 0, -2, 0.1, 0, -2, 0, 0.1, -2,
    3, 0, -2, 3.1, 0, -2, 3, 0.1, -2,
    0.5, 0, -2, 0.6, 0, -2, 0.5, 0.1, -2,
    0.9, 0, -2, 1, 0, -2, 0.9, 0.1, -2,
  ], 3));
  tail.setIndex(new T.Uint32BufferAttribute(Array.from({ length: 12 }, (_, i) => i), 1));
  const pending = new StaticTriangles(tail, 1), out = pending.geometry.index;
  check(out.array instanceof Uint16Array && pending.present(camera, transform.identity()) === 3 &&
    pending.updateBytes === 12, "narrow draw");
  check(pending.present(camera, transform.makeTranslation(0.25, 0, 0)) === 2 &&
    !pending.updateBytes && out.version === 1, "tail removed");
  check(pending.present(camera, transform.identity()) === 3 && pending.updateBytes === 12 &&
    out.updateRanges.length === 1 && out.updateRanges[0].start === 3, "pending edits lost");
  out.onUploadCallback();
  pending.present(camera, transform.makeTranslation(0.25, 0, 0));
  check(pending.present(camera, transform.identity()) === 3 &&
    pending.updateBytes === 6 && out.updateRanges[0].start === 6, "uploaded prefix changed");
  pending.dispose();
  tail.dispose();

  mesh.setAttribute("position", new T.BufferAttribute(new Float32Array(65536 * 3), 3));
  mesh.setIndex(new T.Uint32BufferAttribute([0, 1, 65535], 1));
  const wide = new StaticTriangles(mesh);
  check(wide.geometry.index.array instanceof Uint32Array, "narrowed across restart marker");
  wide.dispose();
  mesh.setIndex(new T.Uint16BufferAttribute([0, 1, 65535], 1));
  let restart = false;
  try { new StaticTriangles(mesh).dispose(); } catch (e) { restart = e instanceof RangeError; }
  check(restart, "accepted restart marker");
  mesh.dispose();
}

// Give BatchedMesh the same consecutive groups, with shared vertices
// within each group and the original normalized integer colours.
function batched(mesh, size) {
  const src = mesh.geometry, pieces = [];
  let vertices = 0;
  for (let start = 0; start < src.index.count; start += 3 * size) {
    const ids = new Map(), part = new T.BufferGeometry(), indices = [];
    for (const id of src.index.array.subarray(start, start + 3 * size)) {
      if (!ids.has(id)) ids.set(id, ids.size);
      indices.push(ids.get(id));
    }
    part.setIndex(indices);
    for (const [name, a] of Object.entries(src.attributes)) {
      const out = new a.array.constructor(ids.size * a.itemSize);
      for (const [id, dst] of ids) {
        const first = id * a.itemSize;
        out.set(a.array.subarray(first, first + a.itemSize), dst * a.itemSize);
      }
      part.setAttribute(name, new T.BufferAttribute(out, a.itemSize, a.normalized));
    }
    vertices += ids.size;
    pieces.push(part);
  }
  const batch = new T.BatchedMesh(pieces.length, vertices, src.index.count, mesh.material);
  batch.applyMatrix4(mesh.matrix);
  batch.frustumCulled = false;
  batch.perObjectFrustumCulled = true;
  batch.sortObjects = false;
  for (const part of pieces) {
    batch.addInstance(batch.addGeometry(part));
    part.dispose();
  }
  mesh.parent.add(batch);
  return batch;
}

function bytes(meshes) {
  return meshes.reduce((sum, { geometry: g }) => sum + g.index.array.byteLength +
    Object.values(g.attributes).reduce((n, a) => n + a.array.byteLength, 0), 0);
}

function metrics(samples) {
  const sorted = samples.slice().sort((a, b) => a - b);
  return { mean: samples.reduce((a, b) => a + b, 0) / sorted.length,
    p50: sorted[Math.ceil(sorted.length * 0.5) - 1], p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
    min: sorted[0], max: sorted.at(-1) };
}

export async function run() {
  contracts();
  const view = await bodies(document.querySelector("canvas"), true);
  const { renderer, scene } = view;
  const options = movingView(view, "economy"), people = observers();
  const streetView = view.street = await street(view, "economy");
  const { meshes } = streetView;
  const batches = meshes.map((mesh) => batched(mesh, 64));
  const rep = await representation(view, people, "economy", options);
  const gl = renderer.getContext(), pixel = new Uint8Array(4);
  const full = streetView.triangles;
  const report = { keys: view.clip.keyCount, multi: !!gl.getExtension("WEBGL_multi_draw"),
    sourceBytes: bytes(meshes), batchBytes: bytes(batches), frames: 0, pixels: 0, batchChanged: 0 };
  const names = ["full", "batch", "ranges"];
  const previous = meshes.map(() => ({ count: 0, version: 0 }));
  function draw(mode, seconds, buffer) {
    streetView.ranges(mode === "ranges");
    for (const batch of batches) batch.visible = mode === "batch";
    if (mode !== "ranges") for (const m of meshes) m.visible = mode === "full";
    const start = performance.now();
    advance(view, people, seconds);
    const actors = rep.update(0);
    renderer.render(scene, view.camera);
    const { width, height } = renderer.domElement;
    gl.readPixels(0, 0, buffer ? width : 1, buffer ? height : 1, gl.RGBA, gl.UNSIGNED_BYTE, buffer ?? pixel);
    const ms = performance.now() - start;
    const calls = renderer.info.render.calls - actors.calls;
    const triangles = renderer.info.render.triangles - actors.triangles;
    check(!gl.isContextLost() && gl.getError() === gl.NO_ERROR && calls > 0 &&
      triangles > 0 && triangles <= full && (mode === "batch" ||
      (triangles === streetView.triangles && calls === streetView.calls)), "incomplete static draw " + mode);
    // Reconstruct the D-986 whole-prefix upload for these exact groups.
    // A changed count catches tail-only edits that leave the version alone.
    let wide = 0;
    if (mode === "ranges") {
      for (const [i, { geometry }] of meshes.entries()) {
        const { count } = geometry.drawRange, { version } = geometry.index;
        const old = previous[i];
        if (count !== old.count || version !== old.version) wide += 4 * count;
        old.version = version;
        old.count = count;
      }
    }
    return { ms, calls, triangles, dirty: streetView.updateBytes, wide };
  }
  for (const height of [720, 630, 540, 450]) {
    const width = height * 16 / 9;
    renderer.setSize(width, height, false);
    check(gl.drawingBufferHeight === height && gl.drawingBufferWidth === width, "wrong internal size");
    const reference = new Uint8Array(width * height * 4), rgba = new Uint8Array(reference.length);
    for (let i = 0; i < 32; ++i) {
      const t = i * 20 / 32;
      draw("full", t, reference);
      draw("batch", t, rgba);
      for (let j = 0; j < reference.length; ++j) report.batchChanged += Number(rgba[j] !== reference[j]);
      draw("ranges", t, rgba);
      for (let j = 0; j < reference.length; ++j) {
        if (reference[j] !== rgba[j]) throw new Error("changed byte " + [height, i, j, reference[j], rgba[j]]);
      }
      ++report.frames;
      report.pixels += width * height;
      if (height === 720 && i === 6) report.png = renderer.domElement.toDataURL("image/png");
    }
  }
  report.rangeBytes = bytes(meshes);
  const rows = names.map(() => []);
  // Balance first/second/third and reuse the exact same camera and actor
  // states. Include classification and the upload in the timed interval.
  for (let i = -6; i < 72; ++i) {
    for (let k = 0; k < names.length; ++k) {
      const j = (i + 6 + k) % names.length;
      const row = draw(names[j], Math.max(0, i) * 20 / 72);
      if (i >= 0) rows[j].push(row);
    }
  }
  for (const [j, name] of names.entries()) {
    report[name] = Object.fromEntries(["ms", "triangles", "calls", "dirty"].map((key) =>
      [key, metrics(rows[j].map((r) => r[key]))]));
  }
  report.wide = metrics(rows[2].map((r) => r.wide));
  check(report.ranges.triangles.mean <= 0.7 * full && report.ranges.dirty.max > 0 &&
    report.ranges.dirty.mean <= 0.4 * report.wide.mean, "static submission budget missed");
  rep.dispose();
  for (const batch of batches) {
    batch.removeFromParent();
    batch.dispose();
  }
  streetView.dispose();
  renderer.dispose();
  return report;
}
