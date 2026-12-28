// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import { type DescMessage, type MessageShape, fromBinary, toBinary } from "@bufbuild/protobuf";
import { ControllerSchema, TimedTransformSchema, TransformSchema } from "./gen/osage/components/v1/components_pb.js";
import type { ComponentType, ServerMessage, Welcome } from "./gen/osage/v0/protocol_pb.js";

/** Names of the core component types. */
export const types = {
  transform: "osage.transform/1",
  contentRef: "osage.content_ref/1",
  controller: "osage.controller/1",
  moveIntent: "osage.move_intent/1",
  device: "osage.device/1",
  /** Provisional, to be replaced by OpenDeviceDB's contract (opendevicedb#33). */
  measurements: "osage.measurements/1",
  builtinCube: "osage:builtin/cube",
  builtinAvatar: "osage:builtin/avatar",
  builtinDevice: "osage:builtin/device",
} as const;

export type WorldEvent =
  | { kind: "entered"; entity: bigint }
  | { kind: "left"; entity: bigint }
  | { kind: "changed"; entity: bigint; typeName: string };

interface ReplicaEntity {
  components: Map<string, Uint8Array>;
  /** Newest datagram applied to each component. */
  ticks: Map<number, bigint>;
  /** The reliable full snapshot includes the state through this tick. */
  snapshotTick?: bigint;
  /** Tick of the retained transform bytes, separate from the State rejection floor. */
  transformTick?: bigint;
  lastTransformProjected?: boolean;
}

/** The client's view of the world: entities in scope and their encoded component values, by type name. */
export class World {
  private readonly typesById = new Map<number, ComponentType>();
  private readonly entityMap = new Map<bigint, ReplicaEntity>();
  /** Latest server tick seen in a `StateDatagram`. */
  tick = 0n;

  private readonly projectedSource: number;
  private readonly transformType?: number;

  private readonly coalesceMirrorTransforms: boolean;

  /** Optionally suppress a byte-identical same-tick copy across the two negotiated mirror lanes. */
  constructor(welcome: Welcome, options: { coalesceMirrorTransforms?: boolean } = {}) {
    this.coalesceMirrorTransforms = !!options.coalesceMirrorTransforms && welcome.projectedTransformSource !== 0;
    this.projectedSource = welcome.projectedTransformSource;
    this.transformType = welcome.schemas?.types.find(t => t.name === types.transform)?.id;
    for (const type of welcome.schemas?.types ?? []) this.typesById.set(type.id, type);
  }

  entities(): IterableIterator<bigint> {
    return this.entityMap.keys();
  }

  /** Session id of component type `typeName`, as announced in the Welcome. */
  typeId(typeName: string): number | undefined {
    for (const [id, type] of this.typesById) if (type.name === typeName) return id;
    return undefined;
  }

  /** The entity whose `osage.controller/1` names `perWorldId` — for a player, its avatar. */
  controlledBy(perWorldId: string): bigint | undefined {
    for (const entity of this.entityMap.keys()) {
      if (this.get(entity, types.controller, ControllerSchema)?.perWorldId === perWorldId) return entity;
    }
    return undefined;
  }

  /** Decodes component `typeName` (e.g. `osage.transform/1`) of `entity` with `schema`. */
  get<Desc extends DescMessage>(entity: bigint, typeName: string, schema: Desc): MessageShape<Desc> | undefined {
    const bytes = this.entityMap.get(entity)?.components.get(typeName);
    return bytes === undefined ? undefined : fromBinary(schema, bytes);
  }

  /** Tick of the current transform, if timed. Other components may be newer.
   * An untimed reliable replacement has no transform tick. */
  transformTick(entity: bigint): bigint | undefined {
    return this.entityMap.get(entity)?.transformTick;
  }

  /** Applies one server message and reports what changed. */
  apply(message: ServerMessage): WorldEvent[] {
    const events: WorldEvent[] = [];
    const m = message.message;
    switch (m.case) {
      case "entityEnter": {
        const { entity, snapshotTick } = m.value;
        const previous = this.entityMap.get(entity);
        if (snapshotTick !== undefined && previous?.snapshotTick !== undefined && snapshotTick < previous.snapshotTick) break;
        const components = new Map<string, Uint8Array>();
        for (const c of m.value.components) {
          const type = this.typesById.get(c.type);
          if (type) components.set(type.name, c.value);
        }
        let transformTick = components.has(types.transform) ? snapshotTick : undefined;
        // A newer datagram can arrive before the reliable refresh. Preserve its component,
        // including any newer value whose type is missing from the snapshot.
        if (previous && snapshotTick !== undefined) {
          for (const [typeId, tick] of previous.ticks) {
            if (tick <= snapshotTick) {
              previous.ticks.delete(typeId);
              continue;
            }
            const name = this.typesById.get(typeId)?.name;
            if (name === undefined) continue;
            if (name === types.transform) transformTick = previous.transformTick;
            const bytes = previous.components.get(name);
            if (bytes === undefined) components.delete(name);
            else components.set(name, bytes);
          }
        }
        this.entityMap.set(entity, { components, ticks: previous?.ticks ?? new Map(), snapshotTick, transformTick });
        events.push({ kind: "entered", entity });
        break;
      }
      case "entityLeave":
        if (this.entityMap.delete(m.value.entity)) events.push({ kind: "left", entity: m.value.entity });
        break;
      case "componentChanged": {
        const { component, entity, removed, projectsTransform } = m.value;
        if (!component) break;
        if (component.type === this.transformType) {
          const replica = this.entityMap.get(entity);
          if (replica) {
            replica.lastTransformProjected = undefined;
            replica.transformTick = undefined;
          }
        }
        this.set(entity, component.type, component.value, removed, events);
        if (
          projectsTransform && !removed && this.projectedSource !== 0 &&
          component.type === this.projectedSource && this.transformType !== undefined
        ) {
          let sample;
          try {
            sample = fromBinary(TimedTransformSchema, component.value);
          } catch {
            break;
          }
          const pose = sample.pose;
          const position = pose?.translation;
          const rotation = pose?.rotation;
          if (!sample.complete || !pose || !position || !rotation) break;
          const scale = pose.scale ?? { $typeName: "osage.math.v1.Vec3" as const, x: 1, y: 1, z: 1 };
          const values = [position.x, position.y, position.z, rotation.x, rotation.y, rotation.z, rotation.w, scale.x, scale.y, scale.z];
          if (values.every(Number.isFinite)) {
            const bytes = toBinary(TransformSchema, { ...pose, scale });
            this.applyStateValue(entity, this.transformType, bytes, sample.tick, true, events);
          }
        }
        break;
      }
      case "state":
        if (m.value.tick > this.tick) this.tick = m.value.tick;
        for (const v of m.value.values) {
          if (v.component) this.applyStateValue(v.entity, v.component.type, v.component.value, m.value.tick, false, events);
        }
        break;
    }
    return events;
  }

  private applyStateValue(entity: bigint, type: number, value: Uint8Array, tick: bigint, projected: boolean, events: WorldEvent[]): void {
    const replica = this.entityMap.get(entity);
    if (!replica || !this.typesById.has(type) || (replica.snapshotTick !== undefined && tick <= replica.snapshotTick) ||
        (replica.ticks.get(type) ?? 0n) > tick) return;
    if (this.coalesceMirrorTransforms && type === this.transformType) {
      const previousLane = replica.lastTransformProjected;
      replica.lastTransformProjected = projected;
      if (previousLane === !projected && replica.ticks.get(type) === tick) {
        const previous = replica.components.get(types.transform);
        if (previous?.length === value.length && previous.every((byte, i) => byte === value[i])) return;
      }
    }
    if (type === this.transformType) replica.transformTick = tick;
    replica.ticks.set(type, tick);
    this.set(entity, type, value, false, events);
  }

  private set(entity: bigint, typeId: number, value: Uint8Array, removed: boolean, events: WorldEvent[]): void {
    const type = this.typesById.get(typeId);
    const components = this.entityMap.get(entity)?.components;
    if (!type || !components) return;
    if (removed) components.delete(type.name);
    else components.set(type.name, value);
    events.push({ kind: "changed", entity, typeName: type.name });
  }
}
