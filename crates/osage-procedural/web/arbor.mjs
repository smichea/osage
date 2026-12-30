// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {
  BufferAttribute, BufferGeometry, Color, DataTexture, DoubleSide, InstancedMesh,
  LinearFilter, LinearMipmapLinearFilter, LOD, Matrix4, MeshStandardMaterial, RepeatWrapping,
  SRGBColorSpace, Vector3,
} from 'three';
import {branchRings} from './branch-rings.mjs';

// Domain-separated visual choices. Keep slot paths as identities, since
// this 32-bit mixer can collide. No dependence on global random state.
export function derive(seed, slot) {
  let x = seed ^ Math.imul(slot + 1, 0x9e3779b9);
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
}

export function choices(seed) {
  let n = 0;
  return (lo = 0, hi = 1) => lo + (hi - lo) * (derive(seed, n++) / 4294967296);
}

// Author the full set of anchors once. Every support is a real knot on
// its parent curve. A generator may prune at a path before building a mesh.
export function axis(parent, knot, slot, seed, points, radii, count = 0) {
  if (parent) {
    points[0] = parent.points[knot];
    seed = derive(parent.seed, slot);
  }
  return {seed, path: parent ? parent.path + '/' + slot : '', knot, points, radii, count};
}

export function material(tile, strength) {
  function texture(pixels, colour = false) {
    const map = new DataTexture(pixels, tile.width ?? tile.size, tile.height ?? tile.size);
    map.wrapS = map.wrapT = RepeatWrapping;
    map.magFilter = LinearFilter;
    map.minFilter = LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    if (colour) map.colorSpace = SRGBColorSpace;
    map.needsUpdate = true;
    return map;
  }
  const m = new MeshStandardMaterial({
    vertexColors: true, roughness: 1, map: texture(tile.color, true),
    normalMap: texture(tile.normal), roughnessMap: texture(tile.roughness),
  });
  m.normalScale.setScalar(strength);
  return m;
}

function sidesOf(a, detail) {
  return a.radii[0] > .065 ? (detail ? 12 : 7) : a.radii[0] > .018 ? (detail ? 7 : 4) : (detail ? 4 : 3);
}

// Variable-radius, parallel-transported rings. At each join the two
// tubes overlap. The unique stem chart has its seam on the back (-Z).
export function sweep(axes, detail, tint, chartHeight = 0) {
  return sweepRings(axes,detail,tint,chartHeight);
}

function sweepRings(axes, detail, tint, chartHeight, rings) {
  const sides = a => chartHeight ? (detail ? 48 : 16) : sidesOf(a, detail);
  let vertices = 0, triangles = 0;
  for (const [k,a] of axes.entries()) {
    const count = rings ? rings[k].length : a.points.length;
    vertices += (sides(a) + 1) * count;
    triangles += 2 * sides(a) * (count - 1);
  }
  const positions = new Float32Array(3 * vertices), normals = new Float32Array(3 * vertices);
  const colors = new Float32Array(3 * vertices), uvs = new Float32Array(2 * vertices);
  const indices = vertices > 65535 ? new Uint32Array(3 * triangles) : new Uint16Array(3 * triangles);
  const x = new Vector3(), z = new Vector3(), tangent = new Vector3(), out = new Vector3();
  const point = new Vector3(), colour = new Color();
  let v = 0, k = 0;
  for (const [index,a] of axes.entries()) {
    const rows = rings?.[index];
    let row = 0;
    const n = sides(a), end = a.points.length - 1;
    const random = choices(derive(a.seed, 0x776f6f64));
    const offset = random(), phase = random(0, 6.28);
    let distance = 0;
    z.set(0, 0, 1);
    for (let i = 0; i <= end; i++) {
      const centre = a.points[i], r = a.radii[i];
      if (i) distance += centre.distanceTo(a.points[i - 1]);
      const prev = Math.max(0, i - 1), next = Math.min(end, i + 1);
      tangent.subVectors(a.points[next], a.points[prev]);
      const slope = (a.radii[prev] - a.radii[next]) / Math.max(1e-6, tangent.length());
      tangent.normalize();
      if (chartHeight) {
        x.set(1, 0, 0);
        z.set(0, 0, 1);
      } else {
        if (Math.abs(tangent.dot(z)) > .999) z.set(1, 0, 0);
        x.crossVectors(tangent, z).normalize();
        z.crossVectors(x, tangent).normalize();
      }
      // Transport through skipped knots to keep the surviving frames
      // identical. No vertices, indices or tints for a discarded ring.
      if (rows && rows[row] !== i) continue;
      row++;
      tint(colour, a, i);
      for (let j = 0; j <= n; j++, v++) {
        const u = j / n, angle = ((j % n) / n - .5) * 2 * Math.PI;
        out.copy(z).multiplyScalar(Math.cos(angle)).addScaledVector(x, Math.sin(angle));
        const relief = chartHeight ? (.025 + .17 * Math.exp(-centre.y * 2.8)) *
          (Math.sin(7 * angle + phase + centre.y * .38) + .36 * Math.sin(13 * angle + phase)) : 0;
        point.copy(centre).addScaledVector(out, r * (1 + relief)).toArray(positions, 3 * v);
        const along = chartHeight ? (slope - out.dot(tangent)) / Math.max(.1, tangent.y) : slope;
        if (chartHeight) out.y += along;
        else out.addScaledVector(tangent, along);
        out.normalize().toArray(normals, 3 * v);
        colour.toArray(colors, 3 * v);
        uvs[2 * v] = chartHeight ? u : u + offset;
        uvs[2 * v + 1] = chartHeight ? centre.y / chartHeight : distance + offset;
        if (i && j) {
          const left = v - n - 2;
          indices[k++] = left; indices[k++] = left + 1; indices[k++] = v;
          indices[k++] = left; indices[k++] = v; indices[k++] = v - 1;
        }
      }
    }
  }
  const geometry = new BufferGeometry();
  for (const [name, data, size] of [['position', positions, 3], ['normal', normals, 3],
    ['color', colors, 3], ['uv', uvs, 2]]) geometry.setAttribute(name, new BufferAttribute(data, size));
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.computeBoundingBox();
  return geometry;
}

const leafStride = detail => detail ? 1 : 3;

// Count before allocating. The chosen addresses at the cheaper detail
// are a subset of the full set. Scaling a proxy never moves its insertion.
export function foliage(shoots, blade, detail, pose, limit = 180000) {
  const stride = leafStride(detail);
  let count = 0;
  for (const a of shoots) count += Math.ceil(a.count / stride);
  if (!Number.isSafeInteger(count) || count < 1 || count > limit) throw new RangeError('Foliage budget exceeded');
  return placeBlades(shoots, blade, detail, pose, count);
}

// The optional selection is in source order. Skip discarded slots before
// evaluating their random choices, pose or tint.
function placeBlades(shoots, blade, detail, pose, total, selected) {
  const stride = leafStride(detail), count = selected?.length ?? total;
  const scale = selected && new Vector3().setScalar(Math.sqrt(total / count));
  const material = new MeshStandardMaterial({vertexColors: true, side: DoubleSide, roughness: .82});
  const result = new InstancedMesh(blade, material, count);
  const matrix = new Matrix4(), color = new Color(), start = new Vector3(), direction = new Vector3();
  let index = 0, slot = 0;
  for (const a of shoots) {
    const steps = a.points.length - 1;
    for (let j = 0; j < a.count; j += stride, slot++) {
      if (selected && selected[index] !== slot) continue;
      const seed = derive(derive(a.seed, 0x4c454146), j);
      const random = choices(seed);
      const t = a.begin + (1 - a.begin) * (j + random(.1, .9)) / a.count;
      const s = t * steps, knot = Math.min(steps - 1, Math.floor(s));
      start.lerpVectors(a.points[knot], a.points[knot + 1], s - knot);
      direction.subVectors(a.points[knot + 1], a.points[knot]).normalize();
      pose(matrix, color, start, direction, random, j, a);
      if (!detail) matrix.scale(proxy);
      result.setMatrixAt(index, matrix);
      if (scale) {
        // Match the Float32 rounding of the light instance before the
        // second scale, just as selectedBlades does for resident levels.
        result.getMatrixAt(index, matrix);
        result.setMatrixAt(index, matrix.scale(scale));
      }
      result.setColorAt(index++, color);
    }
  }
  result.name = 'foliage';
  result.castShadow = result.receiveShadow = true;
  result.computeBoundingBox();
  result.computeBoundingSphere();
  return result;
}

const proxy = new Vector3(1.7, 1.53, 1);

// Each axis occupies one contiguous range of the sweep index buffer.
// The path is its identity. Seeds are for ranking, and can collide.
function supports(axes, detail, limit) {
  const paths = new Map(), leaves = [];
  let offset = 0;
  for (const axis of axes) {
    const {path, radii, points, count} = axis;
    if (!path || !path.startsWith('/') || paths.has(path) || points.length < 2 || radii.length !== points.length
        || !Number.isSafeInteger(count) || count < 0 || !radii.every(r => Number.isFinite(r) && r >= 0))
      throw new RangeError('Invalid or duplicate axis');
    const parent = path.slice(0, path.lastIndexOf('/'));
    const end = offset + 6 * sidesOf(axis, detail) * (points.length - 1);
    paths.set(path, {parent, start: offset, end, radius: radii.reduce((r, x) => Math.max(r, x), 0)});
    offset = end;
    const seed = derive(axis.seed, 0x4c4f4421);
    for (let slot = 0; slot < count; slot += leafStride(detail)) {
      if (leaves.length >= limit) throw new RangeError('Too many leaf slots');
      leaves.push({path, slot, rank: derive(seed, slot)});
    }
  }
  for (const {parent} of paths.values()) {
    if (parent && !paths.has(parent)) throw new RangeError('Missing parent axis');
  }
  if (!leaves.length) throw new RangeError('Missing leaf slots');
  const order = Array.from(leaves.keys()).sort((i, j) => {
    const a = leaves[i], b = leaves[j];
    return a.rank - b.rank || (a.path < b.path ? -1 : a.path > b.path ? 1 : a.slot - b.slot);
  });
  return {paths, leaves, order, indexCount: offset};
}

// Only the index stream changes. All retained rings, including the seam,
// use exactly the same vertices, normals, tints and bark coordinates.
function supportedWood(branches, paths, kept) {
  const mesh = branches.clone(false), original = mesh.geometry;
  const indices = original.index.array;
  let count = 0;
  for (const path of kept) {
    const {start, end} = paths.get(path);
    count += end - start;
  }
  if (count === indices.length) return mesh;
  const reduced = new indices.constructor(count);
  let next = 0;
  for (const [path, {start, end}] of paths) {
    if (!kept.has(path)) continue;
    reduced.set(indices.subarray(start, end), next);
    next += end - start;
  }
  mesh.geometry = new BufferGeometry();
  for (const [name, attr] of Object.entries(original.attributes)) mesh.geometry.setAttribute(name, attr);
  mesh.geometry.setIndex(new BufferAttribute(reduced, 1));
  return mesh;
}

// For each winning slot spend its original triangles on blades from
// that same shoot. Prefix rounding also works for odd triangle counts.
// As the prefix grows, no shoot can lose slots. Never add a new support
// to make up for a shoot that ran out of blades.
function bladeSlots({order, leaves}, winners, original, reduced) {
  if (original === reduced) return order.slice(0, winners).sort((a, b) => a - b);
  const quota = new Map(), selected = [];
  let spent = 0;
  for (let k = 0; k < winners; k++) {
    const {path} = leaves[order[k]];
    const next = Math.floor((k + 1) * original / reduced);
    quota.set(path, (quota.get(path) ?? 0) + next - spent);
    spent = next;
  }
  for (const i of order) {
    const {path} = leaves[i], left = quota.get(path);
    if (left) {
      selected.push(i);
      quota.set(path, left - 1);
    }
  }
  return selected.sort((a, b) => a - b);
}

function arborPlan(axes, base, bands, distantBlade) {
  const {detail} = base.userData;
  const [stem, branches, crown] = ['trunk', 'branches', 'foliage'].map(n => base.children.find(m => m.name === n));
  if (![0, 1].includes(detail) || !stem?.isMesh || !branches?.geometry.index || !crown?.isInstancedMesh
      || !crown.instanceColor || base.parent || !Array.isArray(bands) || !bands.length)
    throw new TypeError('Expected an assembled tree and distance levels');
  const plan = planLevels(axes, detail, bands, crown.geometry, distantBlade, crown.count);
  if (plan.indexCount !== branches.geometry.index.count || plan.leaves.length !== crown.count)
    throw new RangeError('Geometry does not match the axis layout');
  return {...plan, stem, branches, crown};
}

function planLevels(axes, detail, bands, source, distantBlade, limit) {
  let previous = {distance: 0, share: 1, minRadius: 0};
  for (const band of bands) {
    const {distance, share, minRadius} = band;
    if (![distance, share, minRadius].every(Number.isFinite) || distance <= previous.distance
        || share <= 0 || share > previous.share || minRadius < previous.minRadius)
      throw new RangeError('Expected nested distance levels');
    previous = band;
  }
  const blade = distantBlade ?? source;
  const original = source.index?.count, reduced = blade.index?.count;
  if (!original || original % 3 || !reduced || reduced % 3 || reduced > original)
    throw new RangeError('Expected an indexed blade within the source triangle budget');
  if (distantBlade) {
    const {position, normal, uv, color} = blade.attributes ?? {};
    if (!blade.isBufferGeometry || blade.index.itemSize !== 1 || !position?.count || position.itemSize !== 3
        || normal?.itemSize !== 3 || color?.itemSize !== 3 || uv?.itemSize !== 2
        || [normal, color, uv].some(a => a.count !== position.count))
      throw new RangeError('Incomplete distant blade attributes');
    for (let i = 0; i < reduced; i++) {
      const vertex = blade.index.getX(i);
      if (!Number.isInteger(vertex) || vertex < 0 || vertex >= position.count)
        throw new RangeError('Invalid distant blade index');
    }
  }
  const layout = supports(axes, detail, limit);
  const {paths, leaves} = layout;
  const levels = bands.map(({distance, share, minRadius}) => {
    const kept = new Set();
    function retain(path) {
      while (path && !kept.has(path)) {
        kept.add(path);
        path = paths.get(path).parent;
      }
    }
    for (const [path, axis] of paths) if (!axis.parent || axis.radius >= minRadius) retain(path);
    const selected = bladeSlots(layout, Math.ceil(share * leaves.length), original, reduced);
    for (const i of selected) retain(leaves[i].path);
    return {distance, share, minRadius, kept, selected};
  });
  return {blade, paths, leaves, levels, indexCount: layout.indexCount};
}

function reduction({share, minRadius}, distantBlade) {
  const value = {share, minRadius};
  if (distantBlade) value.bladeTriangles = distantBlade.index.count / 3;
  return value;
}

/** Generate one independent level from a skeleton. The limit applies
 * to the source slots considered during ranking. The pose and tint
 * callbacks must use the supplied addresses, never invocation order. */
export function arborLevel(axes, {band, blade, distantBlade, pose, tint, detail = 0, limit = 180000, woodError = 0}) {
  if (![0, 1].includes(detail) || !Number.isSafeInteger(limit) || limit < 1)
    throw new RangeError('Invalid source detail or slot limit');
  const plan = planLevels(axes, detail, [band], blade, distantBlade, limit);
  const {kept, selected} = plan.levels[0];
  const supports = axes.filter(a => kept.has(a.path));
  const rows = woodError === 0 ? undefined : branchRings(supports,woodError);
  return {
    wood: sweepRings(supports, detail, tint, 0, rows),
    crown: placeBlades(axes, plan.blade, detail, pose, plan.leaves.length, selected),
    reduction: reduction(band, distantBlade), selected,
  };
}

function selectedBlades(crown, blade, selected) {
  const count = selected.length;
  const scale = new Vector3().setScalar(Math.sqrt(crown.count / count));
  const matrix = new Matrix4(), colour = new Color();
  const blades = new InstancedMesh(blade, crown.material, count);
  blades.name = crown.name;
  blades.castShadow = crown.castShadow;
  blades.receiveShadow = crown.receiveShadow;
  // Scale in the blade's local frame. Its origin lies on the original shoot.
  for (const [index, i] of selected.entries()) {
    crown.getMatrixAt(i, matrix);
    crown.getColorAt(i, colour);
    blades.setMatrixAt(index, matrix.scale(scale));
    blades.setColorAt(index, colour);
  }
  blades.computeBoundingBox();
  blades.computeBoundingSphere();
  return blades;
}

// A layer builder receives the source blade ordinals in draw order
// (undefined means identity). Return one or more {mesh, counts} batches.
// For transitions, remap each input prefix count into the output order.
// This keeps additional organs on exactly the same retiring subtrees.
export function attachCrown(group, mesh, order, layers) {
  if (!layers) group.add(mesh);
  else for (const part of layers(mesh, order)) group.add(part.mesh);
}

/** Build nested levels from a fresh group made with sweep and foliage in
 * the same axis order. Distances and minimum retained radii are in metres.
 * A cheaper distant blade must use the same insertion, axes and projected
 * area. Provide indexed triangles, normals, UVs and vertex colours for GLB.
 * The share budgets triangles relative to the original instanced blades.
 * The owner must dispose shared geometry and materials together. */
export function arborLOD(axes, base, bands, distantBlade, layers) {
  const {stem, branches, crown, blade, paths, levels} = arborPlan(axes, base, bands, distantBlade);
  const lod = new LOD();
  lod.addLevel(base, 0);
  for (const level of levels) {
    const {distance, kept, selected} = level;
    const blades = selectedBlades(crown, blade, selected);
    const group = base.clone(false);
    group.add(stem.clone(false), supportedWood(branches, paths, kept));
    attachCrown(group, blades, selected, layers);
    group.userData.reduction = reduction(level, distantBlade);
    group.visible = false;
    lod.addLevel(group, distance, .1);
  }
  if (layers) {
    base.remove(crown);
    attachCrown(base, crown, undefined, layers);
  }
  return lod;
}

// Even levels emit low ranks first, odd levels high ranks first. At a
// cut, the two prefixes partition the ranks even if a shoot lost leaves.
function rankAt(axis, level, steps) {
  return level % 2 ? steps - 1 - axis.rank : axis.rank;
}

function bladePrefixes(plan, level, selected, steps) {
  const {paths, leaves, crown, blade} = plan;
  const counts = new Uint32Array(steps + 1);
  const rank = i => rankAt(paths.get(leaves[i].path), level, steps);
  for (const i of selected) counts[rank(i) + 1]++;
  for (let k = 1; k <= steps; k++) counts[k] += counts[k - 1];
  const cursor = counts.slice(), order = new Uint32Array(selected.length);
  for (const i of selected) order[cursor[rank(i)]++] = i;
  const mesh = selectedBlades(crown, level ? blade : crown.geometry, order);
  return {mesh, counts, order};
}

// Count down to the phase where a tube disappears. Keep every ring
// intact. Ascending distance shortens a single draw from its far end.
function woodPrefixes({branches, paths, levels}, steps) {
  const total = steps * levels.length;
  const counts = new Uint32Array(total + 1);
  for (const axis of paths.values()) {
    const {last, start, end} = axis;
    axis.until = last === levels.length ? total : last * steps + steps - 1 - rankAt(axis, last, steps);
    counts[axis.until] += end - start;
  }
  for (let k = total; k > 0; k--) counts[k - 1] += counts[k];
  // Buckets are stored from longest lived to shortest lived. The next
  // bucket's cumulative count is the offset of this bucket.
  const cursor = new Uint32Array(counts.length);
  cursor.set(counts.subarray(1));
  const source = branches.geometry.index.array;
  const indices = new source.constructor(source.length);
  for (const {start, end, until} of paths.values()) {
    indices.set(source.subarray(start, end), cursor[until]);
    cursor[until] += end - start;
  }
  const mesh = branches.clone(false);
  mesh.geometry = new BufferGeometry();
  for (const [name, attr] of Object.entries(branches.geometry.attributes)) mesh.geometry.setAttribute(name, attr);
  mesh.geometry.setIndex(new BufferAttribute(indices, 1));
  return {mesh, counts};
}

// Keep the build-time maps and the original arrays out of this closure.
function transitionView(group, wood, crowns, distances, steps) {
  const eye = new Vector3(), anchor = new Vector3();
  let current = -1;
  function setDistance(metres) {
    if (!Number.isFinite(metres) || metres < 0) throw new RangeError('Invalid tree distance');
    let level = 0;
    while (level < distances.length && metres >= distances[level]) level++;
    let part = 0;
    if (level < distances.length) {
      const end = distances[level], start = Math.max(end * .9, distances[level - 1] ?? 0);
      if (metres > start) part = Math.round(steps * ((metres - start) / (end - start)));
    }
    const phase = level * steps + part;
    if (current === phase) return phase;
    wood.mesh.geometry.setDrawRange(0, wood.counts[phase]);
    for (const {mesh, counts, band} of crowns) {
      mesh.count = band === level ? counts[steps - part] : band === level + 1 ? counts[part] : 0;
      mesh.visible = mesh.count > 0;
    }
    current = phase;
    return phase;
  }
  function update(camera) {
    if (!Number.isFinite(camera.zoom) || camera.zoom <= 0) throw new RangeError('Invalid camera zoom');
    return setDistance(camera.getWorldPosition(eye).distanceTo(group.getWorldPosition(anchor)) / camera.zoom);
  }
  // During one synchronous loading frame, let Three visit even the
  // zero-count instance arrays. Indexed draws skip those empty batches.
  function prepare(render) {
    const dormant = [];
    try {
      for (const {mesh} of crowns) {
        if (mesh.count) continue;
        dormant.push({mesh, visible: mesh.visible, culled: mesh.frustumCulled});
        mesh.visible = true;
        mesh.frustumCulled = false;
      }
      return render();
    } finally {
      for (const {mesh, visible, culled} of dormant) {
        mesh.visible = visible;
        mesh.frustumCulled = culled;
      }
    }
  }
  setDistance(0);
  return {group, setDistance, update, prepare};
}

/** Prepare an opaque view with staggered distance changes. As for arborLOD,
 * pass a freshly assembled tree. Add the returned group to the scene and
 * call update(camera) before rendering. Optionally wrap the first
 * synchronous render in prepare(render). Export static levels via arborLOD.
 * The view and its source share vertex attributes, textures and materials. */
export function arborTransition(axes, base, bands, distantBlade, steps = 16, layers) {
  if (!Number.isInteger(steps) || steps < 2 || steps > 256) throw new RangeError('Invalid tree transition steps');
  const plan = arborPlan(axes, base, bands, distantBlade);
  const {paths, levels, leaves, stem} = plan;
  for (const {path, seed} of axes) {
    const axis = paths.get(path);
    axis.last = 0;
    axis.rank = derive(seed, 0x46414445) % steps;
  }
  for (const [i, level] of levels.entries()) {
    for (const path of level.kept) paths.get(path).last = i + 1;
  }
  // An entire disappearing subtree must switch together. Walk to its
  // highest retiring ancestor even if the axes arrived out of order.
  for (const axis of paths.values()) {
    if (axis.last === levels.length) continue;
    let root = axis;
    while (root.parent && paths.get(root.parent).last === axis.last) root = paths.get(root.parent);
    axis.rank = root.rank;
  }
  const wood = woodPrefixes(plan, steps);
  const crowns = [];
  function addBand(band, selected) {
    const {mesh, counts, order} = bladePrefixes(plan, band, selected, steps);
    const batches = layers ? layers(mesh, order, counts) : [{mesh, counts}];
    for (const batch of batches) crowns.push({...batch, band});
  }
  addBand(0, Array.from(leaves.keys()));
  for (const [i, level] of levels.entries()) addBand(i + 1, level.selected);
  const group = base.clone(false);
  group.add(stem.clone(false), wood.mesh);
  for (const {mesh} of crowns) group.add(mesh);
  return transitionView(group, wood, crowns, levels.map(level => level.distance), steps);
}
