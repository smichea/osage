// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import { describe, expect, it } from "vitest";
import { SkinClip, type SkinBounds } from "../src/index.js";

const origin: SkinBounds = [0, 0, 0, 0, 0, 0];
const unit: SkinBounds = [-1, -1, -1, 1, 1, 1];

function matrix(translation: number) {
  return Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, translation, 0, 0, 1);
}

// Independent exhaustive oracle for short one-dimensional motion. There
// can be a valid longer segment after an invalid shorter one.
function shortest(values: number[], limit: number) {
  const end = values.length - 1;
  let best = values.length;
  for (let mask = 0; mask < 2 ** (end - 1); ++mask) {
    const keys = [0];
    for (let i = 1; i < end; i++) if ((mask >> (i - 1)) & 1) keys.push(i);
    keys.push(end);
    if (keys.length >= best) continue;
    if (values.every((v, t) => {
      const index = keys.findIndex((key) => key >= t);
      if (keys[index] === t) return true;
      const a = keys[index - 1], b = keys[index];
      const estimate = Math.fround(((b - t) * values[a] + (t - a) * values[b]) / (b - a));
      return Math.abs(v - estimate) <= limit;
    })) best = keys.length;
  }
  return best;
}

describe("shared visual skin clips", () => {
  it("matches the shortest valid subset and enforces the grid tolerance", () => {
    const dst = new Float32Array(16);
    for (let code = 0; code < 3 ** 6; ++code) {
      const values = Array.from({ length: 6 }, (_, i) => Math.floor(code / 3 ** i) % 3 - 1);
      const frames = values.map(matrix);
      for (const limit of [0, 0.5, 1]) {
        const clip = SkinClip.bake(frames, [origin], limit);
        expect(clip.keyCount).toBe(shortest(values, limit));
        for (const [t, value] of values.entries()) {
          clip.sample(t, dst);
          if (Math.abs(dst[12] - value) > limit) throw new Error("invalid shortcut");
        }
      }
    }
  });

  it("publishes the same sparse and uniform key blends as the CPU sampler", () => {
    const frames = [0, 1, 2, 1, 0, -1].map(matrix);
    for (const clip of [SkinClip.bake(frames, [origin], 0), SkinClip.uniform(frames)]) {
      const out = new Float32Array(5).fill(-1);
      const palette = new Float32Array(16);
      for (let t = 0; t <= clip.lastTick; t += 0.25) {
        clip.writeBlend(t, out, 1);
        const [, i, j, w] = out;
        const a = frames[clip.keyTick(i)][12], b = frames[clip.keyTick(j)][12];
        clip.sample(t, palette);
        expect(a + w * (b - a)).toBeCloseTo(palette[12], 6);
        expect([out[0], out[4]]).toEqual([-1, -1]);
      }
      const before = out.slice();
      for (const x of [-1, 0.5, NaN, 20]) {
        expect(() => clip.keyTick(x)).toThrow(RangeError);
        expect(() => clip.writeBlend(0, out, x)).toThrow(RangeError);
      }
      expect(() => clip.writeBlend(clip.lastTick + 1, out, 1)).toThrow(RangeError);
      expect(out).toEqual(before);
    }
  });

  it("accounts for distal points, including opposite corners and all axes", () => {
    const frames = [matrix(0), matrix(0), matrix(0)];
    frames[1][4] = -1;
    frames[1][0] = 2;
    frames[1][2] = 1;
    // At (1,-1,0) the middle column shear and scale reinforce one another.
    expect(SkinClip.bake(frames, [origin], 0).keyCount).toBe(2);
    expect(SkinClip.bake(frames, [unit], 2.2).keyCount).toBe(3);
    expect(SkinClip.bake(frames, [unit], 2.3).keyCount).toBe(2);
  });

  it("keeps a common phase across joints, wraps only when asked and owns its samples", () => {
    const frames = [0, 1, 2, 1, 0].map((x, i) => Float32Array.of(...matrix(i), ...matrix(x)));
    const clip = SkinClip.bake(frames, [unit, origin], 0);
    expect(clip.joints).toBe(2);
    expect(clip.lastTick).toBe(4);
    expect(clip.keyCount).toBe(3);
    expect(clip.byteLength).toBe(3 * (2 * 12 * 4 + 4));
    const dst = new Float32Array(33).fill(99);
    for (const source of frames) source.fill(NaN);
    for (const t of [4, 1.5, 0, 2, 3.25, 1, 2.75]) {
      clip.sample(t, dst);
      expect(dst).toEqual(Float32Array.of(...matrix(t), ...matrix(2 - Math.abs(2 - t)), 99));
    }
    const empty = SkinClip.bake([0, 5, 0].map(matrix), [null], 0);
    expect(empty.keyCount).toBe(2);
  });

  it("packs uniform times implicitly and preserves endpoints even across different magnitudes", () => {
    const frames = [1e30, 2, -4].map(matrix);
    for (const clip of [SkinClip.uniform(frames), SkinClip.bake(frames, [origin], 0)]) {
      const dst = new Float32Array(16);
      expect(clip.byteLength).toBe(3 * 12 * 4);
      frames.forEach((f, i) => {
        clip.sample(i, dst);
        expect(dst).toEqual(f);
      });
      clip.sample(1.5, dst);
      expect(dst).toEqual(matrix(-1));
    }
  });

  it("fails closed on invalid baking data and rejects invalid playback before writing", () => {
    const frames = [matrix(1), matrix(2)];
    const projective = matrix(3);
    projective[3] = 1;
    expect(() => SkinClip.uniform([])).toThrow();
    expect(() => SkinClip.uniform([frames[0], matrix(Infinity)])).toThrow();
    expect(() => SkinClip.uniform([frames[0], projective])).toThrow();
    expect(() => SkinClip.bake(frames, [], 0)).toThrow();
    expect(() => SkinClip.bake(frames, [unit, unit], 0)).toThrow();
    expect(() => SkinClip.bake(frames, [[1, 1, 1, 0, 0, 0]], 0)).toThrow();
    for (const bad of [Infinity, NaN, -1]) expect(() => SkinClip.bake(frames, [unit], bad)).toThrow();
    const clip = SkinClip.uniform(frames);
    const dst = new Float32Array(16).fill(8);
    for (const t of [NaN, -0.5, Infinity, 1.001]) expect(() => clip.sample(t, dst)).toThrow();
    expect(() => clip.sample(0, dst.subarray(0, 15))).toThrow();
    expect(dst.every((x) => x === 8)).toBe(true);
  });
});

describe("prepared skin cache", () => {
  it("reads either layout at an unaligned offset and owns its data", () => {
    const frames = [0, 0.25, 0.5, 0.25, 0].map(matrix);
    for (const clip of [SkinClip.uniform(frames), SkinClip.bake(frames, [unit], 0)]) {
      const encoded = clip.encode();
      expect(encoded.length).toBe(16 + clip.byteLength);
      const storage = new Uint8Array(encoded.length + 2).fill(255);
      storage.set(encoded, 1);
      const copy = SkinClip.decode(storage.subarray(1, -1), 1);
      storage.fill(0);
      expect(copy.encode()).toEqual(encoded);
      expect(copy.lastTick).toBe(clip.lastTick);
      const a = new Float32Array(16), b = new Float32Array(16);
      for (let t = 0; t <= clip.lastTick; t += 0.125) {
        clip.sample(t, a);
        copy.sample(t, b);
        expect(a).toEqual(b);
      }
    }
  });

  it("rejects mismatched sizes, bindings, versions, nonfinite data and non-increasing ticks", () => {
    const bytes = SkinClip.bake([0, 1, 2, 1, 0].map(matrix), [unit], 0).encode();
    expect(() => SkinClip.decode(bytes, 2)).toThrow();
    for (let end = 0; end < bytes.length; ++end) {
      expect(() => SkinClip.decode(bytes.subarray(0, end), 1)).toThrow();
    }
    expect(() => SkinClip.decode(Uint8Array.of(...bytes, 0), 1)).toThrow();
    for (const [offset, word] of [
      [0, 0], [4, 0], [8, 1], [8, 0xffffffff], [12, 2], [16, 1], [20, 0],
      [24, 2], [24, 1], [28, 0x7f800000], [bytes.length - 4, 0x7fc00000],
    ]) {
      const invalid = bytes.slice();
      new DataView(invalid.buffer).setUint32(offset, word, true);
      expect(() => SkinClip.decode(invalid, 1)).toThrow();
    }
  });
});
