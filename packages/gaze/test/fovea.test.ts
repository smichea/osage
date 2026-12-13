// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import { describe, expect, it } from "vitest";
import { calibrationOf } from "../src/calibration.ts";
import { AT_OUTER, distanceKeeping, foveaOf, kept, levelAt, rings } from "../src/fovea.ts";
import { simulateSession } from "../src/synthetic.ts";

const falloff = { inner: 2, outer: 6 };

describe("what is kept at a distance from the gaze", () => {
  it("is all of it within the inner radius, a tenth at the outer, and ever less beyond", () => {
    expect(kept(0, falloff)).toBe(1);
    expect(kept(2, falloff)).toBe(1);
    expect(kept(6, falloff)).toBeCloseTo(AT_OUTER, 12);
    expect(kept(4, falloff)).toBeGreaterThan(kept(5, falloff));
    expect(kept(12, falloff)).toBeLessThan(0.001);
    // A Gaussian: flat where it leaves the inner radius, no edge to see.
    expect(kept(2.1, falloff)).toBeGreaterThan(0.99);
  });

  it("is a plain disc when the two radii are one", () => {
    expect(kept(3, { inner: 3, outer: 3 })).toBe(1);
    expect(kept(3.01, { inner: 3, outer: 3 })).toBe(0);
  });

  it("is undone by its inverse", () => {
    for (const share of [0.9, 0.5, 0.1, 0.01]) expect(kept(distanceKeeping(share, falloff), falloff)).toBeCloseTo(share, 9);
    expect(distanceKeeping(1, falloff)).toBe(2);
  });
});

describe("the curve in steps", () => {
  it("starts whole at the inner radius, ends at the outer, each ring where the last one stopped", () => {
    const steps = rings(5, falloff);
    expect(steps[0]).toMatchObject({ lost: 0, from: 2 });
    expect(steps[4].lost).toBe(1);
    expect(steps[4].from).toBeCloseTo(6, 9);
    for (let k = 1; k < steps.length; k++) expect(steps[k].from).toBeCloseTo(steps[k - 1].to, 9);
  });

  it("gives the finest level within the inner radius and the coarsest far away", () => {
    expect(levelAt(1, falloff, 8)).toBe(7);
    expect(levelAt(6, falloff, 8)).toBe(1);
    expect(levelAt(20, falloff, 8)).toBe(0);
  });
});

describe("the radii a person keeps", () => {
  it("are recorded as sizes and as angles, with the error of what placed the disc", () => {
    const calibration = calibrationOf(simulateSession({ seed: 1, protocol: { dotMs: 2000, moveMs: 0 } }));
    const fovea = foveaOf({ inner: 2, outer: 6 }, calibration, "geometry", "text", "2026-12-08T00:00:00.000Z");
    expect(fovea.innerCm).toBe(2);
    // atan(2 / 60) and atan(6 / 60)
    expect(fovea.innerDeg).toBeCloseTo(1.91, 2);
    expect(fovea.outerDeg).toBeCloseTo(5.71, 2);
    expect(fovea.estimatorAccuracyDeg).toBeGreaterThan(0);
    expect(foveaOf(falloff, calibration, "pointer", "scene", "2026-12-08T00:00:00.000Z").estimatorAccuracyDeg).toBeNull();
  });
});

describe("letters swapped away from the gaze", () => {
  it("leaves a word whole where everything is kept and swaps every letter that has a like where nothing is", async () => {
    const { swapped, SWAPS } = await import("../src/letters.ts");
    const thresholds = [0.1, 0.5, 0.9, 0.3, 0.7, 0.2];
    expect(swapped("Mental", 1, thresholds)).toBe("Mental");
    expect(swapped("Mental", 0, thresholds)).toBe("Namlet");
    // A letter gone at some distance is still gone further away.
    expect(swapped("Mental", 0.4, thresholds)).toBe("Mamtel");
    expect(swapped("1975,", 0, thresholds)).toBe("1975,");
    for (const [from, to] of Object.entries(SWAPS)) expect(to).not.toBe(from);
  });
});
