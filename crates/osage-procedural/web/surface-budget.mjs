// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
const sizes = [64,128,256,512];

/** Nominal texel bytes down through the 1x1 mip, excluding driver padding. */
export function surfaceBytes(size, detailed = true, packed = false) {
  if (size===0) return 0;
  if (!sizes.includes(size)) throw new RangeError('Invalid surface size');
  return ((detailed ? 6 : 4) - (packed ? 2 : 0)) * ((4*size*size-1)/3);
}

/** Offer one static finish to a mixed detail budget. Supply the
 * projected width of one repeat in pixels (surfaceView). The selected
 * key is the side length for surfaceTile or surfacePlane. */
export function surfaceDetail(id, pixels, {detailed = true, packed = false} = {}) {
  if (typeof id !== 'string' || !id || pixels < 0 ||
      (!Number.isFinite(pixels) && pixels !== Infinity) ||
      typeof detailed !== 'boolean' || typeof packed !== 'boolean')
    throw new RangeError('Invalid surface demand');
  const demand = Math.min(pixels, Number.MAX_SAFE_INTEGER);
  return {id, levels: sizes.map(key => ({key, textureSize: key,
    bytes: surfaceBytes(key, detailed, packed), error: demand / key}))};
}

// Prefer visible bases, then bases just outside the view. Spend remaining
// space on visible detail and finally on idle refinements.
function compare(a,b) {
  return b.group-a.group || b.score-a.score ||
    (a.entry.id<b.entry.id ? -1 : a.entry.id>b.entry.id ? 1 : a.size-b.size);
}

// Only visible bases cross this boundary. They cost the same and need
// no overlap reserve. Confirm a reversal of the same two grants before
// discarding a base or a partially uploaded pair. Use raw widths to let
// cuts and a full octave of extra demand through without further delay.
function confirmBase(choices,edge,settled) {
  const i=edge.slots, win=choices[i-1], lose=choices[i];
  if (lose?.group!==4 || !win.entry.last || !lose.entry.last) {
    edge.kept=edge.waiting=undefined;
  } else if (!settled && win.entry===edge.kept && lose.entry===edge.waiting &&
      lose.entry.last>win.entry.last) {
    // The retention bonus can win back the slot even when the waiting
    // finish is still larger. Keep counting losses across such a recovery.
    return;
  } else if (!settled && lose.entry===edge.kept && win.entry===edge.waiting &&
      win.entry.last<2*lose.entry.last && edge.losses<2) {
    edge.losses++;
    choices[i-1]=lose;
    choices[i]=win;
  } else {
    edge.kept=win.entry;
    edge.waiting=lose.entry;
    edge.losses=0;
  }
}

/** Assign a prefix of each entry's levels. Always leave room to replace
 * the largest chain by its half-size chain. This also covers a promotion
 * since the old chain is exactly half the width of the replacement. */
export function budgetSurfaces(entries, maxBytes, maxSize, detailed, settled, protectBases=true, packed=false, edge) {
  const choices = [];
  for (const entry of entries) {
    // Keep an ordering beyond the resolution ceiling without letting
    // a single near-plane intersection outrank a whole missing octave.
    const demand = entry.pixels<=maxSize ? entry.pixels :
      maxSize*(1+.5*(1-maxSize/entry.pixels));
    const wanted = settled ? entry.ideal : entry.wanted;
    const limit = entry.failed || entry.retry ? Math.min(entry.size,wanted) : wanted;
    for (let size=64; size<=limit; size*=2) {
      const recent = protectBases && size===64 && entry.target>0 && !settled;
      const group = demand ? (size===64 ? 4 : 2) : (recent ? 3 : size===64 ? 1 : 0);
      // The previous plan is independent of worker completion order.
      const retain = !settled && entry.target>=size ? 1.125 : 1;
      const score = (demand || (protectBases?1/(1+entry.idle):1))*retain/size;
      choices.push({entry, size, group, score});
    }
    entry.target = 0;
    entry.rank = Infinity;
  }
  choices.sort(compare);
  if (edge) confirmBase(choices,edge,settled);
  let cost = 0, reserve = 0;
  for (let i=0; i<choices.length; i++) {
    const {entry,size} = choices[i];
    const previous = size===64 ? 0 : size/2;
    if (entry.target!==previous) continue;
    const old = surfaceBytes(previous,detailed,packed);
    const next = cost + surfaceBytes(size,detailed,packed) - old;
    const headroom = Math.max(reserve,old);
    if (next+headroom>maxBytes) continue;
    cost = next;
    reserve = headroom;
    entry.target = size;
    if (entry.size===previous) entry.rank = i;
  }
}
