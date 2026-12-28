// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions


// Bound all captured cells against their texels. Read back only in this
// oracle. Rendering uses the vertices already resident during preparation.
import { bodies } from "./body-scene.mjs";
import { advance, movingView, observers, representation } from "./moving-scene.mjs";

function check(ok, issue) {
  if (!ok) throw new Error(issue);
}

function bounds(view, { tile, frames, views }, people, rep) {
  view.camera.position.set(0, 1, 0);
  view.camera.lookAt(0, 1, -1);
  for (const actor of people) {
    actor.z = -70;
    actor.yaw = Math.floor(actor.id / frames) * 2 * Math.PI / views;
    actor.phase = actor.id % frames / frames;
  }
  check(rep.update(0).impostors === views * frames, "missing cell");
  const mesh = rep.hybrid.group.children[0];
  const { osageWindow: window, osageCell: cell } = mesh.geometry.attributes;
  const target = mesh.material.map.renderTarget;
  const { width, height } = target;
  const pixels = new Uint8Array(width * height * 4);
  view.renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
  let covered = 0, drawn = 0, scan = 0;
  for (let i = 0; i < people.length; ++i) {
    const col = cell.getX(i), row = cell.getY(i);
    check(row * (width / tile) + col === i, "wrong cell");
    const l = window.getX(i), b = window.getY(i), r = window.getZ(i), t = window.getW(i);
    check(0 <= l && l < r && r <= 1 && 0 <= b && b < t && t <= 1, "invalid window");
    let left = tile, bottom = tile, right = 0, top = 0;
    for (let y = 0; y < tile; ++y) {
      for (let x = 0; x < tile; ++x) {
        const at = ((row * tile + y) * width + col * tile + x) * 4;
        if (!pixels[at + 3]) continue;
        ++covered;
        // A bilinear tap reaches a full texel either side of the centre.
        left = Math.min(left, x - 0.5);
        bottom = Math.min(bottom, y - 0.5);
        right = Math.max(right, x + 1.5);
        top = Math.max(top, y + 1.5);
      }
    }
    check(left < right && bottom < top, "empty cell");
    check(l * tile <= left && r * tile >= right && b * tile <= bottom && t * tile >= top,
      "window clipped cell " + JSON.stringify({ i, l, b, r, t, left, bottom, right, top }));
    scan += (right - left) * (top - bottom);
    drawn += (r - l) * (t - b);
  }
  const n = people.length;
  check(drawn <= n / 2, "insufficient area reduction");
  return { cells: n, covered, scanned: scan / (n * tile * tile), projected: drawn / n };
}

function difference(a, b) {
  let union = 0, changed = 0, error = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (!a[i + 3] && !b[i + 3]) continue;
    ++union;
    if (a[i + 3] !== b[i + 3]) ++changed;
    else for (let j = i; j < i + 3; ++j) error += Math.abs(a[j] - b[j]);
  }
  const mae = error / (3 * (union - changed));
  check(union > 5000 && Number.isFinite(mae), "empty image");
  return { union, changed, mae };
}

function times(values) {
  values.sort((a, b) => a - b);
  return [0.5, 0.95, 1].map((p) => Math.round(values[Math.ceil(values.length * p) - 1] * 100) / 100);
}

export async function run() {
  const view = await bodies(document.querySelector("canvas"), true);
  const { renderer, scene } = view;
  const gl = renderer.getContext();
  renderer.setSize(1280, 720, false);
  const options = movingView(view, "trim");
  const people = observers();
  const a = await representation(view, people, "relit", options);
  const b = await representation(view, people, "trim", options);
  const aligned = await representation(view, people, "relit", { ...options, alignPixels: true });
  const reference = await representation(view, people, "reference", options);
  for (const mesh of scene.children) if (mesh.isInstancedMesh) mesh.visible = false;
  aligned.hybrid.group.visible = false;
  check(a.textureBytes === b.textureBytes && a.peakTextureBytes === b.peakTextureBytes, "texture cost changed");
  const area = bounds(view, options, people, b);
  const one = new Uint8Array(4), pixels = new Uint8Array(1280 * 720 * 4);
  const samples = [], results = [[], []];
  function image() {
    renderer.render(scene, view.camera);
    const out = new Uint8Array(pixels.length);
    gl.readPixels(0, 0, 1280, 720, gl.RGBA, gl.UNSIGNED_BYTE, out);
    check(gl.getError() === gl.NO_ERROR && !gl.isContextLost(), "image capture");
    return out;
  }
  for (let i = -8; i < 96; ++i) {
    const inspect = i >= 0 && i % 12 === 0;
    let first;
    for (let j = 0; j < 2; ++j) {
      const trimmed = (i + j) & 1;
      a.hybrid.group.visible = !trimmed;
      b.hybrid.group.visible = !!trimmed;
      const start = performance.now();
      advance(view, people, Math.max(i, 0) * 20 / 96);
      // Fixed quota keeps geometry identical across both measurements.
      const stats = (trimmed ? b : a).update(0);
      renderer.render(scene, view.camera);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one);
      if (i >= 0) results[trimmed].push(performance.now() - start);
      check(renderer.info.render.triangles === stats.triangles && stats.impostors >= 488, "wrong triangle count");
      if (inspect) {
        gl.readPixels(0, 0, 1280, 720, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        if (!j) first = pixels.slice();
        // The sampled iterations are even and draw the original square first.
        else check(trimmed, "wrong sample order");
      }
      check(gl.getError() === gl.NO_ERROR && !gl.isContextLost(), "WebGL failure");
    }
    // Update on every step so the same projected-height history applies.
    aligned.update(0);
    if (inspect) {
      a.hybrid.group.visible = false;
      b.hybrid.group.visible = false;
      aligned.hybrid.group.visible = true;
      const controlled = difference(image(), pixels);
      check(controlled.changed * 1000 < controlled.union && controlled.mae < 0.1,
        "trimmed sample mismatch " + JSON.stringify(controlled));
      aligned.hybrid.group.visible = false;
      for (const mesh of scene.children) if (mesh.isInstancedMesh) mesh.visible = true;
      reference.update();
      const full = image();
      for (const mesh of scene.children) if (mesh.isInstancedMesh) mesh.visible = false;
      const previous = difference(full, first), trimmed = difference(full, pixels);
      check(trimmed.changed / trimmed.union < 0.09 && trimmed.mae < 20,
        "mesh mismatch " + JSON.stringify(trimmed));
      samples.push({ controlled, original: difference(first, pixels), previous, trimmed });
    }
  }
  const png = renderer.domElement.toDataURL("image/png");
  a.dispose();
  b.dispose();
  aligned.dispose();
  reference.dispose();
  renderer.dispose();
  return { adapter: view.adapter, keys: view.clip.keyCount, area, samples, png,
    squareMs: times(results[0]), trimMs: times(results[1]) };
}
