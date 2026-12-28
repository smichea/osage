// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Hold the observed State arrivals and browser frame boundaries fixed.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {fromBinary, toBinary} from '@bufbuild/protobuf';
import {components, FrameReader, types, v0, World} from '@osage/sdk';
import {decodeState,encodeState} from './score-state-codec.mjs';

const decode = bytes => fromBinary(v0.ServerMessageSchema, bytes);
const encode = msg => Buffer.from(toBinary(v0.ServerMessageSchema,msg));
const poseBytes = pose => Buffer.from(toBinary(components.TransformSchema,pose)).toString('base64');
const digest = data => createHash('sha256').update(data).digest('hex');

export function selections(log, session) {
  const selected = new Map();
  for (const [,id,tick,hex] of log.matchAll(/osage_state_selection: session=(\d+) tick=(\d+) frame=([\da-f]+)/g)) {
    if (id !== session) continue;
    const reader = new FrameReader();
    reader.push(Buffer.from(hex,'hex'));
    const raw = reader.next();
    const msg = decode(raw);
    assert(encode(msg).equals(raw),'gateway selection differs after SDK serialization');
    assert.equal(reader.bufferedBytes,0);
    assert.equal(msg.message.case,'state');
    assert.equal(msg.message.value.tick,BigInt(tick));
    assert(!selected.has(tick),'duplicate selected State');
    selected.set(tick,msg);
  }
  return selected;
}

export function replica(trace, projected) {
  const world = new World({projectedTransformSource:projected ? trace.display : 0,
    schemas:{types:[{id:trace.transform,name:types.transform},{id:trace.display,name:'paris.tag_display/1'}]}});
  const ticks = new Map();
  function apply(msg, sample, accepted, changes) {
    const m = msg.message;
    const events = world.apply(msg);
    if (changes) changes.push(...events);
    let count = 0;
    for (const e of events) {
      if (e.kind === 'left') ticks.delete(e.entity);
      if (e.kind === 'entered') {
        const tick = m.value.snapshotTick;
        if (tick === undefined || tick >= (ticks.get(e.entity) ?? -1n)) ticks.set(e.entity,tick);
      }
      if (e.kind !== 'changed' || e.typeName !== types.transform) continue;
      const tick = m.case === 'state' ? m.value.tick : sample?.tick;
      if (tick !== undefined) assert(tick >= (ticks.get(e.entity) ?? -1n),'accepted older transform');
      ticks.set(e.entity,tick);
      accepted?.add(e.entity);
      count++;
    }
    return count;
  }
  function poses() {
    const values = new Map();
    for (const entity of world.entities()) {
      const pose = world.get(entity,types.transform,components.TransformSchema);
      if (pose) values.set(String(entity),poseBytes(pose));
    }
    return values;
  }
  return {apply,poses,ticks};
}

export function replay(trace, selected, onPacket, observer) {
  const {start,stop,messages,frames,transform,display} = trace;
  assert(Number.isInteger(start) && start >= 0 && start < stop && stop === messages.length && frames.length);
  assert(transform > 0 && display > 0 && display !== transform);
  const projected = replica(trace,true), full = replica(trace,false);
  const motion = {states:0,stateBytes:0,transforms:0,marked:0,applied:0};
  const stats = {frames:frames.length,samples:0,restored:0,lateState:0,lateDisplay:0,displayBehindState:0,rejectedDisplay:0,
    changedFrames:0,changedValues:0,older:0,newer:0,unknown:0,maxBehind:0,maxAhead:0};
  const differences = [], distances = [];
  const compact = replica(trace,false);
  const codec = {packets:0,packed:0,fullBytes:0,encodedBytes:0,accepted:0,ignored:0,frames:0,samples:0,
    reordered:0};
  let highest = -1n;
  const repeats = replica(trace,true);
  const repeatStats = {frames:frames.length,samples:0,changedFrames:0,changedValues:0,older:0,newer:0,
    unknown:0,maxBehind:0,maxAhead:0,fullBytes:0,stateBytes:0,omitted:0,retained:0,
    marked:0,applied:0,extraLateState:0,rejectedState:0,displayBehindState:0,omittedByEntity:{}};
  const repeatDifferences = [], repeatDistances = [], lateUpdates = [];
  // A sender sees selections even for packets that never reached the browser.
  // Never infer a repeat from the previous received State.
  function repeat(tick,entity,value) {
    const previous = selected.get(String(tick-1n))?.message.value.values.find(
      v=>v.entity === entity && v.component.type === transform);
    return !!previous && Buffer.from(previous.component.value).equals(value);
  }
  const marked = new Map(), omitted = new Map();
  let cursor = 0, last = -Infinity;
  function certificate(m) {
    assert(m.case === 'componentChanged' && m.value.projectsTransform && !m.value.removed);
    assert.equal(m.value.component.type,display);
    const sample = fromBinary(components.TimedTransformSchema,m.value.component.value);
    assert(sample.complete && sample.pose?.translation && sample.pose.rotation);
    const key = [sample.tick,m.value.entity].join('/');
    assert(!marked.has(key),'duplicate display');
    const pose = sample.pose;
    marked.set(key,poseBytes({...pose,scale:pose.scale ?? {$typeName:"osage.math.v1.Vec3",x:1,y:1,z:1}}));
    return sample;
  }
  function apply(index) {
    const bytes = Buffer.from(messages[index],'base64');
    const msg = decode(bytes), m = msg.message;
    const measured = index >= start;
    if (m.case === 'state') {
      const state = m.value;
      const original = selected.get(String(state.tick));
      assert(original,'received State missing from selection');
      const retained = [], candidate = [];
      const received = new Set(state.values.filter(v=>v.component.type === transform).map(v=>v.entity));
      for (const v of original.message.value.values) {
        if (v.component.type !== transform || received.has(v.entity)) {
          retained.push(v);
          candidate.push(v);
        } else {
          const skip = repeat(state.tick,v.entity,v.component.value);
          if (!skip) candidate.push(v);
          if (measured) {
            if (skip) {
              repeatStats.omitted++;
              const counts = repeatStats.omittedByEntity;
              counts[v.entity] = (counts[v.entity] ?? 0)+1;
            } else repeatStats.retained++;
          }
          const key = [state.tick,v.entity].join('/');
          assert(!omitted.has(key),'duplicate omitted transform');
          omitted.set(key,Buffer.from(v.component.value).toString('base64'));
          if (measured) {
            stats.restored++;
            if (!marked.has(key)) stats.lateDisplay++;
            if ((projected.ticks.get(v.entity) ?? -1n) > state.tick) stats.lateState++;
          }
        }
      }
      const filtered = {...original,message:{case:'state',value:{...original.message.value,values:retained}}};
      assert(encode(filtered).equals(bytes),'State differs beyond transform omission');
      if (measured) {
        motion.states++;
        motion.stateBytes += bytes.length;
        motion.transforms += received.size;
      }
      projected.apply(msg);
      const trial = {...original,message:{case:'state',value:{...original.message.value,values:candidate}}};
      const trialAccepted = new Set(), fullAccepted = new Set();
      repeats.apply(trial,undefined,trialAccepted);
      const raw = encode(original);
      observer?.state(index,raw);
      const packet = encodeState(raw,transform);
      const restored = decodeState(packet,transform);
      assert(raw.equals(restored),'State codec changed gateway bytes');
      const referenceEvents = [], decodedEvents = [];
      const accepted = full.apply(original,undefined,fullAccepted,referenceEvents);
      compact.apply(decode(restored),undefined,undefined,decodedEvents);
      assert.deepEqual(decodedEvents,referenceEvents,'State codec changed SDK event order');
      if (measured) {
        codec.packets++;
        onPacket?.(raw,packet,transform);
        if (packet[0] === 0) codec.packed++;
        if (state.tick < highest) codec.reordered++;
        codec.fullBytes += raw.length;
        codec.encodedBytes += packet.length;
        codec.accepted += accepted;
        codec.ignored += original.message.value.values.filter(v=>v.component?.type === transform).length-accepted;
      }
      if (highest < state.tick) highest = state.tick;
      if (measured) {
        repeatStats.fullBytes += raw.length;
        repeatStats.stateBytes += encode(trial).length;
        for (const v of candidate) {
          if (v.component.type !== transform) continue;
          const accepted = trialAccepted.has(v.entity);
          if (accepted === fullAccepted.has(v.entity)) continue;
          const ahead = accepted ? full : repeats;
          const floor = ahead.ticks.get(v.entity);
          assert(floor > state.tick,'unexpected State acceptance difference');
          repeatStats[accepted ? 'extraLateState' : 'rejectedState']++;
          lateUpdates.push({index,id:String(v.entity),tick:String(state.tick),floor:String(floor),accepted});
        }
      }
      return;
    }
    const sample = m.case === 'componentChanged' && m.value.projectsTransform ? certificate(m) : undefined;
    const keepMarker = sample && repeat(sample.tick,m.value.entity,
      Buffer.from(marked.get([sample.tick,m.value.entity].join('/')),'base64'));
    const trial = sample && !keepMarker ?
      {...msg,message:{case:m.case,value:{...m.value,projectsTransform:false}}} : msg;
    const trialApplied = repeats.apply(trial,sample);
    if (keepMarker && measured) {
      repeatStats.marked++;
      repeatStats.applied += trialApplied;
      if (trialApplied && full.ticks.get(m.value.entity) > sample.tick) repeatStats.displayBehindState++;
    }
    const applied = projected.apply(msg,sample);
    full.apply(msg);
    compact.apply(msg);
    if (sample && measured) {
      motion.marked++;
      motion.applied += applied;
      if (!applied) stats.rejectedDisplay++;
      else if ((full.ticks.get(m.value.entity) ?? -1n) > sample.tick) stats.displayBehindState++;
    }
  }
  for (const [offset,time,poses] of frames) {
    assert(Number.isInteger(offset) && offset >= start && offset >= cursor && offset <= stop && time > last);
    last = time;
    while (cursor < offset) apply(cursor++);
    const actual = projected.poses(), reference = full.poses();
    assert.deepEqual([...actual],poses,'browser pose differs from SDK replay');
    assert.deepEqual(compact.poses(),reference,'State codec changed a sampled pose');
    assert.deepEqual(compact.ticks,full.ticks,'State codec changed a sampled tick');
    observer?.frame(offset,reference);
    codec.frames++;
    codec.samples += reference.size;
    compareFrame(projected,full,actual,reference,offset,time,stats,differences,distances);
    compareFrame(repeats,full,repeats.poses(),reference,offset,time,repeatStats,repeatDifferences,repeatDistances);
  }
  while (cursor < stop) apply(cursor++);
  for (const bytes of trace.tail ?? []) certificate(decode(Buffer.from(bytes,'base64')).message);
  for (const [key,value] of omitted) assert.equal(marked.get(key),value,'uncertified omission '+key);
  assert.equal(repeatStats.retained+repeatStats.omitted,stats.restored);
  assert.equal(codec.packets,motion.states);
  assert.equal(codec.accepted+codec.ignored,motion.transforms+stats.restored);
  assert(codec.encodedBytes <= codec.fullBytes);
  summarizeDistances(stats,distances);
  summarizeDistances(repeatStats,repeatDistances);
  return {motion,stats,differences,codec,repeats:{stats:repeatStats,differences:repeatDifferences,lateUpdates}};
}

function compareFrame(candidate,full,actual,reference,offset,time,stats,differences,distances) {
  let changed = false;
  for (const id of new Set([...actual.keys(),...reference.keys()])) {
    stats.samples++;
    const a = candidate.ticks.get(BigInt(id)), b = full.ticks.get(BigInt(id));
    const different = actual.get(id) !== reference.get(id);
    if (different) { stats.changedValues++; changed = true; }
    if (a === undefined || b === undefined) stats.unknown++;
    else if (a < b) { stats.older++; stats.maxBehind = Math.max(stats.maxBehind,Number(b-a)); }
    else if (a > b) { stats.newer++; stats.maxAhead = Math.max(stats.maxAhead,Number(a-b)); }
    else assert(!different,'different transform at equal tick');
    if (different || a !== b) {
      const row = {time,offset,id,projected:a?.toString(),full:b?.toString(),different};
      if (different && actual.has(id) && reference.has(id)) {
        const [p,q] = [actual,reference].map(values=>
          fromBinary(components.TransformSchema,Buffer.from(values.get(id),'base64')).translation);
        if (p && q) {
          row.metres = Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z);
          assert(Number.isFinite(row.metres));
          distances.push(row.metres);
        }
      }
      differences.push(row);
    }
  }
  if (changed) stats.changedFrames++;
}

function summarizeDistances(stats,distances) {
  distances.sort((a,b)=>a-b);
  if (distances.length) stats.changedMetres = {n:distances.length,p95:distances[Math.ceil(.95*distances.length)-1],
    max:distances.at(-1)};
}

export async function audit(cell,onPacket,observer) {
  const read = name => readFile(join(cell,name));
  const traceFile = await read('shooter-draws.json');
  const trace = JSON.parse(traceFile);
  const channel = JSON.parse(await read('score-channel.json'));
  const server = await read('server.log');
  const probe = await read('probe.log');
  assert.equal(digest(server),channel.inputs_sha256['server.log']);
  assert.equal(digest(probe),channel.inputs_sha256['probe.log']);
  const trial = JSON.parse(probe.toString().trimEnd().split('\n').at(-1));
  const window = trial.channelWindow;
  assert(window.projectShooter && !window.projectTarget);
  assert.equal(trace.session,window.before.readers.a.session);
  assert.equal(trace.session,window.after.readers.a.session);
  assert.equal(trace.display,trial.admissions.find(a=>a.sessionId === trace.session && a.name === 'a').projection);
  assert(trace.frames[0][1] >= window.before.unixMs && trace.frames.at(-1)[1] <= window.after.unixMs);
  const worldHash = digest(await readFile(new URL('world.js',import.meta.resolve('@osage/sdk'))));
  const receipt = JSON.parse(await read('../receipt.json'));
  assert(receipt.score_draw_trace && receipt.score_project_shooter);
  assert.equal(worldHash,receipt.sdk_world_sha256,'draw replay used another SDK World');
  const result = replay(trace,selections(server.toString(),trace.session),onPacket,observer);
  result.codec.source_sha256 = digest(await readFile(new URL('./score-state-codec.mjs',import.meta.url)));
  result.codec.layouts_sha256 = digest(await readFile(new URL('./score-state-layouts.mjs',import.meta.url)));
  assert.deepEqual({projected:true,...result.motion},channel.summary.shooter_motion);
  assert(result.stats.restored && result.stats.samples);
  return {...result,trace_sha256:digest(traceFile),inputs_sha256:channel.inputs_sha256,
          world_sha256:worldHash};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(await audit(process.argv[2]),null,2));
}
