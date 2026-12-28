// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import { expect, it, vi } from "vitest";
import { create, toBinary } from "@bufbuild/protobuf";
import { connect, frame, v0 } from "../src/index.js";
import { readAheadDatagrams } from "../src/session.js";

it("bounds pending reads and dispatches in issue order across a ring wrap", async () => {
  const reads: Array<(r: ReadableStreamReadResult<Uint8Array>) => void> = [];
  const delivered: number[] = [];
  const done = readAheadDatagrams({
    read: () => new Promise(resolve => reads.push(resolve)),
  }, bytes => {
    delivered.push(bytes[0]!);
    expect(reads.length - delivered.length).toBe(8);
  });
  expect(reads).toHaveLength(8);
  for (let i = 7; i >= 0; --i) reads[i]!({ done: false, value: Uint8Array.of(i) });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(delivered).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  reads[8]!({ done: false, value: Uint8Array.of(8) });
  await new Promise(resolve => setTimeout(resolve, 0));
  for (const resolve of reads.slice(9)) resolve({ done: true, value: undefined });
  await done;
  expect(delivered.at(-1)).toBe(8);
});

it("consumes all simultaneous read errors without delivering more packets", async () => {
  const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.error(new Error("closed")); } });
  await readAheadDatagrams(stream.getReader(), () => { throw Error("unexpected delivery"); });
});

it.each([false, true])("connect selects read-ahead %s and accepts only state datagrams", async ahead => {
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  let input!: ReadableStreamDefaultController<Uint8Array>;
  let requests = 0;
  const welcome = toBinary(v0.ServerMessageSchema, create(v0.ServerMessageSchema, {
    message: { case: "welcome", value: { sessionId: 1n } },
  }));
  let unlock!: () => void;
  class Transport {
    ready = Promise.resolve();
    closed = new Promise(() => {});
    datagrams = {
      maxDatagramSize: 1200,
      writable: new WritableStream({ write() { return new Promise<void>(resolve => { unlock = resolve; }); } }),
      readable: { getReader() {
        const reader = new ReadableStream<Uint8Array>({ start(c) { input = c; } }).getReader();
        return { read() { requests++; return reader.read(); } };
      } },
    };
    async createBidirectionalStream() {
      return {
        readable: new ReadableStream<Uint8Array>({ start(c) { stream = c; } }),
        writable: new WritableStream({ write() { stream.enqueue(frame(welcome)); } }),
      };
    }
    close() {}
  }
  vi.stubGlobal("WebTransport", Transport);
  try {
    const session = await connect("https://example.invalid", create(v0.HelloSchema),
      { transport: "webtransport", ...(ahead && { datagramReadAhead: true }) });
    expect(requests).toBe(ahead ? 8 : 1);
    expect(session.datagramDesiredSize).toBe(1);
    session.sendIntent(1n, 2n, 3, new Uint8Array());
    expect(session.datagramDesiredSize).toBe(0);
    await new Promise(resolve => setTimeout(resolve, 0));
    unlock();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(session.datagramDesiredSize).toBe(1);
    const received: string[] = [];
    session.onMessage(packet => received.push(packet.message.case ?? ""));
    input.enqueue(welcome);
    input.enqueue(Uint8Array.of(255));
    input.enqueue(toBinary(v0.ServerMessageSchema, create(v0.ServerMessageSchema, {
      message: { case: "state", value: { tick: 2n } },
    })));
    input.close();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(received).toEqual(["state"]);
    stream.close();
  } finally {
    vi.unstubAllGlobals();
  }
});
