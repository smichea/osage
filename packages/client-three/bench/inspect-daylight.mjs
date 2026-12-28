// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions


import * as T from "three";
import { vertexDaylight } from "../src/vertex-daylight.ts";
import { bodies } from "./body-scene.mjs";
import { advance, movingView, observers, representation } from "./moving-scene.mjs";
import { street } from "./street-scene.mjs";

function check(ok, issue) {
  if (!ok) throw new Error(issue);
}

function contracts() {
  const map = new T.Texture();
  for (const props of [{ map }, { normalMap: map }, { flatShading: true }, { transparent: true },
    { roughness: 0.59 }, { metalness: 0.1 }]) {
    const source = new T.MeshStandardMaterial(props);
    let rejected = false;
    try { vertexDaylight(source).dispose(); } catch (e) { rejected = e instanceof RangeError; }
    source.dispose();
    check(rejected, "unsafe daylight material");
  }
  map.dispose();
}

function difference() {
  const histogram = new Uint32Array(256);
  let count = 0, sum = 0, max = 0;
  return {
    add(reference, actual) {
      for (let i = 0; i < reference.length; i += 4) {
        if (reference[i + 3] !== actual[i + 3]) throw new Error("changed daylight coverage");
        if (!reference[i + 3]) continue;
        count += 3;
        for (let j = i; j < i + 3; ++j) {
          const delta = Math.abs(reference[j] - actual[j]);
          sum += delta;
          max = Math.max(max, delta);
          ++histogram[delta];
        }
      }
    },
    summary() {
      check(count > 0, "missing scenery");
      let p99 = 0, total = histogram[0];
      while (total < 0.99 * count) total += histogram[++p99];
      return { pixels: count / 3, mean: sum / count, p99, max };
    },
  };
}

export async function run() {
  contracts();
  const view = await bodies(document.querySelector("canvas"), true);
  const options = movingView(view, "walls");
  const { renderer, scene, camera } = view;
  const gl = renderer.getContext(), people = observers();
  view.street = await street(view);
  const { lighting, calls, triangles } = view.street;
  const width = 1280, height = 720;
  renderer.setSize(width, height, false);
  const base = new Uint8Array(width * height * 4), rgba = new Uint8Array(base.length);
  const pixel = new Uint8Array(4);
  function draw(target, counts) {
    renderer.render(scene, camera);
    const small = target === pixel;
    gl.readPixels(0, 0, small ? 1 : width, small ? 1 : height, gl.RGBA, gl.UNSIGNED_BYTE, target);
    check(!gl.isContextLost() && gl.getError() === gl.NO_ERROR &&
      renderer.info.render.calls === calls + (counts?.calls ?? 0) &&
      renderer.info.render.triangles === triangles + (counts?.triangles ?? 0), "incomplete daylight draw");
  }

  // Isolate errors on the street from unchanged crowd pixels.
  const lambert = difference(), vertex = difference();
  const report = { keys: view.clip.keyCount, triangles };
  for (let i = 0; i < 16; ++i) {
    advance(view, people, i * 20 / 16);
    lighting("standard");
    draw(base);
    lighting("lambert");
    draw(rgba);
    lambert.add(base, rgba);
    lighting("vertex");
    draw(rgba);
    vertex.add(base, rgba);
    if (i === 3) report.png = renderer.domElement.toDataURL("image/png");
  }
  report.lambert = lambert.summary();
  report.vertex = vertex.summary();

  const point = new T.PointLight(0xffcc66, 160);
  point.position.copy(camera.position);
  scene.add(point);
  lighting("standard");
  draw(rgba);
  check(base.some((value, i) => value !== rgba[i]), "point light had no effect");
  lighting("vertex");
  draw(base);
  check(base.every((value, i) => value === rgba[i]), "point light did not restore standard lighting");
  point.removeFromParent();

  // Rotate the order at each camera position. Include the same 512
  // animated poses, placement, culling and synchronization on each path.
  renderer.setSize(960, 540, false);
  const rep = await representation(view, people, "walls", options);
  const modes = ["standard", "lambert", "vertex"];
  const times = modes.map(() => []);
  for (let i = -6; i < 48; ++i) {
    for (let j = 0; j < modes.length; ++j) {
      const k = (i + 6 + j) % modes.length;
      lighting(modes[k]);
      const start = performance.now();
      advance(view, people, Math.max(i, 0) * 20 / 48);
      const counts = rep.update(0);
      draw(pixel, counts);
      const elapsed = performance.now() - start;
      if (i >= 0) times[k].push(elapsed);
    }
  }
  report.ms = {};
  for (const [k, samples] of times.entries()) {
    samples.sort((a, b) => a - b);
    report.ms[modes[k]] = [samples[23], samples[45]];
  }
  rep.dispose();
  view.street.dispose();
  renderer.dispose();
  check(report.vertex.mean < report.lambert.mean && report.vertex.mean > 0 &&
    report.vertex.mean < 1.5 && report.vertex.p99 <= 15,
    "daylight colour target missed " + JSON.stringify([report.vertex, report.lambert, report.ms]));
  return report;
}
