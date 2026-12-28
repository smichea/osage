// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { Session } from "../src/session.js";
import { ServerMessageSchema, WelcomeSchema } from "../src/gen/osage/v0/protocol_pb.js";

function fixture() {
  let closes = 0;
  const link = { transport: "websocket" as const, send() {}, close() { closes++; }, closed: Promise.resolve() };
  const session = new Session(link, create(WelcomeSchema, { suffixComponents: [12] }));
  return { session, closes: () => closes };
}
function absolute(value: number[]) {
  return create(ServerMessageSchema, {message: {case: "componentChanged",
    value: {entity: 7n, component: {type: 12, value: Uint8Array.from(value)}}}});
}
function suffix(bytes: number) {
  return create(ServerMessageSchema, {message: {case: "componentSuffix",
    value: {entity: 7n, type: 12, prefix: Uint8Array.of(8), suffixBytes: bytes}}});
}

describe("connection-local reliable suffixes", () => {
  it("keeps immutable receiver-owned bytes even when a listener edits the previous sample", () => {
    const {session, closes} = fixture();
    const values: number[][] = [];
    session.onMessage(packet => {
      if (packet.message.case !== "componentChanged") throw new Error("public reader needs an absolute value");
      const bytes = packet.message.value.component!.value;
      values.push([...bytes]);
      bytes.fill(55);
    });
    session.deliver(absolute([1,2,3]));
    session.deliver(suffix(2));
    session.deliver(suffix(4));
    session.deliver(absolute([9]));
    expect(values).toEqual([[1,2,3],[8,2,3]]);
    expect(closes()).toBe(1);
  });

  it("bounds materialized pending messages before attaching the first listener", () => {
    const {session, closes} = fixture();
    session.deliver(absolute(Array(1024).fill(3)));
    for (let i = 0; i < 5000; i++) session.deliver(suffix(1023), 10);
    let seen = 0;
    session.onMessage(() => seen++);
    expect(closes()).toBe(1);
    expect(seen).toBe(0);
  });
});
