// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {
  Box3, type BufferGeometry, type Camera, DynamicDrawUsage, Frustum, Matrix4, Uint16BufferAttribute, Vector3,
  WebGLCoordinateSystem,
} from "three";

// Bound the magnitude of the terms in each matrix-vector product,
// even when large terms cancel in the dot product.
function magnitude(matrix: Matrix4, xyz: number): number {
  const m = matrix.elements;
  let bound = 1;
  for (let i = 0; i < 4; ++i) {
    bound = Math.max(bound, (Math.abs(m[i]) + Math.abs(m[i + 4]) + Math.abs(m[i + 8])) * xyz +
      Math.abs(m[i + 12]));
  }
  return bound;
}

/** One camera's ordered draw of an immutable triangle list. Use with
 * an ordinary opaque Mesh, highp model-view then projection, no vertex
 * deformation. Keep the source for raycasts, shadows and other cameras. */
export class StaticTriangles {
  readonly geometry: BufferGeometry;
  private readonly indices: Uint16Array | Uint32Array;
  private readonly boxes: Box3[] = [];
  private readonly visible: Uint8Array;
  private readonly stride: number;
  private readonly frustum = new Frustum();
  private readonly modelView = new Matrix4();
  private readonly clip = new Matrix4();
  private extent = 1;
  private closed = false;
  private dirtyBytes = 0;

  constructor(source: BufferGeometry, trianglesPerBox = 64) {
    const { index, attributes, drawRange } = source;
    const pos = attributes.position;
    if (!Number.isSafeInteger(trianglesPerBox) || trianglesPerBox < 1 ||
        !index || index.itemSize !== 1 || index.normalized || !index.count || index.count % 3 ||
        !(index.array instanceof Uint16Array || index.array instanceof Uint32Array) ||
        !pos || !(pos.array instanceof Float32Array) || pos.normalized || pos.itemSize !== 3 ||
        !Number.isInteger(pos.count) || attributes.skinIndex || attributes.skinWeight ||
        "isInstancedBufferGeometry" in source || Object.keys(source.morphAttributes).length ||
        source.groups.length || drawRange.start !== 0 ||
        (drawRange.count !== Infinity && drawRange.count !== index.count)) {
      throw new RangeError("expected a complete, static indexed triangle list");
    }

    this.indices = index.array;
    this.stride = Math.min(index.count, 3 * trianglesPerBox);
    const point = new Vector3();
    for (let i = 0; i < pos.count; ++i) {
      point.fromBufferAttribute(pos, i);
      this.extent = Math.max(this.extent, Math.abs(point.x), Math.abs(point.y), Math.abs(point.z));
    }
    if (!Number.isFinite(this.extent)) throw new RangeError("invalid static position");
    const restart = this.indices instanceof Uint16Array ? 0xffff : 0xffffffff;
    let largest = 0;
    for (let i = 0; i < index.count; i += this.stride) {
      const box = new Box3(), end = Math.min(i + this.stride, index.count);
      for (let j = i; j < end; ++j) {
        const vertex = this.indices[j];
        if (vertex === restart || vertex >= pos.count) throw new RangeError("invalid static index");
        largest = Math.max(largest, vertex);
        box.expandByPoint(point.fromBufferAttribute(pos, vertex));
      }
      this.boxes.push(box);
    }
    this.visible = new Uint8Array(this.boxes.length).fill(1);
    // Independent attributes let either geometry leave the renderer first.
    this.geometry = source.clone();
    if (largest < 0xffff && this.indices instanceof Uint32Array) {
      this.geometry.setIndex(new Uint16BufferAttribute(this.indices, 1));
    }
    const output = this.geometry.index!;
    output.setUsage(DynamicDrawUsage);
    output.onUpload(() => output.clearUpdateRanges());
    this.geometry.setDrawRange(0, index.count);
  }

  get triangles(): number { return this.geometry.drawRange.count / 3; }
  /** Bytes marked dirty by the last update, excluding first allocation. */
  get updateBytes(): number { return this.dirtyBytes; }

  /** Update matrices before calling. Returns the submitted triangle count. */
  present(camera: Camera, world: Matrix4): number {
    if (this.closed) throw new Error("disposed static geometry");
    this.modelView.multiplyMatrices(camera.matrixWorldInverse, world);
    const projection = camera.projectionMatrix;
    // Relax all six WebGL clip inequalities by increasing w. Allow for
    // Float32 uniforms and arithmetic in both shader multiplications.
    const bound = magnitude(projection, magnitude(this.modelView, this.extent));
    const filter = camera.coordinateSystem === WebGLCoordinateSystem && !camera.reversedDepth && bound < 1e37;
    if (filter) {
      this.clip.multiplyMatrices(projection, this.modelView);
      this.clip.elements[15] += bound * 1e-5;
      this.frustum.setFromProjectionMatrix(this.clip);
    }
    this.dirtyBytes = 0;
    let first = -1, prefix = 0;
    for (let i = 0; i < this.boxes.length; ++i) {
      const keep = Number(!filter || this.frustum.intersectsBox(this.boxes[i]));
      if (first < 0) {
        if (keep !== this.visible[i]) first = i;
        else if (keep) prefix += this.stride;
      }
      this.visible[i] = keep;
    }
    if (first < 0) return this.triangles;

    // Only the final group can be shorter than stride. A group before
    // the first changed one therefore contributes exactly one stride.
    const index = this.geometry.index!;
    let count = prefix;
    for (let i = first; i < this.visible.length;) {
      if (!this.visible[i]) { ++i; continue; }
      const start = i * this.stride;
      while (i < this.visible.length && this.visible[i]) ++i;
      const end = Math.min(i * this.stride, this.indices.length);
      index.array.set(this.indices.subarray(start, end), count);
      count += end - start;
    }
    this.geometry.setDrawRange(0, count);
    if (count > prefix) {
      // The renderer might have skipped a previous draw. Keep any
      // earlier pending start until the upload callback consumes it.
      const start = Math.min(prefix, index.updateRanges[0]?.start ?? prefix);
      index.clearUpdateRanges();
      index.addUpdateRange(start, count - start);
      index.needsUpdate = true;
      this.dirtyBytes = (count - start) * index.array.BYTES_PER_ELEMENT;
    }
    return count / 3;
  }

  dispose(): void {
    if (!this.closed) this.geometry.dispose();
    this.closed = true;
  }
}
