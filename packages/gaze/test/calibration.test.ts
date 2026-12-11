// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// What a session leaves for the pages that follow the eyes.

import { describe, expect, it } from "vitest";
import { answer, bestEstimator, calibrationOf, lessonsOfDots, recentred } from "../src/calibration.ts";
import { Learner } from "../src/drift.ts";
import { ESTIMATORS } from "../src/features.ts";
import { DEFAULT_SYNTHETIC, restAt, simulateSession, SyntheticFace } from "../src/synthetic.ts";

// The simulated person has landmarks and no picture: nothing for the fitted iris to be fitted in.
const READ = ESTIMATORS.filter((estimator) => estimator.name !== "refined");

const log = simulateSession({ seed: 1, protocol: { dotMs: 2000, moveMs: 0 } });
const calibration = calibrationOf(log);
const aspect = log.camera.width / log.camera.height;

describe("the calibration a session leaves", () => {
  it("holds a model and an accuracy for every estimator, and survives being written down", () => {
    for (const estimator of READ) {
      expect(calibration.models[estimator.name]).toBeDefined();
      expect(calibration.accuracyDeg[estimator.name]).toBeGreaterThan(0);
    }
    expect(JSON.parse(JSON.stringify(calibration))).toEqual(calibration);
  });

  it("names the closest estimator among those that read the eyes alone", () => {
    expect(["look", "geometry"]).toContain(bestEstimator(calibration));
  });

  it("answers near a place looked at later", () => {
    const face = new SyntheticFace(DEFAULT_SYNTHETIC, 9);
    const frame = face.frame(0, [15, 20], restAt(DEFAULT_SYNTHETIC, 60));
    const geometry = ESTIMATORS.find((e) => e.name === "geometry")!;
    const at = answer(calibration.models.geometry, geometry.features(frame, aspect)!);
    const { pxPerCm } = calibration.screen;
    expect(Math.hypot(at.x / pxPerCm - 15, at.y / pxPerCm - 20)).toBeLessThan(2.5);
  });

  it("is put right by one look at a known place when the person sits elsewhere", () => {
    const rest = restAt(DEFAULT_SYNTHETIC, 60);
    const elsewhere = { ...rest, x: rest.x + 4, y: rest.y - 2 };
    const quiet = { ...DEFAULT_SYNTHETIC, jitter: 0, shapeNoise: 0, headJitterDeg: 0, headJitterCm: 0, fixationDeg: 0 };
    const face = new SyntheticFace(quiet, 3);
    const geometry = ESTIMATORS.find((e) => e.name === "geometry")!;
    const { pxPerCm, widthPx, heightPx } = calibration.screen;
    const features = (cm: [number, number]): number[] => geometry.features(face.frame(0, cm, elsewhere), aspect)!;
    const middle: [number, number] = [widthPx / 2 / pxPerCm, heightPx / 2 / pxPerCm];
    const model = recentred(calibration.models.geometry, [features(middle)], { x: widthPx / 2, y: heightPx / 2 });
    const miss = (m: typeof model, cm: [number, number]): number => {
      const at = answer(m, features(cm));
      return Math.hypot(at.x / pxPerCm - cm[0], at.y / pxPerCm - cm[1]);
    };
    expect(miss(model, middle)).toBeLessThan(1e-6);
    expect(miss(model, [12, 8])).toBeLessThan(miss(calibration.models.geometry, [12, 8]));
  });
});

describe("the dots of a session, kept as the first lessons", () => {
  it("are one lesson a dot, of the eyes, the head and the dot's place", () => {
    const seen = calibration.seen!;
    // Thirteen dots of calibration and nine of each validation.
    expect(seen).toHaveLength(31);
    expect(lessonsOfDots(log)).toEqual(seen);
    for (const lesson of seen) {
      expect(lesson.features).toHaveLength(14);
      expect(lesson.head).toHaveLength(6);
      expect(lesson.target.x).toBeGreaterThan(0);
      expect(lesson.target.x).toBeLessThan(log.screen.widthPx);
      expect(lesson.error).toEqual({ x: 0, y: 0 });
    }
  });

  it("are not kept of a person who aimed their nose at the dots", () => {
    expect(calibrationOf(simulateSession({ seed: 2, behaviour: { mode: "head" } })).seen).toBeUndefined();
  });

  it("are enough for the learner to follow the eyes on the dots of another session, with no click", () => {
    const learner = new Learner();
    learner.learn(calibration.seen!);
    const later = lessonsOfDots(simulateSession({ seed: 8, protocol: { dotMs: 2000, moveMs: 0 } }));
    const { pxPerCm } = calibration.screen;
    const nowhere = { x: 0, y: 0 };
    const miss = later.reduce((sum, l) => sum + Math.hypot(learner.place(l.features, l.head, nowhere).x - l.target.x, learner.place(l.features, l.head, nowhere).y - l.target.y), 0) / later.length / pxPerCm;
    expect(miss).toBeLessThan(1.5);
  });
});
