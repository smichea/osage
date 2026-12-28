// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

const count = n => Number.isSafeInteger(n) && n >= 0;
const name = s => typeof s === 'string' && s.length > 0;
const byId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

// A shared address denotes one allocation. All placements must agree on
// the representation layout. Their projected errors can differ per level.
function collect(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const {id, levels} = entry ?? {};
    if (!name(id) || !Array.isArray(levels) || !levels.length)
      throw new RangeError('Expected a resource id and detail levels');
    const group = groups.get(id);
    if (group && group.levels.length !== levels.length)
      throw new RangeError('Incompatible shared levels');
    const keys = new Set(), options = [];
    let last;
    for (let i = 0; i < levels.length; i++) {
      const {key, bytes, triangles = 0, textureSize = 0, error} = levels[i] ?? {};
      if ((!name(key) && !Number.isSafeInteger(key)) || keys.has(key) ||
          !count(bytes) || !count(triangles) || !count(textureSize) || !Number.isFinite(error) || error < 0 ||
          (last && (bytes <= last.bytes || triangles < last.triangles ||
            textureSize < last.textureSize || error > last.error)))
        throw new RangeError('Invalid or unordered detail levels');
      keys.add(key);
      last = {key, bytes, triangles, textureSize, error};
      if (group) {
        const shared = group.levels[i];
        if (key !== shared.key || bytes !== shared.bytes || triangles !== shared.triangles ||
            textureSize !== shared.textureSize) throw new RangeError('Incompatible shared allocation');
        shared.error = Math.max(shared.error, error);
      } else options.push(last);
    }
    if (group) group.instances++;
    else groups.set(id, {id, levels: options, instances: 1});
  }
  return groups.values();
}

/** One request per placement, one selected representation per resource.
 * List increasing resident bytes, nondecreasing triangle counts and
 * texture dimensions, and nonincreasing projected errors in pixels.
 * Keys belong to the generator. The caller budgets outstanding uploads
 * and fixed resources separately before admitting this whole set. */
export function budgetDetail(entries, {
  maxBytes, maxTriangles = Number.MAX_SAFE_INTEGER, maxTextureSize = 4096,
} = {}) {
  if (!Array.isArray(entries) || !count(maxBytes) || !count(maxTriangles) || !count(maxTextureSize))
    throw new RangeError('Invalid detail budget');
  let minimumBytes = 0, minimumTriangles = 0, minimumSize = 0;
  const choices = [], levels = [];
  for (const {id, levels: options, instances} of collect(entries)) {
    let source = options[0];
    const chosen = {id, key: source.key, bytes: source.bytes,
      triangles: source.triangles * instances, error: source.error};
    levels.push(chosen);
    minimumBytes += chosen.bytes;
    minimumTriangles += chosen.triangles;
    minimumSize = Math.max(minimumSize, source.textureSize);
    for (let i = 1; i < options.length && source.error > 1; i++) {
      const target = options[i];
      if (target.textureSize > maxTextureSize) break;
      // Jump directly over equal-error alternatives. Paying only part
      // of this increment would resolve no additional screen detail.
      if (target.error === source.error) continue;
      choices.push({chosen, source, target, bytes: target.bytes - source.bytes,
        triangles: (target.triangles - source.triangles) * instances});
      source = target;
    }
  }
  if (!count(minimumBytes) || !count(minimumTriangles)) throw new RangeError('Unsafe detail totals');
  const required = {minimumBytes, minimumTriangles, minimumSize};
  if (minimumBytes > maxBytes || minimumTriangles > maxTriangles || minimumSize > maxTextureSize)
    return {ok: false, ...required, bytes: 0, triangles: 0, levels: []};

  // To reach a given worst error, every step above it is compulsory.
  // If a step cannot fit, smaller steps on other resources may still fit.
  choices.sort((a, b) => b.source.error - a.source.error || a.bytes - b.bytes ||
    a.triangles - b.triangles || byId(a.chosen, b.chosen));
  let bytes = minimumBytes, triangles = minimumTriangles;
  for (const step of choices) {
    const {chosen, source, target} = step;
    if (chosen.key !== source.key || step.bytes > maxBytes - bytes ||
        step.triangles > maxTriangles - triangles) continue;
    bytes += step.bytes;
    triangles += step.triangles;
    chosen.key = target.key;
    chosen.bytes = target.bytes;
    chosen.triangles += step.triangles;
    chosen.error = target.error;
  }
  return {ok: true, ...required, bytes, triangles, levels: levels.sort(byId)};
}
