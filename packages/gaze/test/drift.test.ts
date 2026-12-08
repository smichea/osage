// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// The drift measured on a simulated person whose head wanders: a truth that
// is known. It says the analysis finds a drift that comes from the head; it
// says nothing of where a real person's drift comes from.

import { describe, expect, it } from "vitest";
import { calibrationOf } from "../src/calibration.ts";
import { analyseDrift, clickSamples, correlation, CROSSED_FROM, DRIFT_FORMAT, type DriftRecording, formatDriftReport, Learner, LEARN_FROM, type Lesson } from "../src/drift.ts";
import type { FaceFrame } from "../src/frame.ts";
import { random } from "../src/protocol.ts";
import { DEFAULT_SYNTHETIC, restAt, simulateSession, SyntheticFace } from "../src/synthetic.ts";

const calibration = calibrationOf(simulateSession({ seed: 1, protocol: { dotMs: 2000, moveMs: 0 } }));

/** Five minutes of a click every three seconds, the head sliding sideways and coming nearer all the while, or staying. */
function recording(wanders: boolean): DriftRecording {
  const face = new SyntheticFace(DEFAULT_SYNTHETIC, 4);
  const chance = random(11);
  const rest = restAt(DEFAULT_SYNTHETIC, 60);
  const { pxPerCm } = calibration.screen;
  const frames: FaceFrame[] = [];
  const clicks: DriftRecording["clicks"] = [];
  let target: [number, number] = [26, 15];
  for (let t = 0; t < 300000; t += 1000 / 15) {
    const k = wanders ? t / 300000 : 0;
    // A slide with a sway on it, as a person settles into a chair.
    const pose = { ...rest, x: rest.x + 5 * k + 1.5 * Math.sin(t / 23000) * (wanders ? 1 : 0), z: rest.z - 6 * k, yaw: -5 * k, pitch: 4 * k + (wanders ? 1.5 * Math.sin(t / 31000) : 0) };
    if (Math.floor(t / 3000) !== Math.floor((t - 1000 / 15) / 3000)) target = [4 + 45 * chance(), 3 + 24 * chance()];
    frames.push(face.frame(t, target, pose));
    // The click comes two seconds into each target.
    if (Math.floor((t - 2000) / 3000) !== Math.floor((t - 2000 - 1000 / 15) / 3000) && t > 2000) clicks.push({ t, x: target[0] * pxPerCm, y: target[1] * pxPerCm });
  }
  return { format: DRIFT_FORMAT, startedAt: "2026-12-08T00:00:00.000Z", estimator: "geometry", model: calibration.models.geometry, screen: calibration.screen, camera: calibration.camera, frames, clicks, recentres: [] };
}

describe("correlation", () => {
  it("is one for a line, minus one for its opposite, nought for a constant", () => {
    expect(correlation([1, 2, 3], [2, 4, 6])).toBeCloseTo(1, 9);
    expect(correlation([1, 2, 3], [3, 2, 1])).toBeCloseTo(-1, 9);
    expect(correlation([1, 2, 3], [5, 5, 5])).toBe(0);
  });
});

describe("the drift of a simulated person whose head wanders", { timeout: 60000 }, () => {
  const moving = recording(true);
  const report = analyseDrift(moving);

  it("reads every click", () => {
    expect(clickSamples(moving)).toHaveLength(moving.clicks.length);
    expect(report.clicks).toBe(moving.clicks.length);
    expect(report.minutes).toBeGreaterThan(4.5);
  });

  it("is seen, grows with time, and moves with the head", () => {
    expect(report.asItWas.cm).toBeGreaterThan(2);
    expect(Math.hypot(report.perMinute.xCm, report.perMinute.yCm)).toBeGreaterThan(0.3);
    const strongest = Math.max(...report.correlations.slice(1).map((c) => Math.max(Math.abs(c.x), Math.abs(c.y))));
    expect(strongest).toBeGreaterThan(0.8);
  });

  it("is mostly taken away by the head alone, with no click needed once learnt", () => {
    expect(report.fromHead.cm).toBeLessThan(report.asItWas.cm / 2);
    expect(report.fromHead.cm).toBeLessThan(report.centredOnce.cm);
    expect(formatDriftReport(report)).toContain("corrected from the head alone");
  });
});

describe("what the page learns as the clicks come", { timeout: 60000 }, () => {
  it("takes most of the drift away, from the eyes and the head together", () => {
    const report = analyseDrift(recording(true));
    expect(report.learntAsItWent.cm).toBeLessThan(report.asItWas.cm / 2);
    expect(report.learntAsItWent.cm).toBeLessThan(report.lastClick.cm);
  });

  it("does no harm where there was nothing to learn", () => {
    const report = analyseDrift(recording(false));
    expect(report.learntAsItWent.cm).toBeLessThan(report.asItWas.cm + 0.3);
  });
});

describe("a simulated person whose head stays", { timeout: 60000 }, () => {
  it("shows no drift to speak of", () => {
    const report = analyseDrift(recording(false));
    expect(report.asItWas.cm).toBeLessThan(1.5);
    expect(Math.hypot(report.perMinute.xCm, report.perMinute.yCm)).toBeLessThan(0.1);
  });
});

describe("the learner of clicks", () => {
  // A made-up reading: two eyes that turn together and a head that turns two ways, read through fourteen and six
  // numbers that say much the same, as the real ones do; the place is bent in the eyes and turns with the head.
  const chance = random(21);
  const calibrated = { x: 900, y: 500 };
  const lesson = (): Lesson => {
    const across = chance() - 0.5;
    const down = chance() - 0.5;
    const yaw = chance() - 0.5;
    const pitch = chance() - 0.5;
    const features = Array.from({ length: 14 }, (_, i) => (i % 2 ? down : across) * (0.6 + 0.05 * i) + 0.01 * (chance() - 0.5));
    const head = Array.from({ length: 6 }, (_, i) => (i % 2 ? pitch : yaw) * (0.5 + 0.1 * i) + 0.01 * (chance() - 0.5));
    const target = {
      x: 960 + 900 * across + 500 * across * across + 700 * yaw + 600 * across * yaw,
      y: 540 + 700 * down + 400 * down * down + 500 * pitch + 500 * down * pitch,
    };
    return { features, head, target, error: { x: target.x - calibrated.x, y: target.y - calibrated.y } };
  };
  const lessons = Array.from({ length: 240 }, lesson);
  const fresh = Array.from({ length: 40 }, lesson);
  const miss = (learner: Learner): number => fresh.reduce((sum, l) => sum + Math.hypot(learner.place(l.features, l.head, calibrated).x - l.target.x, learner.place(l.features, l.head, calibrated).y - l.target.y), 0) / fresh.length;

  it("answers as the calibration does until a click has taught it, then moves that answer by the first clicks' miss", () => {
    const learner = new Learner();
    expect(learner.place(fresh[0].features, fresh[0].head, calibrated)).toEqual(calibrated);
    const few = lessons.slice(0, LEARN_FROM - 1);
    learner.learn(few);
    const last = few.slice(-5);
    const moved = learner.place(fresh[0].features, fresh[0].head, calibrated);
    expect(moved.x).toBeCloseTo(calibrated.x + last.reduce((sum, l) => sum + l.error.x, 0) / last.length, 9);
    learner.learn([]);
    expect(learner.place(fresh[0].features, fresh[0].head, calibrated)).toEqual(calibrated);
  });

  it("finds the bends and what the head does to them, once it has clicks enough", () => {
    const learner = new Learner();
    learner.learn(lessons.slice(0, CROSSED_FROM - 1));
    const straight = miss(learner);
    learner.learn(lessons);
    expect(miss(learner)).toBeLessThan(straight / 2);
    expect(miss(learner)).toBeLessThan(40);
    // The calibration's own answer no longer counts.
    expect(learner.place(fresh[0].features, fresh[0].head, { x: 0, y: 0 })).toEqual(learner.place(fresh[0].features, fresh[0].head, calibrated));
  });

  it("is not led astray by a head that stayed through the lessons and moves afterwards", () => {
    // The eyes alone say the place here; the head only jitters, then turns for good.
    const next = random(33);
    const still = Array.from({ length: 120 }, (): Lesson => {
      const across = next() - 0.5;
      const down = next() - 0.5;
      const features = Array.from({ length: 14 }, (_, i) => (i % 2 ? down : across) * (0.6 + 0.05 * i) + 0.01 * (next() - 0.5));
      const head = Array.from({ length: 6 }, () => 0.1 + 0.004 * (next() - 0.5));
      const target = { x: 960 + 900 * across + 60 * (next() - 0.5), y: 540 + 700 * down + 60 * (next() - 0.5) };
      return { features, head, target, error: { x: 0, y: 0 } };
    });
    const learner = new Learner();
    learner.learn(still);
    const turned = still.slice(0, 30).map((l) => ({ ...l, head: l.head.map((value) => value + 0.25) }));
    const miss = turned.reduce((sum, l) => sum + Math.hypot(learner.place(l.features, l.head, calibrated).x - l.target.x, learner.place(l.features, l.head, calibrated).y - l.target.y), 0) / turned.length;
    expect(miss).toBeLessThan(60);
  });
});
