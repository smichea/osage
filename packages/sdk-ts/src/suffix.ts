// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import { create } from "@bufbuild/protobuf";
import { type Component, type ServerMessage, ServerMessageSchema } from "./gen/osage/v0/protocol_pb.js";

const MAX_BASES = 1024;
const MAX_VALUE = 1024;

/** Ordered reliable bases. Both endpoints use these bounds and admission order. */
export class ComponentBases {
  private readonly values = new Map<string, Uint8Array>();
  private readonly types: Set<number>;

  constructor(ids: number[]) {
    this.types = new Set(ids);
  }

  private forget(entity: bigint) {
    const prefix = `${entity}/`;
    for (const key of this.values.keys()) {
      if (key.startsWith(prefix)) this.values.delete(key);
    }
  }

  private remember(entity: bigint, component: Component) {
    if (!this.types.has(component.type)) return;
    const key = `${entity}/${component.type}`;
    if (component.value.length > MAX_VALUE) {
      this.values.delete(key);
    } else if (this.values.size < MAX_BASES || this.values.has(key)) {
      // Listeners own the delivered byte array and can mutate it.
      this.values.set(key, component.value.slice());
    }
  }

  expand(packet: ServerMessage): ServerMessage {
    const message = packet.message;
    if (message.case === "componentSuffix") {
      const { entity, type, prefix, suffixBytes } = message.value;
      const prior = this.values.get(`${entity}/${type}`);
      if (!prior || !suffixBytes || suffixBytes > prior.length || prefix.length + suffixBytes > MAX_VALUE) {
        throw new Error("component suffix without a suitable negotiated base");
      }
      const value = new Uint8Array(prefix.length + suffixBytes);
      value.set(prefix);
      value.set(prior.subarray(prior.length - suffixBytes), prefix.length);
      packet = create(ServerMessageSchema, {
        message: { case: "componentChanged", value: { entity, component: { type, value } } },
      });
    }
    const absolute = packet.message;
    switch (absolute.case) {
      case "entityEnter":
        this.forget(absolute.value.entity);
        for (const component of absolute.value.components) this.remember(absolute.value.entity, component);
        break;
      case "entityLeave":
        this.forget(absolute.value.entity);
        break;
      case "componentChanged": {
        const { entity, component, removed } = absolute.value;
        if (!component) break;
        if (removed) this.values.delete(`${entity}/${component.type}`);
        else this.remember(entity, component);
        break;
      }
    }
    return packet;
  }
}
