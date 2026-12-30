// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Each refinement owns one layer containing all three views. Keep the
// last requests separate from the warm layers so revisiting a stand
// doesn't cause needless uploads or draw a previous owner's crown.
export function forestDetail(count, capacity, write) {
  if (!Number.isInteger(count) || count < 1 || !Number.isInteger(capacity) ||
      capacity < 1 || capacity > Math.min(count,256) || typeof write !== 'function')
    throw new RangeError('Bad projection cache');
  const slots = new Int32Array(count).fill(-1);
  const warm = new Map();
  let previous = new Set();

  function select(visible, active, {projected, focus=-1, limit=32}) {
    if (projected?.length !== count || !Number.isInteger(limit) || limit < 1)
      throw new RangeError('Bad projection demand');
    const requests = [];
    for (const i of visible) {
      if (active.has(i) && (active.get(i).coverage ?? 1) === 1) continue;
      const span = projected[i];
      if (!Number.isFinite(span) || span < 0) throw new RangeError('Bad projected span');
      const score = i === focus ? Infinity : span * (previous.has(i) ? 1.125 : 1);
      // A 32-pixel base has a one-texel guard on each side.
      if (score > 30) requests.push({i,score});
    }
    requests.sort((a,b)=>b.score-a.score || a.i-b.i);
    const wanted = new Set(requests.slice(0,capacity).map(r=>r.i));
    slots.fill(-1);
    // Protect every hit before reusing a layer, even a lower-ranked hit.
    for (const i of wanted) if (warm.has(i)) {
      const layer = warm.get(i);
      warm.delete(i);
      warm.set(i,layer);
      slots[i] = layer;
    }
    let writes = 0, pending = 0;
    for (const i of wanted) {
      if (slots[i] >= 0) continue;
      if (writes === limit) { pending++; continue; }
      let layer = warm.size;
      if (layer === capacity) {
        const oldest = warm.keys().next().value;
        layer = warm.get(oldest);
        warm.delete(oldest);
      }
      write(i,layer);
      warm.set(i,layer);
      slots[i] = layer;
      writes++;
    }
    previous = wanted;
    return {writes,pending,refined:wanted.size-pending};
  }
  return {slots,select};
}
