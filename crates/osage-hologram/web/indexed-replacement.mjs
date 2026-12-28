// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {BufferAttribute, BufferGeometry} from 'three';

function layout(g) {
  const index = g?.index, position = g?.attributes?.position;
  if (!g?.isBufferGeometry || g.isInstancedBufferGeometry || g.groups.length ||
      Object.keys(g.morphAttributes).length || g.drawRange.start || !index?.isBufferAttribute ||
      index.itemSize !== 1 || index.normalized || !index.count || index.count % 3 ||
      !(index.array instanceof Uint16Array || index.array instanceof Uint32Array) ||
      index.array.length !== index.count ||
      !(g.drawRange.count >= index.count) || position?.itemSize !== 3 ||
      !(position.array instanceof Float32Array)) return false;
  // onUpload can release CPU storage while leaving the vertex count intact.
  return Object.values(g.attributes).every(a => a?.isBufferAttribute && !a.isInstancedBufferAttribute &&
    ArrayBuffer.isView(a.array) && a.array.length === a.count*a.itemSize &&
    !a.isFloat16BufferAttribute && a.count === position.count && Number.isInteger(a.count) &&
    Number.isInteger(a.itemSize) && a.itemSize > 0 && a.itemSize <= 4);
}

// First-use order within each range. Distinct indices may encode seams even
// at identical positions. The two meshes have separate index namespaces.
function remap(geometry, count, offset, indices, start) {
  const limit = geometry.attributes.position.count;
  const slots = new Map(), order = [];
  for (let i = 0; i < count; i++) {
    const id = geometry.index.array[i];
    if (id >= limit) return null;
    let slot = slots.get(id);
    if (slot === undefined) {
      slot = offset + order.length;
      slots.set(id, slot);
      order.push(id);
    }
    indices[start+i] = slot;
  }
  return order;
}

function validSplit(source, count) {
  return layout(source) && Number.isInteger(count) && count >= 0 &&
    count % 3 === 0 && count < source.index.count;
}

function compatible(source, destination) {
  return Object.entries(source.attributes).every(([name, a]) => {
    const b = destination.getAttribute(name);
    return b && b.itemSize === a.itemSize && b.normalized === a.normalized &&
      b.array.constructor === a.array.constructor && b.gpuType === a.gpuType;
  });
}

function copyVertices(from, order, raw, at) {
  const size = from.itemSize;
  for (const i of order) {
    for (let k = 0; k < size; k++) raw[at++] = from.array[i*size+k];
  }
}

// A distinct BufferAttribute can still point into the same allocation.
// Generated streams own their storage, including the index buffer.
function privateStreams(source, target) {
  const buffers = new Set([source.index.array.buffer]);
  for (const a of Object.values(source.attributes)) buffers.add(a.array.buffer);
  for (const a of [target.index, ...Object.values(target.attributes)]) {
    if (buffers.has(a.array.buffer)) return false;
    buffers.add(a.array.buffer);
  }
  return true;
}

/**
 * For generated tails whose first-use order is known up front. Reserve
 * vertexCount vertices and keepIndices indices in a fresh geometry,
 * generate the suffix at these offsets, then fill the reserved prefix.
 * The source must stay immutable until writeTo returns. Compute bounds
 * after filling. Attributes absent from the source get a zero prefix.
 */
export function indexedPrefix(source, keepIndices) {
  if (!validSplit(source, keepIndices)) return null;
  const ids = new Uint32Array(keepIndices);
  const order = remap(source, keepIndices, 0, ids, 0);
  if (!order) return null;
  return {
    vertexCount: order.length,
    writeTo(target) {
      if (!layout(target) || !compatible(source, target) || !privateStreams(source, target) ||
          target.index.count <= keepIndices || target.attributes.position.count <= order.length ||
          (target.index.array instanceof Uint16Array && target.attributes.position.count > 65535))
        return false;
      target.index.array.set(ids);
      for (const [name, b] of Object.entries(target.attributes)) {
        const a = source.getAttribute(name);
        if (a) copyVertices(a, order, b.array, 0);
        else b.array.fill(0, 0, order.length*b.itemSize);
      }
      return true;
    },
  };
}

/**
 * Replace everything after the first keepIndices entries of an indexed
 * triangle list. Both inputs are immutable static geometry in the same
 * frame. The replacement supplies every original attribute. Its additional
 * streams (e.g. UVs and layer selectors) must accept zero on the prefix.
 * Returns a separately owned geometry or null for unsupported layouts.
 */
export function replaceIndexedTail(source, keepIndices, replacement) {
  if (!validSplit(source, keepIndices) || !layout(replacement) || !compatible(source, replacement)) return null;
  const count = replacement.index.count;
  const ids = new Uint32Array(keepIndices + count);
  const prefix = remap(source, keepIndices, 0, ids, 0);
  if (!prefix) return null;
  const suffix = remap(replacement, count, prefix.length, ids, keepIndices);
  if (!suffix) return null;
  const vertices = prefix.length + suffix.length;
  const result = new BufferGeometry();
  // WebGL reserves the largest index for primitive restart.
  result.setIndex(new BufferAttribute(vertices <= 65535 ? new Uint16Array(ids) : ids, 1));
  for (const [name, b] of Object.entries(replacement.attributes)) {
    const size = b.itemSize;
    const raw = new b.array.constructor(vertices*size);
    const a = source.getAttribute(name);
    if (a) copyVertices(a, prefix, raw, 0);
    copyVertices(b, suffix, raw, prefix.length*size);
    const attr = new BufferAttribute(raw, size, b.normalized);
    attr.gpuType = b.gpuType;
    result.setAttribute(name, attr);
  }
  result.computeBoundingBox();
  result.computeBoundingSphere();
  return result;
}
