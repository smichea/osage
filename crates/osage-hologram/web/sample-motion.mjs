// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {Matrix4} from 'three';

// Bound the signed change in X/W or Y/W over the whole local cube.
// For each matrix, write X/W = q + (X - q W)/W, q = X(0)/W(0).
// The residual numerator is linear with no constant term. Subtract
// the two numerators before bounding to retain their correlation.
function change(out, a, b, size, axis, extent, nearA, nearB, deltaW) {
  const qa = a[axis+12]/a[15], qb = b[axis+12]/b[15];
  let residual = 0, delta = 0;
  for (let j = 0; j < 12; j += 4) {
    const ra = a[j+axis] - qa*a[j+3];
    residual += Math.abs(ra);
    delta += Math.abs(b[j+axis] - qb*b[j+3] - ra);
  }
  const centre = .5 * size * (qb - qa);
  const radius = .5 * size * extent * (delta + residual * deltaW / nearA) / nearB + 1e-6;
  out.low = centre - radius;
  out.high = centre + radius;
}

function displacement(x, y, from, to, width, height, extent) {
  const a = from.elements, b = to.elements;
  const nearA = a[15] - extent * (Math.abs(a[3]) + Math.abs(a[7]) + Math.abs(a[11]));
  const nearB = b[15] - extent * (Math.abs(b[3]) + Math.abs(b[7]) + Math.abs(b[11]));
  if (!(nearA >= 2 && nearB >= 2)) return false;
  const deltaW = Math.abs(b[15] - a[15]) + extent *
    (Math.abs(b[3]-a[3]) + Math.abs(b[7]-a[7]) + Math.abs(b[11]-a[11]));
  change(x, a, b, width, 0, extent, nearA, nearB, deltaW);
  change(y, a, b, height, 1, extent, nearA, nearB, deltaW);
  return true;
}

function inside(axis) {
  return axis.low >= axis.offset - axis.pad && axis.high <= axis.offset + axis.pad;
}

function smallStep(x, y) {
  return Math.max(-x.low, x.high, -y.low, y.high) <= .1;
}

function reserve(axis, fixed, steps) {
  // Predict only when building the list. A wrong prediction can cost
  // a rebuild, but is never evidence that the old list is still valid.
  const lo = fixed ? -.05 : Math.max(-.1, Math.min(0, steps * axis.low));
  const hi = fixed ? .05 : Math.min(.1, Math.max(0, steps * axis.high));
  axis.offset = (lo + hi) * .5;
  axis.pad = (hi - lo) * .5;
}

// One placement. The anchor belongs to the actual compacted buffer.
// The previous view is only used to choose the next guard interval.
export function sampleMotion(extent, fixed, phase) {
  const last = new Matrix4();
  const x = {offset:0, pad:0}, y = {offset:0, pad:0};
  function covers(anchor, current, width, height, overflow) {
    if (anchor.equals(current)) return true;
    if (!(overflow || x.pad || y.pad)) return false;
    if (!displacement(x, y, anchor, current, width, height, extent)) return false;
    // On overflow the full geometry is still in use. Only defer a
    // retry here, never draw the partially written index buffer.
    return overflow ? smallStep(x, y) : inside(x) && inside(y);
  }
  return {
    x, y,
    reuse(anchor, current, width, height, allowPadding, overflow) {
      if (anchor && covers(anchor, current, width, height, overflow)) {
        last.copy(current);
        return true;
      }
      if (anchor && allowPadding && displacement(x, y, last, current, width, height, extent) &&
          smallStep(x, y)) {
        // Stagger the first expiration across placements. An expired
        // list is always rebuilt immediately regardless of its phase.
        const steps = (x.pad || y.pad) ? 3.1 : phase + .1;
        reserve(x, fixed, steps);
        reserve(y, fixed, steps);
      } else {
        x.pad = y.pad = x.offset = y.offset = 0;
      }
      last.copy(current);
      return false;
    },
  };
}
