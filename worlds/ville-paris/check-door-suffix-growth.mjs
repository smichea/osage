// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Charge actual offers in the recorded two-second filter window and replay a
// tail-only growth rule on the same send calls. Each receipt covers one socket.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {create, createFileRegistry, fromBinary, toBinary} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import {frame, v0} from '@osage/sdk';

const [matrixDir, descriptor] = process.argv.slice(2);
assert(matrixDir && descriptor, 'expected DEFAULT_PACED_MATRIX PARIS_DESCRIPTOR_SET');
const read = path => JSON.parse(readFileSync(path));
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const registry = createFileRegistry(fromBinary(FileDescriptorSetSchema, readFileSync(descriptor)));
const walk = registry.getMessage('paris.v1.WalkSteps'), stroll = registry.getMessage('paris.v1.Stroll');
assert(walk && stroll);
const matrixPath = join(matrixDir, 'paired-trials.json'), matrix = read(matrixPath);
const comparePath = join(matrixDir, 'comparison.json'), comparison = read(comparePath);
assert.equal(comparison.matrix_sha256, hash(matrixPath));
assert.equal(matrix.comparison, 'default-paced');
assert.equal(matrix.trials.length, 16);

function summarize(trial) {
  const {name, mode, transport, order} = trial, sender = trial.sender ?? 'single';
  const dir = join(matrixDir, name);
  const original = comparison.pairs[[mode,transport,order].join('-')][sender];
  const costPath = join(dir, 'walk-bytes.json');
  assert(trial.complete && original.evidence['walk-bytes.json'] === hash(costPath));
  const costs = read(costPath), window = costs.windows.cut_first_2s;
  const path = join(dir, 'network-trace.json');
  assert.equal(hash(path), trial.trace_sha256);
  assert.equal(costs.trace_sha256, trial.trace_sha256);
  assert.equal(costs.network_sha256, trial.network_sha256);
  assert.equal(costs.sender, sender);
  const trace = read(path);
  const netPath = join(dir, 'network.json'), clientPath = join(dir, 'network-client.json');
  assert.equal(hash(netPath), trial.network_sha256);
  assert.equal(hash(clientPath), read(netPath).network_client_sha256);
  const client = read(clientPath);
  assert.equal(client.sessions.walker, costs.session);
  assert.equal(client.actor, costs.actor);
  const actor = BigInt(costs.actor);
  const steps = new Map(), calls = new Map();
  for (const s of trace.steps) {
    assert(s.actor === costs.actor && s.session === costs.session);
    const id = BigInt(s.seq);
    const command = create(stroll, {forward:s.forward, right:s.right, heading:s.heading, run:s.run});
    if (steps.has(id)) assert.deepEqual(steps.get(id), command);
    steps.set(id, command);
  }
  function size(first, last, lane) {
    const commands = [];
    for (let i = first; i <= last; i++) {
      assert(steps.has(i), 'missing command ' + i);
      commands.push(steps.get(i));
    }
    assert(commands.length >= 1 && commands.length <= 24);
    const value = toBinary(walk, create(walk, {first, steps:commands}));
    const bytes = toBinary(v0.ClientMessageSchema, create(v0.ClientMessageSchema, {message: {
      case:'intent', value:{sequence:last, entity:actor, input:{type:client.walk_steps_type, value}},
    }}));
    assert(['wt-datagram','websocket','wt-stream'].includes(lane));
    return {payload:value.length, protobuf:bytes.length, offered:lane === 'wt-stream' ? frame(bytes).length : bytes.length};
  }

  const writes = trace.walkWrites.filter(w => w.message === 2 && w.component === client.walk_steps_type);
  const inWindow = t => window.start_unix_ms <= t && t < window.end_unix_ms;
  const seen = new Set(), observed = {};
  const buckets = Array.from({length:4}, () => ({prefix:0, suffix:0}));
  for (const lane of ['prefix','suffix']) observed[lane] = {bytes:0, batches:0, newSequences:0,
    repeatedCopies:0, whollyRepeatedBatchBytes:0, repeatedCommandBytes:0};
  for (const w of writes) {
    assert.equal(w.actor, costs.actor);
    const first = BigInt(w.first), last = BigInt(w.last), p = w.predictor;
    if (p) {
      assert.equal(p.actor, costs.actor);
      assert.equal(p.session, costs.session);
      const key = [p.generation,p.cycle].join('/');
      if (!calls.has(key)) calls.set(key, []);
      calls.get(key).push(w);
    }
    let fresh = 0;
    const inside = inWindow(w.atUnixMs);
    const lane = p?.packetIndex === 2 ? 'suffix' : 'prefix';
    const row = observed[lane];
    if (inside) {
      assert(p && [1,2].includes(p.packetIndex));
      const n = size(first,last,w.lane);
      assert.deepEqual(n,{payload:w.valueBytes,protobuf:w.protobufBytes,offered:w.wireBytes});
      row.bytes += n.offered;
      row.batches++;
      buckets[Math.floor((w.atUnixMs-window.start_unix_ms)/500)][lane] += n.offered;
    }
    for (let i = first; i <= last; i++) {
      if (!seen.has(i)) fresh++;
      else if (inside) {
        // Size of this single repeated field in WalkSteps, including its tag
        // and length. first=0 omits the unrelated scalar from the encoding.
        row.repeatedCommandBytes += toBinary(walk,create(walk,{steps:[steps.get(i)]})).length;
      }
      seen.add(i);
    }
    if (inside) {
      row.newSequences += fresh;
      row.repeatedCopies += w.count-fresh;
      if (fresh === 0) row.whollyRepeatedBatchBytes += w.wireBytes;
    }
  }
  assert.equal(observed.prefix.bytes + observed.suffix.bytes, window.application_bytes);
  assert.equal(observed.suffix.bytes, window.observed_second_slot_bytes);
  const result = {name, observed, halfSecondBuckets:buckets, traceSha256:trial.trace_sha256};
  if (sender === 'single') {
    // Retain every partial or new prefix on its original call. Only a
    // repeated 48-input history can be suppressed. A partial window before
    // the cut makes the first charged decision independent of capture start.
    const reset = trace.sendCalls.findLastIndex(c => c.pending < 48 && c.doneUnixMs < window.start_unix_ms);
    assert(reset >= 0);
    function fullPrefix(clockOffset, useUpper) {
      let priorFirst, priorTime, retainedBytes = 0, suppressedBytes = 0, suppressedBatches = 0;
      for (const c of trace.sendCalls.slice(reset)) {
        if (!c.pending) continue;
        const bundle = calls.get([c.generation,c.cycle].join('/'));
        assert.equal(bundle.length, 1);
        const w = bundle[0], first = BigInt(w.first);
        assert.equal(first, BigInt(c.applied)+1n);
        assert.equal(w.count, Math.min(c.pending,24));
        assert(c.atUnixMs <= w.atUnixMs && w.atUnixMs <= c.doneUnixMs);
        const now = useUpper ? w.atUnixMs : c.atUnixMs;
        const suppress = c.pending === 48 && first === priorFirst && now-priorTime < 50;
        if (c.pending < 48) priorFirst = undefined;
        else if (!suppress) {priorFirst = first; priorTime = now;}
        if (inWindow(w.atUnixMs + clockOffset)) {
          if (suppress) {suppressedBytes += w.wireBytes; suppressedBatches++;}
          else retainedBytes += w.wireBytes;
        }
      }
      return {retainedBytes,suppressedBytes,suppressedBatches};
    }
    result.fullPrefixReplay = fullPrefix(0,false);
    assert.equal(result.fullPrefixReplay.retainedBytes + result.fullPrefixReplay.suppressedBytes, observed.prefix.bytes);
    result.endpointSensitivity = [];
    for (const offset of [0,...costs.host_minus_predictor_clock_ms]) {
      for (const upper of [false,true]) result.endpointSensitivity.push({offset,upper,...fullPrefix(offset,upper)});
    }
    return result;
  }

  // An observed call with <=24 pending erases all candidate resend state.
  // Start at the last such call before installation, independent of the state
  // of this socket when the browser diagnostics were armed.
  const reset = trace.sendCalls.findLastIndex(c => c.pending <= 24 && c.doneUnixMs < window.start_unix_ms);
  assert(reset >= 0, 'missing pre-cut reset');
  function replay(clockOffset, useUpper) {
    const during = t => inWindow(t + clockOffset);
    let lastOffered, lastFullMs, fullBytes = 0, growthBytes = 0, prefixBytes = 0;
    let fullBatches = 0, growthBatches = 0;
    for (const c of trace.sendCalls.slice(reset)) {
      const bundle = calls.get([c.generation,c.cycle].join('/')) ?? [];
      if (!c.pending) {assert.equal(bundle.length,0); lastOffered = undefined; continue;}
      const prefix = bundle[0];
      assert(prefix && prefix.predictor.packetIndex === 1 && prefix.predictor.applied === c.applied);
      assert.equal(prefix.count,Math.min(24,c.pending));
      if (during(prefix.atUnixMs)) prefixBytes += prefix.wireBytes;
      if (c.pending <= 24) {lastOffered = undefined; continue;}
      const first = BigInt(c.applied)+25n, last = BigInt(c.applied)+BigInt(c.pending);
      const low = prefix.doneUnixMs, high = bundle[1]?.atUnixMs ?? c.doneUnixMs;
      assert(low <= high && c.pending <= 48);
      const when = useUpper ? high : low;
      if (when+clockOffset >= window.end_unix_ms) break;
      const full = lastOffered === undefined || lastOffered < first || when-lastFullMs >= 100;
      if (!full && last <= lastOffered) continue;
      const start = full ? first : lastOffered+1n;
      if (during(when)) {
        const n = size(start,last,prefix.lane).offered;
        if (full) {fullBytes+=n; fullBatches++;}
        else {growthBytes+=n; growthBatches++;}
      }
      if (full) lastFullMs = when;
      lastOffered = last;
    }
    return {prefixBytes,fullBytes,growthBytes,fullBatches,growthBatches,totalBytes:prefixBytes+fullBytes+growthBytes};
  }
  result.replay = replay(0,false);
  result.endpointSensitivity = [];
  for (const offset of [0,...costs.host_minus_predictor_clock_ms]) {
    for (const upper of [false,true]) result.endpointSensitivity.push({offset,upper,...replay(offset,upper)});
  }
  return result;
}
console.log(JSON.stringify({matrixSha256:hash(matrixPath),comparisonSha256:hash(comparePath),
  descriptorsSha256:hash(descriptor),rows:matrix.trials.map(summarize)}, null, 2));
