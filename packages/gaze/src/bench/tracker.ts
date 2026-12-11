// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// The eyes followed live: the source's frames through one estimator, a
// calibration's model and the fixation filter.

import { answer, type Calibration, recentred } from "../calibration.ts";
import { CLICK_WINDOW_MS, Learner, type Lesson, LESSONS_KEPT } from "../drift.ts";
import { type Estimator, ESTIMATORS, eyesRead, headFeatures } from "../features.ts";
import { benchFilter, FixationFilter } from "../filter.ts";
import type { FaceFrame, Point } from "../frame.ts";
import type { RidgeModel } from "../ridge.ts";
import type { FrameSource } from "./source.ts";

export interface Gaze {
  /** The frame the answer was made from. */
  frame: FaceFrame;
  /** The model's answer for this frame, in pixels of the calibration's screen; null when the eyes were not read. */
  raw: Point | null;
  /** The filtered answer; null until the eyes have been read once, or when they have been lost for long. */
  point: Point | null;
  /** What the landmarks of this frame cost, in milliseconds. */
  cost: number | null;
}

export class Tracker {
  onGaze: ((gaze: Gaze) => void) | null = null;
  private readonly source: FrameSource;
  private readonly estimator: Estimator;
  private readonly base: RidgeModel;
  private model: RidgeModel;

  /** The calibration's model as it was fitted, whatever centring came after. */
  get fitted(): RidgeModel {
    return this.base;
  }
  private readonly filter: FixationFilter;
  private aspect: number;
  private collecting: { features: number[]; read: number[] | null; head: number[] | null }[] | null = null;
  /**
   * The places known in this sitting: the look at the middle that began it,
   * and the clicks since. What the learner still misses on them in the mean
   * is added to its answers: a person who sits down again sits a little
   * elsewhere, in another light, than when the lessons were taken, and a few
   * lessons more do not move a fit made of many.
   */
  private sitting: { features: number[]; read: number[]; head: number[]; target: Point; click: boolean }[] = [];
  private shift: Point = { x: 0, y: 0 };
  /** What was read in the last seconds, for the click that says where the eyes were. */
  private readonly recent: { t: number; features: number[]; read: number[]; head: number[]; shown: Point }[] = [];
  /** What the clicks have taught, and the correction it makes. */
  private taught: Lesson[] = [];
  /** What the calibration's dots taught: the lessons the clicks' come after. */
  private readonly seen: Lesson[];
  private readonly learner = new Learner();

  constructor(source: FrameSource, calibration: Calibration, estimator: string) {
    const found = ESTIMATORS.find((e) => e.name === estimator);
    const model = calibration.models[estimator];
    if (!found || !model) throw new Error(`The calibration has no model for "${estimator}".`);
    this.source = source;
    this.estimator = found;
    this.base = model;
    this.model = model;
    this.seen = calibration.seen ?? [];
    this.refit();
    this.filter = new FixationFilter(benchFilter(calibration.screen.pxPerCm));
    this.aspect = calibration.camera.width / calibration.camera.height;
  }

  async start(): Promise<void> {
    this.source.onFrame = (frame) => {
      const features = this.estimator.features(frame, this.aspect);
      const head = headFeatures(frame);
      // The clicks' lessons are made of all that is read of the eyes, whichever estimator the calibration answers with.
      const read = eyesRead(frame, this.aspect);
      if (features && this.collecting) this.collecting.push({ features, read, head });
      let raw: Point | null = null;
      if (features && this.seen.length + this.taught.length && head && read) {
        // Once the dots or a click have taught something: the learner's answer, which is the calibration's moved by the first clicks while the lessons are few.
        const placed = this.learner.place(read, head, answer(this.base, features));
        raw = { x: placed.x + this.shift.x, y: placed.y + this.shift.y };
      } else if (features) {
        raw = answer(this.model, features);
      }
      if (features && head && read && raw) {
        this.recent.push({ t: frame.t, features, read, head, shown: raw });
        while (this.recent.length && this.recent[0].t < frame.t - 3000) this.recent.shift();
      }
      const out = this.filter.push(frame.t, raw);
      this.onGaze?.({ frame, raw, point: out && !out.stale ? { x: out.x, y: out.y } : null, cost: frame.cost ?? null });
    };
    const camera = await this.source.start();
    if (camera.width && camera.height) this.aspect = camera.width / camera.height;
  }

  stop(): void {
    this.source.onFrame = null;
    this.source.stop();
  }

  /** The lessons of the clicks so far, to keep between visits. */
  get lessons(): Lesson[] {
    return this.taught;
  }

  /** Starts from the clicks' lessons kept earlier, or from none; the dots' lessons stay. */
  teach(lessons: Lesson[]): void {
    this.taught = lessons.slice(-LESSONS_KEPT);
    // The clicks of this sitting are forgotten with the others; the look at the middle is not a click.
    this.sitting = this.sitting.filter((known) => !known.click);
    this.refit();
  }

  /** Fits the learner to all the lessons, then measures what it still misses on the places known in this sitting. */
  private refit(): void {
    this.learner.learn([...this.seen, ...this.taught]);
    this.shift = { x: 0, y: 0 };
    if (!this.sitting.length || !(this.seen.length + this.taught.length)) return;
    for (const known of this.sitting) {
      const placed = this.learner.place(known.read, known.head, answer(this.base, known.features));
      this.shift.x += (known.target.x - placed.x) / this.sitting.length;
      this.shift.y += (known.target.y - placed.y) / this.sitting.length;
    }
  }

  /**
   * A click at `t` on a place the person was looking at, in pixels of the
   * calibration's screen. Waits for the frames around the click, learns
   * from them, and answers by how much the page had missed, in those
   * pixels; null when the eyes were not read around the click.
   */
  async learn(t: number, target: Point): Promise<number | null> {
    // The frames just before the click may still be on their way from the camera.
    await new Promise((resolve) => setTimeout(resolve, 150));
    const near = this.recent.filter((r) => r.t >= t + CLICK_WINDOW_MS[0] && r.t <= t + CLICK_WINDOW_MS[1]);
    if (!near.length) return null;
    const average = (pick: (r: (typeof near)[number]) => number[]): number[] => pick(near[0]).map((_, i) => near.reduce((sum, r) => sum + pick(r)[i], 0) / near.length);
    const features = average((r) => r.features);
    const head = average((r) => r.head);
    const read = average((r) => r.read);
    const fitted = answer(this.base, features);
    const shown = { x: near.reduce((sum, r) => sum + r.shown.x, 0) / near.length, y: near.reduce((sum, r) => sum + r.shown.y, 0) / near.length };
    this.taught = [...this.taught, { features: read, head, target: { x: target.x, y: target.y }, error: { x: target.x - fitted.x, y: target.y - fitted.y } }].slice(-LESSONS_KEPT);
    this.sitting.push({ features, read, head, target: { x: target.x, y: target.y }, click: true });
    this.refit();
    return Math.hypot(target.x - shown.x, target.y - shown.y);
  }

  /**
   * The person looks at one known place, `target`, for the next `ms`: a new
   * sitting begins there, and the answers are moved by what was missed on
   * it — a constant, which later clicks then share in. Nothing learnt is
   * lost or reset. Answers how many frames were read; with none, nothing
   * changes.
   */
  async recentre(target: Point, ms: number): Promise<number> {
    this.collecting = [];
    await new Promise((resolve) => setTimeout(resolve, ms));
    const looked = this.collecting;
    this.collecting = null;
    // The first third is the eye arriving.
    const settled = looked.slice(Math.floor(looked.length / 3));
    if (!settled.length) return 0;
    const whole = settled.filter((r) => r.read && r.head) as { features: number[]; read: number[]; head: number[] }[];
    if (this.seen.length + this.taught.length && whole.length) {
      const mean = (pick: (r: (typeof whole)[number]) => number[]): number[] => pick(whole[0]).map((_, i) => whole.reduce((sum, r) => sum + pick(r)[i], 0) / whole.length);
      this.sitting = [{ features: mean((r) => r.features), read: mean((r) => r.read), head: mean((r) => r.head), target: { x: target.x, y: target.y }, click: false }];
      this.refit();
    } else {
      // A calibration with no lesson: its own model, moved.
      this.model = recentred(
        this.base,
        settled.map((r) => r.features),
        target,
      );
    }
    return settled.length;
  }
}
