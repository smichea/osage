// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// A filter with two states: while the eye rests, average; when it jumps,
// forget and follow. What matters in a gaze filter is telling the two apart,
// the smoothing itself can stay simple (Špakov, ETRA 2012; research/14,
// "Filtering and latency").

import type { Point } from "./frame.ts";

export interface FilterOptions {
  /** How long a rest is averaged over, in milliseconds. */
  windowMs: number;
  /** The least distance, in the samples' own unit, that counts as a jump. */
  minJump: number;
  /** A jump is also this many times the noise seen while resting. */
  noiseGain: number;
  /** After this long without a sample that can be read, the rest is forgotten. */
  holdMs: number;
}

export interface Filtered extends Point {
  /** No sample could be read: this is the last answer again. */
  stale: boolean;
  /** The eye has just jumped. */
  jumped: boolean;
}

interface Sample extends Point {
  t: number;
}

export class FixationFilter {
  private readonly options: FilterOptions;
  private rest: Sample[] = [];
  private pending: Sample | null = null;
  private out: Point | null = null;
  private last = -Infinity;
  /** Mean square distance of resting samples from their average. */
  private noise = 0;

  constructor(options: FilterOptions) {
    this.options = options;
  }

  /** Takes the sample of one frame, or null when the frame could not be read. */
  push(t: number, sample: Point | null): Filtered | null {
    if (!sample) {
      if (t - this.last > this.options.holdMs) this.forget();
      return this.out && { ...this.out, stale: true, jumped: false };
    }
    if (t - this.last > this.options.holdMs) this.forget();
    this.last = t;
    const here: Sample = { t, x: sample.x, y: sample.y };
    if (!this.out) return this.start([here], false);

    const jump = Math.max(this.options.minJump, this.options.noiseGain * Math.sqrt(this.noise));
    const far = Math.hypot(here.x - this.out.x, here.y - this.out.y) > jump;
    if (!far) {
      this.pending = null;
      this.rest.push(here);
      return this.average(t, here);
    }
    // Far from the rest. One such sample alone is a landmark gone wrong: the
    // answer waits one frame. Two, near one another, are the eye elsewhere.
    if (this.pending && Math.hypot(here.x - this.pending.x, here.y - this.pending.y) <= jump) {
      return this.start([this.pending, here], true);
    }
    this.pending = here;
    return { ...this.out, stale: false, jumped: false };
  }

  private forget(): void {
    this.rest = [];
    this.pending = null;
    this.out = null;
    this.noise = 0;
  }

  private start(samples: Sample[], jumped: boolean): Filtered {
    this.rest = samples;
    this.pending = null;
    // The noise seen so far is kept: it is the tracker's, not the place's.
    let x = 0;
    let y = 0;
    for (const s of samples) {
      x += s.x / samples.length;
      y += s.y / samples.length;
    }
    this.out = { x, y };
    return { x, y, stale: false, jumped };
  }

  private average(t: number, here: Sample): Filtered {
    while (this.rest.length > 1 && t - this.rest[0].t > this.options.windowMs) this.rest.shift();
    // A triangle over the window: the newest sample weighs most.
    let x = 0;
    let y = 0;
    let total = 0;
    for (const s of this.rest) {
      const weight = 1 - (t - s.t) / (this.options.windowMs * 1.0001);
      x += s.x * weight;
      y += s.y * weight;
      total += weight;
    }
    this.out = { x: x / total, y: y / total };
    const off = (here.x - this.out.x) ** 2 + (here.y - this.out.y) ** 2;
    this.noise += (off - this.noise) * 0.05;
    return { ...this.out, stale: false, jumped: false };
  }
}

/** The settings the bench reports "filter on" with, for a screen measured in pixels. */
export const benchFilter = (pxPerCm: number): FilterOptions => ({
  windowMs: 400,
  minJump: 1.5 * pxPerCm,
  noiseGain: 3.5,
  holdMs: 500,
});
