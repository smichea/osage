// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Compare production State boundaries with independent SDK serialization.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {fromBinary,toBinary} from '@bufbuild/protobuf';
import {FrameReader,World,components,frame,types,v0} from '@osage/sdk';
import {audit,replica} from './check-shooter-draws.mjs';
import {encodeState} from './score-state-codec.mjs';
import {readState} from './score-state-layouts.mjs';

const encode = msg=>Buffer.from(toBinary(v0.ServerMessageSchema,msg));
const decode = bytes=>fromBinary(v0.ServerMessageSchema,bytes);
const hash = bytes=>createHash('sha256').update(bytes).digest('hex');

export function rustPackets(binary,type,limits,raw,mode) {
  const input = raw.map(bytes=>bytes.toString('hex')).join('\n')+'\n';
  const lines = execFileSync(binary,[String(type),...(mode ? [mode] : []),...limits.map(String)],{
    input,encoding:'utf8',maxBuffer:64*1024*1024
  }).trimEnd().split('\n');
  assert.equal(lines.length,raw.length);
  return lines.map(line=>{
    const row = JSON.parse(line);
    assert.equal(row.length,limits.length);
    return row;
  });
}

// Size each tentative prefix with the SDK, including nested protobuf lengths.
export function expected(raw,limit,refuse,packedType,cap=Infinity,suffix=false,slots) {
  assert(cap===Infinity || (packedType && Number.isSafeInteger(cap) && cap>0));
  const size = bytes=>packedType ? encodeState(bytes,packedType).length : bytes.length;
  const original = decode(raw);
  assert.equal(original.message.case,'state');
  const state = original.message.value;
  const message = values=>({...original,message:{case:'state',value:{...state,values}}});
  const parts = [], oversized = [], unsent = [];
  let pending = [];
  const flush = ()=>{
    const bytes = encode(message(pending));
    if (suffix) parts.unshift(bytes);
    else parts.push(bytes);
    pending = [];
  };
  for (const value of suffix ? [...state.values].reverse() : state.values) {
    const candidate = suffix ? [value,...pending] : [...pending,value];
    const fits = cap===Infinity || candidate.filter(v=>v.component?.type===packedType).length<=cap;
    if (fits && size(encode(message(candidate)))<=limit) {
      pending = candidate;
      continue;
    }
    if (pending.length) flush();
    if (size(encode(message([value])))<=limit) pending.push(value);
    else if (suffix) oversized.unshift(value);
    else oversized.push(value);
  }
  if (pending.length || !state.values.length) flush();
  if (slots && !oversized.length && state.values.length) {
    // The greedy pass gives the minimum number of slots. Search suffixes
    // for the least churn, visiting the longest legal first part first.
    const memo = new Map(), values = state.values;
    function assign(start,slot) {
      if (slot===parts.length) return start===values.length ? {cost:0,packets:[]} : null;
      const key = start+'/'+slot;
      if (memo.has(key)) return memo.get(key);
      const candidates = [];
      let cost = 0, count = 0;
      for (let end=start+1;end<=values.length-(parts.length-slot-1);end++) {
        const {component,entity} = values[end-1];
        if (component?.type===packedType) {
          if (++count>cap) break;
          if (slots.has(entity) && slots.get(entity)!==slot) cost++;
        }
        const bytes = encode(message(values.slice(start,end)));
        if (size(bytes)>limit) break;
        candidates.push({end,bytes,cost});
      }
      let best = null;
      for (const candidate of candidates.reverse()) {
        const rest = assign(candidate.end,slot+1);
        if (!rest) continue;
        const total = candidate.cost+rest.cost;
        if (!best || total<best.cost) best = {cost:total,packets:[candidate.bytes,...rest.packets]};
        if (!total) break;
      }
      memo.set(key,best);
      return best;
    }
    const selected = assign(0,0);
    assert(selected);
    parts.splice(0,parts.length,...selected.packets);
  }
  const sent = parts.filter((bytes,i)=>{
    if (size(bytes)<=limit && !(refuse && i%2===0)) return true;
    unsent.push(bytes);
    return false;
  });
  if (slots) {
    slots.clear();
    sent.forEach((bytes,i)=>{
      for (const v of decode(bytes).message.value.values) if (v.component?.type===packedType) slots.set(v.entity,i);
    });
  }
  const rest = [...oversized,...unsent.flatMap(bytes=>decode(bytes).message.value.values)];
  const reliable = oversized.length || unsent.length ? encode(message(rest)) : null;
  return {sent,reliable,oversized:oversized.length,refused:unsent.length,parts:parts.length};
}

export function checkPacket(raw,type,limit,index,[datagrams,stream],mode,history) {
  const plain = mode==='--ordinary' || mode==='--unsplit';
  if (mode==='--unsplit') assert(raw.length<=limit,'unsplit control exceeds budget');
  const option = mode?.match(/^--(cap|suffix|refuse-suffix|stable|refuse-stable|reuse|refuse-reuse)=(\d+)$/);
  const cap = option ? Number(option[2]) : undefined;
  const suffix = option?.[1].endsWith('suffix');
  const stable = option?.[1].endsWith('stable') || option?.[1].endsWith('reuse');
  if (stable) assert(history instanceof Map);
  const inject = !mode || option?.[1].startsWith('refuse-');
  const packedType = mode==='--before' || cap!==undefined ? type : undefined;
  const plan = expected(raw,limit,inject && index%17===0,packedType,cap,suffix,stable ? history : undefined);
  assert.equal(datagrams.length,plan.sent.length,'fragment count');
  const parts = datagrams.map((hex,i)=>{
    const wire = Buffer.from(hex,'hex'), reference = plan.sent[i];
    assert(wire.length<=limit && wire.length<=reference.length,'oversized packet');
    assert((plain ? reference : encodeState(reference,type)).equals(wire),'wrong State boundary or encoding');
    assert(encode(readState(wire,type)).equals(reference),'lossy expansion');
    return {wire,reference};
  });
  if (plan.reliable) {
    assert.equal(stream,Buffer.from(frame(plan.reliable)).toString('hex'),'different fallback frame');
    const reader = new FrameReader();
    reader.push(Buffer.from(stream,'hex'));
    assert(Buffer.from(reader.next()).equals(plan.reliable));
    assert.equal(reader.bufferedBytes,0);
  } else assert.equal(stream,null,'unexpected reliable fallback');
  return {...plan,datagrams:parts,streamBytes:stream ? stream.length/2 : 0};
}

// The peer stores payloads by sender index plus the actual read order.
// A completed frame on the reliable stream occupies position -1.
export function loopback(trace,inputs,rows,column,limit) {
  const clean = replica(trace,false), peer = replica(trace,false), history = new Map();
  const totals = {limit,states:0,datagrams:0,bytes:0,oversized:0,refused:0,streamFrames:0,
    streamBytes:0,streamBeforeLast:0,reordered:0,frames:0,samples:0};
  let cursor = 0;
  function advance(end) {
    for (;cursor<end;cursor++) {
      const raw = inputs.get(cursor);
      const msg = decode(raw ?? Buffer.from(trace.messages[cursor],'base64'));
      clean.apply(msg);
      if (!raw || cursor<trace.start) {
        peer.apply(msg);
        continue;
      }
      const i = totals.states++, row = rows[i][column];
      const plan = checkPacket(raw,trace.transform,limit,i,row,'--refuse-reuse=3',history);
      const order = row[2], expected = plan.datagrams.map((_,j)=>j);
      if (plan.reliable) expected.unshift(-1);
      assert.deepEqual([...order].sort((a,b)=>a-b),expected,'missing or duplicated delivery');
      totals.oversized += plan.oversized;
      totals.refused += plan.refused;
      totals.streamBytes += plan.streamBytes;
      let next = 0, reordered = false;
      for (const j of order) {
        if (j===-1) {
          const reader = new FrameReader();
          reader.push(Buffer.from(row[1],'hex'));
          peer.apply(decode(reader.next()));
          totals.streamFrames++;
          if (next<plan.datagrams.length) totals.streamBeforeLast++;
        } else {
          const {wire} = plan.datagrams[j];
          peer.apply(readState(wire,trace.transform));
          totals.datagrams++;
          totals.bytes += wire.length;
          if (j!==next++) reordered = true;
        }
      }
      totals.reordered += Number(reordered);
    }
  }
  function check() {
    assert.deepEqual(peer.ticks,clean.ticks,'loopback transform ticks');
    const poses = clean.poses();
    assert.deepEqual(peer.poses(),poses,'loopback poses');
    return poses.size;
  }
  for (const [offset] of trace.frames) {
    advance(offset);
    totals.samples += check();
    totals.frames++;
  }
  advance(trace.stop);
  check();
  assert.equal(totals.states,rows.length);
  return totals;
}

// Replay receiver observations only at window drains. The capture's original
// frame timestamps cannot locate intermediate draws on this new connection.
export function windowReplay(trace,inputs,rows,column,limit,observe,policy='--refuse-reuse=3') {
  const ordered = observe && replica(trace,false);
  const clean = replica(trace,false), peer = replica(trace,false), history = new Map();
  const totals = {limit,states:0,windows:0,splitStates:0,maxStateBytes:0,oversized:0,refused:0,datagrams:0,bytes:0,streamFrames:0,streamBytes:0,
    writes:0,reads:0,partialReads:0,multiReads:0,crossed:0,lateTicks:0,controlLateTicks:0,samples:0};
  let pending = [], highest = -1n, controlHighest = -1n;
  function check() {
    if (ordered) {
      assert.deepEqual(ordered.ticks,clean.ticks,'ordered control ticks');
      assert.deepEqual(ordered.poses(),clean.poses(),'ordered control poses');
    }
    assert.deepEqual(peer.ticks,clean.ticks,'window transform ticks');
    const poses = clean.poses();
    assert.deepEqual(peer.poses(),poses,'window poses');
    return poses.size;
  }
  function drain({order,reads,writes,started}) {
    if (started!==undefined) {
      assert.equal(started.length,order.length);
      let early = 0;
      started.forEach((count,k)=>{
        assert(Number.isInteger(count) && count>order[k][0] && count<=pending.length &&
          count>=(started[k-1]??0),'invalid submission progress');
        early += Number(count<pending.length);
      });
      totals.earlyMessages = (totals.earlyMessages??0)+early;
      totals.overlapWindows = (totals.overlapWindows??0)+Number(early>0);
    }
    const canonical = ordered && pending.flatMap(({plan})=>[
      ...plan.datagrams.map(p=>decode(p.reference)),...(plan.reliable ? [decode(plan.reliable)] : [])
    ]);
    let delivered = 0;
    assert(Number.isSafeInteger(writes) && writes>=0,"invalid write count");
    totals.writes += writes;
    const expected = pending.map(()=>[]);
    const reliable = pending.filter(v=>v.plan.reliable);
    const stream = Buffer.concat(reliable.map(v=>Buffer.from(v.row[1],'hex')));
    const reader = new FrameReader();
    let offset = 0, index = 0, cursor = 0;
    for (const [n,complete] of reads) {
      assert(Number.isInteger(n) && n>0 && n<=509 && offset+n<=stream.length);
      reader.push(stream.subarray(offset,offset+n));
      offset += n;
      const before = index;
      for (let bytes=reader.next();bytes;bytes=reader.next()) {
        assert(Buffer.from(bytes).equals(reliable[index++].plan.reliable));
      }
      assert.equal(index-before,complete,'frame completion count');
      if (started && complete>0) {
        while (cursor<order.length && order[cursor][1]!==-1) cursor++;
        const count = started[cursor];
        for (let k=0;k<complete;k++,cursor++) {
          assert(order[cursor]?.[1]===-1 && started[cursor]===count,'split delivery of one read');
        }
      }
      totals.reads++;
      totals.partialReads += Number(reader.bufferedBytes>0);
      totals.multiReads += Number(complete>1);
    }
    assert.equal(offset,stream.length);
    assert.equal(reader.bufferedBytes,0);
    assert.equal(index,reliable.length);
    let latest = -1, lastReliable = -1;
    for (const [i,j] of order) {
      assert(Number.isInteger(i) && i>=0 && i<pending.length);
      const {plan,row} = pending[i];
      expected[i].push(j);
      totals.crossed += Number(i<latest);
      latest = Math.max(latest,i);
      let msg;
      if (j===-1) {
        assert(i>lastReliable && plan.reliable,'stream out of order');
        lastReliable = i;
        const frameReader = new FrameReader();
        frameReader.push(Buffer.from(row[1],'hex'));
        msg = decode(frameReader.next());
        totals.streamFrames++;
      } else {
        const {wire} = plan.datagrams[j];
        msg = readState(wire,trace.transform);
        totals.datagrams++;
        totals.bytes += wire.length;
      }
      const tick = msg.message.value.tick;
      totals.lateTicks += Number(tick<highest);
      if (tick>highest) highest = tick;
      peer.apply(msg);
      if (ordered) {
        ordered.apply(canonical[delivered++]);
        observe(peer,ordered);
      }
    }
    pending.forEach(({plan,row},i)=>{
      const ids = plan.datagrams.map((_,j)=>j);
      if (plan.reliable) ids.unshift(-1);
      assert.deepEqual(expected[i],row[2],'window order differs from State receipt');
      assert.deepEqual(expected[i].sort((a,b)=>a-b),ids,'missing or duplicated delivery');
    });
    totals.windows++;
    totals.samples += check();
    pending = [];
  }
  for (let cursor=0;cursor<trace.stop;cursor++) {
    const raw = inputs.get(cursor);
    const msg = decode(raw ?? Buffer.from(trace.messages[cursor],'base64'));
    clean.apply(msg);
    if (!raw || cursor<trace.start) {
      const events = [];
      peer.apply(msg,undefined,undefined,events);
      ordered?.apply(msg);
      if (pending.length) assert(!events.some(e=>e.kind==='entered' || e.kind==='left' || e.typeName===types.transform));
      continue;
    }
    const i = totals.states++, row = rows[i][column];
    const plan = checkPacket(raw,trace.transform,limit,i,row,policy,history);
    totals.splitStates += Number(plan.datagrams.length+Number(!!plan.reliable)>1);
    totals.maxStateBytes = Math.max(totals.maxStateBytes,raw.length);
    totals.oversized += plan.oversized;
    totals.refused += plan.refused;
    const tick = msg.message.value.tick;
    if (tick<controlHighest) totals.controlLateTicks += row[2].length;
    if (tick>controlHighest) controlHighest = tick;
    totals.streamBytes += plan.streamBytes;
    pending.push({plan,row});
    if (pending.length===8 || totals.states===rows.length) drain(row[3]);
    else assert.equal(row.length,3);
  }
  assert.equal(totals.states,rows.length);
  assert.equal(pending.length,0);
  check();
  return totals;
}

// Compare equal numbers of complete messages, without assigning wall times.
function transient() {
  const entities = new Map();
  let messages = 0, different = 0, displaced = 0, peak = 0, samples = 0;
  function add(actual,reference) {
    assert.equal(actual.size,reference.size);
    let moved = 0;
    for (const [id,{tick,xyz}] of actual) {
      const other = reference.get(id);
      const delta = Number(tick-other.tick);
      assert(Number.isSafeInteger(delta));
      if (!entities.has(id)) entities.set(id,{id:String(id),behind:0,ahead:0,maxBehind:0,maxAhead:0,
        displaced:0,maxMetres:0});
      const e = entities.get(id);
      e.behind += Number(delta<0);
      e.ahead += Number(delta>0);
      e.maxBehind = Math.max(e.maxBehind,-delta);
      e.maxAhead = Math.max(e.maxAhead,delta);
      const d = Math.hypot(...xyz.map((v,k)=>v-other.xyz[k]));
      if (d>0) {
        e.displaced++;
        moved++;
        e.maxMetres = Math.max(e.maxMetres,d);
      }
      samples++;
    }
    messages++;
    different += Number(moved>0);
    displaced += moved;
    peak = Math.max(peak,moved);
  }
  return {add,result:()=>({messages,samples,different,displaced,peak,entities:[...entities.values()]})};
}

// Pair by window before sorting. A difference of percentiles would discard
// the common workload and the final short window's matching observation.
export function submissionTiming(continuous,yielding) {
  assert(continuous.length>0 && continuous.length===yielding.length,'unpaired windows');
  function distribution(values) {
    const sorted = [...values].sort((a,b)=>a-b);
    const rank = q=>sorted[Math.ceil(q*sorted.length)-1];
    return {p50:rank(.50),p95:rank(.95),max:sorted.at(-1)};
  }
  const metrics = {};
  for (const key of ['first','submitted','drain']) {
    const a = continuous.map(t=>t[key]), b = yielding.map(t=>t[key]);
    const delta = b.map((v,i)=>v-a[i]);
    metrics[key] = {continuous:distribution(a),yielding:distribution(b),
      delta:distribution(delta),earlier:delta.filter(v=>v<0).length,tied:delta.filter(v=>v===0).length};
  }
  return {continuous,yielding,metrics};
}

function windowTiming(row,size) {
  const {started,timingNs} = row[3];
  assert(Array.isArray(started) && timingNs,'missing submission receipt');
  const {first,submitted,drain} = timingNs;
  assert([first,submitted,drain].every(v=>Number.isSafeInteger(v) && v>=0) &&
    Math.max(first,submitted)<=drain,'invalid window timing');
  if (started[0]<size) assert(first<=submitted,'early delivery after submission');
  return timingNs;
}

export function baselineReplay(trace,inputs,rows,limit,mode,column=0) {
  const policies = new Map([
    ['--unsplit','--unsplit'],['--ordinary','--ordinary'],['--packed-after','--after'],
    ['--packed-full','--reuse='+Number.MAX_SAFE_INTEGER],['--packed-three','--reuse=3']
  ]);
  assert(policies.has(mode));
  const policy = policies.get(mode);
  const stats = windowReplay(trace,inputs,rows,column,limit,undefined,policy);
  assert.equal(stats.refused,0);
  assert.equal(stats.writes,stats.streamFrames);
  const timingNs = [];
  rows.forEach((row,i)=>{
    if (i%8===7 || i===rows.length-1) timingNs.push(windowTiming(row[column],i%8+1));
  });
  assert.equal(timingNs.length,stats.windows);
  return {...stats,timingNs};
}

// Count complete, non-wrapping runs in submission order. A third update
// for the same entity contributes a second pair but only one repeated ID.
export function burstExposure(packets,length) {
  assert(Number.isInteger(length) && length>=2);
  const runs = Math.max(0,packets.length-length+1);
  let exposed = 0, pairs = 0, peak = 0, triples = 0;
  for (let i=0;i<runs;i++) {
    const seen = new Map();
    let repeated = 0;
    for (let j=i;j<i+length;j++) {
      for (const id of packets[j]) {
        const previous = seen.get(id)??0;
        seen.set(id,previous+1);
        if (previous>0) pairs++;
        if (previous===1) repeated++;
        if (previous===2) triples++;
      }
    }
    if (repeated) exposed++;
    peak = Math.max(peak,repeated);
  }
  return {length,runs,exposed,pairs,peak,triples};
}

export function orderingExposure(type,rows,trial,column) {
  assert.equal(rows.length,trial.length);
  const submitted = trial.flatMap(row=>row[column][3]?.submissionOrder??[]);
  assert.equal(submitted.length,rows.length);
  const original = [], scheduled = [];
  let previous = new Set(), single = 0, eligible = 0, changed = 0;
  for (let i=0;i<rows.length;i++) {
    const [parts,stream] = rows[i][column];
    assert.equal(stream,null);
    assert.deepEqual(trial[i][column].slice(0,2),[parts,stream],'different transport payloads');
    const groups = parts.map(hex=>readState(Buffer.from(hex,'hex'),type).message.value.values.map(v=>{
      assert.equal(v.component.type,type);
      return v.entity;
    }));
    const ids = groups.flat();
    assert.equal(new Set(ids).size,ids.length);
    assert(groups.length);
    if (groups.length===1) single++;
    else if (i>0) eligible++;
    original.push(...groups);
    const scores = groups.map(group=>group.filter(id=>previous.has(id)).length);
    const first = scores.indexOf(Math.min(...scores));
    const order = groups.map((_,j)=>j);
    order.unshift(...order.splice(first,1));
    assert.deepEqual(submitted[i],order,'incorrect overlap schedule');
    if (first) changed++;
    scheduled.push(...order.map(j=>groups[j]));
    previous = new Set(scheduled.at(-1));
  }
  const measure = packets=>[2,3].map(length=>burstExposure(packets,length));
  return {single,eligible,changed,original:measure(original),scheduled:measure(scheduled)};
}

function pairedReplay(trace,inputs,batches,interleaved,column,limit,concurrent) {
  assert.equal(batches.length,interleaved.length);
  const timings = [[],[]];
  for (let i=0;i<batches.length;i++) {
    const a = batches[i][column], b = interleaved[i][column];
    if (concurrent && (i%8===7 || i===batches.length-1)) {
      for (const [k,row] of [a,b].entries()) {
        timings[k].push(windowTiming(row,i%8+1));
      }
    }
    assert.deepEqual(a.slice(0,2),b.slice(0,2),'different transport payloads');
  }
  const snapshots = [], direct = transient();
  function replay(rows,second) {
    const vsOrdered = transient();
    let index = 0;
    const stats = windowReplay(trace,inputs,rows,column,limit,(peer,ordered)=>{
      const sample = world=>new Map(samplePositions(world,world.poses()));
      const current = sample(peer);
      vsOrdered.add(current,sample(ordered));
      if (!second) snapshots.push(current);
      else direct.add(current,snapshots[index]);
      index++;
    });
    assert.equal(index,snapshots.length);
    assert.equal(index,stats.datagrams+stats.streamFrames);
    return {...stats,vsOrdered:vsOrdered.result()};
  }
  const batch = replay(batches,false);
  const individual = replay(interleaved,true);
  assert.equal(individual.writes,individual.streamFrames);
  if (concurrent) {
    assert.equal(batch.writes,batch.streamFrames);
    assert.equal(timings[0].length,batch.windows);
    return {limit,continuous:batch,yielding:individual,yieldingVsContinuous:direct.result(),
      timingNs:submissionTiming(...timings)};
  }
  assert.equal(batch.writes,batches.filter(row=>row[column][3]?.reads.length).length);
  return {limit,batch,individual,individualVsBatch:direct.result()};
}

export function pairedWrites(...args) {
  return pairedReplay(...args,false);
}

export function pairedSubmission(...args) {
  return pairedReplay(...args,true);
}

function compare(trace,inputs,rows,column,limit,mode) {
  const history = new Map();
  const make = ()=>new World({projectedTransformSource:0,schemas:{types:[
    {id:trace.transform,name:types.transform},{id:trace.display,name:'paris.tag_display/1'}]}});
  const full = make(), trial = make();
  const totals = {limit,states:0,split:0,datagrams:0,fullBytes:0,packedBytes:0,
    oversized:0,refused:0,streamFrames:0,streamBytes:0,dropped:0,duplicates:0,
    reversedGroups:0,samples:0,frames:0,accepted:0,ignored:0};
  let index = 0, cursor = 0, serial = 0;
  function apply(a,b) {
    const events = full.apply(a);
    assert.deepEqual(trial.apply(b),events,'different SDK events');
    if (a.message.case==='state' && cursor>=trace.start) {
      const n = a.message.value.values.filter(v=>v.component?.type===trace.transform).length;
      const accepted = events.filter(e=>e.typeName===types.transform).length;
      totals.accepted += accepted;
      totals.ignored += n-accepted;
    }
  }
  function callback() {
    const raw = inputs.get(cursor);
    if (!raw || cursor<trace.start) {
      const msg = decode(raw ?? Buffer.from(trace.messages[cursor],'base64'));
      apply(msg,msg);
      return;
    }
    const plan = checkPacket(raw,trace.transform,limit,index,rows[index][column],mode,history);
    index++;
    totals.states++;
    totals.split += Number(plan.parts>1);
    totals.oversized += plan.oversized;
    totals.refused += plan.refused;
    totals.streamBytes += plan.streamBytes;
    const received = [];
    for (const part of plan.datagrams) {
      totals.datagrams++;
      totals.fullBytes += part.reference.length;
      totals.packedBytes += part.wire.length;
      serial++;
      if (serial%19===0) {totals.dropped++; continue;}
      received.push(part);
    }
    if (received.length>1) totals.reversedGroups++;
    for (const {reference,wire} of received.reverse()) {
      // Decode again after loss and reversal. No previous packet supplies bytes.
      const deliver = ()=>apply(decode(reference),readState(wire,trace.transform));
      deliver();
      if (index%23===0) {deliver(); totals.duplicates++;}
    }
    if (plan.reliable) {
      totals.streamFrames++;
      const reader = new FrameReader();
      reader.push(Buffer.from(rows[index-1][column][1],'hex'));
      apply(decode(plan.reliable),decode(reader.next()));
    }
  }
  function advance(end) {
    while (cursor<end) {callback(); cursor++;}
  }
  for (const [offset] of trace.frames) {
    advance(offset);
    assert.equal(trial.tick,full.tick);
    assert.deepEqual([...trial.entities()],[...full.entities()]);
    for (const entity of full.entities()) {
      const pose = world=>world.get(entity,types.transform,components.TransformSchema);
      const reference = pose(full);
      assert.deepEqual(pose(trial),reference,'different frame pose');
      if (reference === undefined) continue;
      totals.samples++;
    }
    totals.frames++;
  }
  advance(trace.stop);
  assert.equal(index,rows.length);
  return totals;
}

// Each frame lists the datagram carrying each entity's unique freshest
// transform. An admission snapshot has no datagram in the measured window.
export function sweepBursts(frames,sent,lengths=[1,2,3,6]) {
  assert(Number.isSafeInteger(sent) && sent>0);
  for (const frame of frames) for (const source of frame) {
    assert(source===undefined || (Number.isSafeInteger(source) && source>=0 && source<sent));
  }
  return lengths.map(length=>{
    assert(Number.isSafeInteger(length) && length>0);
    const period = 19*length;
    const offsets = Array.from({length:period},(_,offset)=>{
      const lost = i=>(i+period-offset)%period<length;
      let dropped = 0, stale = 0, staleFrames = 0, maxTogether = 0;
      for (let i=0;i<sent;i++) if (lost(i)) dropped++;
      for (const frame of frames) {
        let n = 0;
        for (const source of frame) if (source!==undefined && lost(source)) n++;
        stale += n;
        staleFrames += Number(n>0);
        maxTogether = Math.max(maxTogether,n);
      }
      return {offset,dropped,stale,staleFrames,maxTogether};
    });
    // Across all phases each sent datagram is dropped exactly length times.
    assert.equal(offsets.reduce((sum,o)=>sum+o.dropped,0),sent*length);
    const exposed = frames.reduce((sum,f)=>sum+f.filter(i=>i!==undefined).length,0);
    const total = offsets.reduce((sum,o)=>sum+o.stale,0);
    assert.equal(total,exposed*length);
    const range = key=>{
      const sorted = offsets.map(o=>o[key]).sort((a,b)=>a-b);
      return [sorted[0],sorted[Math.ceil(period*.95)-1],sorted.at(-1)];
    };
    return {length,period,meanStale:total/period,stale:range('stale'),peak:range('maxTogether'),
      staleFrames:range('staleFrames'),offsets};
  });
}

// Distinguish stale transforms sharing one packet from stale transforms
// still waiting for a refresh after an earlier loss in the same schedule.
export function peakSourcePackets(frames,schedule) {
  const {length,period,peak,offsets} = schedule;
  if (!peak[2]) return null;
  const {offset} = offsets.find(row=>row.maxTogether===peak[2]);
  for (const [frame,sources] of frames.entries()) {
    const lost = sources.filter(i=>i!==undefined && (i+period-offset)%period<length);
    if (lost.length===peak[2]) return {offset,frame,lost};
  }
  assert.fail('peak frame missing');
}

function position(bytes,tick) {
  const p = fromBinary(components.TransformSchema,bytes).translation;
  const xyz = [p?.x??0,p?.y??0,p?.z??0];
  assert(xyz.every(Number.isFinite) && typeof tick==='bigint');
  return {tick,xyz};
}

function samplePositions(world,poses) {
  return [...poses].map(([id,pose])=>[BigInt(id),position(Buffer.from(pose,'base64'),world.ticks.get(BigInt(id)))]);
}

// A burst of L consecutive datagrams can erase both updates iff gap < L.
export function packetSpacing(packets) {
  const spacing = new Map(), previous = new Map();
  for (const [index,packet] of packets.entries()) {
    for (const [id] of packet) {
      if (!spacing.has(id)) spacing.set(id,{id:String(id),gaps:{},firstShort:null});
      const row = spacing.get(id);
      if (previous.has(id)) {
        const from = previous.get(id), gap = index-from;
        row.gaps[gap] = (row.gaps[gap]??0)+1;
        if (gap<3 && !row.firstShort) row.firstShort = {from,index,
          groups:packets.slice(from,index+1).map(group=>group.map(([entity])=>String(entity)))};
      }
      previous.set(id,index);
    }
  }
  return [...spacing.values()];
}

// A run ends on the first frame back at the reference position. Never
// extrapolate a recovery time past the last captured frame of a phase.
function displacementRuns(initial,draws) {
  const entities = new Map(initial.map(([id])=>[id,{distances:[],frames:[],times:[],open:0}]));
  const active = new Map();
  for (const [i,{time,reference}] of draws.entries()) {
    assert(Number.isFinite(time) && (!i || time>draws[i-1].time));
    assert.equal(reference.length,entities.size);
    for (const [id] of reference) assert(entities.has(id));
  }
  function moved(id,index,distance) {
    entities.get(id).distances.push(distance);
    if (!active.has(id)) active.set(id,{start:index});
    active.get(id).last = index;
  }
  function finish(index,phase) {
    for (const [id,{start,last}] of active) {
      if (last===index) continue;
      const item = entities.get(id);
      const count = index-start;
      item.frames.push(count);
      if (index===draws.length) item.open++;
      else item.times.push(draws[index].time-draws[start].time);
      if (!item.longest || item.longest.count<count) {
        item.longest = {offset:phase,start,count,recovered:index<draws.length};
      }
      active.delete(id);
    }
  }
  function summary(values) {
    values.sort((a,b)=>a-b);
    return {p95:values[Math.ceil(.95*values.length)-1]??null,max:values.at(-1)??null};
  }
  function results(total) {
    const rows = [...entities].map(([id,{distances,frames,times,open,longest}])=>{
      assert.equal(frames.reduce((sum,n)=>sum+n,0),distances.length);
      assert.equal(times.length+open,frames.length);
      return {id:String(id),displaced:distances.length,runs:frames.length,open,
        metres:summary(distances),frames:summary(frames),recoveryMs:summary(times),longest};
    });
    assert.equal(rows.reduce((sum,e)=>sum+e.displaced,0),total);
    return rows;
  }
  return {moved,finish,results};
}

// Retain rejected arrivals too. They can supply a pose when a newer packet is lost.
export function translationSweep(initial,packets,draws,schedules,perEntity=false) {
  return schedules.map(({length,period,offsets})=>{
    const runs = perEntity ? displacementRuns(initial,draws) : null;
    const distances = [], overlapDistances = [];
    let overlapMaxTicks = 0, overlapStale = 0;
    let maxTicks = 0, maxMovingTicks = 0, overlapping = 0, movedInOverlap = 0;
    let movedFrames = 0, maxTogether = 0, stale = 0;
    for (const phase of offsets) {
      const current = new Map(initial);
      let cursor = 0, behind = 0;
      for (const [indexOfDraw,{end,reference,controls}] of draws.entries()) {
        while (cursor<end) {
          const index = cursor++;
          if ((index+period-phase.offset)%period<length) continue;
          for (const [id,value] of packets[index]) {
            if (value.tick>current.get(id).tick) current.set(id,value);
          }
        }
        const check = controls.get(length+'/'+phase.offset);
        let moved = 0, first, overlap = false, drawTicks = 0, drawStale = 0;
        for (const [id,target,source] of reference) {
          const actual = current.get(id);
          if (check) assert.deepEqual(actual,check.get(id),'phase diverged from SDK pose or tick');
          if (actual.tick===target.tick) continue;
          assert(actual.tick<target.tick && source!==undefined);
          behind++;
          if (first===undefined) first = source;
          else if (first!==source) overlap = true;
          const ticks = Number(target.tick-actual.tick);
          drawStale++;
          drawTicks = Math.max(drawTicks,ticks);
          maxTicks = Math.max(maxTicks,ticks);
          const a = actual.xyz, b = target.xyz;
          const d = Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
          if (d>0) {
            moved++;
            runs?.moved(id,indexOfDraw,d);
            distances.push(d);
            maxMovingTicks = Math.max(maxMovingTicks,ticks);
          }
        }
        runs?.finish(indexOfDraw,phase.offset);
        if (overlap) {
          overlapping++;
          movedInOverlap += moved;
          overlapStale += drawStale;
          overlapMaxTicks = Math.max(overlapMaxTicks,drawTicks);
          for (let i=distances.length-moved;i<distances.length;i++) overlapDistances.push(distances[i]);
        }
        if (moved) movedFrames++;
        maxTogether = Math.max(maxTogether,moved);
      }
      runs?.finish(draws.length,phase.offset);
      assert.equal(behind,phase.stale);
      stale += behind;
    }
    distances.sort((a,b)=>a-b);
    overlapDistances.sort((a,b)=>a-b);
    return {...(runs ? {entities:runs.results(distances.length)} : {}),length,phases:period,stale,moved:distances.length,movedFrames,maxTogether,
      overlapping,movedInOverlap,maxTicks,maxMovingTicks,overlapMaxTicks,overlapStale,
      overlapP95Metres:overlapDistances[Math.ceil(overlapDistances.length*.95)-1]??0,
      overlapMaxMetres:overlapDistances.at(-1)??0,
      p95Metres:distances[Math.ceil(distances.length*.95)-1]??0,maxMetres:distances.at(-1)??0};
  });
}

// Lose one fragment on three consecutive State callbacks out of every 57.
// Rotate the relative fragment position between bursts in both policies.
export function grouping(trace,inputs,rows,column,limit,mode,{sweep=false,measure=false,runs=false,submission}={}) {
  if (submission) assert.equal(submission.length,rows.length);
  assert((!measure || sweep) && (!runs || measure));
  const packets = [], draws = [], history = new Map();
  const clean = replica(trace,false), delivered = replica(trace,false);
  const counters = ()=>({dropped:0,lostTransforms:0,stale:0,changed:0,staleFrames:0,maxTogether:0,maxTicks:0});
  const stats = {limit,mode,states:0,sent:0,bytes:0,streamBytes:0,samples:0,
    callbackBurst:counters(),packetBurst:counters()};
  const trials = [
    {world:replica(trace,false),counts:stats.callbackBurst,drop:(j,target)=>j===target},
    {world:replica(trace,false),counts:stats.packetBurst,drop:()=>stats.sent%57<3}
  ];
  const sources = new Map(), frames = [];
  if (sweep) {
    stats.controls = [];
    for (const [length,offset] of [[1,18],[2,11],[3,56],[6,112]]) {
      const counts = counters();
      stats.controls.push({length,offset,counts});
      trials.push({world:replica(trace,false),counts,
        drop:()=> (stats.sent+19*length-offset)%(19*length)<length});
    }
  }
  let cursor = 0;
  function apply() {
    const raw = inputs.get(cursor);
    const msg = decode(raw ?? Buffer.from(trace.messages[cursor],'base64'));
    if (sweep && cursor>=trace.start && !raw) {
      const changes = [];
      clean.apply(msg,undefined,undefined,changes);
      assert(!changes.some(e=>e.kind==='entered' || e.kind==='left' || e.typeName===types.transform),
        'sweep requires stable membership and State-only transforms');
    } else clean.apply(msg);
    if (!raw || cursor<trace.start) {
      delivered.apply(msg);
      for (const {world} of trials) world.apply(msg);
      return;
    }
    const i = stats.states++;
    const plan = checkPacket(raw,trace.transform,limit,i,rows[i][column],mode,history);
    stats.streamBytes += plan.streamBytes;
    stats.bytes += plan.streamBytes;
    const rank = (Math.floor(i/57)*7 % 19 + 0.5)/19;
    const drop = i%57<3 ? Math.floor(rank*plan.datagrams.length) : -1;
    // Check split boundaries before applying the observed sender permutation.
    const packetsInOrder = submission ? submission[i].map(index=>plan.datagrams[index]) : plan.datagrams;
    if (submission) assert.deepEqual([...submission[i]].sort((a,b)=>a-b),plan.datagrams.map((_,j)=>j),'invalid submission permutation');
    for (const [j,{wire}] of packetsInOrder.entries()) {
      stats.bytes += wire.length;
      const part = readState(wire,trace.transform);
      if (sweep) {
        const {tick,values} = part.message.value;
        const expected = new Set();
        if (measure) packets.push(values.filter(v=>v.component?.type===trace.transform)
          .map(v=>[v.entity,position(v.component.value,tick)]));
        for (const {component,entity} of values) {
          if (component?.type!==trace.transform) continue;
          const previous = delivered.ticks.get(entity);
          assert(previous!==undefined && tick!==previous,'sweep requires unique freshest ticks');
          if (tick>previous) expected.add(entity);
        }
        const accepted = new Set();
        delivered.apply(part,undefined,accepted);
        assert.deepEqual(accepted,expected,'unexpected transform tick filter');
        for (const entity of accepted) sources.set(entity,stats.sent);
      } else delivered.apply(part);
      for (const trial of trials) {
        if (!trial.drop(j,drop)) trial.world.apply(part);
        else {
          trial.counts.dropped++;
          trial.counts.lostTransforms += part.message.value.values.filter(v=>v.component?.type===trace.transform).length;
        }
      }
      stats.sent++;
    }
    if (plan.reliable) {
      assert(!sweep,'sweep requires datagram-only State');
      delivered.apply(decode(plan.reliable));
      for (const {world} of trials) world.apply(decode(plan.reliable));
    }
  }
  function advance(end) {
    while (cursor<end) {apply(); cursor++;}
  }
  if (measure) advance(trace.start);
  const initial = measure ? samplePositions(clean,clean.poses()) : [];
  for (const [offset,time] of trace.frames) {
    advance(offset);
    const reference = clean.poses();
    const controls = new Map();
    if (measure) draws.push({end:stats.sent,time,controls,
      reference:samplePositions(clean,reference).map(([id,pos])=>[id,pos,sources.get(id)])});
    assert.deepEqual(delivered.poses(),reference,'lossless grouping changed a pose');
    assert.deepEqual(delivered.ticks,clean.ticks,'lossless grouping changed a tick');
    if (sweep) frames.push([...reference.keys()].map(id=>sources.get(BigInt(id))));
    stats.samples += reference.size;
    for (const {world,counts} of trials) {
      const actual = world.poses();
      if (measure && counts!==stats.callbackBurst) {
        const {length,offset} = stats.controls.find(c=>c.counts===counts)??{length:3,offset:0};
        controls.set(length+'/'+offset,new Map(samplePositions(world,actual)));
      }
      let stale = 0;
      for (const [id,pose] of reference) {
        const entity = BigInt(id);
        const fullTick = clean.ticks.get(entity), receivedTick = world.ticks.get(entity);
        assert(fullTick!==undefined && receivedTick!==undefined && receivedTick<=fullTick);
        if (receivedTick<fullTick) {
          stale++;
          counts.maxTicks = Math.max(counts.maxTicks,Number(fullTick-receivedTick));
        }
        if (actual.get(id)!==pose) counts.changed++;
      }
      counts.stale += stale;
      counts.staleFrames += Number(stale>0);
      counts.maxTogether = Math.max(counts.maxTogether,stale);
    }
  }
  advance(trace.stop);
  assert.equal(stats.states,rows.length);
  if (sweep) {
    stats.sweep = sweepBursts(frames,stats.sent);
    if (runs) stats.spacing = packetSpacing(packets);
    if (measure) stats.translation = translationSweep(initial,packets,draws,stats.sweep,runs);
    if (mode.startsWith('--cap=') || mode.startsWith('--suffix=') || mode.startsWith('--stable=')) {
      stats.peakSources = stats.sweep.map(s=>peakSourcePackets(frames,s));
    }
    for (const {length,offset,counts} of [...stats.controls,{length:3,offset:0,counts:stats.packetBurst}]) {
      const predicted = stats.sweep.find(s=>s.length===length).offsets[offset];
      for (const k of ['dropped','stale','staleFrames','maxTogether']) assert.equal(predicted[k],counts[k],k);
    }
  }
  return stats;
}

const cpuModes = ['--after','--cap=3','--suffix=3','--stable=3','--cached=3','--reuse=3'];

export function senderDigest(raw,type,mode) {
  const digest = createHash('sha256');
  const word = Buffer.alloc(4), history = new Map();
  let packets = 0, bytes = 0;
  for (const input of raw) {
    const plan = expected(input,128,false,mode==='--after' ? undefined : type,
      mode==='--after' ? Infinity : 3,mode==='--suffix=3',['--stable=3','--cached=3','--reuse=3'].includes(mode) ? history : undefined);
    assert.equal(plan.reliable,null);
    word.writeUInt32BE(plan.sent.length);
    digest.update(word);
    for (const part of plan.sent) {
      const wire = encodeState(part,type);
      assert(wire.length<=128 && encode(readState(wire,type)).equals(part));
      word.writeUInt32BE(wire.length);
      digest.update(word).update(wire);
      packets++;
      bytes += wire.length;
    }
  }
  return {mode,packets,bytes,sha256:digest.digest('hex')};
}

export function checkSenderCpu(receipt,raw,type) {
  assert.equal(receipt.clock,'CLOCK_THREAD_CPUTIME_ID');
  assert.equal(receipt.limit,128);
  assert.equal(receipt.states,raw.length);
  assert(raw.length>0);
  const n = cpuModes.length;
  assert.equal(receipt.samples.length,2*n*n);
  receipt.samples.forEach((s,i)=>{
    const round = Math.floor(i/n), slot = i%n;
    assert.equal(s.round,round);
    assert.equal(s.slot,slot);
    assert.equal(s.mode,cpuModes[(round+(round<n ? slot : n-1-slot))%n]);
    for (const key of ['plan_ns','encode_ns','total_ns']) assert(Number.isSafeInteger(s[key]) && s[key]>0);
  });
  assert.deepEqual(receipt.checks,cpuModes.map(mode=>senderDigest(raw,type,mode)));
  return receipt.checks.map(check=>{
    const rounds = receipt.samples.filter(s=>s.mode===check.mode);
    const summary = key=>{
      const us = rounds.map(s=>s[key]/raw.length/1000).sort((a,b)=>a-b);
      return {min:us[0],median:(us[n-1]+us[n])/2,max:us.at(-1)};
    };
    return {...check,plan_us:summary('plan_ns'),encode_us:summary('encode_ns'),total_us:summary('total_ns')};
  });
}

// Fixed controls from "Ordering on recorded selections". Pin the captures
// and per-phase integer observations, but allow a rebuilt replay binary.
const orderingControls = [
  {seed:42,trace:'5f244395b8db3051abc44387f56b4b4606b79d15f3be9f3606d57349c70fe18e',
    inputs:'f7a7ed04fbf7b9e79385e72052472bdb126d97418e5e4db7680f141cf475600c',
    states:2244,changed:76,draws:[
      [9311,9311,44729,44693,'1f9ba1024246f4e12f72a35f56043919df34d88eb482d36f581bf1ab3177388d'],
      [13883,13883,67466,67407,'feaff1f62b6fc5bbaada2a28c2da338f2a3254defd601a496d52791325a6dfda']]},
  {seed:43,trace:'3602b2a215db3359ff3d06ca51fc855e56a8d10574a8907d6e110f6d54c012b8',
    inputs:'2d70ae97a2e8f26da13f351b52d1aaa48a46d0f4c42728c9fc72d583cca25358',
    states:2225,changed:74,draws:[
      [9215,9211,44391,44390,'a2e8a88ae18a80a6a9ba7e7d9a3c6d2c0752116b8563b3e9c73a0891caf1e2fd'],
      [13755,13755,66937,66916,'8cf96ba43d35fc0fb8ced99694bd946b323ef385936ab9c622b73952a3542310']]}
];

export function compareOrderingPhases(original,scheduled,length) {
  assert(length===2 || length===3);
  const period = 19*length;
  const phases = [original,scheduled].map(({sweep,translation,sent})=>{
    const rows = sweep.filter(r=>r.length===length), movements = translation.filter(r=>r.length===length);
    assert.equal(rows.length,1,'expected one loss sweep per burst length');
    assert.equal(movements.length,1,'expected one translation replay per burst length');
    const [row] = rows, [movement] = movements;
    assert.equal(row.period,period);
    assert.equal(row.offsets.length,period);
    assert.equal(movement.phases,period);
    assert.equal(movement.stale,row.offsets.reduce((sum,r)=>sum+r.stale,0));
    assert.equal(sent*length,row.offsets.reduce((sum,r)=>sum+r.dropped,0));
    return row.offsets.map(({offset,dropped,stale,staleFrames,maxTogether},i)=>{
      assert.equal(offset,i,'missing or reordered loss phase');
      return [dropped,stale,staleFrames,maxTogether];
    });
  });
  const increased = [], decreased = [];
  for (let i=0;i<period;i++) {
    const [a,b] = phases.map(rows=>rows[i]);
    assert.equal(a[0],b[0],'different loss schedules');
    if (b[3]>a[3]) increased.push(i);
    if (b[3]<a[3]) decreased.push(i);
  }
  return {length,period,increased,decreased,phases_sha256:hash(JSON.stringify(phases))};
}

export function checkOrderingRegression(pairs) {
  assert.equal(pairs.length,2);
  const binary_sha256 = pairs[0][0].binary_sha256;
  assert.match(binary_sha256,/^[a-f0-9]{64}$/);
  const captures = pairs.map(([packets,draws],i)=>{
    const control = orderingControls[i];
    for (const receipt of [packets,draws]) {
      assert.equal(receipt.binary_sha256,binary_sha256,'different sender binaries');
      assert.equal(receipt.trace_sha256,control.trace,'different ordering capture');
      assert.equal(hash(JSON.stringify(Object.entries(receipt.inputs_sha256).sort())),control.inputs,
        'different ordering inputs');
    }
    assert.deepEqual(packets.codec,draws.codec);
    const {exposure,original,scheduled} = draws.results;
    const modes = ['--ordinary','--packed-after','--packed-full'], limits = [1200,384,224,128];
    assert.deepEqual(packets.results.map(r=>[r.mode,r.limit]),modes.flatMap(m=>limits.map(l=>[m,l])));
    for (const row of packets.results) {
      const {mode,limit,states,datagrams,bytes,windows,samples,...counts} = row;
      assert.equal(states,control.states);
      assert.equal(windows,Math.ceil(states/8));
      assert.equal(samples,windows*8);
      assert.deepEqual(counts.original,counts.scheduled,'different repeated exposures');
      assert.deepEqual(counts.original.map(r=>[r.length,r.runs]),[[2,datagrams-1],[3,datagrams-2]]);
      const changed = mode==='--packed-full' && limit===224;
      assert.equal(counts.changed,changed ? control.changed : 0);
      if (!changed) continue;
      assert.deepEqual(counts,exposure,'draw replay used different packet boundaries');
      for (const order of [original,scheduled]) {
        assert.deepEqual([order.limit,order.states,order.sent,order.bytes,order.streamBytes,order.samples],
          [limit,states,datagrams,bytes,0,packets.codec.samples]);
      }
    }
    const bursts = [2,3].map((length,j)=>{
      const result = compareOrderingPhases(original,scheduled,length);
      const [a,b] = [original,scheduled].map(r=>r.translation.find(t=>t.length===length));
      assert.deepEqual([a.movedFrames,b.movedFrames,a.moved,b.moved,result.phases_sha256],
        control.draws[j],'different recorded loss comparison for seed '+control.seed+' burst '+length);
      assert.equal(a.maxTogether,5);
      assert.equal(b.maxTogether,5);
      return {...result,draws:[a.movedFrames,b.movedFrames],samples:[a.moved,b.moved]};
    });
    return {seed:control.seed,trace_sha256:control.trace,inputs_sha256:packets.inputs_sha256,bursts};
  });
  // Each capture ends independently. No loss window straddles the two files.
  const cuts = [[4469,0,4469,31269,62510],[0,4467,8938,0,31269],
    [0,4467,13407,0,0],[0,4467,17876,0,0]];
  const expected = [...cuts,...cuts,cuts[0],cuts[0],[4319,150,4619,30219,61460],[0,4467,9088,1,30219]];
  const configurations = pairs[0][0].results.map(({mode,limit},i)=>{
    const totals = [0,0,0,0,0];
    const coverage = {states:0,windows:0,samples:0,changed:0};
    for (const [packets] of pairs) {
      const r = packets.results[i];
      for (const key of Object.keys(coverage)) coverage[key] += r[key];
      [r.single,r.eligible,r.datagrams,...r.original.map(t=>t.pairs)].forEach((n,j)=>totals[j]+=n);
    }
    assert.deepEqual(totals,expected[i],'different packet exposure for '+mode+' at '+limit);
    const [single,eligible,datagrams,pairs2,pairs3] = totals;
    return {mode,limit,...coverage,single,eligible,datagrams,pairs2,pairs3};
  });
  return {binary_sha256,captures,configurations};
}

async function orderingRegression(binary,first,second) {
  assert(first && second,'provide the seed 42 and 43 WebTransport capture directories');
  const cells = [first,second];
  for (const [i,cell] of cells.entries()) {
    assert.equal(hash(await readFile(join(cell,'shooter-draws.json'))),orderingControls[i].trace,
      'expected ordering capture for seed '+orderingControls[i].seed);
  }
  const pairs = [], before = hash(await readFile(binary));
  for (const cell of cells) {
    pairs.push([await run(binary,cell,'--ordering'),await run(binary,cell,'--ordering-draws')]);
  }
  const report = checkOrderingRegression(pairs);
  assert.equal(report.binary_sha256,before,'sender binary changed during replay');
  return report;
}

async function run(binary,cell,experiment) {
  const inputs = new Map(), measured = [];
  const verified = await audit(cell,raw=>measured.push(raw),{state(i,raw){inputs.set(i,raw);},frame(){}});
  const bytes = await readFile(join(cell,'shooter-draws.json'));
  assert.equal(hash(bytes),verified.trace_sha256);
  const trace = JSON.parse(bytes);
  if (experiment==='--cpu') {
    const input = measured.map(bytes=>bytes.toString('hex')).join('\n')+'\n';
    const cpu = JSON.parse(execFileSync(binary,[String(trace.transform),'--cpu','128'],{input,encoding:'utf8'}));
    const results = checkSenderCpu(cpu,measured,trace.transform);
    return {binary_sha256:hash(await readFile(binary)),trace_sha256:verified.trace_sha256,
      inputs_sha256:verified.inputs_sha256,codec:verified.codec,cpu,results};
  }
  if (experiment==='--ordering-draws') {
    const limit = 224;
    const runMode = mode=>rustPackets(binary,trace.transform,[limit],measured,mode);
    const rows = runMode('--packed-full'), trial = runMode('--packed-full-overlap');
    const exposure = orderingExposure(trace.transform,rows,trial,0);
    const submission = trial.flatMap(([row])=>row[3]?.submissionOrder??[]);
    const analyze = order=>grouping(trace,inputs,rows,0,limit,'--reuse='+Number.MAX_SAFE_INTEGER,
      {sweep:true,measure:true,submission:order});
    const original = analyze(), scheduled = analyze(submission);
    assert.equal(original.samples,verified.codec.samples);
    assert.equal(scheduled.samples,original.samples);
    return {binary_sha256:hash(await readFile(binary)),trace_sha256:verified.trace_sha256,
      inputs_sha256:verified.inputs_sha256,codec:verified.codec,results:{exposure,original,scheduled}};
  }
  if (experiment==='--ordering') {
    const limits = [1200,384,224,128], results = [];
    for (const mode of ['--ordinary','--packed-after','--packed-full']) {
      const rows = rustPackets(binary,trace.transform,limits,measured,mode);
      const trial = rustPackets(binary,trace.transform,limits,measured,mode+'-overlap');
      for (const [column,limit] of limits.entries()) {
        const a = baselineReplay(trace,inputs,rows,limit,mode,column);
        const b = baselineReplay(trace,inputs,trial,limit,mode,column);
        assert.equal(a.samples,b.samples);
        assert.equal(a.streamFrames+b.streamFrames,0);
        const exposure = orderingExposure(trace.transform,rows,trial,column);
        const {states,datagrams,bytes,windows,samples} = a;
        results.push({mode,limit,states,datagrams,bytes,windows,samples,...exposure});
      }
    }
    return {binary_sha256:hash(await readFile(binary)),trace_sha256:verified.trace_sha256,
      inputs_sha256:verified.inputs_sha256,codec:verified.codec,results};
  }
  if (experiment==='--baseline' || experiment==='--baseline-reverse') {
    const limit = 1200;
    const modes = ['--unsplit','--ordinary','--packed-full','--packed-three'];
    if (experiment.endsWith('-reverse')) modes.reverse();
    const rows = new Map(modes.map(mode=>[mode,rustPackets(binary,trace.transform,[limit],measured,mode)]));
    const results = Object.fromEntries(modes.map(mode=>[mode,baselineReplay(trace,inputs,rows.get(mode),limit,mode)]));
    const control = results['--unsplit'];
    const comparisons = {};
    for (const mode of ['--ordinary','--packed-full','--packed-three']) {
      const result = results[mode];
      assert.equal(result.samples,control.samples);
      const identical = rows.get(mode).filter(([row],i)=>{
        const [parts,stream] = rows.get('--unsplit')[i][0];
        return row[1]===stream && row[0].length===1 && row[0][0]===parts[0];
      }).length;
      if (mode==='--ordinary') assert.equal(identical,measured.length);
      comparisons[mode] = {identical,metrics:submissionTiming(control.timingNs,result.timingNs).metrics};
    }
    return {binary_sha256:hash(await readFile(binary)),trace_sha256:verified.trace_sha256,
      inputs_sha256:verified.inputs_sha256,codec:verified.codec,modes,results,comparisons};
  }
  const concurrent = experiment==='--submission' || experiment==='--submission-reverse';
  if (concurrent || experiment==='--writes' || experiment==='--writes-reverse') {
    const limits = [40,128];
    const [first,second] = concurrent ? ['--continuous','--yield'] : ['--window','--interleaved'];
    const modes = [first,second];
    if (experiment.endsWith('-reverse')) modes.reverse();
    const rows = new Map(modes.map(mode=>[mode,rustPackets(binary,trace.transform,limits,measured,mode)]));
    const results = limits.map((limit,i)=>pairedReplay(trace,inputs,rows.get(first),
      rows.get(second),i,limit,concurrent));
    return {binary_sha256:hash(await readFile(binary)),trace_sha256:verified.trace_sha256,
      inputs_sha256:verified.inputs_sha256,codec:verified.codec,modes,results};
  }
  if (experiment==='--loopback' || experiment==='--window') {
    const limits = [40,128];
    const rows = rustPackets(binary,trace.transform,limits,measured,experiment);
    const results = limits.map((limit,i)=>{
      if (experiment==='--window') return windowReplay(trace,inputs,rows,i,limit);
      const result = loopback(trace,inputs,rows,i,limit);
      assert.equal(result.samples,verified.codec.samples);
      return result;
    });
    return {binary_sha256:hash(await readFile(binary)),trace_sha256:verified.trace_sha256,
      inputs_sha256:verified.inputs_sha256,codec:verified.codec,results};
  }
  if (experiment==='--fallback') {
    const limits = [24,40,64,128,256], mode = '--refuse-reuse=3';
    const rows = rustPackets(binary,trace.transform,limits,measured,mode);
    const results = limits.map((limit,i)=>{
      const result = compare(trace,inputs,rows,i,limit,mode);
      assert.equal(result.samples,verified.codec.samples);
      return result;
    });
    return {binary_sha256:hash(await readFile(binary)),trace_sha256:verified.trace_sha256,
      inputs_sha256:verified.inputs_sha256,codec:verified.codec,results};
  }
  const stable = experiment==='--stable';
  const suffix = stable || experiment==='--suffix';
  const runs = suffix || experiment==='--runs';
  const measure = runs || experiment==='--translation';
  const capped = measure || experiment==='--caps';
  const sweep = capped || experiment==='--sweep';
  const limits = runs ? [128] : sweep ? [128,256] : [64,128,256,384,400,1200];
  assert(!experiment || sweep || experiment==='--grouping');
  const modes = runs ? ['--after','--cap=3'] : experiment ? ['--after','--before'] : [undefined];
  if (suffix) modes.push('--suffix=3');
  if (stable) modes.push('--stable=3');
  if (capped && !runs) modes.push('--cap=3','--cap=4','--cap=5');
  const results = modes.flatMap(mode=>{
    const rows = rustPackets(binary,trace.transform,limits,measured,mode);
    return limits.map((limit,i)=>{
      const result = mode ? grouping(trace,inputs,rows,i,limit,mode,{sweep,measure,runs}) :
        compare(trace,inputs,rows,i,limit);
      assert.equal(result.samples,verified.codec.samples);
      return result;
    });
  });
  return {binary_sha256:hash(await readFile(binary)),trace_sha256:verified.trace_sha256,
    inputs_sha256:verified.inputs_sha256,codec:verified.codec,results};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [binary,cell,experiment,second] = process.argv.slice(2);
  const receipt = experiment==='--ordering-regression' ? await orderingRegression(binary,cell,second)
    : await run(binary,cell,experiment);
  console.log(JSON.stringify(receipt,null,2));
}
