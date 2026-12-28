// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// The page supplies all 512 root positions on every submitted frame.
// Draw the same skeleton segments at the same continuous phases in every mode.
import { SkinClip } from "@osage/sdk";
import { intervals, smallestUniform, tolerance, walk } from "./walk.mjs";

const actors = 512;
let render;
self.onmessage = async ({ data }) => {
  try {
    if (data.canvas) {
      const fixture = await walk(await asset("/walk.glb"));
      const t = performance.now();
      const packed = data.mode === "joints" ? null : new Uint8Array(await asset("/walk.clip"));
      const fetchMs = performance.now() - t;
      const setup = prepare(fixture, data, packed);
      setup.stats.fetchMs = Math.round(fetchMs * 10) / 10;
      render = setup.draw;
      self.postMessage(setup.stats);
    } else {
      const poseMs = render(data.snapshot, data.time);
      self.postMessage({ serial: data.serial, time: data.time, poseMs });
    }
  } catch (error) {
    self.postMessage({ error: String(error.stack ?? error) });
  }
};

async function asset(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Missing walk fixture");
  return response.arrayBuffer();
}

function prepare(rig, { canvas, mode, detail }, packed) {
  const ctx = canvas.getContext("2d");
  const limit = tolerance[detail ? "T4" : "T1"];
  const start = performance.now();
  const phases = Array.from({ length: actors }, (_, i) => ((i * 197) % actors) / actors);
  const output = phases.map(() => new Float32Array(rig.bones.length * 16));
  const players = mode === "joints" ? phases.map(rig.player) : null;
  let cache;
  if (packed?.length) {
    cache = SkinClip.decode(packed, rig.bones.length);
  } else if (!players) {
    const grid = rig.grid(intervals);
    cache = mode === "uniform" ? smallestUniform(rig, grid, limit) : SkinClip.bake(grid, rig.bounds, limit);
  }
  const stats = {
    actors, keys: cache?.keyCount, cacheBytes: cache?.byteLength,
    packedBytes: packed?.length, setupMs: Math.round((performance.now() - start) * 10) / 10,
  };

  // Parent-child links for the limbs, torso and head. Fingers and toes
  // are evaluated too, but are too small to resolve at this scale.
  const segments = [];
  for (const [j, bone] of rig.bones.entries()) {
    const p = rig.bones.indexOf(bone.parent);
    if (p < 0 || p === 0 || /index|middle|pinky|ring|thumb|leaf/.test(bone.name)) continue;
    segments.push(p, j);
  }
  let previous, elapsed = 0;
  function draw(snapshot, time) {
    if (snapshot.length !== actors * 2) throw new RangeError("incomplete population");
    const dt = previous === undefined ? 0 : (time - previous) / 1000;
    previous = time;
    elapsed += dt;
    const before = performance.now();
    for (let i = 0; i < actors; ++i) {
      if (players) output[i].set(players[i](dt));
      else cache.sample((phases[i] + elapsed / rig.duration) % 1 * cache.lastTick, output[i]);
    }
    const poseMs = performance.now() - before;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#263451";
    ctx.beginPath();
    for (let i = 0; i < actors; ++i) {
      const m = output[i], u = snapshot[2 * i], v = snapshot[2 * i + 1] + 10;
      for (let s = 0; s < segments.length; s++) {
        const joint = segments[s], k = joint * 16;
        const { x, y, z } = rig.rest[joint];
        const px = m[k] * x + m[k + 4] * y + m[k + 8] * z + m[k + 12];
        const py = m[k + 1] * x + m[k + 5] * y + m[k + 9] * z + m[k + 13];
        const pz = m[k + 2] * x + m[k + 6] * y + m[k + 10] * z + m[k + 14];
        const a = u + (0.6 * px + 0.8 * pz) * 10, b = v - py * 10;
        if (s & 1) ctx.lineTo(a, b);
        else ctx.moveTo(a, b);
      }
    }
    ctx.stroke();
    return poseMs;
  }
  return { stats, draw };
}
