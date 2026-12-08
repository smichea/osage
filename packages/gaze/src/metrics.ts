// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// What the bench reports, with the definitions written down: figures of
// gaze trackers are only comparable when these are the same (Dunn et al.,
// minimal reporting guideline; research/14, "Oracle").

import type { Point } from "./frame.ts";

/** The screen a session was run on. */
export interface Screen {
  widthPx: number;
  heightPx: number;
  /** CSS pixels in a centimetre of the screen. */
  pxPerCm: number;
  /** How `pxPerCm` was found: a card held to the screen, or the 96 per inch a browser pretends. */
  pxPerCmFrom: "card" | "assumed";
  /** How far the eyes are from the screen, in centimetres, as the person said. */
  distanceCm: number;
}

export const ASSUMED_PX_PER_CM = 96 / 2.54;

export const toCm = (px: number, screen: Screen): number => px / screen.pxPerCm;

/** The angle a length on the screen is seen under, from straight before it, in degrees. */
export const toDeg = (px: number, screen: Screen): number => (Math.atan(toCm(px, screen) / screen.distanceCm) * 180) / Math.PI;

/** One target looked at: where the estimates fell. All in pixels. */
export interface PointStats {
  /** Samples the figures are made of. */
  n: number;
  /** Accuracy: from the target to the middle of the samples. */
  offset: number;
  /** Precision: the spread of the samples about their own middle, root mean square. */
  spread: number;
  /** Precision, sample to sample: root mean square of the steps between following samples. */
  step: number;
}

export function pointStats(samples: Point[], target: Point): PointStats | null {
  const n = samples.length;
  if (n === 0) return null;
  let mx = 0;
  let my = 0;
  for (const s of samples) {
    mx += s.x / n;
    my += s.y / n;
  }
  let spread = 0;
  for (const s of samples) spread += ((s.x - mx) ** 2 + (s.y - my) ** 2) / n;
  let step = 0;
  for (let i = 1; i < n; i++) step += ((samples[i].x - samples[i - 1].x) ** 2 + (samples[i].y - samples[i - 1].y) ** 2) / (n - 1);
  return { n, offset: Math.hypot(mx - target.x, my - target.y), spread: Math.sqrt(spread), step: n > 1 ? Math.sqrt(step) : 0 };
}

export function median(values: number[]): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export const mean = (values: number[]): number => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : NaN);

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

/** A length three ways: as measured, and as it is on the desk and in the eye. */
export interface Length {
  px: number;
  cm: number;
  deg: number;
}

export const length = (px: number, screen: Screen): Length => ({ px, cm: toCm(px, screen), deg: toDeg(px, screen) });

/** A block of targets: the figures of its points, brought together. */
export interface BlockStats {
  /** Targets with samples, of those shown. */
  points: number;
  shown: number;
  /** Accuracy over the targets: mean and median of their offsets. */
  accuracy: { mean: Length; median: Length };
  /** Precision over the targets: medians of their spreads and of their steps. */
  spread: Length;
  step: Length;
  /** The share of the camera's frames, while the targets were up, that could not be read. */
  loss: number;
}

export function blockStats(points: (PointStats | null)[], frames: number, unread: number, screen: Screen): BlockStats {
  const seen = points.filter((p): p is PointStats => p !== null);
  const offsets = seen.map((p) => p.offset);
  return {
    points: seen.length,
    shown: points.length,
    accuracy: { mean: length(mean(offsets), screen), median: length(median(offsets), screen) },
    spread: length(median(seen.map((p) => p.spread)), screen),
    step: length(median(seen.map((p) => p.step)), screen),
    loss: frames ? unread / frames : NaN,
  };
}
