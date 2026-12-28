// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import { create, toBinary } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { TransformSchema } from "../src/gen/osage/components/v1/components_pb.js";
import { ServerMessageSchema, WelcomeSchema, type ServerMessage } from "../src/gen/osage/v0/protocol_pb.js";
import { WalkingPoses, type WalkingOptions } from "../src/walking-poses.js";
import { types, World } from "../src/world.js";

const id = 2n ** 61n + 42n, epoch = 2n ** 60n;
const options: WalkingOptions = { tickRateHz: 30, cycleMetres: 1, maxSpeed: 3, maxGapTicks: 4,
  delayTicks: 2, include: (entity) => entity === id };
const at = (tick: number) => tick * 1000 / 30;
const component = (x: number, z = 0, yaw = 0) => ({
  type: 1, value: toBinary(TransformSchema, create(TransformSchema, {
    translation: { x, y: 1, z }, rotation: { w: Math.cos(yaw / 2), y: Math.sin(yaw / 2) },
  })),
});

function track(extra: Partial<WalkingOptions> = {}) {
  const world = new World(create(WelcomeSchema, { schemas: { types: [{ id: 1, name: types.transform }] } }));
  const poses = new WalkingPoses({ ...options, ...extra });
  function accept(message: ServerMessage, t: number) {
    poses.observe(world, world.apply(message), at(t));
  }
  return {
    world, poses,
    enter(t: number, x: number, yaw = 0, receipt = t) {
      accept(create(ServerMessageSchema, { message: { case: "entityEnter",
        value: { entity: id, snapshotTick: epoch + BigInt(t), components: [component(x, 0, yaw)] } } }), receipt);
    },
    update(t: number, x: number, z = 0, yaw = 0, receipt = t, entity = id) {
      accept(create(ServerMessageSchema, { message: { case: "state",
        value: { tick: epoch + BigInt(t), values: [{ entity, component: component(x, z, yaw) }] } } }), receipt);
    },
    replace(x: number) {
      accept(create(ServerMessageSchema, { message: { case: "componentChanged",
        value: { entity: id, component: component(x) } } }), 8);
    },
    leave() {
      accept(create(ServerMessageSchema, { message: { case: "entityLeave", value: { entity: id } } }), 10);
    },
  };
}

describe("WalkingPoses", () => {
  it("uses the retained component's clock through refresh, unrelated State, replacement and re-entry", () => {
    const { world, poses, enter, update, replace, leave } = track();
    enter(1, 0);
    update(4, 0.12);
    enter(2, 4, 0, 5);
    update(3, 16, 0, 0, 6);
    update(1000, 42, 0, 0, 7, id + 1n);
    expect(world.tick).toBe(epoch + 1000n);
    expect(world.transformTick(id)).toBe(epoch + 4n);
    expect(poses.latestTick).toBe(epoch + 4n);
    expect(poses.sample(at(7))[0].phase).toBeCloseTo(0.12);
    replace(8);
    expect(world.transformTick(id)).toBeUndefined();
    expect(poses.size).toBe(0);
    update(8, 2);
    leave();
    expect(world.transformTick(id)).toBeUndefined();
    expect(poses.sample(at(10))).toEqual([]);
    enter(11, 2.1);
    expect(poses.sample(at(11))[0].phase).toBe(0);
  });

  it("follows the short yaw arc and confirmed travel through a turn, even if all earlier draws were skipped", () => {
    const { poses, enter, update } = track({ initialPhase: () => 0.97 });
    enter(0, 0, Math.PI - 0.1);
    update(1, 0.04, 0, 0);
    update(1, 0.06, 0, -Math.PI + 0.1);
    update(2, 0.06, 0.04, -Math.PI / 2);
    const first = poses.sample(at(2.5))[0];
    expect(first.id).toBe(id);
    expect(first.x).toBeCloseTo(0.03);
    expect(Math.abs(first.yaw)).toBeCloseTo(Math.PI);
    expect(Math.abs(first.phase - Math.round(first.phase))).toBeLessThan(1e-6);
    expect(poses.sample(at(3.5))[0].phase).toBeCloseTo(0.05);
    const stopped = poses.sample(at(200))[0];
    expect(stopped.phase).toBeCloseTo(0.07);
    expect(stopped.z).toBeCloseTo(0.04);
    expect(first.x).toBeCloseTo(0.03);
  });

  it("establishes a new baseline across gaps and teleports and forgets malformed poses", () => {
    const { poses, enter, update } = track();
    enter(0, 0);
    update(1, 0.04);
    update(9, 0.05);
    expect(poses.sample(at(9))[0].phase).toBeCloseTo(0.04);
    update(10, -5);
    expect(poses.sample(at(10))[0].x).toBe(-5);
    expect(poses.sample(at(10))[0].phase).toBeCloseTo(0.04);
    update(11, NaN);
    expect(poses.size).toBe(0);
    update(12, -5.02);
    expect(poses.sample(at(12))[0].phase).toBe(0);
  });

  it("keeps stance through sparse stationary refreshes and resumes from the confirmed step", () => {
    const { poses, enter, update } = track();
    enter(0, 0);
    update(1, 0.04);
    const stopped = poses.sample(at(4))[0];
    for (const t of [30, 30, 60]) {
      update(t, 0.04);
      expect(poses.sample(at(t))[0]).toEqual(stopped);
    }
    update(61, 0.08);
    expect(poses.sample(at(65))[0].phase).toBeCloseTo(0.08);
  });

  it("keeps the first 17 mm of a walk for every start offset with five-tick refreshes", () => {
    // At 7 Hz on a 30 Hz region the listener first moves at update 9.
    // The full region keyframe alone covers only five starting offsets.
    const misses = (period?: number) => {
      let missed = 0;
      for (let t = 0; t < 30; ++t) {
        const { poses, enter, update } = track({ maxGapTicks: 5 });
        enter(t, 0);
        for (let n = t + 1; n < t + 9; ++n) {
          const tick = epoch + BigInt(n);
          if (tick % 30n === 0n || (period && tick % BigInt(period) === id % BigInt(period))) update(n, 0);
        }
        update(t + 9, 0.013, -0.011);
        const first = poses.sample(at(t + 12))[0];
        expect(first.x).toBeCloseTo(0.013, 6);
        if (first.phase === 0) ++missed;
        else expect(first.phase).toBeCloseTo(Math.hypot(0.013, 0.011), 6);
      }
      return missed;
    };
    expect(misses()).toBe(25);
    expect(misses(5)).toBe(0);
    expect(misses(1)).toBe(0);
  });

  it("rejects unusable clocks and stride settings", () => {
    for (const bad of [{ cycleMetres: 0 }, { tickRateHz: NaN }, { delayTicks: -1 },
      { delayTicks: 33 }, { maxSpeed: Infinity }, { maxGapTicks: 0 }]) {
      expect(() => track(bad)).toThrow(RangeError);
    }
    expect(() => track().poses.sample(Infinity)).toThrow(RangeError);
  });

  for (const hz of [30, 60, 120]) {
    it(`compares held and buffered positions at ${hz} Hz through one tick of jitter`, () => {
      const trials = [0, 2, 3].map((delayTicks) => {
        const { poses, enter, update } = track({ delayTicks });
        enter(0, 0);
        const ratio = hz / 30;
        let next = 1, last = 0, held = 0, peak = 0, error = 0, lag = 0;
        for (let frame = 0; frame <= 63 * ratio; ++frame) {
          const time = frame / ratio;
          while (next + Number(next % 13 === 5) <= time) {
            update(next, next * 0.04, 0, 0, next + Number(next % 13 === 5));
            ++next;
          }
          const { x, phase } = poses.sample(at(time))[0];
          if (time > 3) {
            if (x === last) ++held;
            peak = Math.max(peak, (x - last) * hz);
            lag = Math.max(lag, time * 0.04 - x);
            error = Math.max(error, Math.abs(x - (time - delayTicks) * 0.04));
            expect(Math.abs(x - phase - Math.round(x - phase))).toBeLessThan(1e-6);
          }
          last = x;
        }
        return { delayTicks, held, peak, error, lag };
      });
      const [hold, two, three] = trials;
      expect(two.held).toBe(0);
      expect(hold.held).toBeGreaterThan(two.held);
      expect(hold.peak).toBeGreaterThan(two.peak * 1.9);
      expect(two.peak).toBeCloseTo(1.2, 4);
      expect(two.error).toBeLessThan(1e-6);
      expect(two.lag).toBeCloseTo(0.08);
      expect(three.lag).toBeCloseTo(0.12);
      expect(three.held).toBe(0);
    });
  }
});
