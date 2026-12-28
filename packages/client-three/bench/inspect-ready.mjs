// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions


import { bodies } from "./body-scene.mjs";
import { advance, movingView, observers, prepareCrowd, representation } from "./moving-scene.mjs";
import { street } from "./street-scene.mjs";

export async function run() {
  const started = performance.now();
  const view = await bodies(document.querySelector("canvas"), true);
  const options = movingView(view, "regional");
  const { renderer, scene, camera } = view;
  const gl = renderer.getContext(), pixel = new Uint8Array(4);
  const people = observers();
  renderer.setSize(1280, 720, false);
  view.street = await street(view, "regional");
  const group = await representation(view, people, "regional", options);
  const prepare = performance.now();
  await prepareCrowd(view, group);
  const uploadMs = performance.now() - prepare;

  function frame() {
    advance(view, people, 0);
    const counts = group.update(4);
    if (counts.meshes + counts.impostors + counts.outside + counts.occluded !== people.length) {
      throw new Error("incorrect initial population");
    }
    renderer.render(scene, camera);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    const info = renderer.info.render;
    if (gl.getError() !== gl.NO_ERROR || gl.isContextLost() || info.calls !== counts.calls + view.street.calls ||
        info.triangles !== counts.triangles + view.street.triangles) throw new Error("incomplete initial draw");
    return counts;
  }
  const admitted = people.splice(0);
  frame();
  const empty = performance.now();
  people.push(...admitted);
  const counts = frame();
  const end = performance.now();
  const png = renderer.domElement.toDataURL("image/png");
  const further = [];
  for (let i = 0; i < 12; ++i) {
    const start = performance.now();
    frame();
    further.push(performance.now() - start);
  }
  further.sort((a, b) => a - b);
  group.dispose();
  let rejected = false;
  try { await group.hybrid.preload(renderer, scene, camera); } catch { rejected = true; }
  if (!rejected) throw new Error("disposed crowd accepted preload");
  view.street.dispose();
  renderer.dispose();
  return { setup: __OSAGE_SETUP__, keys: view.clip.keyCount, uploadMs, emptyMs: empty - started,
    firstMs: end - empty, totalMs: end - started, furtherMs: further[5], counts, png };
}
