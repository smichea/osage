// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fromBinary } from '@bufbuild/protobuf';
import { World, components, connect, hello, types, v0 } from '../../../../../packages/sdk-ts/dist/index.js';

const [address, directory, actorText] = process.argv.slice(2);
const actor = BigInt(actorText);
const display = 'paris.tag_display/1';

async function reader(projected) {
  const request = hello('projected-mirror-interop', '1', v0.Role.OBSERVER, v0.Tier.T0_HEADLESS);
  if (projected) request.capabilities.projectedTransformSource = display;
  const session = await connect(address, request, {transport:'websocket'});
  const world = new World(session.welcome);
  const type = world.typeId(display);
  assert.equal(session.welcome.projectedTransformSource, projected ? type : 0);
  const frames = new Map();
  const samples = new Map();
  const ticks = new Set();
  let entered = false;
  session.onMessage(packet => {
    const body = packet.message.value, kind = packet.message.case;
    const events = world.apply(packet);
    if (kind === 'entityEnter' && body.entity === actor) {
      entered = true;
      assert.ok(world.get(actor, types.transform, components.TransformSchema), 'full snapshot on each admission');
    }
    if (kind === 'state') {
      for (const v of body.values) {
        if (v.entity === actor && v.component?.type === world.typeId(types.transform)) {
          frames.set(body.tick, fromBinary(components.TransformSchema, v.component.value));
        }
      }
    }
    if (kind === 'componentChanged' && body.entity === actor && body.component?.type === type) {
      ticks.add(fromBinary(components.TimedTransformSchema, body.component.value).tick);
    }
    if (kind === 'componentChanged' && body.projectsTransform) {
      assert.ok(projected && entered);
      assert.equal(body.entity, actor);
      assert.equal(body.component.type, type);
      const sample = fromBinary(components.TimedTransformSchema, body.component.value);
      assert.ok(events.some(e => e.kind === 'changed' && e.typeName === types.transform));
      const pose = world.get(actor, types.transform, components.TransformSchema);
      assert.deepEqual(pose.translation, sample.pose.translation);
      assert.deepEqual(pose.rotation, sample.pose.rotation);
      samples.set(sample.tick, pose);
    }
  });
  return {session, frames, samples, ticks};
}

for (const stage of [1, 2]) {
  const plain = await reader(false);
  const projected = await reader(true);
  writeFileSync(directory + '/ready-' + stage, '');
  const deadline = Date.now() + 10000;
  while (projected.ticks.size < 7 || plain.ticks.size < 7 || ![...projected.samples.keys()].some(tick => plain.frames.has(tick))) {
    assert.ok(Date.now() < deadline, JSON.stringify({stage, projectedSamples:[...projected.samples.keys()].map(String),
      plainFrames:[...plain.frames.keys()].map(String), projectedFrames:[...projected.frames.keys()].map(String),
      ticks:[...projected.ticks].map(String),controlTicks:[...plain.ticks].map(String)}));
    await sleep(10);
  }
  for (const [tick, pose] of projected.samples) {
    if (plain.frames.has(tick)) assert.deepEqual(pose, plain.frames.get(tick), 'full SDK Transform matches v1');
    assert.ok(!projected.frames.has(tick), 'a certified Transform still occupied the volatile stream');
  }
  if (stage === 2) {
    assert.ok([...projected.frames].some(([tick]) => tick > [...projected.samples.keys()].at(-1)),
      'after migration the local body must resume its ordinary Transform');
  }
  console.log(JSON.stringify({stage, projectedTicks:[...projected.samples.keys()].map(String)}));
  plain.session.close();
  projected.session.close();
  await Promise.all([plain.session.closed(), projected.session.closed()]);
}
