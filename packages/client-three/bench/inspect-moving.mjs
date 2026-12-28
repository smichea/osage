// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions


// Compare covered pixels and depth decisions separately. A moving opaque
// slab writes only depth, so the colour mask contains the visible actor.
import * as T from "three";
import { CrowdBudget, SkinCrowd } from "../src/skin-crowd.ts";
import { bodies, simplify } from "./body-scene.mjs";
import { advance, movingView, observers, representation } from "./moving-scene.mjs";

function check(ok, issue) {
  if (!ok) throw new Error(issue);
}

function rejects(f, issue) {
  let rejected = false;
  try { f(); } catch (e) { rejected = e instanceof RangeError; }
  check(rejected, issue);
}

function mask(a, b) {
  let union = 0, changed = 0, difference = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (!a[i + 3] && !b[i + 3]) continue;
    ++union;
    if (!!a[i + 3] !== !!b[i + 3]) ++changed;
    for (let j = 0; j < 3; j++) difference += Math.abs(a[i + j] - b[i + j]);
  }
  check(union > 200, "empty actor image");
  return { union, changed, mae: difference / (3 * union) };
}

function testSelection(view, options) {
  const { renderer, rig, clip, camera } = view;
  const make = (extra) => new SkinCrowd(renderer, rig.meshes, clip, 2, { ...options, ...extra });
  rejects(() => make({ maxBytes: 1024 }), "ignored budget");
  rejects(() => make({ meshAt: 20 }), "inverted thresholds");
  const angled = new T.DirectionalLight();
  angled.position.set(1, 2, 0);
  rejects(() => make({ lights: [angled] }), "inconsistent lighting");
  const group = make({ meshAt: 60, sheetAt: 41, views: 4, frames: 4 });
  const a = { id: 101n, x: -0.5, y: 0, z: -8, phase: -0.23, yaw: Math.PI },
    b = { ...a, id: 202n, x: 0.5, z: -19 };
  const submit = (list) => group.present(camera, 640, 360, list).meshes;
  camera.position.set(0, 1, 0);
  camera.lookAt(0, 1, -1);
  check(submit([a, b]) === 1, "wrong initial representation");
  a.z = b.z = -12;
  check(submit([b, a]) === 1, "hysteresis depends on order");
  const root = new T.Matrix4();
  group.group.children[1].getMatrixAt(0, root);
  check(root.elements[12] === a.x, "mesh switched identity");
  rejects(() => submit([a, a]), "duplicate actor");
  rejects(() => submit([b, { ...a, phase: NaN }]), "invalid phase");
  rejects(() => submit([a, b, a]), "overflow");
  check(submit([a, b]) === 1, "rejection changed hysteresis");
  check(submit([]) === 0 && group.group.children.every((m) => !m.count), "retained an invisible root");
  check(submit([a]) === 0, "remembered a vanished actor");
  check(submit([{ ...b, detailed: true }]) === 1, "ignored explicit selection");
  check(submit([{ ...b, z: -19 }]) === 0, "did not return to the sheet");
  camera.position.set(0, 10, 0);
  camera.lookAt(0, 1, -19);
  check(submit([{ ...a, z: -19 }]) === 1, "unsafe viewing angle");
  group.dispose();
  group.dispose();
  rejects(() => submit([a]), "accepted a disposed crowd");
}

async function testPriority(view, options) {
  const { renderer, rig, clip, camera } = view;
  camera.position.set(0, 1, 0);
  camera.lookAt(0, 1, -1);
  const reduced = await simplify(rig.meshes);
  const build = (extra) => new SkinCrowd(renderer, rig.meshes, clip, 3,
    { ...options, views: 4, frames: 4, reduced, ...extra });
  const shifted = reduced[0].clone(false);
  shifted.skeleton = new T.Skeleton([...reduced[0].skeleton.bones].reverse());
  rejects(() => build({ reduced: [shifted] }), "incompatible lower-detail binding");
  const test = build({});
  const a = { id: 7, x: -0.5, y: 0, z: -9, phase: 1.75, yaw: 0 };
  const b = { ...a, id: 8, x: 0.5 };
  const c = { ...a, id: 9, x: 0.2, z: -30, detailed: true };
  const submit = (list, slots) => test.present(camera, 640, 360, list, slots);
  const root = new T.Matrix4();
  function first() {
    test.group.children[1].getMatrixAt(0, root);
    return root.elements[12];
  }
  check(submit([b, a], 1).full === 1 && first() === a.x, "ranking depends on arrival order");
  b.z = -8.8;
  check(submit([a, b], 1).full === 1 && first() === a.x, "lost retention at a near tie");
  b.z = -7;
  check(submit([a, b], 1).full === 1 && first() === b.x, "failed to upgrade larger body");
  const counts = submit([b, a, c], 0);
  check(counts.pinned === 1 && counts.full === 1 && counts.meshes === 3 &&
    first() === Math.fround(c.x), "lost selected body");
  const pose = new Float32Array(3);
  clip.writeBlend(0.75 * clip.lastTick, pose);
  for (const mesh of test.group.children.slice(1)) {
    const attr = mesh.geometry.attributes.osagePose;
    for (let i = 0; i < mesh.count; i++) {
      check(pose.every((v, j) => attr.getComponent(i, j) === v), "lost phase on switch");
    }
  }
  rejects(() => submit([a], -1), "invalid slot count");
  check(submit([b, a], 2).full === 2, "failed to restore both detailed bodies");
  test.dispose();
  for (const m of reduced) m.geometry.dispose();
}

function testBudget() {
  const budget = new CrowdBudget(30, 8);
  const report = (ms, n, pinned = 0) => {
    budget.observe(ms, { meshes: 12, full: n, pinned, impostors: 500 });
    return budget.slots;
  };
  check(report(25, 8, 2) === 3 && report(27, 3) === 1 && report(100, 1) === 0, "late frame");
  for (let i = 0; i < 7; ++i) check(report(8, 0) === 0, "early upgrade");
  check(report(20, 0) === 0, "neutral sample");
  for (let i = 0; i < 7; ++i) check(report(8, 0) === 0, "recovery did not reset");
  check(report(8, 0) === 1, "failed to recover a slot");
  rejects(() => report(NaN, 1), "invalid duration");
  rejects(() => report(8, 1, 2), "invalid pinned count");
  check(budget.slots === 1, "invalid samples changed budget");
}

async function depthTrial(view, options, pixels) {
  const slab = new T.Mesh(new T.PlaneGeometry(10, 10), new T.MeshBasicMaterial({ colorWrite: false }));
  slab.renderOrder = -1;
  view.scene.add(slab);
  const { camera } = view;
  const people = observers(1);
  camera.zoom = 8;
  camera.updateProjectionMatrix();
  const cases = [[0, 0, 0], [1.32, 4, 5], [-2.7, 11, 18], [3.02, 7, 27]];
  const images = {};
  for (const mode of ["individual", "plane", "surface"]) {
    const rep = await representation(view, people, mode, { ...options, meshAt: 500, sheetAt: 400 });
    images[mode] = [];
    for (const [bearing, sector, frame] of cases) {
      const dx = Math.sin(bearing), dz = Math.cos(bearing);
      camera.position.set(30 * dx, 1, 30 * dz);
      camera.lookAt(0, 1, 0);
      people[0].yaw = bearing + sector * Math.PI * 2 / options.views;
      people[0].phase = frame / options.frames;
      check(rep.update().meshes === Number(mode === "individual"), "occlusion control used wrong path");
      slab.visible = false;
      const whole = pixels();
      const cuts = [];
      slab.visible = true;
      slab.rotation.y = bearing;
      for (const offset of [-0.28, -0.14, -0.05, 0.03, 0.1, 0.17, 0.24, 0.35]) {
        slab.position.set(dx * offset, 1, dz * offset);
        const cut = pixels();
        const alpha = new Uint8Array(cut.length / 4);
        for (let i = 0; i < alpha.length; ++i) alpha[i] = cut[4 * i + 3];
        cuts.push(alpha);
      }
      images[mode].push({ whole, cuts });
    }
    rep.dispose();
  }
  slab.removeFromParent();
  slab.material.dispose();
  slab.geometry.dispose();
  camera.zoom = 1;
  camera.updateProjectionMatrix();
  return cases.map((_, i) => {
    const a = images.individual[i], b = images.plane[i], c = images.surface[i];
    check(mask(b.whole, c.whole).mae === 0, "depth changed the unobstructed drawing");
    const shape = mask(a.whole, c.whole);
    let compared = 0, plane = 0, surface = 0;
    for (let p = 0; p < a.whole.length / 4; ++p) {
      if (!a.whole[4 * p + 3] || !c.whole[4 * p + 3]) continue;
      for (let j = 0; j < a.cuts.length; ++j) {
        ++compared;
        if (a.cuts[j][p] !== b.cuts[j][p]) ++plane;
        if (a.cuts[j][p] !== c.cuts[j][p]) ++surface;
      }
    }
    check(compared > 10000 && plane > 0 && surface * 2 < plane,
      "insufficient depth improvement " + JSON.stringify({ compared, plane, surface }));
    return { compared, plane, surface, ...shape };
  });
}

export async function run() {
  const canvas = document.querySelector("canvas");
  const view = await bodies(canvas, true);
  const { scene, renderer } = view;
  const options = movingView(view);
  const gl = renderer.getContext();
  function pixels() {
    renderer.render(scene, view.camera);
    const out = new Uint8Array(canvas.width * canvas.height * 4);
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, out);
    check(gl.getError() === gl.NO_ERROR && !gl.isContextLost(), "WebGL failure");
    return out;
  }
  testBudget();
  testSelection(view, options);
  await testPriority(view, options);
  const report = { adapter: view.adapter, keys: view.clip.keyCount, depth: await depthTrial(view, options, pixels) };
  report.trimDepth = await depthTrial(view, { ...options, trim: true }, pixels);
  renderer.setSize(1280, 720, false);
  const people = observers();
  report.motion = [];
  const times = [0, 2.95, 6, 8.67, 13.87];
  const references = [];
  for (const mode of ["reference", "reduced", "plane", "surface", "minimum", "adaptive"]) {
    const rep = await representation(view, people, mode, options);
    const samples = [];
    for (const [i, t] of times.entries()) {
      advance(view, people, t);
      // Fixed quota for a repeatable comparison of mixed meshes.
      // The separate paced test drives the quota with completed frames.
      const stats = rep.update(mode === "adaptive" ? 4 : undefined), result = pixels();
      check(renderer.info.render.calls === stats.calls && renderer.info.render.triangles === stats.triangles,
        "missing motion draw " + mode);
      if (mode === "reference") references.push(result);
      else samples.push({ t, ...stats, ...mask(references[i], result) });
      if (mode === "adaptive") {
        check(stats.full === 4 && stats.meshes > stats.full && stats.meshes < 512, "missing detail level");
        if (i === 1) report.png = canvas.toDataURL("image/png");
      }
    }
    report.motion.push({ mode, samples, bytes: rep.peakTextureBytes });
    rep.dispose();
  }
  for (const { samples, mode } of report.motion) {
    for (const sample of samples) {
      check(sample.changed / sample.union < 0.09 && sample.mae < 20, "motion disagreement " + mode);
    }
  }
  renderer.dispose();
  return report;
}
