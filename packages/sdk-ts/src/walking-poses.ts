// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import { TransformSchema } from "./gen/osage/components/v1/components_pb.js";
import { types, type World, type WorldEvent } from "./world.js";

export interface WalkingOptions {
  tickRateHz: number;
  /** Horizontal travel, in metres, for a full cycle of the chosen clip. */
  cycleMetres: number;
  /** Start a new path when the received segment exceeds this speed in m/s. */
  maxSpeed: number;
  /** Longest interval the caller will bridge, in region ticks. */
  maxGapTicks: number;
  /** Presentation delay in region ticks. Zero holds the latest accepted pose. */
  delayTicks: number;
  /** Select upright remote walkers among the world's transforms. */
  include: (entity: bigint) => boolean;
  initialPhase?: (entity: bigint) => number;
}

export interface WalkingPose {
  id: bigint;
  x: number;
  y: number;
  z: number;
  yaw: number;
  phase: number;
}

interface Sample extends Omit<WalkingPose, "id"> {
  tick: bigint;
}

function read(world: World, entity: bigint) {
  try {
    return world.get(entity, types.transform, TransformSchema);
  } catch {
    // An undecodable replacement must not leave the old actor on screen.
    return undefined;
  }
}

function between(id: bigint, a: Sample, b: Sample, t: number): WalkingPose {
  const phase = a.phase + t * (b.phase - a.phase);
  const angle = b.yaw - a.yaw;
  return {
    id,
    x: a.x + t * (b.x - a.x),
    y: a.y + t * (b.y - a.y),
    z: a.z + t * (b.z - a.z),
    yaw: a.yaw + t * (Math.abs(angle) > Math.PI ? angle - Math.sign(angle) * 2 * Math.PI : angle),
    phase: phase - Math.floor(phase),
  };
}

/** One presentation buffer per session. Ingest each World.apply result
 * immediately, before a latest-frame queue can skip a draw. Use the same
 * monotonic millisecond clock for receipt and display. No extrapolation. */
export class WalkingPoses {
  readonly #options: WalkingOptions;
  readonly #tracks = new Map<bigint, Sample[]>();
  readonly #period: number;
  #latest?: bigint;
  #at = 0;

  constructor(options: WalkingOptions) {
    const { tickRateHz, cycleMetres, maxSpeed, maxGapTicks, delayTicks } = options;
    if (!Number.isSafeInteger(tickRateHz) || tickRateHz < 1 ||
        !(Number.isFinite(cycleMetres) && cycleMetres > 0) ||
        !(Number.isFinite(maxSpeed) && maxSpeed > 0) ||
        !Number.isSafeInteger(maxGapTicks) || maxGapTicks < 1 ||
        !Number.isInteger(delayTicks) || delayTicks < 0 || delayTicks > 32) {
      throw new RangeError("invalid walking parameters");
    }
    this.#period = 1000 / tickRateHz;
    this.#options = { ...options };
  }

  get size() { return this.#tracks.size; }
  get latestTick() { return this.#latest; }

  /** Only accepted, timed public transforms may move an actor. */
  observe(world: World, events: readonly WorldEvent[], now: number): void {
    if (!Number.isFinite(now)) throw new RangeError("invalid receipt time");
    const { tickRateHz, maxGapTicks, maxSpeed, cycleMetres, delayTicks, include, initialPhase } = this.#options;
    for (const event of events) {
      if (event.kind === "changed" && event.typeName !== types.transform) continue;
      const id = event.entity;
      const tick = world.transformTick(id);
      const pose = event.kind !== "left" && tick !== undefined && include(id) ? read(world, id) : undefined;
      const p = pose?.translation, q = pose?.rotation;
      if (tick === undefined || !p || !q || !Number.isFinite(p.x + p.y + p.z) ||
          !(Math.abs(q.x) < 1e-4 && Math.abs(q.z) < 1e-4 && Math.abs(q.y * q.y + q.w * q.w - 1) < 1e-3)) {
        this.#tracks.delete(id);
        continue;
      }
      const yaw = Math.atan2(2 * q.w * q.y, q.w * q.w - q.y * q.y);
      const path = this.#tracks.get(id) ?? [];
      // Recompute a corrected endpoint from its predecessor. Two lanes
      // carrying the same tick do not represent two steps.
      const replaced = path.at(-1)?.tick === tick ? path.pop() : undefined;
      const last = path.at(-1);
      let phase: number | undefined;
      if (last) {
        const ticks = Number(tick - last.tick);
        const travel = Math.hypot(p.x - last.x, p.z - last.z);
        if (ticks > 0 && ticks <= maxGapTicks &&
            Math.hypot(travel, p.y - last.y) <= ticks * maxSpeed / tickRateHz + 1e-5) {
          phase = last.phase + travel / cycleMetres;
        }
      }
      if (phase === undefined) {
        path.length = 0;
        // Preserve the last confirmed step through a long silence. A
        // repeated keyframe at rest must not change the stance.
        phase = last?.phase ?? replaced?.phase ?? initialPhase?.(id) ?? 0;
      }
      if (!Number.isFinite(phase)) throw new RangeError("invalid walking phase");
      path.push({ tick, x: p.x, y: p.y, z: p.z, yaw, phase });
      if (path.length > delayTicks + 2) path.shift();
      this.#tracks.set(id, path);
      if (this.#latest === undefined || tick > this.#latest) {
        // Keep the earlier estimate of each tick's arrival through
        // short jitter. A long stall consumes at most the whole delay.
        const estimate = this.#latest === undefined ? now : this.#at + Number(tick - this.#latest) * this.#period;
        this.#at = Math.max(now - delayTicks * this.#period, Math.min(estimate, now));
        this.#latest = tick;
      }
    }
  }

  /** Independent snapshot suitable for handoff to a renderer or Worker. */
  sample(now: number): WalkingPose[] {
    if (!Number.isFinite(now)) throw new RangeError("invalid presentation time");
    const poses: WalkingPose[] = [];
    const latest = this.#latest;
    if (latest === undefined) return poses;
    const lag = Math.max(0, this.#options.delayTicks - Math.max(0, now - this.#at) / this.#period);
    for (const [id, path] of this.#tracks) {
      let i = path.length - 1;
      while (i > 0 && Number(latest - path[i].tick) < lag) --i;
      const a = path[i], b = path[i + 1];
      if (!b) poses.push(between(id, a, a, 0));
      else poses.push(between(id, a, b, Math.max(0, (Number(latest - a.tick) - lag) / Number(b.tick - a.tick))));
    }
    return poses;
  }
}
