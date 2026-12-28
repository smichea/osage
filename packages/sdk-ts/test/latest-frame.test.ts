// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import { expect, it } from "vitest";
import { LatestFrame } from "../src/index.js";

it("replaces only the waiting snapshot and never posts an obsolete draw", () => {
  const calls: [number, bigint][] = [];
  const frames = new LatestFrame<number>((value, serial) => calls.push([value, serial]));
  expect(frames.submit(0)).toBe(false);
  expect(frames.submit(1)).toBe(false);
  let replaced = 0;
  for (let i = 2; i <= 512; i++) replaced += Number(frames.submit(i));
  expect(replaced).toBe(511);
  expect(frames.outstanding).toBe(2);
  expect(calls).toEqual([[0, 1n]]);
  expect(frames.complete(2n)).toBe(false);
  expect(frames.complete(1n)).toBe(true);
  expect(calls).toEqual([[0, 1n], [512, 2n]]);
  frames.submit(513);
  expect(frames.complete(1n)).toBe(false);
  expect(frames.complete(2n)).toBe(true);
  expect(calls.at(-1)).toEqual([513, 3n]);
  expect(frames.complete(3n)).toBe(true);
  expect(frames.outstanding).toBe(0);
});

it("discards pending work when a renderer is disposed or fails to accept a frame", () => {
  const frames = new LatestFrame<string>(() => {});
  frames.submit("old");
  frames.submit("pending");
  frames.close();
  expect(frames.complete(1n)).toBe(false);
  expect(frames.outstanding).toBe(0);
  expect(() => frames.submit("new")).toThrow("closed");

  const broken = new LatestFrame<number>(() => { throw new Error("worker unavailable"); });
  expect(() => broken.submit(5)).toThrow("unavailable");
  expect(broken.outstanding).toBe(0);
  expect(() => broken.submit(6)).toThrow("closed");
});
