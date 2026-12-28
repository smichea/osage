// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions


// Hold the pose and camera fixed while the street sun changes side.
// Evaluate the response and the absolute colour on matching pixels.
import * as T from "three";
import { SkinCrowd } from "../src/skin-crowd.ts";
import { bodies } from "./body-scene.mjs";
import { advance, daylight, movingView, observers, representation } from "./moving-scene.mjs";

function check(ok, issue) {
  if (!ok) throw new Error(issue);
}

function compare([a, b], [c, d]) {
  let shared = 0, union = 0, change = 0, response = 0, error = 0, colour = 0;
  for (let i = 0; i < a.length; i += 4) {
    check(a[i + 3] === b[i + 3] && c[i + 3] === d[i + 3], "light changed coverage");
    if (a[i + 3] || c[i + 3]) ++union;
    if (!a[i + 3] || !c[i + 3]) continue;
    ++shared;
    for (let j = i; j < i + 3; ++j) {
      change += Math.abs(b[j] - a[j]);
      response += Math.abs(d[j] - c[j]);
      error += Math.abs((d[j] - c[j]) - (b[j] - a[j]));
      colour += Math.abs(c[j] - a[j]) + Math.abs(d[j] - b[j]);
    }
  }
  check(shared > 1500, "missing body");
  const count = 3 * shared;
  return { shared, disagreement: 1 - shared / union, change: change / count,
    response: response / count, error: error / count, colour: colour / (2 * count) };
}

function contracts(view, options) {
  const { renderer, rig, clip } = view;
  const before = renderer.info.memory.textures;
  const reject = (extra, pattern) => {
    try {
      new SkinCrowd(renderer, rig.meshes, clip, 1, { ...options, relight: true, lights: [], ...extra }).dispose();
    } catch (e) {
      if (pattern.test(e.message)) return;
      throw e;
    }
    throw new Error("accepted " + pattern);
  };
  reject({ lights: options.lights }, /scene lights/);
  reject({ maxBytes: options.tile ** 2 * options.views * options.frames * 12 - 1 }, /settings/);
  const bytes = Math.ceil(Math.sqrt(options.views * options.frames)) ** 2 * options.tile ** 2 * 12;
  reject({ maxBytes: bytes - 1 }, /capture budget/);
  const last = rig.meshes.at(-1).material;
  last.emissive.setHex(0x441100);
  reject({}, /extra lighting/);
  last.emissive.setHex(0);
  check(renderer.info.memory.textures === before && !renderer.getRenderTarget(), "failed capture leak");
}

function mappedMaterials(meshes) {
  function data(r, g, b) {
    const map = new T.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
    map.needsUpdate = true;
    return map;
  }
  const albedo = data(137, 246, 194), normal = data(180, 110, 242), factors = data(0, 168, 87);
  albedo.colorSpace = T.SRGBColorSpace;
  const original = meshes.map((m) => m.material);
  for (const mesh of meshes) {
    mesh.material = mesh.material.clone();
    Object.assign(mesh.material, { map: albedo, normalMap: normal,
      metalness: 1, roughness: 1, metalnessMap: factors, roughnessMap: factors });
  }
  return () => {
    for (const map of [albedo, normal, factors]) map.dispose();
    for (const [i, mesh] of meshes.entries()) {
      mesh.material.dispose();
      mesh.material = original[i];
    }
  };
}

async function trial(view, options, report, moving, mapped) {
  const { camera, renderer, scene } = view;
  const canvas = renderer.domElement, gl = renderer.getContext();
  const people = observers(moving ? 512 : 1);
  camera.zoom = moving ? 1 : 8;
  camera.updateProjectionMatrix();
  const cases = moving ? [0, 6, 8.67] : [[0, 0, 0], [1.32, 4, 5], [-2.7, 11, 18], [3.02, 7, 27]];
  const frames = {};
  const bytes = {};
  for (const mode of ["reference", "previous", "frozen", "relit"]) {
    const rep = await representation(view, people, mode === "previous" ? "frozen" : mode,
      { ...options, tile: mode === "previous" ? 72 : options.tile, ...(moving ? {} : { meshAt: 500, sheetAt: 400 }) });
    frames[mode] = [];
    bytes[mode] = rep.peakTextureBytes;
    check(rep.peakTextureBytes <= options.maxBytes, "texture budget");
    for (const sample of cases) {
      if (moving) {
        advance(view, people, sample);
      } else {
        const [bearing, sector, frame] = sample;
        camera.position.set(30 * Math.sin(bearing), 1, 30 * Math.cos(bearing));
        camera.lookAt(0, 1, 0);
        people[0].yaw = bearing + sector * Math.PI * 2 / options.views;
        people[0].phase = frame / options.frames;
      }
      const stats = rep.update(4);
      if (mode !== "reference") check(moving ? stats.impostors >= 488 && stats.full === 4 :
        stats.impostors === 1, "wrong surface path");
      const pair = [0.14, 0.86].map((arc) => {
        daylight(view, arc);
        renderer.render(scene, camera);
        const out = new Uint8Array(canvas.width * canvas.height * 4);
        gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, out);
        check(gl.getError() === gl.NO_ERROR && !gl.isContextLost() &&
          renderer.info.render.triangles === stats.triangles, "incomplete WebGL draw");
        return out;
      });
      if (moving && mode === "relit" && sample === 6) report.png = canvas.toDataURL("image/png");
      frames[mode].push(pair);
    }
    rep.dispose();
  }
  const results = cases.map((sample, i) => {
    const { reference, previous, frozen, relit } = frames;
    for (let j = 3; j < relit[i][0].length; j += 4) {
      check(frozen[i][0][j] === relit[i][0][j], "relighting changed silhouette");
    }
    const a = compare(reference[i], previous[i]);
    const b = compare(reference[i], frozen[i]);
    const c = compare(reference[i], relit[i]);
    check(b.error > 3 && c.error * 2 < b.error && c.colour < b.colour,
      "lighting response " + JSON.stringify({ moving, mapped, sample, previous: a, frozen: b, relit: c }));
    check(moving || b.response === 0, "frozen control moved");
    check(c.colour < (mapped ? 9 : 13), "surface colour " + JSON.stringify({ sample, c }));
    check(c.disagreement < (moving ? 0.09 : 0.12), "shape disagreement " + JSON.stringify({ sample, c }));
    return { previous: a, frozen: b, relit: c };
  });
  return { moving, mapped, bytes, results };
}

export async function run() {
  const canvas = document.querySelector("canvas");
  const view = await bodies(canvas, true);
  const options = movingView(view, "relit");
  // Three.js initializes its shared lighting lookup on the first
  // standard material. Establish that baseline without any crowd.
  const plane = new T.Mesh(new T.PlaneGeometry(), new T.MeshStandardMaterial());
  plane.position.z = -2;
  view.scene.add(plane);
  view.renderer.render(view.scene, view.camera);
  plane.removeFromParent();
  plane.geometry.dispose();
  plane.material.dispose();
  const initial = view.renderer.info.memory.textures;
  const report = { adapter: view.adapter, keys: view.clip.keyCount, trials: [] };
  contracts(view, options);
  report.trials.push(await trial(view, options, report, false, false));
  const restore = mappedMaterials(view.rig.meshes);
  report.trials.push(await trial(view, options, report, false, true));
  restore();
  view.renderer.setSize(1280, 720, false);
  report.trials.push(await trial(view, options, report, true, false));
  check(view.renderer.info.memory.textures === initial, "retained crowd textures");
  view.renderer.dispose();
  return report;
}
