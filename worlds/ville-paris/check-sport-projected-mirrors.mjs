// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Replay received absolute sporting frames with the public SDK. Compare the
// delivered component set on each tick and connection to a separate control.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {create, createFileRegistry, fromBinary, toBinary} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import {components, FrameReader, types, v0, World} from '../../packages/sdk-ts/dist/index.js';

const [controlDir, candidateDir, descriptor, mode] = process.argv.slice(2);
assert(descriptor && (!mode || mode === '--self-control'),
  'expected CONTROL_DIR CANDIDATE_DIR PARIS_DESCRIPTOR_SET [--self-control]');
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const readReport = dir => JSON.parse(readFileSync(join(dir, 'capture.json')));
const control = readReport(controlDir), candidate = readReport(candidateDir);
const cellKey = c => JSON.stringify([c.players, c.scope]);
const cellMap = new Map(control.cells.map(c => [cellKey(c), c]));
assert.equal(control.suffix_encoding, 'off');
assert.equal(candidate.suffix_encoding, 'off');
assert.equal(control.transport, candidate.transport);
assert.deepEqual(candidate.cells.map(cellKey).sort(), [...cellMap.keys()].sort());

function readFrames(file, expectedBytes) {
  const reader = new FrameReader(), messages = [];
  const bytes = readFileSync(file);
  reader.push(bytes);
  let total = 0;
  for (let bytes; (bytes = reader.next());) {
    messages.push(fromBinary(v0.ServerMessageSchema, bytes));
    total += bytes.length;
  }
  assert.equal(reader.bufferedBytes, 0, file);
  assert.equal(total, expectedBytes, file);
  return {messages, sha256: createHash('sha256').update(bytes).digest('hex')};
}

function socketFrames(dir, cell, socket) {
  const ticks = Array.from({length: cell.ticks}, () => ({reliable: [], state: []}));
  const at = tick => {
    const index = Number(tick) - cell.first_tick;
    assert(index >= 0 && index < ticks.length);
    return ticks[index];
  };
  const reliable = readFrames(join(dir, 'source', socket.corpus.file), socket.reliable_bytes.sum);
  for (const msg of reliable.messages) {
    const {value, case: kind} = msg.message;
    assert.equal(kind, 'componentChanged');
    assert(!value.removed && value.component.type === socket.corpus.display);
    // The sporting display and standard projection payload start with the same
    // uint64 tick. Read it independently of the optional projection flag.
    const display = fromBinary(displaySchema, value.component.value);
    assert(display.complete);
    at(display.tick).reliable.push(msg);
  }
  const state = readFrames(join(dir, 'state', socket.state_corpus.file), socket.state_bytes.sum);
  for (const msg of state.messages) {
    assert.equal(msg.message.case, 'state');
    at(msg.message.value.tick).state.push(msg);
  }
  return {ticks, sha256: {reliable: reliable.sha256, state: state.sha256}};
}

function replica(cell, socket) {
  const schemas = {types: [
    {id: socket.corpus.display, name: 'paris.tag_display/1'},
    {id: socket.state_corpus.transform, name: types.transform, volatile: true},
    {id: socket.state_corpus.walk_pose, name: 'paris.walk_pose/1', volatile: true},
  ]};
  const world = new World(create(v0.WelcomeSchema, {schemas, projectedTransformSource: socket.projected_source_id ?? 0}));
  // The load corpus starts after warm-up. Both replicas start in the same
  // interest set, with no cached pose that could mask a missing first sample.
  for (const key of Object.keys(socket.entities)) {
    world.apply(create(v0.ServerMessageSchema, {message: {case: 'entityEnter', value: {
      entity: BigInt(key), snapshotTick: BigInt(cell.first_tick - 1),
    }}}));
  }
  return world;
}

function stateKeys(rows) {
  const seen = new Set();
  for (const msg of rows) {
    for (const {entity, component} of msg.message.value.values) {
      const key = entity + '/' + component.type;
      assert(!seen.has(key), 'duplicate state component ' + key);
      seen.add(key);
    }
  }
  return seen;
}

function pose(world, id) {
  const value = world.get(BigInt(id), types.transform, components.TransformSchema);
  if (!value) return undefined;
  // TagDisplay's absent scale denotes unit scale. Normalize only this field.
  const scale = value.scale ?? {x: 1, y: 1, z: 1};
  return toBinary(components.TransformSchema, create(components.TransformSchema, {...value, scale}));
}

const registry = createFileRegistry(fromBinary(FileDescriptorSetSchema, readFileSync(descriptor)));
const displaySchema = registry.getMessage('paris.v1.TagDisplay');
assert(displaySchema);
const results = [];
for (const cell of candidate.cells) {
  const baseline = cellMap.get(cellKey(cell));
  for (const key of ['ticks', 'first_tick', 'manifest', 'observers']) assert.equal(cell[key], baseline[key]);
  const owners = new Map(cell.sockets.filter(s => s.role === 'player').map(s => [String(s.controlled_actor), s.region]));
  const baselineSockets = new Map(baseline.sockets.map(s => [s.corpus.file, s]));
  assert.equal(cell.sockets.length, baselineSockets.size);
  for (const socket of cell.sockets) {
    const ref = baselineSockets.get(socket.corpus.file);
    assert(ref && !ref.projected_mirrors);
    for (const key of ['region', 'controlled_actor', 'role', 'entities', 'state_corpus', 'corpus']) {
      assert.deepEqual(socket[key], ref[key], key);
    }
    assert.equal(Boolean(socket.projected_source_id), Boolean(socket.projected_mirrors));
    if (socket.projected_mirrors) assert.equal(socket.projected_source_id, socket.corpus.display);
    const baseFrames = socketFrames(controlDir, baseline, ref);
    const frames = socketFrames(candidateDir, cell, socket);
    const legacy = replica(baseline, ref), normal = replica(cell, socket), reversed = replica(cell, socket);
    let projections = 0, controlledWalkSamples = 0;
    for (const [i, frame] of frames.ticks.entries()) {
      const before = baseFrames.ticks[i], context = socket.corpus.file + ' tick ' + (cell.first_tick + i);
      const expected = stateKeys(before.state), actual = stateKeys(frame.state);
      assert(before.reliable.every(m => !m.message.value.projectsTransform), context);
      for (const m of frame.reliable) {
        const change = m.message.value;
        if (!change.projectsTransform) continue;
        const id = String(change.entity), key = id + '/' + socket.state_corpus.transform;
        assert(socket.projected_mirrors && owners.has(id) && owners.get(id) !== socket.region, context);
        assert(!actual.has(key), 'duplicate projected Transform at ' + context);
        actual.add(key);
        projections++;
      }
      assert.deepEqual(actual, expected, context);
      if (socket.controlled_actor) {
        const walk = state => state.flatMap(m => m.message.value.values).find(v =>
          String(v.entity) === String(socket.controlled_actor) && v.component.type === socket.state_corpus.walk_pose);
        const original = walk(before.state), received = walk(frame.state);
        if (original) {
          assert.deepEqual(received.component.value, original.component.value, 'controlled WalkPose ' + context);
          controlledWalkSamples++;
        }
      }
      for (const m of [...before.reliable, ...before.state]) legacy.apply(m);
      for (const m of [...frame.reliable, ...frame.state]) normal.apply(m);
      for (const m of [...frame.state, ...frame.reliable]) reversed.apply(m);
      // Late copies of the previous tick must never roll a newer pose back.
      if (i) for (const m of frames.ticks[i - 1].reliable.filter(m => m.message.value.projectsTransform)) reversed.apply(m);
      for (const id of Object.keys(socket.entities)) {
        const oldPose = pose(legacy, id);
        assert.deepEqual(pose(normal, id), oldPose, context + ' actor ' + id);
        assert.deepEqual(pose(reversed, id), oldPose, context + ' actor ' + id + ' reversed');
      }
    }
    results.push({scope: cell.scope, players: cell.players, region: socket.region, role: socket.role,
      socket: socket.corpus.file, negotiated: Boolean(socket.projected_mirrors), projections, controlledWalkSamples,
      ticks: cell.ticks, controlBytes: ref.reliable_bytes.sum + ref.state_bytes.sum,
      candidateBytes: socket.reliable_bytes.sum + socket.state_bytes.sum,
      sha256: {control: baseFrames.sha256, candidate: frames.sha256}});
  }
}
assert(results.length && results.some(s => s.controlledWalkSamples > 0));
if (mode === '--self-control') {
  assert(results.every(s => !s.negotiated && !s.projections && s.candidateBytes === s.controlBytes));
} else {
  assert(results.some(s => s.negotiated && s.projections > 0), 'candidate never projected a Transform');
}
const totals = new Map();
for (const row of results) {
  const key = JSON.stringify([row.scope, row.players, row.role, row.negotiated]);
  const group = totals.get(key) ?? {scope: row.scope, players: row.players, role: row.role,
    negotiated: row.negotiated, sockets: 0, receiverTicks: 0, controlBytes: 0, candidateBytes: 0, projections: 0};
  group.sockets++;
  group.receiverTicks += row.ticks;
  group.controlBytes += row.controlBytes;
  group.candidateBytes += row.candidateBytes;
  group.projections += row.projections;
  totals.set(key, group);
}
const groups = [...totals.values()].map(g => ({...g,
  savedBytesPerReceiverTick: (g.controlBytes - g.candidateBytes) / g.receiverTicks}));
console.log(JSON.stringify({transport: candidate.transport, inputSha256: {
  control: digest(join(controlDir, 'capture.json')), candidate: digest(join(candidateDir, 'capture.json')),
  descriptors: digest(descriptor),
}, groups, sockets: results}, null, 2));
