// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

/** Describe a complete Three.js lathe without building its buffers.
 * The profile uses (radius, height) in metres. Error measures only
 * the radial deviation of a sector from the circular cross-section. */
export function latheDetail(id, points, pixelsPerMetre, segments = [8, 16, 32, 64]) {
  // A bound that intersects the near plane asks for maximum detail.
  if (pixelsPerMetre === Infinity) pixelsPerMetre = Number.MAX_SAFE_INTEGER;
  if (typeof id !== 'string' || !id || !Array.isArray(points) || points.length < 2 ||
      !Number.isFinite(pixelsPerMetre) || pixelsPerMetre < 0 || !Array.isArray(segments) || !segments.length)
    throw new RangeError('Invalid lathe demand');
  let radius = 0;
  for (const p of points) {
    if (!p?.isVector2 || !Number.isFinite(p.x) || p.x < 0 || !Number.isFinite(p.y) ||
        !Number.isFinite(Math.fround(p.x)) || !Number.isFinite(Math.fround(p.y)))
      throw new RangeError('Expected a finite lathe profile');
    radius = Math.max(radius, p.x);
  }
  if (!radius) throw new RangeError('Empty lathe radius');
  const levels = [];
  let previous = 2;
  for (const key of segments) {
    if (!Number.isSafeInteger(key) || key <= previous) throw new RangeError('Invalid lathe sectors');
    previous = key;
    // r187 duplicates the UV seam and reserves index 65535 for primitive restart.
    const vertices = (key + 1) * points.length, indices = 6 * key * (points.length - 1);
    const bytes = 32 * vertices + (vertices > 65535 ? 4 : 2) * indices;
    // 1 - cos(pi/key) in a form that also resolves very fine sectors.
    const error = 2 * radius * Math.sin(Math.PI / (2 * key)) ** 2 * pixelsPerMetre;
    // LatheGeometry first fills ordinary JS arrays of coordinates and indices.
    if (3 * vertices > 0xffffffff || indices > 0xffffffff || !Number.isFinite(error))
      throw new RangeError('Lathe exceeds representable limits');
    levels.push({key, bytes, triangles: indices / 3, error});
  }
  return {id, levels};
}
