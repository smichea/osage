// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {WalkPrediction} from './prediction.js';
import {WalkRestartView} from './walk-restart-view.js';
import {restartAudit} from './replay-walk-restart.mjs';
import {WalkDrainView,WalkCatchupView,WalkOpeningView,openingIndex,openingPreview} from './walk-drain-view.js';

const xyz=p=>[p.x,p.y,p.z];
const pose=([x,y,z],seq)=>({x,y,z,applied:BigInt(seq)});
const input=s=>({forward:s.forward,right:s.right,heading:s.heading,run:s.run});
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
const us=t=>Math.round(t*1000);

const measures=['physical','display','timed','displayJump','timedJump','displayExcess',
  'timedExcess','limited','limitedJump','limitedExcess','immutable','travelFloor','lead'];
function summary(rows) {
  assert(rows.length);
  const output={frames:rows.length,projected:rows.filter(r=>r.active).length};
  for(const key of measures) {
    const bounds=rows.map(r=>r[key]);
    const sorted=[0,1].map(i=>bounds.map(pair=>pair[i]).sort((a,b)=>a-b));
    output[key]={p95_m:sorted.map(v=>v[Math.ceil(.95*v.length)-1]),max_m:sorted.map(v=>v.at(-1))};
  }
  return output;
}

// The callback identifies the walker datagram. Other parts of its tick
// carry independent state and cannot certify a pose by themselves.
export function poseReceipt(reads,packet,stamp) {
  const match=r=>r.connection===packet.read.connection && r.lane==='wt-datagram' &&
    r.tick===packet.tick && r.preparedUs===packet.preparedUs;
  const pose=reads.find(r=>match(r) && r.index===packet.read.index);
  assert(pose && pose.readUnixMs===packet.read.readUnixMs);
  const seen=reads.filter(r=>match(r) && us(r.readUnixMs)<=stamp);
  return {pose:seen.includes(pose),siblings:seen.filter(r=>r!==pose).length};
}

// Translate both receipt and reconciliation by the same amount.
// Packetization bounds include uncertainty about which offer survived.
export function arrivalBudget(stamp,read,done,queue) {
  assert(read<=done && queue[0]>=0 && queue[0]<=queue[1]);
  const advance=Math.max(0,us(done)-stamp)/1000;
  return {read_margin_ms:(stamp-us(read))/1000,advance_ms:advance,
    queue_left_ms:queue.map(ms=>ms-advance)};
}

// Match the exact delivered part. A later tick may be the first usable pose.
// The two clocks stay separate until the recorded host offset is applied.
export function poseDeadline(trial,trace,arrival) {
  const {tick,prepared_us,read_index,read_ms,callback_ms,candidates,draws}=arrival;
  const read=trace.datagramReads[read_index];
  assert(read && read.index===read_index && read.tick===tick && read.preparedUs===prepared_us &&
    read.readUnixMs===read_ms && read.lane==='wt-datagram');
  const matches=trial.callbacks.filter(s=>s.seq===Number(arrival.seq) && s.state_tick===Number(tick) &&
    s.prepared_us===Number(prepared_us));
  assert.equal(matches.length,1);
  const q=matches[0].quic;
  assert.deepEqual(q.candidate_parts,[2]);
  assert.equal(q.candidate_offers.length,1);
  assert.equal(q.payload_bytes,read.bytes);
  const motion=trial.repeat_window.at(-1);
  const gap=Number(tick)-motion.tick;
  assert(gap>=0);
  if(!gap)assert.deepEqual(motion.finite_replay.observed_pose_bytes,[read.bytes]);
  const draw=draws.at(-1);
  const actual=candidates.at(-1);
  assert(draw.pose && draw.stamp===actual.stamp && us(callback_ms)<=draw.stamp && read_ms<=callback_ms);
  const [lo,hi]=q.constructed_unix_us;
  assert(Number(prepared_us)<=lo && lo<=hi && hi<=1000*(read_ms+trial.credit_service.clock_ms[1]));
  const grade=([low,high])=>high<=.10?'pass':low>.10?'miss':'uncertain';
  const passing=candidates.filter(c=>grade(c.recovery_m)==='pass');
  // A positive margin alone cannot prove that service can be advanced.
  function deadline(c) {
    if(!c)return null;
    const {advance_ms,queue_left_ms}=arrivalBudget(c.stamp,read_ms,callback_ms,q.send_to_packet_ms);
    const [low,high]=queue_left_ms;
    return {stamp:c.stamp,advance_ms,queue_left_ms,excess_m:c.excess_m,
      budget:low>=0?'covered':high<0?'short':'uncertain'};
  }
  return {motion_tick:motion.tick,skipped_ticks:gap,part:2,offer:q.candidate_offers[0],bytes:read.bytes,
    constructed_unix_us:q.constructed_unix_us,packet_to_read_ms:q.packet_to_read_ms,
    read_to_callback_ms:(us(callback_ms)-us(read_ms))/1000,callback_to_draw_ms:(draw.stamp-us(callback_ms))/1000,
    superseded:BigInt(draw.applied)>BigInt(arrival.seq),
    before_cut:{p95_m:trial.before_cut.p95_m,grade:grade(trial.before_cut.p95_m)},
    recovery:{p95_m:actual.recovery_m,grade:grade(actual.recovery_m)},
    latest:deadline(passing.at(-1)),within_step:deadline(passing.findLast(c=>c.excess_m[1]<=1.4/60))};
}

function waitAudit(trace,start,firstSeq) {
  const acks=trace.acks.filter(a=>a.window.ordinal>start.window.ordinal);
  const initial=trace.acks.findLast(a=>a.window.ordinal<=start.window.ordinal);
  assert(initial.actor===start.actor && initial.session===start.session &&
    initial.window.applied===start.window.applied && Number(initial.admittedThrough)<firstSeq);
  const first=acks.find(a=>a.open && a.accepted);
  const open=trace.states.find(s=>s.source==='observe' && s.open && s.revision===first.revision);
  assert(open.available && open.ownerEpoch===start.ownerEpoch && open.session===start.session &&
    open.actor===start.actor && open.generation===start.generation && open.realm===start.realm);
  const read=first.packet.read;
  assert(read.readUnixMs<=first.doneUnixMs && Number(first.seq)>=firstSeq);
  const prior=acks.slice(0,acks.indexOf(first));
  assert(prior.every(a=>Number(a.seq)<firstSeq && a.admittedThrough===a.seq));
  const draws=[];
  function record(row,p) {
    const {stamp}=row;
    const last=acks.findLast(a=>us(a.doneUnixMs)<=stamp)??initial;
    const panel=p.walker.doorPanel.pose;
    assert.equal(panel.open,stamp>=us(open.atUnixMs));
    assert.equal(panel.revision,BigInt(panel.open?open.revision:start.revision));
    assert.equal(panel.ownerEpoch,BigInt(start.ownerEpoch));
    assert.equal(p.applied,BigInt(last.window.applied));
    draws.push({stamp,revision:String(panel.revision),applied:String(p.applied),
      hint:last.admittedThrough,accepted:last.accepted,ack_ms:last.doneUnixMs,
      ...poseReceipt(trace.datagramReads,first.packet,stamp),error_m:row.timed});
    if(row.active)assert(last.doneUnixMs>=first.doneUnixMs && draws.at(-1).pose && panel.open);
  }
  return {record,draws,first,open,read};
}

// Enclose all sampled clock offsets per draw. Use the same offset for both
// endpoints of a displacement and for the region and projected view.
function frameAudit(trial,restore,p,view,heading,restart,wait) {
  const {clock_ms:clock,recorded_path:path}=trial.credit_service;
  const low=Math.floor(clock[0]*1000),high=Math.ceil(clock[1]*1000);
  assert(low<=high && high-low<10000);
  const origin=us(restore);
  const rows=[];
  const candidates=[];
  let previous,previousLimited,previousDisplay,previousTime,index=0,lastPath;
  const fixed=[],budget=new Float64Array(high-low+1);
  function draw(at,sample) {
    const stamp=us(at);
    assert(!previousTime || at>=previousTime);
    const elapsed=previousTime===undefined?0:(at-previousTime)/1000;
    const allowance=Math.ceil(elapsed*60)*1.4/60;
    const ordinary=p.display(sample?.seconds??elapsed);
    const display=xyz(ordinary);
    const streaming=restart?.stream?.at(p,ordinary,stamp);
    if(sample && stamp+low>=origin)assert(distance(display,sample.foot)<.001);
    previousTime=at;
    if(restart && at>=restart.release) {
      restart.finish(stamp,display,p,xyz(streaming));
      return;
    }
    const physical=xyz(p.position);
    const inspect=!p.draining && restart?.draw(stamp,display,p,streaming && xyz(streaming));
    const row={draining:p.draining,active:false};
    for(const key of measures)row[key]=[Infinity,-Infinity];
    const add=(key,value)=>{
      const range=row[key];
      range[0]=Math.min(range[0],value);
      range[1]=Math.max(range[1],value);
    };
    const current=[],limitedFrame=[];
    while(index+1<path.length && us(path[index+1][0])<=stamp+low)index++;
    let next=index;
    for(let offset=low;offset<=high;offset++) {
      const now=stamp+offset;
      while(next+1<path.length && us(path[next+1][0])<=now)next++;
      const foot=path[next][1];
      const projected=view.at(p,(now-origin)/1000);
      row.active||=Boolean(projected);
      const timed=projected?xyz(projected):display;
      // A straight-line display control for these six level returns only.
      // Permit one correction step beyond nominal travel on projected draws.
      // Fall back immediately when the projection expires, even at release.
      let limited=timed;
      if(previous) {
        const from=previousLimited[offset-low];
        const cap=allowance+1.4/60;
        const gap=distance(timed,from);
        if(projected && gap>cap)
          limited=from.map((x,i)=>x+(timed[i]-x)*cap/gap);
        const limitedJump=distance(limited,from);
        add('limitedJump',limitedJump);
        add('limitedExcess',Math.max(0,limitedJump-allowance));
        const timedJump=distance(timed,previous[offset-low]);
        const displayJump=distance(display,previousDisplay);
        add('timedJump',timedJump);
        add('displayJump',displayJump);
        add('timedExcess',Math.max(0,timedJump-allowance));
        add('displayExcess',Math.max(0,displayJump-allowance));
      }
      // A perfect replacement can only affect eligible draws. With the
      // correction cap it must also stay within reach of the last fixed foot.
      const slot=offset-low;
      if(projected)budget[slot]+=allowance+1.4/60;
      else {
        fixed[slot]=display;
        budget[slot]=0;
      }
      add('immutable',projected?0:distance(display,foot));
      add('travelFloor',Math.max(0,distance(fixed[slot],foot)-budget[slot]));
      const lead=(foot[0]-timed[0])*Math.sin(heading)+(foot[2]-timed[2])*Math.cos(heading);
      add('lead',lead);
      if(inspect)inspect(now,foot,path[next][2],lead);
      current.push(timed);
      limitedFrame.push(limited);
      add('limited',distance(limited,foot));
      add('physical',distance(physical,foot));
      add('display',distance(display,foot));
      add('timed',distance(timed,foot));
    }
    if(stamp+low>=origin) {
      assert(previous && stamp+high<=us(path.at(-1)[0]));
      row.phase=!row.draining?'resumed':!row.active?'waiting':!lastPath?'first':
        lastPath===view.current?'between':'updated';
      if(wait && !lastPath) {
        row.stamp=stamp;
        row.from=previousDisplay;
        row.allowance=allowance;
        wait.record(row,p);
        if(row.active)compareArrival(row);
      }
      if(row.active)lastPath=view.current;
      rows.push(row);
    }
    previous=current;
    previousLimited=limitedFrame;
    previousDisplay=display;
  }
  // Backdate only the first verified presentation path, keeping all
  // offers and subsequent callbacks fixed. Never precede preparation
  // at any sampled offset, or the reliable open observation.
  function compareArrival(first) {
    const ready=Math.max(us(wait.open.atUnixMs),Number(wait.first.packet.preparedUs)-low);
    const possible=rows.filter(r=>r.stamp>=ready);
    for(const row of possible) {
      const error=[Infinity,0],jump=[Infinity,0];
      let cursor=0;
      for(let offset=low;offset<=high;offset++) {
        const now=row.stamp+offset;
        while(cursor+1<path.length && us(path[cursor+1][0])<=now)cursor++;
        const point=xyz(WalkDrainView.sample(wait.path,(now-origin)/1000));
        for(const [range,target] of [[error,path[cursor][1]],[jump,row.from]]) {
          const value=distance(point,target);
          range[0]=Math.min(range[0],value);
          range[1]=Math.max(range[1],value);
        }
      }
      row.early=error;
      candidates.push({stamp:row.stamp,
        jump_m:jump,excess_m:jump.map(v=>Math.max(0,v-row.allowance))});
    }
    candidates.push({stamp:first.stamp,
      jump_m:first.timedJump,excess_m:first.timedExcess});
  }
  function arrival() {
    const {draws,first,open,read}=wait;
    const stage=trial.callbacks.find(s=>s.seq===Number(first.seq));
    assert(stage.state_tick===Number(first.packet.tick) && stage.prepared_us===Number(first.packet.preparedUs));
    const queue=stage.quic.send_to_packet_ms;
    for(const c of candidates) {
      Object.assign(c,arrivalBudget(c.stamp,read.readUnixMs,first.doneUnixMs,queue));
      const drain=rows.filter(r=>r.draining).map(r=>r.early && r.stamp>=c.stamp?r.early:r.timed);
      c.recovery_m=restart.recovery(drain);
    }
    return {send_to_packet_ms:queue,open_ms:open.atUnixMs,prepared_us:first.packet.preparedUs,tick:first.packet.tick,
      seq:first.seq,hint:first.admittedThrough,read_index:read.index,read_ms:read.readUnixMs,callback_ms:first.doneUnixMs,draws,candidates};
  }
  function phase(name) {
    const group=rows.filter(r=>r.phase===name);
    const count=(key,sign=1)=>[0,1].map(i=>group.filter(r=>sign*r[key][sign===1?i:1-i]>.10).length);
    return {frames:group.length,above:count('timed'),ahead:count('lead'),behind:count('lead',-1),
      fixed:count('immutable'),unreachable:count('travelFloor'),
      peak_excess_m:Math.max(0,...group.map(r=>r.timedExcess[1]))};
  }
  return {draw,arrival,drain:()=>rows.filter(r=>r.draining).map(r=>r.timed),report:()=>({
    drain:summary(rows.filter(r=>r.draining)),resumed:summary(rows.filter(r=>!r.draining)),all:summary(rows),
    phases:Object.fromEntries(['waiting','first','updated','between','resumed'].map(name=>[name,phase(name)]))
  })};
}

// Rebase an absolute sequence on the current accepted foot. Path element
// zero already includes every command through pose.applied.
export function carriedTarget(state,serverMs,mode,head,tail,elapsedUs) {
  const {pose,path}=state;
  assert(pose.applied>=head && pose.admittedThrough-pose.applied===BigInt(path.length-1));
  assert(tail>head && tail<=pose.admittedThrough && elapsedUs>=0);
  const timed=WalkDrainView.stepIndex(state,serverMs);
  // Four walking steps leave less than 10 cm beyond the pose-age estimate.
  if(mode.endsWith('_age')) {
    const index=Math.min(timed+4,path.length-1);
    return {foot:path[index],seq:String(pose.applied+BigInt(index))};
  }
  const ceiling=mode.endsWith('_extend')?pose.admittedThrough:tail;
  const paced=head+BigInt(Math.floor(elapsedUs*60/1e6));
  const desired=mode.startsWith('direct') || paced>ceiling?ceiling:paced;
  const index=Math.max(timed,Number(desired-pose.applied));
  assert(index>=0 && index<path.length);
  return {foot:path[index],seq:String(pose.applied+BigInt(index))};
}

// Observation-only cursor for one fixed drain window. Duplicates and stale
// notifications cannot rewind the cursor or change the predictor's own tail.
export function cumulativeTail(previous,received,applied,end) {
  assert(previous<=end && applied<=end && received<=end && received>=0n);
  return [previous,received,applied].reduce((a,b)=>a>b?a:b);
}

function extendProjection(state,p,tail,walker) {
  const {pose,path,panel}=state;
  if(tail===pose.admittedThrough)return state;
  assert(walker!==p.walker && tail>pose.admittedThrough && tail<=pose.applied+BigInt(p.pending.length));
  const extended=path.slice();
  const body=new WalkPrediction(walker,p.entity,path.at(-1));
  for(let i=path.length-1;i<Number(tail-pose.applied);i++) {
    body.move(p.pending[i],panel);
    extended.push(body.position);
  }
  return {...state,path:extended,pose:{...pose,admittedThrough:tail}};
}

// Estimate service only after the initial FIFO extension has been delivered.
// Later tail updates raise the ceiling without restarting the clock.
const serviceLead={service_0_age:0,service_2_age:2,service_4_age:4,service_6_age:6};
export function serviceSteps(ageUs,lead,confirmed) {
  assert(Number.isSafeInteger(ageUs) && Number.isInteger(lead) && lead>=0);
  assert(Number.isInteger(confirmed) && confirmed>=0 && confirmed<=48);
  const served=Math.floor(Math.max(0,ageUs)*60/1e6);
  return Math.min(confirmed,Math.max(4,served+lead));
}

export function replayFrames(trial,trace,restore,release,walker,independent,{presentation=false,catchupWalker,openingWalker,localWalkers=[],notification}={}) {
  const start=trace.steps.find(s=>s.window.draining);
  const history=trace.steps.filter(s=>BigInt(s.seq)>BigInt(start.window.applied) && BigInt(s.seq)<=BigInt(start.seq));
  assert.equal(history.length,48);
  assert(history.every(s=>s.forward===1 && !s.open && s.revision==='2' && s.ownerEpoch===start.ownerEpoch));
  const observe=s=>walker.doorPanel.observe({id:'grenelle-door',open:s.open,
    revision:BigInt(s.revision),ownerEpoch:BigInt(s.ownerEpoch)});
  observe(start);
  const p=new WalkPrediction(walker,BigInt(start.actor),pose(history[0].before,start.window.applied),
    {deferRepeats:true,confirmedIdle:true});
  for(const s of history)p.step(input(s));
  assert(p.draining && distance(xyz(p.position),start.after)<.001);
  const view=new WalkDrainView(independent);
  const restart=!presentation && trial.restart_timeline && restartAudit(trial,trace,release);
  const wait=restart && waitAudit(trace,start,trial.visit.recovery.first_seq);
  const audit=presentation?null:frameAudit(trial,restore,p,view,start.heading,restart,wait);
  const projected=[],bounded=[];
  if(catchupWalker)assert(presentation && catchupWalker!==independent && catchupWalker!==walker);
  const catchup=catchupWalker && new WalkCatchupView(catchupWalker);
  if(openingWalker)assert(catchup && ![walker,independent,catchupWalker].includes(openingWalker));
  const opening=openingWalker && new WalkCatchupView(openingWalker);
  const early=[],fromOpening=[];
  // Isolate speculative motion from both admission and the confirmed controls.
  const locals=localWalkers.map((body,i)=>{
    assert(opening && localWalkers.length===2 &&
      ![walker,independent,catchupWalker,openingWalker,...localWalkers.slice(0,i)].includes(body));
    return {limit:i===0?4:48,view:new WalkCatchupView(body),draws:[]};
  });
  const notifications=[];
  const serviceModes=notification?.admittedUs===undefined?[]:Object.keys(serviceLead);
  if(serviceModes.length)assert(Number.isSafeInteger(notification.admittedUs));
  const trajectories=(schedules,modes)=>schedules.flatMap((events,schedule)=>
    modes.map(mode=>({schedule,mode,events,next:0,tail:0n,
      view:new WalkCatchupView(notification.walker),draws:[],prefixes:[]})));
  const cumulative=trajectories(notification?.schedules??[],
    ['paced_extend','direct_extend','paced_age','direct_age','direct_plus_one_age','direct_plus_two_age',
      'direct_open_age',...serviceModes]);
  const receipts=trajectories(notification?.receipts??[],['timestamp_age','receipt_age','receipt_base_age']);
  const repeats=trajectories(notification?.repeats??[],['timestamp_age']);
  const scheduled=[...cumulative,...receipts,...repeats];
  if(notification)assert(locals.length===2 &&
    ![walker,independent,catchupWalker,openingWalker,...localWalkers].includes(notification.walker));
  let localPath;
  // The timed control has no path while closed. Cache a separate path at
  // observation, then switch to the normal timed target at reconciliation.
  const prior=new WalkDrainView(independent);
  let preparedOrdinal,lastAccepted;
  const [lo,hi]=trial.credit_service.clock_ms;
  const commands=new Map(trace.steps.map(s=>[s.seq,input(s)]));
  const writes=new Map(trace.walkWrites.filter(w=>w.predictor).map(w=>[w.predictor.cycle,w]));
  let calls=0,sent=0,postCalls=0,postSent=0,packet,maxDrift=0,prepared=0,ordinal=start.window.ordinal;
  const session={sendWalk(actor,first,inputs) {
    assert.equal(actor,p.entity);
    assert(!packet);
    packet=[String(first),inputs.length];
    for(const [i,s] of inputs.entries())assert.deepEqual(s,commands.get(String(first+BigInt(i))));
  }};
  function send(call) {
    if(!calls) {
      p.offeredSession=session;
      p.offeredEnd=BigInt(call.offeredEnd);
    }
    assert(call.deferRepeats && BigInt(call.applied)===p.applied && call.pending===p.pending.length);
    assert.equal(p.offeredEnd,BigInt(call.offeredEnd));
    session.datagramDesiredSize=call.desiredSize;
    packet=undefined;
    p.send(session);
    const write=writes.get(call.cycle);
    assert.deepEqual(packet,write && [write.first,write.count]);
    if(call.atUnixMs>=release) {
      if(packet)postSent++;
      postCalls++;
    } else {
      if(packet)sent++;
      calls++;
    }
  }
  const events=[];
  function add(at,run) {
    if(at>=start.doneUnixMs && at<(restart?.until??release))events.push({at,run});
  }
  for(const s of trace.states)add(s.atUnixMs,()=>{
    const before=walker.doorPanel.pose;
    observe(s);
    if(!opening || !lastAccepted || before?.open!==false || !walker.doorPanel.pose?.open)return;
    const e=lastAccepted;
    assert(s.source==='observe' && s.available && s.actor===start.actor && s.session===start.session &&
      s.realm===start.realm && s.generation===start.generation && s.ownerEpoch===start.ownerEpoch);
    if(e.open || e.revision!==String(before.revision) || e.ownerEpoch!==s.ownerEpoch)return;
    prior.prepare(p,p.lastPose,(Number(e.packet.preparedUs)-us(restore))/1000);
    localPath=undefined;
    if(locals.length && prior.current?.path.length===1) {
      // The confirmed path is already materialized. Reuse its scratch body
      // without changing the pose, the command window or the confirmed path.
      const prediction=new WalkPrediction(independent,p.entity,p.lastPose);
      const path=[prediction.position];
      for(const command of p.pending) {
        prediction.move(command,prior.current.panel);
        path.push(prediction.position);
      }
      localPath={observedUs:us(s.atUnixMs),path};
    }
  });
  const ordered=[...trace.acks,...trace.steps].sort((a,b)=>a.window.ordinal-b.window.ordinal);
  for(const e of ordered.slice(start.window.ordinal))add(e.doneUnixMs,()=>{
    assert(e.actor===start.actor && e.session===start.session && e.realm===start.realm && e.generation===start.generation);
    assert.equal(e.window.ordinal,++ordinal);
    assert.equal(walker.doorPanel.pose.open,e.open);
    if(e.headSeq===undefined) {
      const before=p.position;
      p.step(input(e));
      restart?.stream?.sample(p,before,us(e.doneUnixMs));
    } else {
      const draining=p.draining;
      const snapshot=pose(e.feet,e.seq);
      if(e.admittedThrough!=null)snapshot.admittedThrough=BigInt(e.admittedThrough);
      p.reconcile(snapshot);
      if(restart && draining && !p.draining) {
        assert(!restart.stream && !p.pending.length);
        restart.stream=new WalkRestartView(p);
      }
      assert.equal(p.lastPose===snapshot,e.accepted);
      if(e.accepted) {
        lastAccepted=e;
        view.prepare(p,snapshot,(Number(e.packet.preparedUs)-us(restore))/1000);
        if(wait && e===wait.first) {
          assert(view.current);
          wait.path=view.current;
        }
        if(view.current) {
          preparedOrdinal=e.window.ordinal;
          prepared++;
        }
      }
    }
    assert.equal(p.applied,BigInt(e.window.applied));
    assert.equal(p.pending.length,e.window.pending);
    assert.equal(p.draining,e.window.draining);
    maxDrift=Math.max(maxDrift,distance(xyz(p.position),e.after));
  });
  for(const call of trace.sendCalls)add(call.atUnixMs,()=>send(call));
  if(trace.walkDisplays)assert.equal(trace.walkDisplays.length,trace.walkFrames.length);
  for(const [i,[,draw]] of trace.walkFrames.entries())add(draw,()=>{
    const sample=trace.walkDisplays?.[i];
    if(trace.walkDisplays) {
      assert(sample && sample.ordinal===ordinal && Number.isFinite(sample.seconds) && sample.seconds>=0);
    }
    if(!presentation)return audit.draw(draw,sample);
    assert(sample);
    const ordinary=xyz(p.display(sample.seconds));
    if(draw+lo>=restore)assert(distance(ordinary,sample.foot)<.001,'display drift');
    const serverMs=(us(draw)-us(restore))/1000+(lo+hi)/2;
    const foot=view.at(p,serverMs);
    if(catchup) {
      const [x,y,z]=sample.foot;
      const row=catchup.draw(p,{x,y,z},foot,us(draw));
      if(row)bounded.push({...row,index:i,foot:xyz(row.foot)});
      if(opening) {
        const target=prior.at(p,serverMs);
        if(target) {
          assert(!foot);
          early.push({index:i,ordinal,poseOrdinal:lastAccepted.window.ordinal,
            seq:lastAccepted.seq,admittedThrough:lastAccepted.admittedThrough,foot:xyz(target)});
        }
        const advance=opening.draw(p,{x,y,z},target??foot,us(draw));
        if(advance)fromOpening.push({...advance,index:i,foot:xyz(advance.foot)});
        if(notification && target && localPath) {
          const prefix=Number(notification.tail-p.applied);
          assert(Number.isSafeInteger(prefix) && prefix>0 && prefix<localPath.path.length);
          // Branch before the current draw. Every branch resets the scratch
          // body to its own previous foot before performing collision queries.
          const base=locals[0];
          for(const mode of ['paced','direct','paced_hold','direct_hold','paced_extend','direct_extend']) {
            const view=new WalkCatchupView(notification.walker);
            view.draw(p,base.view.foot,undefined,base.view.stamp);
            notifications.push({index:i,mode,limit:prefix,view,draws:base.draws.slice()});
          }
        }
        const extensions=new Map();
        for(const arm of scheduled) {
          let goal,earlySeq;
          if(localPath && (target || foot)) {
            const head=localPath.path[0].applied;
            const end=head+BigInt(localPath.path.length-1);
            assert(p.applied+BigInt(p.pending.length)===end);
            while(arm.next<arm.events.length && arm.events[arm.next][0]<=i) {
              const [,tail]=arm.events[arm.next++];
              arm.tail=cumulativeTail(arm.tail,BigInt(tail),p.applied,end);
            }
            arm.tail=cumulativeTail(arm.tail,p.lastPose.admittedThrough,p.applied,end);
            const elapsed=us(draw)-localPath.observedUs;
            if(target) {
              const limit=arm.tail>head?Number(arm.tail-head):4;
              const immediate=arm.mode==='direct_open_age' || (arm.tail>head && arm.mode.startsWith('direct'));
              let count=immediate?limit:Math.floor(elapsed*60/1e6);
              if(arm.mode==='receipt_age' || arm.mode==='receipt_base_age') {
                // Receipt time belongs to the first delivered update, even
                // if the first extension was lost or a stale copy arrives.
                const credit=arm.mode==='receipt_base_age'?notification.baseUs:0;
                count=arm.next?serviceSteps(us(draw)-arm.events[0][2]+credit,4,limit):4;
                earlySeq=String(head+BigInt(Math.min(count,limit,localPath.path.length-1)));
              } else if(arm.mode in serviceLead || arm.mode==='timestamp_age') {
                count=arm.next?serviceSteps(us(draw)-notification.admittedUs+Math.round((lo+hi)*500),
                  serviceLead[arm.mode]??4,limit):4;
                earlySeq=String(head+BigInt(Math.min(count,limit,localPath.path.length-1)));
              }
              goal=localPath.path[Math.min(count,limit,localPath.path.length-1)];
            } else {
              if(!extensions.has(arm.tail))
                extensions.set(arm.tail,extendProjection(view.current,p,arm.tail,independent));
              const state=extensions.get(arm.tail);
              const carried=carriedTarget(state,serverMs,arm.mode,head,notification.tail,elapsed);
              goal=carried.foot;
              arm.prefixes.push({index:i,seq:carried.seq,tail:String(arm.tail),
                extra:state.path.slice(view.current.path.length).map(xyz)});
            }
          }
          // Extra travel is available only between confirmed opening and
          // fresh reconciliation. The original cap applies on the handoff.
          const extra=target && arm.tail>p.applied?
            (arm.mode==='direct_plus_one_age'?1:arm.mode==='direct_plus_two_age'?2:0):0;
          const result=arm.view.draw(p,{x,y,z},goal,us(draw),extra);
          if(result)arm.draws.push({...result,index:i,foot:xyz(result.foot),earlySeq});
        }
        for(const {limit,mode,view:branch,draws} of [...locals,...notifications]) {
          let goal=target??foot,seq;
          if(target && localPath) {
            const elapsed=us(draw)-localPath.observedUs;
            assert(elapsed>=0);
            const steps=mode?.startsWith('direct')?limit:Math.floor(elapsed*60/1e6);
            goal=localPath.path[Math.min(steps,limit,localPath.path.length-1)];
          } else if(foot && mode?.includes('_')) {
            const head=notification.tail-BigInt(limit);
            const carried=carriedTarget(view.current,serverMs,mode,head,notification.tail,us(draw)-localPath.observedUs);
            goal=carried.foot;
            seq=carried.seq;
          }
          const result=branch.draw(p,{x,y,z},goal,us(draw));
          if(result)draws.push({...result,index:i,foot:xyz(result.foot),seq});
        }
      }
    }
    if(foot) {
      const {path,preparedMs,pose}=view.current;
      projected.push({index:i,ordinal,preparedOrdinal,seq:String(pose.applied),foot:xyz(foot),
        path:path.map(xyz),age_ms:serverMs-preparedMs});
    }
  });
  for(const e of events.sort((a,b)=>a.at-b.at))e.run();
  if(presentation) {
    assert(calls && sent && prepared && projected.length && !p.draining);
    assert(maxDrift<.001);
    return {calls,sent,prepared,max_drift_mm:maxDrift*1000,projected,bounded,early,fromOpening,
      localPath:localPath && {observedUs:localPath.observedUs,path:localPath.path.map(xyz)},
      locals:locals.map(({limit,draws})=>({limit,draws})),
      repeats:repeats.map(({schedule,mode,draws,prefixes})=>({schedule,mode,draws,prefixes})),
      receipts:receipts.map(({schedule,mode,draws,prefixes})=>({schedule,mode,draws,prefixes})),
      cumulative:cumulative.map(({schedule,mode,draws,prefixes})=>({schedule,mode,draws,prefixes})),
      notifications:notifications.map(({index,mode,limit,draws})=>({index,mode,limit,draws}))};
  }
  const report=audit.report();
  if(wait)report.arrival=audit.arrival();
  if(restart)report.restart={...restart.report(audit.drain()),postCalls,postSent};
  assert(calls && sent && prepared && report.drain.projected && !report.resumed.projected);
  assert(maxDrift<.001);
  return {display_clock:trace.walkDisplays?"recorded":"draw-start",calls,sent,prepared,max_drift_mm:maxDrift*1000,...report};
}

// Use completed predictor events at recorded draw starts. Do not interpolate
// through the door or delay any accepted correction, including an idle one.
export function boundedFoot(events,stamp,delay) {
  const count=events.length;
  assert(count && events.at(-1).doneUnixMs<=stamp && delay>=0);
  let index=count-1;
  while(index>0 && count-1-index<4 && events[index].doneUnixMs>stamp-delay && !events[index].accepted)
    index--;
  return {foot:events[index].after,hidden:count-1-index};
}

// Rebuild the pending path from the latest confirmed foot, so a correction
// can take effect without forcing the entire unacknowledged tail on screen.
function approachPath(walker,trace,start,stamp) {
  const ack=trace.acks.findLast(a=>a.accepted && a.doneUnixMs<=stamp);
  const last=trace.steps.findLast(s=>s.doneUnixMs<=stamp);
  assert(ack && last && ack.actor===start.actor && ack.session===start.session && ack.ownerEpoch===start.ownerEpoch &&
    !ack.open && ack.revision===start.revision && ack.generation===start.generation && ack.realm===start.realm);
  const pending=trace.steps.filter(s=>BigInt(s.seq)>BigInt(ack.seq) && s.doneUnixMs<=stamp);
  assert.equal(BigInt(ack.seq)+BigInt(pending.length),BigInt(last.seq));
  walker.doorPanel.observe({id:'grenelle-door',open:false,revision:BigInt(start.revision),
    ownerEpoch:BigInt(start.ownerEpoch)});
  const predictor=new WalkPrediction(walker,BigInt(start.actor),pose(ack.feet,ack.seq));
  const path=[{doneUnixMs:ack.doneUnixMs,after:ack.feet,accepted:true}];
  for(const [i,s] of pending.entries()) {
    assert(BigInt(s.seq)===BigInt(ack.seq)+BigInt(i+1) && s.actor===start.actor && s.session===start.session);
    assert(!s.open && s.revision===start.revision && s.ownerEpoch===start.ownerEpoch);
    predictor.step(input(s));
    path.push({doneUnixMs:s.doneUnixMs,after:xyz(predictor.position),accepted:s.seq===start.seq});
  }
  const current=ack.window.ordinal>last.window.ordinal?ack:last;
  assert(distance(path.at(-1).after,current.after)<.001,'full approach replay changed the recorded foot');
  return path;
}

export function approachDraws(trial,trace,client,walker) {
  const {clock_ms:[lo,hi],cut_ms:cut,recorded_path:path}=trial.credit_service;
  const down=client.presses[1].downAtUnixMs;
  const first=trial.before_cut.cadence.batches[0].first;
  const steps=trace.steps.filter(s=>Number(s.seq)>=first && s.doneUnixMs+hi<cut);
  const start=steps[0];
  assert(Number(start.seq)===first && down<=start.doneUnixMs && start.doneUnixMs+lo>=path[0][0]);
  const events=[...steps,...trace.acks.filter(a=>a.accepted && a.window.ordinal>start.window.ordinal &&
    a.doneUnixMs+hi<cut)].sort((a,b)=>a.window.ordinal-b.window.ordinal);
  for(const [i,e] of events.entries()) {
    assert(!e.open && e.revision===start.revision && e.actor===start.actor && e.session===start.session &&
      e.ownerEpoch===start.ownerEpoch && e.realm===start.realm && e.generation===start.generation);
    if(i)assert(events[i-1].doneUnixMs<=e.doneUnixMs);
  }
  const gap=p=>(p[0]-client.hinge[0])*client.normalXZ[0]+(p[2]-client.hinge[2])*client.normalXZ[1]-client.clearance;
  const draws=trace.walkFrames.map(f=>f[1]).filter(t=>t>=down && t+lo>=path[0][0] && t+hi<cut);
  assert(draws.length && draws.at(-1)+hi<=path.at(-1)[0]);
  // Use one physical sample for each compatible completed regional substep.
  const refs=draws.map(t=>{
    const i=path.findLastIndex(([at])=>at<=t+lo);
    const j=path.findLastIndex(([at])=>at<=t+hi);
    assert(i>=0 && j>=i);
    return path.slice(i,j+1).map(([,foot])=>foot);
  });
  const histories=draws.map(t=>events.filter(e=>e.doneUnixMs<=t));
  const confirmed=draws.map((t,i)=>histories[i].length?approachPath(walker,trace,start,t):[]);
  function evaluate(history,periods) {
    const delay=periods*1000/60;
    const errors=[];
    let onset,contact,maxHidden=0,maxJump=0,last=start.before;
    for(const [i,t] of draws.entries()) {
      const completed=history[i];
      const {foot,hidden}=completed.length?boundedFoot(completed,t,delay):{foot:last,hidden:0};
      if(distance(foot,start.before)>.001)onset??=t-down;
      if(Math.abs(gap(foot))<.012)contact??=t-down;
      maxHidden=Math.max(maxHidden,hidden);
      maxJump=Math.max(maxJump,distance(last,foot));
      last=foot;
      const values=refs[i].map(p=>distance(foot,p));
      errors.push([Math.min(...values),Math.max(...values)]);
    }
    assert(onset!==undefined && contact!==undefined);
    return {periods,draws:draws.length,onset_ms:onset,contact_ms:contact,max_hidden:maxHidden,max_jump_m:maxJump,
      p95_m:[0,1].map(i=>errors.map(v=>v[i]).sort((a,b)=>a-b)[Math.ceil(.95*errors.length)-1])};
  }
  const periods=[0,1,2,3,4,5,6];
  return {events:periods.map(n=>evaluate(histories,n)),confirmed:periods.map(n=>evaluate(confirmed,n))};
}

// Keep the acknowledgement and its ordinal intact. Supply the actual
// queue state at the closing step only for the preview eligibility test.
function previewAnchor(trace,panel,anchor,fill){
  if(!fill)return anchor;
  const verified=openingWindow(trace,panel,anchor);
  assert(verified.fill?.ordinal===fill.ordinal);
  const step=verified.steps.at(-1);
  return {...anchor,headSeq:step.seq,window:{...anchor.window,pending:step.window.pending,
    draining:step.window.draining}};
}

// Replay only recorded callbacks. Keep the four-step target fixed until
// evidence changes. No time is reclaimed for the retained callbacks.
export function previewPacing(trace,{base,head,path,fill},walker) {
  const samples=trace.walkDisplays,frames=trace.walkFrames;
  const first=samples.findIndex(s=>s.phase==='projected');
  const end=samples.findIndex(s=>s.phase==='projected' && s.index>4);
  if(first<=0 || end<=first)return {excluded:'no bounded preview'};
  if(trace.heldFrames?.some(h=>h.open && h.index>first && h.index<=end))
    return {excluded:'missing display for held callback'};
  const panel=trace.states.find(e=>e.source==='observe' && e.revision==='3');
  if(!panel)return {excluded:'missing observed panel'};
  const anchor=previewAnchor(trace,panel,trace.acks.findLast(e=>e.accepted && e.doneUnixMs<panel.atUnixMs),fill);
  const target=openingPreview(anchor,panel,anchor,path);
  if(target!==4 || anchor.seq!==base || anchor.headSeq!==head)return {excluded:'changed preview target'};
  const notice=trace.privateOpenings?.find(e=>e.revision===panel.revision);
  if(!notice)return {excluded:'missing private opening'};
  const events=new Map([...trace.steps,...trace.acks].map(e=>[e.window.ordinal,e]));
  const point=([x,y,z])=>({x,y,z});
  const positions=path.map(point),grant=Symbol();
  const leaf={open:true,revision:BigInt(panel.revision),ownerEpoch:BigInt(panel.ownerEpoch)};
  const pose={admittedThrough:BigInt(base)};
  const p={walker:{doorPanel:{pose:leaf}},draining:true,resumeAt:0,applied:BigInt(base),
    pending:Array(anchor.window.pending),lastPose:pose};
  for(let i=first;i<end;i++){
    const s=samples[i],e=events.get(s.ordinal);
    if(!e || s.phase!=='projected' || s.index!==target || s.receipt!==undefined ||
       s.trigger || !s.renderer?.camera || !e.window.draining || e.window.applied!==base ||
       e.window.pending!==p.pending.length || frames[i][0]>=notice.at ||
       trace.acks.some(a=>a.accepted && a.window.ordinal>anchor.window.ordinal && a.window.ordinal<=s.ordinal) ||
       ['actor','realm','generation','session','ownerEpoch'].some(k=>e[k]!==anchor[k]))
      return {excluded:'changed preview evidence'};
  }
  function arm(interval,near){
    const view=new WalkOpeningView(walker);
    view.current={p,panel:leaf,base:BigInt(base),head:BigInt(head),path:positions,preview:target,pose};
    const camera=view.travel;
    camera.draw(p,point(samples[first-1].foot),null,us(frames[first-1][0]),2,4,grant);
    const skipped=[],kept=[];
    let rotation;
    for(let i=first;i<end;i++){
      const s=samples[i],next=s.renderer.camera.rotation;
      p.position=point(events.get(s.ordinal).after);
      // The trace records camera quaternions, not raw yaw and pitch.
      if(rotation && !next.every((v,k)=>v===rotation[k]))view.lastClosed=undefined;
      if(view.hold(p,frames[i][0],0,0,true,interval,near,grant)){
        skipped.push(i);
        continue;
      }
      rotation=next;
      const row=camera.draw(p,point(s.ordinary),positions[target],s.nowUs,2,4,grant);
      if(!skipped.length)assert(Math.hypot(...xyz(row.foot).map((v,k)=>v-s.foot[k]))<.0001,
        'changed replay preview foot');
      kept.push({index:i,gap_mm:1000*Math.hypot(...xyz(row.foot).map((v,k)=>v-path[target][k]))});
    }
    const s=samples[end];
    const extension=camera.draw(p,point(s.ordinary),positions[s.index],s.nowUs,2,4,grant);
    return {interval,near,skipped,kept,extension_change_m:distance(xyz(extension.foot),s.foot)};
  }
  return {first,end,arms:[33,150].flatMap(ms=>[arm(ms,false),arm(ms,true)])};
}

// Observe one source at receipt. Never borrow the later pose or the later
// notice to set the inserted draw's target. Keep the next callback's budget.
export function extensionSweep(trace,{base,head,path},walker) {
  const notice=trace.privateOpenings?.find(e=>e.revision==='3');
  if(!notice || !trace.openingPaths?.length)return null;
  const start=BigInt(base),end=BigInt(head);
  const ack=trace.acks.find(e=>e.accepted && BigInt(e.seq)>start);
  const i=trace.walkDisplays.findIndex(s=>s.phase==='projected' && s.index>4);
  if(!ack || i<1 || BigInt(notice.tail)<=start+4n || BigInt(ack.admittedThrough)<=start+4n)return null;
  const earlier=notice.at<=ack.doneUnixMs;
  const at=earlier?notice.at:ack.doneUnixMs;
  const prior=trace.walkDisplays[i-1],next=trace.walkDisplays[i];
  if(prior.phase!=='projected' || prior.index!==4 || next.trigger ||
     trace.walkFrames[i-1][4]>at || at>=trace.walkFrames[i][0])return null;
  assert.equal(BigInt(notice.restart),start+1n);
  assert.equal(BigInt(ack.previousApplied),start);
  assert.equal(ack.headSeq,head);
  assert(ack.open && ack.revision===notice.revision && ack.ownerEpoch===notice.epoch &&
    ack.actor===notice.actor && ack.session===notice.session);
  const now=us(at);
  const pose=earlier?{applied:start,admittedThrough:start}:
    {applied:BigInt(ack.seq),admittedThrough:BigInt(ack.admittedThrough)};
  const mark=earlier?now:Number(ack.packet.preparedUs);
  assert(Number.isSafeInteger(mark) && now-mark>=0 && now-mark<=1e6);
  if(earlier)assert.equal(BigInt(notice.applied),start);
  const prefix=earlier?{tail:BigInt(notice.tail),admittedUs:BigInt(notice.admittedUs)}:undefined;
  const target=openingIndex(start,end,4,prefix,pose,mark,now,next.poseLead??4);
  assert(target>4 && target<path.length && start+BigInt(target)<=(prefix?.tail??pose.admittedThrough));
  const panel={open:true,revision:BigInt(notice.revision),ownerEpoch:BigInt(notice.epoch)};
  const actor={walker:{doorPanel:{pose:panel}}};
  const camera=new WalkCatchupView(walker);
  const point=([x,y,z])=>({x,y,z});
  camera.draw(actor,point(prior.foot),null,prior.nowUs,2,4);
  const inserted=xyz(camera.draw(actor,point(prior.foot),point(path[target]),now,3,4).foot);
  const travel=distance(inserted,prior.foot);
  const remaining=4-Math.min(4,Math.ceil(travel*60/1.4));
  const following=xyz(camera.draw(actor,point(next.ordinary),point(path[next.index]),next.nowUs,2,remaining).foot);
  const total=travel+distance(inserted,following);
  assert(total<=4*1.4/60+.0001,'extension exceeded joint travel');
  return {index:i,source:earlier?'notice':'pose',at,target,inserted,following,travel_m:travel,
    combined_m:total,following_change_m:distance(following,next.foot)};
}

// Keep each existing projection and insert only sweeps toward its
// already selected target. A timing opportunity can have zero travel.
export function projectionSchedule(trace,{head,path},walker,slots,expectedFoot,collectOriginals=false) {
  const {walkFrames:frames,walkDisplays:samples}=trace;
  const release=trace.acks.find(e=>e.accepted && e.seq===head && !e.window.pending);
  assert(release?.open && release.revision==='3' && !release.window.draining);
  const first=samples.findIndex(s=>s.phase==='projected');
  const end=samples.findIndex(s=>s.ordinal>=release.window.ordinal);
  assert(first>0 && first<end);
  const pose={open:true,revision:3n,ownerEpoch:BigInt(release.ownerEpoch)};
  const actor={walker:{doorPanel:{pose}}},grant=Symbol(),camera=new WalkCatchupView(walker);
  const point=([x,y,z])=>({x,y,z});
  camera.draw(actor,point(samples[first-1].foot),null,us(frames[first-1][0]),2,4,grant);
  const inserted=[],originals=[];
  let cursor=0;
  for(let i=first;i<end;i++){
    const s=samples[i],target=path[s.index];
    assert(s.phase==='projected' && target && !s.trigger && frames[i][4]<=release.atUnixMs);
    function sweep(at){
      const before=xyz(camera.foot);
      const row=camera.draw(actor,point(s.ordinary),point(target),at,2,4,grant);
      const foot=xyz(row.foot),travel=distance(before,foot);
      assert(row.phase==='projected' && row.cap_m<=4*1.4/60 && travel<=row.cap_m+.0001);
      return {foot,travel_m:travel};
    }
    const original=sweep(s.nowUs);
    if(expectedFoot || collectOriginals)originals.push(original.foot);
    if(!cursor)assert(Math.hypot(...original.foot.map((x,j)=>x-s.foot[j]))<.0001,'changed projection control');
    let ready=Math.max(s.nowUs+16667,us(frames[i][4])+1);
    while(slots[cursor]?.after===i){
      const {at,work_us:work}=slots[cursor++];
      assert(Number.isSafeInteger(at) && Number.isSafeInteger(work) && work>0 && at>=ready &&
        at+work<us(release.atUnixMs) && at+Math.max(work,16667)<us(frames[i+1][0]),'invalid projection slot');
      inserted.push({after:i,at,...sweep(at)});
      ready=at+Math.max(work,16667);
    }
  }
  assert.equal(cursor,slots.length,'unmatched projection slot');
  const last=samples[end-1],foot=xyz(camera.foot);
  if(expectedFoot)assert(Math.hypot(...foot.map((x,j)=>x-expectedFoot[j]))<1e-8,'movement foot mismatch');
  return {inserted,...(expectedFoot || collectOriginals?{originals}:{}),ordinary_gap_m:distance(foot,last.ordinary),target_gap_m:distance(foot,path[last.index])};
}

// Scheduling chooses how many extra sweeps each known target gets.
// At the recorded four-step setting every positive time increment has
// the same cap. Check the winning subset again at its real timestamps.
export function projectionMovement(trace,opening,walker,profiles){
  const samples=trace.walkDisplays;
  const first=samples.findIndex(row=>row.phase==='projected');
  const release=trace.acks.find(e=>e.accepted && e.seq===opening.head && !e.window.pending);
  const end=samples.findIndex(s=>s.ordinal>=release.window.ordinal);
  assert(first>0 && end>first);
  const last=samples[end-1],destinations={target:opening.path[last.index],ordinary:last.ordinary};
  const actor={walker:{doorPanel:{pose:{open:true,revision:3n,ownerEpoch:BigInt(release.ownerEpoch)}}}};
  const point=([x,y,z])=>({x,y,z});
  const transitions=new Map();
  function advance(foot,i){
    const key=i+'/'+foot.join('/');
    if(!transitions.has(key)){
      const camera=new WalkCatchupView(walker);
      camera.draw(actor,point(foot),null,1,2,4);
      const s=samples[i];
      const row=camera.draw(actor,point(s.ordinary),point(opening.path[s.index]),2,2,4);
      assert(row.phase==='projected' && row.cap_m===4*1.4/60);
      transitions.set(key,xyz(row.foot));
    }
    return transitions.get(key);
  }

  function states(slots,last){
    assert(Number.isInteger(last) && last>=0 && last<end);
    if(last<first){
      assert.equal(slots.length,0);
      return [{foot:samples[last].foot,slots:[]}];
    }
    let current=[{foot:samples[first-1].foot,slots:[]}],cursor=0;
    for(let i=first;i<=last;i++){
      const next=new Map(),start=cursor;
      while(slots[cursor]?.after===i)cursor++;
      for(const source of current){
        let foot=advance(source.foot,i);
        for(let j=start;;j++){
          // From the same exact foot all remaining options are identical.
          const key=foot.join('/'),prior=next.get(key);
          if(!prior || source.slots.length+j-start<prior.slots.length)
            next.set(key,{foot,slots:source.slots.concat(slots.slice(start,j))});
          if(j===cursor)break;
          const moved=advance(foot,i);
          if(moved.join('/')===key)break;
          foot=moved;
        }
      }
      current=next.values();
    }
    assert.equal(cursor,slots.length,'unmatched movement slot');
    return current;
  }

  function search(proposals,feedback,visible=false){
    const best={};
    const plans=visible?proposals:[{slots:[],permille:1000,shift_us:null},...proposals];
    for(const plan of plans){
      assert(Number.isInteger(plan.permille) && plan.permille>0 && plan.permille<=1000);
      if(feedback)assert(plan.slots.every(s=>s.display_lead_us>0),'late movement slot');
      // Stop before late originals can merge different visible feet.
      for(const state of states(plan.slots,visible?plan.last:end-1)){
        for(const [name,target] of Object.entries(destinations)){
          const gap=distance(state.foot,target),vertical=Math.abs(state.foot[1]-target[1]);
          const hit=gap<.0001 && vertical<.001;
          const prior=best[name];
          if(visible && prior){
            if(gap>prior.gap || (gap===prior.gap && (plan.permille<prior.plan.permille ||
              (plan.permille===prior.plan.permille && state.slots.length>=prior.state.slots.length))))continue;
          }else if(prior){
            if(prior.hit && !hit)continue;
            if(hit===prior.hit){
              if(!hit && gap>prior.gap)continue;
              if(hit || gap===prior.gap){
                if(plan.permille<prior.plan.permille || (plan.permille===prior.plan.permille &&
                   state.slots.length>=prior.state.slots.length))continue;
              }
            }
          }
          best[name]={hit,gap,vertical,state,plan};
        }
      }
    }
    const result={profiles:proposals.length};
    for(const [name,{hit,gap,vertical,state,plan}] of Object.entries(best)){
      let finalFoot=state.foot;
      if(visible){
        if(plan.last<first)finalFoot=samples[first-1].foot;
        for(let i=Math.max(first,plan.last+1);i<end;i++)finalFoot=advance(finalFoot,i);
      }
      const replay=projectionSchedule(trace,opening,walker,state.slots,finalFoot);
      if(visible){
        const [control]=states([],plan.last);
        assert(Math.hypot(...control.foot.map((x,j)=>x-samples[plan.last].foot[j]))<.0001);
        result[name]={work_permille:plan.permille,shift_us:plan.shift_us,vertical_m:vertical,
          slots:state.slots,replay,visible_foot:state.foot,control:{index:plan.last,foot:control.foot,
            target_gap_m:distance(control.foot,destinations.target),
            ordinary_gap_m:distance(control.foot,destinations.ordinary)}};
        continue;
      }
      assert(Math.abs(replay[name+'_gap_m']-gap)<1e-8,'movement replay mismatch');
      result[name]={max_work_permille:hit?plan.permille:null,work_permille:plan.permille,
        shift_us:plan.shift_us,vertical_m:vertical,slots:state.slots,replay};
    }
    return result;
  }

  const result={};
  for(const [mode,plans] of Object.entries(profiles)){
    result[mode]={completed:search(plans.completed,false),presented:search(plans.presented,true)};
    if(plans.dispatch){
      result[mode].dispatch={};
      for(const [name,slot] of Object.entries(plans.dispatch)){
        assert(slot.display_lead_us>0,'late dispatch');
        result[mode].dispatch[name]=projectionSchedule(trace,opening,walker,[slot],null,true);
      }
    }
    if(plans.visible){
      result[mode].visible=search(plans.visible,true,true);
      result[mode].full_cost=search(plans.visible.filter(p=>p.permille===1000),true,true);
    }
  }
  return result;
}

// The last accepted pose fixes the foot. The step that fills the queue
// can come later, while the same closed panel is still observed.
export function openingWindow(trace,panel,anchor,cutoff=Infinity){
  const before=Math.min(panel.atUnixMs,cutoff);
  assert(anchor?.accepted && anchor.doneUnixMs<before && anchor.revision==='2' && !anchor.open);
  const scope=['actor','realm','generation','session','ownerEpoch'];
  const same=e=>scope.every(k=>panel[k]!=null && e[k]===panel[k]);
  assert(same(anchor));
  const base=BigInt(anchor.seq),initial=BigInt(anchor.headSeq),w=anchor.window;
  assert(initial===base+BigInt(w.pending) && w.pending>=0 && w.pending<=48);
  let head=initial,fill;
  if(!w.draining){
    assert(anchor.available && anchor.admittedThrough===anchor.seq && w.applied===anchor.seq &&
      w.resumeAt===0 && w.pending<48,'invalid starting window');
    const inputs=new Set(trace.steps);
    const events=[...trace.steps,...trace.acks].filter(e=>e.window.ordinal>w.ordinal && e.doneUnixMs<before)
      .sort((a,b)=>a.window.ordinal-b.window.ordinal);
    let previous=anchor;
    for(const e of events){
      const state=e.window;
      assert(state.ordinal===previous.window.ordinal+1 && previous.doneUnixMs<=e.atUnixMs &&
        e.atUnixMs<=e.doneUnixMs && same(e) && e.available && !e.open && e.revision===anchor.revision &&
        state.applied===anchor.seq && state.resumeAt===0,'changed closed window');
      if(inputs.has(e)){
        assert(!fill && BigInt(e.seq)===head+1n,'nonconsecutive opening step');
        head++;
      }else{
        assert(e.accepted===false && e.previousApplied===anchor.seq && BigInt(e.headSeq)===head,
          'changed pose during fill');
      }
      const pending=Number(head-base);
      assert(state.pending===pending && state.draining===(pending===48),'inconsistent opening depth');
      if(!fill && state.draining)fill={ordinal:state.ordinal,doneUnixMs:e.doneUnixMs,
        initial:w.pending,added:pending-w.pending};
      previous=e;
    }
    assert(fill,'opening before full window');
  }
  const steps=trace.steps.filter(s=>base<BigInt(s.seq) && BigInt(s.seq)<=head);
  assert(steps.length===Number(head-base) && steps.length>0 && steps.length<=48);
  for(const [i,s] of steps.entries()){
    const prior=BigInt(s.seq)<=initial;
    assert(BigInt(s.seq)===base+BigInt(i+1) && same(s) && s.available && !s.open && s.revision==='2' &&
      (prior?s.doneUnixMs<=anchor.doneUnixMs && s.window.ordinal<w.ordinal:
        s.doneUnixMs<=fill.doneUnixMs && s.window.ordinal>w.ordinal),'invalid closed path input');
  }
  return {steps,head,fill};
}

// Audit a preview followed by a private FIFO extension. Until receipt
// only the unchanged anchor and the observed open leaf are available.
export function previewWindow(trace,{base,head,path,ordinal,fill},begin,first,join,wire){
  const samples=trace.walkDisplays;
  const anchor=trace.acks.find(a=>a.window.ordinal===ordinal);
  const panel=trace.states.find(e=>e.source==='observe' && e.open && e.revision==='3');
  assert(anchor && panel && 0<begin && begin<first && first<=join && join<samples.length);
  const notice=trace.privateOpenings?.find(n=>n.revision===panel.revision &&
    n.session===anchor.session && n.actor===anchor.actor && n.epoch===anchor.ownerEpoch &&
    BigInt(n.restart)===BigInt(base)+1n);
  if(!notice || samples[begin].index!==4)return {excluded:'no matching four-step preview'};
  const at=us(notice.at),admitted=Number(notice.admittedUs);
  const current=previewAnchor(trace,panel,anchor,fill);
  assert(anchor.seq===base && current.headSeq===head && anchor.doneUnixMs<panel.atUnixMs &&
    panel.atUnixMs<=notice.at && BigInt(notice.tail)<=BigInt(head) &&
    Number.isSafeInteger(admitted) && admitted>0 && Math.abs(at-admitted)<=1e6);
  const verified=wire.private_openings.find(e=>e.revision===Number(panel.revision) &&
    e.restart===Number(notice.restart));
  const clock=wire.host_minus_predictor_clock_ms;
  assert(verified && verified.applied===Number(notice.applied) && verified.tail===Number(notice.tail) &&
    verified.admitted_us===admitted && clock.length===2 && clock.every(Number.isFinite) &&
    clock[0]<=clock[1] && wire.actor===anchor.actor && wire.session===anchor.session,
    'unverified preview notice');
  assert.deepEqual(verified.delay_ms,clock.map(d=>notice.at+d-admitted/1000));
  assert.equal(openingPreview(current,panel,current,path),4);
  const later=trace.acks.filter(a=>a.window.ordinal>ordinal);
  const pose=later.find(a=>a.accepted);
  if(!pose)return {excluded:'missing replacement pose'};
  let independent;
  if('independent' in notice){
    const read=notice.independent;
    assert(read && Number.isSafeInteger(read.start) && Number.isSafeInteger(read.end) &&
      read.start>=0 && read.end>read.start && Number.isFinite(read.readUnixMs) &&
      read.readUnixMs<=read.decodedUnixMs && read.decodedUnixMs<=notice.at,
      'invalid independent read');
    const complete=us(read.readUnixMs),decoded=us(read.decodedUnixMs);
    assert(complete+Math.ceil(clock[1]*1000)>=admitted,'independent read before admission');
    independent={bytes:read.end-read.start,read_us:complete,decoded_us:decoded,
      admission_to_read_us:clock.map(d=>complete-admitted+Math.round(d*1000)),
      read_to_decode_us:decoded-complete,decode_to_listener_us:at-decoded};
  }
  if(us(pose.doneUnixMs)<=at)return {excluded:'pose before or tied with notice',
    pose_after_us:us(pose.doneUnixMs)-at,independent};
  assert.equal(notice.applied,base,'changed pose before notice');
  const target=openingIndex(BigInt(base),BigInt(head),4,
    {tail:BigInt(notice.tail),admittedUs:BigInt(notice.admittedUs)},
    {applied:BigInt(base),admittedThrough:BigInt(base)},at,at);
  if(target<=4)return {excluded:'notice does not extend preview'};
  const preview=[];
  for(let i=begin;i<first && samples[i].nowUs<at;i++){
    const s=samples[i];
    assert(s.phase==='projected' && s.index===4 && s.receipt===undefined &&
      s.nowUs>=us(panel.atUnixMs) && ordinal<=s.ordinal && s.ordinal<pose.window.ordinal,
      'unverified preview before receipt');
    const previous=i===begin?ordinal:samples[i-1].ordinal;
    const rejected=later.filter(a=>previous<a.window.ordinal && a.window.ordinal<=s.ordinal);
    assert(previous<=s.ordinal && rejected.every(a=>a.accepted===false && us(a.doneUnixMs)<=s.nowUs));
    assert(!later.some(a=>a.window.ordinal>s.ordinal && us(a.doneUnixMs)<s.nowUs),
      'missing earlier acknowledgement');
    preview.push({index:i,rejected:rejected.length,until_receipt_us:at-s.nowUs,
      endpoint_gap_m:distance(s.foot,path[4])});
  }
  if(!preview.length)return {excluded:'no draw before receipt'};
  const last=preview.at(-1).index;
  if(distance(anchor.feet,samples[last].foot)>.10)
    return {preview,excluded:'camera outside preview radius'};
  assert(last+1<first && samples[last+1].receipt===notice.at && samples[last+1].nowUs>=at,
    'unlinked preview extension');
  // Give the preview any foot within 10 cm of the anchor, even one
  // outside the actual path. Subsequent sweeps get their full caps.
  const targets=[];
  for(let i=first;i<=join;i++){
    const chord=distance(anchor.feet,samples[i].ordinary);
    let needed=chord-.10;
    for(let j=last+1;j<=i;j++)needed-=samples[j].cap_m+.0001;
    // A changed target cannot create more movement time. Reject
    // impossible chords even with extension on the very first draw.
    const all=samples.slice(begin,i+1).reduce((sum,s)=>sum+s.cap_m+.0001,0);
    const impossible=distance(samples[begin-1].foot,samples[i].ordinary)>all;
    let remaining=chord-.10,latest=i+1;
    while(remaining>0 && latest>begin){
      latest--;
      remaining-=samples[latest].cap_m+.0001;
    }
    const deadline=impossible || remaining>0 || latest>i?null:samples[latest].nowUs;
    targets.push({index:i,minimum_gap_m:Math.max(0,needed),impossible,
      latest_extension_draw:deadline===null?null:latest,
      earlier_by_us:deadline===null?null:Math.max(0,at-deadline),
      ...(independent && deadline!==null?{read_from_deadline_us:independent.read_us-deadline}:{}),
      delivery_budget_us:deadline===null?null:clock.map(d=>deadline-admitted+Math.round(d*1000))});
  }
  return {preview,independent,receipt_us:at,pose_after_us:us(pose.doneUnixMs)-at,target,targets};
}

// A straight chord is a necessary distance even when the real sweep
// must turn or avoid the leaf. Recompute from the last held projection
// to distinguish missing travel time from waiting at a known endpoint.
export function returnBounds(samples,begin,first,join){
  assert(0<begin && begin<first && first<=join && join<samples.length);
  const held=[];
  for(let i=begin;i<=join;i++){
    const s=samples[i],prior=samples[i-1];
    const moved=distance(prior.foot,s.foot);
    assert(s.cap_m>=0 && s.cap_m<=4*1.4/60+.0001 && moved<=s.cap_m+.0001);
    if(i>begin && i<first && s.index===prior.index && moved<=.0001)held.push(i);
  }
  const last=held.at(-1)??begin-1;
  function missing(anchor,i){
    const allowance=samples.slice(anchor+1,i+1).reduce((sum,s)=>sum+s.cap_m+.0001,0);
    const chord=distance(samples[anchor].foot,samples[i].ordinary);
    assert(Number.isFinite(chord));
    return Math.max(0,chord-allowance);
  }
  const targets=[];
  for(let i=first;i<=join;i++)
    targets.push({index:i,from_projection_m:missing(begin-1,i),
      after_hold_m:missing(last,i),from_return_m:missing(first-1,i)});
  return {held,targets};
}

// Reconstruct the ordinary camera between the last projected draw and the
// empty window. No display decay runs until the next actual draw.
export function returnTravel(trace,{base,head,path,fill:lateFill},walker,street,gaps) {
  const events=new Map([...trace.steps,...trace.acks].map(e=>[e.window.ordinal,e]));
  const release=trace.acks.find(e=>e.accepted && e.seq===head && !e.window.pending);
  assert(release?.open && release.revision==='3' && !release.window.draining);
  const samples=trace.walkDisplays;
  const first=samples.findIndex(s=>s.ordinal>=release.window.ordinal);
  assert(first>0 && samples[first-1].phase==='projected');
  let begin=first-1;
  while(begin>0 && samples[begin-1].phase==='projected')begin--;
  assert(begin>0);
  const prior=samples[first-1];
  let ordinal=prior.ordinal;
  const pos=()=>events.get(ordinal).after;
  let offset=prior.ordinary.map((x,j)=>x-pos()[j]);
  function advance(end){
    while(ordinal<end){
      const e=events.get(++ordinal);
      for(const k of ['realm','generation','session','actor','ownerEpoch'])assert.equal(e[k],release[k]);
      if(e.headSeq!==undefined){
        offset=offset.map((x,j)=>x+e.before[j]-e.after[j]);
        if(Math.hypot(...offset)>1)offset=[0,0,0];
      }
    }
    assert.equal(ordinal,end);
    return pos().map((x,j)=>x+offset[j]);
  }
  const empty=advance(release.window.ordinal);
  const closed=trace.states.find(e=>e.source==='observe' && e.revision==='4');
  assert(closed && !closed.open && closed.previous.open && closed.previous.revision==='3');
  const panel=e=>({open:e.open,revision:BigInt(e.revision),ownerEpoch:BigInt(e.ownerEpoch)});
  const doorPanel={pose:panel(closed.previous)},p={walker:{doorPanel}},grant=Symbol();
  const view=new WalkCatchupView(walker,street);
  const point=([x,y,z])=>({x,y,z});
  const initial=samples[begin-1].foot;
  view.draw(p,point(initial),null,us(trace.walkFrames[begin-1][0]),2,4,grant);
  const rows=[];
  let previous=empty,projectedCap=0,projectedTravel=0;
  for(let i=begin;i<samples.length;i++){
    const s=samples[i],before=samples[i-1].foot;
    const closing=trace.walkFrames[i][0]>=closed.atUnixMs;
    if(closing && !s.closing){
      assert(!s.phase && i>=first);
      break; // Historical clients cancelled the return at closure.
    }
    if(closing && doorPanel.pose.open)doorPanel.pose=panel(closed);
    assert.equal(Boolean(s.closing),closing);
    const projecting=i<first;
    assert(s.ordinary && (projecting ? s.phase==='projected' && path[s.index] :
      s.phase==='returning' || s.phase==='joined'));
    const row=view.draw(p,point(s.ordinary),projecting?point(path[s.index]):null,s.nowUs,2,4,grant);
    assert.equal(row?.phase,s.phase);
    assert.equal(row.cap_m,s.cap_m);
    assert(Math.hypot(...xyz(row.foot).map((x,j)=>x-s.foot[j]))<.0001,'camera sweep mismatch');
    const travel=distance(before,s.foot);
    assert(travel<=s.cap_m+.0001);
    if(projecting){
      projectedCap+=s.cap_m;
      projectedTravel+=travel;
      continue;
    }
    advance(s.ordinal);
    offset=offset.map(x=>x*Math.exp(-12*s.seconds));
    assert(Math.hypot(...pos().map((x,j)=>x+offset[j]-s.ordinary[j]))<.0001,'ordinary display mismatch');
    const gap=distance(before,s.ordinary),residual=distance(s.foot,s.ordinary);
    rows.push({i,closing,phase:s.phase,target_m:distance(previous,s.ordinary),
      added_gap_m:gap-distance(before,previous),cap_m:s.cap_m,travel_m:travel,
      recovered_m:gap-residual,residual_m:residual});
    if(s.phase==='joined')break;
    previous=s.ordinary;
  }
  assert(rows.length);
  const sum=key=>rows.reduce((total,row)=>total+row[key],0);
  const emptyGap=distance(prior.foot,empty);
  assert(Math.abs(emptyGap+sum('added_gap_m')-sum('recovered_m')-rows.at(-1).residual_m)<1e-8);
  // Retain every original camera sample. Only revisit a target that the
  // previous draw already used. No new input, notice or pose is inferred.
  function fill(intervalUs,allowWork=false){
    const camera=new WalkCatchupView(walker);
    const actor={walker:{doorPanel:{pose:panel(closed.previous)}}};
    const inserted=[];
    camera.draw(actor,point(initial),null,us(trace.walkFrames[begin-1][0]),2,4);
    for(let i=begin;i<first;i++){
      const s=samples[i],target=point(path[s.index]);
      assert(!s.trigger && trace.walkFrames[i][4]<=release.atUnixMs);
      camera.draw(actor,point(s.ordinary),target,s.nowUs,2,4);
      const frame=trace.walkFrames[i];
      const work=allowWork?us(frame[4]-frame[0]):0;
      const stop=Math.min(us(release.atUnixMs)-work,us(trace.walkFrames[i+1][0])-Math.max(16667,work));
      for(let at=Math.max(s.nowUs+intervalUs,us(frame[4])+1);at<stop;at+=Math.max(intervalUs,work)){
        if(distance(xyz(camera.foot),path[s.index])<.0001)break;
        const before=xyz(camera.foot);
        const row=camera.draw(actor,point(s.ordinary),target,at,2,4);
        const moved=distance(before,xyz(row.foot));
        assert(moved<=row.cap_m+.0001);
        inserted.push({after:i,at,travel_m:moved});
        if(moved<.0001)break;
      }
    }
    return {intervalUs,allowWork,inserted,empty_gap_m:distance(xyz(camera.foot),empty)};
  }
  // Keep the original clocks, path indices and ordinary targets. Once joined,
  // the next draw belongs to the live reserve and is outside this replay.
  function limitReplay(limit,projection=limit,returning=limit,slot=null){
    const camera=new WalkCatchupView(walker,street);
    const actor={walker:{doorPanel:{pose:panel(closed.previous)}}};
    camera.draw(actor,point(initial),null,us(trace.walkFrames[begin-1][0]),2,projection,grant);
    const draws=[];
    let join=null,empty_gap_m=null,stop='end';
    for(let i=begin;i<=rows.at(-1).i;i++){
      if(i===first)empty_gap_m=distance(xyz(camera.foot),empty);
      if(slot && slot.after===i-1){
        const {at,after}=slot;
        assert(after>=first-1 && at>us(release.doneUnixMs) && at>samples[after].nowUs &&
          at<samples[i].nowUs && at<us(closed.atUnixMs),'invalid return slot');
        const target=i===first?empty:samples[after].ordinary;
        const before=xyz(camera.foot);
        const row=camera.draw(actor,point(target),null,at,2,4,grant);
        const travel_m=distance(before,xyz(row.foot));
        assert(row.cap_m<=4*1.4/60+.0001 && travel_m<=row.cap_m+.0001);
        draws.push({at,travel_m,residual_m:row.residual_m,phase:row.phase});
        if(row.phase==='joined'){
          stop='inserted';
          break;
        }
      }
      const s=samples[i],before=xyz(camera.foot);
      if(s.closing && actor.walker.doorPanel.pose.open)actor.walker.doorPanel.pose=panel(closed);
      const cap=i<first?projection:returning;
      const row=camera.draw(actor,point(s.ordinary),i<first?point(path[s.index]):null,
        s.nowUs,2,cap,grant);
      if(!row){
        assert(s.closing);
        stop='cancelled';
        break;
      }
      const travel_m=distance(before,xyz(row.foot));
      assert.equal(Boolean(row.closing),Boolean(s.closing));
      assert(row.cap_m<=(s.closing?4:cap)*1.4/60+.0001 && travel_m<=row.cap_m+.0001);
      if(limit===4 && !slot){
        assert.equal(row.phase,s.phase);
        assert(Math.hypot(...xyz(row.foot).map((x,j)=>x-s.foot[j]))<.0001);
      }
      draws.push({i,foot:xyz(row.foot),travel_m,cap_m:row.cap_m,closing:Boolean(s.closing),residual_m:row.residual_m});
      if(row.phase==='joined'){
        join=i;
        stop='joined';
        break;
      }
    }
    assert(empty_gap_m!==null);
    return {limit,projection,returning,join,stop,empty_gap_m,peak_m:Math.max(...draws.map(d=>d.travel_m)),draws};
  }
  const limits=Array.from({length:13},(_,i)=>limitReplay(i+4));
  const projectionOnly=limits.map(({limit})=>limitReplay(limit,limit,4));
  const returnOnly=limits.map(({limit})=>limitReplay(limit,4,limit));
  // Optimistic separate presentation at panel observation, before the
  // first projection. Both sweeps use the same verified preview target.
  function previewSweep(){
    const observation=trace.states.find(e=>e.source==='observe' && e.revision==='3' && e.open);
    const s=samples[begin],at=observation?.atUnixMs;
    if(!(s.index>0 && s.index<=4 && trace.walkFrames[begin-1][4]<=at && us(at)<s.nowUs) ||
       s.receipt!==undefined || s.trigger)return null;
    const anchor=previewAnchor(trace,observation,trace.acks.findLast(e=>e.accepted && e.doneUnixMs<at),lateFill);
    if(openingPreview(anchor,observation,anchor,path)!==s.index ||
       trace.acks.some(e=>e.accepted && e.doneUnixMs>=at && us(e.doneUnixMs)<=s.nowUs))return null;
    const camera=new WalkCatchupView(walker,street);
    const actor={walker:{doorPanel:{pose:panel(closed.previous)}}};
    const target=point(path[s.index]);
    camera.draw(actor,point(initial),null,us(trace.walkFrames[begin-1][0]),2,4,grant);
    const sweep=stamp=>{
      const row=camera.draw(actor,point(s.ordinary),target,stamp,2,4,grant);
      assert.equal(row.phase,'projected');
      return xyz(row.foot);
    };
    const early=sweep(us(at)),next=sweep(s.nowUs);
    assert(Math.hypot(...early.map((x,j)=>x-s.foot[j]))<.0001,'changed preview sweep');
    return {index:begin,target:s.index,early,next,first_m:distance(initial,early),
      second_m:distance(early,next),remaining_m:distance(next,path[s.index])};
  }
  const alternatives=gaps?.flatMap(g=>{
    const candidates=g.at===null?[]:[g];
    if(g.relaxed && g.relaxed.at!==null && g.relaxed.at!==g.at)
      candidates.push({...g.relaxed,after:g.after,relaxedOnly:true});
    return candidates;
  }).map(g=>{
    if(g.at>=us(closed.atUnixMs))return {after:g.after,excluded:'panel closed'};
    const {draws,stop,join}=limitReplay(4,4,4,g);
    const inserted=draws.find(d=>d.at===g.at);
    assert(inserted,'missing return slot');
    return {after:g.after,relaxedOnly:Boolean(g.relaxedOnly),inserted,stop,join};
  });
  return {...(gaps?{alternatives,bounds:returnBounds(samples,begin,first,rows.at(-1).i)}:{}),limits,projectionOnly,returnOnly,extensionSweep:extensionSweep(trace,{base,head,path},walker),previewSweep:previewSweep(),fill:[50000,33334,16667].flatMap(t=>[fill(t),fill(t,true)]),projected:first-begin,projected_cap_m:projectedCap,projected_travel_m:projectedTravel,
    raw_gap_m:distance(prior.foot,release.after),empty_gap_m:emptyGap,
    ideal_gap_lower_m:Math.max(0,distance(initial,empty)-projectedCap-(first-begin)*.0001),
    target_m:sum('target_m'),added_gap_m:sum('added_gap_m'),travel_m:sum('travel_m'),rows};
}
