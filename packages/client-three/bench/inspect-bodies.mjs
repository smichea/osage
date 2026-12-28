// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import * as T from "three";
import { SkinInstances } from "../src/skin-instances.ts";
import { bodies, crowd, distant, simplify } from "./body-scene.mjs";

function check(value, problem) {
  if (!value) throw new Error(problem);
}

function compare(a, b) {
  let union = 0, changed = 0, difference = 0, visible = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (!a[i + 3] && !b[i + 3]) continue;
    ++union;
    if (Boolean(a[i + 3]) !== Boolean(b[i + 3])) ++changed;
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(a[i + c] - b[i + c]);
      difference += d;
      if (d > 4) ++visible;
    }
  }
  check(union > 200, "empty surface comparison");
  return { union, changed, visible, mae: difference / (union * 3) };
}

function compareDepth(a, b, camera) {
  // A cleared background is zero. The visible test surfaces are all
  // strictly inside the near/far planes. Alpha is the last depth digit.
  const read = (p, i) => (p[i] + (p[i + 1] + (p[i + 2] + p[i + 3] / 255) / 256) / 256) / 256;
  let union = 0, changed = 0, sum = 0, max = 0;
  for (let i = 0; i < a.length; i += 4) {
    const z = read(a, i), w = read(b, i);
    if (!z && !w) continue;
    ++union;
    if (!z || !w) {
      ++changed;
      continue;
    }
    const mm = Math.abs(z - w) * (camera.far - camera.near) * 1000;
    sum += mm;
    max = Math.max(mm, max);
  }
  check(union > 200 && changed < union, "empty depth comparison");
  return { union, changed, mae: sum / (union - changed), max };
}

export async function run() {
  const canvas = document.querySelector("canvas");
  const view = await bodies(canvas, true);
  const { scene, rig, clip, camera, renderer, sun, limits } = view;
  const gl = renderer.getContext();
  const full = rig.meshes, coarse = await simplify(full);
  const material = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking });
  const matrix = new T.Matrix4();
  const floor = new T.Mesh(new T.PlaneGeometry(24, 24), new T.MeshStandardMaterial({ color: 0x647985 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const point = new T.PointLight(0xffedcd, 35, 18);
  point.position.set(1, 4, 3);
  scene.add(point);
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.normalBias = 0.02;
  sun.shadow.bias = -0.00015;
  point.shadow.normalBias = 0.02;
  point.shadow.bias = -0.0002;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.BasicShadowMap;
  const report = { adapter: view.adapter, samples: {} };

  function pixels() {
    renderer.render(scene, camera);
    const out = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, out);
    check(gl.getError() === gl.NO_ERROR && !gl.isContextLost(), "WebGL readback failed");
    return out;
  }

  function sample(meshes, mode, kind) {
    const far = kind === "far";
    const n = far ? 64 : 4;
    camera.zoom = far ? 1 : 9;
    camera.position.set(0, far ? 0 : 4, far ? 80 : 17);
    camera.lookAt(0, far ? 0 : 1, 0);
    camera.updateProjectionMatrix();
    sun.castShadow = kind === "sun";
    point.castShadow = kind === "point";
    point.visible = kind === "point" || kind === "unshadowedPoint";
    floor.visible = sun.castShadow || point.visible || kind === "floor";
    const group = crowd(view, meshes, mode, n, floor.visible);
    const originals = group.parts.map((part) => part.material);
    if (kind === "depth") {
      for (const part of group.parts) {
        part.material = part.customDepthMaterial ?? material;
      }
    }
    // Establish off-screen bounds before changing every root and phase.
    if (kind === "moved") {
      for (let i = 0; i < n; ++i) group.set(i, matrix.makeTranslation(200, 0, 0), 0);
      group.commit();
      renderer.render(scene, camera);
    }
    for (let i = 0; i < n; ++i) {
      const actor = kind === "moved" ? n - 1 - i : i;
      const x = far ? (actor % 8 - 3.5) * 4 : (actor - 1.5) * 1.65;
      const y = far ? (Math.floor(actor / 8) - 3.5) * 3 : 0;
      const phase = far ? actor / n : [0, 0.175, 0.587, 1][actor];
      matrix.makeRotationY(0.6 - actor * 0.65).setPosition(x, y, 0);
      group.set(i, matrix, phase);
    }
    group.commit();
    const image = pixels();
    if (kind === "lit" || kind === "far") {
      const draws = renderer.info.render.calls;
      check(draws === (mode === "batch" ? 2 : 2 * n), "wrong colour draw count " + draws);
    }
    if (kind === "sun" && mode === "batch") report.png = canvas.toDataURL("image/png");
    group.parts.forEach((part, i) => { part.material = originals[i]; });
    group.dispose();
    return image;
  }

  const references = {};
  for (const kind of ["lit", "moved", "depth", "floor", "sun", "unshadowedPoint", "point"]) {
    const a = sample(full, "individual", kind), b = sample(full, "batch", kind);
    const delta = kind === "depth" ? compareDepth(a, b, camera) : compare(a, b);
    report.samples[kind] = delta;
    check(delta.changed / delta.union < 0.002 && delta.mae < (kind === "depth" ? 0.1 : 0.5),
      "surface mismatch " + kind + " " + JSON.stringify(delta));
    references[kind] = a;
  }
  for (const [light, off] of [["sun", "floor"], ["point", "unshadowedPoint"]]) {
    const changes = compare(references[light], references[off]).visible;
    check(changes > 500, "shadow did not affect the receiver");
    report[light + "Channels"] = changes;
  }
  check(compare(references.lit, references.moved).mae < 0.5, "phase changed with draw order");
  // A non-flat tangent-space direction exercises the third atlas slot.
  const normal = new T.DataTexture(new Uint8Array([219, 114, 215, 255]), 1, 1);
  normal.needsUpdate = true;
  const tangent = full.map((m) => {
    const copy = m.clone(false);
    copy.geometry = m.geometry.clone();
    copy.geometry.computeTangents();
    check(copy.geometry.hasAttribute("tangent"), "missing tangent data");
    copy.material = m.material.clone();
    copy.material.normalMap = normal;
    return copy;
  });
  const mapped = sample(tangent, "individual", "lit");
  report.tangent = compare(mapped, sample(tangent, "batch", "lit"));
  check(compare(mapped, references.lit).visible > 500, "normal map had no effect");
  check(report.tangent.mae < 0.5 && report.tangent.changed === 0, "tangent shader mismatch");
  for (const m of tangent) {
    m.geometry.dispose();
    m.material.dispose();
  }
  normal.dispose();
  const far = sample(full, "batch", "far");
  report.levels = [];
  for (const budget of [256, 512, 768, 1024, 1536, 2048]) {
    const meshes = await simplify(full, budget);
    const triangles = meshes.reduce((sum, m) => sum + m.geometry.index.count / 3, 0);
    const delta = compare(far, sample(meshes, "batch", "far"));
    report.levels.push({ budget, triangles, ...delta });
    for (const mesh of meshes) mesh.geometry.dispose();
  }
  report.far = compare(far, sample(coarse, "batch", "far"));
  check(report.far.changed / report.far.union <= 0.05, "far silhouette changed too much");
  report.coarse = compare(sample(coarse, "individual", "far"), sample(coarse, "batch", "far"));
  check(report.coarse.changed / report.coarse.union < 0.002 && report.coarse.mae < 0.5, "coarse shader mismatch");
  // Avoid comparing identical phase and pixel grids. Include negative
  // phases, the wrapped end, both headings and a reordered visible list.
  const headings = [1, -0.75];
  const positions = Array.from({ length: 128 }, (_, i) => ({
    x: (i % 16 - 7.5) * 3 + ((i * 19) % 31) / 310,
    y: (Math.floor(i / 16) - 3.5) * 3 + ((i * 23) % 29) / 290,
    phase: i === 0 ? 1 : (i * 131 % 257) / 257 - 0.21, heading: i % 2,
  }));
  const exact = crowd(view, full, "individual", positions.length);
  positions.forEach(({ x, y, phase, heading }, i) => {
    exact.set(i, matrix.makeRotationY(headings[heading]).setPosition(x, y, 0), phase - Math.floor(phase));
  });
  const image = pixels();
  exact.dispose();
  report.sheets = [];
  for (const [frames, tile] of [[16, 96], [32, 96], [64, 48], [64, 96], [64, 128]]) {
    const sheet = distant(view, positions.length, frames, headings, tile);
    const before = renderer.info.memory.textures;
    for (const { x, y, phase, heading } of positions) sheet.push(x, y, 0, heading, phase);
    sheet.commit();
    const result = pixels();
    check(renderer.info.render.calls === 1 && renderer.info.render.triangles === 256, "unexpected sheet draws");
    const delta = compare(image, result);
    report.sheets.push({ frames, tile, bytes: sheet.targetBytes, ...delta });
    if (frames === 64 && tile === 128) {
      check(delta.changed / delta.union < 0.05, "distant silhouette mismatch " + JSON.stringify(delta));
    }
    for (const { x, y, phase, heading } of positions.slice().reverse()) sheet.push(x, y, 0, heading, phase + 1);
    sheet.commit();
    check(compare(pixels(), result).mae === 0, "sheet depends on order or cycle number");
    sheet.commit();
    check(sheet.mesh.count === 0, "retained a stale actor");
    let refused = false;
    try { sheet.push(0, 0, 0, headings.length, 0); } catch (e) { refused = e instanceof RangeError; }
    check(refused, "unknown heading");
    sheet.dispose();
    sheet.dispose();
    check(renderer.info.memory.textures < before, "sheet texture leaked");
  }
  for (const tile of [2, limits.maxTextureSize, 200]) {
    let refused = false;
    try { distant(view, 1, 64, headings, tile); } catch (e) { refused = e instanceof RangeError; }
    check(refused && renderer.getRenderTarget() === null, "invalid sheet dimensions or texture budget");
  }
  for (const cap of [{ ...limits, maxTextureSize: 1 }, { ...limits, maxBytes: 16 }]) {
    let rejected = false;
    try { new SkinInstances(full[0], clip, 1, cap); } catch (e) { rejected = e instanceof RangeError; }
    check(rejected, "ignored texture limit");
  }
  const invalid = coarse[0].clone(false);
  invalid.bindMatrix.makeTranslation(0, 1, 0);
  let incompatible = false;
  try { new SkinInstances(invalid, clip, 1, limits); } catch (e) { incompatible = e instanceof RangeError; }
  check(incompatible, "ignored a non-identity binding");
  const test = new SkinInstances(coarse[0], clip, 2, limits);
  for (const bad of [matrix.clone().makeScale(1, -1, 1), matrix.clone().makeShear(1, 0, 0, 0, 0, 0),
    matrix.clone().makeTranslation(1e40, 0, 0)]) {
    let refused = false;
    try { test.set(0, bad, 0); } catch (e) { refused = e instanceof RangeError; }
    check(refused, "invalid root transform");
  }
  function rejectBox(index) {
    let rejected = false;
    try { test.expandBounds(index, new T.Box3()); } catch (e) { rejected = e instanceof RangeError; }
    check(rejected, "bounds accepted an unavailable pose");
  }
  rejectBox(1);
  test.set(1, new T.Matrix4(), 0);
  const local = new T.Box3(), moved = new T.Box3();
  test.expandBounds(1, local);
  const offset = new T.Vector3(7, -2, 4);
  test.set(1, new T.Matrix4().makeTranslation(...offset), 0);
  test.expandBounds(1, moved);
  local.translate(offset);
  check(!moved.isEmpty() && moved.min.distanceTo(local.min) < 1e-5 &&
    moved.max.distanceTo(local.max) < 1e-5, "pose bounds ignored the root");
  let gap = false;
  try { test.commit(2); } catch (e) { gap = e instanceof RangeError; }
  check(gap && !test.mesh.count, "accepted an uninitialized slot");
  test.set(0, matrix, 0);
  test.commit(2);
  test.commit(0);
  test.dispose();
  test.dispose();
  let stopped = false;
  try { test.commit(1); } catch { stopped = true; }
  check(stopped, "disposed instance accepted a pose");
  rejectBox(1);
  for (const mesh of coarse) mesh.geometry.dispose();
  material.dispose();
  floor.geometry.dispose();
  floor.material.dispose();
  sun.shadow.dispose();
  point.shadow.dispose();
  renderer.dispose();
  return report;
}
