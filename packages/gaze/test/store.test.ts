// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// What the clicks taught, kept with its calibration: in the browser, and in
// the calibration's file, which must bring it back in a browser that has
// nothing.

import { beforeEach, describe, expect, it } from "vitest";
import { keptLessons, loadLessons, restoreLessons, saveLessons } from "../src/bench/store.ts";
import { calibrationOf } from "../src/calibration.ts";
import type { Lesson } from "../src/drift.ts";
import { simulateSession } from "../src/synthetic.ts";

const kept = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) },
  configurable: true,
});

const calibration = calibrationOf(simulateSession({ seed: 1, protocol: { dotMs: 2000, moveMs: 0 } }));
const other = { ...calibration, sessionAt: "2000-01-01T00:00:00.000Z" };
const lessons: Lesson[] = [1, 2, 3].map((k) => ({ features: [k, 2 * k], head: [k], target: { x: 10 * k, y: 20 * k }, error: { x: k, y: -k } }));

describe("the clicks' lessons, kept", () => {
  beforeEach(() => kept.clear());

  it("come back for their calibration and estimator, and for no other", () => {
    saveLessons(calibration, "look", lessons);
    expect(loadLessons(calibration, "look")).toEqual(lessons);
    expect(loadLessons(calibration, "geometry")).toEqual([]);
    expect(loadLessons(other, "look")).toEqual([]);
    expect(keptLessons(calibration)?.lessons).toEqual(lessons);
    expect(keptLessons(other)).toBeNull();
  });

  it("travel in the calibration's file to a browser that has nothing", () => {
    saveLessons(calibration, "look", lessons);
    const file = JSON.parse(JSON.stringify({ ...calibration, taught: keptLessons(calibration) ?? undefined }));
    kept.clear();
    expect(loadLessons(calibration, "look")).toEqual([]);
    const { taught, ...made } = file;
    expect(made).toEqual(calibration);
    expect(restoreLessons(taught, made)).toBe(true);
    expect(loadLessons(made, "look")).toEqual(lessons);
  });

  it("are not put back for another calibration, nor when the file holds none", () => {
    saveLessons(calibration, "look", lessons);
    const taught = keptLessons(calibration);
    kept.clear();
    expect(restoreLessons(taught, other)).toBe(false);
    expect(restoreLessons(undefined, calibration)).toBe(false);
    expect(loadLessons(calibration, "look")).toEqual([]);
    saveLessons(calibration, "look", []);
    expect(keptLessons(calibration)).toBeNull();
  });
});
