// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Replay the receiver's complete messages through the production SDK and sporting client.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createFileRegistry, fromBinary, toBinary} from '@bufbuild/protobuf';
import {World, types, v0, components} from '../../packages/sdk-ts/dist/index.js';
import {sportingVisit} from './visit/route/tag.js';

let replayMs = 0;
Object.defineProperty(globalThis, 'performance', {value: {now: () => replayMs}});
const generic = e => e.kind === 'changed' && e.typeName === types.transform;
const sha = data => createHash('sha256').update(data).digest('hex');

function socket(dir, label, mirror, target, expectedRevisions) {
  const trace = readFileSync(join(dir, label + '.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const {first, last, session, source} = trace[0];
  assert.equal(last - first, 119);
  const end = trace.at(-1);
  assert.equal(end.kind, 'end');
  const raw = readFileSync(join(dir, label + '.world'));
  assert.equal(raw.toString('ascii', 0, 4), 'OWC1');
  let cursor = 4;
  function payload(schema) {
    const size = raw.readUInt32LE(cursor);
    cursor += 4;
    assert(size > 0 && size <= raw.length - cursor, 'incomplete captured message');
    const start = cursor;
    cursor += size;
    return fromBinary(schema, raw.subarray(start, cursor));
  }
  const welcome = payload(v0.WelcomeSchema);
  assert.equal(welcome.sessionId, BigInt(session));
  assert.equal(welcome.projectedTransformSource, source);
  const descriptors = welcome.schemas.descriptors;
  const file = descriptors.file.find(f => f.package === 'paris.v1');
  assert(file, 'missing Paris descriptor in received Welcome');
  const registry = createFileRegistry(file, name => descriptors.file.find(f => f.name === name));
  const type = name => registry.getMessage(name);
  if (label === 'A-player') {
    const journal = JSON.parse(readFileSync(join(dir, 'score.json'))).score;
    assert.equal(journal.revision, expectedRevisions.length);
    const operations = journal.players[welcome.identity.perWorldId].outcomes;
    assert.deepEqual(operations.map(op => op.sequence), [1, 2, 3, 4]);
    for (const op of operations) {
      const trigger = trace.find(r => r.shot === op.sequence);
      const answer = trace.find(r => r.request === op.sequence);
      const shot = fromBinary(type('paris.v1.TagAttempt'), Uint8Array.from(op.arguments));
      assert.equal(shot.sequence, BigInt(op.sequence));
      assert.equal(shot.viewTick, BigInt(trigger.tick));
      assert.equal(op.rejection, answer.detail);
      const outcome = fromBinary(type('paris.v1.TagResult'), Uint8Array.from(op.result));
      assert.deepEqual([outcome.decision, Number(outcome.target), Number(outcome.revision), Number(outcome.commitTick)],
        answer.outcome, 'durable adjudication differs from player receipt');
    }
  }
  const player = type('paris.v1.TagPlayer');
  const display = type('paris.v1.TagDisplay');
  const actors = [false, true].map(coalesceMirrorTransforms => {
    const world = new World(welcome, {coalesceMirrorTransforms});
    return {world, game: sportingVisit(world, {welcome}, type, () => {})};
  });
  const frames = new Set(), revisions = new Set(), previous = new Map();
  const result = {sha256: sha(raw), packets: 0, otherEvents: 0, checkedGenericEvents: 0,
    windowRemoved: 0, fullStreamRemoved: 0, firstReplayUs: null, lastReplayUs: null};
  let finalMarker = 0n;
  while (cursor < raw.length) {
    const received = Number(raw.readBigUInt64LE(cursor));
    const rustCounts = [raw.readUInt32LE(cursor + 8), raw.readUInt32LE(cursor + 12)];
    cursor += 16;
    const msg = payload(v0.ServerMessageSchema);
    result.packets++;
    const logged = trace[result.packets];
    assert(logged && (logged.kind === 'end' ? result.packets === trace.length - 1 : logged.read_us === received),
      'message order differs from independent reader log');
    result.firstReplayUs ??= received;
    assert(received >= (result.lastReplayUs ?? received), 'receive time reversed');
    result.lastReplayUs = received;
    replayMs = (received - result.firstReplayUs) / 1000;
    const events = actors.map(({world, game}) => {
      const e = world.apply(msg);
      game.update(e, msg);
      return e;
    });
    assert.deepEqual(events.map(e => e.filter(generic).length), rustCounts, 'Rust and TypeScript callback counts differ');
    assert.deepEqual(events[0].filter(e => !generic(e)), events[1].filter(e => !generic(e)));
    result.otherEvents += events[0].filter(e => !generic(e)).length;
    const packet = msg.message, reliable = packet.case === 'componentChanged';
    const projected = reliable && packet.value.projectsTransform && !packet.value.removed;
    const tagged = reliable && packet.value.component?.type === actors[0].world.typeId('paris.tag_display/1');
    const timed = tagged ? fromBinary(display, packet.value.component.value) : undefined;
    if (timed?.complete && !timed.pose) finalMarker = timed.tick;
    const tick = projected ? timed?.tick : packet.case === 'state' ? packet.value.tick : undefined;
    for (const e of events[0]) {
      if (e.kind === 'left' || e.kind === 'entered') previous.delete(e.entity);
      if (!generic(e)) continue;
      result.checkedGenericEvents++;
      const poses = actors.map(({world}) => world.get(e.entity, types.transform, components.TransformSchema));
      assert.deepEqual(poses[0], poses[1], 'complete generic pose differs');
      const bytes = poses[0] && Buffer.from(toBinary(components.TransformSchema, poses[0]));
      const prev = previous.get(e.entity);
      const same = Boolean(tick !== undefined && prev?.tick === tick && prev.projected !== projected &&
        bytes && prev.bytes?.equals(bytes));
      assert.equal(events[1].some(v => generic(v) && v.entity === e.entity), !same, 'unexpected suppression');
      if (same) {
        assert.equal(e.entity, mirror, 'a non-mirror callback was removed');
        result.fullStreamRemoved++;
        if (tick >= BigInt(first) && tick <= BigInt(last)) result.windowRemoved++;
      }
      previous.set(e.entity, {tick, projected, bytes});
    }
    const snapshots = actors.map(({world, game}) => ({
      tick: world.tick, members: [...world.entities()], actor: game.actor, epoch: game.epoch, gameTick: game.tick,
      state: game.status(), frame: game.displayed(), score: world.get(target, 'paris.tag_player/1', player)
    }));
    assert.deepEqual(snapshots[0], snapshots[1], 'visible state or sporting consumer diverged');
    const {frame, score} = snapshots[0];
    if (score?.lastTagRevision) revisions.add(Number(score.lastTagRevision));
    if (frame?.tick >= BigInt(first) && frame.tick <= BigInt(last)) frames.add(Number(frame.tick));
  }
  assert.equal(cursor, raw.length);
  assert.equal(result.packets, trace.length - 1, 'unmatched reader messages');
  assert(finalMarker > BigInt(last + 20), 'incomplete final marker');
  assert.deepEqual([...revisions], expectedRevisions);
  assert.equal(frames.size, last - first + 1);
  assert(end.scores.some(([id, points, rev]) =>
    BigInt(id) === target && points === expectedRevisions.length && rev === (expectedRevisions.at(-1) ?? 0)));
  return {...result, sportingTicks: frames.size, revisions: [...revisions]};
}

const arguments_ = process.argv.slice(2);
const observed = arguments_.includes('--record-expiries');
const [directory, output, selected] = arguments_.filter(arg => arg !== '--record-expiries');
const cells = ['control', 'even-ab', 'odd-ba', 'odd-ab', 'even-ba'];
assert(output && (!selected || cells.includes(selected)),
  'expected campaign directory, output JSON and optional cell name');
const summary = {};
for (const cell of selected ? [selected] : cells) {
  const dir = join(directory, cell);
  const audit = JSON.parse(readFileSync(join(dir, observed && cell !== 'control' ? 'observed.json' : 'audit.json')));
  const receipt = JSON.parse(readFileSync(join(dir, 'cell.json')));
  assert(receipt.complete && receipt.transport === 'webtransport');
  const ids = ['A', 'B'].map(region => {
    const last = readFileSync(join(dir, region + '-player.jsonl'), 'utf8').trim().split('\n').at(-1);
    return BigInt(JSON.parse(last).actor);
  });
  assert.notEqual(ids[0], ids[1]);
  const shots = readFileSync(join(dir, 'A-player.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
    .filter(r => r.kind === 'result');
  assert.deepEqual(shots.map(s => s.request), [1, 2, 3, 4]);
  const revisions = shots.filter(s => s.outcome[0] === 1 && BigInt(s.outcome[1]) === ids[1]).map(s => s.outcome[2]);
  if (!observed || cell === 'control') assert.deepEqual(revisions, [1, 2, 3, 4]);
  assert.deepEqual(shots, audit.results);
  const sockets = {};
  for (const [index, region] of ['A', 'B'].entries()) {
    for (const role of ['new', 'rescue', 'player']) {
      const label = region + '-' + role;
      const row = socket(dir, label, ids[1-index], ids[1], revisions);
      assert.equal(row.windowRemoved, audit.sockets[label].duplicate_apps);
      if (cell === 'control' || role !== 'rescue') assert.equal(row.fullStreamRemoved, 0);
      else assert(row.windowRemoved > 0);
      sockets[label] = row;
    }
  }
  summary[cell] = {netemSeed: receipt.netem_seed ?? 42, allShotsScored: revisions.length === 4,
    actions: shots.map(({request, status, detail, outcome}) => ({request, status, detail, outcome})), sockets};
}
writeFileSync(output, JSON.stringify(summary, null, 2) + '\n');
