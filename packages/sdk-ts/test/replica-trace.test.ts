// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import { readFileSync } from "node:fs";
import { fromBinary } from "@bufbuild/protobuf";
import { expect, it } from "vitest";
import { Vec3Schema } from "../src/gen/osage/math/v1/math_pb.js";
import { Role, ServerMessageSchema, Tier } from "../src/gen/osage/v0/protocol_pb.js";
import { hello } from "../src/session.js";
import { World, type WorldEvent } from "../src/world.js";

it("advertises support for reliable snapshot ticks", () => {
  expect(hello("test", "1", Role.PLAYER, Tier.T1_MINIMAL).capabilities?.snapshotTickFloor).toBe(true);
});

it("replays the shared Rust and TypeScript replica trace", () => {
  const file = new URL("../../../spec/examples/replica-tick-floor.json", import.meta.url);
  const trace: {
    components: string[];
    steps: { name: string; wire: number[]; tick: number; events: string[][]; entities: Record<string, (number | null)[]> }[];
  } = JSON.parse(readFileSync(file, "utf8"));
  let world: World | undefined;
  for (const step of trace.steps) {
    const packet = fromBinary(ServerMessageSchema, Uint8Array.from(step.wire));
    let events: WorldEvent[] = [];
    if (packet.message.case === "welcome") {
      world = new World(packet.message.value);
    } else if (world) {
      events = world.apply(packet);
    }
    if (!world) throw new Error("The trace must start with a Welcome");
    const replica = world;
    const entities = Object.fromEntries(Array.from(replica.entities(), entity => [
      entity.toString(),
      trace.components.map(name => replica.get(entity, name, Vec3Schema)?.x ?? null),
    ]));
    const changes = events.map(e => e.kind === "changed"
      ? [e.kind, e.entity.toString(), e.typeName]
      : [e.kind, e.entity.toString()]);
    expect({ entities, events: changes, tick: world.tick }, step.name).toEqual({
      entities: step.entities, events: step.events, tick: BigInt(step.tick),
    });
  }
});
