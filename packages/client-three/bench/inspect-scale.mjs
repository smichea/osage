// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions


import { CrowdBudget } from "../src/skin-crowd.ts";
import { bodies } from "./body-scene.mjs";
import { advance, movingView, observers, representation } from "./moving-scene.mjs";

function check(ok, issue) {
  if (!ok) throw new Error(issue);
}

function exercise() {
  for (const bad of [[], [0.8, 1], [1, NaN], [1, 0], [1.01], [1, 1]]) {
    let rejected = false;
    try { new CrowdBudget(30, 2, bad); } catch (e) { rejected = e instanceof RangeError; }
    check(rejected, "unsafe scales");
  }
  const scales = [1, 0.875, 0.75];
  const budget = new CrowdBudget(30, 4, scales);
  scales.fill(0);
  function draws(n, ms, optional = 0) {
    for (let i = 0; i < n; ++i) {
      budget.observe(ms, { meshes: 13, full: 1 + optional, pinned: 1, impostors: 499 });
    }
  }
  draws(1, 36, 4);
  draws(1, 36, 2);
  draws(1, 36, 1);
  check(budget.scale === 1 && budget.slots === 0, "resolution fell before optional upgrades ran out");
  draws(1, 36);
  draws(11, 24);
  draws(1, 36);
  check(budget.scale === 1, "remembered stale pressure");
  draws(10, 24);
  draws(1, 36);
  check(budget.scale === 0.875, "missed slow pair");
  draws(9, 36);
  check(budget.scale === 0.875, "buffer resize cascade");
  draws(1, 36);
  draws(50, 36);
  check(budget.scale === 0.75, "exceeded floor");
  draws(47, 10);
  draws(1, 22);
  draws(47, 10);
  check(budget.scale === 0.75 && budget.slots === 0, "unstable recovery");
  draws(1, 10);
  check(budget.scale === 0.875, "missed recovery");
  draws(56, 10);
  check(budget.scale === 1 && budget.slots === 0, "resolution recovery");
  draws(16, 10);
  check(budget.slots === 1, "detail recovery");
}

function compare(a, b) {
  let union = 0, changed = 0, error = 0;
  for (let i = 0; i < a.length; i += 4) {
    const left = a[i + 3] >= 128, right = b[i + 3] >= 128;
    if (!left && !right) continue;
    ++union;
    if (left !== right) ++changed;
    else for (let j = i; j < i + 3; ++j) error += Math.abs(a[j] - b[j]);
  }
  check(union > 5000 && changed < union, "empty comparison");
  return { mask: changed / union, mae: error / (3 * (union - changed)) };
}


// Apply real load by requesting detailed geometry, then release those
// requests. Observe synchronized draw cost without changing the clock.
async function recovery(view, options) {
  const { renderer, scene, camera } = view;
  const gl = renderer.getContext(), sample = new Uint8Array(4);
  const people = observers();
  const rep = await representation(view, people, "scale", options);
  const changes = [], costs = [[], []];
  for (let i = -4; i < 276; ++i) {
    const pinned = i < 20 ? 20 : 0;
    for (let j = 0; j < 20; ++j) people[j].detailed = j < pinned;
    const start = performance.now(), lines = 720 * rep.scale;
    if (renderer.domElement.height !== lines) renderer.setSize(lines * 16 / 9, lines, false);
    advance(view, people, Math.max(i, 0) / 30);
    const counts = rep.update();
    renderer.render(scene, camera);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, sample);
    const elapsed = performance.now() - start;
    check(counts.pinned === pinned && counts.meshes + counts.impostors === 512 &&
      counts.triangles === renderer.info.render.triangles && gl.getError() === gl.NO_ERROR &&
      !gl.isContextLost(), "load comparison lost an actor");
    if (i < 0) continue;
    if (changes.at(-1)?.lines !== lines) changes.push({ i, lines });
    costs[Number(!pinned)].push(elapsed);
    rep.finish(elapsed, counts);
  }
  rep.dispose();
  const median = costs.map((a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)]);
  return { changes, median };
}

// Keep a selected actor on full geometry even when testing the lowest
// drawing resolution. The synthetic timing above tests recovery. The
// paced runs feed actual work back to the controller.
export async function run() {
  exercise();
  const canvas = document.querySelector("canvas");
  const view = await bodies(canvas, true);
  const options = movingView(view, "scale");
  const { renderer, scene, camera } = view;
  const gl = renderer.getContext();
  const people = observers();
  people[0].detailed = true;
  const output = document.createElement("canvas");
  output.width = 1280;
  output.height = 720;
  const context = output.getContext("2d", { willReadFrequently: true });
  context.globalCompositeOperation = "copy";
  const samples = [0, 2.95, 6, 8.67, 13.87];
  const frames = [], results = [];
  for (const lines of [0, 720, 630, 540, 450]) {
    const rep = await representation(view, people, lines ? "trim" : "reference", options);
    const height = lines || 720;
    renderer.setSize(height * 16 / 9, height, false);
    check(gl.drawingBufferHeight === height && gl.drawingBufferWidth === height * 16 / 9, "wrong drawing size");
    for (const [i, t] of samples.entries()) {
      advance(view, people, t);
      const stats = rep.update(0);
      if (lines) check(stats.meshes + stats.impostors === 512 && stats.pinned === 1 && stats.full === 1,
        "lost an actor or a selection");
      renderer.render(scene, camera);
      check(renderer.info.render.triangles === stats.triangles && gl.getError() === gl.NO_ERROR &&
        !gl.isContextLost(), "incomplete scaled rendering");
      context.drawImage(canvas, 0, 0, 1280, 720);
      const image = context.getImageData(0, 0, 1280, 720).data;
      if (!lines) frames.push(image);
      else {
        const sample = compare(frames[i], image);
        results.push({ lines, t, near: stats.meshes, ...sample });
      }
    }
    rep.dispose();
  }
  const png = output.toDataURL("image/png");
  const pressure = await recovery(view, options);
  renderer.dispose();
  return { adapter: view.adapter, keys: view.clip.keyCount, results, pressure, png };
}
