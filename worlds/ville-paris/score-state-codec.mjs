// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Offline measurement only. No transport capability or default changes.
import assert from 'node:assert/strict';
import {fromBinary,toBinary} from '@bufbuild/protobuf';
import {v0} from '@osage/sdk';

import {layouts,unpack} from './score-state-layouts.mjs';

function pack(value) {
  const raw = Buffer.from(value);
  for (const [index,{parts,slots,size}] of layouts.entries()) {
    if (raw.length !== size) continue;
    const compact = Buffer.alloc(1+slots);
    compact[0] = index+1;
    let offset = 0;
    for (const [i,part] of parts.entries()) {
      if (!raw.subarray(offset,offset+part.length).equals(part)) break;
      offset += part.length;
      if (i === parts.length-1) return compact;
      raw.copy(compact,1+4*i,offset,offset+4);
      offset += 4;
    }
  }
  return Buffer.concat([Buffer.of(0),raw]);
}

function mapTransforms(bytes,type,convert) {
  assert(Number.isInteger(type) && type > 0);
  const msg = fromBinary(v0.ServerMessageSchema,bytes);
  assert.equal(msg.message.case,'state');
  // A noncanonical envelope must also round-trip byte for byte.
  if (!Buffer.from(toBinary(v0.ServerMessageSchema,msg,{writeUnknownFields:false})).equals(bytes)) return null;
  for (const {component} of msg.message.value.values) {
    if (component?.type === type) component.value = convert(component.value);
  }
  return Buffer.from(toBinary(v0.ServerMessageSchema,msg));
}

// Zero cannot start a valid protobuf field. Charge this prefix only to packed packets.
export function encodeState(bytes,type) {
  const packed = mapTransforms(bytes,type,pack);
  return packed && packed.length+1 < bytes.length ? Buffer.concat([Buffer.of(0),packed]) : bytes;
}

export function decodeState(packet,type) {
  assert(packet.length,'empty packet');
  if (packet[0] !== 0) return packet;
  const raw = mapTransforms(packet.subarray(1),type,unpack);
  assert(raw,'noncanonical packed envelope');
  return raw;
}
