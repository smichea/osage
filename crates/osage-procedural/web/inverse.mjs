// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

/** Intersection over union on known pixels. Both masks use 0 for background
 * and 1 for the subject. Only the reference may use 2 for unknown pixels.
 * An empty union supplies no evidence and returns null. */
export function overlap(reference, prediction) {
  if (!(reference instanceof Uint8Array) || !(prediction instanceof Uint8Array))
    throw new TypeError('Expected Uint8Array masks');
  if (reference.length !== prediction.length) throw new RangeError('Mask lengths differ');
  let intersection = 0, union = 0;
  for (let i = 0; i < reference.length; i++) {
    const a = reference[i], b = prediction[i];
    if (a > 2 || b > 1) throw new RangeError('Invalid mask label');
    if (a === 2) continue;
    intersection += a & b;
    union += a | b;
  }
  return union ? intersection / union : null;
}

/** Fit a finite catalogue without interpreting candidates. For each specimen,
 * render(candidate, yaw in radians, specimen index) synchronously predicts
 * one binary mask. The index lets a common model carry private choices for
 * each specimen. Keep inputs stable until the returned promise settles.
 *
 * Each view must contain observed subject pixels. A failed comparison rejects
 * the whole ranking. Every specimen gets equal weight regardless of view count.
 * Exact ties keep their original order. */
export async function rank(observations, candidates, render, {signal, onProgress} = {}) {
  signal?.throwIfAborted();
  if (!Array.isArray(observations) || !observations.length) throw new RangeError('Expected observations');
  if (!Array.isArray(candidates) || typeof render !== 'function')
    throw new TypeError('Expected a candidate array and a renderer');
  let viewsPerCandidate = 0;
  for (const {views} of observations) {
    if (!Array.isArray(views) || !views.length) throw new RangeError('Expected views for every specimen');
    for (const {yaw, mask} of views) {
      if (!Number.isFinite(yaw)) throw new RangeError('Expected a finite yaw');
      if (!(mask instanceof Uint8Array)) throw new TypeError('Expected a Uint8Array reference');
      let visible = false;
      for (let i = 0; i < mask.length; i++) {
        if (mask[i] > 2) throw new RangeError('Invalid mask label');
        if (mask[i] === 1) visible = true;
      }
      if (!visible) throw new RangeError('No subject observed in a view');
    }
    viewsPerCandidate += views.length;
  }

  const total = viewsPerCandidate * candidates.length;
  const interval = Math.max(1, Math.ceil(total / 100));
  const results = [];
  let done = 0, deadline = performance.now() + 8;
  onProgress?.(0);
  for (const candidate of candidates) {
    const scores = [];
    let sum = 0;
    for (const [index, {views}] of observations.entries()) {
      let subtotal = 0;
      for (const {yaw, mask} of views) {
        signal?.throwIfAborted();
        const prediction = render(candidate, yaw, index);
        signal?.throwIfAborted();
        const score = overlap(mask, prediction);
        if (score === null) throw new RangeError('No comparable pixels');
        subtotal += score;
        done++;
        if (done === total) continue;
        const pause = done % 256 === 0 || performance.now() >= deadline;
        if (pause || done % interval === 0) onProgress?.(done / total);
        if (pause) {
          signal?.throwIfAborted();
          await new Promise(resolve => setTimeout(resolve, 0));
          deadline = performance.now() + 8;
        }
      }
      const score = subtotal / views.length;
      scores.push(score);
      sum += score;
    }
    results.push({candidate, score: sum / scores.length, scores});
  }
  signal?.throwIfAborted();
  results.sort((a, b) => b.score - a.score);
  onProgress?.(1);
  signal?.throwIfAborted();
  return results;
}
