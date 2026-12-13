// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import { describe, expect, it } from "vitest";
import { FixationFilter } from "../src/filter.ts";
import type { Point } from "../src/frame.ts";
import { blockStats, median, percentile, pointStats, type Screen, toDeg } from "../src/metrics.ts";
import { BUDGETS, buildProtocol, CALIBRATION, protocolMs, random, VALIDATION } from "../src/protocol.ts";

const screen: Screen = { widthPx: 1920, heightPx: 1080, pxPerCm: 40, pxPerCmFrom: "card", distanceCm: 60 };

describe("the bench's figures", () => {
  it("measures accuracy to the middle of the samples and precision about it", () => {
    const samples: Point[] = [
      { x: 102, y: 204 },
      { x: 104, y: 204 },
      { x: 102, y: 204 },
      { x: 104, y: 204 },
    ];
    const stats = pointStats(samples, { x: 100, y: 200 })!;
    expect(stats.n).toBe(4);
    expect(stats.offset).toBeCloseTo(5, 9); // 3 across, 4 down
    expect(stats.spread).toBeCloseTo(1, 9);
    expect(stats.step).toBeCloseTo(2, 9);
    expect(pointStats([], { x: 0, y: 0 })).toBeNull();
  });

  it("turns a length on the screen into the angle it is seen under", () => {
    // 2.39 cm at 60 cm is 2.28°: the conversion of the validation study research/14 cites.
    expect(toDeg(2.39 * 40, screen)).toBeCloseTo(2.28, 2);
  });

  it("brings the targets of a block together, counting those never read", () => {
    const stats = blockStats([{ n: 10, offset: 40, spread: 8, step: 4 }, { n: 10, offset: 80, spread: 12, step: 6 }, null], 60, 15, screen);
    expect(stats.points).toBe(2);
    expect(stats.shown).toBe(3);
    expect(stats.accuracy.mean.px).toBeCloseTo(60, 9);
    expect(stats.accuracy.mean.cm).toBeCloseTo(1.5, 9);
    expect(stats.spread.px).toBeCloseTo(10, 9);
    expect(stats.loss).toBeCloseTo(0.25, 9);
    expect(median([5, 1, 3])).toBe(3);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
  });
});

describe("the dots a person is shown", () => {
  it("are the same for the same seed, and in another order for another", () => {
    expect(buildProtocol(4)).toEqual(buildProtocol(4));
    expect(buildProtocol(4)).not.toEqual(buildProtocol(5));
  });

  it("validate where no calibration target was, and last about two minutes", () => {
    for (const [x, y] of VALIDATION) expect(CALIBRATION.some(([cx, cy]) => cx === x && cy === y)).toBe(false);
    const steps = buildProtocol(1);
    expect(steps.filter((s) => s.kind === "dot" && s.block === "calibration")).toHaveLength(13);
    expect(steps.filter((s) => s.kind === "dot" && s.block === "validationA")).toHaveLength(9);
    expect(steps.filter((s) => s.kind === "dot" && s.block === "validationB")).toHaveLength(9);
    // Six movements of eight seconds, with words before them and before the dots that follow.
    const moves = steps.filter((s) => s.kind === "move");
    expect(moves).toHaveLength(6);
    for (const move of moves) expect(move.ms).toBe(8000);
    expect(steps[steps.indexOf(moves[0]) - 1].kind).toBe("pause");
    expect(steps[steps.indexOf(moves[5]) + 1].kind).toBe("pause");
    expect(protocolMs(steps)).toBe(31 * 2000 + 48000 + 5000 + 4000);
    // With no movement asked, the dots alone.
    const still = buildProtocol(1, { dotMs: 2000, moveMs: 0 });
    expect(still.every((s) => s.kind === "dot")).toBe(true);
    expect(still).toHaveLength(31);
  });

  it("calibrate with targets that cover the screen at every budget", () => {
    for (const budget of BUDGETS) {
      const used = CALIBRATION.slice(0, budget);
      expect(Math.min(...used.map(([x]) => x))).toBe(0.1);
      expect(Math.max(...used.map(([x]) => x))).toBe(0.9);
      expect(Math.min(...used.map(([, y]) => y))).toBe(0.1);
      expect(Math.max(...used.map(([, y]) => y))).toBe(0.9);
    }
  });
});

describe("the filter with two states", () => {
  const options = { windowMs: 400, minJump: 60, noiseGain: 3.5, holdMs: 500 };

  /** A rest at one place, a jump, a rest at another: 30 frames a second, noise of unit spread times `noise`. */
  function run(noise: number) {
    const next = random(11);
    const bell = () => Math.sqrt(-2 * Math.log(Math.max(next(), 1e-12))) * Math.cos(2 * Math.PI * next());
    const filter = new FixationFilter(options);
    const raw: Point[] = [];
    const out: (Point & { jumped: boolean })[] = [];
    for (let i = 0; i < 90; i++) {
      const at = i < 45 ? { x: 300, y: 300 } : { x: 900, y: 500 };
      const sample = { x: at.x + bell() * noise, y: at.y + bell() * noise };
      raw.push(sample);
      out.push(filter.push(i * 33.3, sample)!);
    }
    return { raw, out };
  }

  const spreadOf = (points: Point[]) => pointStats(points, points[0])!.spread;

  it("steadies a rest and still follows a jump within two frames", () => {
    const { raw, out } = run(12);
    // Resting: less than half the spread of what came in.
    expect(spreadOf(out.slice(15, 45))).toBeLessThan(spreadOf(raw.slice(15, 45)) / 2);
    // The jump is at frame 45: by frame 46 the answer is at the new place.
    expect(Math.hypot(out[44].x - 300, out[44].y - 300)).toBeLessThan(20);
    expect(out[46].jumped || out[45].jumped).toBe(true);
    expect(Math.hypot(out[46].x - 900, out[46].y - 500)).toBeLessThan(40);
    // A moving average of the same length would still be halfway.
    expect(spreadOf(out.slice(60, 90))).toBeLessThan(spreadOf(raw.slice(60, 90)) / 2);
  });

  it("does not follow one sample gone wrong", () => {
    const filter = new FixationFilter(options);
    let last = filter.push(0, { x: 300, y: 300 })!;
    for (let i = 1; i < 20; i++) last = filter.push(i * 33, { x: 300 + (i % 2), y: 300 })!;
    const wild = filter.push(20 * 33, { x: 1500, y: 900 })!;
    expect(Math.hypot(wild.x - last.x, wild.y - last.y)).toBeLessThan(1e-9);
    const back = filter.push(21 * 33, { x: 300, y: 300 })!;
    expect(Math.hypot(back.x - 300, back.y - 300)).toBeLessThan(2);
    expect(back.jumped).toBe(false);
  });

  it("holds its answer, marked stale, through frames that cannot be read, and forgets after a while", () => {
    const filter = new FixationFilter(options);
    expect(filter.push(0, null)).toBeNull();
    filter.push(33, { x: 300, y: 300 });
    const held = filter.push(66, null)!;
    expect(held.stale).toBe(true);
    expect(held.x).toBe(300);
    expect(filter.push(700, null)).toBeNull();
    const fresh = filter.push(733, { x: 900, y: 500 })!;
    expect(fresh.x).toBe(900);
    expect(fresh.stale).toBe(false);
  });
});
