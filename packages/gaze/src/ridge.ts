// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Ridge regression in closed form: the calibration of a player is one small
// linear solve, with no training framework on the client and nothing learnt
// from anyone else's data (research/14, "closed-form personalization").

/** A calibrated map from features to a point: `mean + weightsᵀ · (x − centre) / scale`. */
export interface RidgeModel {
  centre: number[];
  scale: number[];
  /** One row per feature, one column per output. */
  weights: number[][];
  mean: number[];
  lambda: number;
}

/** Solves `A · X = B` for a symmetric positive definite `A` (Cholesky), in place of nothing: returns X. */
function solve(a: Float64Array, b: Float64Array, n: number, outputs: number): Float64Array {
  const l = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = a[i * n + j];
      for (let k = 0; k < j; k++) sum -= l[i * n + k] * l[j * n + k];
      if (i === j) {
        if (!(sum > 0)) throw new Error("ridge: the system is not positive definite");
        l[i * n + i] = Math.sqrt(sum);
      } else {
        l[i * n + j] = sum / l[j * n + j];
      }
    }
  }
  const x = new Float64Array(n * outputs);
  for (let o = 0; o < outputs; o++) {
    // L · y = b
    for (let i = 0; i < n; i++) {
      let sum = b[i * outputs + o];
      for (let k = 0; k < i; k++) sum -= l[i * n + k] * x[k * outputs + o];
      x[i * outputs + o] = sum / l[i * n + i];
    }
    // Lᵀ · x = y
    for (let i = n - 1; i >= 0; i--) {
      let sum = x[i * outputs + o];
      for (let k = i + 1; k < n; k++) sum -= l[k * n + i] * x[k * outputs + o];
      x[i * outputs + o] = sum / l[i * n + i];
    }
  }
  return x;
}

/**
 * Fits `targets ≈ f(features)`. Features are centred and brought to unit
 * spread first, so one `lambda` weighs them alike; `lambda` is per sample, so
 * that more samples do not weaken it. Sums are kept in 64 bits.
 *
 * `floors` gives, for each feature, the least spread it is taken to have. A
 * feature that hardly moved in the samples is otherwise brought to unit
 * spread like the others, its jitter read as signal, and the fit answers
 * wildly the day it does move: with a floor it weighs next to nothing until
 * it has moved for good. It is `lambda` that holds it down then, and a
 * `lambda` of next to nothing holds nothing.
 */
export function fitRidge(features: number[][], targets: number[][], lambda: number, floors?: number[]): RidgeModel {
  const count = features.length;
  if (count === 0 || count !== targets.length) throw new Error("ridge: no samples, or as many targets as samples are needed");
  const n = features[0].length;
  const outputs = targets[0].length;

  const centre = new Array<number>(n).fill(0);
  const scale = new Array<number>(n).fill(0);
  const mean = new Array<number>(outputs).fill(0);
  for (const row of features) for (let i = 0; i < n; i++) centre[i] += row[i] / count;
  for (const row of targets) for (let o = 0; o < outputs; o++) mean[o] += row[o] / count;
  for (const row of features) for (let i = 0; i < n; i++) scale[i] += (row[i] - centre[i]) ** 2 / count;
  for (let i = 0; i < n; i++) {
    // A feature that never moved says nothing: its weight comes out as zero,
    // and a scale of one keeps the division harmless.
    scale[i] = scale[i] > 1e-18 ? Math.sqrt(scale[i]) : 1;
    if (floors && floors[i] > scale[i]) scale[i] = floors[i];
  }

  const gram = new Float64Array(n * n);
  const moment = new Float64Array(n * outputs);
  const z = new Float64Array(n);
  for (let s = 0; s < count; s++) {
    for (let i = 0; i < n; i++) z[i] = (features[s][i] - centre[i]) / scale[i];
    for (let i = 0; i < n; i++) {
      for (let j = 0; j <= i; j++) gram[i * n + j] += z[i] * z[j];
      for (let o = 0; o < outputs; o++) moment[i * outputs + o] += z[i] * (targets[s][o] - mean[o]);
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < i; j++) gram[j * n + i] = gram[i * n + j];
    // The floor keeps a feature that never moved, or two that say the same, solvable.
    gram[i * n + i] += Math.max(lambda, 1e-9) * count;
  }

  const solved = solve(gram, moment, n, outputs);
  const weights: number[][] = [];
  for (let i = 0; i < n; i++) weights.push(Array.from(solved.subarray(i * outputs, (i + 1) * outputs)));
  return { centre, scale, weights, mean, lambda };
}

export function predict(model: RidgeModel, features: number[]): number[] {
  const out = model.mean.slice();
  for (let i = 0; i < features.length; i++) {
    const z = (features[i] - model.centre[i]) / model.scale[i];
    for (let o = 0; o < out.length; o++) out[o] += model.weights[i][o] * z;
  }
  return out;
}

export const LAMBDAS = [1e-4, 1e-3, 1e-2, 1e-1, 1];

/**
 * Chooses `lambda` by leaving out one group at a time (a group is the samples
 * of one target): the value whose fits miss the left-out targets least. With
 * fewer than three groups there is nothing to leave out, and the middle value
 * is taken.
 */
export function fitRidgeChoosing(features: number[][], targets: number[][], groups: number[], lambdas: number[] = LAMBDAS, floors?: number[]): RidgeModel {
  const ids = [...new Set(groups)];
  if (ids.length < 3) return fitRidge(features, targets, lambdas[Math.floor(lambdas.length / 2)], floors);
  let best = lambdas[0];
  let least = Infinity;
  for (const lambda of lambdas) {
    let miss = 0;
    for (const id of ids) {
      const inX: number[][] = [];
      const inY: number[][] = [];
      const outX: number[][] = [];
      const outY: number[][] = [];
      for (let s = 0; s < groups.length; s++) {
        if (groups[s] === id) {
          outX.push(features[s]);
          outY.push(targets[s]);
        } else {
          inX.push(features[s]);
          inY.push(targets[s]);
        }
      }
      const model = fitRidge(inX, inY, lambda, floors);
      // Each group weighs the same, however many samples it holds.
      let group = 0;
      for (let s = 0; s < outX.length; s++) {
        const p = predict(model, outX[s]);
        for (let o = 0; o < p.length; o++) group += (p[o] - outY[s][o]) ** 2;
      }
      miss += group / outX.length;
    }
    if (miss < least) {
      least = miss;
      best = lambda;
    }
  }
  return fitRidge(features, targets, best, floors);
}

/**
 * Moves a model by a constant: the mean of what it misses on a few samples of
 * one known target. Most of what calibration gains is such an offset
 * (research/14, "a constant offset first").
 */
export function withOffset(model: RidgeModel, features: number[][], target: number[]): RidgeModel {
  if (features.length === 0) return model;
  const miss = target.map(() => 0);
  for (const row of features) {
    const p = predict(model, row);
    for (let o = 0; o < miss.length; o++) miss[o] += (target[o] - p[o]) / features.length;
  }
  return { ...model, mean: model.mean.map((m, o) => m + miss[o]) };
}
