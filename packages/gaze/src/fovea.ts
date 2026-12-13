// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// How much of something is kept at a distance from the place looked at:
// all of it within an inner radius, then less along a Gaussian that leaves a
// tenth at an outer radius. The same curve serves the blur of a text or a
// picture and the number of faces of a scene.

import type { Calibration } from "./calibration.ts";
import { toDeg } from "./metrics.ts";

export interface Falloff {
  /** Within this distance of the gaze everything is kept. */
  inner: number;
  /** At this distance a tenth is kept. Not less than `inner`. */
  outer: number;
}

/** What is left at the outer radius. */
export const AT_OUTER = 0.1;

const width = (falloff: Falloff): number => Math.max(0, falloff.outer - falloff.inner) / Math.sqrt(2 * Math.log(1 / AT_OUTER));

/** The share kept at a distance from the gaze, from 1 down towards 0. Distances and radii in the same unit. */
export function kept(distance: number, falloff: Falloff): number {
  if (distance <= falloff.inner) return 1;
  const sigma = width(falloff);
  if (sigma === 0) return 0;
  return Math.exp(-((distance - falloff.inner) ** 2) / (2 * sigma * sigma));
}

/** The distance at which a share is kept: the inverse of `kept`, for shares from 1 down to but not 0. */
export function distanceKeeping(share: number, falloff: Falloff): number {
  if (share >= 1) return falloff.inner;
  return falloff.inner + width(falloff) * Math.sqrt(-2 * Math.log(Math.max(share, 1e-6)));
}

/**
 * Rings that stand for the curve when a quantity comes only in steps, as a
 * blur made of a few layers does. Step `k` of `steps` loses `(1 - AT_OUTER) * k / (steps - 1)`:
 * the first is whole within the inner radius, the last is what there is
 * from the outer radius on. Each step shows wholly up to `from` and has
 * faded into the next by `to`.
 */
export function rings(steps: number, falloff: Falloff): { lost: number; from: number; to: number }[] {
  const out: { lost: number; from: number; to: number }[] = [];
  for (let k = 0; k < steps; k++) {
    const lost = k === steps - 1 ? 1 : ((1 - AT_OUTER) * k) / (steps - 1);
    const next = ((1 - AT_OUTER) * (k + 1)) / (steps - 1);
    out.push({ lost, from: distanceKeeping(1 - ((1 - AT_OUTER) * k) / (steps - 1), falloff), to: k === steps - 1 ? Infinity : distanceKeeping(1 - next, falloff) });
  }
  return out;
}

/** Which of `levels` levels of detail, 0 the coarsest, something at this distance gets. */
export function levelAt(distance: number, falloff: Falloff, levels: number): number {
  return Math.round(kept(distance, falloff) * (levels - 1));
}

export const FOVEA_FORMAT = "osage-gaze-fovea/2";

export type Experiment = "text" | "image" | "pointer" | "scene" | "letters";

/** The two radii a person chose, as sizes on the screen and as angles at the eye. */
export interface Fovea {
  format: typeof FOVEA_FORMAT;
  savedAt: string;
  /** In which experiment the radii were chosen. */
  chosenOn: Experiment;
  innerCm: number;
  outerCm: number;
  innerDeg: number;
  outerDeg: number;
  distanceCm: number;
  /** The estimator that placed the disc, and its accuracy at the calibration's validation: the radii hold that error too. */
  estimator: string;
  estimatorAccuracyDeg: number | null;
}

export function foveaOf(falloffCm: Falloff, calibration: Calibration, estimator: string, chosenOn: Experiment, savedAt: string): Fovea {
  const round = (value: number): number => Math.round(value * 100) / 100;
  const deg = (cm: number): number => round(toDeg(cm * calibration.screen.pxPerCm, calibration.screen));
  return {
    format: FOVEA_FORMAT,
    savedAt,
    chosenOn,
    innerCm: round(falloffCm.inner),
    outerCm: round(falloffCm.outer),
    innerDeg: deg(falloffCm.inner),
    outerDeg: deg(falloffCm.outer),
    distanceCm: calibration.screen.distanceCm,
    estimator,
    estimatorAccuracyDeg: estimator in calibration.accuracyDeg ? round(calibration.accuracyDeg[estimator]) : null,
  };
}
