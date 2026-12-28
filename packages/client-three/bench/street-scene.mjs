// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions


// Exercise the shared visibility path against actual opaque triangles
// from the local Passy builder. Do not infer walls from building bounds.
import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { CrowdVisibility } from "../src/skin-visibility.ts";
import { StaticTriangles } from "../src/static-triangles.ts";
import { vertexDaylight } from "../src/vertex-daylight.ts";

export function inStreet(mode) {
  return ["street", "frustum", "walls", "lambert", "vertex", "economy", "regional"].includes(mode);
}

function backWalls(block) {
  const { position } = block.geometry.attributes;
  const index = block.geometry.index;
  return block.userData.lots.map(({ first }) => {
    // The lot begins with a solid rectangular rear wall. Check the two
    // triangles rather than extending it across the gap to the next lot.
    const corners = Array.from({ length: 6 }, (_, i) =>
      new T.Vector3().fromBufferAttribute(position, index.getX(3 * first + i)).applyMatrix4(block.matrixWorld));
    const [a, b, c, d, e, f] = corners;
    if (!d.equals(a) || !e.equals(c) || a.y !== b.y || c.y !== f.y || b.y >= c.y ||
        a.x !== f.x || a.z !== f.z || b.x !== c.x || b.z !== c.z) {
      throw new Error("expected an opaque rear wall");
    }
    return { ax: a.x, az: a.z, bx: b.x, bz: b.z, bottom: a.y, top: f.y };
  });
}

function along(path, at, out) {
  const k = Math.floor(at), a = path[k], b = path[k + 1], t = at - k;
  for (let i = 0; i < 3; ++i) out.setComponent(i, a[i] + t * (b[i] - a[i]));
  return Math.atan2(b[0] - a[0], b[2] - a[2]);
}

export async function street(view, mode = "walls") {
  const data = await (await fetch("/street.glb")).arrayBuffer();
  const { scene: root } = await new GLTFLoader().parseAsync(data, "");
  const { lanes, camera, junction } = root.userData;
  const meshes = root.getObjectsByProperty("isMesh", true);
  const blocks = meshes.find((m) => m.name === "visualPassy-blocks");
  if (meshes.length !== 2 || !blocks || blocks.userData.lots.length !== 12 || camera.length < 53 ||
      lanes.length !== 6) throw new Error("wrong junction " + meshes.map((m) => m.name));
  view.scene.add(root);
  root.updateMatrixWorld(true);
  for (const mesh of meshes) {
    if (mesh.material.transparent || mesh.material.map || !mesh.material.depthWrite) throw new Error("unsafe wall");
    mesh.material.side = T.DoubleSide;
    mesh.frustumCulled = false;
  }
  const materials = meshes.map(({ material }) => ({ standard: material }));
  function lighting(kind) {
    for (const [i, mesh] of meshes.entries()) {
      const row = materials[i];
      const { color, side, vertexColors } = row.standard;
      if (kind === "vertex") row.vertex ??= vertexDaylight(row.standard);
      if (kind === "lambert") row.lambert ??= new T.MeshLambertMaterial({ color, side, vertexColors });
      mesh.material = row[kind] ?? row.standard;
    }
  }
  lighting(mode === "economy" || mode === "regional" ? "vertex" : mode);
  const walls = backWalls(blocks);
  const target = new T.Vector3().fromArray(junction);
  const direction = new T.Vector3().fromArray(lanes[0][120]).sub(new T.Vector3().fromArray(lanes[0][100])).normalize();
  const p = new T.Vector3();
  const original = meshes.map((mesh) => mesh.geometry);
  const total = original.reduce((n, g) => n + g.index.count / 3, 0);
  let calls = meshes.length, triangles = total, updateBytes = 0, subset, enabled = false;
  function ranges(on) {
    if (enabled === on) return;
    if (on) subset ??= original.map((g) => new StaticTriangles(g));
    enabled = on;
    for (const [i, mesh] of meshes.entries()) {
      mesh.geometry = on ? subset[i].geometry : original[i];
      mesh.visible = true;
    }
    calls = meshes.length;
    triangles = total;
    updateBytes = 0;
  }
  ranges(mode === "regional" && __OSAGE_STATIC__ === "ranges");
  return {
    lighting, meshes, ranges,
    get calls() { return calls; },
    get triangles() { return triangles; },
    get updateBytes() { return updateBytes; },
    frustum: new CrowdVisibility(), walls: new CrowdVisibility(walls),
    advance(people, seconds) {
      const t = Math.PI * seconds / 10;
      along(camera, 41 + 10 * Math.cos(t), view.camera.position);
      view.camera.position.y = 1.3;
      view.camera.lookAt(p.copy(target).addScaledVector(direction, 13 * Math.sin(t)).setY(0.7));
      if (enabled) {
        view.camera.updateMatrixWorld();
        calls = triangles = updateBytes = 0;
        for (const [i, mesh] of meshes.entries()) {
          const count = subset[i].present(view.camera, mesh.matrixWorld);
          mesh.visible = count > 0;
          calls += Number(mesh.visible);
          triangles += count;
          updateBytes += subset[i].updateBytes;
        }
      }
      for (const actor of people) {
        const i = actor.id, main = i < 480;
        const lane = main ? i % 4 : 4 + i % 2, sign = lane % 2 ? 1 : -1;
        const fraction = main ? (Math.floor(i / 4) + lane / 4) / 120 : (i - 480) / 32;
        const path = lanes[lane], length = path.length - 1;
        const s = fraction + sign * seconds * 1.2 / length;
        const yaw = along(path, (s - Math.floor(s)) * length, p);
        actor.x = p.x;
        actor.y = p.y;
        actor.z = p.z;
        actor.yaw = yaw + (sign < 0 ? Math.PI : 0);
        actor.phase = (i * 197 % 512) / 512 + seconds / view.rig.duration;
      }
    },
    dispose() {
      root.removeFromParent();
      for (const part of subset ?? []) part.dispose();
      for (const g of original) g.dispose();
      for (const row of materials) for (const mat of Object.values(row)) mat.dispose();
    },
  };
}
