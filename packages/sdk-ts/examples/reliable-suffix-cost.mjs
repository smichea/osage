// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Replay a frozen ordered stream per receiver. No network, simulation or rendering runs here.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fromBinary, toBinary } from "@bufbuild/protobuf";
import { FrameReader, v0 } from "../dist/index.js";
import { ComponentBases } from "../dist/suffix.js";

const directory = process.argv[2];
if (!directory || !process.threadCpuUsage) throw new Error("expected a corpus directory and Node with threadCpuUsage");
const report = JSON.parse(readFileSync(join(directory, "capture.json")));
const schema = v0.ServerMessageSchema;

function readFrames(name) {
  const reader = new FrameReader();
  reader.push(readFileSync(name));
  const frames = [];
  for (let packet; (packet = reader.next());) frames.push(packet);
  assert.equal(reader.bufferedBytes, 0);
  return frames;
}

function loadStream(socket) {
  const { file, display, seed_messages: seed } = socket.corpus;
  const absolute = readFrames(join(directory, "source", file));
  const compact = readFrames(join(directory, "compact", file));
  assert.equal(absolute.length, compact.length);
  const decoder = new ComponentBases([display]);
  const parsed = [absolute, compact].map(frames => frames.map(frame => fromBinary(schema, frame)));
  for (let i = 0; i < absolute.length; i++) {
    const packet = decoder.expand(parsed[1][i]);
    assert.ok(Buffer.from(toBinary(schema, packet)).equals(absolute[i]), `${file} frame ${i}`);
  }
  return { display, seed, wire: [absolute.slice(seed), compact.slice(seed)],
    previous: parsed[1].slice(0, seed), decoded: parsed.map(frames => frames.slice(seed)) };
}

function measure(streams, reps, compact, parseWire) {
  const jobs = [];
  for (let r = 0; r < reps; r++) {
    for (const stream of streams) {
      const decoder = compact ? new ComponentBases([stream.display]) : undefined;
      if (decoder) for (const packet of stream.previous) decoder.expand(packet);
      const data = (parseWire ? stream.wire : stream.decoded)[Number(compact)];
      jobs.push({ decoder, data });
    }
  }
  let consumed = 0;
  const wallStart = process.hrtime.bigint();
  const processStart = process.cpuUsage();
  const threadStart = process.threadCpuUsage();
  for (const { decoder, data } of jobs) {
    for (const input of data) {
      let packet = parseWire ? fromBinary(schema, input) : input;
      if (decoder) packet = decoder.expand(packet);
      const value = packet.message.value.component.value;
      consumed += value.length + value[0] + value[value.length - 1];
    }
  }
  const thread = process.threadCpuUsage(threadStart);
  const cpu = process.cpuUsage(processStart);
  return {
    cpu_ns: (thread.user + thread.system) * 1000, process_cpu_ns: (cpu.user + cpu.system) * 1000,
    wall_ns: Number(process.hrtime.bigint() - wallStart), consumed,
  };
}

for (const cell of report.cells) {
  const streams = cell.sockets.map(loadStream);
  const messages = streams.reduce((sum, s) => sum + s.wire[0].length, 0);
  for (const parseWire of [false, true]) {
    let reference;
    for (let round = 0; round < 9; round++) {
      for (const compact of [round % 2 === 0, round % 2 !== 0]) {
        // The non-negotiated expansion path is only a consumer loop. Use a larger batch
        // so thread CPU accounting can resolve even this inexpensive control.
        const targetMessages = !compact && !parseWire ? 2_400_000 : 24_000;
        const reps = Math.ceil(targetMessages / messages);
        const metrics = measure(streams, reps, compact, parseWire);
        reference ??= metrics.consumed / reps;
        assert.equal(metrics.consumed / reps, reference);
        if (round >= 2) console.log(JSON.stringify({
          runtime: "node", scope: cell.scope, players: cell.players, case: parseWire ? "read" : "expand",
          compact, round: round - 2, messages: reps * messages, ticks: reps * (cell.ticks - 1), ...metrics,
        }));
      }
    }
  }
}
