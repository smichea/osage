// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// node check-walk-feedback.mjs RUNS after both *-feedback.json reductions.
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {WalkPrediction} from './prediction.js';

const root=process.argv[2];
const read=async (...path)=>JSON.parse(await readFile(join(root,...path)));
const input=s=>({forward:s.forward,right:s.right,heading:s.heading,run:s.run});

// Both senders inherit the same successful offer at the first changed
// prefix. Keep their sessions alive so later calls exercise repeat pressure.
function sender(p,initialEnd) {
  let packet;
  const session={sendWalk(actor,n,steps) {
    assert.equal(actor,p.entity);
    assert(steps.length>0 && steps.length<=24);
    packet=[Number(n),steps.length];
  }};
  p.offeredSession=session;
  p.offeredEnd=BigInt(initialEnd);
  return call=>{
    packet=undefined;
    session.datagramDesiredSize=call.desiredSize;
    p.send(session);
    return packet;
  };
}

// Only replay numbered inputs. The geometry is held fixed to isolate history
// trimming, saturation and the production sender's choice of prefix.
function replay(trace,first,projection,cut,clock) {
  const events=[...trace.steps,...trace.acks].sort((a,b)=>a.window.ordinal-b.window.ordinal);
  const start=trace.steps.find(s=>Number(s.seq)===first);
  assert(start && start.forward===1 && !start.window.draining);
  const pose={x:0,y:0,z:0,applied:BigInt(start.window.applied)};
  const walker={reset(){},move(){return {x:0,y:0,z:0};}};
  const make=()=>{
    const p=new WalkPrediction(walker,BigInt(start.actor),pose,
      {deferRepeats:true,resumeAt:start.window.resumeAt,confirmedIdle:start.window.confirmedIdle});
    for(const s of trace.steps) {
      if(BigInt(s.seq)>pose.applied && Number(s.seq)<first) p.step(input(s));
    }
    assert.equal(p.applied+BigInt(p.pending.length),BigInt(first-1));
    return p;
  };
  const actual=make(), shifted=make();
  const updates=new Map();
  for(const row of projection.feedback) {
    if(!row.candidate) continue;
    const ordinal=row.candidate.ordinal;
    updates.set(ordinal,Math.max(updates.get(ordinal)??0,row.seq));
  }
  const {first_prefix:prefix,first_drain_difference:change}=projection.window;
  assert(prefix && !prefix.tied);
  const calls=trace.sendCalls.filter(c=>c.cycle>=prefix.cycle);
  assert(calls[0].cycle===prefix.cycle && calls[0].atUnixMs===prefix.at_ms);
  const writes=new Map();
  for(const w of trace.walkWrites) {
    if(!(w.predictor?.cycle>=prefix.cycle)) continue;
    assert.equal(w.actor,start.actor);
    assert.equal(w.predictor.session,start.session);
    assert.equal(w.predictor.generation,start.generation);
    assert.equal(w.lane,'wt-datagram');
    assert(!writes.has(w.predictor.cycle));
    writes.set(w.predictor.cycle,w);
  }
  const send=sender(actual,calls[0].offeredEnd), project=sender(shifted,calls[0].offeredEnd);
  const coverage={before:0,shortened:0,pressure:0,uncertain:0,firstChangedEnd:null};
  let packets, index=0;
  const offers=[];
  function compare(call) {
    assert(call.deferRepeats);
    assert.equal(actual.applied,BigInt(call.applied));
    assert.equal(actual.pending.length,call.pending);
    assert.equal(actual.offeredEnd,BigInt(call.offeredEnd));
    const write=writes.get(call.cycle);
    const old=send(call), updated=project(call);
    assert.deepEqual(old,write && [Number(write.first),write.count]);
    if(write) {
      assert.equal(Number(write.last),old[0]+old[1]-1);
      assert(call.atUnixMs<=write.atUnixMs && write.atUnixMs<=call.doneUnixMs);
    }
    if(!packets) {
      assert.equal(old[0],prefix.first);
      assert.equal(updated[0],prefix.projected_first);
      packets=[old,updated];
    }
    const endpoint=packet=>packet && packet[0]+packet[1]-1;
    const at=write?.atUnixMs??call.atUnixMs;
    offers.push({cycle:call.cycle,at,old,updated});
    if(!coverage.firstChangedEnd && endpoint(old)!==endpoint(updated)) {
      coverage.firstChangedEnd={cycle:call.cycle,old,updated,
        fromCutMs:clock.map(offset=>at+offset-cut)};
    } else if(at+clock[1]<cut) {
      assert(write && updated,'missing pre-cut write');
      assert.equal(updated[0],Number(shifted.applied)+1);
      assert(old[0]<=updated[0] && updated[0]<=old[1]+old[0]-1);
      assert.deepEqual(actual.pending.slice(updated[0]-old[0],old[1]),shifted.pending.slice(0,updated[1]));
      coverage.before++;
      if(call.desiredSize<=0) coverage.pressure++;
      if(updated[0]>old[0]) coverage.shortened++;
    } else if(at+clock[0]<=cut) coverage.uncertain++;
  }
  for(const e of events.slice(start.window.ordinal-1)) {
    assert.equal(e.actor,start.actor);
    assert.equal(e.session,start.session);
    assert.equal(e.generation,start.generation);
    const ordinal=e.window.ordinal;
    if(e.headSeq!==undefined) {
      actual.reconcile({...pose,applied:BigInt(e.seq)});
      shifted.reconcile({...pose,applied:BigInt(Math.max(Number(e.seq),updates.get(ordinal)??0))});
    } else {
      actual.step(input(e));
      shifted.step(input(e));
    }
    assert.equal(actual.applied,BigInt(e.window.applied));
    assert.equal(actual.pending.length,e.window.pending);
    assert.equal(actual.draining,e.window.draining);
    assert.equal(shifted.applied+BigInt(shifted.pending.length),actual.applied+BigInt(actual.pending.length));
    const call=calls[index];
    if(e.headSeq===undefined && !actual.draining &&
       Number(e.seq)===Number(call.applied)+call.pending) {
      assert(e.doneUnixMs<=call.atUnixMs && call.doneUnixMs<=events[ordinal].atUnixMs);
      compare(call);
      index++;
    }
    if(actual.draining || shifted.draining) {
      assert(packets);
      assert.equal(actual.pending.length,48);
      assert.equal(shifted.draining,change===null);
      if(change) {
        assert.equal(change.ordinal,ordinal);
        assert.equal(change.projected_pending,shifted.pending.length);
      }
      const pending=[actual.pending.length,shifted.pending.length];
      // Exercise one further held input while acknowledgements are absent.
      // Neither arm may sample beyond the 48-command bound.
      assert.equal(e.forward,1);
      const next=trace.sendCalls.filter(c=>c.atUnixMs>=e.doneUnixMs).slice(0,2);
      assert.equal(next.length,2);
      assert(next.every(c=>c.pending===48 && BigInt(c.applied)===actual.applied));
      const after=trace.acks.find(a=>a.window.ordinal>ordinal && a.accepted);
      assert(after && after.atUnixMs>next[1].atUnixMs);
      for(const p of [actual,shifted]) {
        p.step(input(e));
        assert.equal(p.pending.length,48);
        assert(p.draining);
      }
      const extra=Number(shifted.applied-actual.applied);
      assert.equal(extra,change?1:0);
      assert(calls[index].atUnixMs+clock[0]>cut,'unverified sends before cut');
      const result={packets,pending,ordinal,extra,coverage};
      if(!process.argv.includes('--refill')) return result;
      // The extra command is behind 47 pending commands and cannot change
      // the first 24 on the saturating call. Keep received ACKs fixed from
      // here until the recorded sender can sample a new movement again.
      const head=Number(e.seq);
      let release;
      for(const ack of trace.acks) {
        if(ack.window.ordinal<=ordinal) continue;
        while(index<calls.length && calls[index].doneUnixMs<=ack.atUnixMs &&
              BigInt(calls[index].applied)===actual.applied) compare(calls[index++]);
        assert(index===calls.length || calls[index].atUnixMs>=ack.doneUnixMs);
        for(const p of [actual,shifted]) p.reconcile({...pose,applied:BigInt(ack.seq)});
        assert.equal(actual.applied,BigInt(ack.window.applied));
        assert.equal(actual.pending.length,ack.window.pending);
        assert.equal(actual.draining,ack.window.draining);
        if(!actual.draining) {
          release=ack.doneUnixMs;
          break;
        }
      }
      assert(release && actual.applied===BigInt(head));
      assert.equal(shifted.pending.length,extra);
      assert.equal(shifted.draining,extra===1);
      return {...result,head,release,offers};

    }
  }
  assert.fail('missing saturation');
}

// Hold numbered inputs and callback delivery fixed through the first
// restored receipt. Only compare offers, never transfer their delivery.
function creditFeedback(trace,trial) {
  const {gateway_early:early,gateway_late:late,clock_ms:clock,cut_ms:cut}=trial.credit_service;
  assert.deepEqual(early,late);
  assert.equal(early.revision_changes.length,0);
  const changes=new Map(early.pose_changes.map(c=>[c.tick,c]));
  const first=trial.return_start.seq;
  const start=trace.steps.find(s=>Number(s.seq)===first);
  const events=[...trace.steps,...trace.acks].sort((a,b)=>a.window.ordinal-b.window.ordinal);
  const calls=trace.sendCalls.filter(c=>Number(c.applied)+c.pending>=first);
  const writes=new Map();
  for(const w of trace.walkWrites) {
    if(!w.predictor)continue;
    assert(!writes.has(w.predictor.cycle));
    writes.set(w.predictor.cycle,w);
  }
  const applied=e=>{
    const change=changes.get(Number(e.packet?.tick));
    if(!change)return BigInt(e.seq);
    assert.deepEqual(change.original,[Number(e.seq),Number(e.admittedThrough)]);
    return BigInt(change.projected[0]);
  };
  // Carry the cumulative ACK across the warmup while keeping the observed
  // neutral commands. A stale pose cannot move the cursor backwards.
  let initial=BigInt(trace.acks[0].previousApplied);
  for(const ack of trace.acks) {
    if(ack.window.ordinal>=start.window.ordinal)break;
    const n=applied(ack);
    assert(n<=BigInt(ack.headSeq));
    if(n>initial)initial=n;
  }
  const pose={x:0,y:0,z:0};
  function make(n) {
    const walker={reset(){},move(){return {...pose};}};
    const p=new WalkPrediction(walker,BigInt(start.actor),{...pose,applied:n},
      {deferRepeats:true,resumeAt:0,confirmedIdle:true});
    for(const s of trace.steps)if(BigInt(s.seq)>n && Number(s.seq)<first)p.step(input(s));
    assert.equal(p.applied+BigInt(p.pending.length),BigInt(first-1));
    return p;
  }
  const actual=make(BigInt(start.window.applied)), projected=make(initial);
  assert(Number(calls[0].offeredEnd)<first && actual.pending.length<24 && projected.pending.length<24);
  const send=sender(actual,calls[0].offeredEnd), project=sender(projected,calls[0].offeredEnd);
  const result={calls:0,shorter:0,longer:0,beforeCut:0,shorterBeforeCut:0,initialAdvance:Number(initial-actual.applied)};
  const offers=[];
  function compare(call) {
    assert(call.deferRepeats && BigInt(call.applied)===actual.applied && call.pending===actual.pending.length);
    assert.equal(actual.offeredEnd,BigInt(call.offeredEnd));
    const old=send(call), updated=project(call), w=writes.get(call.cycle);
    assert.deepEqual(old,w && [Number(w.first),w.count]);
    if(w)assert(w.actor===start.actor && w.lane==='wt-datagram' && call.atUnixMs<=w.atUnixMs && w.atUnixMs<=call.doneUnixMs);
    result.calls++;
    if(!old && !updated)return;
    const at=w?.atUnixMs??call.atUnixMs;
    offers.push({cycle:call.cycle,at,old,updated});
    const fromCutMs=clock.map(offset=>at+offset-cut);
    if(!old || !updated || old[0]+old[1]!==updated[0]+updated[1]) {
      result.firstChange??={cycle:call.cycle,old,updated,fromCutMs};
      return;
    }
    const common=Math.max(old[0],updated[0]);
    assert.deepEqual(actual.pending.slice(common-old[0],old[1]),projected.pending.slice(common-updated[0],updated[1]));
    if(fromCutMs[1]<0){
      result.beforeCut++;
      if(updated[0]>old[0])result.shorterBeforeCut++;
    }
    if(updated[0]>old[0])result.shorter++;
    if(updated[0]<old[0])result.longer++;
  }
  for(const e of events.slice(start.window.ordinal-1)) {
    assert(e.actor===start.actor && e.session===start.session && e.generation===start.generation && e.realm===start.realm);
    const ack=e.headSeq!==undefined;
    if(ack) {
      actual.reconcile({...pose,applied:BigInt(e.seq)});
      projected.reconcile({...pose,applied:applied(e)});
    }else{
      assert.equal(e.forward,1);
      for(const p of [actual,projected])p.step(input(e));
    }
    assert.equal(actual.applied,BigInt(e.window.applied));
    assert.equal(actual.pending.length,e.window.pending);
    assert.equal(actual.draining,e.window.draining);
    assert.equal(projected.applied+BigInt(projected.pending.length),actual.applied+BigInt(actual.pending.length));
    const call=calls[result.calls];
    if(actual.draining || projected.draining) {
      assert(actual.draining && !ack && result.firstChange);
      const schedule=trial.credit_service.authority.find(c=>!c.delay_ms && c.first_index===1);
      const index=schedule.packets.findIndex(([t])=>
        (schedule.origin_us+t/60)/1000>=cut+result.firstChange.fromCutMs[0]);
      assert(index>0);
      const lateSchedule=trial.credit_service.authority.find(c=>!c.delay_ms && c.first_index===2);
      assert.deepEqual(schedule.packets[index],lateSchedule.packets[index]);
      const [when,firstSeq,last,depth]=schedule.packets[index];
      assert.equal(depth,0);
      const next=Math.max(schedule.tail,...schedule.packets.slice(0,index).map(p=>p[2]))+1;
      const gateway=(schedule.origin_us+when/60)/1000;
      assert(gateway>cut+result.firstChange.fromCutMs[1]);
      assert.equal(last,trial.refill_writer.gateway_last);
      assert(firstSeq<=next && next<=last);
      // A held key can fill the shifted window before the next ACK. These
      // extra commands are outside every compared prefix until refill.
      const extra=48-projected.pending.length;
      const after=trace.acks.filter(a=>a.window.ordinal>e.window.ordinal);
      assert(calls[result.calls+extra].doneUnixMs<after[0].atUnixMs);
      for(let i=0;i<extra;i++)projected.step(input(e));
      assert(projected.draining);
      for(const a of after) {
        while(result.calls<calls.length && calls[result.calls].doneUnixMs<=a.atUnixMs &&
              BigInt(calls[result.calls].applied)===actual.applied &&
              calls[result.calls].atUnixMs+clock[0]<=gateway)compare(calls[result.calls]);
        if(calls[result.calls].atUnixMs+clock[0]>gateway)break;
        assert(calls[result.calls].atUnixMs>=a.doneUnixMs);
        actual.reconcile({...pose,applied:BigInt(a.seq)});
        projected.reconcile({...pose,applied:applied(a)});
        assert(actual.draining && projected.draining);
      }
      assert(calls[result.calls].atUnixMs+clock[0]>gateway);
      const endpoint=packet=>packet && packet[0]+packet[1]-1;
      const possible=offers.filter(o=>o.at+clock[0]<=gateway);
      assert(possible.every(o=>!o.updated || endpoint(o.updated)<=Number(e.seq)));
      const candidates=possible.filter(o=>endpoint(o.old)===last);
      assert.equal(candidates.length,trial.refill_writer.endpoint_offers);
      assert(candidates.every(o=>o.old[0]===firstSeq));
      const retained=candidates.filter(o=>o.updated && o.old[0]===o.updated[0] && endpoint(o.updated)===last);
      const shortened=candidates.filter(o=>endpoint(o.updated)===last && o.updated[0]>o.old[0]);
      const covering=candidates.filter(o=>o.updated && o.updated[0]<=next && next<=endpoint(o.updated));
      return {...result,extra,firstSeq,last,next,candidates:candidates.length,retained:retained.length,
        shortened:shortened.length,covering:covering.length,
        projectedEnds:[...new Set(candidates.map(o=>endpoint(o.updated)??null))]};
    }
    if(ack || Number(e.seq)!==Number(call.applied)+call.pending)continue;
    assert(e.doneUnixMs<=call.atUnixMs && call.doneUnixMs<=events[e.window.ordinal].atUnixMs);
    compare(call);
  }
  assert.fail('missing credit replay stop');
}

const results=[];
if(process.argv.includes('--credit')) {
  for(const base of ['', 'guard']) {
    const report=await read(base,'credit.json');
    for(const turn of base?['settled']:['now','settled'])for(const arm of ['wake','frame']) {
      const trial=(base?report:report[turn])[arm];
      const bytes=await readFile(join(root,base,'frame-'+turn,'frame-'+arm,'network-trace.json'));
      assert.equal(createHash('sha256').update(bytes).digest('hex'),trial.credit_service.trace_sha256);
      results.push({turn,arm,guard:Boolean(base),...creditFeedback(JSON.parse(bytes),trial)});
    }
  }
} else for(const matrix of ['frame','partial']) {
  const report=await read(matrix+'-feedback.json');
  for(const turn of ['now','settled']) {
    for(const arm of [matrix==='frame'?'wake':'partial','frame']) {
      const trial=report[turn][arm], spacing=trial.travel.half_meter.spacing;
      assert.deepEqual(spacing.certain_idle_20,spacing.possible_idle_20);
      const folder=[matrix+'-'+turn,matrix+'-'+arm];
      const trace=await read(...folder,'network-trace.json');
      const positions=await read(...folder,'positions-and-latency.json');
      const walking=await read(...folder,'walk-bytes.json');
      results.push({matrix,turn,arm,...replay(trace,trial.return_start.seq,spacing.certain_idle_20,
        positions.cut_installed_unix_ms,walking.host_minus_predictor_clock_ms)});
    }
  }
}
console.log(JSON.stringify(results,null,2));
