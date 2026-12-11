// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// What a session of the bench leaves for later: each estimator's model, and
// the screen and camera it was fitted on. A calibration is a person's: it
// holds no picture and no landmark, only the numbers of the fits.

import type { Lesson } from "./drift.ts";
import { eyesRead, headFeatures } from "./features.ts";
import type { Point } from "./frame.ts";
import type { Screen } from "./metrics.ts";
import { predict, type RidgeModel, withOffset } from "./ridge.ts";
import { analyse, type SessionLog, windows } from "./session.ts";

export const CALIBRATION_FORMAT = "osage-gaze-calibration/1";

export interface Calibration {
  format: typeof CALIBRATION_FORMAT;
  /** When the session it comes from began. */
  sessionAt: string;
  screen: Screen;
  camera: { width: number; height: number };
  /** Each estimator's model, answering in pixels of that screen. */
  models: Record<string, RidgeModel>;
  /** Each estimator's accuracy at the session's first validation, in degrees: what to expect at best. */
  accuracyDeg: Record<string, number>;
  /**
   * What the session's dots teach, each dot a lesson as a click on the cross
   * is one: what follows the eyes starts from them and goes on with the
   * clicks, one fit for both. Absent from calibrations made before.
   */
  seen?: Lesson[];
}

/** Fewer frames than this on a dot, and the eyes were hardly read on it. */
const FRAMES_A_DOT = 3;

/**
 * The dots of a session as lessons: for each dot, the mean of what was read
 * of the eyes and the head while it was looked at, and its place. Every dot
 * counts, the validations' as well: they are known places like the others.
 * The miss is nought: the session's own fits miss their dots by nothing in
 * the mean.
 */
export function lessonsOfDots(log: SessionLog): Lesson[] {
  const aspect = log.camera.width / log.camera.height;
  const out: Lesson[] = [];
  for (const dot of windows(log)) {
    const reads: number[][] = [];
    const heads: number[][] = [];
    for (const frame of log.frames) {
      if (frame.t < dot.from || frame.t > dot.to) continue;
      const read = eyesRead(frame, aspect);
      const head = headFeatures(frame);
      if (!read || !head) continue;
      reads.push(read);
      heads.push(head);
    }
    if (reads.length < FRAMES_A_DOT) continue;
    const mean = (rows: number[][]): number[] => rows[0].map((_, i) => rows.reduce((sum, row) => sum + row[i], 0) / rows.length);
    out.push({ features: mean(reads), head: mean(heads), target: { x: dot.step.x * log.screen.widthPx, y: dot.step.y * log.screen.heightPx }, error: { x: 0, y: 0 } });
  }
  return out;
}

/** The calibration a session holds: its fits at the largest budget. */
export function calibrationOf(log: SessionLog): Calibration {
  const report = analyse(log);
  const accuracyDeg: Record<string, number> = {};
  for (const name of Object.keys(report.models)) {
    const fits = report.fits.filter((fit) => fit.estimator === name && fit.points > 1);
    const last = fits[fits.length - 1];
    if (last) accuracyDeg[name] = last.A.raw.accuracy.mean.deg;
  }
  // A person who aimed their nose at the dots says nothing of where their eyes were.
  const seen = log.mode === "gaze" ? lessonsOfDots(log) : [];
  return { format: CALIBRATION_FORMAT, sessionAt: log.startedAt, screen: log.screen, camera: log.camera, models: report.models, accuracyDeg, ...(seen.length ? { seen } : {}) };
}

/**
 * The estimator to follow the eyes with: the closest at the calibration's
 * validation among those that read the eyes alone. The ones that also take
 * the head's pose score better in the minute of their own calibration and
 * go far wrong afterwards: the head leaves the few poses it was fitted on.
 * In the first drift recording of a person, replayed with another session's
 * models, they missed by 40° and more where the eyes alone missed by 4° to 5°.
 */
export function bestEstimator(calibration: Calibration): string | null {
  // The iris fitted in the picture, where the calibration has it: noisier from frame to frame than the landmark
  // model's, and truer once a few frames are averaged (2.3 cm against 3.6 cm on 206 clicks of a person).
  if ("refined" in calibration.models) return "refined";
  let best: string | null = null;
  for (const [name, deg] of Object.entries(calibration.accuracyDeg)) {
    if (name.includes("head")) continue;
    if (name in calibration.models && (best === null || deg < calibration.accuracyDeg[best])) best = name;
  }
  return best;
}

/** A model moved so that these features, taken while one known place was looked at, answer that place. */
export function recentred(model: RidgeModel, features: number[][], target: Point): RidgeModel {
  return withOffset(model, features, [target.x, target.y]);
}

/** Where a model says the eyes are, in pixels of the calibration's screen. */
export function answer(model: RidgeModel, features: number[]): Point {
  const p = predict(model, features);
  return { x: p[0], y: p[1] };
}
