// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import { type MessageInitShape, create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { ControllerSchema, TransformSchema } from "../src/gen/osage/components/v1/components_pb.js";
import { Role, ServerMessageSchema, Tier, WelcomeSchema } from "../src/gen/osage/v0/protocol_pb.js";
import { hello } from "../src/session.js";
import { World, types } from "../src/world.js";

const welcome = create(WelcomeSchema, {
  protocolVersion: "0.1",
  schemas: {
    types: [
      { id: 1, name: types.transform, messageType: "osage.components.v1.Transform", volatile: true },
      { id: 3, name: types.controller, messageType: "osage.components.v1.Controller" },
    ],
  },
});

const transform = (x: number) => toBinary(TransformSchema, create(TransformSchema, { translation: { x, y: 1, z: 0 } }));

describe("World", () => {
  it("tracks entities and decodes their components", () => {
    const world = new World(welcome);
    const entered = world.apply(
      create(ServerMessageSchema, {
        message: { case: "entityEnter", value: { entity: 7n, components: [{ type: 1, value: transform(1) }] } },
      }),
    );
    expect(entered).toEqual([{ kind: "entered", entity: 7n }]);

    const changed = world.apply(
      create(ServerMessageSchema, {
        message: { case: "state", value: { tick: 3n, values: [{ entity: 7n, component: { type: 1, value: transform(2) } }] } },
      }),
    );
    expect(changed).toEqual([{ kind: "changed", entity: 7n, typeName: types.transform }]);
    expect(world.tick).toBe(3n);
    expect(world.get(7n, types.transform, TransformSchema)?.translation?.x).toBe(2);

    world.apply(create(ServerMessageSchema, { message: { case: "entityLeave", value: { entity: 7n } } }));
    expect([...world.entities()]).toEqual([]);
  });

  it("ignores component types it was not told about", () => {
    const world = new World(welcome);
    world.apply(
      create(ServerMessageSchema, {
        message: { case: "entityEnter", value: { entity: 1n, components: [{ type: 99, value: new Uint8Array([1]) }] } },
      }),
    );
    expect(world.get(1n, "unknown/1", TransformSchema)).toBeUndefined();
  });

  it("finds the entity a player controls", () => {
    const world = new World(welcome);
    const controller = toBinary(ControllerSchema, create(ControllerSchema, { kind: 1, perWorldId: "guest-2" }));
    world.apply(
      create(ServerMessageSchema, {
        message: { case: "entityEnter", value: { entity: 5n, components: [{ type: 3, value: controller }] } },
      }),
    );
    expect(world.typeId(types.controller)).toBe(3);
    expect(world.controlledBy("guest-2")).toBe(5n);
    expect(world.controlledBy("guest-9")).toBeUndefined();
  });

  it("never lets a late datagram replace a newer value", () => {
    const world = new World(welcome);
    for (const entity of [1n, 2n]) {
      world.apply(
        create(ServerMessageSchema, {
          message: { case: "entityEnter", value: { entity, components: [{ type: 1, value: transform(0) }] } },
        }),
      );
    }
    const state = (tick: bigint, entity: bigint, x: number) =>
      create(ServerMessageSchema, {
        message: { case: "state", value: { tick, values: [{ entity, component: { type: 1, value: transform(x) } }] } },
      });
    world.apply(state(10n, 1n, 10));
    world.apply(state(9n, 1n, 9)); // late
    world.apply(state(9n, 2n, 9)); // late, but nothing newer for entity 2
    expect(world.get(1n, types.transform, TransformSchema)?.translation?.x).toBe(10);
    expect(world.get(2n, types.transform, TransformSchema)?.translation?.x).toBe(9);
    expect(world.tick).toBe(10n);
  });
});

function wire(message: MessageInitShape<typeof ServerMessageSchema>["message"]) {
  return fromBinary(ServerMessageSchema, toBinary(ServerMessageSchema, create(ServerMessageSchema, { message })));
}

describe("reliable snapshot ticks", () => {
  const other = "test.second-transform/1";
  const metadata = create(WelcomeSchema, {
    schemas: {
      types: [
        { id: 1, name: types.transform, volatile: true },
        { id: 2, name: other, volatile: true },
      ],
    },
  });

  function enter(world: World, tick?: bigint, x?: number) {
    const components = x === undefined ? [] : [{ type: 1, value: transform(x) }];
    return world.apply(wire({ case: "entityEnter", value: { entity: 7n, snapshotTick: tick, components } }));
  }

  function state(world: World, tick: bigint, type: number, x: number) {
    const values = [{ entity: 7n, component: { type, value: transform(x) } }];
    return world.apply(wire({ case: "state", value: { tick, values } }));
  }

  const at = (world: World, name: string = types.transform) => world.get(7n, name, TransformSchema)?.translation?.x;

  it("applies the negotiated snapshot through its tick on join, re-entry and reconnect", () => {
    const world = new World(metadata);
    expect(enter(world, 8n, 8)).toEqual([{ kind: "entered", entity: 7n }]);
    expect(state(world, 8n, 1, -8)).toEqual([]);
    state(world, 10n, 1, 10);
    expect(at(world)).toBe(10);

    world.apply(wire({ case: "entityLeave", value: { entity: 7n } }));
    expect(state(world, 11n, 1, 11)).toEqual([]);
    expect(at(world)).toBeUndefined();
    enter(world, 20n, 20);
    expect(state(world, 12n, 1, -12)).toEqual([]);
    expect(state(world, 20n, 2, -20)).toEqual([]);
    expect(at(world)).toBe(20);
    expect(at(world, other)).toBeUndefined();
    expect(state(world, 21n, 2, 21)).toEqual([{ kind: "changed", entity: 7n, typeName: other }]);

    const nextSession = new World(metadata);
    enter(nextSession, 0n, 0);
    expect(state(nextSession, 0n, 1, 99)).toEqual([]);
    state(nextSession, 1n, 1, 1);
    expect(at(nextSession)).toBe(1);
  });

  it("keeps newer component values when their datagram overtakes a reliable refresh", () => {
    const world = new World(metadata);
    enter(world, 20n, 20);
    state(world, 23n, 1, 23);
    state(world, 24n, 2, 24);
    enter(world, 22n, 22);
    expect(at(world)).toBe(23);
    expect(at(world, other)).toBe(24);
    expect(enter(world, 21n, -21)).toEqual([]);
    expect(at(world)).toBe(23);
    enter(world, 23n, 230);
    expect(at(world)).toBe(230);
    expect(state(world, 23n, 1, -23)).toEqual([]);
    expect(at(world, other)).toBe(24);
  });

  it("advertises support and accepts tick zero from an unstamped v0 world", () => {
    expect(hello("test", "1", Role.PLAYER, Tier.T1_MINIMAL).capabilities?.snapshotTickFloor).toBe(true);
    const world = new World(metadata);
    enter(world, undefined, 42);
    state(world, 0n, 1, 0);
    expect(at(world)).toBe(0);
  });
});
