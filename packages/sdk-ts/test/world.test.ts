// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import { create, toBinary } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { ControllerSchema, TimedTransformSchema, TransformSchema } from "../src/gen/osage/components/v1/components_pb.js";
import { ServerMessageSchema, WelcomeSchema } from "../src/gen/osage/v0/protocol_pb.js";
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

  it("applies only complete negotiated mirrors above the transform and admission floors", () => {
    const source = 12;
    const emit = (value: Uint8Array) => create(ServerMessageSchema, {
      message: { case: "componentChanged", value: { entity: 4n, projectsTransform: true, component: { type: source, value } } },
    });
    const sample = (tick: bigint, x: number) => toBinary(TimedTransformSchema, create(TimedTransformSchema, {
      tick, complete: true, pose: { translation: { x }, rotation: { w: 1 } },
    }));
    for (const selected of [0, source]) {
      const world = new World(create(WelcomeSchema, {
        projectedTransformSource: selected,
        schemas: { types: [...welcome.schemas!.types, { id: source, name: "display/1" }] },
      }));
      const snapshot = (tick: bigint, x: number) => world.apply(create(ServerMessageSchema, {
        message: { case: "entityEnter", value: { entity: 4n, snapshotTick: tick, components: [{ type: 1, value: transform(x) }] } },
      }));
      const x = () => world.get(4n, types.transform, TransformSchema)?.translation?.x;
      snapshot(1n, 1);
      world.apply(emit(sample(3n, 3)));
      expect(x()).toBe(selected ? 3 : 1); // No State packet for this tick.
      expect(world.transformTick(4n)).toBe(selected ? 3n : 1n);
      world.apply(create(ServerMessageSchema, {
        message: { case: "state", value: { tick: 5n, values: [{ entity: 4n, component: { type: 1, value: transform(5) } }] } },
      }));
      world.apply(emit(sample(4n, 4)));
      world.apply(emit(new Uint8Array([255])));
      world.apply(emit(toBinary(TimedTransformSchema, create(TimedTransformSchema, { tick: 6n, complete: true }))));
      expect(x()).toBe(5);
      world.apply(create(ServerMessageSchema, { message: { case: "entityLeave", value: { entity: 4n } } }));
      world.apply(emit(sample(6n, 6)));
      expect(x()).toBeUndefined();
      snapshot(7n, 7);
      world.apply(emit(sample(7n, 70)));
      expect(x()).toBe(7);
    }
  });

  it("coalesces only opted-in matching full transforms across lanes", () => {
    const selected = create(WelcomeSchema, {projectedTransformSource: 8,
      schemas: {types: [...welcome.schemas!.types, {id: 8, name: "display/1"}]}});
    const entity = 7n;
    const pose = create(TransformSchema, {translation: {x: 1}, rotation: {w: 1}, scale: {x: 1,y: 1,z: 1}});
    const state = (tick: bigint) => create(ServerMessageSchema, {message: {case: "state", value: {tick, values: [
      {entity, component: {type: 1, value: toBinary(TransformSchema, pose)}},
    ]}}});
    const display = (tick: bigint) => create(ServerMessageSchema, {message: {case: "componentChanged", value: {
      entity, projectsTransform: true, component: {type: 8, value: toBinary(TimedTransformSchema,
        create(TimedTransformSchema, {tick, complete: true, pose}))},
    }}});
    const enter = create(ServerMessageSchema, {message: {case: "entityEnter", value: {entity}}});
    const world = new World(selected, {coalesceMirrorTransforms: true}), legacy = new World(selected);
    for (const w of [world,legacy]) { w.apply(enter); w.apply(state(0n)); }
    expect(world.apply(display(0n))).toEqual([{kind: "changed", entity, typeName: "display/1"}]);
    expect(legacy.apply(display(0n))).toHaveLength(2);
    expect(world.apply(display(1n))).toHaveLength(2);
    expect(world.apply(state(1n))).toHaveLength(0);
    expect(world.apply(state(1n))).toHaveLength(1);
    pose.rotation!.w = -1;
    expect(world.apply(display(1n))).toHaveLength(2);
    pose.scale!.x = 2;
    expect(world.apply(state(1n))).toHaveLength(1);
    world.apply(create(ServerMessageSchema, {message: {case: "componentChanged",
      value: {entity, component: {type: 1, value: toBinary(TransformSchema, pose)}}}}));
    expect(world.apply(display(1n))).toHaveLength(2);
    world.apply(enter);
    expect(world.apply(state(1n))).toHaveLength(1);
    world.apply(create(ServerMessageSchema, {message: {case: "entityLeave", value: {entity}}}));
    world.apply(enter);
    expect(world.apply(display(0n))).toHaveLength(2);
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
