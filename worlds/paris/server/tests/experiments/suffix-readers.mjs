// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { fromBinary } from '@bufbuild/protobuf';
import * as sdk from '../../../../../packages/sdk-ts/dist/index.js';

const [address, directory, rawActor] = process.argv.slice(2);
const actor = BigInt(rawActor);
const legacy = process.env.OSAGE_V1_SDK_JS ? await import(pathToFileURL(process.env.OSAGE_V1_SDK_JS)) : sdk;
const display = 'paris.tag_display/1';
let raw;
globalThis.WebSocket = class extends WebSocket {
  constructor(...args) {
    super(...args);
    const log = raw;
    this.addEventListener('message', ({data}) => {
      const p = fromBinary(sdk.v0.ServerMessageSchema, new Uint8Array(data)).message;
      if (p.case === 'welcome') log.selected = p.value.suffixComponents;
      if (p.value?.entity !== actor) return;
      if (p.case === 'entityEnter') log.entered = true;
      if (p.case === 'componentSuffix') {
        assert.ok(log.entered);
        log.deltas++;
      }
    });
  }
};
async function reader(lib, compact) {
  const hello = lib.hello('suffix-interop', '1', lib.v0.Role.OBSERVER, lib.v0.Tier.T0_HEADLESS);
  if (compact) hello.capabilities.suffixComponents = [display];
  const wire = raw = {deltas: 0, entered: false};
  const session = await lib.connect(address, hello, {transport:'websocket'});
  const world = new lib.World(session.welcome);
  const type = world.typeId(display);
  const poses = [], gates = [];
  let gate;
  session.onMessage(packet => {
    world.apply(packet);
    const {value,case:kind} = packet.message;
    if (kind === 'entityEnter' && value.components.some(c => c.type === world.typeId('paris.tag_gate/1'))) gate = value.entity;
    if (!value?.entity || (value.entity !== actor && value.entity !== gate)) return;
    const component = kind === 'entityEnter' ? value.components.find(c=>c.type===type)
      : kind==='componentChanged' && value.component?.type===type ? value.component : undefined;
    if (component) (value.entity === actor ? poses : gates).push([kind,Buffer.from(component.value).toString('hex')]);
  });
  return {session, wire, poses, gates, type};
}
for (const stage of [1,2]) {
  const plain = await reader(legacy,false);
  const compact = await reader(sdk,true);
  writeFileSync(`${directory}/ready-${stage}`, '');
  const limit=Date.now()+10000;
  while ([plain.poses,compact.poses,plain.gates,compact.gates].some(rows=>rows.length<6)) {
    assert.ok(Date.now()<limit, 'six comparable body and gate poses per reader');
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.deepEqual(plain.poses.slice(0,6),compact.poses.slice(0,6));
  assert.deepEqual(plain.gates.slice(0,6),compact.gates.slice(0,6));
  assert.equal(compact.poses[0][0],'entityEnter');
  assert.deepEqual(plain.wire.selected,[]);
  assert.deepEqual(compact.wire.selected,[compact.type]);
  assert.equal(plain.wire.deltas,0);
  assert.ok(compact.wire.deltas>=3);
  console.log(JSON.stringify({stage, first:compact.poses[0], compact:compact.wire, plain:plain.wire, matchedBody:6,matchedGate:6}));
  for(const r of [plain,compact]) r.session.close();
  await Promise.all([plain.session.closed(),compact.session.closed()]);
}
