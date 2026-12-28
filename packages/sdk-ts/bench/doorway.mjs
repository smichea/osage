// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Input from the ignored server test in scenario/tests/body.rs. Only
// public positions enter the SDK. Width and wall geometry are the oracle.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { create, toBinary } from "@bufbuild/protobuf";
import { TransformSchema } from "../dist/gen/osage/components/v1/components_pb.js";
import { ServerMessageSchema, WelcomeSchema } from "../dist/gen/osage/v0/protocol_pb.js";
import { WalkingPoses } from "../dist/walking-poses.js";
import { types, World } from "../dist/world.js";

function encode([x, north, y], i) {
  const tick = BigInt(i + 1);
  const component = {
    type: 1,
    value: toBinary(TransformSchema, create(TransformSchema, {
      translation: { x, y, z: -north }, rotation: { w: 1 },
    })),
  };
  return create(ServerMessageSchema, {
    message: i === 0
      ? { case: "entityEnter", value: { entity: 188n, snapshotTick: tick, components: [component] } }
      : { case: "state", value: { tick, values: [{ entity: 188n, component }] } },
  });
}

// X increases. During overlap with the wall, the extremes of the
// centre's north coordinate occur at either end of the clipped segment.
function clearance(a, b, half) {
  assert(b.x >= a.x);
  if (b.x < -half || a.x > half) return Infinity;
  const margin = (north) => Math.min(north - 3, 3.8 - north) - half;
  if (a.x === b.x) return Math.min(margin(-a.z), margin(-b.z));
  const north = (x) => -a.z - (x - a.x) * (b.z - a.z) / (b.x - a.x);
  return Math.min(margin(north(Math.max(a.x, -half))), margin(north(Math.min(b.x, half))));
}

function walk(messages, half, fps, phase) {
  const world = new World(create(WelcomeSchema, { schemas: { types: [{ id: 1, name: types.transform }] } }));
  const poses = new WalkingPoses({
    tickRateHz: 30, maxSpeed: 3, cycleMetres: 0.979 * 40 / 30,
    maxGapTicks: 5, delayTicks: 2, include: () => true,
  });
  let next = 0, last;
  let gap = Infinity;
  for (let frame = 0; frame < fps * 7.1; frame++) {
    const now = (frame + phase) * 1000 / fps;
    while (next < messages.length && next * 1000 / 30 <= now) {
      const msg = messages[next];
      if (msg) poses.observe(world, world.apply(msg), next * 1000 / 30);
      next++;
    }
    const p = poses.sample(now)[0];
    if (last) gap = Math.min(gap, clearance(last, p, half));
    else assert.equal(p.x, -2);
    last = p;
  }
  assert.equal(last.x, 2);
  assert(last.z === 0 && Number.isFinite(gap));
  return gap;
}

const tracks = JSON.parse(readFileSync(0, "utf8"));
assert.deepEqual(tracks.map(([width]) => width), [40, 60, 70, 76, 79]);
let count = 0, minimum = Infinity;
for (const [width, positions] of tracks) {
  assert.equal(positions.length, 211);
  const max = Math.max(...positions.map((p) => p[1]));
  const turns = [positions.findIndex((p) => p[1] === max), positions.findLastIndex((p) => p[1] === max)];
  assert(turns[1] - turns[0] > 4);
  const all = positions.map(encode);
  for (let missing = 0; missing <= 4; missing++) {
    const messages = all.slice();
    for (const t of turns) messages.fill(undefined, t - Math.floor(missing / 2), t + Math.ceil(missing / 2));
    for (const fps of [20, 30, 60]) {
      for (let phase = 0; phase < 20; phase++) {
        const gap = walk(messages, width / 200, fps, phase / 20);
        assert(gap > 0, JSON.stringify({ width, missing, fps, phase, gap }));
        minimum = Math.min(minimum, gap);
        count++;
      }
    }
  }
}
console.log(`${count} SDK crossings clear, minimum gap ${(minimum * 100).toFixed(3)} cm`);
