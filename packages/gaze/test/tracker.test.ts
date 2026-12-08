// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// The tracker that follows the eyes live, fed by the simulated person: the
// dots of the calibration are what it starts from, a look at the middle
// moves its answers for a person who sits elsewhere, and a click teaches it.

import { describe, expect, it } from "vitest";
import type { FrameSource } from "../src/bench/source.ts";
import { type Gaze, Tracker } from "../src/bench/tracker.ts";
import { calibrationOf } from "../src/calibration.ts";
import type { FaceFrame } from "../src/frame.ts";
import { DEFAULT_SYNTHETIC, restAt, simulateSession, SyntheticFace } from "../src/synthetic.ts";

const calibration = calibrationOf(simulateSession({ seed: 1, protocol: { dotMs: 2000, moveMs: 0 } }));
const { pxPerCm, widthPx, heightPx } = calibration.screen;
const still = restAt(DEFAULT_SYNTHETIC, 60);
// Another day: the same person sits a little elsewhere.
const elsewhere = { ...still, x: still.x + 3, y: still.y - 1.5, z: still.z + 4 };

class Fed implements FrameSource {
  readonly kind = "synthetic" as const;
  readonly preview = null;
  onFrame: ((frame: FaceFrame) => void) | null = null;
  start = async (): Promise<{ width: number; height: number }> => calibration.camera;
  stop(): void {}
  shown(): void {}
}

/** A tracker and a way to make its person look somewhere for a while; answers the mean miss, in centimetres. */
async function following(pose = still) {
  const source = new Fed();
  const tracker = new Tracker(source, calibration, "geometry");
  const face = new SyntheticFace(DEFAULT_SYNTHETIC, 12);
  let last: Gaze | null = null;
  tracker.onGaze = (gaze) => (last = gaze);
  await tracker.start();
  let t = 1000;
  const look = (cm: [number, number], frames = 12): number => {
    let miss = 0;
    for (let i = 0; i < frames; i++) {
      t += 1000 / 15;
      source.onFrame!(face.frame(t, cm, pose));
      miss += Math.hypot(last!.raw!.x / pxPerCm - cm[0], last!.raw!.y / pxPerCm - cm[1]) / frames;
    }
    return miss;
  };
  const places: [number, number][] = [[10, 8], [40, 8], [26, 15], [12, 24], [42, 22]];
  const everywhere = (): number => places.reduce((sum, cm) => sum + look(cm), 0) / places.length;
  return { tracker, look, everywhere, now: () => t, places };
}

describe("the tracker, live", () => {
  it("follows the eyes from the calibration's dots alone", async () => {
    const { everywhere } = await following();
    expect(calibration.seen!.length).toBeGreaterThan(8);
    expect(everywhere()).toBeLessThan(1.5);
  });

  it("moves every answer by what it missed on the place looked at, and loses nothing learnt by it", async () => {
    const { tracker, look } = await following();
    const middle: [number, number] = [widthPx / 2 / pxPerCm, heightPx / 2 / pxPerCm];
    const corner: [number, number] = [12, 24];
    const before = look(corner, 30);
    // The person looks at the middle while the page is told they look 3 cm to its right and 2 cm below:
    // every answer must move by as much, which a miss measured elsewhere shows.
    const centred = tracker.recentre({ x: widthPx / 2 + 3 * pxPerCm, y: heightPx / 2 + 2 * pxPerCm }, 20);
    look(middle, 30);
    expect(await centred).toBeGreaterThan(0);
    expect(look(corner, 30)).toBeGreaterThan(before + 2.5);
    expect(look(corner, 30)).toBeLessThan(before + Math.hypot(3, 2) + 0.5);
    // Told the truth, it is back where it was.
    const again = tracker.recentre({ x: widthPx / 2, y: heightPx / 2 }, 20);
    look(middle, 30);
    await again;
    expect(look(corner, 30)).toBeLessThan(before + 0.5);
    expect(tracker.lessons).toHaveLength(0);
  });

  it("learns from clicks what sitting elsewhere does, and forgets them when asked while it keeps the dots", { timeout: 60000 }, async () => {
    const { tracker, look, everywhere, now, places } = await following(elsewhere);
    const before = everywhere();
    for (let round = 0; round < 9; round++) {
      for (const cm of places) {
        look(cm, 12);
        // The click comes a little after the eyes have settled: its frames are the half second before it.
        expect(await tracker.learn(now() + 100, { x: cm[0] * pxPerCm, y: cm[1] * pxPerCm })).not.toBeNull();
      }
    }
    expect(tracker.lessons).toHaveLength(45);
    // 1.9 cm before and 1.1 cm after, on the simulated person.
    expect(everywhere()).toBeLessThan(before - 0.5);
    tracker.teach([]);
    expect(tracker.lessons).toHaveLength(0);
    expect(everywhere()).toBeCloseTo(before, 0);
  });
});
