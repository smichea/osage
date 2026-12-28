// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Vector3 } from "three";
import { SkinClip } from "@osage/sdk";
import { intervals, smallestUniform, tolerance, walk, worstBox } from "./walk.mjs";

const source = new URL("../../../assets/quaternius/moves/UAL1_Standard.glb", import.meta.url);
const rig = await walk(Uint8Array.from(await readFile(source)).buffer);
const start = performance.now();
const frames = rig.grid(intervals);
console.log({ vertices: rig.vertices, bones: rig.bones.length, intervals, gridMs: performance.now() - start });
const palette = new Float32Array(frames[0].length);
const point = new Vector3();

function positions() {
  const values = new Float64Array(rig.vertices * 3);
  let offset = 0;
  for (const mesh of rig.meshes) {
    for (let i = 0; i < mesh.geometry.attributes.position.count; ++i) {
      mesh.getVertexPosition(i, point).toArray(values, offset);
      offset += 3;
    }
  }
  return values;
}

function worstVertex(truth, pose) {
  let offset = 0, worst = 0;
  for (const mesh of rig.meshes) {
    const { position, skinWeight, skinIndex } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
      let dx = -truth[offset++], dy = -truth[offset++], dz = -truth[offset++];
      for (let a = 0; a < 4; ++a) {
        const w = skinWeight.getComponent(i, a);
        if (!w) continue;
        const k = skinIndex.getComponent(i, a) * 16;
        dx += w * (pose[k] * x + pose[k + 4] * y + pose[k + 8] * z + pose[k + 12]);
        dy += w * (pose[k + 1] * x + pose[k + 5] * y + pose[k + 9] * z + pose[k + 13]);
        dz += w * (pose[k + 2] * x + pose[k + 6] * y + pose[k + 10] * z + pose[k + 14]);
      }
      worst = Math.max(worst, dx * dx + dy * dy + dz * dz);
    }
  }
  return Math.sqrt(worst);
}

const cases = [];
for (const [tier, limit] of Object.entries(tolerance)) {
  const t = performance.now();
  const compact = SkinClip.bake(frames, rig.bounds, limit);
  const bakeMs = performance.now() - t;
  const uniform = smallestUniform(rig, frames, limit);
  assert(compact.byteLength < uniform.byteLength);
  console.log({ tier, bakeMs, compact: compact.byteLength, uniform: uniform.byteLength });
  for (const [mode, sample] of [["hold", uniform], ["uniform", uniform], ["compact", compact]]) {
    const packed = sample.encode();
    const decoded = SkinClip.decode(packed, rig.bones.length);
    assert.deepEqual(decoded.encode(), packed);
    cases.push({ tier, mode, limit, sample: decoded, on: 0, half: 0, box: 0 });
  }
}

const direct = rig.player(0);
let jointError = 0;
for (let t = 0; t <= intervals * 2; ++t) {
  const phase = t / (intervals * 2);
  const live = direct(t ? rig.duration / (intervals * 2) : 0).slice();
  const exact = rig.exact(phase);
  jointError = Math.max(jointError, worstBox(exact, live, rig.bounds));
  const truth = positions();
  for (const row of cases) {
    const at = phase * row.sample.lastTick;
    row.sample.sample(row.mode === "hold" ? Math.floor(at) : at, palette);
    const err = worstVertex(truth, palette);
    if (!(t % 2)) {
      row.on = Math.max(row.on, err);
      row.box = Math.max(row.box, worstBox(exact, palette, rig.bounds));
    } else row.half = Math.max(row.half, err);
  }
}
assert(jointError < 1e-5, String(jointError));
console.log("Direct joint player max box difference, m", jointError);
for (const { tier, mode, sample, on, half, box, limit } of cases) {
  console.log(tier, mode, sample.keyCount, "sample / midpoint / sample box, mm", on * 1000, half * 1000, box * 1000);
  if (mode !== "hold") {
    assert(box <= limit);
    assert(on <= limit);
    assert(half <= limit);
  }
}
