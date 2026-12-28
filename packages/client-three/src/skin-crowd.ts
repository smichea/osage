// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions


import {
  Box3, Group, Matrix4, Vector3, Vector4, type PerspectiveCamera, type Scene, type SkinnedMesh, type WebGLRenderer,
} from "three";
import type { SkinClip } from "@osage/sdk";
import type { CrowdVisibility } from "./skin-visibility.js";
import { SkinInstances } from "./skin-instances.js";
import { SkinImpostors, type SkinSheet } from "./skin-impostors.js";

const turn = Math.PI * 2;

export interface CrowdPose {
  /** Stable across list permutations and independent of the render slot. */
  id: bigint | number;
  x: number;
  y: number;
  z: number;
  /** Root yaw around world Y in radians. */
  yaw: number;
  /** Elapsed cycles. The clock comes from the caller. */
  phase: number;
  /** Request a mesh for a selected character or a close interaction. */
  detailed?: boolean;
}

export interface CrowdOptions extends Omit<SkinSheet, "headings"> {
  /** Number of equally spaced camera-relative azimuths. */
  views: number;
  /** Optional lower-detail primitives sharing the original skeletal binding. */
  reduced?: readonly SkinnedMesh[];
  /** Use a mesh above this projected height in drawing-buffer pixels. */
  meshAt: number;
  /** Return to a sheet below this projected height. */
  sheetAt: number;
  /** Largest absolute angle from horizontal for a sheet, in radians. */
  maxElevation: number;
}

interface Candidate {
  actor: CrowdPose;
  score: number;
}

function byPriority(a: Candidate, b: Candidate) {
  if (a.score !== b.score) return b.score - a.score;
  const x = a.actor.id, y = b.actor.id;
  if (typeof x !== typeof y) return typeof x === "bigint" ? -1 : 1;
  return x < y ? -1 : Number(x > y);
}

export interface CrowdCounts {
  meshes: number;
  full: number;
  pinned: number;
  impostors: number;
}

/** Budget optional meshes first, then drawing resolution if enabled.
 * Supply completed draw times in ms. The caller owns the viewport. */
export class CrowdBudget {
  readonly #target: number;
  readonly #scales: readonly number[];
  #level = 0;
  #recentSlow = 0;
  #settle = 0;
  #slots: number;
  #fast = 0;

  /** Scales are relative to the output size, highest first. */
  constructor(targetMs: number, initialSlots = 4, scales: readonly number[] = [1]) {
    const levels = Array.from(scales);
    if (!Number.isFinite(targetMs) || targetMs <= 0 ||
        !Number.isSafeInteger(initialSlots) || initialSlots < 0 || !levels.length ||
        levels.some((s, i) => !(s > 0 && s <= 1) || (i > 0 && s >= levels[i - 1]))) {
      throw new RangeError("invalid crowd budget");
    }
    this.#scales = levels;
    this.#target = targetMs;
    this.#slots = initialSlots;
  }

  get slots() { return this.#slots; }
  get scale() { return this.#scales[this.#level]; }

  #resize(level: number) {
    this.#level = level;
    this.#slots = this.#fast = this.#recentSlow = 0;
    this.#settle = 8;
  }

  /** Report once per completed frame, excluding asset loading and warmup. */
  observe(elapsedMs: number, { meshes, full, pinned }: CrowdCounts) {
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0 || !Number.isSafeInteger(meshes) ||
        !Number.isSafeInteger(full) || !Number.isSafeInteger(pinned) ||
        pinned < 0 || pinned > full || full > meshes) throw new RangeError("invalid crowd sample");
    if (this.#settle) {
      --this.#settle;
      return;
    }
    // A single outlier should not resize the buffer. Drop a step on
    // two slow draws within twelve samples, both without upgrades.
    if (this.#level + 1 < this.#scales.length && full === pinned && elapsedMs > this.#target * 0.86) {
      if (this.#recentSlow) {
        this.#resize(this.#level + 1);
        return;
      }
      this.#recentSlow = 11;
    } else if (this.#recentSlow) {
      --this.#recentSlow;
    }
    if (this.#level > 0) {
      // Assume the entire cost scales with pixel count on recovery.
      const ratio = this.scale / this.#scales[this.#level - 1];
      if (elapsedMs < this.#target * 0.85 * ratio * ratio) {
        if (++this.#fast === 48) this.#resize(this.#level - 1);
      } else {
        this.#fast = 0;
      }
      return;
    }
    if (elapsedMs > this.#target * 0.82) {
      this.#slots = Math.floor(Math.min(this.#slots, full - pinned) / 2);
      this.#fast = 0;
    } else if (elapsedMs < this.#target * 0.62 && meshes > full && full - pinned === this.#slots) {
      if (++this.#fast === 8) {
        ++this.#slots;
        this.#fast = 0;
      }
    } else {
      this.#fast = 0;
    }
  }
}

/**
 * One cyclic binding, upright roots and an untransformed group.
 * Use live lighting or match the scene to a capture symmetric about world Y.
 * Only presentation depends on the camera. Keep contacts and selection
 * on the caller's independent world representation.
 */
export class SkinCrowd {
  readonly group = new Group();
  readonly peakTextureBytes: number;
  readonly textureBytes: number;
  readonly #meshes: SkinInstances[] = [];
  readonly #reduced: SkinInstances[] = [];
  readonly #candidates: Candidate[] = [];
  readonly #sheet: SkinImpostors;
  readonly #clip: SkinClip;
  readonly #capacity: number;
  readonly #views: number;
  readonly #meshAt: number;
  readonly #sheetAt: number;
  readonly #maxSlope: number;
  readonly #meshRadius: number;
  readonly #planeRadius: number;
  readonly #bounds = new Box3();
  readonly #eye = new Vector3();
  readonly #top = new Vector3();
  readonly #foot = new Vector3();
  readonly #root = new Matrix4();
  // Missing means sheet. Keep the mesh threshold through occlusion,
  // but grant retention priority only to a full mesh actually drawn.
  #previous = new Map<CrowdPose["id"], boolean>();
  #next = new Map<CrowdPose["id"], boolean>();
  #closed = false;
  #started = false;
  #staging = false;

  constructor(renderer: WebGLRenderer, parts: readonly SkinnedMesh[], clip: SkinClip,
    capacity: number, options: CrowdOptions) {
    const { views, meshAt, sheetAt, maxElevation, maxBytes, lights, tile, frames } = options;
    if (!parts.length || !Number.isSafeInteger(capacity) || capacity < 1 ||
        !Number.isSafeInteger(views) || views < 1 || !Number.isSafeInteger(maxBytes) ||
        !Number.isSafeInteger(tile) || tile < 4 || !Number.isSafeInteger(frames) || frames < 1 ||
        views * frames * tile * tile * (options.relight ? 12 : 8) > maxBytes || !Number.isFinite(meshAt) ||
        !(sheetAt > 0 && sheetAt < meshAt) || !(maxElevation > 0 && maxElevation < Math.PI / 2)) {
      throw new RangeError("invalid crowd settings");
    }
    for (const mesh of options.reduced ?? []) {
      const rig = mesh.skeleton, original = parts[0].skeleton;
      if (rig.bones.length !== original.bones.length || rig.bones.some((b, i) =>
        b !== original.bones[i] || !rig.boneInverses[i].equals(original.boneInverses[i]))) {
        throw new RangeError("incompatible reduced skin binding");
      }
    }
    for (const light of lights) {
      // Both hemispherical and directional lights must remain invariant
      // when the observer and the baked pose rotate about the vertical.
      if ("isAmbientLight" in light) continue;
      const direction = light.position.clone();
      if ("target" in light) direction.sub(light.target.position);
      if (direction.x !== 0 || direction.z !== 0 || !Number.isFinite(direction.y) || !direction.y) {
        throw new RangeError("crowd capture needs vertical lighting");
      }
    }
    this.#clip = clip;
    this.#capacity = capacity;
    this.#views = views;
    this.#meshAt = meshAt;
    this.#sheetAt = sheetAt;
    this.#maxSlope = Math.tan(maxElevation);
    // Capture first. Its temporary pose textures are released before
    // building the persistent mesh batches for nearby actors.
    const headings = Array.from({ length: views }, (_, i) => turn * i / views);
    const sheet = new SkinImpostors(renderer, parts, clip, capacity, {
      ...options, headings, surfaceDepth: options.surfaceDepth ?? true,
    });
    this.#sheet = sheet;
    let bytes = sheet.targetBytes;
    try {
      this.group.add(sheet.mesh);
      const build = (part: SkinnedMesh, batches: SkinInstances[]) => {
        const batch = new SkinInstances(part, clip, capacity, {
          maxTextureSize: renderer.capabilities.maxTextureSize, maxBytes: maxBytes - bytes,
        });
        batches.push(batch);
        this.group.add(batch.mesh);
        this.#bounds.union(batch.mesh.geometry.boundingBox!);
        bytes += batch.textureBytes;
      };
      for (const part of parts) build(part, this.#meshes);
      for (const part of options.reduced ?? []) build(part, this.#reduced);
    } catch (error) {
      this.dispose();
      throw error;
    }
    // Rotation about the upright root leaves these spheres invariant.
    const { min, max } = this.#bounds;
    const middle = (min.y + max.y) / 2;
    this.#meshRadius = Math.hypot(Math.max(-min.x, max.x), max.y - middle, Math.max(-min.z, max.z));
    sheet.mesh.geometry.computeBoundingSphere();
    const plane = sheet.mesh.geometry.boundingSphere!;
    this.#planeRadius = plane.radius + plane.center.distanceTo(new Vector3(0, middle, 0));
    this.textureBytes = bytes;
    this.peakTextureBytes = Math.max(bytes, sheet.captureBytes);
  }

  /** Prepare the colour pass with its final lighting before admission.
   * Use the capture renderer. An optional empty-scissor draw also runs
   * scene render callbacks. Use only in a loading scene with no other
   * passes or callbacks that change the viewport or scissor. */
  async preload(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, emptyPass = false) {
    if (this.#closed || this.#started || this.#staging) throw new Error("crowd is not awaiting admission");
    const programs = renderer.compileAsync(this.group, camera, scene);
    for (const batch of this.#meshes) batch.preload(renderer);
    for (const batch of this.#reduced) batch.preload(renderer);
    await programs;
    if (!emptyPass) return;
    if (this.#closed || this.#started || this.group.parent !== scene || renderer.getRenderTarget() ||
        renderer.xr.isPresenting || renderer.shadowMap.enabled || scene.overrideMaterial) {
      throw new Error("expected an empty crowd in the loading scene");
    }
    // Some backends still build pipelines at the first nonzero draw.
    // Keep the real framebuffer format and lighting, but allow no writes.
    const scissor = renderer.getScissor(new Vector4()), enabled = renderer.getScissorTest();
    const batches = [...this.#meshes, ...this.#reduced];
    camera.updateWorldMatrix(true, false);
    const depth = Math.min(camera.far / 2, Math.max(camera.near + 1, 8));
    const p = new Vector3(0, 0, -depth).applyMatrix4(camera.matrixWorld);
    p.y -= (this.#bounds.min.y + this.#bounds.max.y) / 2;
    this.#staging = true;
    try {
      renderer.setScissor(0, 0, 0, 0);
      renderer.setScissorTest(true);
      this.#root.makeTranslation(p.x, p.y, p.z);
      for (const batch of batches) {
        batch.set(0, this.#root, 0);
        batch.commit(1);
      }
      this.#sheet.push(p.x, p.y, p.z, 0, 0);
      this.#sheet.commit();
      renderer.render(scene, camera);
    } finally {
      renderer.setScissor(scissor);
      renderer.setScissorTest(enabled);
      this.#staging = false;
      if (!this.#closed) {
        this.#sheet.commit();
        for (const batch of batches) batch.commit(0);
      }
    }
  }

  /** Submit the complete pose list. Optional culling applies only to
   * this camera pass. Slots exclude actors explicitly requesting detail. */
  present(camera: PerspectiveCamera, width: number, height: number, actors: readonly CrowdPose[],
    slots = this.#capacity, visibility?: CrowdVisibility): CrowdCounts & { outside: number; occluded: number } {
    if (this.#closed || this.#staging || !camera.isPerspectiveCamera || !Number.isSafeInteger(width) || width < 1 ||
        !Number.isSafeInteger(height) || height < 1 || actors.length > this.#capacity ||
        !Number.isSafeInteger(slots) || slots < 0) {
      throw new RangeError("invalid crowd frame");
    }
    const next = this.#next;
    next.clear();
    for (const actor of actors) {
      const { id, x, y, z, yaw, phase } = actor;
      if ((typeof id !== "bigint" && !Number.isSafeInteger(id)) || next.has(id) ||
          !Number.isFinite(Math.fround(x)) || !Number.isFinite(Math.fround(y)) ||
          !Number.isFinite(Math.fround(z)) || !Number.isFinite(yaw) || !Number.isFinite(phase)) {
        throw new RangeError("invalid or duplicate crowd pose");
      }
      next.set(id, false);
    }
    next.clear();
    camera.updateWorldMatrix(true, false);
    visibility?.prepare(camera, width, height);
    const eye = this.#eye.setFromMatrixPosition(camera.matrixWorld);
    const low = this.#bounds.min.y, high = this.#bounds.max.y;
    const top = this.#top, foot = this.#foot;
    const candidates = this.#candidates;
    let pinned = 0, outside = 0, occluded = 0;
    for (const actor of actors) {
      const { id, x, y, z, yaw, phase, detailed } = actor;
      const dx = eye.x - x, dz = eye.z - z;
      const dy = eye.y - y - (high + low) / 2;
      const horizontal = Math.hypot(dx, dz);
      const steep = Math.abs(dy) >= this.#maxSlope * horizontal;
      top.set(x, y + high, z).applyMatrix4(camera.matrixWorldInverse);
      foot.set(x, y + low, z).applyMatrix4(camera.matrixWorldInverse);
      const clipped = Math.max(top.z, foot.z) >= -camera.near;
      let pixels = Number.MAX_SAFE_INTEGER;
      if (!clipped) {
        top.applyMatrix4(camera.projectionMatrix);
        foot.applyMatrix4(camera.projectionMatrix);
        pixels = Math.hypot((top.x - foot.x) * width, (top.y - foot.y) * height) / 2;
      }
      const threshold = this.#previous.has(id) ? this.#sheetAt : this.#meshAt;
      const useMesh = detailed || steep || clipped || pixels >= threshold;
      if (visibility) {
        const radius = useMesh ? this.#meshRadius : this.#planeRadius;
        // A displacement of d along the normal scales the eye ray by
        // d / horizontal. Bound the longest ray to the whole card.
        const extra = useMesh ? 0 :
          this.#sheet.depthOffset * (Math.hypot(horizontal, dy) + radius) / horizontal;
        const state = visibility.classify(x, y + (high + low) / 2, z, radius, extra);
        if (state !== "visible") {
          if (state === "outside") ++outside;
          else ++occluded;
          // Carry the size threshold through occlusion. Do not retain
          // an optional upgrade at the expense of a visible candidate.
          if (useMesh) next.set(id, false);
          continue;
        }
      }
      if (useMesh) {
        if (detailed) ++pinned;
        const score = detailed ? Infinity : pixels * (this.#previous.get(id) ? 1.1 : 1);
        candidates.push({ actor, score });
      } else {
        const bearing = Math.atan2(dx, dz);
        const view = (yaw - bearing) / turn;
        const sector = Math.round((view - Math.floor(view)) * this.#views) % this.#views;
        this.#sheet.push(x, y, z, sector, phase, bearing);
      }
    }
    const limit = this.#reduced.length ? Math.min(candidates.length, slots + pinned) : candidates.length;
    if (limit < candidates.length && limit > 0) candidates.sort(byPriority);
    for (let i = 0; i < candidates.length; ++i) {
      const { id, x, y, z, yaw, phase } = candidates[i].actor;
      const full = i < limit;
      const matrix = this.#root.makeRotationY(yaw).setPosition(x, y, z);
      const tick = (phase - Math.floor(phase)) * this.#clip.lastTick;
      for (const batch of full ? this.#meshes : this.#reduced) batch.set(full ? i : i - limit, matrix, tick);
      next.set(id, full);
    }
    const meshes = candidates.length;
    candidates.length = 0;
    for (const batch of this.#meshes) batch.commit(limit);
    for (const batch of this.#reduced) batch.commit(meshes - limit);
    this.#sheet.commit();
    this.#next = this.#previous;
    this.#previous = next;
    this.#started = true;
    return { meshes, full: limit, pinned, outside, occluded, impostors: actors.length - meshes - outside - occluded };
  }

  dispose() {
    if (this.#closed) return;
    this.#closed = true;
    this.group.removeFromParent();
    this.#sheet.dispose();
    for (const batch of this.#meshes) batch.dispose();
    for (const batch of this.#reduced) batch.dispose();
    this.#previous.clear();
    this.#next.clear();
  }
}
