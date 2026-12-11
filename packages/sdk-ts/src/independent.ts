// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {create} from "@bufbuild/protobuf";
import {type IndependentComponent, type ServerMessage, ServerMessageSchema} from "./gen/osage/v0/protocol_pb.js";

/** Reconcile one ordered update stream with the entity admissions of this game stream. */
export class IndependentReader {
  private enter = 0n;
  private sequence = 0n;
  private readonly entities = new Map<bigint, bigint>();
  private readonly waiting = new Map<bigint, {entity: bigint; bytes: number; messages: ServerMessage[]}>();
  private waitingBytes = 0;

  constructor(private readonly types: ReadonlySet<number>) {}

  message(update: IndependentComponent): ServerMessage {
    if (!update.enter || !update.sequence || !update.change?.component || !this.types.has(update.change.component.type)) {
      throw new Error("invalid independent component");
    }
    return create(ServerMessageSchema, {message: {case: "componentChanged", value: update.change}});
  }

  receive(update: IndependentComponent, message: ServerMessage, wireBytes: number): ServerMessage | undefined {
    if (update.sequence <= this.sequence) return;
    if (update.sequence !== this.sequence + 1n) throw new Error("independent sequence gap");
    this.sequence = update.sequence;
    const entity = update.change!.entity;
    if (update.enter <= this.enter) {
      return this.entities.get(entity) === update.enter ? message : undefined;
    }
    const cost = 128 + wireBytes;
    if (this.waitingBytes + cost > 4 * 1024 * 1024) throw new Error("independent admission backlog full");
    const slot = this.waiting.get(update.enter) ?? {entity, bytes: 0, messages: []};
    if (slot.entity !== entity) throw new Error("independent admission changed entity");
    slot.bytes += cost;
    slot.messages.push(message);
    this.waitingBytes += cost;
    this.waiting.set(update.enter, slot);
  }

  afterGame({message}: ServerMessage): ServerMessage[] {
    if (message.case === "componentChanged" && message.value.component && this.types.has(message.value.component.type))
      throw new Error("independent update on the game stream");
    if (message.case === "entityLeave") this.entities.delete(message.value.entity);
    if (message.case !== "entityEnter") return [];
    this.enter++;
    const entity = message.value.entity;
    this.entities.set(entity, this.enter);
    const slot = this.waiting.get(this.enter);
    if (!slot) return [];
    if (slot.entity !== entity) throw new Error("independent admission mismatch");
    this.waiting.delete(this.enter);
    this.waitingBytes -= slot.bytes;
    return slot.messages;
  }
}
