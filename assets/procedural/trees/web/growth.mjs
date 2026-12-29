// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Each habit is grown in its own reference metres. The leader ends part
// way through the crown. The remaining height belongs to the branches.
const habits = {
  oak:    {height: 11, start: .21, branches: 15, leader: .56},
  birch:  {height: 13, start: .23, branches: 19, leader: .81},
  beech:  {height: 13.5, start: .18, branches: 22, leader: .77},
  fir:    {height: 14, start: .07, branches: 48, leader: .95},
  willow: {height: 9, start: .17, branches: 13, leader: .38},
};

export const growthLimits = Object.freeze({
  height: [2.2, 66], start: [.02, .72], branches: [3, 56],
  lift: [0, 1.2], droop: [0, 1], bend: [0, 1], twist: [0, 1.1],
});

export function defaultGrowth(species) {
  const {height, start, branches} = habits[species];
  return {height, start, branches, lift: .5, droop: .15, bend: .45, twist: .5};
}

// Growth is an explicit version change. Require a complete block so that
// loading a truncated library cannot silently change branch addresses.
export function growthProfile(input, limits = growthLimits) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !Object.hasOwn(limits, k)) ||
      !Number.isInteger(input.branches)) throw new RangeError('Invalid tree growth');
  const growth = {};
  for (const [k, [lo, hi]] of Object.entries(limits)) {
    const x = input[k];
    if (!Object.hasOwn(input, k) || !Number.isFinite(x) || x < lo || x > hi)
      throw new RangeError('Invalid tree growth ' + k);
    growth[k] = x;
  }
  return Object.freeze(growth);
}

// The two regular grids meet at the first primary. Space knots above
// it in whole multiples of the number of insertion intervals. No two
// levels accidentally snap to one knot, even in a short high crown.
export function growthPlan(species, {height, start, branches}) {
  const ref = habits[species];
  const scale = height / ref.height, first = height * start;
  const leader = Math.min(50, Math.max(2, first + ref.leader * (height - first)));
  const levels = species === 'fir' ? Math.max(2, Math.ceil(branches / 4)) : branches;
  const base = Math.max(2, Math.ceil(44 * first / leader));
  const stride = Math.max(1, Math.ceil((44 - base) / (levels - 1)));
  const last = base + (levels - 1) * stride;
  return {scale, leader, levels, base, stride, last, first, height};
}

export function knotFraction(plan, i) {
  const {first, leader, base, last} = plan;
  if (i <= base) return first / leader * (i / base);
  return first / leader + (1 - first / leader) * ((i - base) / (last - base));
}

// Convert reference metres to world metres. Keep the leader and all
// insertions fixed vertically. Fit only the portion above its tip.
// Every point belongs to one axis except the first, shared with a parent.
export function sizeSkeleton({scale, leader, height}, stem, axes) {
  let top = leader / scale;
  for (const a of axes) for (const p of a.points) top = Math.max(top, p.y);
  const cap = top * scale - leader;
  if (!(cap > 0)) throw new RangeError('Missing tree crown above leader');
  const stretch = (height - leader) / cap;
  function size(a, start) {
    for (let i = start; i < a.points.length; ++i) {
      const p = a.points[i].multiplyScalar(scale);
      if (p.y > leader) p.y = leader + (p.y - leader) * stretch;
    }
    for (let i = 0; i < a.radii.length; i++) a.radii[i] *= scale;
  }
  size(stem, 0);
  for (const a of axes) size(a, 1);
}
