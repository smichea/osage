// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// What the pages keep between visits, in this browser only: the last
// calibration and the radius of the sharp disc. Nothing here leaves the machine.

import { type Calibration, CALIBRATION_FORMAT } from "../calibration.ts";
import type { Lesson } from "../drift.ts";
import { type Fovea, FOVEA_FORMAT } from "../fovea.ts";

const CALIBRATION_KEY = "osage-gaze-calibration";
const FOVEA_KEY = "osage-gaze-fovea";
const LESSONS_KEY = "osage-gaze-lessons";
const LIGHT_KEY = "osage-gaze-light-screen";

/** Whether the calibration is made on a light screen: yes unless the person chose the dark one. */
export const loadLight = (): boolean => localStorage.getItem(LIGHT_KEY) !== "no";
export const saveLight = (light: boolean): void => localStorage.setItem(LIGHT_KEY, light ? "yes" : "no");

function read<T extends { format: string }>(key: string, format: string): T | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
    return value && value.format === format ? value : null;
  } catch {
    return null;
  }
}

export const loadCalibration = (): Calibration | null => read<Calibration>(CALIBRATION_KEY, CALIBRATION_FORMAT);
export const saveCalibration = (calibration: Calibration): void => localStorage.setItem(CALIBRATION_KEY, JSON.stringify(calibration));
// The last word says what a lesson holds of the eyes (`eyesRead`): lessons kept when it held the estimator's own features are left behind.
const lessonsOf = (calibration: Calibration, estimator: string): string => `${calibration.sessionAt} ${estimator} look+irises`;
/** What the clicks taught, for one calibration and one estimator: another calibration starts from nothing. */
export function loadLessons(calibration: Calibration, estimator: string): Lesson[] {
  try {
    const kept = JSON.parse(localStorage.getItem(LESSONS_KEY) ?? "null") as { of: string; lessons: Lesson[] } | null;
    return kept && kept.of === lessonsOf(calibration, estimator) && Array.isArray(kept.lessons) ? kept.lessons : [];
  } catch {
    return [];
  }
}
/** The lessons as they are kept, for a file: `of` names the calibration, the estimator and what a lesson holds. */
export interface KeptLessons {
  of: string;
  lessons: Lesson[];
}

const lessonsFit = (kept: KeptLessons | null, calibration: Calibration): kept is KeptLessons => !!kept && typeof kept.of === "string" && kept.of.startsWith(`${calibration.sessionAt} `) && Array.isArray(kept.lessons) && kept.lessons.length > 0;

/** What the clicks taught for this calibration, whichever estimator it was; null when nothing was. */
export function keptLessons(calibration: Calibration): KeptLessons | null {
  try {
    const kept = JSON.parse(localStorage.getItem(LESSONS_KEY) ?? "null") as KeptLessons | null;
    return lessonsFit(kept, calibration) ? kept : null;
  } catch {
    return null;
  }
}

/** Puts back lessons read from a calibration's file; answers whether they were this calibration's. */
export function restoreLessons(kept: KeptLessons | null | undefined, calibration: Calibration): boolean {
  if (!lessonsFit(kept ?? null, calibration)) return false;
  localStorage.setItem(LESSONS_KEY, JSON.stringify({ of: kept!.of, lessons: kept!.lessons }));
  return true;
}

export const saveLessons = (calibration: Calibration, estimator: string, lessons: Lesson[]): void => localStorage.setItem(LESSONS_KEY, JSON.stringify({ of: lessonsOf(calibration, estimator), lessons }));

export const loadFovea = (): Fovea | null => read<Fovea>(FOVEA_KEY, FOVEA_FORMAT);
export const saveFovea = (fovea: Fovea): void => localStorage.setItem(FOVEA_KEY, JSON.stringify(fovea));
