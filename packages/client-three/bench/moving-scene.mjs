// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions


// A rendering load for one participant. Positions and phases are functions
// of the same elapsed time on every path, even after a dropped snapshot.
import * as T from "three";
import { CrowdBudget, SkinCrowd } from "../src/skin-crowd.ts";
import { grenelleLatitude } from "../../../worlds/ville-paris/visit/route/content.js";
import { inStreet } from "./street-scene.mjs";
import { crowd, simplify } from "./body-scene.mjs";

export const population = 512;

function trimmed(mode) {
  return mode === "trim" || mode === "scale" || mode === "small" || inStreet(mode);
}

function timed(mode) {
  return mode === "frozen" || mode === "relit" || trimmed(mode);
}

// Match the daytime palette and the east/up/south arc in the Paris
// visit's conditions.js. Compress one sweep to the duration of a run.
export function daylight(view, arc) {
  const angle = Math.PI * arc, tilt = T.MathUtils.degToRad(grenelleLatitude);
  const height = Math.sin(angle);
  view.sun.position.set(Math.cos(angle), height * Math.cos(tilt), height * Math.sin(tilt));
}

export function movingView(view, mode) {
  view.camera = new T.PerspectiveCamera(54, 16 / 9, 0.1, 200);
  view.sun.position.set(0, 5, 0);
  const lights = view.scene.children.filter((l) => l.isHemisphereLight || l.isDirectionalLight);
  view.timed = timed(mode);
  if (view.timed) {
    const sky = lights.find((l) => l.isHemisphereLight);
    sky.color.setHex(0xfff4dd);
    sky.groundColor.setHex(0x96a6ad);
    sky.intensity = 2.3;
    view.sun.color.setHex(0xfff0d6);
    view.sun.intensity = 2.2;
  }
  return {
    lights: lights.map((l) => l.clone()), frames: 32, views: 16, tile: view.timed ? 60 : 72,
    maxBytes: (__OSAGE_TIER__ === "T4" ? 64 : 32) * 1024 * 1024, meshAt: 56, sheetAt: 44, maxElevation: Math.PI / 12,
  };
}

export function observers(n = population) {
  return Array.from({ length: n }, (_, id) => ({ id, x: 0, y: 0, z: 0, yaw: 0, phase: 0 }));
}

export function advance(view, people, seconds) {
  const { camera, rig } = view;
  if (view.timed) daylight(view, 0.5 - 0.36 * Math.cos(seconds * Math.PI / 20));
  if (view.street) return view.street.advance(people, seconds);
  camera.position.set(3.1 * Math.sin(seconds * 0.31), 3.2, 4.5 * Math.sin(seconds * 0.53));
  camera.lookAt(0, 0.7, -32);
  for (const actor of people) {
    const i = actor.id;
    actor.phase = (i * 197 % population) / population + seconds / rig.duration;
    const front = i < 8, middle = i < 24;
    const row = Math.floor((i - 24) / 28);
    const x = front ? (i - 3.5) * 1.65 : middle ? (i - 15.5) * 1.7 : ((i - 24) % 28 - 13.5) * 2.1;
    const z = front ? -16 : middle ? -26 : -40 - 2.3 * row;
    const t = seconds * 0.65 + i * 2.39996;
    actor.x = x + 1.6 * Math.sin(t);
    actor.z = z + 1.6 * Math.cos(t);
    actor.yaw = Math.PI / 2 + t;
  }
}

export async function prepareCrowd({ renderer, scene, camera }, { hybrid }) {
  if (__OSAGE_SETUP__ === "compile") await renderer.compileAsync(hybrid.group, camera, scene);
  if (["upload", "empty"].includes(__OSAGE_SETUP__)) {
    await hybrid.preload(renderer, scene, camera, __OSAGE_SETUP__ === "empty");
  }
  if (hybrid.group.children.some((mesh) => mesh.count)) throw new Error("unexpected actor before admission");
}

export async function representation(view, people, mode, options) {
  const { renderer, scene, camera, rig } = view;
  const full = rig.meshes;
  const adaptive = mode === "adaptive" || timed(mode);
  const reduced = adaptive || mode === "minimum" ? await simplify(full) : undefined;
  const mixed = !!reduced || mode === "surface" || mode === "plane";
  const steps = mode === "scale" || inStreet(mode) ? [1, 0.875, 0.75] : mode === "small" ? [0.75] : [1];
  if (mode === "economy" || mode === "regional") steps.push(0.625);
  const budget = adaptive ? new CrowdBudget(33.3, 4, steps) : null;
  const cheap = reduced?.reduce((n, m) => n + m.geometry.index.count / 3, 0) ?? 0;
  const meshes = mode === "reduced" ? await simplify(full) : full;
  const triangles = meshes.reduce((n, m) => n + m.geometry.index.count / 3, 0);
  const n = people.length;
  const hybrid = mixed ? new SkinCrowd(renderer, full, view.clip, n, {
    ...options, reduced, surfaceDepth: mode !== "plane",
    ...(mode === "relit" || trimmed(mode) ? { relight: true, lights: [], trim: trimmed(mode) } : {}),
  }) : null;
  if (hybrid) scene.add(hybrid.group);
  const group = hybrid ? null : crowd(view, meshes, mode === "individual" ? "individual" : "batch", n);
  const matrix = new T.Matrix4();
  const frustum = new T.Frustum(), projection = new T.Matrix4();
  const filter = mode === "frustum" ? view.street.frustum :
    inStreet(mode) && mode !== "street" ? view.street.walls : undefined;
  return {
    textureBytes: hybrid?.textureBytes ?? group.textureBytes,
    peakTextureBytes: hybrid?.peakTextureBytes ?? group.textureBytes,
    hybrid,
    get scale() { return budget?.scale ?? 1; },
    finish(elapsedMs, counts) { budget?.observe(elapsedMs, counts); },
    update(slots = budget?.slots ?? (reduced ? 0 : n), visibility = filter) {
      if (hybrid) {
        const { width, height } = renderer.domElement;
        const counts = hybrid.present(camera, width, height, people, slots, visibility);
        const low = counts.meshes - counts.full;
        let calls = (counts.full ? full.length : 0) + (low ? reduced.length : 0) + Number(counts.impostors > 0);
        let faces = counts.full * triangles + low * cheap + 2 * counts.impostors;
        if (view.street) {
          // A whole primitive batch can remain outside the camera even
          // when a person's conservative sphere touches the frustum.
          frustum.setFromProjectionMatrix(projection.multiplyMatrices(
            camera.projectionMatrix, camera.matrixWorldInverse));
          for (const mesh of hybrid.group.children) {
            if (mesh.count && mesh.frustumCulled && !frustum.intersectsObject(mesh)) {
              --calls;
              faces -= mesh.count * mesh.geometry.index.count / 3;
            }
          }
        }
        return { ...counts, calls, triangles: faces };
      } else {
        for (const [i, a] of people.entries()) {
          group.set(i, matrix.makeRotationY(a.yaw).setPosition(a.x, a.y, a.z), a.phase - Math.floor(a.phase));
        }
        group.commit();
      }
      const calls = mode === "individual" ? n * meshes.length : meshes.length;
      return { meshes: n, full: mode === "reduced" ? 0 : n, calls, triangles: n * triangles };
    },
    dispose() {
      hybrid?.dispose();
      group?.dispose();
      for (const m of reduced ?? (meshes === full ? [] : meshes)) m.geometry.dispose();
    },
  };
}
