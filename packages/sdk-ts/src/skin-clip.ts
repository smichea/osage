// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

/** Mesh-space bounds of all rest positions influenced by one joint.
 * Use null only for a joint with no affected points. */
export type SkinBounds = readonly [number, number, number, number, number, number] | null;

function checkBounds(box: SkinBounds) {
  if (box === null) return;
  if (box.length !== 6 || !box.every(Number.isFinite) ||
      box[0] > box[3] || box[1] > box[4] || box[2] > box[5]) {
    throw new RangeError("invalid joint bounds");
  }
}

function checkFrame(frame: Float32Array, joints: number) {
  if (!(frame instanceof Float32Array) || frame.length !== joints * 16 || !frame.every(Number.isFinite)) {
    throw new RangeError("invalid skin matrix palette");
  }
  for (let k = 0; k < frame.length; k += 16) {
    if (frame[k + 3] !== 0 || frame[k + 7] !== 0 || frame[k + 11] !== 0 || frame[k + 15] !== 1) {
      throw new RangeError("skin matrix must be affine");
    }
  }
}

function mix(a: number, b: number, alpha: number) {
  if (alpha === 0) return a;
  if (alpha === 1) return b;
  return Math.fround(a + (b - a) * alpha);
}

// The norm of an affine residual is convex over a box. Test all corners,
// including those of degenerate boxes. Positive normalized skin weights
// preserve the same displacement bound when the joints are blended.
function fits(box: NonNullable<SkinBounds>, delta: Float64Array, limit2: number): boolean {
  for (let corner = 0; corner < 8; ++corner) {
    const x = box[corner & 1 ? 3 : 0];
    const y = box[corner & 2 ? 4 : 1];
    const z = box[corner & 4 ? 5 : 2];
    const dx = x * delta[0] + y * delta[3] + z * delta[6] + delta[9];
    const dy = x * delta[1] + y * delta[4] + z * delta[7] + delta[10];
    const dz = x * delta[2] + y * delta[5] + z * delta[8] + delta[11];
    if (!(dx * dx + dy * dy + dz * dz <= limit2)) return false;
  }
  return true;
}

/**
 * Shared visual skin for one clip, rest mesh and binding. Sample using
 * the caller's independent clock. Exclude live blends, IK and game state.
 */
export class SkinClip {
  readonly #keys?: Uint32Array;
  readonly #values: Float32Array;
  readonly #width: number;

  private constructor(width: number, values: Float32Array, keys?: Uint32Array) {
    this.#width = width;
    this.#values = values;
    this.#keys = keys;
  }

  private static pack(frames: readonly Float32Array[], ticks?: number[]) {
    const width = frames[0].length / 4 * 3;
    const keys = ticks && ticks.length < frames.length ? Uint32Array.from(ticks) : undefined;
    const values = new Float32Array(width * (keys?.length ?? frames.length));
    let at = 0;
    for (let k = 0; k < (keys?.length ?? frames.length); ++k) {
      const frame = frames[keys?.[k] ?? k];
      for (let i = 0; i < frame.length; i += 4) {
        values[at++] = frame[i];
        values[at++] = frame[i + 1];
        values[at++] = frame[i + 2];
      }
    }
    return new SkinClip(width, values, keys);
  }

  /** Keep every input sample with implicit uniform times. */
  static uniform(frames: readonly Float32Array[]): SkinClip {
    if (frames.length < 2 || !frames[0].length || frames[0].length % 16 !== 0) {
      throw new RangeError("invalid uniform skin clip");
    }
    for (const frame of frames) checkFrame(frame, frames[0].length / 16);
    return SkinClip.pack(frames);
  }

  /**
   * Offline. Supply equally spaced, column-major, mesh-space 4x4 skin
   * matrices including both endpoints. The tolerance applies at source
   * samples only, in mesh units. Include every positively weighted vertex
   * in its joint's [minX,minY,minZ,maxX,maxY,maxZ] rest bounds.
   */
  static bake(frames: readonly Float32Array[], bounds: readonly SkinBounds[], tolerance: number): SkinClip {
    if (frames.length < 2 || !bounds.length || !Number.isFinite(tolerance) || tolerance < 0) {
      throw new RangeError("invalid skin clip");
    }
    const limit2 = tolerance * tolerance;
    if (!Number.isFinite(limit2)) throw new RangeError("excessive skin tolerance");
    for (const box of bounds) checkBounds(box);
    for (const frame of frames) checkFrame(frame, bounds.length);
    const delta = new Float64Array(12);
    function segment(left: number, right: number) {
      const a = frames[left], b = frames[right];
      for (let t = left + 1; t < right; ++t) {
        const alpha = (t - left) / (right - left);
        const exact = frames[t];
        for (let joint = 0; joint < bounds.length; ++joint) {
          const box = bounds[joint];
          if (box === null) continue;
          let n = 0;
          for (let k = joint * 16; k < (joint + 1) * 16; k += 4) {
            for (let j = k; j < k + 3; ++j) delta[n++] = mix(a[j], b[j], alpha) - exact[j];
          }
          if (!fits(box, delta, limit2)) return false;
        }
      }
      return true;
    }

    // Shortest path on the implicit graph of admissible shortcuts.
    // Longer segments may pass even after a shorter one failed.
    const count = new Uint32Array(frames.length);
    const prev = new Uint32Array(frames.length);
    for (let i = 1; i < frames.length; ++i) {
      let best = i - 1;
      for (let j = 0; j < i - 1; ++j) {
        if (count[j] < count[best] && segment(j, i)) best = j;
      }
      prev[i] = best;
      count[i] = count[best] + 1;
    }
    const keys = [];
    for (let i = frames.length - 1; i > 0; i = prev[i]) keys.push(i);
    keys.push(0);
    return SkinClip.pack(frames, keys.reverse());
  }

  get lastTick(): number { return this.#keys?.[this.keyCount - 1] ?? this.keyCount - 1; }
  get keyCount(): number { return this.#values.length / this.#width; }
  get byteLength(): number { return (this.#keys?.byteLength ?? 0) + this.#values.byteLength; }
  get joints(): number { return this.#width / 12; }

  /** Encode an SDK cache. Keep its asset and binding identity with the caller. */
  encode(): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(16 + this.byteLength);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, 0x4f534331); // OSC1
    view.setUint32(4, this.joints, true);
    view.setUint32(8, this.keyCount, true);
    view.setUint32(12, this.#keys ? 1 : 0, true);
    let at = 16;
    if (this.#keys) {
      for (const tick of this.#keys) {
        view.setUint32(at, tick, true);
        at += 4;
      }
    }
    for (const value of this.#values) {
      view.setFloat32(at, value, true);
      at += 4;
    }
    return bytes;
  }

  /** Requires the same clip and joint order as the original bake.
   * Checking the count alone cannot identify a skeleton. */
  static decode(bytes: Uint8Array, expectedJoints: number): SkinClip {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.byteLength < 16 || view.getUint32(0) !== 0x4f534331) throw new RangeError("unknown skin cache");
    const joints = view.getUint32(4, true);
    const count = view.getUint32(8, true);
    const indexed = view.getUint32(12, true);
    const width = joints * 12;
    const size = 16 + count * (width + indexed) * 4;
    if (joints === 0 || joints !== expectedJoints || count < 2 || indexed > 1 ||
        !Number.isSafeInteger(size) || size !== bytes.byteLength) {
      throw new RangeError("invalid skin cache dimensions");
    }
    let at = 16;
    const keys = indexed ? new Uint32Array(count) : undefined;
    if (keys) {
      for (let k = 0; k < count; ++k) {
        const tick = view.getUint32(at, true);
        if (k === 0 ? tick !== 0 : tick <= keys[k - 1]) throw new RangeError("invalid skin cache time");
        keys[k] = tick;
        at += 4;
      }
    }
    const values = new Float32Array(width * count);
    for (let i = 0; i < values.length; ++i) {
      const value = view.getFloat32(at, true);
      if (!Number.isFinite(value)) throw new RangeError("invalid skin cache value");
      values[i] = value;
      at += 4;
    }
    return new SkinClip(width, values, keys);
  }

  /** Source time of one retained palette, for preparing renderer resources. */
  keyTick(index: number): number {
    if (!Number.isInteger(index) || index < 0 || index >= this.keyCount) throw new RangeError("invalid skin key");
    return this.#keys?.[index] ?? index;
  }

  #left(tick: number): number {
    if (!Number.isFinite(tick) || tick < 0 || tick > this.lastTick) throw new RangeError("invalid skin time");
    const keys = this.#keys;
    let lo = 0, hi = this.keyCount - 1;
    if (!keys) return Math.min(Math.floor(tick), hi - 1);
    while (lo + 1 < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (keys[mid] <= tick) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  #weight(tick: number, lo: number): number {
    const keys = this.#keys;
    return keys ? (tick - keys[lo]) / (keys[lo + 1] - keys[lo]) : tick - lo;
  }

  /** Write two retained key indices and their linear blend weight for one instance. */
  writeBlend(tick: number, out: Float32Array, offset = 0): void {
    if (!(out instanceof Float32Array) || !Number.isInteger(offset) || offset < 0 ||
        offset + 3 > out.length || this.keyCount - 1 > 2 ** 24) {
      throw new RangeError("invalid skin blend");
    }
    const lo = this.#left(tick);
    out[offset] = lo;
    out[offset + 1] = lo + 1;
    out[offset + 2] = this.#weight(tick, lo);
  }

  /** Write a full column-major palette without allocating. The caller
   * supplies time in source sample intervals, including fractional ticks. */
  sample(tick: number, out: Float32Array): void {
    if (!(out instanceof Float32Array) || out.length < this.joints * 16) throw new RangeError("invalid skin sample");
    const lo = this.#left(tick), hi = lo + 1;
    const alpha = this.#weight(tick, lo);
    const data = this.#values;
    let a = lo * this.#width, b = hi * this.#width;
    const size = this.joints * 16;
    for (let offset = 0; offset < size; offset += 4) {
      out[offset] = mix(data[a++], data[b++], alpha);
      out[offset + 1] = mix(data[a++], data[b++], alpha);
      out[offset + 2] = mix(data[a++], data[b++], alpha);
      out[offset + 3] = offset % 16 === 12 ? 1 : 0;
    }
  }
}
