// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import { describe, expect, it } from "vitest";
import { random } from "../src/protocol.ts";
import { fitRidge, fitRidgeChoosing, predict, withOffset } from "../src/ridge.ts";

/** Samples of a known straight map from three features to two outputs. */
function straight(count: number, noise: number, seed = 7) {
  const next = random(seed);
  const x: number[][] = [];
  const y: number[][] = [];
  const groups: number[] = [];
  for (let s = 0; s < count; s++) {
    const f = [next() * 2 - 1, next() * 100, next() * 0.01];
    x.push(f);
    y.push([3 * f[0] - 0.5 * f[1] + 4000 * f[2] + 7 + (next() - 0.5) * noise, -2 * f[0] + 0.25 * f[1] - 1 + (next() - 0.5) * noise]);
    groups.push(s % 9);
  }
  return { x, y, groups };
}

describe("ridge regression in closed form", () => {
  it("finds a straight map again, whatever the features' scales", () => {
    const { x, y } = straight(60, 0);
    const model = fitRidge(x, y, 1e-9);
    const p = predict(model, [0.3, 40, 0.004]);
    expect(p[0]).toBeCloseTo(3 * 0.3 - 0.5 * 40 + 4000 * 0.004 + 7, 4);
    expect(p[1]).toBeCloseTo(-2 * 0.3 + 0.25 * 40 - 1, 4);
  });

  it("answers the mean when told to distrust the features entirely", () => {
    const { x, y } = straight(60, 0);
    const model = fitRidge(x, y, 1e9);
    const meanY = y.reduce((sum, row) => sum + row[0], 0) / y.length;
    expect(predict(model, [1, 100, 0.01])[0]).toBeCloseTo(meanY, 3);
  });

  it("is not thrown by a feature that never moves, nor by two that say the same", () => {
    const { x, y } = straight(40, 0);
    const padded = x.map((f) => [...f, 5, f[0]]);
    const model = fitRidge(padded, y, 1e-6);
    expect(model.weights[3]).toEqual([0, 0]);
    const p = predict(model, [0.3, 40, 0.004, 5, 0.3]);
    expect(p[0]).toBeCloseTo(3 * 0.3 - 0.5 * 40 + 4000 * 0.004 + 7, 2);
    // A model is kept as JSON: nothing in it may be lost on the way.
    expect(JSON.parse(JSON.stringify(model))).toEqual(model);
  });

  it("chooses a small lambda for clean samples and a larger one for a fit with more unknowns than targets", () => {
    const clean = straight(90, 0);
    expect(fitRidgeChoosing(clean.x, clean.y, clean.groups).lambda).toBeLessThanOrEqual(1e-3);

    // Nine targets, each seen ten times with a little noise, and twelve features, nine of which
    // say nothing of the target but differ from one target to the next: more unknowns than targets.
    const next = random(3);
    const x: number[][] = [];
    const y: number[][] = [];
    const groups: number[] = [];
    for (let g = 0; g < 9; g++) {
      const base = [g % 3, Math.floor(g / 3), next()];
      const chance = Array.from({ length: 9 }, () => next());
      for (let k = 0; k < 10; k++) {
        x.push([...base.map((v) => v + (next() - 0.5) * 0.2), ...chance.map((v) => v + (next() - 0.5) * 0.02)]);
        y.push([100 * base[0], 100 * base[1]]);
        groups.push(g);
      }
    }
    expect(fitRidgeChoosing(x, y, groups).lambda).toBeGreaterThan(1e-4);
  });

  it("moves a model by what it misses on one target", () => {
    const { x, y } = straight(60, 0);
    const model = fitRidge(x, y, 1e-9);
    // The same person on another day: on the one target looked at, everything lands 30 to the right and 12 too high.
    const moved = withOffset(model, [x[0]], [y[0][0] + 30, y[0][1] - 12]);
    const before = predict(model, x[5]);
    const after = predict(moved, x[5]);
    expect(after[0] - before[0]).toBeCloseTo(30, 6);
    expect(after[1] - before[1]).toBeCloseTo(-12, 6);
  });
});

describe("a ridge with a floor under a feature's spread", () => {
  // The second feature hardly moves in the samples, and says nothing: the outputs are the first feature and noise.
  const next = random(5);
  const x: number[][] = [];
  const y: number[][] = [];
  for (let s = 0; s < 40; s++) {
    const f = [next() * 2 - 1, 0.5 + (next() - 0.5) * 0.002];
    x.push(f);
    y.push([100 * f[0] + (next() - 0.5) * 40]);
  }
  const far = [0.2, 0.8];

  it("does not take the jitter of a feature that stayed for what the feature does", () => {
    // The floor works through the strictness: it is `lambda` that then weighs on a feature of little spread.
    const free = predict(fitRidge(x, y, 0.1), far)[0];
    const floored = predict(fitRidge(x, y, 0.1, [0, 0.03]), far)[0];
    expect(Math.abs(floored - 20)).toBeLessThan(10);
    expect(Math.abs(free - 20)).toBeGreaterThan(5 * Math.abs(floored - 20));
  });

  it("changes nothing for a feature that moved more than its floor", () => {
    expect(fitRidge(x, y, 1e-3, [0.1, 0])).toEqual(fitRidge(x, y, 1e-3));
    expect(fitRidgeChoosing(x, y, x.map((_, i) => i % 5), [1e-3, 1], [0.1, 0])).toEqual(fitRidgeChoosing(x, y, x.map((_, i) => i % 5), [1e-3, 1]));
  });
});
