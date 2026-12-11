// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// The iris found in pictures drawn here, whose iris is where it was put.

import { describe, expect, it } from "vitest";
import { type Circle, refineIris } from "../src/iris.ts";
import { random } from "../src/protocol.ts";

/** An eye: a dark iris with a darker pupil on a white that is not even, an upper lid over its top, a glint, and noise. */
function eye(truth: Circle, seed: number, noise: number): { data: Float32Array; width: number; height: number } {
  const width = 96;
  const height = 72;
  const data = new Float32Array(width * height);
  const chance = random(seed);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Sixteen points a pixel, so that the edge falls within pixels as a lens lets it.
      let sum = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          const px = x + (sx + 0.5) / 4;
          const py = y + (sy + 0.5) / 4;
          const d = Math.hypot(px - truth.x, py - truth.y);
          let value = 190 + 0.3 * (px - width / 2);
          if (d < truth.r) value = 70;
          if (d < truth.r * 0.4) value = 25;
          if (Math.hypot(px - truth.x - 0.3 * truth.r, py - truth.y + 0.3 * truth.r) < 1.5) value = 250;
          // The lid: skin above a line that cuts the top of the iris.
          if (py < truth.y - 0.55 * truth.r + 0.02 * (px - truth.x) ** 2 * 0.1) value = 140;
          sum += value;
        }
      }
      data[y * width + x] = sum / 16 + noise * (chance() + chance() + chance() - 1.5);
    }
  }
  return { data, width, height };
}

describe("the iris fitted in the picture", () => {
  it("is found to a fraction of a pixel from a guess a pixel or two off", () => {
    const misses: number[] = [];
    const chance = random(5);
    for (let i = 0; i < 40; i++) {
      const truth = { x: 44 + 8 * chance(), y: 34 + 5 * chance(), r: 11 + 5 * chance() };
      const guess = { x: truth.x + 4 * (chance() - 0.5), y: truth.y + 3 * (chance() - 0.5), r: truth.r * (0.85 + 0.3 * chance()) };
      const found = refineIris(eye(truth, i, 12), guess);
      misses.push(Math.hypot(found.x - truth.x, found.y - truth.y));
      expect(found.strength).toBeGreaterThan(40);
    }
    misses.sort((a, b) => a - b);
    // The middle one and the worst but two.
    expect(misses[20]).toBeLessThan(0.25);
    expect(misses[37]).toBeLessThan(0.4);
  });

  it("follows an iris moved by a quarter of a pixel", () => {
    const a = refineIris(eye({ x: 48, y: 36, r: 13 }, 1, 6), { x: 47, y: 37, r: 12 });
    const b = refineIris(eye({ x: 48.25, y: 36, r: 13 }, 1, 6), { x: 47, y: 37, r: 12 });
    expect(b.x - a.x).toBeGreaterThan(0.12);
    expect(b.x - a.x).toBeLessThan(0.38);
  });

  it("keeps the radius it is given when told the iris's size is known", () => {
    const truth = { x: 47.6, y: 35.3, r: 13 };
    const found = refineIris(eye(truth, 2, 12), { x: 46, y: 36.5, r: 13 }, { fixedRadius: true });
    expect(found.r).toBe(13);
    expect(Math.hypot(found.x - truth.x, found.y - truth.y)).toBeLessThan(0.3);
  });

  it("says so when there is no eye", () => {
    const flat = { data: new Float32Array(96 * 72).fill(128), width: 96, height: 72 };
    expect(refineIris(flat, { x: 48, y: 36, r: 12 }).strength).toBeLessThan(5);
  });
});
