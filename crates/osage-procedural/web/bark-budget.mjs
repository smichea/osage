// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {Matrix4, Sphere} from 'three';
import {budgetDetail} from './detail-budget.mjs';
import {stemRows} from './stem-surface.mjs';
import {surfaceView} from './surface-view.mjs';

/** Project upright bounds at cell load time, before a renderer or a
 * mesh exists. Supply the actual drawing buffer dimensions in pixels. */
export function barkView(camera, width, height) {
  if ((!camera?.isPerspectiveCamera && !camera?.isOrthographicCamera) || camera.isArrayCamera ||
      ![width, height].every(x => Number.isSafeInteger(x) && x > 0))
    throw new RangeError('Invalid bark view');
  camera.updateWorldMatrix(true, false);
  const viewport = {getCurrentViewport: target => target.set(0, 0, width, height)};
  const bounds = Array.from({length: 8}, () => new Sphere());
  const world = new Matrix4(), density = surfaceView(bounds, [1]);
  return (position, length, reach) => {
    if (!Array.isArray(position) || position.length !== 3 ||
        ![...position, length, reach].every(Number.isFinite) || length <= 0 || reach <= 0)
      throw new RangeError('Invalid stem bounds');
    // Cover a vertical cylinder in short slices. A single sphere for
    // a tall narrow stem would often intersect the near plane.
    const step = length / bounds.length;
    for (let i = 0; i < bounds.length; i++) {
      bounds[i].center.set(0, (i + .5) * step, 0);
      bounds[i].radius = Math.hypot(reach, .5 * step);
    }
    const pixels = density(viewport, camera, world.makeTranslation(...position));
    return pixels === Infinity ? Number.MAX_SAFE_INTEGER : pixels;
  };
}

// Each of colour, tangent normal and roughness uses four bytes per texel.
// A long rectangle keeps halving its height after the width reaches one.
function chain(width, rows) {
  let total = 0;
  for (;;) {
    total += 12 * width * rows;
    if (width === 1 && rows === 1) return total;
    width = Math.max(1, width >> 1);
    rows = Math.max(1, rows >> 1);
  }
}

/** Nominal texel bytes for both materials. Excludes driver alignment. */
export function barkCost(height, textureMip, size = 256) {
  if (!Number.isInteger(textureMip) || textureMip < 0 || textureMip > 3)
    throw new RangeError('Invalid bark mip');
  const rows = stemRows(size, height) >> textureMip, width = size >> textureMip;
  return {width, rows, baseBytes: 12 * width * (rows + width),
    bytes: chain(width, rows) + chain(width, width)};
}

// One turn in U. Branch V repeats once per metre. The stem and
// branches always use the same mip, so offer both as one allocation.
export function barkDetail(entry, size = 256) {
  const {id, height, circumference, pixelsPerMetre} = entry ?? {};
  if (typeof id !== 'string' || !id || !Number.isFinite(circumference) || circumference <= 0 ||
      !Number.isFinite(pixelsPerMetre) || pixelsPerMetre < 0)
    throw new RangeError('Invalid bark demand');
  const levels = [3, 2, 1, 0].map(key => {
    const {width, rows, bytes, baseBytes} = barkCost(height, key, size);
    const error = pixelsPerMetre * Math.max(Math.max(1, circumference) / width, height / rows);
    return {key, bytes, baseBytes, error, textureSize: Math.max(rows, width)};
  });
  return {id, levels};
}

/** Cold admission for one complete set of static trees. Each treeLevel
 * creates its own maps even when seeds coincide. */
export function budgetBark(entries, {maxBytes, maxTextureSize = 4096, size = 256} = {}) {
  if (!Array.isArray(entries) || maxTextureSize === 0 || ![256, 512, 1024].includes(size))
    throw new RangeError('Invalid bark budget');
  const requests = entries.map(entry => barkDetail(entry, size));
  const byId = new Map(requests.map(request => [request.id, request]));
  if (byId.size !== entries.length) throw new RangeError('Duplicate bark id');
  const plan = budgetDetail(requests, {maxBytes, maxTextureSize});
  const {ok, minimumBytes, minimumSize, bytes} = plan;
  let baseBytes = 0;
  const levels = plan.levels.map(({id, key}) => {
    baseBytes += byId.get(id).levels.find(level => level.key === key).baseBytes;
    return {id, textureMip: key};
  });
  return {ok, minimumBytes, minimumSize, bytes, baseBytes, levels};
}
