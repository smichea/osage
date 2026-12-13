// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// The bench measured against a truth that is known: the simulated person.
// These tests say that the bench finds what is there; they say nothing of
// how well a real face is read.

import { describe, expect, it } from "vitest";
import { ESTIMATORS, irisDistanceCm } from "../src/features.ts";
import { analyse, type FitReport, formatReport, type Report } from "../src/session.ts";
import { DEFAULT_SYNTHETIC, restAt, simulateSession, SyntheticFace } from "../src/synthetic.ts";

// The simulated person has landmarks and no picture: nothing for the fitted iris to be fitted in.
const READ = ESTIMATORS.filter((estimator) => estimator.name !== "refined");

const fit = (report: Report, estimator: string, calibration: string): FitReport => {
  const found = report.fits.find((f) => f.estimator === estimator && f.calibration === calibration);
  if (!found) throw new Error(`no fit of ${estimator} from ${calibration}`);
  return found;
};

const still = restAt(DEFAULT_SYNTHETIC, 60);
const quiet = { jitter: 0, shapeNoise: 0, headJitterDeg: 0, headJitterCm: 0, fixationDeg: 0 };

describe("the simulated face", () => {
  it("is read by every estimator, and is as far as it was put", () => {
    const face = new SyntheticFace(DEFAULT_SYNTHETIC, 1);
    const frame = face.frame(0, [20, 10], still);
    expect(frame.points).toHaveLength(72);
    for (const estimator of READ) expect(estimator.features(frame, DEFAULT_SYNTHETIC.aspect)).not.toBeNull();
    // The camera sits in the screen's plane, a little above it: nearly the distance to the screen.
    expect(irisDistanceCm(frame, DEFAULT_SYNTHETIC.aspect, DEFAULT_SYNTHETIC.horizontalFovDeg)!).toBeGreaterThan(57);
    expect(irisDistanceCm(frame, DEFAULT_SYNTHETIC.aspect, DEFAULT_SYNTHETIC.horizontalFovDeg)!).toBeLessThan(63);
  });

  it("moves its irises with its eyes: left of the screen and right of it differ in the eye, not in the head", () => {
    const face = new SyntheticFace({ ...DEFAULT_SYNTHETIC, ...quiet }, 1);
    const geometry = ESTIMATORS.find((e) => e.name === "geometry")!;
    const head = ESTIMATORS.find((e) => e.name === "head")!;
    const left = face.frame(0, [5, 15], still);
    const right = face.frame(0, [48, 15], still);
    const a = geometry.features(left, DEFAULT_SYNTHETIC.aspect)!;
    const b = geometry.features(right, DEFAULT_SYNTHETIC.aspect)!;
    expect(Math.abs(a[0] - b[0])).toBeGreaterThan(0.1);
    expect(head.features(left, 1)).toEqual(head.features(right, 1));
  });

  it("cannot be read through a blink", () => {
    const face = new SyntheticFace(DEFAULT_SYNTHETIC, 1);
    const frame = face.frame(0, [20, 10], still, true);
    expect(ESTIMATORS.find((e) => e.name === "geometry")!.features(frame, DEFAULT_SYNTHETIC.aspect)).toBeNull();
    expect(ESTIMATORS.find((e) => e.name === "head")!.features(frame, DEFAULT_SYNTHETIC.aspect)).not.toBeNull();
  });
});

describe("a session of the simulated person, measured", () => {
  const log = simulateSession({ seed: 1 });
  const report = analyse(log);

  it("is the same measured twice, and the same once written down and read again", () => {
    expect(analyse(log)).toEqual(report);
    expect(analyse(JSON.parse(JSON.stringify(log)))).toEqual(report);
    expect(simulateSession({ seed: 1 })).toEqual(log);
  });

  it("reports every estimator at every calibration budget", () => {
    expect(report.fits).toHaveLength(READ.length * 3);
    for (const f of report.fits) {
      expect(f.A.raw.points).toBe(9);
      expect(f.B.raw.points).toBe(9);
    }
    const text = formatReport(report);
    for (const estimator of READ) expect(text).toContain(estimator.name);
  });

  it("finds where the eyes are, far better than answering the middle of the screen", () => {
    expect(report.centre.A.cm).toBeGreaterThan(10);
    for (const name of ["look", "geometry"]) {
      expect(fit(report, name, "13 targets").A.raw.accuracy.mean.cm).toBeLessThan(1.5);
    }
    // The head alone does not say where the eyes are when the eyes do the pointing.
    expect(fit(report, "head", "13 targets").A.raw.accuracy.mean.cm).toBeGreaterThan(8);
  });

  it("sees the drift a moved head brings", () => {
    const geometry = fit(report, "geometry", "13 targets");
    expect(geometry.drift.cm).toBeGreaterThan(0.5);
    expect(geometry.B.raw.accuracy.mean.cm).toBeCloseTo(geometry.A.raw.accuracy.mean.cm + geometry.drift.cm, 9);
  });

  it("is steadier filtered than not, on the same targets", () => {
    for (const f of report.fits) {
      if (f.estimator === "head") continue;
      expect(f.A.filtered.step.px).toBeLessThan(f.A.raw.step.px / 2);
      expect(f.A.filtered.spread.px).toBeLessThan(f.A.raw.spread.px);
      // Steadier, and no further from the target for it.
      expect(f.A.filtered.accuracy.mean.px).toBeLessThan(f.A.raw.accuracy.mean.px + 0.3 * report.screen.pxPerCm);
    }
  });

  it("counts the frames it could not read", () => {
    // A blink of 150 ms every 4 s.
    expect(report.frames.eyesUnread).toBeGreaterThan(0.02);
    expect(report.frames.eyesUnread).toBeLessThan(0.06);
    expect(report.frames.noFace).toBe(0);
    expect(report.frames.perSecond).toBeCloseTo(30, 0);
    expect(report.distance.irisCm!).toBeGreaterThan(55);
    expect(report.distance.irisCm!).toBeLessThan(65);

    const lossy = analyse(simulateSession({ seed: 1, behaviour: { faceLost: 0.2 } }));
    expect(lossy.frames.noFace).toBeGreaterThan(0.15);
    expect(lossy.frames.noFace).toBeLessThan(0.25);
    expect(fit(lossy, "geometry", "13 targets").A.raw.loss).toBeGreaterThan(0.15);
  });

  it("is worse for worse landmarks", () => {
    const noisy = analyse(simulateSession({ seed: 1, synthetic: { jitter: 0.02 } }));
    expect(fit(noisy, "geometry", "13 targets").A.raw.spread.cm).toBeGreaterThan(2 * fit(report, "geometry", "13 targets").A.raw.spread.cm);
  });
});

describe("a simulated person with no noise and a head that stays", () => {
  const report = analyse(simulateSession({ seed: 3, synthetic: quiet, behaviour: { blinkEveryMs: 0, restAfter: still } }));

  it("is found within a centimetre by the irises, with no drift to speak of", () => {
    const geometry = fit(report, "geometry", "13 targets");
    expect(geometry.A.raw.accuracy.mean.cm).toBeLessThan(1);
    expect(Math.abs(geometry.drift.cm)).toBeLessThan(0.5);
    expect(report.frames.eyesUnread).toBe(0);
  });
});

describe("a session with no movement of the head asked", () => {
  const report = analyse(simulateSession({ seed: 4, protocol: { dotMs: 2000, moveMs: 0 } }));

  it("says so, and its second validation is the first one again", () => {
    expect(report.headMoved).toBe(false);
    expect(analyse(simulateSession({ seed: 4 })).headMoved).toBe(true);
    expect(formatReport(report)).toContain("no movement asked");
    expect(Math.abs(fit(report, "geometry", "13 targets").drift.cm)).toBeLessThan(0.5);
  });
});

describe("a simulated person who points with the head", () => {
  const report = analyse(simulateSession({ seed: 2, behaviour: { mode: "head" } }));

  it("is found by the head alone", () => {
    expect(report.mode).toBe("head");
    expect(fit(report, "head", "13 targets").A.raw.accuracy.mean.cm).toBeLessThan(2);
  });
});

describe("a second session, started from the first one's models", () => {
  const first = analyse(simulateSession({ seed: 1 }));
  // Another day: the same person sits a little elsewhere.
  const elsewhere = { ...still, x: still.x + 3, y: still.y - 1.5, z: still.z + 4 };
  const second = simulateSession({ seed: 5, behaviour: { rest: elsewhere, restAfter: elsewhere } });
  const report = analyse(second, { prior: first.models });

  it("is scored as it was and moved by one target, and one target helps", () => {
    const asItWas = fit(report, "geometry", "an earlier session, as it was");
    const moved = fit(report, "geometry", "an earlier session, moved by one target");
    expect(asItWas.points).toBe(0);
    expect(moved.points).toBe(1);
    expect(moved.A.raw.accuracy.mean.cm).toBeLessThan(asItWas.A.raw.accuracy.mean.cm);
    // … and the session's own fits are still there.
    expect(fit(report, "geometry", "13 targets").points).toBe(13);
  });
});
