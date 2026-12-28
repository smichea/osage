// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {create,fromBinary,toBinary} from '@bufbuild/protobuf';
import {components,v0,frame} from '@osage/sdk';
import {replay,replica,selections} from './check-shooter-draws.mjs';
import {decodeState,encodeState} from './score-state-codec.mjs';
import {readState} from './score-state-layouts.mjs';

const encode = msg => Buffer.from(toBinary(v0.ServerMessageSchema,msg));
const msg = (kind,value) => create(v0.ServerMessageSchema,{message:{case:kind,value}});
const pose = x => create(components.TransformSchema,{translation:{x},rotation:{w:1},scale:{x:1,y:1,z:1}});
const value = x => toBinary(components.TransformSchema,pose(x));
const component = x => ({type:1,value:value(x)});
const poses = x => [['3',Buffer.from(value(x)).toString('base64')]];
const enter = msg('entityEnter',{entity:3n,snapshotTick:1n,components:[component(1)]});
const state = (tick,full) => msg('state',{tick,values:full ? [{entity:3n,component:component(Number(tick))}] : []});
const change = tick => msg('componentChanged',{entity:3n,projectsTransform:true,component:{type:2,
  value:toBinary(components.TimedTransformSchema,create(components.TimedTransformSchema,
    {tick,complete:true,pose:pose(Number(tick))}))}});
const trace = (messages,frames) => ({transform:1,display:2,start:1,stop:messages.length,
  messages:messages.map(m=>encode(m).toString('base64')),frames});
const selected = new Map([['2',state(2n,true)],['3',state(3n,true)]]);

test('delayed display changes one frame then catches up',()=>{
  const capture = trace([enter,state(2n,false),change(2n)],[[2,1,poses(1)],[3,2,poses(2)]]);
  const {stats} = replay(capture,selected);
  assert.equal(stats.changedFrames,1);
  assert.equal(stats.older,1);
  assert.equal(stats.lateDisplay,1);
  assert.equal(stats.maxBehind,1);
  assert.deepEqual(stats.changedMetres,{n:1,p95:1,max:1});
  capture.frames[0][2] = poses(2);
  assert.throws(()=>replay(capture,selected),/browser pose/);
});

test('implicit unit scale matches the server transform',()=>{
  const poseWithoutScale = pose(2);
  delete poseWithoutScale.scale;
  const display = change(2n);
  display.message.value.component.value = toBinary(components.TimedTransformSchema,
    create(components.TimedTransformSchema,{tick:2n,complete:true,pose:poseWithoutScale}));
  const capture = trace([enter,display,state(2n,false)],[[3,1,poses(2)]]);
  assert.equal(replay(capture,selected).stats.changedValues,0);
});

test('older State and display cannot undo a newer pose',()=>{
  const capture = trace([enter,change(3n),state(3n,false),state(2n,false),change(2n)],
    [[2,1,poses(3)],[5,2,poses(3)]]);
  const {stats,motion} = replay(capture,selected);
  assert.equal(stats.newer,1);
  assert.equal(stats.lateState,1);
  assert.equal(stats.rejectedDisplay,1);
  assert.equal(motion.applied,1);
  assert.equal(stats.changedFrames,1);
});

test('missing certification, changed payload and duplicate selection fail',()=>{
  const capture = trace([enter,state(2n,false)],[[2,1,poses(1)]]);
  assert.throws(()=>replay(capture,selected),/uncertified/);
  const changed = trace([enter,state(2n,true)],[[2,1,poses(2)]]);
  assert.throws(()=>replay(changed,new Map([['2',state(3n,true)]])),/differs beyond/);
  const row = 'osage_state_selection: session=4 tick=2 frame='+Buffer.from(frame(encode(state(2n,true)))).toString('hex');
  assert.equal(selections(row,'4').size,1);
  assert.equal(selections(row,'5').size,0);
  assert.throws(()=>selections(row+'\n'+row,'4'),/duplicate/);
});

test('a late display can be accepted while the full world is newer',()=>{
  const capture = trace([enter,state(2n,false),state(3n,false),change(2n)],[[4,1,poses(2)]]);
  capture.tail = [encode(change(3n)).toString('base64')];
  const {stats,motion} = replay(capture,selected);
  assert.equal(stats.displayBehindState,1);
  assert.equal(stats.older,1);
  assert.equal(motion.marked,1);
  assert.equal(stats.changedValues,1);
});

test('reject a correct tick with unrelated transform bytes',()=>{
  const capture = trace([enter,state(2n,false),change(2n)],[[3,1,poses(2)]]);
  const forged = state(2n,true);
  forged.message.value.values[0].component.value = value(5);
  const invalid = new Map([['2',forged]]);
  assert.throws(()=>replay(capture,invalid),/different transform at equal tick/);
  capture.frames = [[2,1,poses(1)]];
  assert.throws(()=>replay(capture,invalid),/uncertified/);
});

test('a newer reentry snapshot excludes old displays',()=>{
  const refresh = msg('entityEnter',{entity:3n,snapshotTick:3n,components:[component(3)]});
  const capture = trace([enter,refresh,change(2n)],[[3,1,poses(3)]]);
  const {stats} = replay(capture,selected);
  assert.equal(stats.rejectedDisplay,1);
  assert.equal(stats.changedValues,0);
});

function repeatAt(tick,x) {
  const full = state(tick,true);
  full.message.value.values[0].component.value = value(x);
  const marker = change(tick);
  marker.message.value.component.value = toBinary(components.TimedTransformSchema,
    create(components.TimedTransformSchema,{tick,complete:true,pose:pose(x)}));
  return {full,marker};
}

test('repeats keep changed values and omit only exact consecutive selections',()=>{
  const {full,marker} = repeatAt(3n,2);
  const capture = trace([enter,state(2n,false),state(3n,false),change(2n),marker],
    [[2,1,poses(1)],[3,2,poses(1)],[5,3,poses(2)]]);
  const {repeats} = replay(capture,new Map([['2',state(2n,true)],['3',full]]));
  assert.equal(repeats.stats.changedFrames,0);
  assert.equal(repeats.stats.older,1);
  assert.equal(repeats.stats.omitted,1);
  assert.equal(repeats.stats.retained,1);
  assert.equal(repeats.stats.marked,1);
  assert(repeats.stats.stateBytes < repeats.stats.fullBytes);
});

test('same pose across a gap in server selection is retained',()=>{
  const {full,marker} = repeatAt(4n,2);
  const capture = trace([enter,state(4n,false),marker],[[2,1,poses(1)]]);
  const {repeats} = replay(capture,new Map([['2',state(2n,true)],['4',full]]));
  assert.equal(repeats.stats.omitted,0);
  assert.equal(repeats.stats.marked,0);
  assert.equal(repeats.stats.changedValues,0);
});

test('lost change followed by a repeat can admit an older State before reliable catch-up',()=>{
  // The sender selected tick 3, but only State 4 and then State 2 arrived.
  const {full,marker} = repeatAt(4n,3);
  const capture = trace([enter,state(4n,false),state(2n,false),change(2n),change(3n),marker],
    [[2,1,poses(1)],[3,2,poses(1)],[6,3,poses(3)]]);
  const {repeats} = replay(capture,new Map([...selected,['4',full]]));
  assert.equal(repeats.stats.changedFrames,2);
  assert.equal(repeats.stats.extraLateState,1);
  assert.deepEqual(repeats.lateUpdates,[{index:2,id:'3',tick:'2',floor:'4',accepted:true}]);
  assert.deepEqual(repeats.differences.map(r=>[r.projected,r.full,r.metres]),[['1','4',2],['2','4',1]]);
});

test('a repeat display before a delayed change can also reject a retained State',()=>{
  const {full,marker} = repeatAt(3n,2);
  const capture = trace([enter,change(2n),marker,state(2n,false),state(3n,false)],
    [[4,1,poses(2)],[5,2,poses(2)]]);
  const {repeats} = replay(capture,new Map([['2',state(2n,true)],['3',full]]));
  assert.equal(repeats.stats.rejectedState,1);
  assert.equal(repeats.stats.extraLateState,0);
  assert.equal(repeats.stats.changedValues,0);
  assert.equal(repeats.lateUpdates[0].accepted,false);
});

test('matching translation alone cannot certify a repeat',()=>{
  const {full,marker} = repeatAt(3n,2);
  const turned = pose(2);
  turned.rotation.y = 1;
  turned.rotation.w = 0;
  full.message.value.values[0].component.value = toBinary(components.TransformSchema,turned);
  marker.message.value.component.value = toBinary(components.TimedTransformSchema,
    create(components.TimedTransformSchema,{tick:3n,complete:true,pose:turned}));
  const capture = trace([enter,state(3n,false),marker],[[2,1,poses(1)]]);
  const {repeats} = replay(capture,new Map([['2',state(2n,true)],['3',full]]));
  assert.equal(repeats.stats.omitted,0);
  assert.equal(repeats.stats.retained,1);
  assert.equal(repeats.stats.changedValues,0);
});

function xyzState(tick,position = {x:1,y:2,z:3},rotation = {w:1}) {
  const full = state(tick,true);
  full.message.value.values[0].component.value = toBinary(components.TransformSchema,
    create(components.TransformSchema,{translation:position,rotation,scale:{x:1,y:1,z:1}}));
  return full;
}

test('independent State layouts preserve exact coordinate and quaternion bits',()=>{
  const examples = [
    [xyzState(10n),'010000803f0000004000004040'],
    [xyzState(11n,undefined,{y:-.5,w:.5}),'020000803f0000004000004040000000bf0000003f'],
    [xyzState(12n,{}),'03']
  ];
  for (const [full,hex] of examples) {
    const raw = encode(full);
    const packet = encodeState(raw,1);
    assert(packet.length < raw.length);
    assert.equal(packet[0],0);
    const inner = fromBinary(v0.ServerMessageSchema,packet.subarray(1));
    assert.equal(Buffer.from(inner.message.value.values[0].component.value).toString('hex'),hex);
    assert.deepEqual(decodeState(packet,1),raw);
  }
  const odd = xyzState(13n);
  const bytes = odd.message.value.values[0].component.value;
  // Preserve negative zero and a noncanonical NaN payload as opaque bits.
  bytes.set([0,0,0,128],3);
  bytes.set([1,0,192,127],8);
  const raw = encode(odd);
  assert.equal(encodeState(raw,1)[0],0);
  assert.deepEqual(decodeState(encodeState(raw,1),1),raw);
});

test('literal values and unrelated components survive in mixed packets',()=>{
  const mixed = xyzState(2n);
  const literal = xyzState(3n);
  literal.message.value.values[0].component.value[40] ^= 1;
  const raw = encode(literal);
  assert.deepEqual(encodeState(raw,1),raw);
  mixed.message.value.values.push(...literal.message.value.values);
  const other = xyzState(4n).message.value.values[0];
  other.component.type = 99;
  mixed.message.value.values.push(other);
  const packet = encodeState(encode(mixed),1);
  assert.equal(packet[0],0);
  const [,escaped,unchanged] = fromBinary(v0.ServerMessageSchema,packet.subarray(1)).message.value.values;
  assert.equal(escaped.component.value[0],0);
  assert.deepEqual(Buffer.from(unchanged.component.value),Buffer.from(other.component.value));
  assert.deepEqual(decodeState(packet,1),encode(mixed));
});

test('raw fallback preserves noncanonical envelopes and packets with no savings',()=>{
  const raw = encode(xyzState(1n));
  const noncanonical = Buffer.concat([raw.subarray(0,1),Buffer.of(raw[1]|128,0),raw.subarray(2)]);
  for (const bytes of [noncanonical,encode(state(2n,false)),encode(state(3n,true))]) {
    const packet = encodeState(bytes,1);
    assert.deepEqual(packet,bytes);
    assert.deepEqual(decodeState(packet,1),bytes);
  }
});

test('reject invalid compact layouts and truncated fields',()=>{
  for (const value of [Buffer.of(4),Buffer.of(1,0),Buffer.of(3,0),Buffer.alloc(0)]) {
    const bad = state(2n,true);
    bad.message.value.values[0].component.value = value;
    assert.throws(()=>decodeState(Buffer.concat([Buffer.of(0),encode(bad)]),1),/layout/);
  }
});

test('compressed State remains independent across loss, reordering and duplicate receipt',()=>{
  const packets = [2n,3n,4n].map(t=>xyzState(t,{x:Number(t),y:2,z:3}));
  const map = new Map(packets.map(m=>[String(m.message.value.tick),m]));
  const [early,,late] = packets;
  const drawn = [['3',Buffer.from(late.message.value.values[0].component.value).toString('base64')]];
  const capture = trace([enter,late,early,late],[[2,1,drawn],[3,2,drawn],[4,3,drawn]]);
  const {codec} = replay(capture,map);
  assert.equal(codec.packed,3);
  assert.equal(codec.reordered,1);
  assert.equal(codec.ignored,1);
  assert.equal(codec.accepted,2);
  assert.equal(codec.samples,3);
});

test('unknown protobuf fields keep the original State envelope',()=>{
  const extended = Buffer.concat([encode(xyzState(9n)),Buffer.of(0x80,1,1)]);
  assert.deepEqual(encodeState(extended,1),extended);
});

test('Rust and JavaScript agree on packed, literal, reordered and malformed packets',
  {skip:!process.env.OSAGE_STATE_LAYOUT_BIN},async()=>{
    const {crossCheck} = await import('./check-state-layout-cost.mjs');
    const changed = xyzState(2n);
    const newest = xyzState(4n,undefined,{y:-.5,w:.5});
    const origin = xyzState(5n,{});
    const mixed = xyzState(6n);
    const literal = xyzState(7n);
    literal.message.value.values[0].component.value[40] ^= 1;
    const other = xyzState(8n).message.value.values[0];
    other.component.type = 99;
    mixed.message.value.values.push(...literal.message.value.values,other);
    const raw = [newest,changed,newest,origin,mixed,literal,state(9n,false),state(10n,true)].map(encode);
    const base = encode(changed);
    raw.push(Buffer.concat([base,Buffer.of(0x80,1,1)]),
      Buffer.concat([base.subarray(0,1),Buffer.of(base[1]|128,0),base.subarray(2)]));
    for (const msg of [changed,newest,origin]) {
      const bytes = msg.message.value.values[0].component.value;
      for (let i=0;i<bytes.length;i++) {
        bytes[i] ^= 0xff;
        raw.push(encode(msg));
        bytes[i] ^= 0xff;
      }
    }
    const invalid = [Buffer.of(4),Buffer.of(1,0),Buffer.of(3,0),Buffer.alloc(0)].map(value=>{
      const bad = state(2n,true);
      bad.message.value.values[0].component.value = value;
      return Buffer.concat([Buffer.of(0),encode(bad)]);
    });
    const {packed} = crossCheck(process.env.OSAGE_STATE_LAYOUT_BIN,1,raw,invalid);
    for (const [i,packet] of packed.entries()) {
      // The direct reader returns a message. Noncanonical envelopes normalize on serialization.
      assert.deepEqual(encode(readState(packet,1)),encode(fromBinary(v0.ServerMessageSchema,raw[i])));
    }
    for (const packet of invalid) assert.throws(()=>readState(packet,1),/layout/);
  });

test('direct expansion preserves other values and rejects non-State packets',()=>{
  const mixed = xyzState(2n);
  mixed.message.value.values.push(...state(2n,true).message.value.values);
  const bytes = encode(mixed);
  const packet = encodeState(bytes,1);
  assert.equal(packet[0],0);
  assert.deepEqual(encode(readState(packet,1)),bytes);
  assert.deepEqual(encode(readState(bytes,1)),bytes);
  assert.throws(()=>readState(encode(enter),1),/expected State/);
});

test('renderer CPU schedule balances both orders and subtracts paired control bias',async()=>{
  const {schedule,summarize} = await import('./state-thread-time.mjs');
  for (const reverse of [false,true]) {
    const plan = schedule(reverse);
    assert.equal(plan.length,48);
    assert.equal(plan[0].candidate,reverse);
    assert.equal(plan[0].control,reverse);
    assert.equal(plan.filter(p=>p.control && p.packed).length,0);
    for (const control of [false,true]) for (const candidate of [false,true]) {
      assert.equal(plan.filter((p,i)=>i%4===0 && p.control===control && p.candidate===candidate).length,3);
    }
    const rows = plan.map((pass,i)=>{
      // Simulated second-position penalty of 3 us/packet and true codec cost of 2.
      const duration = 10+(i%2)*3+(pass.packed?2:0);
      return {...pass,events:42,before:i,after:i+duration/1000};
    });
    const result = summarize(rows,reverse,1000);
    for (const group of Object.values(result)) {
      assert.equal(group.positive,group.pairs);
      assert(Math.abs(group.adjusted-2)<1e-8);
    }
    assert(Math.abs(result.ordinaryFirst.trial-5)<1e-8);
    assert(Math.abs(result.candidateFirst.trial+1)<1e-8);
    assert.throws(()=>summarize(rows.slice(1),reverse,1000));
    for (const changes of [{after:1},{before:-1},{events:40},{packed:!rows[1].packed}]) {
      const bad = structuredClone(rows);
      Object.assign(bad[1],changes);
      assert.throws(()=>summarize(bad,reverse,1000));
    }
  }
});

test('renderer CPU receipts require both orders with matching samples, modules and clocks',async()=>{
  const {schedule,summarize,compare} = await import('./state-thread-time.mjs');
  function visit(reverse,batch) {
    const rows = schedule(reverse).map((pass,i)=>({
      ...pass,events:42*batch,before:i,after:i+batch*(pass.packed?0.02:0.01)
    }));
    const thread = {packets:1000,reverse,batch,rows,usPerPacket:summarize(rows,reverse,1000*batch)};
    return {trace_sha256:'capture',rust_sha256:'binary',modules:{sdk:'hash'},cpu:'cpu',product:'browser',
      codec:{packets:900},result:{measured:900,totalEvents:42,thread}};
  }
  const normal = visit(false,1), reverse = visit(true,1);
  const all = compare([normal,reverse,visit(false,4),visit(true,4)]);
  for (const batch of [1,4]) {
    assert.equal(all[batch].all.pairs,24);
    assert(Math.abs(all[batch].all.adjusted-10)<1e-8);
  }
  assert.throws(()=>compare([normal]),/missing reversed/);
  assert.throws(()=>compare([normal,normal]),/duplicate/);
  assert.throws(()=>compare([normal,{...reverse,modules:{sdk:'other'}}]));
  assert.throws(()=>compare([normal,reverse,visit(true,4)]),/missing reversed/);
  reverse.result.thread.rows[0].after += .005;
  assert.throws(()=>compare([normal,reverse]));
});

test('State boundaries include the envelope and preserve the clock on refusal',async()=>{
  const {expected} = await import('./check-state-packets.mjs');
  const raw = encode(xyzState(42n));
  assert.deepEqual(expected(raw,raw.length,false).sent,[raw]);
  assert.deepEqual(expected(raw,raw.length-1,false).reliable,raw);
  const clock = encode(state(42n,false));
  assert.deepEqual(expected(clock,1,false).reliable,clock);
  assert.deepEqual(expected(clock,clock.length,true).reliable,clock);
});

test('server split, packing and stream fallback agree with SDK serialization',
  {skip:!process.env.OSAGE_STATE_PACKET_BIN},async()=>{
    const {rustPackets,checkPacket} = await import('./check-state-packets.mjs');
    const mixed = xyzState(42n);
    const huge = state(42n,true).message.value.values[0];
    huge.entity = 4n;
    huge.component.type = 99;
    huge.component.value = new Uint8Array(150);
    const last = xyzState(42n).message.value.values[0];
    last.entity = 5n;
    mixed.message.value.values.push(huge,last);
    const raw = encode(mixed), single = encode(xyzState(42n)).length;
    const limits = [1,single-1,single,127,128,raw.length-1,raw.length,1200];
    const inputs = Array(18).fill(raw);
    inputs[2] = encode(state(42n,false));
    const rows = rustPackets(process.env.OSAGE_STATE_PACKET_BIN,1,limits,inputs);
    const plans = rows.map((row,i)=>row.map((pair,j)=>checkPacket(inputs[i],1,limits[j],i,pair)));
    for (const mode of ['--before','--after','--suffix=3']) {
      const trials = rustPackets(process.env.OSAGE_STATE_PACKET_BIN,1,limits,inputs,mode);
      trials.forEach((row,i)=>row.forEach((pair,j)=>{
        const plan = checkPacket(inputs[i],1,limits[j],i,pair,mode);
        if (j===2 && i!==2) {
          assert.equal(plan.oversized,1);
          assert.equal(plan.refused,0);
        }
      }));
    }
    assert.equal(plans[1][5].parts,2);
    assert.equal(plans[1][6].parts,1);
    assert.equal(plans[17][2].oversized,1);
    assert.equal(plans[17][2].refused,1);
    assert.equal(plans[17][2].sent.length,1);
    assert.throws(()=>checkPacket(raw,1,single,0,[rows[0][2][0],null]),/fallback/);
    assert.throws(()=>checkPacket(raw,1,raw.length,1,rows[1][5]),/fragment count/);
  });

test('packed prefixes couple two expired poses and recover on the next intact State',
  {skip:!process.env.OSAGE_STATE_PACKET_BIN},async()=>{
    const {rustPackets,grouping,expected} = await import('./check-state-packets.mjs');
    const second = msg('entityEnter',{entity:4n,snapshotTick:1n,components:[component(1)]});
    const states = [2n,3n,4n,5n].map(t=>{
      const packet = xyzState(t);
      const other = xyzState(t).message.value.values[0];
      other.entity = 4n;
      packet.message.value.values.push(other);
      return packet;
    });
    const capture = trace([enter,second,...states],states.map((_,i)=>[i+3,i+1,[]]));
    capture.start = 2;
    const raw = states.map(encode);
    const inputs = new Map(raw.map((bytes,i)=>[i+2,bytes]));
    const exact = encodeState(raw[0],1).length;
    const cap = encode(xyzState(2n)).length;
    assert.equal(expected(raw[0],exact-1,false,1).parts,2);
    assert.equal(expected(raw[0],exact,false,1).parts,1);
    const run = (mode,submission)=>{
      const rows = rustPackets(process.env.OSAGE_STATE_PACKET_BIN,1,[cap],raw,mode);
      return grouping(capture,inputs,rows,0,cap,mode,{sweep:true,measure:true,runs:true,submission});
    };
    const after = run('--after'), before = run('--before');
    const capped = run('--cap=1');
    const submission = [[0,1],[1,0],[0,1],[0,1]];
    const reordered = run('--after',submission);
    assert.deepEqual(reordered.spacing.map(v=>v.gaps),[{1:1,2:1,3:1},{1:1,2:1,3:1}]);
    assert.deepEqual(after.spacing.map(v=>v.gaps),[{2:3},{2:3}]);
    assert.equal(reordered.bytes,after.bytes);
    assert.throws(()=>run('--after',[[0,1],[0,0],[0,1],[0,1]]),/permutation/);
    assert.deepEqual(capped.sweep,after.sweep);
    assert.equal(capped.bytes,after.bytes);
    assert.deepEqual([after.sent,before.sent],[8,4]);
    assert.deepEqual([after.callbackBurst.stale,before.callbackBurst.stale],[3,6]);
    assert.deepEqual([after.callbackBurst.maxTogether,before.callbackBurst.maxTogether],[1,2]);
    assert.equal(after.packetBurst.stale,3);
    assert.equal(after.packetBurst.staleFrames,2);
    assert.deepEqual(before.packetBurst,before.callbackBurst);
    for (const result of [after.callbackBurst,before.callbackBurst]) {
      assert.equal(result.staleFrames,3);
      assert.equal(result.maxTicks,3);
      assert.equal(result.changed,result.stale);
    }
  });

test('all burst phases charge shared packets together and leave snapshots intact',async()=>{
  const {sweepBursts} = await import('./check-state-packets.mjs');
  const frames = [[0,0,undefined],[1,2,undefined],[36,37,undefined]];
  const [single,pair] = sweepBursts(frames,38,[1,2]);
  assert.equal(single.meanStale,6/19);
  assert.equal(pair.meanStale,single.meanStale);
  assert.deepEqual(pair.offsets[37],{offset:37,dropped:2,stale:3,staleFrames:2,maxTogether:2});
  assert.equal(pair.offsets[1].maxTogether,2);
  assert.equal(pair.offsets[5].stale,0);
  assert.throws(()=>sweepBursts(frames,37));
  assert.throws(()=>sweepBursts(frames,38,[0]));
});

test('transform count limits admit unrelated components and reset at each split',
  {skip:!process.env.OSAGE_STATE_PACKET_BIN},async()=>{
    const {rustPackets,checkPacket,expected} = await import('./check-state-packets.mjs');
    const mixed = xyzState(10n);
    const values = mixed.message.value.values;
    function append(id,type=1,size=0) {
      const item = xyzState(10n).message.value.values[0];
      item.entity = BigInt(id);
      item.component.type = type;
      if (type!==1) item.component.value = new Uint8Array(size);
      values.push(item);
    }
    append(4);
    append(5,99,3);
    append(6);
    append(7,99,500);
    append(8);
    append(9);
    append(10);
    const raw = encode(mixed), limit = 256;
    const mode = '--cap=2';
    const [[row]] = rustPackets(process.env.OSAGE_STATE_PACKET_BIN,1,[limit],[raw],mode);
    const plan = checkPacket(raw,1,limit,0,row,mode);
    const ids = bytes=>fromBinary(v0.ServerMessageSchema,bytes).message.value.values.map(v=>v.entity);
    assert.deepEqual(plan.sent.map(ids),[[3n,4n,5n],[6n],[8n,9n],[10n]]);
    assert.deepEqual(ids(plan.reliable),[7n]);
    assert.throws(()=>checkPacket(raw,1,limit,0,row,'--before'),/fragment count/);
    assert.throws(()=>expected(raw,limit,false,1,0));

    append(11,99,500);
    const input = encode(mixed);
    const suffix = flag=>{
      const [[pair]] = rustPackets(process.env.OSAGE_STATE_PACKET_BIN,1,[limit],[input],flag);
      return checkPacket(input,1,limit,0,pair,flag);
    };
    const fromEnd = suffix('--suffix=2');
    assert.deepEqual(fromEnd.sent.map(ids),[[3n],[4n,5n,6n],[8n],[9n,10n]]);
    assert.deepEqual(ids(fromEnd.reliable),[7n,11n]);
    const refused = suffix('--refuse-suffix=2');
    assert.deepEqual(refused.sent.map(ids),[[4n,5n,6n],[9n,10n]]);
    assert.deepEqual(ids(refused.reliable),[7n,11n,3n,8n]);
  });

test('stale transforms from separate losses can coexist at one draw',async()=>{
  const {sweepBursts,peakSourcePackets} = await import('./check-state-packets.mjs');
  const frames = [[0,undefined],[0,19,19,19]];
  const [single] = sweepBursts(frames,20,[1]);
  assert.deepEqual(peakSourcePackets(frames,single),{frame:1,offset:0,lost:[0,19,19,19]});
  const snapshots = [[undefined]];
  assert.equal(peakSourcePackets(snapshots,sweepBursts(snapshots,1)[0]),null);
});

test('translation sweep retains delayed arrivals and separates stationary tick deficits',async()=>{
  const {translationSweep,sweepBursts} = await import('./check-state-packets.mjs');
  const pose = (tick,x)=>({tick,xyz:[x,0,0]});
  const initial = [[1n,pose(0n,0)],[2n,pose(0n,7)]];
  const packets = Array.from({length:20},()=>[]);
  packets[0] = [[1n,pose(5n,5)]];
  packets[1] = [[1n,pose(4n,4)]];
  packets[19] = [[2n,pose(30n,7)]];
  const reference = [[1n,pose(5n,5),0],[2n,pose(30n,7),19]];
  const controls = new Map([['1/0',new Map([[1n,pose(4n,4)],[2n,pose(0n,7)]])]]);
  const run = ()=>translationSweep(initial,packets,[{end:20,reference,controls}],sweepBursts([[0,19]],20,[1]));
  assert.deepEqual(run(),[{length:1,phases:19,stale:2,moved:1,movedFrames:1,maxTogether:1,
    overlapping:1,movedInOverlap:1,maxTicks:30,maxMovingTicks:1,overlapMaxTicks:30,overlapStale:2,
    overlapP95Metres:1,overlapMaxMetres:1,p95Metres:1,maxMetres:1}]);
  controls.get('1/0').set(1n,pose(4n,5));
  assert.throws(run,/diverged from SDK/);
});

test('per-entity runs use draw times, close on equal positions and stop at phase boundaries',async()=>{
  const {translationSweep,sweepBursts} = await import('./check-state-packets.mjs');
  const pose = (tick,x)=>({tick,xyz:[x,0,0]});
  const initial = [[1n,pose(0n,0)],[2n,pose(0n,0)]];
  const packets = [[[1n,pose(1n,2)],[2n,pose(1n,0)]],[[1n,pose(2n,3)]]];
  const draws = [0,7,23,34].map((time,i)=>({time,end:i<2 ? 1 : 2,controls:new Map(),
    reference:[[1n,...(i<2 ? [pose(1n,2),0] : [pose(2n,3),1])],[2n,pose(1n,0),0]]}));
  const phases = sweepBursts([[0,0],[0,0],[1,0],[1,0]],2,[1]);
  const run = ()=>translationSweep(initial,packets,draws,phases,true)[0].entities;
  const [a,b] = run();
  assert.deepEqual([a.displaced,a.runs,a.open],[4,2,1]);
  assert.deepEqual(a.recoveryMs,{p95:23,max:23});
  assert.deepEqual(a.longest,{offset:0,start:0,count:2,recovered:true});
  assert.deepEqual(a.metres,{p95:2,max:2});
  assert.equal(b.displaced,0);
  assert.equal(b.recoveryMs.max,null);
  draws[2].time = 7;
  assert.throws(run);
});

test('a change in fragment position exposes consecutive updates to the same three losses',async()=>{
  const {packetSpacing} = await import('./check-state-packets.mjs');
  const [steady,shifted] = packetSpacing([[[1n]],[[2n]],[],[[1n],[2n]],[],[],[[2n]]]);
  assert.deepEqual(steady.gaps,{3:1});
  assert.equal(steady.firstShort,null);
  assert.deepEqual(shifted.gaps,{2:1,3:1});
  assert.deepEqual(shifted.firstShort,{from:1,index:3,groups:[['2'],[],['1','2']]});
});

test('suffix packing keeps later transform slots stable when a leading group shrinks',
  {skip:!process.env.OSAGE_STATE_PACKET_BIN},async()=>{
    const {rustPackets,checkPacket,packetSpacing} = await import('./check-state-packets.mjs');
    const order = [1257n,1001n,1002n,1003n,1004n,1259n,1260n,1261n];
    const raw = [order,order.filter(id=>id!==1001n)].map((ids,index)=>{
      const state = xyzState(BigInt(index+1));
      const [value] = state.message.value.values;
      state.message.value.values = ids.map(entity=>({...value,entity}));
      return encode(state);
    });
    function groups(mode) {
      const rows = rustPackets(process.env.OSAGE_STATE_PACKET_BIN,1,[128],raw,mode);
      return rows.flatMap(([row],i)=>{
        const plan = checkPacket(raw[i],1,128,i,row,mode);
        assert.equal(plan.reliable,null);
        return plan.sent.map(bytes=>fromBinary(v0.ServerMessageSchema,bytes).message.value.values.map(v=>[v.entity]));
      });
    }
    const short = packets=>packetSpacing(packets).filter(v=>v.firstShort).map(v=>v.id);
    assert.deepEqual(short(groups('--cap=3')),['1003','1260']);
    const suffix = groups('--suffix=3');
    assert.deepEqual(short(suffix),[]);
    assert.deepEqual(suffix.map(g=>g.length),[2,3,3,1,3,3]);
    assert.deepEqual(suffix.slice(1,3),suffix.slice(4));
  });

test('each packing direction exposes different updates when one of eight transforms disappears',
  {skip:!process.env.OSAGE_STATE_PACKET_BIN},async()=>{
    const {rustPackets,checkPacket,packetSpacing} = await import('./check-state-packets.mjs');
    const order = [1257n,1001n,1002n,1003n,1004n,1259n,1260n,1261n];
    const raw = [null,...order].map((omit,i)=>{
      const state = xyzState(BigInt(1+i));
      const [value] = state.message.value.values;
      state.message.value.values = order.filter(id=>id!==omit).map(entity=>({...value,entity}));
      return encode(state);
    });
    function gaps(mode) {
      const rows = rustPackets(process.env.OSAGE_STATE_PACKET_BIN,1,[128],raw,mode);
      const groups = rows.map(([row],i)=>{
        const plan = checkPacket(raw[i],1,128,i,row,mode);
        assert.equal(plan.reliable,null);
        return plan.sent.map(bytes=>fromBinary(v0.ServerMessageSchema,bytes).message.value.values.map(v=>[v.entity]));
      });
      const short = (a,b)=>packetSpacing([...a,...b]).filter(item=>item.firstShort).length;
      return groups.slice(1).map(parts=>[short(groups[0],parts),short(parts,groups[0])]);
    }
    assert.deepEqual(gaps('--cap=3'),[[2,0],[2,0],[2,0],[1,0],[1,0],[1,0],[0,0],[0,0]]);
    assert.deepEqual(gaps('--suffix=3'),[[0,0],[0,0],[0,1],[0,1],[0,1],[0,2],[0,2],[0,2]]);
  });

test('sender retains surviving slots through every single omission and return',
  {skip:!process.env.OSAGE_STATE_PACKET_BIN},async()=>{
    const {rustPackets,checkPacket,packetSpacing} = await import('./check-state-packets.mjs');
    const order = [1257n,1001n,1002n,1003n,1004n,1259n,1260n,1261n];
    const raw = [null,...order.flatMap(id=>[id,null])].map((omit,i)=>{
      const state = xyzState(BigInt(1+i));
      const [value] = state.message.value.values;
      state.message.value.values = order.filter(id=>id!==omit).map(entity=>({...value,entity}));
      return encode(state);
    });
    const mode = '--stable=3', limits = [128,60,1];
    const rows = rustPackets(process.env.OSAGE_STATE_PACKET_BIN,1,limits,raw,mode);
    const histories = limits.map(()=>new Map()), packets = [];
    let baseline;
    rows.forEach((row,i)=>row.forEach((pair,j)=>{
      const plan = checkPacket(raw[i],1,limits[j],i,pair,mode,histories[j]);
      if (j===2) {
        assert.equal(histories[j].size,0);
        assert.deepEqual(plan.reliable,raw[i]);
      }
      if (j!==0) return;
      assert.equal(plan.sent.length,3);
      if (!i) baseline = new Map(histories[j]);
      for (const [id,slot] of histories[j]) assert.equal(slot,baseline.get(id));
      for (const {wire} of plan.datagrams) {
        const part = readState(wire,1).message.value;
        assert.equal(part.tick,BigInt(i+1));
        assert(part.values.length<=3);
        packets.push(part.values.map(v=>[v.entity]));
      }
    }));
    assert(packetSpacing(packets).every(entry=>!entry.firstShort));
  });

test('stable slots use sent packets only and are reset by a clock-only State',
  {skip:!process.env.OSAGE_STATE_PACKET_BIN},async()=>{
    const {rustPackets,checkPacket} = await import('./check-state-packets.mjs');
    const full = xyzState(2n), [value] = full.message.value.values;
    full.message.value.values = Array.from({length:8},(_,i)=>({...value,entity:BigInt(i+1)}));
    const raw = [encode(full),encode(full),encode(state(3n,false)),encode(full)];
    const mode = '--refuse-stable=3', history = new Map();
    const rows = rustPackets(process.env.OSAGE_STATE_PACKET_BIN,1,[128],raw,mode);
    const plans = rows.map(([pair],i)=>{
      const plan = checkPacket(raw[i],1,128,i,pair,mode,history);
      if (!i) assert.deepEqual([...history],[[4n,0],[5n,0],[6n,0]]);
      if (i===2) assert.equal(history.size,0);
      return plan;
    });
    assert.equal(plans[0].refused,2);
    assert.deepEqual(fromBinary(v0.ServerMessageSchema,plans[0].reliable).message.value.values.map(v=>v.entity),
      [1n,2n,3n,7n,8n]);
    assert.deepEqual(plans[3].sent.map(b=>fromBinary(v0.ServerMessageSchema,b).message.value.values.length),[3,3,2]);
  });

test('stable cuts prioritize fewer parts and tolerate forced movement and mixed overflow',
  {skip:!process.env.OSAGE_STATE_PACKET_BIN},async()=>{
    const {rustPackets,checkPacket} = await import('./check-state-packets.mjs');
    const history = new Map(), mode = '--stable=3';
    const raw = [[1,2,3,4,5,6,7,8],[1,2,4,5,7,8],[1,2,99,4,5,98,7,8]].map((ids,i)=>{
      const state = xyzState(BigInt(i+1));
      const [value] = state.message.value.values;
      state.message.value.values = ids.map(id=>({...value,entity:BigInt(id),component:id<90 ? value.component :
        {...value.component,type:99,value:new Uint8Array(200)}}));
      return encode(state);
    });
    const rows = rustPackets(process.env.OSAGE_STATE_PACKET_BIN,1,[128],raw,mode);
    const plans = rows.map(([row],i)=>checkPacket(raw[i],1,128,i,row,mode,history));
    assert.deepEqual(plans.map(p=>p.sent.length),[3,2,3]);
    const ids = bytes=>fromBinary(v0.ServerMessageSchema,bytes).message.value.values.map(v=>v.entity);
    assert.deepEqual(plans[1].sent.map(ids),[[1n,2n,4n],[5n,7n,8n]]);
    assert.deepEqual(ids(plans[2].reliable),[99n,98n]);
    assert.deepEqual([...history.keys()],[1n,2n,4n,5n,7n,8n]);
  });

test('sender CPU receipts bind ordered packet bytes, stage costs and balanced rounds',async()=>{
  const {senderDigest,checkSenderCpu} = await import('./check-state-packets.mjs');
  const raw = [encode(xyzState(1n)),encode(xyzState(2n))];
  const modes = ['--after','--cap=3','--suffix=3','--stable=3','--cached=3','--reuse=3'];
  const samples = [];
  for (let round=0;round<12;round++) {
    const order = [...modes.slice(round%6),...modes.slice(0,round%6)];
    if (round>=6) order.reverse();
    order.forEach((mode,slot)=>samples.push({mode,round,slot,
      plan_ns:1000,encode_ns:2000,total_ns:(round+1)*2000}));
  }
  const receipt = {clock:'CLOCK_THREAD_CPUTIME_ID',states:2,limit:128,samples,
    checks:modes.map(mode=>senderDigest(raw,1,mode))};
  const results = checkSenderCpu(receipt,raw,1);
  assert.deepEqual(results[3].total_us,{min:1,median:6.5,max:12});
  assert.equal(results[0].plan_us.median,.5);
  assert.throws(()=>checkSenderCpu(receipt,[...raw].reverse(),1));
  assert.throws(()=>checkSenderCpu({...receipt,samples:samples.slice(1)},raw,1));
  const invalid = patch=>({...receipt,samples:[{...samples[0],...patch},...samples.slice(1)]});
  assert.throws(()=>checkSenderCpu(invalid({mode:modes[2]}),raw,1));
  assert.throws(()=>checkSenderCpu(invalid({encode_ns:0}),raw,1));
  assert.throws(()=>checkSenderCpu(invalid({plan_ns:NaN}),raw,1));
});

test('reused datagrams match reference slots and framed fallback after local refusals',
  {skip:!process.env.OSAGE_STATE_PACKET_BIN},async()=>{
    const {rustPackets,checkPacket} = await import('./check-state-packets.mjs');
    const inputs = Array.from({length:19},(_,i)=>{
      if (i===17) return encode(state(18n,false));
      const message = xyzState(BigInt(i+1));
      const [v] = message.message.value.values;
      message.message.value.values = Array.from({length:8},(_,j)=>({...v,entity:BigInt(j+1)}));
      if (!i) for (const j of [2,6]) {
        message.message.value.values[j].component = {...v.component,type:99,value:new Uint8Array(300)};
      }
      return encode(message);
    });
    const limits = [1,64,128], mode = '--refuse-reuse=3';
    const rows = rustPackets(process.env.OSAGE_STATE_PACKET_BIN,1,limits,inputs,mode);
    assert.deepEqual(rows,rustPackets(process.env.OSAGE_STATE_PACKET_BIN,1,limits,inputs,'--refuse-stable=3'));
    const histories = limits.map(()=>new Map());
    rows.forEach((row,i)=>row.forEach((pair,j)=>{
      const plan = checkPacket(inputs[i],1,limits[j],i,pair,mode,histories[j]);
      if (!i && j===2) {
        assert.deepEqual([...histories[j]],[[4n,0],[5n,0],[6n,0]]);
        const rest = fromBinary(v0.ServerMessageSchema,plan.reliable).message.value;
        assert.deepEqual(rest.values.map(v=>v.entity),[3n,7n,1n,2n,8n]);
      }
      if (i===17) {
        assert.equal(histories[j].size,0);
        assert.deepEqual(plan.reliable,inputs[i]);
      }
    }));
  });

test('loopback delivers packed datagrams and reliable remainders in peer read order',
  {skip:!process.env.OSAGE_STATE_PACKET_BIN},async()=>{
    const {rustPackets,loopback} = await import('./check-state-packets.mjs');
    const ids = [3n,4n,5n,6n,7n,8n,9n,10n];
    const join = ids.map(entity=>msg('entityEnter',{entity,snapshotTick:1n,components:[component(1)]}));
    const updates = [2n,3n,4n].map(t=>{
      const packet = xyzState(t);
      const [v] = packet.message.value.values;
      packet.message.value.values = ids.map(entity=>({...v,entity}));
      return packet;
    });
    updates.push(state(5n,false));
    const capture = trace([...join,...updates],updates.map((_,i)=>[join.length+i+1,i+1,[]]));
    capture.start = join.length;
    const raw = updates.map(encode);
    const inputs = new Map(raw.map((bytes,i)=>[join.length+i,bytes]));
    const bin = process.env.OSAGE_STATE_PACKET_BIN, limits = [1,128];
    const rows = rustPackets(bin,1,limits,raw,'--loopback');
    const offline = rustPackets(bin,1,limits,raw,'--refuse-reuse=3');
    assert.deepEqual(rows.map(row=>row.map(pair=>pair.slice(0,2))),offline);
    const reliable = loopback(capture,inputs,rows,0,1);
    assert.equal(reliable.streamFrames,4);
    assert.equal(reliable.datagrams,0);
    const mixed = loopback(capture,inputs,rows,1,128);
    assert.equal(mixed.datagrams,8);
    assert.equal(mixed.streamFrames,1);
    assert.equal(mixed.samples,32);
    rows[0][1][2] = [-1,0];
    rows[1][1][2] = [2,1,0];
    assert.equal(loopback(capture,inputs,rows,1,128).reordered,1);
    rows[1][1][2] = [2,1,1];
    assert.throws(()=>loopback(capture,inputs,rows,1,128),/duplicated delivery/);
  });

test('eight-State loopback drains a partial final batch and validates stream boundaries and order',
  {skip:!process.env.OSAGE_STATE_PACKET_BIN},async()=>{
    const {rustPackets,windowReplay,pairedWrites} = await import('./check-state-packets.mjs');
    const updates = Array.from({length:10},(_,i)=>state(BigInt(i+2),true));
    const capture = trace([enter,...updates],[]);
    const raw = updates.map(encode);
    const inputs = new Map(raw.map((bytes,i)=>[i+1,bytes]));
    const bin = process.env.OSAGE_STATE_PACKET_BIN;
    const rows = rustPackets(bin,1,[1,128],raw,'--window');
    const control = rustPackets(bin,1,[1,128],raw,'--loopback');
    const payloads = data=>data.map(row=>row.map(pair=>pair.slice(0,2)));
    assert.deepEqual(payloads(rows),payloads(control));
    const reliable = windowReplay(capture,inputs,rows,0,1);
    assert.deepEqual([reliable.windows,reliable.streamFrames,reliable.samples],[2,10,2]);
    const mixed = windowReplay(capture,inputs,rows,1,128);
    assert.equal(mixed.datagrams,9);
    assert.equal(mixed.streamFrames,1);
    const batch = rows[7][1][3];
    batch.order = Array.from({length:8},(_,i)=>[7-i,i===7 ? -1 : 0]);
    const reversed = windowReplay(capture,inputs,rows,1,128);
    assert.equal(reversed.crossed,7);
    assert.equal(reversed.lateTicks,7);
    assert.equal(reversed.controlLateTicks,0);
    const individual = rustPackets(bin,1,[1,128],raw,'--interleaved');
    const allReliable = pairedWrites(capture,inputs,rows,individual,0,1);
    assert.equal(allReliable.batch.writes,2);
    assert.equal(allReliable.individual.writes,10);
    assert.equal(allReliable.individualVsBatch.displaced,0);
    individual[7][1][3].order = Array.from({length:8},(_,i)=>[i,i===0 ? -1 : 0]);
    const pair = pairedWrites(capture,inputs,rows,individual,1,128);
    assert.equal(pair.individual.vsOrdered.displaced,0);
    const diff = pair.individualVsBatch;
    assert.deepEqual([diff.messages,diff.displaced,diff.peak],[10,7,1]);
    const [entity] = diff.entities;
    assert.deepEqual([entity.behind,entity.maxBehind,entity.maxMetres],[7,7,7]);
    individual[7][1][3].writes = -1;
    assert.throws(()=>pairedWrites(capture,inputs,rows,individual,1,128),/invalid write count/);
    const bytes = rows.slice(0,8).reduce((n,row)=>n+row[0][1].length/2,0);
    rows[7][0][3].reads = [[1,0],[bytes-1,8]];
    const split = windowReplay(capture,inputs,rows,0,1);
    assert.equal(split.partialReads,1);
    assert(split.multiReads>=1);
    rows[7][0][3].reads[0][1] = 1;
    assert.throws(()=>windowReplay(capture,inputs,rows,0,1),/frame completion/);
    rows[7][0][3].reads[0][1] = 0;
    rows[7][0][3].order.reverse();
    assert.throws(()=>windowReplay(capture,inputs,rows,0,1),/stream out of order/);
  });

test('concurrent submission records progress for complete messages including the short last window',
  {skip:!process.env.OSAGE_STATE_PACKET_BIN},async()=>{
    const {rustPackets,pairedSubmission} = await import('./check-state-packets.mjs');
    const updates = Array.from({length:10},(_,i)=>state(BigInt(i+2),true));
    const capture = trace([enter,...updates],[]);
    const raw = updates.map(encode);
    const inputs = new Map(raw.map((bytes,i)=>[i+1,bytes]));
    const run = mode=>rustPackets(process.env.OSAGE_STATE_PACKET_BIN,1,[1,128],raw,mode);
    const direct = run('--continuous'), paced = run('--yield');
    const compare = (column,limit)=>pairedSubmission(capture,inputs,direct,paced,column,limit);
    const mixed = compare(1,128);
    for (const r of [mixed.continuous,mixed.yielding]) {
      assert.deepEqual([r.windows,r.writes,r.datagrams,r.samples],[2,1,9,2]);
      assert(r.earlyMessages<=8 && r.overlapWindows<=2);
    }
    const first = paced[7][0][3], last = paced[9][0][3];
    assert.equal(mixed.timingNs.continuous.length,2);
    assert.deepEqual(mixed.timingNs.yielding[1],paced[9][1][3].timingNs);
    first.timingNs = {first:3,submitted:2,drain:1};
    assert.throws(()=>compare(0,1),/invalid window timing/);
    first.timingNs = {first:1,submitted:2,drain:3};
    const sizes = paced.slice(0,8).map(row=>row[0][1].length/2);
    first.reads = [0,2,4,6].map(i=>[sizes[i]+sizes[i+1],2]);
    first.started = [2,2,4,4,6,6,8,8];
    last.started = [2,2];
    const reliable = compare(0,1);
    assert.deepEqual([reliable.yielding.earlyMessages,reliable.yielding.overlapWindows],[6,1]);
    assert.equal(reliable.yieldingVsContinuous.displaced,0);
    first.timingNs.first = 3;
    assert.throws(()=>compare(0,1),/early delivery after submission/);
    first.timingNs.first = 1;
    first.started[1] = 3;
    assert.throws(()=>compare(0,1),/split delivery of one read/);
    first.started[1] = 2;
    last.started[1] = 1;
    assert.throws(()=>compare(0,1),/invalid submission progress/);
    last.started = [3,3];
    assert.throws(()=>compare(0,1),/invalid submission progress/);
    first.started = [4,2,4,4,6,6,8,8];
    assert.throws(()=>compare(0,1),/invalid submission progress/);
  });

test('submission durations are paired by window before ranking signed differences',async()=>{
  const {submissionTiming} = await import('./check-state-packets.mjs');
  const times = v=>({first:v,submitted:v+1,drain:v+2});
  const a = [10,100,20,40].map(times);
  const b = [30,10,20,35].map(times);
  const {metrics} = submissionTiming(a,b);
  assert.deepEqual(metrics.first.delta,{p50:-5,p95:20,max:20});
  assert.equal(metrics.submitted.earlier,2);
  assert.equal(metrics.drain.tied,1);
  assert.equal(metrics.drain.yielding.p50,22);
  assert.throws(()=>submissionTiming(a,b.slice(1)),/unpaired windows/);
});

test('ordinary loopback keeps complete States and isolates the three-transform cap without refusal',
  {skip:!process.env.OSAGE_STATE_PACKET_BIN},async()=>{
    const {rustPackets,baselineReplay} = await import('./check-state-packets.mjs');
    const ids = [3n,4n,5n,6n,7n,8n,9n,10n];
    const join = ids.map(entity=>msg('entityEnter',{entity,snapshotTick:1n,components:[component(1)]}));
    const full = xyzState(2n);
    const [v] = full.message.value.values;
    full.message.value.values = ids.map(entity=>({...v,entity}));
    const updates = [full,state(3n,false)];
    const capture = trace([...join,...updates],[]);
    capture.start = join.length;
    const raw = updates.map(encode);
    const inputs = new Map(raw.map((bytes,i)=>[join.length+i,bytes]));
    const bin = process.env.OSAGE_STATE_PACKET_BIN;
    function run(mode,limit=1200) {
      const rows = rustPackets(bin,1,[limit],raw,mode);
      return baselineReplay(capture,inputs,rows,limit,mode);
    }
    const control = run('--unsplit'), ordinary = run('--ordinary');
    const packed = run('--packed-full'), capped = run('--packed-three');
    for (const r of [control,ordinary,packed,capped]) {
      assert.deepEqual([r.samples,r.streamFrames,r.refused,r.timingNs.length],[8,0,0,1]);
    }
    assert.equal(control.bytes,raw[0].length+raw[1].length);
    assert.equal(ordinary.bytes,control.bytes);
    assert(packed.bytes<ordinary.bytes && packed.bytes<capped.bytes);
    assert.deepEqual([ordinary.datagrams,packed.datagrams,capped.datagrams],[2,2,4]);
    assert.deepEqual([ordinary.splitStates,packed.splitStates,capped.splitStates],[0,0,1]);
    const split = run('--ordinary',128);
    assert.equal(split.splitStates,1);
    assert.equal(split.streamFrames,0);
    for (const mode of ['--ordinary','--packed-after']) {
      const oversized = run(mode,16);
      assert.deepEqual([oversized.oversized,oversized.streamFrames,oversized.refused],[8,1,0]);
    }
    const rows = rustPackets(bin,1,[1200],raw,'--ordinary');
    rows[0][0][0][0] = encodeState(raw[0],1).toString('hex');
    assert.throws(()=>baselineReplay(capture,inputs,rows,1200,'--ordinary'),/wrong State boundary/);
  });

// Replay observed payloads, with deterministic loss after transport receipt.
// Each update changes every pose. Missing tick and pose sets must coincide.
function denseLoss(capture,join,updates,rows,groups) {
  const packets = rows.map(([[parts]])=>parts.map(hex=>readState(Buffer.from(hex,'hex'),capture.transform)));
  const clean = replica(capture,false);
  join.forEach(m=>clean.apply(m));
  const controls = [null,...updates].map(update=>{
    if (update) clean.apply(update);
    return {poses:clean.poses(),ticks:new Map(clean.ticks)};
  });
  const ids = join.map(m=>m.message.value.entity);
  function check(peer,index,missing) {
    const poses = peer.poses();
    assert.equal(poses.size,ids.length);
    assert.equal(peer.ticks.size,ids.length);
    for (const id of ids) {
      const expected = controls[index+1-Number(missing.has(id))];
      assert.equal(peer.ticks.get(id),expected.ticks.get(id));
      assert.equal(poses.get(String(id)),expected.poses.get(String(id)));
    }
  }
  assert.deepEqual(packets.map(parts=>parts.map(m=>m.message.value.values.length)),groups);
  const partial = [];
  for (let i=0;i+1<packets.length;i++) {
    const counts = groups[i];
    let offset = 0;
    for (const [part,lost] of packets[i].entries()) {
      const missing = new Set(ids.slice(offset,offset+counts[part]));
      offset += counts[part];
      assert.deepEqual(lost.message.value.values.map(v=>v.entity),[...missing]);
      const next = packets[i+1];
      // Also omit the packet permanently. In the delayed cases, insert it
      // before, between and after the parts of the next complete update.
      for (let insert=-1;insert<=next.length;insert++) {
        const peer = replica(capture,false);
        join.forEach(m=>peer.apply(m));
        if (i) peer.apply(updates[i-1]);
        packets[i].forEach((m,k)=>{if (k!==part) peer.apply(m);});
        check(peer,i,missing);
        const pending = new Set(ids);
        for (let j=0;j<=next.length;j++) {
          if (j===insert) {
            const accepted = new Set();
            peer.apply(lost,undefined,accepted);
            assert.deepEqual(accepted,new Set([...missing].filter(id=>pending.has(id))));
            if (accepted.size && accepted.size<missing.size) partial.push([missing.size,accepted.size]);
            check(peer,i+1,pending);
          }
          if (j<next.length) {
            peer.apply(next[j]);
            for (const v of next[j].message.value.values) pending.delete(v.entity);
          }
        }
        check(peer,i+1,new Set());
      }
    }
    assert.equal(offset,ids.length);
  }
  return partial;
}

function denseFixture(count,{turn=-1,length=turn<0 ? 9 : 3,reverse=false}={}) {
  const ids = Array.from({length:count},(_,i)=>BigInt(1000+i));
  const join = ids.map(entity=>msg('entityEnter',{entity,snapshotTick:1n,components:[component(1)]}));
  const updates = Array.from({length},(_,i)=>{
    const tick = BigInt(i+2);
    const values = ids.map((entity,j)=>{
      const rotation = i===turn ? {y:0.6,w:0.8} : {w:1};
      const item = xyzState(tick,{x:j+1,y:i+1,z:3},rotation).message.value.values[0];
      return {...item,entity};
    });
    if (reverse && i===turn) values.reverse();
    return msg('state',{tick,values});
  });
  const capture = trace([...join,...updates],[]);
  capture.start = count;
  const raw = updates.map(encode);
  assert(raw.every(bytes=>bytes.length>1200));
  const inputs = new Map(raw.map((bytes,i)=>[count+i,bytes]));
  return {join,updates,capture,inputs,raw};
}

test('1200-byte dense loopback recovers from each lost or delayed part at 32 and 64 entities',
  {skip:!process.env.OSAGE_STATE_PACKET_BIN},async()=>{
    const {rustPackets,baselineReplay} = await import('./check-state-packets.mjs');
    for (const count of [32,64]) {
      const {join,updates,capture,inputs,raw} = denseFixture(count);
      for (const mode of ['--ordinary','--packed-full','--packed-after']) {
        const rows = rustPackets(process.env.OSAGE_STATE_PACKET_BIN,1,[1200],raw,mode);
        const stats = baselineReplay(capture,inputs,rows,1200,mode);
        assert.deepEqual([stats.samples,stats.windows,stats.streamFrames,stats.refused],[count*2,2,0,0]);
        const sizes = rows.map(([[parts]])=>parts.map(hex=>hex.length/2));
        const ordinary = count===32 ? [1149,525] : [1149,1149,1045];
        const compact = count===32 ? [774] : [1182,366];
        const after = count===32 ? [534,246] : [534,534,486];
        const expected = {'--ordinary':ordinary,'--packed-full':compact,'--packed-after':after}[mode];
        assert.deepEqual(sizes,updates.map(()=>expected));
        assert.equal(stats.splitStates,expected.length>1 ? updates.length : 0);
        const plainCounts = count===32 ? [22,10] : [22,22,20];
        const packedCounts = count===32 ? [32] : [49,15];
        const groups = updates.map(()=>mode==='--packed-full' ? packedCounts : plainCounts);
        assert.deepEqual(denseLoss(capture,join,updates,rows,groups),[]);
      }
    }
  });

test('1200-byte delayed packets accept only pending entities across changing cuts',
  {skip:!process.env.OSAGE_STATE_PACKET_BIN},async()=>{
    const {rustPackets,baselineReplay} = await import('./check-state-packets.mjs');
    const {join,updates,capture,inputs,raw} = denseFixture(64,{turn:1});
    for (const mode of ['--ordinary','--packed-full','--packed-after']) {
      const rows = rustPackets(process.env.OSAGE_STATE_PACKET_BIN,1,[1200],raw,mode);
      const stats = baselineReplay(capture,inputs,rows,1200,mode);
      assert.equal(stats.samples,64);
      assert.equal(stats.streamFrames,0);
      // The compact sender preserves the new boundary on the third State
      // because the transform-slot policy can keep both parts unchanged.
      const packed = mode==='--packed-full';
      const groups = packed ? [[49,15],[37,27],[37,27]] :
        [[22,22,20],[20,20,20,4],[22,22,20]];
      const partial = denseLoss(capture,join,updates,rows,groups);
      assert.deepEqual(partial,packed ? [[49,12]] :
        [[22,2],[22,4],[20,4],[20,18],[20,16]]);
    }
  });

// Enumerate every adjacent pair with a following intact State. Compare each
// receiver tick and pose with the last unsplit snapshot delivered for that ID.
function densePairs({capture,join,updates},rows,packetSpacing,reorder=false) {
  const clean = replica(capture,false);
  join.forEach(m=>clean.apply(m));
  const controls = [clean.poses()];
  const groups = rows.map(([[parts]],i)=>{
    clean.apply(updates[i]);
    controls.push(clean.poses());
    const packets = parts.map(hex=>readState(Buffer.from(hex,'hex'),capture.transform));
    const ids = packets.flatMap(m=>m.message.value.values.map(v=>v.entity));
    assert.deepEqual(ids,updates[i].message.value.values.map(v=>v.entity));
    return packets.map((packet,index)=>({i,index,packet,ids:packet.message.value.values.map(v=>v.entity)}));
  });
  // Try a causal schedule with no lookahead. Move the least overlapping
  // packet to the front, keeping sender order on ties and for the rest.
  if (reorder) {
    for (let i=1;i<groups.length;i++) {
      const tail = new Set(groups[i-1].at(-1).ids);
      const scores = groups[i].map(part=>part.ids.filter(id=>tail.has(id)).length);
      const first = scores.indexOf(Math.min(...scores));
      groups[i].unshift(...groups[i].splice(first,1));
    }
  }
  if (reorder) {
    const submitted = rows.flatMap(([row])=>row[3]?.submissionOrder??[]);
    assert.deepEqual(submitted,groups.map(parts=>parts.map(p=>p.index)));
  }
  const eligible = groups.slice(0,-1).flat();
  const spacing = packetSpacing(eligible.map(({ids})=>ids.map(id=>[id])));
  const repeated = new Map(spacing.map(({id})=>[id,0]));
  const inside = [], across = [];
  for (let k=1;k<eligible.length;k++) {
    const a = eligible[k-1], b = eligible[k];
    const peer = replica(capture,false);
    join.forEach(m=>peer.apply(m));
    if (a.i) peer.apply(updates[a.i-1]);
    const ages = new Map(join.map(m=>[m.message.value.entity,0]));
    const counts = [];
    for (let i=a.i;i<=b.i+1;i++) {
      const missing = new Set();
      for (const part of groups[i]) {
        if (part===a || part===b) part.ids.forEach(id=>missing.add(id));
        else peer.apply(part.packet);
      }
      const poses = peer.poses();
      let stale = 0, twice = 0;
      for (const [id,previous] of ages) {
        const age = missing.has(id) ? previous+1 : 0;
        ages.set(id,age);
        const lag = Number(updates[i].message.value.tick-peer.ticks.get(id));
        assert.equal(lag,age);
        assert.equal(poses.get(String(id)),controls[i+1-age].get(String(id)));
        if (lag>0) stale++;
        if (lag===2) {
          twice++;
          repeated.set(String(id),repeated.get(String(id))+1);
        }
      }
      if (i===b.i+1) assert.equal(stale,0,'incomplete recovery');
      else counts.push([stale,twice]);
    }
    if (a.i===b.i) inside.push(counts[0][0]);
    else across.push([counts[0][0],...counts[1]]);
  }
  for (const {id,gaps} of spacing) assert.equal(repeated.get(id),gaps[1]??0);
  return {inside,across};
}

// Within one State, list stale counts by starting part. Across States,
// each triple counts stale IDs after each loss and IDs two ticks behind.
const pairExpectations = {
  ordinary32: {
    inside:[32,32,32],
    steady:[[10,20,0],[12,22,2]],
    turned:[[10,20,10],[12,22,12]],
    scheduled:[[10,12,0],[20,22,10]]
  },
  compact32: {
    inside:[],
    steady:[[32,32,32],[32,32,32]],
    turned:[[32,32,32],[32,32,32]],
    scheduled:[[32,32,32],[32,32,32]]
  },
  ordinary64: {
    inside:[44,42,40,40,24,44,42],
    steady:[[20,20,0],[4,22,0]],
    turned:[[20,20,20],[4,22,4]],
    scheduled:[[20,20,0],[4,22,0]]
  },
  compact64: {
    inside:[64,64,64],
    steady:[[15,37,0],[27,37,0]],
    turned:[[15,37,15],[27,49,27]],
    scheduled:[[15,27,0],[37,15,15]]
  }
};

test('1200-byte consecutive datagram losses recover across changing State boundaries',
  {skip:!process.env.OSAGE_STATE_PACKET_BIN},async()=>{
    const {rustPackets,baselineReplay,packetSpacing} = await import('./check-state-packets.mjs');
    for (const count of [32,64]) for (const reverse of [false,true]) {
      const fixture = denseFixture(count,{turn:1,length:4,reverse});
      for (const mode of ['--ordinary','--packed-after','--packed-full']) {
        const rows = rustPackets(process.env.OSAGE_STATE_PACKET_BIN,1,[1200],fixture.raw,mode);
        const stats = baselineReplay(fixture.capture,fixture.inputs,rows,1200,mode);
        assert.equal(stats.streamFrames,0);
        const key = (mode==='--packed-full' ? 'compact' : 'ordinary')+count;
        const {inside,steady,turned,scheduled} = pairExpectations[key];
        assert.deepEqual(densePairs(fixture,rows,packetSpacing),{inside,across:reverse ? turned : steady});
        const trial = rustPackets(process.env.OSAGE_STATE_PACKET_BIN,1,[1200],fixture.raw,mode+'-overlap');
        const payloads = data=>data.map(([row])=>row.slice(0,2));
        assert.deepEqual(payloads(trial),payloads(rows));
        baselineReplay(fixture.capture,fixture.inputs,trial,1200,mode);
        assert.deepEqual(densePairs(fixture,trial,packetSpacing,true),{inside,across:reverse ? scheduled : steady});
      }
    }
  });

test('1200-byte overlap scheduling remembers the final part across a window drain',
  {skip:!process.env.OSAGE_STATE_PACKET_BIN},async()=>{
    const {rustPackets,baselineReplay,orderingExposure} = await import('./check-state-packets.mjs');
    const {capture,inputs,raw} = denseFixture(32,{turn:8,length:9,reverse:true});
    const rows = rustPackets(process.env.OSAGE_STATE_PACKET_BIN,1,[1200],raw,'--ordinary-overlap');
    const stats = baselineReplay(capture,inputs,rows,1200,'--ordinary');
    assert.equal(stats.samples,64);
    assert.deepEqual(rows[7][0][3].submissionOrder,Array.from({length:8},()=>[0,1]));
    assert.deepEqual(rows[8][0][3].submissionOrder,[[1,0]]);
    const ordinary = rustPackets(process.env.OSAGE_STATE_PACKET_BIN,1,[1200],raw,'--ordinary');
    const result = orderingExposure(1,ordinary,rows,0);
    assert.deepEqual([result.single,result.eligible,result.changed],[0,8,1]);
    assert.deepEqual([result.original[0].pairs,result.scheduled[0].pairs],[10,0]);
    rows[8][0][3].submissionOrder = [[0,1]];
    assert.throws(()=>orderingExposure(1,ordinary,rows,0),/incorrect overlap schedule/);
  });

test('burst exposure counts complete starts and distinguishes two losses from three',async()=>{
  const {burstExposure} = await import('./check-state-packets.mjs');
  const packets = [[1n,2n],[1n],[1n,2n],[3n]];
  assert.deepEqual(burstExposure(packets,2),{length:2,runs:3,exposed:2,pairs:2,peak:1,triples:0});
  assert.deepEqual(burstExposure(packets,3),{length:3,runs:2,exposed:2,pairs:4,peak:2,triples:1});
  assert.deepEqual(burstExposure(packets.slice(0,2),3),
    {length:3,runs:0,exposed:0,pairs:0,peak:0,triples:0});
  assert.throws(()=>burstExposure(packets,1));
});

test('sender comparison pairs every loss phase and distinguishes equal aggregate peaks',async()=>{
  const {compareOrderingPhases,sweepBursts} = await import('./check-state-packets.mjs');
  const capture = frames=>{
    const sent = 38, sweep = sweepBursts(frames,sent,[2]);
    const stale = sweep[0].offsets.reduce((sum,row)=>sum+row.stale,0);
    return {sent,sweep,translation:[{length:2,phases:38,stale}]};
  };
  const a = capture([[0,1],[4,5]]), b = capture([[1,2],[5,6]]);
  const result = compareOrderingPhases(a,b,2);
  assert.deepEqual(result.increased,[1,2,5,6]);
  assert.deepEqual(result.decreased,[0,3,4,37]);
  assert.equal(result.period,38);
  assert.notEqual(result.phases_sha256,compareOrderingPhases(b,a,2).phases_sha256);
  const offsets = b.sweep[0].offsets;
  offsets[1].offset = 0;
  assert.throws(()=>compareOrderingPhases(a,b,2),/loss phase/);
  offsets[1].offset = 1;
  offsets[0].dropped++;
  offsets[4].dropped--;
  assert.throws(()=>compareOrderingPhases(a,b,2),/loss schedules/);
  offsets.pop();
  assert.throws(()=>compareOrderingPhases(a,b,2));
});

test('recorded sender comparison rejects mismatched captures and changed phase evidence',
  {skip:!process.env.OSAGE_ORDERING_42 && !process.env.OSAGE_ORDERING_43},async()=>{
    const {checkOrderingRegression} = await import('./check-state-packets.mjs');
    const {readFile} = await import('node:fs/promises');
    const {join} = await import('node:path');
    const pairs = [];
    for (const cell of [process.env.OSAGE_ORDERING_42,process.env.OSAGE_ORDERING_43]) {
      assert(cell,'provide both recorded ordering directories');
      const read = async name=>JSON.parse(await readFile(join(cell,'packet-'+name+'.json'),'utf8'));
      pairs.push([await read('ordering'),await read('ordering-draws')]);
    }
    const result = checkOrderingRegression(pairs);
    assert.equal(result.configurations.length,12);
    for (const row of result.configurations) {
      assert.deepEqual([row.states,row.windows,row.samples],[4469,560,4480]);
      assert.equal(row.changed,row.limit===224 && row.mode==='--packed-full' ? 150 : 0);
    }
    const bursts = result.captures.flatMap(r=>r.bursts);
    assert.equal(bursts.reduce((n,r)=>n+r.period,0),190);
    assert.deepEqual(bursts.map(r=>r.increased),[[3,10,16,30],[48],[3,8,20,22,24,31],[28]]);
    assert.deepEqual(bursts.flatMap(r=>r.decreased),[]);
    assert.throws(()=>checkOrderingRegression([pairs[0],pairs[0]]),/different ordering capture/);
    const reject = (change,pattern)=>{
      const copy = structuredClone(pairs);
      change(...copy[1]);
      assert.throws(()=>checkOrderingRegression(copy),pattern);
    };
    reject((_,draws)=>draws.binary_sha256='0'.repeat(64),/sender binaries/);
    reject(packets=>packets.inputs_sha256['server.log']='0'.repeat(64),/ordering inputs/);
    reject(packets=>packets.results[0].original[0].pairs++,/repeated exposures/);
    reject((_,draws)=>draws.results.exposure.changed--,/packet boundaries/);
    reject((_,draws)=>draws.results.scheduled.translation[1].moved++,/recorded loss comparison/);
    reject((_,draws)=>draws.results.original.sweep.push(draws.results.original.sweep[1]),/one loss sweep/);
    reject((_,draws)=>{
      const {offsets} = draws.results.scheduled.sweep[1];
      offsets[0].stale++;
      offsets[1].stale--;
    },/recorded loss comparison/);
  });
