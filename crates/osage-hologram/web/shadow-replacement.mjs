// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0


// One reserved layer per fixed shadow camera. All ordinary views,
// including reflections, must exclude that layer for the whole interval.
const shared = new WeakMap();
const occupied = new WeakSet();

/**
 * Keep the original caster and draw a private, local-space child in
 * colour passes. Requires one non-variance shadow pass and stable view
 * layers. The caller owns the source and transfers the child to release.
 * An incompatible activation leaves the full geometry in place.
 */
export function shadowReplacement(source, replacement, {view, shadowCamera, layer, release}) {
  const layers = shadowCamera.layers;
  const bit = 1 << layer;
  let saved, disposed = false;

  function restore() {
    if (saved === undefined) return;
    replacement.removeEventListener('removed', restore);
    const group = shared.get(layers);
    const additions = source.layers.mask & ~bit;
    source.layers.mask = additions ? saved | additions : saved;
    occupied.delete(source);
    saved = undefined;
    if (--group.users === 0) {
      if (!(group.original & bit)) {
        layers.disable(layer);
        // Layers.set(31) stores an unsigned number, unlike disable().
        if (layers.mask === (group.original | 0)) layers.mask = group.original;
      }
      shared.delete(layers);
    }
  }

  function withdraw() {
    if (saved === undefined) return;
    // Three detaches before notifying listeners. They can throw or
    // withdraw again, so finish the ownership change before the call.
    restore();
    replacement.removeFromParent();
  }

  function active(enable) {
    if (disposed) return false;
    // A previous removal listener can throw after detaching the child
    // but before restore runs. Show the source and decline this request.
    if (enable && saved !== undefined && replacement.parent !== source) {
      restore();
      return false;
    }
    if (!!enable === (saved !== undefined)) return true;
    const group = shared.get(layers);
    if (enable) {
      // r187 falls back to the view mask until a non-default shadow
      // layer is enabled. Do not silently change the other casters.
      const original = group ? group.original : layers.mask;
      if (!Number.isInteger(layer) || layer < 1 || layer > 31 ||
          (group && group.bit !== bit) || (view.layers.mask & bit) ||
          (!(original & ~1) && view.layers.mask !== original) ||
          !source.isMesh || !replacement.isMesh || !source.castShadow || replacement.castShadow ||
          source === replacement || replacement.parent || occupied.has(source) ||
          (source.layers.mask & bit) || !source.layers.test(layers)) return false;

      if (group) group.users++;
      else shared.set(layers, {original, bit, users: 1});
      occupied.add(source);
      saved = source.layers.mask;
      replacement.receiveShadow = true;
      replacement.renderOrder = source.renderOrder;
      replacement.layers.mask = saved;
      if (!(layers.mask & bit)) layers.enable(layer);
      source.layers.set(layer);
      // An installer can decline a batch after attaching its mesh.
      replacement.addEventListener('removed', restore);
      try {
        source.add(replacement);
      } catch (error) {
        withdraw();
        throw error;
      }
    } else {
      withdraw();
    }
    return !!enable === (saved !== undefined);
  }

  return {active, dispose() {
    if (disposed) return;
    disposed = true;
    try { withdraw(); } finally { release(); }
  }};
}
