// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Replay the receiver's complete messages through the production SDK and sporting client.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createFileRegistry, fromBinary, toBinary} from '@bufbuild/protobuf';
import {World, types, v0, components} from '../../packages/sdk-ts/dist/index.js';
import {sportingVisit} from './visit/route/tag.js';

let replayMs = 0;
Object.defineProperty(globalThis, 'performance', {value: {now: () => replayMs}});
const generic = e => e.kind === 'changed' && e.typeName === types.transform;
const sha = data => createHash('sha256').update(data).digest('hex');

function capture(dir, label) {
  const trace = [], timers = new Map();
  for (const row of readFileSync(join(dir, label + '.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)) {
    if (row.kind !== 'timer') trace.push(row);
    else {
      assert(label === 'B-player' && trace.length > 1 && trace.at(-1).kind !== 'end');
      if (!timers.has(trace.length)) timers.set(trace.length, []);
      timers.get(trace.length).push(row);
    }
  }
  if (timers.size) assert(JSON.parse(readFileSync(join(dir, 'cell.json'))).selector_timers);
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
  function* packets() {
    let count = 0;
    while (cursor < raw.length) {
      const received = Number(raw.readBigUInt64LE(cursor));
      const rustCounts = [raw.readUInt32LE(cursor + 8), raw.readUInt32LE(cursor + 12)];
      cursor += 16;
      const msg = payload(v0.ServerMessageSchema);
      const logged = trace[++count];
      assert(logged && (logged.kind === 'end' ? count === trace.length - 1 : logged.read_us === received),
        'message order differs from independent reader log');
      yield {msg, received, rustCounts, logged};
    }
    assert.equal(cursor, raw.length);
    assert.equal(count, trace.length - 1, 'unmatched reader messages');
  }
  return {trace, timers, first, last, end, raw, welcome, type, packets: packets()};
}

// The reader advances its walk acknowledgement on raw State packets, even
// when the SDK has already applied a newer display tick.
function walkEvidence(dir, window, refill, cadence, deferTail, delay = 0, scan = false, repeat = false, selector = 0, extension = 0) {
  assert([0, 10, 12].includes(extension));
  if (extension) assert(cadence && !selector && !refill && !deferTail && !scan && !repeat);
  const {first, last, end, raw, welcome, type, packets, trace, timers} = capture(dir, 'B-player');
  let index = 0, newestWalk = -1;
  assert.deepEqual([first, last], [window.first, window.last]);
  const world = new World(welcome);
  const pose = type('paris.v1.WalkPose'), display = type('paris.v1.TagDisplay');
  let actor, lastOffer = 0, ack = 0, offered = 0, sent = 0, extra = null;
  const displays = [];
  let latestDisplay = 0, count = 0, onState = 0, lastDispatch = 0;
  let previousEndpoint = 0, firstOffer = 0, lastDispatchUs = 0;
  const deadlines = [5000, 20000].slice(0, selector);
  function select(kind, tick, row) {
    if (!selector || actor === undefined || tick < first + delay || tick > last || ack >= 192 || count >= 40)
      return;
    const through = Math.min(ack + 24, 192);
    const gap = tick - lastOffer;
    const pause = tick >= first + 36 && tick <= first + 63;
    let due;
    if (!count) due = kind === 'display';
    else if (kind === 'timer') {
      assert(!ack && tick === firstOffer && latestDisplay <= last && deadlines.length);
      const {due_us: deadline, elapsed_us: elapsed} = row.walk_selector;
      assert(deadline === deadlines[0] && elapsed >= deadline);
      while (deadlines.length && deadlines[0] <= elapsed) deadlines.shift();
      due = true;
    } else if (count === 1 && !ack) due = false;
    else if (kind === 'stalled') due = count === 38 && gap >= 3 && ack === previousEndpoint && ack < 168 && offered >= 168;
    else if (offered === 192) due = previousEndpoint < 192;
    else if (through === 192) due = true;
    else if (count >= 38) due = count === 38 && offered < 168 && through >= 168;
    else due = through - offered >= (pause ? 4 : 6) || (kind === 'display' && gap >= (pause ? 3 : 6));
    if (!due) return;
    assert.deepEqual([row.walk_selector.number, row.walk_selector.trigger, row.walk_selector.offset],
      [count + 1, kind, tick - first]);
    const elapsed = row.walk_selector.elapsed_us;
    assert(Number.isSafeInteger(elapsed) && elapsed >= lastDispatchUs && (count || elapsed === 0));
    lastDispatchUs = elapsed;
    if (kind !== 'timer') {
      assert.equal(row.walk_selector.due_us, null);
      if (count) deadlines.length = 0;
    }
    if (!count) firstOffer = tick;
    lastOffer = tick;
    previousEndpoint = offered;
    offered = through;
    return [Number(actor), ack + 1, offered];
  }
  const wait = tick => deferTail && tick >= last - 2 && tick < last && offered >= 168 &&
    ack < 168 && ack + 2 * (last - tick) >= 168;
  for (const {msg, logged} of packets) {
    index++;
    for (const timer of timers.get(index) ?? []) {
      const steps = select('timer', timer.tick, timer);
      assert(steps);
      assert.deepEqual(timer.sent_steps, steps);
      sent += steps[2] - steps[1] + 1;
      count++;
    }
    world.apply(msg);
    actor ??= world.controlledBy(welcome.identity.perWorldId);
    const packet = msg.message;
    let batch, spare;
    if (packet.case === 'state') {
      const previous = ack, priorTick = newestWalk;
      const {tick, serverTimeUs, values} = packet.value;
      const acks = [];
      for (const {entity, component} of values) {
        if (component?.type !== world.typeId('paris.walk_pose/1')) continue;
        const applied = Number(fromBinary(pose, component.value).applied);
        acks.push([Number(entity), applied]);
        if (entity === actor) {
          ack = Math.max(ack, applied);
          newestWalk = Math.max(newestWalk, Number(tick));
        }
      }
      assert.deepEqual([logged.kind, logged.tick, logged.prepared_us, logged.acks],
        ['state', Number(tick), Number(serverTimeUs), acks]);
      assert(ack <= offered, 'applied walk exceeds the offered range');
      if (selector) {
        const poseAck = acks.find(([id]) => id === Number(actor));
        if (poseAck && Number(tick) >= first) {
          if (ack > previous) batch = select('state', Number(tick), logged);
          else if (Number(tick) > priorTick && poseAck[1] === ack && ack > 0)
            batch = select('stalled', Number(tick), logged);
        }
      } else if (cadence && Number(tick) >= first + 40 && Number(tick) <= last && Number(tick) > latestDisplay &&
          Number(tick) >= lastOffer + 3 && ack > previous && ack < 192 && !wait(Number(tick))) {
        lastOffer = Number(tick);
        offered = Math.min(ack + 24, 192);
        batch = [Number(actor), ack + 1, offered];
      } else if (extension && count && Number(tick) >= first + delay && Number(tick) <= last &&
          ack > previous && ack < 192 && Math.min(192, ack + 24) >= offered + extension &&
          count + Math.floor((last - lastOffer) / 3) < 40) {
        spare = extension;
        offered = Math.min(ack + 24, 192);
        batch = [Number(actor), ack + 1, offered];
      } else if (refill && !extra && Number(tick) >= first + 40 && Number(tick) <= last &&
          ack > previous && offered - ack <= refill && ack <= 168) {
        extra = {offset: Number(tick) - first, ack, repeated: offered - ack};
        offered = ack + 24;
        batch = [Number(actor), ack + 1, offered];
      }
    } else assert.notEqual(logged.kind, 'state');
    if (packet.case === 'componentChanged' && !packet.value.removed &&
        packet.value.component?.type === world.typeId('paris.tag_display/1')) {
      const tick = Number(fromBinary(display, packet.value.component.value).tick);
      latestDisplay = Math.max(latestDisplay, tick);
      if (selector) {
        batch = select('display', tick, logged);
        if (batch) {
          assert.deepEqual([logged.kind, logged.tick, logged.id], ['display', tick, Number(packet.value.entity)]);
          displays.push({session: Number(welcome.sessionId), entity: logged.id, tick, read_us: logged.read_us,
            applied_us: logged.applied_us, bytes: logged.bytes, digest: sha(packet.value.component.value),
            sdk_stream_us: logged.sdk_stream_us});
        }
      } else if (actor !== undefined && tick >= first + delay && tick <= last && tick >= lastOffer + 3 && ack < 192 && !wait(tick)) {
        let base = ack;
        if (repeat && logged.walk_repeat) {
          const retry = logged.walk_repeat;
          assert.equal(ack + 24, offered);
          if (retry.reason === 'advanced') {
            const next = trace[index + retry.count];
            assert(next.kind === 'state' && next.tick <= last && next.walk_ack_us <= retry.release);
            base = next.acks.find(([id]) => id === Number(actor))[1];
            assert(base > ack && base <= offered);
          }
          assert.equal(base, retry.base);
        }
        if (scan) {
          const [, available] = logged.walk_ready;
          let consumed = 0;
          // Each following State is checked against its captured packet in this loop.
          if (lastOffer && ack + 24 < 192 && newestWalk < tick && available <= 4) {
            for (const next of trace.slice(index + 1, index + 1 + available)) {
              consumed++;
              if (next.kind === 'display' && next.tick >= tick + 3) break;
              if (next.kind !== 'state' || next.tick < tick) continue;
              const poseAck = next.acks.find(([id]) => id === Number(actor));
              if (!poseAck) continue;
              if (next.tick === tick) base = Math.max(base, poseAck[1]);
              break;
            }
          }
          assert.deepEqual(logged.walk_scan, [consumed, base]);
          assert(base <= offered);
        }
        lastOffer = tick;
        offered = Math.min(base + 24, 192);
        batch = [Number(actor), base + 1, offered];
        assert.deepEqual([logged.kind, logged.tick, logged.id], ['display', tick, Number(packet.value.entity)]);
        displays.push({session: Number(welcome.sessionId), entity: logged.id, tick, read_us: logged.read_us,
          applied_us: logged.applied_us, bytes: logged.bytes, digest: sha(packet.value.component.value),
          sdk_stream_us: logged.sdk_stream_us});
      }
    }
    if (batch) {
      lastDispatch = logged.tick;
      sent += batch[2] - batch[1] + 1;
      count++;
      if (packet.case === 'state') onState++;
    }
    assert.equal(Object.hasOwn(logged, 'walk_selector'), Boolean(selector && batch));
    assert.equal(logged.walk_extension, spare);
    assert.deepEqual(logged.sent_steps, batch, 'walk batch differs from the received acknowledgements');
  }
  assert.deepEqual([Number(actor), ack], [end.actor, end.ack]);
  assert(count <= 40 + Number(Boolean(extra)), 'walk packet budget exceeded');
  return {sha256: sha(raw), lastOffer: extension ? lastDispatch : lastOffer, offered, ack, extra, count, onState, displays, repeated: sent - offered};
}

// Rebuild the trial's application order from the original SDK delivery order.
// Only datagrams may pass the held stream. Every deferred message keeps its slot.
function heldView(inputs, first) {
  const expected = [], pending = [];
  let previous = 0, released = false, report;
  const ordered = [...inputs].sort((a, b) => a.ordinal - b.ordinal);
  for (const [i, row] of ordered.entries()) {
    assert.equal(row.ordinal, i + 1, 'missing SDK input');
    assert(Number.isSafeInteger(row.received) && previous <= row.received && row.received <= row.read,
      'inconsistent SDK input clock');
    assert(typeof row.stream === 'boolean' && (row.stream || row.state != null), 'unexpected datagram');
    previous = row.received;
    if (!released && row.stream && (pending.length || row.display === first + 12)) {
      pending.push(row);
      continue;
    }
    expected.push(row.ordinal);
    if (!released && row.state >= first + 17) {
      released = true;
      if (pending.length) {
        assert(pending.length <= 512 && pending[0].read >= row.read, 'invalid release');
        report = {count: pending.length, release: row.state - first, first_us: pending[0].received,
          release_us: row.read, wait_us: pending[0].read - pending[0].received};
        expected.push(...pending.map(p => p.ordinal));
      }
    }
  }
  assert(released, 'missing State release');
  assert.deepEqual(inputs.map(i => i.ordinal), expected, 'held stream changed application order');
  return report ?? {count: 0};
}

// Replay the Rust reader's predicate at each reliable display change. A player
// may re-enter through a snapshot without a separate pose change on that tick.
function eligibility(dir, window, limit, hold, sdkOrder = false) {
  const inputs = [];
  assert(limit == null || (Number.isInteger(limit) && limit >= 0 && limit <= 5));
  const eligible = new Set();
  const {first, last, end, raw, welcome, type, packets} = capture(dir, 'A-player');
  // The held pass validates every ordinal, timestamp and release against the log.
  // Start with a fresh World so later State packets cannot leak into earlier views.
  const ordered = sdkOrder ? [...packets].sort((a, b) =>
    (a.logged.sdk_input?.[0] ?? Infinity) - (b.logged.sdk_input?.[0] ?? Infinity)) : packets;
  assert.deepEqual([first, last], [window.first, window.last]);
  const world = new World(welcome);
  const player = type('paris.v1.TagPlayer'), display = type('paris.v1.TagDisplay');
  const scene = type('paris.v1.World');
  const markers = new Map(), ready = new Set(), triggers = [], replies = [], displays = [];
  const spacing = 22;
  const candidates = [];
  let actor, lastShot = 0, newestState = null;
  for (const {msg, logged} of ordered) {
    world.apply(msg);
    actor ??= world.controlledBy(welcome.identity.perWorldId);
    const packet = msg.message;
    if (packet.case === 'state') {
      const tick = Number(packet.value.tick);
      assert.deepEqual([logged.kind, logged.tick], ['state', tick]);
      newestState = Math.max(newestState ?? tick, tick);
    } else assert.notEqual(logged.kind, 'state');
    if (packet.case === 'actionResult') {
      const {requestId, status, reason} = packet.value;
      assert.deepEqual([logged.kind, logged.request, logged.status, logged.detail],
        ['result', Number(requestId), status, reason]);
      replies.push(Number(requestId));
    } else assert.notEqual(logged.kind, 'result');
    const change = packet.case === 'componentChanged' && packet.value;
    const timed = change && !change.removed && change.component?.type === world.typeId('paris.tag_display/1')
      ? fromBinary(display, change.component.value) : undefined;
    if (hold && logged.kind !== 'end') {
      const [ordinal, received, stream] = logged.sdk_input;
      inputs.push({ordinal, received, stream, read: logged.read_us,
        state: packet.case === 'state' ? Number(packet.value.tick) : null,
        display: timed && Number(timed.tick)});
    } else assert.equal(logged.sdk_input, undefined);
    let expected;
    if (timed && timed.tick >= BigInt(first)) {
      const tick = Number(timed.tick);
      if (!timed.pose) {
        assert(!markers.has(tick), 'duplicate scene marker');
        markers.set(tick, timed.complete);
      }
      if (actor !== undefined && timed.complete) {
        const ids = [...world.entities()];
        const current = id => {
          const stamp = world.get(id, 'paris.tag_display/1', display);
          return stamp?.complete && stamp.tick === timed.tick ? stamp : undefined;
        };
        const players = ids.filter(id => world.get(id, 'paris.tag_player/1', player));
        if (ids.some(id => world.get(id, 'paris.world/1', scene) && current(id)) &&
            players.includes(actor) && players.length === 2 && players.every(id => current(id)?.pose?.translation)) {
          // A later message at the same tick cannot reduce the highest State tick seen.
          if (!ready.has(tick) && tick >= first + 12 && tick <= last) {
            assert.deepEqual([logged.kind, logged.tick, logged.id], ['display', tick, Number(change.entity)]);
            const read = sdkOrder ? logged.sdk_input[1] : logged.read_us;
            candidates.push({tick, newestState, read_us: read, applied_us: read + (logged.applied_us - logged.read_us)});
          }
          ready.add(tick);
          if (limit == null || newestState == null || newestState - tick <= limit) eligible.add(tick);
          if (eligible.has(tick) && tick <= last && tick >= first + 12 && tick >= lastShot + spacing && triggers.length < 4) {
            expected = triggers.push(tick);
            lastShot = tick;
          }
        }
      }
    }
    if (sdkOrder) continue;
    assert.equal(logged.shot, expected, 'Rust trigger differs from SDK eligibility replay');
    if (expected) {
      assert.deepEqual([logged.kind, logged.tick, logged.id], ['display', lastShot, Number(change.entity)]);
      displays.push({request: expected, session: Number(welcome.sessionId), entity: logged.id, tick: lastShot,
        read_us: logged.read_us, sdk_read_us: logged.sdk_input?.[1], bytes: logged.bytes, digest: sha(change.component.value),
        sdk_stream_us: logged.sdk_stream_us});
    }
  }
  assert.equal(actor, BigInt(end.actor));
  const ticks = Array.from({length: 120}, (_, i) => first+i);
  assert.deepEqual([...markers.keys()].slice(0, 120), ticks);
  assert([...markers.keys()].at(-1) > last + 20, 'truncated observation after the window');
  const gaps = ticks.filter(t => !markers.get(t));
  assert.deepEqual(gaps, window.incomplete['A-player']);
  assert(gaps.length, 'expected a pause');
  if (sdkOrder) return {candidates, triggers};
  assert.deepEqual(replies, triggers.map((_, i) => i+1), 'unpaired action results');
  const recovered = gaps.at(-1) < last ? gaps.at(-1) + 1 : null;
  const latestThird = last - spacing;
  const earliest = triggers.length >= 3 ? triggers[2] + spacing : null;
  const next = earliest === null ? null : [...eligible].find(t => t >= earliest) ?? null;
  assert.equal(triggers[3] ?? null, next !== null && next <= last ? next : null);
  const fourth = earliest === null ? 'missing third trigger' : triggers.length === 4 ? 'sent' : earliest > last ? 'outside window' : 'no eligible view';
  const clock = join(dir, 'clock-lead.json');
  const phase = existsSync(clock) && JSON.parse(readFileSync(clock)).A.phases?.[latestThird - first];
  if (phase) assert.equal(phase.tick, latestThird);
  return {diagnosticOnly: true, sha256: sha(raw), first, last, triggers, replies, displays, candidates, recovered,
    hold: hold ? heldView(inputs, first) : undefined, incompleteTicks: gaps.length, completeWithoutPair: ticks.filter(t => markers.get(t) && !ready.has(t)),
    remainingAfterThird: earliest === null ? null : last - triggers[2], latestThird, previousPublication: phase?.previous_b, earliestFourth: earliest,
    margin: earliest === null ? null : last - earliest, firstReadyAtSpacing: next, fourth};
}

// A failed walk or a rejected action can stop the strict pause audit before
// socket replay. Check the score independently without manufacturing an audit.
function reconcileScores(dir, receipt, window, eligibility) {
  const bytes = readFileSync(join(dir, 'score.json'));
  const {format, binding, score} = JSON.parse(bytes);
  assert.equal(format, 'osage-paris-regional-score/1');
  assert.equal(binding.course, score.course);
  assert.equal(score.course.split('/')[0], receipt.manifest);
  assert.deepEqual(binding.regions, ['A', 'B']);
  // The regional store creates a recipient entry only on the first successful tag.
  assert.deepEqual(Object.keys(score.players).sort(), score.revision ? ['A-player', 'B-player'] : ['A-player']);
  const a = capture(dir, 'A-player'), b = capture(dir, 'B-player');
  const ids = [a.end.actor, b.end.actor];
  assert(ids.every(id => Number.isSafeInteger(id) && id > 0) && ids[0] !== ids[1]);
  const source = score.players['A-player'], target = score.players['B-player'];
  // Count slots from independent SDK replay, even when recovery never reaches a third view.
  const requests = eligibility.replies;
  assert(requests.length === 4 || requests.length === 3 ||
    ([1, 2].includes(requests.length) && eligibility.recovered === null));
  assert.deepEqual(source.outcomes.map(op => op.sequence), requests);
  if (target) assert.deepEqual(target.outcomes, []);
  const triggers = a.trace.filter(row => row.shot !== undefined);
  assert.deepEqual(triggers.map(row => row.shot), requests);
  let revision = 0;
  const decisions = source.outcomes.map((op, index) => {
    for (const payload of [op.arguments, op.result]) {
      assert(payload.every(v => Number.isInteger(v) && v >= 0 && v <= 255), 'invalid journal bytes');
    }
    const attempt = fromBinary(a.type('paris.v1.TagAttempt'), Uint8Array.from(op.arguments));
    assert.deepEqual([op.actor, op.epoch, Number(attempt.epoch), Number(attempt.sequence), Number(attempt.viewTick)],
      [ids[0], score.epoch, score.epoch, op.sequence, triggers[index].tick]);
    const result = fromBinary(a.type('paris.v1.TagResult'), Uint8Array.from(op.result));
    const outcome = [result.decision, Number(result.target), Number(result.revision), Number(result.commitTick)];
    if (op.rejection) {
      assert(['view tick expired', 'view tick unavailable'].includes(op.rejection));
      assert.deepEqual(op.result, [], 'rejection carries a durable result');
    } else {
      assert.deepEqual(outcome.slice(0, 3), [1, ids[1], ++revision], 'wrong durable tag revision');
      assert(outcome[3] >= triggers[index].tick);
    }
    return {request: op.sequence, reason: op.rejection, revision, outcome};
  });
  assert.deepEqual([score.revision, source.times_tagged, source.last_tag, source.last_action],
    [revision, 0, 0, revision],
    'journal totals differ from successful tags');
  if (revision) assert.deepEqual([target.times_tagged, target.last_tag, target.last_action], [revision, revision, 0]);

  const readers = {};
  for (const region of ['A', 'B']) {
    const sessions = new Set();
    for (const role of ['player', 'old', 'new']) {
      const label = region + '-' + role;
      const {trace, first, last, end, raw, welcome, type, packets} =
        label === 'A-player' ? a : label === 'B-player' ? b : capture(dir, label);
      assert.deepEqual([trace[0].label, welcome.identity.perWorldId, first, last],
        [label, label, window.first, window.last]);
      assert(!sessions.has(welcome.sessionId), 'duplicate SDK session');
      sessions.add(welcome.sessionId);
      const world = new World(welcome), player = type('paris.v1.TagPlayer');
      const display = type('paris.v1.TagDisplay');
      const series = [[], []], visibility = [[], []];
      const brackets = [], actionBrackets = [], waiting = [], states = [];
      const timed = receipt.score_receive && region === 'B';
      const walkPose = type('paris.v1.WalkPose');
      const firstDisplays = new Map();
      let preceding = null, replies = 0, prior = 0;
      for (const {msg, received, logged} of packets) {
        assert(received >= prior, 'score receipt clock reversed');
        prior = received;
        world.apply(msg);
        const packet = msg.message;
        if (timed && packet.case === 'state') {
          const tick = Number(packet.value.tick), prepared = Number(packet.value.serverTimeUs);
          assert.deepEqual([logged.kind, logged.tick, logged.prepared_us], ['state', tick, prepared]);
          assert(prepared <= received, 'State clock ahead of receipt');
          const poses = packet.value.values.filter(v => v.component?.type === world.typeId('paris.walk_pose/1'));
          const acks = poses.map(v => [Number(v.entity), Number(fromBinary(walkPose, v.component.value).applied)]);
          assert.deepEqual(logged.acks, acks, 'reader walk acknowledgements differ from raw State');
          const own = acks.filter(([entity]) => entity === ids[1]);
          assert(own.length <= 1, 'duplicate B walk acknowledgement');
          states.push({tick, prepared, received, applied: own[0]?.[1] ?? null});
        }
        if (packet.case === 'componentChanged' && !packet.value.removed &&
            packet.value.component?.type === world.typeId('paris.tag_display/1')) {
          preceding = {entity: Number(packet.value.entity), digest: sha(packet.value.component.value), received};
          if (timed) {
            preceding.sdk_stream_us = logged.sdk_stream_us;
            const tick = Number(fromBinary(display, packet.value.component.value).tick);
            if (tick >= first && tick <= last) {
              assert.deepEqual([logged.kind, logged.tick, logged.id], ['display', tick, preceding.entity]);
              if (!firstDisplays.has(tick)) firstDisplays.set(tick, {tick, ...preceding});
            }
          }
          for (const bracket of waiting) bracket.next = preceding;
          waiting.length = 0;
        }
        if (logged.kind === 'end') {
          assert.equal(packet.case, 'componentChanged');
          assert(!packet.value.removed && packet.value.component?.type === world.typeId('paris.tag_display/1'));
          const marker = fromBinary(display, packet.value.component.value);
          assert(!marker.pose && marker.tick > BigInt(last + 20), 'truncated score replay');
        }
        if (packet.case === 'actionResult') {
          assert.equal(label, 'A-player');
          const op = source.outcomes[replies], decision = decisions[replies++];
          const {requestId, status, reason, result} = packet.value;
          assert.deepEqual([Number(requestId), status, reason, [...result]],
            [op.sequence, op.rejection ? 2 : 1, op.rejection, op.result], 'reply differs from durable result');
          assert.deepEqual([logged.kind, logged.request, logged.status, logged.detail, logged.outcome],
            ['result', op.sequence, status, reason, decision.outcome]);
          decision.reply_us = received;
        } else assert.notEqual(logged.kind, 'result');
        if (packet.case === 'componentChanged' && !packet.value.removed &&
            packet.value.component?.type === world.typeId('paris.tag_player/1')) {
          const state = fromBinary(player, packet.value.component.value);
          assert.deepEqual([logged.kind, logged.id, logged.points, logged.revision],
            ['score', Number(packet.value.entity), Number(state.timesTagged), Number(state.lastTagRevision)]);
        } else assert.notEqual(logged.kind, 'score');
        for (const [i, id] of ids.entries()) {
          const state = world.get(BigInt(id), 'paris.tag_player/1', player);
          if (Boolean(state) !== (visibility[i].at(-1)?.present ?? false)) {
            visibility[i].push({received, present: Boolean(state)});
          }
          if (!state) continue; // An absent mirror has no visible score.
          const current = Number(i ? state.lastTagRevision : state.lastActionRevision);
          assert.deepEqual([Number(state.epoch), Number(state.timesTagged), Number(state.lastTagRevision),
            Number(state.lastActionRevision)], [score.epoch, i ? current : 0, i ? current : 0, i ? 0 : current],
            'inconsistent public score fields');
          const seen = series[i];
          if (current === seen.length - 1) continue;
          assert(current === seen.length && current <= revision, 'missing, invented or reversed public revision');
          if ((i === 1 || timed) && current > 0) {
            // Snapshot re-entry need not have an individual component write.
            const bracket = logged.kind === 'score' ? {previous: preceding, bytes: logged.bytes} : null;
            if (bracket && timed) {
              assert.equal(logged.id, id);
              bracket.sdk_stream_us = logged.sdk_stream_us;
            }
            (i === 1 ? brackets : actionBrackets).push(bracket);
            if (bracket) waiting.push(bracket);
          }
          seen.push(received);
        }
      }
      assert.equal(replies, label === 'A-player' ? requests.length : 0);
      if (role === 'player') assert.equal(world.controlledBy(welcome.identity.perWorldId), BigInt(end.actor));
      assert(series.every(s => s.length === revision + 1), 'incomplete public score history');
      const missing = ids.filter(id => !world.get(BigInt(id), 'paris.tag_player/1', player));
      if (missing.length) {
        assert(region === 'A' && eligibility.recovered === null, 'missing final player');
        assert.deepEqual(missing, [ids[1]], 'missing local player');
      }
      assert.deepEqual([...end.scores].sort((x, y) => x[0]-y[0]),
        [[ids[0], 0, 0], [ids[1], revision, revision]].filter(([id]) => !missing.includes(id)).sort((x, y) => x[0]-y[0]));
      readers[label] = {session: Number(welcome.sessionId), sha256: sha(raw), missing,
        action_us: series[0].slice(1), tag_us: series[1].slice(1), visibility, brackets, actionBrackets, states, firstDisplays: [...firstDisplays.values()], last_us: prior};
    }
  }
  return {journal: sha(bytes), ids, epoch: score.epoch, revision, decisions, readers};
}

function socket(dir, label, mirror, target, expectedRevisions, recovery) {
  const {trace, first, last, end, raw, welcome, type, packets} = capture(dir, label);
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
  const returns = [];
  let finalMarker = 0n;
  for (const {msg, received, rustCounts} of packets) {
    result.packets++;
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
    if (recovery) {
      if (timed && !timed.complete) assert(!frame, "stale sporting frame after incomplete marker");
      const world = actors[0].world;
      for (const e of events[0]) {
        if (e.entity !== mirror || e.kind !== 'entered' || label[0] !== 'A') continue;
        const stamp = world.get(mirror, 'paris.tag_display/1', display);
        if (!stamp || stamp.tick < BigInt(recovery.first_absent)) continue;
        assert(stamp.complete && stamp.pose?.translation, 'incomplete mirror snapshot');
        assert.equal(stamp.tick, packet.value.snapshotTick);
        assert.deepEqual(stamp.pose.translation, world.get(mirror, types.transform, components.TransformSchema)?.translation);
        returns.push({tick: Number(stamp.tick), received});
      }
      if (frame?.tick >= BigInt(first) && frame.tick <= BigInt(last)) {
        assert(frame.objects.has(mirror), 'complete frame lacks remote player');
        if (frame.tick === BigInt(recovery.complete_tick)) result.firstRecoveredUs ??= received;
      }
    }
    if (score?.lastTagRevision) revisions.add(Number(score.lastTagRevision));
    if (frame?.tick >= BigInt(first) && frame.tick <= BigInt(last)) frames.add(Number(frame.tick));
  }
  assert(finalMarker > BigInt(last + 20), 'incomplete final marker');
  assert.deepEqual([...revisions], expectedRevisions);
  if (recovery) {
    const expected = Array.from({length: last-first+1}, (_, i) => first+i)
      .filter(t => !recovery.missing.includes(t));
    assert.deepEqual([...frames], expected, 'sporting images differ from complete markers');
    assert(result.firstRecoveredUs);
    if (label[0] === 'A') {
      assert.equal(returns.length, 1, 'expected a single mirror re-entry');
      assert.equal(returns[0].tick, recovery.complete_tick);
      assert(returns[0].received <= result.firstRecoveredUs);
      result.reentry = returns[0];
    }
  } else assert.equal(frames.size, last - first + 1);
  assert(end.scores.some(([id, points, rev]) =>
    BigInt(id) === target && points === expectedRevisions.length && rev === (expectedRevisions.at(-1) ?? 0)));
  return {...result, sportingTicks: frames.size, revisions: [...revisions]};
}

// Reconstruct the contiguous tail only when service actually publishes a new pose.
function hintHistory(path, actor, session) {
  const ticks = new Map();
  let head = 0, tail = 0;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.includes('osage_input_timing:')) continue;
    const fields = Object.fromEntries([...line.matchAll(/(\w+)="?(\w+)/g)].map(([, k, v]) => [k, v]));
    if (Number(fields.actor) !== actor) continue;
    if (fields.session !== undefined) assert.equal(Number(fields.session), session, 'walk session changed');
    const tick = Number(fields.tick), end = Number(fields.last);
    if (fields.stage === 'queued') {
      assert.equal(Number(fields.applied), head);
      assert.equal(head + Number(fields.pending), Math.max(tail, end), 'inconsistent admitted tail');
      tail = Math.max(tail, end);
      assert(tail <= Math.min(head + 48, 192));
    } else if (fields.stage === 'applied') {
      assert.equal(Number(fields.first), head + 1);
      head = Math.min(head + 1, tail);
      assert.equal(end, head);
      assert.equal(head + Number(fields.pending), tail);
      const substeps = (ticks.get(tick)?.substeps ?? 0) + 1;
      assert(substeps <= 2, 'extra movement substep');
      ticks.set(tick, {head, tail, substeps});
    }
  }
  assert(ticks.size && head <= 192);
  return ticks;
}

function hintBudget(dir) {
  const result = {};
  for (const side of ['A', 'B']) {
    const owner = capture(dir, side + '-player');
    const actor = owner.end.actor;
    const history = hintHistory(join(dir, side === 'A' ? 'server.log' : 'target-server.log'), actor, owner.trace[0].session);
    const samples = new Map();
    for (const role of ['player', 'old', 'new']) {
      const label = side + '-' + role;
      const {first, last, end, welcome, type, packets} = role === 'player' ? owner : capture(dir, label);
      const world = new World(welcome), schema = type('paris.v1.WalkPose');
      const poseId = world.typeId('paris.walk_pose/1');
      assert(poseId && schema.fields.some(f => f.name === 'admitted_through' && f.number === 5));
      const row = result[label] = {states: 0, bytes: 0, peak: 0, poses: 0, same: 0, enter: 0,
        delta: 0, ownerDelta: 0, peakWithHint: 0, maxDelta: 0, windowBytes: 0, windowDelta: 0};
      const seen = new Set();
      for (const {msg, logged} of packets) {
        world.apply(msg);
        const {case: kind, value} = msg.message;
        if (kind === 'entityEnter') {
          for (const c of value.components.filter(c => c.type === poseId)) {
            assert.equal(fromBinary(schema, c.value).admittedThrough, undefined);
            row.enter++;
          }
        }
        if (kind !== 'state') continue;
        const tick = Number(value.tick);
        const bytes = toBinary(v0.ServerMessageSchema, msg).length;
        assert.deepEqual([logged.kind, logged.tick, logged.prepared_us, logged.bytes],
          ['state', tick, Number(value.serverTimeUs), bytes]);
        assert(!seen.has(tick), 'split or repeated State');
        seen.add(tick);
        const poses = value.values.filter(v => v.component?.type === poseId);
        if (!poses.length) assert.deepEqual(logged.acks, []);
        assert(poses.length <= 1, 'unexpected additional walk pose');
        let delta = 0;
        if (poses.length) {
          const {entity, component} = poses[0];
          const pose = fromBinary(schema, component.value);
          assert.equal(pose.admittedThrough, undefined);
          assert.equal(Number(entity), actor, 'pose crossed regions');
          assert.deepEqual(logged.acks, [[actor, Number(pose.applied)]]);
          const controlled = welcome.identity && world.controlledBy(welcome.identity.perWorldId);
          assert.equal(controlled === entity, role === 'player', 'wrong controlling reader');
          const current = history.get(tick);
          assert(current?.substeps === 2 && current.head === Number(pose.applied), 'pose differs from regional prefix');
          const key = [tick, value.serverTimeUs, pose.applied].join('/');
          const original = component.value;
          assert.equal(Buffer.compare(toBinary(schema, pose), original), 0, 'pose did not round-trip');
          if (role === 'player') samples.set(key, original);
          else if (samples.has(key)) {
            assert.deepEqual(original, samples.get(key), 'recipient-specific pose bytes');
            row.same++;
          }
          pose.admittedThrough = BigInt(current.tail);
          component.value = toBinary(schema, pose);
          delta = toBinary(v0.ServerMessageSchema, msg).length - bytes;
          component.value = original;
          assert(delta >= 2 && delta <= 6);
          row.poses++;
          if (controlled === entity) row.ownerDelta += delta;
        }
        row.states++;
        row.bytes += bytes;
        row.delta += delta;
        row.peak = Math.max(row.peak, bytes);
        row.maxDelta = Math.max(row.maxDelta, delta);
        row.peakWithHint = Math.max(row.peakWithHint, bytes + delta);
        if (first <= tick && tick <= last) {
          row.windowBytes += bytes;
          row.windowDelta += delta;
        }
      }
      assert.equal(end.actor, role === 'player' ? actor : null);
      assert(row.poses > 0);
    }
  }
  return result;
}

const arguments_ = process.argv.slice(2);
if (arguments_[0] === '--hint-budget') {
  assert(arguments_.length > 1, 'expected at least one captured cell directory');
  for (const dir of arguments_.slice(1)) console.log(JSON.stringify({dir, readers: hintBudget(dir)}));
} else {
  compare(arguments_);
}

function compare(arguments_) {
  const observed = arguments_.includes('--record-expiries');
  const paused = arguments_.includes('--pause');
  const diagnostic = arguments_.includes('--eligibility');
  const sdkOrder = arguments_.includes('--sdk-order');
  assert(!sdkOrder || diagnostic, 'SDK order requires the held diagnostic');
  assert(!diagnostic || (paused && !observed), 'eligibility is a separate pause diagnostic');
  const [directory, output, selected] = arguments_.filter(arg => !['--record-expiries','--pause','--eligibility','--sdk-order'].includes(arg));
  const cells = paused ? ['ws-ab','wt-ba','wt-ab','ws-ba'] : ['control', 'even-ab', 'odd-ba', 'odd-ab', 'even-ba'];
  assert(output && (!selected || cells.includes(selected)),
    'expected campaign directory, output JSON and optional cell name');
  const summary = {};
  for (const cell of selected ? [selected] : cells) {
    const dir = join(directory, cell);
    const receipt = JSON.parse(readFileSync(join(dir, 'cell.json')));
    assert(receipt.complete && (paused ? receipt.pause_b_ms > 0 : receipt.transport === 'webtransport'));
    const window = paused && JSON.parse(readFileSync(join(dir, 'display-window.json')));
    if (diagnostic) {
      const mode = (receipt.reader_args ?? []).join(',');
      assert(['', 'refill', 'refill18', 'cadence', 'gateway', 'gateway,cadence'].includes(mode), 'unknown pause reader');
      const reserve = mode === 'refill18' ? 18 : mode === 'refill' ? 12 : 0;
      summary[cell] = {...eligibility(dir, window, receipt.view_lead, receipt.hold_view), walkB: walkEvidence(dir, window, reserve, mode.split(',').includes('cadence'), receipt.defer_tail, receipt.walk_delay, receipt.walk_scan, receipt.walk_repeat, receipt.selector_timers, receipt.walk_extension)};
      if (receipt.hold_view || receipt.score_receive) summary[cell].scores = reconcileScores(dir, receipt, window, summary[cell]);
      if (sdkOrder) {
        assert(receipt.hold_view && summary[cell].hold.count > 0);
        summary[cell].sdkOrder = eligibility(dir, window, receipt.view_lead, true, true);
      }
      continue;
    }
    const audit = JSON.parse(readFileSync(join(dir, observed && !paused ? 'observed.json' : 'audit.json')));
    if (paused) {
      assert.equal(audit.recovery.requested_ms, receipt.pause_b_ms);
      for (const [name, digest] of Object.entries(audit.sources)) {
        assert.equal(sha(readFileSync(join(dir, name))), digest, 'changed pause audit input');
      }
    }
    const ids = ['A', 'B'].map(region => {
      const last = readFileSync(join(dir, region + '-player.jsonl'), 'utf8').trim().split('\n').at(-1);
      return BigInt(JSON.parse(last).actor);
    });
    assert.notEqual(ids[0], ids[1]);
    const shots = readFileSync(join(dir, 'A-player.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
      .filter(r => r.kind === 'result');
    assert.deepEqual(shots.map(s => s.request), [1, 2, 3, 4]);
    const revisions = shots.filter(s => s.outcome[0] === 1 && BigInt(s.outcome[1]) === ids[1]).map(s => s.outcome[2]);
    if (!observed) assert.deepEqual(revisions, [1, 2, 3, 4]);
    assert.deepEqual(shots, paused ? audit.shots : audit.results);
    const sockets = {};
    for (const [index, region] of ['A', 'B'].entries()) {
      for (const role of ['new', paused ? 'old' : 'rescue', 'player']) {
        const label = region + '-' + role;
        const row = socket(dir, label, ids[1-index], ids[1], revisions,
          paused && {...audit.recovery, missing: window.incomplete[label]});
        if (paused) {
          const pause = JSON.parse(readFileSync(join(dir, 'pause.json')));
          assert(row.firstRecoveredUs >= pause.resume_us);
          row.resumeToImageUs = [pause.resumed_us, pause.resume_us].map(t => row.firstRecoveredUs - t);
        }
        assert.equal(row.windowRemoved, paused ? 0 : audit.sockets[label].duplicate_apps);
        if (cell === 'control' || role !== 'rescue') assert.equal(row.fullStreamRemoved, 0);
        else assert(row.windowRemoved > 0);
        sockets[label] = row;
      }
    }
    summary[cell] = {netemSeed: receipt.netem_seed ?? 42, allShotsScored: revisions.length === 4,
      actions: shots.map(({request, status, detail, outcome}) => ({request, status, detail, outcome})), sockets};
  }
  writeFileSync(output, JSON.stringify(summary, null, 2) + '\n');
}
