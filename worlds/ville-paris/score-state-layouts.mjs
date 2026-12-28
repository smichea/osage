// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Offline measurement only. No transport capability or default changes.
import {fromBinary} from '@bufbuild/protobuf';
import {v0} from '@osage/sdk';

// Each gap between fixed protobuf fragments carries four untouched float bytes.
// Transform has explicit unit scale and either identity or y,w rotation.
const unit = '1a0f0d0000803f150000803f1d0000803f';
const identity = '1205250000803f'+unit;
export const layouts = [
  ['0a0f0d','15','1d',identity],
  ['0a0f0d','15','1d','120a15','25',unit],
  ['0a00'+identity],
].map(hex => {
  const parts = hex.map(fragment => Uint8Array.from(fragment.match(/../g),pair=>parseInt(pair,16)));
  const slots = 4*(parts.length-1);
  const size = parts.reduce((n,part)=>n+part.length,slots);
  const template = new Uint8Array(size), offsets = [];
  let cursor = 0;
  for (const part of parts) {
    if (cursor) {
      offsets.push(cursor);
      cursor += 4;
    }
    template.set(part,cursor);
    cursor += part.length;
  }
  return {parts,slots,size,template,offsets};
});

export function unpack(value) {
  if (value[0] === 0) return value.subarray(1);
  const layout = layouts[value[0]-1];
  if (!layout || value.length !== 1+layout.slots) throw Error('invalid transform layout or length');
  // Clone the fixed bytes once per value, then fill slots without allocating views.
  const bytes = layout.template.slice();
  let src = 1;
  for (const offset of layout.offsets) {
    for (let j=0;j<4;j++) bytes[offset+j] = value[src++];
  }
  return bytes;
}

// Trusted offline corpus. Expand directly into the decoded message for World.apply.
export function readState(packet,type) {
  const packed = packet[0] === 0;
  const msg = fromBinary(v0.ServerMessageSchema,packed ? packet.subarray(1) : packet);
  if (msg.message.case !== 'state') throw Error('expected State');
  if (packed) {
    for (const {component} of msg.message.value.values) {
      if (component?.type === type) component.value = unpack(component.value);
    }
  }
  return msg;
}
