// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {WalkProjectionTimer,WalkProjectionScheduler} from './walk-projection-timer.js';
import {returnSlot,returnService,previewDispatch,openingReadCoverage,projectionEvents,projectionWakes} from './walk-frame-gaps.mjs';
import {WalkPrediction} from './prediction.js';
import {IdleSweepView,extendOnPose,postNoticePath,directPathWalker} from './walk-idle-sweep.js';
import {WalkChordView,WalkPanelRelease} from './walk-chord-view.js';
import {WalkPacedView,WalkDrainView,WalkCatchupView,WalkOpeningView,streetFootTest,openingPreview} from './walk-drain-view.js';
import {previewPacing,extensionSweep,projectionMovement,projectionSchedule,openingWindow,previewWindow,returnBounds,returnTravel,arrivalBudget,boundedFoot,carriedTarget,cumulativeTail,poseDeadline,poseReceipt,replayFrames,serviceSteps} from './replay-walk-frames.mjs';

const closed={open:false,revision:2n,ownerEpoch:1n};
const open={...closed,open:true,revision:3n};
function capsule() {
  let foot;
  return {doorPanel:{pose:closed},reset(p){foot={x:p.x,y:p.y,z:p.z};},
    move(dx,dz,panel) {
      if(panel.open)foot={...foot,x:foot.x+dx,z:foot.z+dz};
      return foot;
    }};
}
function fixture() {
  const p=new WalkPrediction(capsule(),7n,{x:0,y:0,z:0,applied:0n},{deferRepeats:true});
  for(let i=0;i<48;i++)p.step({forward:1,right:0,heading:0});
  p.walker.doorPanel.pose=open;
  const pose={x:0,y:0,z:-1,applied:8n,admittedThrough:11n};
  p.reconcile(pose);
  const view=new WalkDrainView(capsule());
  view.prepare(p,pose,100);
  return {view,p,pose};
}

test('drain view spends whole steps up to admission without touching the sender',()=>{
  const {p,view}=fixture();
  const offer=()=>{
    let row;
    p.send({sendWalk:(actor,first,inputs)=>{row={actor,first,inputs};}});
    return structuredClone(row);
  };
  const expected=offer();
  assert.equal(view.at(p,99),undefined);
  assert.equal(view.at(p,116).z,-1);
  assert(Math.abs(view.at(p,117).z+1+1.4/60)<1e-10);
  assert(Math.abs(view.at(p,500).z+1+3*1.4/60)<1e-10);
  assert.equal(view.at(p,100).z,-1);
  assert.equal(p.position.z,-1);
  assert.equal(p.pending.length,40);
  assert(p.panelHistory.every(s=>s===closed));
  assert.deepEqual(offer(),expected);
});

test('missing or inconsistent admission and unaccepted poses invalidate a previous view',()=>{
  for(const admittedThrough of [undefined,7n,49n,9]) {
    const {view,p,pose}=fixture();
    pose.admittedThrough=admittedThrough;
    view.prepare(p,pose,100);
    assert.equal(view.at(p,150),undefined);
  }
  const {view,p,pose}=fixture();
  view.prepare(p,{...pose},100);
  assert.equal(view.at(p,150),undefined);
  view.prepare(p,pose,NaN);
  assert.equal(view.at(p,150),undefined);
  const shared=new WalkDrainView(p.walker);
  shared.prepare(p,pose,100);
  assert.equal(shared.at(p,150),undefined);
});

test('closure, lost panel, authority or revision change cannot reuse a path',()=>{
  for(const panel of [undefined,closed,{...open,ownerEpoch:2n},{...open,revision:5n}]) {
    const {p,pose,view}=fixture();
    p.walker.doorPanel.pose=panel;
    assert.equal(view.at(p,150),undefined);
    view.prepare(p,pose,100);
    assert.equal(view.at(p,150),undefined);
    p.walker.doorPanel.pose=open;
    assert.equal(view.at(p,150),undefined);
  }
});

test('new grant, new acknowledgement and drain release discard the path',()=>{
  const {view,p,pose}=fixture();
  assert.equal(view.at(fixture().p,150),undefined);
  view.prepare(p,pose,100);
  p.reconcile({...pose,applied:9n});
  assert.equal(view.at(p,150),undefined);
  view.prepare(p,p.lastPose,125);
  assert(view.at(p,150));
  p.reconcile({...pose,applied:48n,admittedThrough:48n});
  assert(!p.draining);
  assert.equal(view.at(p,150),undefined);
});

test('a zero-length admitted prefix holds only the latest authoritative foot',()=>{
  const {p,pose,view}=fixture();
  pose.admittedThrough=pose.applied;
  view.prepare(p,pose,100);
  assert.equal(view.at(p,10100).z,pose.z);
  assert.equal(view.at(p,Infinity),undefined);
});

test('one unknown or reopened input disqualifies the whole prefix',()=>{
  const {p,pose,view}=fixture();
  for(const old of [undefined,open,{...closed,ownerEpoch:0n}]) {
    p.panelHistory[1]=old;
    view.prepare(p,pose,100);
    assert.equal(view.at(p,150),undefined);
  }
});

test('frame replay checks the observed display interval, ordinal, sender and independent clock bounds',()=>{
  const make=()=>{
    const walker=capsule();
    walker.doorPanel.observe=s=>{walker.doorPanel.pose=s;};
    return walker;
  };
  const id={actor:'7',realm:'page',session:'1',generation:1,ownerEpoch:'1'};
  const steps=Array.from({length:48},(_,i)=>({...id,seq:String(i+1),open:false,revision:'2',
    forward:1,right:0,heading:0,run:false,before:[0,0,0],after:[0,0,0],doneUnixMs:53+i,
    window:{ordinal:i+1,applied:'0',pending:i+1,draining:i===47}}));
  const ack=(at,n,tail,ordinal,z)=>({...id,accepted:true,open:true,revision:'3',doneUnixMs:at,
    packet:{preparedUs:String((at-5)*1000)},seq:String(n),admittedThrough:String(tail),
    feet:[0,0,z],after:[0,0,z],headSeq:'48',
    window:{ordinal,applied:String(n),pending:48-n,draining:n<48}});
  const z=-1+Math.exp(-12*.02);
  const trace={steps,acks:[ack(125,8,11,49,-1),ack(175,48,48,50,-1.15)],
    states:[{...id,revision:'3',open:true,atUnixMs:120}],
    sendCalls:[{cycle:1,atUnixMs:101,offeredEnd:'24',applied:'0',pending:48,deferRepeats:true,desiredSize:1}],
    walkWrites:[{predictor:{cycle:1},first:'1',count:24}],
    walkFrames:[105,145,200].map(t=>[t,t,t,t,t]),
    walkDisplays:[{seconds:.01,foot:[0,0,0],ordinal:48},{seconds:.02,foot:[0,0,z],ordinal:49},
      {seconds:.03,foot:[0,0,-1.15+(z+1.15)*Math.exp(-12*.03)],ordinal:50}]};
  const trial={credit_service:{clock_ms:[-1,1],recorded_path:[
    [50,[0,0,0],0],[120,[0,0,-1],8],[145,[0,0,-1.02],9],[220,[0,0,-1.15],48]]}};
  const run=()=>replayFrames(trial,trace,110,210,make(),make());
  const capture=()=>replayFrames(trial,trace,110,210,make(),make(),{presentation:true});
  const result=capture();
  assert.equal(result.projected.length,1);
  const [draw]=result.projected;
  assert.deepEqual([draw.index,draw.ordinal,draw.seq,draw.age_ms],[1,49,'8',25]);
  assert.equal(draw.path.length,4);
  assert.deepEqual(draw.foot,draw.path[1]);
  assert.deepEqual(draw.path[0],[0,0,-1]);
  assert(draw.path[3][2]<draw.foot[2]);
  // The earlier observation may only spend the closed pose's admission.
  const early=structuredClone(trace);
  Object.assign(early.states[0],{source:'observe',available:true});
  early.acks=[{...ack(108,1,2,49,0),open:false,revision:'2'},ack(125,8,11,50,-1),ack(175,48,48,51,-1.15)];
  early.walkFrames.splice(1,0,[122,122,122,122,122]);
  early.walkDisplays.slice(1).forEach(d=>d.ordinal++);
  early.walkDisplays.splice(1,0,{seconds:.01,foot:[0,0,0],ordinal:49});
  const observe=()=>replayFrames(trial,early,110,210,make(),make(),
    {presentation:true,catchupWalker:make(),openingWalker:make()});
  const opened=observe();
  assert.equal(opened.early.length,1);
  assert.equal(opened.early[0].poseOrdinal,49);
  assert(Math.abs(opened.early[0].foot[2]+1.4/60)<1e-10);
  assert.equal(opened.projected[0].index,2);
  assert.equal(opened.fromOpening[0].index,1);
  assert.equal(opened.bounded[0].index,2);
  early.acks[0].admittedThrough='1';
  assert.deepEqual(observe().early[0].foot,[0,0,0]);
  const delayed=structuredClone(early);
  delayed.acks.splice(1,2,ack(225,8,11,50,-1),ack(275,48,48,51,-1.15));
  delayed.walkFrames=[105,122,220,245,300].map(t=>[t,t,t,t,t]);
  delayed.walkDisplays.splice(2,0,{seconds:.01,foot:[0,0,0],ordinal:49});
  const local=notification=>replayFrames(trial,delayed,110,310,make(),make(),
    {presentation:true,catchupWalker:make(),openingWalker:make(),localWalkers:[make(),make()],notification});
  const predicted=local();
  assert.equal(predicted.localPath.path.length,48);
  assert.deepEqual(predicted.early.map(r=>r.foot),[[0,0,0],[0,0,0]]);
  for(const {limit,draws} of predicted.locals) {
    assert.deepEqual(draws[0].foot,[0,0,0]);
    assert(Math.abs(draws[1].foot[2]+Math.min(limit,6)*1.4/60)<1e-10);
    assert.equal(draws[2].index,predicted.projected[0].index);
    assert.equal(draws[2].target_gap_m,Math.abs(predicted.projected[0].foot[2]-draws[1].foot[2]));
  }
  const notified=local({tail:6n,walker:make()});
  assert.deepEqual(notified.locals,predicted.locals);
  assert.deepEqual(notified.projected,predicted.projected);
  const modes=['paced','direct','paced_hold','direct_hold','paced_extend','direct_extend'];
  assert.deepEqual(notified.notifications.map(r=>[r.index,r.mode,r.limit]),
    [1,2].flatMap(index=>modes.map(mode=>[index,mode,5])));
  const [paced,direct]=notified.notifications;
  const later=notified.notifications[modes.length];
  assert.deepEqual(paced.draws[0].foot,[0,0,0]);
  assert(direct.draws[0].foot[2]<0);
  assert.deepEqual(later.draws[0],predicted.locals[0].draws[0]);
  for(const branch of notified.notifications) {
    assert.deepEqual(branch.draws[1].foot,predicted.localPath.path[5]);
    const goal=branch.mode==='direct_extend'?predicted.projected[0].path[3]:predicted.projected[0].foot;
    assert.equal(branch.draws[2].target_gap_m,Math.abs(goal[2]-branch.draws[1].foot[2]));
  }
  const withUpdates=local({tail:6n,walker:make(),schedules:[
    [[1,'6'],[3,'14'],[3,'10'],[3,'14']], [[1,'6'],[4,'14']]]});
  assert.deepEqual(withUpdates.notifications,notified.notifications);
  assert.deepEqual(withUpdates.projected,predicted.projected);
  assert.equal(withUpdates.cumulative.length,14);
  for(const arm of withUpdates.cumulative) {
    const [prefix]=arm.prefixes;
    const extra=arm.mode==='direct_plus_one_age'?1:arm.mode==='direct_plus_two_age'?2:0;
    assert(Math.abs(arm.draws[0].cap_m-(3+extra)*1.4/60)<1e-10);
    assert(Math.abs(arm.draws[2].cap_m-3*1.4/60)<1e-10);
    assert.equal(prefix.index,3);
    assert.equal(prefix.tail,arm.schedule===0?'14':'11');
    assert.equal(prefix.extra.length,arm.schedule===0?3:0);
    if(arm.schedule===0) {
      const original=predicted.projected[0].path.at(-1);
      assert(Math.abs(prefix.extra[0][2]-original[2]+1.4/60)<1e-10);
    }
    const expected=arm.mode.endsWith('_age')?(arm.schedule===0?'13':'11'):
      arm.mode==='direct_extend'?prefix.tail:'9';
    assert.equal(prefix.seq,expected);
  }
  const waiting=local({tail:6n,walker:make(),schedules:[[[2,'6']]]});
  const opening=waiting.cumulative.find(a=>a.mode==='direct_open_age');
  const standard=waiting.cumulative.find(a=>a.mode==='direct_age');
  assert.deepEqual(standard.draws[0].foot,[0,0,0]);
  assert(Math.abs(opening.draws[0].foot[2]+3*1.4/60)<1e-10);
  assert.deepEqual(opening.draws[1].foot,standard.draws[1].foot);
  assert.deepEqual(opening.prefixes,standard.prefixes);
  const timed=local({tail:6n,walker:make(),admittedUs:100000,
    schedules:[[[2,'6'],[2,'10'],[2,'6']]]});
  const services=timed.cumulative.filter(a=>a.mode.startsWith('service_'));
  assert.deepEqual(services.map(a=>a.draws[1].earlySeq),['8','10','10','10']);
  for(const arm of services) {
    assert.equal(arm.draws[0].earlySeq,'5');
    assert.deepEqual(arm.draws[0].foot,opening.draws[0].foot);
    assert.deepEqual(arm.prefixes,opening.prefixes);
  }
  assert.deepEqual(timed.projected,predicted.projected);
  assert.deepEqual(timed.notifications,notified.notifications);
  const compare=local({tail:6n,walker:make(),admittedUs:100000,baseUs:40000,
    repeats:[[[2,'10']],[[2,'10'],[2,'10']]],receipts:[
    [[2,'10',190000]],[[2,'10',190000],[2,'6'],[2,'10']],[]]});
  assert.deepEqual(compare.receipts.slice(0,3).map(a=>a.draws[1].earlySeq),['10','6','9']);
  for(const [i,arm] of compare.receipts.slice(0,3).entries()) {
    assert.equal(arm.draws[0].earlySeq,'5');
    assert.deepEqual(arm.draws,compare.receipts[i+3].draws);
    assert.deepEqual(arm.prefixes,compare.receipts[i+3].prefixes);
    assert.equal(compare.receipts[i+6].draws[1].earlySeq,'5');
    assert.deepEqual(arm.prefixes,opening.prefixes);
  }
  assert.equal(compare.repeats.length,2);
  for(const arm of compare.repeats) {
    assert.equal(arm.mode,'timestamp_age');
    assert.deepEqual(arm.draws,compare.receipts[0].draws);
    assert.deepEqual(arm.prefixes,compare.receipts[0].prefixes);
  }
  assert.deepEqual(compare.projected,predicted.projected);
  assert.throws(()=>local({tail:6n,walker:make(),schedules:[[[1,'49']]]}));
  for(const tail of [1n,49n])assert.throws(()=>local({tail,walker:make()}));
  assert.equal(delayed.acks[0].admittedThrough,'1');
  delayed.acks[0].admittedThrough='2';
  assert.equal(local().localPath,undefined);
  delete early.acks[0].admittedThrough;
  assert.deepEqual(observe().early,[]);
  early.states[0].session='2';
  assert.throws(observe,/assert/i);
  const report=run();
  assert.deepEqual([result.calls,result.sent],[report.calls,report.sent]);
  assert.equal(report.display_clock,'recorded');
  assert.equal(report.drain.projected,1);
  assert.equal(report.resumed.projected,0);
  assert.equal(report.phases.first.frames,1);
  assert.deepEqual(report.phases.first.fixed,[0,0]);
  assert.deepEqual(report.phases.first.unreachable,[1,1]);
  assert.deepEqual(report.phases.resumed.fixed,[1,1]);
  assert.deepEqual(report.phases.resumed.behind,[1,1]);
  assert.deepEqual(report.phases.resumed.ahead,[0,0]);
  assert(report.drain.limitedExcess.max_m[1]<=1.4/60+1e-10);
  assert(report.drain.travelFloor.p95_m[0]<=report.drain.limited.p95_m[0]);
  assert(report.drain.timed.p95_m[0]<.004 && report.drain.timed.p95_m[1]>.023);
  assert(report.drain.display.p95_m[0]>.78);
  trace.walkDisplays[1].ordinal--;
  assert.throws(capture);
  assert.throws(run);
  trace.walkDisplays[1].ordinal++;
  trace.walkDisplays[1].seconds=.04;
  assert.throws(run);
  trace.walkDisplays[1].seconds=.02;
  trace.walkWrites[0].count=23;
  assert.throws(capture);
  assert.throws(run);
});

test('cumulative admission rejects out-of-window tails and ignores stale updates',()=>{
  const base=9007199254740993n;
  const end=base+48n;
  let cursor=base;
  for(const delta of [6n,4n,6n,12n,2n])cursor=cumulativeTail(cursor,base+delta,base,end);
  assert.equal(cursor,base+12n);
  assert.equal(cumulativeTail(cursor,base+6n,base+14n,end),base+14n);
  assert.throws(()=>cumulativeTail(cursor,end+1n,base,end));
});

test('service clock waits for whole periods and respects the delivered tail',()=>{
  assert.equal(serviceSteps(99999,0,20),5);
  assert.equal(serviceSteps(100000,0,20),6);
  assert.equal(serviceSteps(100000,4,20),10);
  assert.equal(serviceSteps(-1,0,20),4);
  assert.equal(serviceSteps(100000,6,3),3);
  assert.throws(()=>serviceSteps(1,0,49));
});

test('confirmed targets subtract applied commands across advancing poses',()=>{
  const head=9007199254740993n,tail=head+6n;
  const state={pose:{applied:head+4n,admittedThrough:head+9n},preparedMs:100,path:[0,1,2,3,4,5]};
  const at=(mode,elapsed)=>carriedTarget(state,117,mode,head,tail,elapsed);
  assert.deepEqual(at('direct_hold',0),{foot:2,seq:String(tail)});
  assert.equal(at('direct_extend',0).foot,5);
  assert.equal(at('paced_extend',133333).foot,3);
  assert.equal(at('paced_extend',133334).foot,4);
  assert.equal(at('paced_hold',133334).foot,2);
  state.pose.applied=tail+1n;
  state.path=[0,1,2];
  assert.equal(at('direct_hold',0).foot,1);
  assert.equal(at('paced_extend',0).foot,1);
  state.pose.admittedThrough--;
  assert.throws(()=>at('direct_extend',0));
});

test('fractional millisecond clocks preserve exact simulation deadlines',()=>{
  const {p,pose,view}=fixture();
  const prepared=162000/60, due=163000/60;
  view.prepare(p,pose,prepared);
  assert.equal(view.at(p,due-.001).z,-1);
  assert(Math.abs(view.at(p,due).z+1+1.4/60)<1e-10);
});

test('only the walker read establishes receipt, even with reordered split state',()=>{
  const pose={connection:1,lane:'wt-datagram',tick:'9',preparedUs:'5000',index:4,readUnixMs:10};
  const packet={tick:pose.tick,preparedUs:pose.preparedUs,read:pose};
  const sibling={...pose,index:3,readUnixMs:8};
  const reads=[{...sibling,connection:2},{...sibling,preparedUs:'4000'},sibling,pose];
  assert.deepEqual(poseReceipt(reads,packet,7999),{pose:false,siblings:0});
  assert.deepEqual(poseReceipt(reads,packet,8000),{pose:false,siblings:1});
  assert.deepEqual(poseReceipt(reads,packet,9999),{pose:false,siblings:1});
  assert.deepEqual(poseReceipt([pose],packet,10000),{pose:true,siblings:0});
  assert.throws(()=>poseReceipt([sibling],packet,10000));
  assert.throws(()=>poseReceipt([{...pose,readUnixMs:9}],packet,10000));
});

test('earlier delivery preserves processing time and exposes a queue shortfall',()=>{
  assert.deepEqual(arrivalBudget(8000,10,13,[4,7]),
    {read_margin_ms:-2,advance_ms:5,queue_left_ms:[-1,2]});
  assert.equal(arrivalBudget(10000,10,13,[4,7]).advance_ms,3);
  assert.equal(arrivalBudget(13000,10,13,[4,7]).advance_ms,0);
  assert.throws(()=>arrivalBudget(8000,13,10,[4,7]));
});

test('second part replay separates construction, read, callback and usable draw',()=>{
  const read={index:0,tick:'22',preparedUs:'1000',lane:'wt-datagram',readUnixMs:10,bytes:647};
  const trace={datagramReads:[read]};
  const arrival={tick:'22',prepared_us:'1000',read_ms:10,callback_ms:12,read_index:0,seq:'8',
    draws:[{stamp:14000,pose:true,applied:'9'}],candidates:[
      {stamp:6000,recovery_m:[.08,.09],excess_m:[0,0]},
      {stamp:8000,recovery_m:[.09,.10],excess_m:[0,.05]},
      {stamp:14000,recovery_m:[.09,.11],excess_m:[0,.07]}]};
  const quic={candidate_parts:[2],candidate_offers:[24],payload_bytes:647,
    constructed_unix_us:[5000,6000],send_to_packet_ms:[3,5],packet_to_read_ms:[4,5]};
  const trial={callbacks:[{seq:8,state_tick:22,prepared_us:1000,quic}],
    repeat_window:[{tick:20}],credit_service:{clock_ms:[0,0]},before_cut:{p95_m:[.10,.10]}};
  const run=()=>poseDeadline(trial,trace,arrival);
  const result=run();
  assert.equal(result.skipped_ticks,2);
  assert(result.superseded);
  assert.equal(result.read_to_callback_ms,2);
  assert.equal(result.callback_to_draw_ms,2);
  assert.equal(result.before_cut.grade,'pass');
  assert.equal(result.recovery.grade,'uncertain');
  assert.equal(result.latest.budget,'uncertain');
  assert.equal(result.within_step.budget,'short');
  quic.candidate_parts=[1,2];
  assert.throws(run);
  quic.candidate_parts=[2];
  quic.constructed_unix_us=[5000,10001];
  assert.throws(run);
});

test('approach delay preserves the first movement, accepted corrections and at most four hidden steps',()=>{
  const events=Array.from({length:8},(_,i)=>({doneUnixMs:i*10,after:[i,0,0]}));
  assert.deepEqual(boundedFoot(events,70,0),{foot:[7,0,0],hidden:0});
  assert.deepEqual(boundedFoot(events,70,20),{foot:[5,0,0],hidden:2});
  assert.deepEqual(boundedFoot(events,70,100),{foot:[3,0,0],hidden:4});
  assert.equal(boundedFoot(events.slice(0,3),20,100).foot[0],0);
  events[6].accepted=true;
  assert.equal(boundedFoot(events,70,100).foot[0],6);
  assert.throws(()=>boundedFoot(events,69,10));
  assert.throws(()=>boundedFoot(events,70,-1));
});

test('bounded catch-up approaches an unreachable anchor and rejoins across several draws',()=>{
  const {p}=fixture();
  const view=new WalkCatchupView(capsule());
  const point=x=>({x,y:0,z:0});
  const original=structuredClone(p.pending);
  const position=p.position;
  assert.equal(view.draw(p,point(0),undefined,0),undefined);
  const first=view.draw(p,point(0),point(.4),10000);
  assert.equal(first.phase,'projected');
  assert.equal(first.cap_m,2*1.4/60);
  assert(Math.abs(first.foot.x-first.cap_m)<1e-10);
  assert(first.residual_m>.35);
  const ordinary=point(.18);
  const returning=view.draw(p,ordinary,undefined,20000);
  assert.equal(returning.phase,'returning');
  assert(returning.foot.x>first.foot.x && returning.foot.x<ordinary.x);
  assert.equal(view.draw(p,ordinary,undefined,30000).phase,'returning');
  const joined=view.draw(p,ordinary,undefined,40000);
  assert.equal(joined.phase,'joined');
  assert.equal(joined.foot,ordinary);
  assert.equal(view.draw(p,point(.19),undefined,50000),undefined);
  assert.equal(p.position,position);
  assert.deepEqual(p.pending,original);
});

test('a triggered draw can share four correction steps across two frames',()=>{
  const {p}=fixture();
  const point=x=>({x,y:0,z:0});
  function caps(first,second) {
    const view=new WalkCatchupView(capsule());
    view.draw(p,point(0),undefined,0);
    return [view.draw(p,point(0),point(.8),27000,first).cap_m,
      view.draw(p,point(0),point(.8),67000,second).cap_m];
  }
  const ordinary=caps(2,2), early=caps(3,1);
  assert(early[0]>ordinary[0] && early[1]<ordinary[1]);
  assert(Math.abs(ordinary[0]+ordinary[1]-early[0]-early[1])<1e-10);
  assert.throws(()=>caps(4,0),/extra travel/);
});

test('catch-up cannot move through a blocked step or retain a stale controller',()=>{
  const {p}=fixture();
  const foot={x:0,y:0,z:0};
  const walker=capsule();
  walker.move=()=>foot;
  const view=new WalkCatchupView(walker);
  view.draw(p,foot,undefined,1000);
  const blocked=view.draw(p,foot,{...foot,z:1},2000);
  assert.equal(blocked.foot,foot);
  assert.equal(blocked.residual_m,1);
  p.walker.doorPanel.pose=closed;
  assert.equal(view.draw(p,foot,undefined,3000),undefined);
  assert.throws(()=>view.draw(p,foot,undefined,3000),/time/);
  const replacement=fixture().p;
  assert.equal(view.draw(replacement,foot,{...foot,z:1},4000),undefined);
  assert.throws(()=>new WalkCatchupView(p.walker).draw(p,foot,undefined,1000),/independent/);
});

test('one extra full-window prefix after sustained pressure, with a fresh budget after recovery',t=>{
  let now=0;
  t.mock.method(performance,'now',()=>now);
  const p=new WalkPrediction(capsule(),7n,{x:0,y:0,z:0,applied:0n},{deferRepeats:true,retryBlocked:true});
  for(let i=0;i<48;i++)p.step({forward:1,right:0,heading:0});
  const sent=[];
  const session={datagramDesiredSize:0,sendWalk:(_,first,inputs)=>sent.push([now,first,inputs.length])};
  for(now of [0,10,259,260,510])p.send(session);
  session.datagramDesiredSize=1;now=520;p.send(session);
  session.datagramDesiredSize=0;now=530;p.send(session);
  session.datagramDesiredSize=-1;now=780;p.send(session);
  session.datagramDesiredSize=0;now=781;p.send(session);
  p.pending.shift();p.applied++;now=782;p.send(session);
  assert.deepEqual(sent,[[0,1n,24],[260,1n,24],[520,1n,24],[781,1n,24],[782,2n,24]]);
});

function poseSender() {
  const pose={x:0,y:0,z:0,applied:0n};
  const p=new WalkPrediction(capsule(),7n,pose,{deferRepeats:true,sendOnPose:true});
  for(let i=0;i<48;i++)p.step({forward:1,right:0,heading:0});
  const sent=[];
  const session={walkGrant:Symbol(),datagramDesiredSize:1,
    sendWalk:(_,first,inputs)=>sent.push([first,inputs.length])};
  p.send(session);
  return {p,pose,session,sent};
}

test('a full-window acknowledgement moves only one identical timer write',()=>{
  const {p,pose,session,sent}=poseSender();
  session.datagramDesiredSize=0;
  p.reconcileAndSend({...pose,applied:49n},session);
  p.reconcileAndSend({...pose,x:1},session);
  assert.deepEqual(sent,[[1n,24]]);
  p.reconcileAndSend({...pose,applied:6n},session);
  p.reconcileAndSend({...pose,applied:6n},session);
  assert.deepEqual(sent,[[1n,24],[7n,24]]);
  session.datagramDesiredSize=1;
  p.send(session);
  assert.equal(sent.length,2);
  p.send(session);
  assert.deepEqual(sent.at(-1),[7n,24]);
  assert.equal(sent.length,3);
});

test('pose sends respect changed acknowledgements, rejected offers and replaced grants',()=>{
  for(const mode of ['changed','rejected','replaced','other','drained']) {
    const {p,pose,session,sent}=poseSender();
    const send=session.sendWalk;
    if(mode==='rejected')session.sendWalk=()=>false;
    if(mode==='replaced')session.walkGrant=Symbol();
    p.reconcileAndSend({...pose,applied:mode==='drained'?48n:6n},mode==='other'?{...session}:session);
    assert.equal(sent.length,mode==='changed'?2:1);
    if(mode==='changed')p.reconcileAndSend({...pose,applied:9n},session);
    session.sendWalk=send;
    p.send(session);
    if(mode==='drained')assert.equal(sent.length,1);
    else assert.deepEqual(sent.at(-1),[mode==='changed'?10n:7n,24]);
  }
});

test('opening preview uses only the unchanged frozen anchor and the next observed panel',()=>{
  const keys={actor:'1',session:'2',generation:1,realm:'visit',ownerEpoch:'3',available:true};
  const anchor={...keys,accepted:true,open:false,revision:'2',seq:'7',admittedThrough:'7',
    window:{ordinal:11,pending:6,draining:true},feet:[0,0,0]};
  const panel={...keys,source:'observe',open:true,revision:'3'};
  const path=Array.from({length:7},(_,i)=>[i*.02,0,0]);
  const before=structuredClone({anchor,panel,path});
  const index=(patch={},pose=anchor)=>openingPreview(anchor,{...panel,...patch},pose,path);
  assert.equal(index(),4);
  for(const patch of [{open:false},{revision:'4'},{ownerEpoch:'4'},{session:'3'},{actor:'2'},
    {generation:2},{realm:'other'},{available:false},{source:'predict'}])assert.equal(index(patch),0);
  for(const patch of [{accepted:false},{admittedThrough:'8'},{window:{ordinal:12,draining:true}},
    {window:{ordinal:11,draining:false}}])assert.equal(index({},{...anchor,...patch}),0);
  assert.deepEqual({anchor,panel,path},before);
  path[3]=[.10001,0,0];
  assert.equal(index(),2);
  path[1]=[0,NaN,0];
  assert.equal(index(),0);
  path.pop();
  assert.equal(index(),0);
});

function openingFixture() {
  const {p,pose}=fixture();
  pose.admittedThrough=p.applied;
  const view=new WalkOpeningView(capsule());
  const notice={actor:p.entity,epoch:1n,revision:3n,applied:8n,restart:9n,tail:32n,admittedUs:1000000n};
  view.draw(p,p.position,990000);
  return {p,view,notice};
}

function idleOpening(){
  const {p}=openingFixture(),view=new WalkOpeningView(capsule(),undefined,capsule());
  p.walker.doorPanel.pose=closed;
  view.draw(p,p.position,990000);
  p.walker.doorPanel.pose=open;
  view.draw(p,p.position,1100000);
  p.reconcile({x:0,y:0,z:-1.1,applied:10n,admittedThrough:22n});
  const queue=[];
  const schedule=(live=()=>true)=>view.schedulePath(p,live,fn=>queue.push(fn));
  const fire=ms=>queue.shift()({timeRemaining:()=>ms});
  return {p,view,queue,schedule,fire};
}

test('idle prefix coalesces requests, respects admission and preserves the camera sweep',()=>{
  const a=idleOpening(),b=idleOpening();
  a.schedule();a.schedule();
  assert.equal(a.queue.length,1);
  const initial=a.view.travel.foot;
  for(const steps of [8,12,14]){
    a.fire(6);
    assert.equal(a.view.current.path.length,steps+1);
    assert.equal(a.view.travel.foot,initial);
  }
  assert.equal(a.queue.length,0);
  for(const time of [1300000,1500000]){
    assert.deepEqual(a.view.draw(a.p,a.p.position,time),b.view.draw(b.p,b.p.position,time));
  }
  assert.deepEqual(a.view.current.path.slice(0,b.view.current.path.length),b.view.current.path);
});

test('idle prefix drops stale work and leaves synchronous completion available',()=>{
  for(const reason of ['short','grant','panel','drain','head','reset','pose']){
    const {p,view,schedule,fire,queue}=idleOpening(),state=view.current;
    let active=true;
    schedule(()=>active);
    if(reason==='grant')active=false;
    if(reason==='panel')p.walker.doorPanel.pose={...open};
    if(reason==='drain')p.draining=false;
    if(reason==='head')p.pending.pop();
    if(reason==='reset')view.current=undefined;
    if(reason==='pose')p.lastPose.admittedThrough=49n;
    fire(reason==='short'?5.9:10);
    assert.equal(state.path.length,5,reason);
    assert.equal(queue.length,0);
  }
  const {p,view,schedule,fire}=idleOpening();
  schedule();
  const row=view.draw(p,p.position,1300000);
  assert(row.index>4);
  const built=view.current.path.length;
  fire(10);
  assert.equal(view.current.path.length,Math.min(15,built+4));
});

test('incremental opening retains the frozen commands across partial poses and camera sweeps',()=>{
  for(const handler of ['draw','notice']){
    const {p,notice}=openingFixture(),initial=p.position;
    const full=new WalkOpeningView(capsule()),prefix=new WalkOpeningView(capsule(),undefined,capsule());
    const rows=[];
    p.recordOpeningPath=(source,start,end,from,to)=>{
      assert(start<=end);
      rows.push([source,from,to]);
    };
    p.walker.doorPanel.pose=closed;
    for(const v of [prefix,full])v.draw(p,initial,990000);
    assert.deepEqual(rows,[]);
    p.walker.doorPanel.pose=open;
    const draw=at=>{
      assert.deepEqual(prefix.draw(p,p.position,at),full.draw(p,p.position,at));
      assert.deepEqual(prefix.current.path,full.current.path.slice(0,prefix.current.path.length));
    };
    if(handler==='draw')draw(1100000);
    for(const v of [prefix,full])assert(v.accept(p,notice,1150000));
    assert.deepEqual(rows,[[handler,0,4],[handler,0,40]]);
    draw(1150000);
    assert.deepEqual(rows.at(-1),['draw',4,15]);
    draw(1150001);
    assert.equal(rows.length,3);
    p.reconcile({x:0,y:0,z:-1.4,applied:25n,admittedThrough:48n});
    draw(1200000);
    draw(1800000);
    assert.equal(prefix.current.path.length,41);
    assert.equal(prefix.current.inputs,undefined);
    assert.equal(prefix.current.replay,undefined);
    assert.deepEqual(rows.slice(-2),[['draw',15,21],['draw',21,40]]);
    p.walker.doorPanel.pose=closed;
    assert.equal(prefix.draw(p,p.position,1900000),undefined);
    assert.equal(prefix.current,undefined);
  }
});

test('incremental path cannot share collision state with travel or prediction',()=>{
  const {p}=openingFixture();
  const walker=capsule();
  assert.throws(()=>new WalkOpeningView(walker,undefined,walker),/independent/);
  const view=new WalkOpeningView(walker,undefined,p.walker);
  assert.equal(view.path(p),undefined);
});

test('live view draws a bounded preview and one trigger without consuming commands',()=>{
  const {p,view,notice}=openingFixture();
  const original=structuredClone([p.position,p.pending,p.panelHistory,p.offset]);
  const preview=view.draw(p,p.position,1100000);
  assert.equal(preview.index,4);
  assert(Math.abs(preview.foot.z+1)<=.1);
  assert(view.accept(p,notice,1150000));
  assert(!view.accept(p,notice,1150000));
  const result=view.draw(p,p.position,1150000,true);
  assert.equal(result.index,15);
  assert(result.trigger && result.cap_m<=5*1.4/60);
  assert(Math.abs(result.foot.z-preview.foot.z)<=result.cap_m+.0001);
  const next=view.draw(p,p.position,1600000);
  assert.equal(next.index,24);
  assert(Math.abs(next.foot.z-preview.foot.z)<=4*1.4/60+.0001);
  assert.equal(next.cap_m,0);
  assert(view.draw(p,p.position,1650000).foot.z<next.foot.z);
  assert.deepEqual([p.position,p.pending,p.panelHistory,p.offset],original);
  p.reconcile({x:0,y:0,z:-1.4,applied:25n,admittedThrough:48n});
  assert.equal(view.draw(p,p.position,1700000).index,24);
  p.walker.doorPanel.pose=closed;
  assert.equal(view.draw(p,p.position,1800000),undefined);
});

test('wrong grant, panel, sequence, clock and mixed history cannot trigger a draw',()=>{
  for(const change of [{actor:8n},{revision:4n},{epoch:2n},{applied:7n},{restart:10n},
    {tail:8n},{tail:49n},{admittedUs:1n}]) {
    const {p,view,notice}=openingFixture();
    assert(!view.accept(p,{...notice,...change},1100000));
  }
  for(const invalidate of [p=>p.draining=false,p=>p.walker.doorPanel.pose=closed,
    p=>p.panelHistory[0]=open,p=>p.lastPose.admittedThrough=9n]) {
    const {p,notice}=openingFixture();
    invalidate(p);
    assert(!new WalkOpeningView(capsule()).accept(p,notice,1100000));
  }
});

test('releasing the queue cannot spend the inline allowance again',()=>{
  const {p,view,notice}=openingFixture();
  const preview=view.draw(p,p.position,1050000);
  assert(view.accept(p,notice,1100000));
  const insert=view.draw(p,p.position,1100000,true);
  p.reconcile({x:0,y:0,z:-2,applied:48n,admittedThrough:48n});
  assert.equal(p.draining,false);
  const next=view.draw(p,p.position,1150000);
  assert.equal(next.phase,'returning');
  assert.equal(next.cap_m,0);
  assert.deepEqual(next.foot,insert.foot);
  assert(Math.abs(next.foot.z-preview.foot.z)<=4*1.4/60+.0001);
  let row=next;
  for(let i=1;i<=16 && row.phase!=='joined';i++)row=view.draw(p,p.position,1150000+i*30000);
  assert.equal(row.phase,'joined');
  assert.deepEqual(row.foot,p.position);
});

test('a replaced controller cannot inherit the preceding inline correction',()=>{
  const {p,view,notice}=openingFixture();
  assert(view.accept(p,notice,1100000));
  view.draw(p,p.position,1100000,true);
  const {p:other}=openingFixture();
  assert.equal(view.draw(other,other.position,1200000),undefined);
  assert.equal(view.current.notice,undefined);
  assert.equal(view.inline,undefined);
});

test('the first scheduled draw consumes the receipt once without an inline debit',()=>{
  const {p,view,notice}=openingFixture();
  const preview=view.draw(p,p.position,1050000);
  notice.at=1100;
  assert(view.accept(p,notice,1100000));
  assert.equal(view.travel.foot,preview.foot);
  const first=view.draw(p,p.position,1150000);
  assert.equal(first.receipt,notice.at);
  assert.equal(first.trigger,false);
  assert.equal(first.cap_m,4*1.4/60);
  assert.equal(first.index,15);
  const second=view.draw(p,p.position,1180000);
  assert.equal(second.receipt,undefined);
  assert.equal(second.cap_m,first.cap_m);
  assert(second.foot.z<first.foot.z);
});

test('a closure between receipt and animation discards deferred travel',()=>{
  const {p,view,notice}=openingFixture();
  notice.at=1100;
  assert(view.accept(p,notice,1100000));
  p.walker.doorPanel.pose=closed;
  assert.equal(view.draw(p,p.position,1150000),undefined);
  assert.equal(view.current,undefined);
});

test('a frozen camera keeps a 120 ms refresh and resumes on the first opening',()=>{
  const {p}=fixture();
  const view=new WalkOpeningView(capsule());
  p.walker.doorPanel.pose=closed;
  const snapshot=structuredClone([p.position,p.pending,p.panelHistory,p.offset]);
  assert.equal(view.hold(p,0,1,0),false);
  assert.equal(view.hold(p,119.9,1,0),true);
  assert.equal(view.hold(p,120,1,0),false);
  assert.equal(view.hold(p,135,1,0),true);
  p.walker.doorPanel.pose=open;
  assert.equal(view.hold(p,150,1,0),false);
  assert.equal(view.lastClosed,undefined);
  assert.deepEqual([p.position,p.pending,p.panelHistory,p.offset],snapshot);
});

test('camera motion, a changed grant or queue and stale geometry force a fresh draw',()=>{
  const {p}=fixture();
  p.walker.doorPanel.pose=closed;
  const view=new WalkOpeningView(capsule());
  assert.equal(view.hold(p,1,1,0),false);
  assert.equal(view.hold(p,2,2,0),false);
  assert.equal(view.hold(p,3,2,.1),false);
  p.position.z+=.002;
  assert.equal(view.hold(p,4,2,.1),false);
  assert.equal(view.hold(p,5,2,.1),true);
  p.applied++;
  assert.equal(view.hold(p,6,2,.1),false);
  assert.equal(view.hold({...p},7,2,.1),false);
  p.panelHistory[0]=open;
  assert.equal(view.hold(p,8,2,.1),false);
  assert.equal(view.hold(p,9,2,.1),false);
  p.draining=false;
  assert.equal(view.hold(p,10,2,.1),false);
  assert.equal(view.hold(undefined,11,2,.1),false);
});

test('short frozen refresh bounds repeated closed draws and previews without spending a fifth step',()=>{
  for(const ms of [33,60,120]) {
    const {p,view,notice}=openingFixture();
    const snapshot=structuredClone([p.pending,p.position,p.panelHistory]);
    p.walker.doorPanel.pose=closed;
    assert(!view.hold(p,0,0,0,true,ms));
    assert(view.hold(p,ms-.1,0,0,true,ms));
    assert(!view.hold(p,ms,0,0,true,ms));
    p.walker.doorPanel.pose=open;
    assert(!view.hold(p,1000,0,0,true,ms));
    const first=view.draw(p,p.position,1000000);
    assert.equal(first.index,4);
    for(let i=1;i<=3;i++) {
      const now=1000+i*ms;
      assert(view.hold(p,now-.1,0,0,true,ms));
      assert(!view.hold(p,now,0,0,true,ms));
      const next=view.draw(p,p.position,now*1000);
      assert.equal(next.index,4);
      assert.deepEqual(next.foot,first.foot);
    }
    const now=1000+3*ms;
    assert(view.accept(p,notice,now*1000));
    assert(!view.hold(p,now+1,0,0,true,ms));
    assert.deepEqual([p.pending,p.position,p.panelHistory],snapshot);
  }
});

test('near preview holds only the unchanged grant and pose for less than 150 ms',()=>{
  function setup(){
    const {view,p,notice}=openingFixture(),grant=Symbol();
    const hold=(t=1100,g=grant,yaw=0)=>view.hold(p,t,yaw,0,true,150,true,g);
    assert(!hold(1000));
    view.draw(p,p.position,1000000,false,false,grant);
    const target=view.current.path[view.current.preview];
    view.travel.foot={...target,x:target.x+.0004};
    assert(hold(1149));
    return {view,p,notice,hold};
  }
  assert(!setup().hold(1150));
  assert(!setup().hold(1149,Symbol()));
  assert(!setup().hold(1149,null));
  assert(!setup().hold(1149,undefined,1));
  for(const change of [
    ({view})=>{view.travel.foot.y+=.0004;},
    ({view,p,notice})=>assert(view.accept(p,notice,1150000)),
    ({p})=>{p.lastPose={...p.lastPose};},
    ({p})=>{p.lastPose.admittedThrough++;},
    ({p})=>{p.pending.pop();},
    ({p})=>{p.walker.doorPanel.pose=closed;},
  ]){
    const sample=setup();
    change(sample);
    assert(!sample.hold(1149));
  }
  const {p,view}=setup();
  assert(!view.hold(p,1149,0,0,true,150));
});

test('late evidence keeps input callbacks and resumes after the preview refresh',()=>{
  // Relative callback and observation times from the 8N9aof control.
  function replay(near){
    const {view,p,notice}=openingFixture(),grant=Symbol();
    const draws=[],interval=near?150:33;
    function frame(ms){
      if(view.hold(p,1000+ms,0,0,true,interval,near,grant))return;
      const row=view.draw(p,p.position,1000000+Math.round(ms*1000),false,false,grant);
      draws.push([ms,row.index]);
    }
    const pending=p.pending.slice();
    for(const ms of [0,73.4,117.5,171.4])frame(ms);
    assert(view.accept(p,notice,1206700));
    frame(246.6);
    assert.deepEqual(p.pending,pending);
    assert(draws.at(-1)[1]>4);
    return draws.map(([ms])=>ms);
  }
  assert.deepEqual(replay(false),[0,73.4,117.5,171.4,246.6]);
  assert.deepEqual(replay(true),[0,171.4,246.6]);
});

test('preview pacing requires a completed preview and wakes immediately on private evidence',()=>{
  const {p,view,notice}=openingFixture();
  assert.equal(view.hold(p,1000,0,0,true),false);
  view.draw(p,p.position,1000000);
  assert.equal(view.hold(p,1010,0,0,true),true);
  assert(view.accept(p,notice,1020000));
  assert.equal(view.hold(p,1021,0,0,true),false);
  assert.equal(view.hold(p,1022,0,0,true),false);
});

test('a fresh advancing pose cancels preview pacing even before private receipt',()=>{
  const {p,view}=openingFixture();
  assert.equal(view.hold(p,1000,0,0,true),false);
  view.draw(p,p.position,1000000);
  assert.equal(view.hold(p,1010,0,0,true),true);
  p.reconcile({x:0,y:0,z:-1.1,applied:11n,admittedThrough:32n});
  assert.equal(view.hold(p,1020,0,0,true),false);
  assert.equal(view.hold(p,1021,0,0,true),false);
});

test('same-host pose preparation spends only whole steps inside the accepted tail',()=>{
  const {p,view}=openingFixture();
  const next={x:0,y:0,z:-1.1,applied:11n,admittedThrough:22n};
  p.reconcile(next);
  view.observePose(p,next,1000000n);
  view.observePose(p,{...next},1040000n);
  const a=view.draw(p,p.position,1050000);
  assert.equal(a.preparedUs,1000000);
  assert.equal(a.index,10);
  assert.equal(view.draw(p,p.position,1200000).index,14);
  const changed={...next,applied:12n,admittedThrough:30n};
  p.reconcile(changed);
  const b=view.draw(p,p.position,1300000);
  assert.equal(b.preparedUs,undefined);
  assert.equal(b.index,8);
});

test('missing, future and stale pose clocks retain the first-draw fallback',()=>{
  for(const stamp of [undefined,0n,1000000,1n,1200001n,2n**60n]) {
    const {p,view}=openingFixture();
    const next={x:0,y:0,z:-1.1,applied:11n,admittedThrough:30n};
    p.reconcile(next);
    view.observePose(p,next,stamp);
    const a=view.draw(p,p.position,1200000);
    assert.equal(a.preparedUs,undefined);
    assert.equal(a.index,7);
    assert.equal(view.draw(p,p.position,1250000).index,10);
  }
});

test('one opening offer survives pressure and ordinary retries recover a lost suffix',()=>{
  for(const accepted of [true,false]){
    const {p,view,notice}=openingFixture(), calls=[];
    const session={walkGrant:Symbol(),datagramDesiredSize:1,sendWalk(actor,first,inputs){
      calls.push([first,inputs.length]);
      return calls.length!==2 || accepted;
    }};
    assert(!p.armOpeningSuffix(session,notice));
    p.send(session);
    assert(view.accept(p,notice,1150000));
    assert(p.armOpeningSuffix(session,notice));
    session.datagramDesiredSize=0;
    p.send(session);
    session.datagramDesiredSize=1;
    p.send(session);
    assert(!p.armOpeningSuffix(session,notice));
    p.send(session);
    assert.deepEqual(calls,[[9n,24],[33n,16],[9n,24]]);
    assert.deepEqual([p.applied,p.pending.length,p.offeredEnd],[8n,40,32n]);
    p.reconcile({x:0,y:0,z:-1,applied:32n,admittedThrough:32n});
    p.send(session);
    assert.deepEqual(calls.at(-1),[33n,16]);
  }
});

test('opening offer expires with the grant, panel or applied sequence',()=>{
  for(const change of ['grant','panel','applied']){
    const {p,notice}=openingFixture(), calls=[];
    const session={walkGrant:Symbol(),sendWalk(actor,first){calls.push(first);}};
    p.send(session);
    for(const bad of [{actor:99n},{epoch:2n},{tail:33n},{restart:10n}])
      assert(!p.armOpeningSuffix(session,{...notice,...bad}));
    assert(p.armOpeningSuffix(session,notice));
    if(change==='grant')session.walkGrant=Symbol();
    if(change==='panel')p.walker.doorPanel.pose=closed;
    if(change==='applied')p.reconcile({x:0,y:0,z:-1,applied:9n,admittedThrough:32n});
    p.send(session);
    assert.deepEqual(calls,[9n,p.applied+1n]);
  }
});

test('seven-step lead requires an advancing prepared pose and preserves the travel cap',()=>{
  const {p,view}=openingFixture();
  const next={x:0,y:0,z:-1.1,applied:11n,admittedThrough:22n};
  p.reconcile(next);
  view.observePose(p,next,1000000n);
  const a=view.draw(p,p.position,1050000,false,true);
  assert.equal(a.poseLead,7);
  assert.equal(a.index,13);
  assert(a.cap_m<=4*1.4/60);
  assert.equal(view.draw(p,p.position,1200000,false,true).index,14);
  p.reconcile({...next,applied:12n,admittedThrough:30n});
  const b=view.draw(p,p.position,1300000,false,true);
  assert.equal(b.poseLead,undefined);
  assert.equal(b.index,8);
});

function idleFixture(){
  const p={walker:{doorPanel:{pose:closed}},confirmedIdle:true,idle:{stable:true},
    position:{grounded:true,x:0,y:0,z:0},offset:{x:0,y:0,z:0},applied:42n,pending:[],draining:false};
  const view=new WalkOpeningView(capsule()), grant=Symbol();
  const hold=(now,still=true)=>view.holdIdle(p,grant,now,1,0,still);
  return {p,view,grant,hold};
}

test('short idle refresh uses its own boundary and resets when the interval changes',()=>{
  const {p,view,grant}=idleFixture();
  const hold=(now,interval)=>view.holdIdle(p,grant,now,1,0,true,interval);
  const seen=[];
  p.recordIdleFrame=(at,skip,yaw,pitch,interval)=>seen.push([at,skip,interval]);
  assert(!hold(0,50));
  assert(hold(49.9,50));
  assert(!hold(50,50));
  assert(!hold(65,100));
  assert(hold(140,100));
  assert.deepEqual(seen,[[0,false,50],[49.9,true,50],[50,false,50],[65,false,100],[140,true,100]]);
});

test('idle spacing refreshes on a 100 ms boundary and wakes before an input is numbered',()=>{
  const {p,hold}=idleFixture();
  const before=structuredClone(p);
  assert(!hold(0));
  assert(hold(99.9));
  assert(!hold(100));
  assert(hold(115));
  assert(!hold(120,false));
  assert(!hold(130));
  assert(hold(140));
  assert.deepEqual(p,before);
});

test('idle spacing needs an unchanged grounded actor, grant, orientation and closed panel',()=>{
  for(const change of [
    p=>p.walker.doorPanel.pose=open,p=>p.walker.doorPanel.pose={...closed},p=>p.applied++,
    p=>p.idle=undefined,p=>p.idle.stable=false,p=>p.position.grounded=false,p=>p.pending.push({}),
    p=>p.position.x=.001,p=>p.offset.z=.001,p=>p.draining=true,p=>p.confirmedIdle=false]){
    const {p,hold}=idleFixture();
    assert(!hold(1));
    assert(hold(2));
    change(p);
    assert(!hold(3));
  }
  const {p,grant,view,hold}=idleFixture();
  assert(!hold(1));
  assert(!view.holdIdle(p,grant,2,2,0,true));
  assert(!view.holdIdle(p,grant,3,2,.1,true));
  assert(!view.holdIdle(p,Symbol(),4,2,.1,true));
  assert(!view.holdIdle({...p},grant,5,2,.1,true));
  assert(!view.holdIdle(undefined,undefined,6,2,.1,false));
});

function returningCamera() {
  const panel={...closed,revision:4n}, grant=Symbol(), sweeps=[];
  const street=streetFootTest({closed:[[0,0,0],[2,0,0]],open:[[0,0,0],[0,0,2]]},
    {hinge:[0,0,0],size:[2,3,.04]});
  let at;
  const view=new WalkCatchupView({reset(foot){at=foot;},move(dx,dz,pose){
    sweeps.push(pose);
    return at={...at,x:at.x+dx,z:at.z+dz};
  }},street);
  const p={walker:{doorPanel:{pose:open}}};
  const from={x:1,y:0,z:-.5},goal={...from,z:-.83};
  let stamp=0;
  const draw=(target=goal,projection=null,key=grant,actor=p)=>
    view.draw(actor,target,projection,stamp+=100000,2,4,key);
  draw(from);
  assert.equal(draw(goal,from).phase,'projected');
  assert.equal(draw().phase,'returning');
  sweeps.length=0;
  p.walker.doorPanel.pose=panel;
  return {draw,view,p,panel,sweeps,goal};
}

test('a street return sweeps the new closed panel through the exact join',()=>{
  const {draw,view,panel,sweeps,goal}=returningCamera();
  for(const phase of ['returning','returning','joined']){
    const last=view.foot,row=draw();
    assert.equal(row.phase,phase);
    assert.equal(row.closing,true);
    assert(Math.abs(row.foot.z-last.z)<=4*1.4/60+.0001);
  }
  assert.equal(view.foot,goal);
  assert(sweeps.length>8 && sweeps.every(pose=>pose===panel));
  assert.equal(draw(),undefined);
});

test('a closing leaf cancels separated, overlapping or stale camera paths',()=>{
  for(const change of [
    ({draw,goal})=>draw({...goal,z:.6}),
    ({draw,goal})=>draw({...goal,z:-.31}),
    ({draw,view,goal})=>{view.foot={...goal,z:.6};return draw();},
    ({draw,goal})=>draw(goal,goal),
    ({draw,goal})=>draw(goal,null,Symbol()),
    ({draw,p})=>draw(undefined,null,undefined,{...p}),
    ({draw,panel})=>{panel.revision=6n;return draw();},
    ({draw,panel})=>{panel.ownerEpoch=2n;return draw();},
    ({draw,view})=>{view.returning=false;return draw();},
  ]){
    const fixture=returningCamera();
    assert.equal(change(fixture),undefined);
    assert.equal(fixture.draw(),undefined);
    assert.equal(fixture.sweeps.length,0);
  }
  const {draw,p,panel}=returningCamera();
  assert(draw().closing);
  p.walker.doorPanel.pose={...panel};
  assert.equal(draw(),undefined);
});

test('extension at receipt uses only the first source and shares four steps',()=>{
  const step=1.4/60,at=i=>[i*step,0,0];
  const opening={base:'10',head:'30',path:Array.from({length:21},(_,i)=>at(i))};
  const notice={revision:'3',actor:'a',session:'s',epoch:'1',restart:'11',applied:'10',
    tail:'17',admittedUs:'40000',at:100};
  const ack={accepted:true,revision:'3',actor:'a',session:'s',ownerEpoch:'1',open:true,
    previousApplied:'10',seq:'12',headSeq:'30',admittedThrough:'27',packet:{preparedUs:'10000'},doneUnixMs:120};
  const trace={privateOpenings:[notice],acks:[ack],openingPaths:[{}],
    walkFrames:[[50,51,60,61,62],[150,151,154,155,156]],
    walkDisplays:[{phase:'projected',index:4,foot:at(4),nowUs:50000},
      {phase:'projected',index:14,ordinary:at(0),foot:at(8),nowUs:150000}]};
  const run=()=>extensionSweep(trace,opening,capsule());
  const early=run();
  assert.equal(early.source,'notice');
  assert.equal(early.target,7);
  assert(Math.abs(early.inserted[0]-7*step)<1e-8);
  assert(early.combined_m<=4*step+.0001);
  notice.at=130;
  notice.applied='12';
  assert.equal(run().source,'pose');
  assert.equal(run().target,12);
  ack.session='other';
  assert.throws(run);
  ack.session='s';
  ack.doneUnixMs=50;
  assert.equal(run(),null);
});

function projectionHost(p,view){
  const grant=Symbol();
  const visibility=Object.assign(new EventTarget(),{hidden:false});
  const controller=new AbortController(),records=[],queue=[];
  const clock={
    at:1000000,
    nowUs(){return this.at;},
    setTimeout(run,delay){
      queue.push({run,delay,cleared:false});
      return queue.length-1; // Zero is a valid handle.
    },
    clearTimeout(id){queue[id].cleared=true;}
  };
  const page={prediction:p,grant,opening:view.current,graphicsLost:false};
  const scheduler=new WalkProjectionScheduler({clock,read:()=>page,visibility,signal:controller.signal,
    record:row=>records.push(row)});
  function send(at){
    clock.at=at;
    scheduler.sent();
  }
  function wake(at,id=0){
    clock.at=at;
    queue[id].run();
  }
  return {scheduler,page,clock,visibility,controller,records,queue,p,view,grant,send,wake};
}

function scheduledProjection(){
  const {p,view}=openingFixture();
  const host=projectionHost(p,view);
  const {clock,scheduler,send,grant,page,queue}=host;
  for(const at of [1000000,1020000,1040000])send(at);
  clock.at=1050000;
  scheduler.beginFrame();
  const pose={x:0,y:0,z:-1.1,applied:11n,admittedThrough:22n};
  p.reconcile(pose);
  view.observePose(p,pose,1000000n);
  const row=view.draw(p,p.position,clock.at,false,true,grant);
  assert(row.residual_m>=.0001);
  page.opening=view.current;
  clock.at+=8700;
  scheduler.projected(12,1050000,row);
  send(1070000);
  assert.equal(queue.length,1);
  assert.equal(queue[0].delay,1);
  return {...host,row};
}

test('scheduler charges host delay to the last microsecond without moving prediction or camera',()=>{
  for(const [at,outcome] of [[1071000,'dispatch'],[1072411,'dispatch'],[1072412,'veto']]){
    const {p,view,records,wake,send,scheduler}=scheduledProjection();
    const snapshot=()=>JSON.stringify([p,view],(_,v)=>typeof v==='bigint'?String(v):v);
    const before=snapshot();
    wake(at);
    wake(at+1);
    send(at+2);
    scheduler.close();
    assert.equal(snapshot(),before);
    assert.deepEqual(records.map(r=>[r.after,r.at,r.outcome]),[[12,at,outcome]]);
  }
});

test('scheduler reproduces the three archived timer deliveries and the decision margin',()=>{
  // Relative microseconds from frame entry. Only the recorded send
  // completions, queue lengths and measured cost enter the decision.
  const simulate=(work,stamp,calls,delivery)=>{
    const p={walker:{doorPanel:{pose:open}},pending:[],draining:true,resumeAt:0};
    const current={p,head:48n,panel:open,path:[{x:1,y:0,z:0}]};
    const {scheduler,clock,records,queue,send,wake}=projectionHost(p,{current});
    const start=1100000;
    function complete([time,pending]){
      p.pending.length=pending;
      p.applied=48n-BigInt(pending);
      send(start+time);
    }
    complete(calls[0]);
    complete(calls[1]);
    clock.at=start;
    scheduler.beginFrame();
    clock.at+=work;
    scheduler.projected(1,start,{phase:'projected',nowUs:start+stamp,index:0,foot:{x:0,y:0,z:0}});
    complete(calls[2]);
    assert.equal(queue.length,0);
    complete(calls[3]);
    assert.equal(queue[0].delay,1);
    wake(start+delivery);
    assert.equal(records.length,1);
    const [row]=records;
    return [row.outcome,row.cadence.available_us,row.refresh_us,row.at-row.due_us];
  };
  assert.deepEqual(simulate(10300,100,[[-39700,18],[-27700,16],[13000,14],[32400,14]],33400),
    ['veto',7000,10111,0]);
  assert.deepEqual(simulate(6900,0,[[-23500,39],[-500,39],[9100,39],[36200,39]],37421),
    ['veto',5179,9890,221]);
  const pose=late=>simulate(8700,0,[[-53000,28],[-15000,20],[10800,18],[30500,18]],31500+late);
  assert.deepEqual(pose(0),['dispatch',12133,10111,0]);
  assert.deepEqual(pose(1411),['dispatch',10722,8700,1411]);
  assert.deepEqual(pose(1412),['veto',10721,8699,1412]);
  // The recorded free interval ends at +2432 us. Cadence alone
  // would still admit a conflicting callback through +3433 us.
  assert.deepEqual(pose(2433),['veto',9700,7678,2433]);
  assert.deepEqual(pose(3433),['veto',8700,6678,3433]);
});

test('scheduler invalidates on visibility, grant, panel, opening, queue and session changes',()=>{
  const changes=[
    ({visibility:v})=>{v.hidden=true;v.dispatchEvent(new Event('visibilitychange'));v.hidden=false;},
    ({visibility:v})=>{v.hidden=true;},
    ({controller})=>controller.abort(),
    ({page})=>{page.graphicsLost=true;},
    ({page})=>{page.grant=undefined;},
    ({page})=>{page.grant=Symbol();},
    ({page})=>{page.prediction=undefined;},
    ({page})=>{page.prediction={...page.prediction};},
    ({page})=>{page.opening={...page.opening};},
    ({p})=>{p.walker.doorPanel.pose=closed;},
    ({p})=>{p.walker.doorPanel.pose={...open};},
    ({p})=>{p.draining=false;},
    ({p})=>{p.pending.pop();},
    ({scheduler})=>scheduler.close()
  ];
  for(const change of changes){
    const fixture=scheduledProjection();
    const {clock,records,wake,scheduler,queue}=fixture;
    clock.at=1070500;
    change(fixture);
    wake(1071000);
    scheduler.close();
    assert(queue[0].cleared,String(change));
    assert.deepEqual(records.map(r=>r.outcome),['cancel'],String(change));
  }
});

test('scheduler reschedules early wakes and ignores cleared callbacks after replacement',()=>{
  const {clock,records,wake,scheduler,queue,send,row}=scheduledProjection();
  wake(1070999);
  assert.equal(queue[1].delay,1);
  wake(1071000);
  assert.deepEqual(records,[]);
  scheduler.beginFrame();
  assert(queue[1].cleared);
  clock.at=1079700;
  scheduler.projected(13,1071000,{...row,nowUs:1071000});
  send(1090000);
  wake(1091000,1);
  wake(1091000,2);
  assert.deepEqual(records.map(r=>[r.after,r.outcome]),[[12,'cancel'],[13,'dispatch']]);
});

test('a projection timer charges elapsed time and consumes even a veto',()=>{
  function run({delay=0,pending=4,another=false,short=false}={}){
    const timer=new WalkProjectionTimer();
    for(const at of short?[20000,42000]:[0,20000,42000])timer.sent(at,4);
    timer.projected(1,43000,43000,54000,[0,0,0],[.1,0,0]);
    const ticket=timer.sent(60000,pending);
    assert.deepEqual(ticket,{after:1,work_us:11000,due_us:61000});
    if(another)assert.equal(timer.sent(60500,4),undefined);
    const row=timer.deliver(ticket,61000+delay);
    assert.equal(timer.deliver(ticket,62000),undefined);
    assert.equal(timer.sent(80000,4),undefined);
    return row;
  }
  assert.deepEqual(run().cadence,{pending:4,intervals_us:[20000,22000,18000],available_us:11000});
  assert.equal(run().outcome,'dispatch');
  for(const options of [{delay:1},{pending:3},{another:true},{short:true}])
    assert.equal(run(options).outcome,'veto');
  assert.equal(run({short:true}).cadence.available_us,null);
});

test('invalidation cancels an armed draw and a stale callback cannot spend its replacement',()=>{
  const timer=new WalkProjectionTimer(),from=[0,0,0],target=[1,0,0];
  timer.projected(1,0,0,11112,from,target);
  assert.equal(timer.sent(18000,8),undefined);
  timer.invalidate(20000);
  timer.projected(2,20000,20000,30000,target,target);
  assert.equal(timer.sent(38000,8),undefined);
  timer.invalidate(40000);
  timer.projected(3,40000,40000,50000,from,target);
  assert.equal(timer.sent(56666,8),undefined);
  const old=timer.sent(56667,8);
  assert.deepEqual(timer.invalidate(57667),{...old,at:57667,outcome:'cancel'});
  timer.projected(4,57667,57667,65000,from,target);
  const fresh=timer.sent(80000,8);
  assert.equal(timer.deliver(old,81000),undefined);
  assert.throws(()=>timer.deliver(fresh,80999),/early projection/);
  assert.equal(timer.invalidate(81000,true).outcome,'cancel');
  assert.equal(timer.deliver(fresh,81000),undefined);
  assert.equal(timer.sent(92000,8),undefined);
  assert.throws(()=>timer.sent(91000,8),/clock/);
});

test('scheduler starts from the completed window when the accepted pose preceded its fill',()=>{
  const sendCalls=[0,20,40,60].map(t=>({atUnixMs:t,doneUnixMs:t,applied:'7',pending:t<30?19:48}));
  const trace={timeline:{events:[]},pageWork:{rows:[]},sendCalls,
    steps:[{atUnixMs:30,doneUnixMs:31,seq:'55',window:{ordinal:30,pending:48,draining:true,applied:'7'}}],
    acks:[{accepted:true,seq:'7',ownerEpoch:'1',window:{ordinal:1,pending:19},atUnixMs:1,doneUnixMs:2},
      {accepted:true,seq:'55',window:{ordinal:31,pending:0},atUnixMs:82,doneUnixMs:83}],
    walkFrames:[[42,42,42,42,50],[100]],
    walkDisplays:[{phase:'projected',nowUs:42000,foot:[0,0,0],index:0}]};
  const opening={base:'7',ordinal:1,head:'55',path:[[1,0,0]],fill:{ordinal:30,doneUnixMs:31}};
  const run=()=>projectionWakes(trace,opening,{main:'1:2',offset_us:0,delays:[0,2111,2112,21000]},
    WalkProjectionScheduler);
  const rows=run();
  assert.deepEqual(rows.map(([e])=>e.outcome),['dispatch','dispatch','veto','cancel']);
  assert.equal(rows[3][0].at,82000);
  trace.steps[0].window.pending=19;
  assert.throws(run,/strictly equal/);
  trace.steps[0].window.pending=48;
  trace.steps[0].seq='54';
  assert.throws(run);
});

test('event replay respects busy tasks, exact release and frame boundaries',()=>{
  const run=(release,next,events=[])=>projectionEvents({
    timeline:{events},pageWork:{rows:[]},steps:[],
    sendCalls:[0,20,42,60].map(t=>({atUnixMs:t,doneUnixMs:t,pending:4})),
    acks:[{accepted:true,seq:'7',window:{pending:0},atUnixMs:release,doneUnixMs:release}],
    walkFrames:[[43,43,43,43,54],[next]],walkDisplays:[{phase:'projected',nowUs:43000,foot:[0,0,0],index:0}]
  },{head:'7',path:[[1,0,0]]},{main:'1:2',offset_us:10},WalkProjectionTimer);
  const task=(ts,dur)=>({ts,dur,pid:1,tid:2,name:'RunTask',ph:'X'});
  const [decision]=run(80,90);
  assert.equal(decision.outcome,'dispatch');
  assert.deepEqual(run(80,90,[task(61000,4000)]),[decision]);
  const [late]=run(80,90,[task(60990,2000),task(62000,3000)]);
  assert.equal(late.at,65010);
  assert.equal(late.outcome,'veto');
  for(const [release,next] of [[61,90],[80,61]])
    assert.deepEqual(run(release,next),[{after:0,at:61000,work_us:11000,due_us:61000,outcome:'cancel'}]);
});

test('movement searches subsets at one cost and separates completion from presentation',()=>{
  const at=x=>[x,0,0],cap=4*1.4/60;
  const u={after:1,at:40000,work_us:5000,display_lead_us:1},v={...u,after:2,at:140000};
  const one={permille:600,shift_us:0,slots:[u]},both={permille:400,shift_us:0,slots:[u,v]};
  function run(turn,presented=[one]){
    const ordinary=at((turn?-1:3)*cap);
    const trace={acks:[{...open,revision:'3',accepted:true,seq:'7',window:{ordinal:2,pending:0},atUnixMs:300}],
      walkFrames:[0,20,120,320].map(t=>[t,t,t,t,t+5]),
      walkDisplays:[{ordinal:1,foot:at(0)},
        {ordinal:1,foot:at(cap),ordinary,phase:'projected',index:1,nowUs:20000},
        {ordinal:1,foot:at(turn?0:2*cap),ordinary,phase:'projected',index:2,nowUs:120000},
        {ordinal:2,foot:ordinary}]};
    const opening={head:'7',path:[at(0),at(2*cap),at((turn?-1:4)*cap)]};
    return projectionMovement(trace,opening,capsule(),{guarded:{completed:[one,both],presented}}).guarded;
  }
  const {completed,presented}=run(false);
  assert.equal(completed.ordinary.max_work_permille,600);
  assert.deepEqual(completed.ordinary.slots,[u]);
  assert.equal(completed.target.max_work_permille,400);
  assert.deepEqual(completed.target.slots,[u,v]);
  assert.equal(presented.target.max_work_permille,null);
  assert(Math.abs(presented.target.replay.target_gap_m-cap)<1e-8);
  assert.throws(()=>run(false,[{...one,slots:[{...u,display_lead_us:0}]}]),/late movement slot/);
  // Taking the first extra step goes too far to reverse in time.
  const reverse=run(true).completed.target;
  assert.equal(reverse.max_work_permille,400);
  assert.deepEqual(reverse.slots,[v]);
});

test('late originals can hide a useful visible step when both paths finish together',()=>{
  const at=x=>[x,0,0],cap=4*1.4/60,ordinary=at(2*cap);
  const trace={acks:[{...open,revision:'3',accepted:true,seq:'7',window:{ordinal:2,pending:0},atUnixMs:300}],
    walkFrames:[0,20,120,320].map(t=>[t,t,t,t,t+5]),
    walkDisplays:[{ordinal:1,foot:at(0)},
      {ordinal:1,foot:at(cap),ordinary,phase:'projected',index:1,nowUs:20000},
      {ordinal:1,foot:ordinary,ordinary,phase:'projected',index:2,nowUs:120000},
      {ordinal:2,foot:ordinary}]};
  const opening={head:'7',path:[at(0),ordinary,ordinary]};
  const slot={after:1,at:40000,work_us:5000,display_lead_us:1};
  const control={last:1,permille:1000,shift_us:2,slots:[]};
  const copy={...control,permille:600,slots:[slot]};
  const run=visible=>projectionMovement(trace,opening,capsule(),
    {best:{completed:[copy],presented:[copy],visible}}).best;
  const dispatch=proposal=>projectionMovement(trace,opening,capsule(),
    {guarded:{completed:[],presented:[],dispatch:{timer:proposal}}}).guarded.dispatch.timer;
  const replay=dispatch(slot);
  assert.deepEqual(replay.originals,[at(cap),ordinary]);
  assert.deepEqual(replay.inserted[0].foot,ordinary);
  assert.throws(()=>dispatch({...slot,display_lead_us:0}),/late dispatch/);
  const result=run([control,copy]);
  assert.deepEqual(result.presented.target.slots,[]);
  assert.deepEqual(result.visible.target.slots,[slot]);
  assert.deepEqual(result.visible.target.visible_foot,ordinary);
  assert.equal(result.visible.target.control.target_gap_m,cap);
  assert.deepEqual(result.full_cost.target.visible_foot,at(cap));
  const other=run([control,copy,{...control,last:2,shift_us:-2}]);
  assert.equal(other.visible.target.shift_us,-2);
  assert.equal(other.visible.target.control.target_gap_m,0);
  assert.deepEqual(other.visible.target.slots,[]);
  assert.deepEqual(run([{...control,last:0}]).visible.target.visible_foot,at(0));
});

test('extra projection slots use the last selected point and reject overlapping or late work',()=>{
  const at=x=>[x,0,0],cap=4*1.4/60;
  const trace={acks:[{...open,revision:'3',accepted:true,seq:'7',window:{ordinal:2,pending:0},atUnixMs:115}],
    walkFrames:[[0,0,0,0,1],[20,20,20,20,30],[120,120,120,120,130]],
    walkDisplays:[{ordinal:1,foot:at(0)},
      {ordinal:1,foot:at(cap),ordinary:at(3*cap),phase:'projected',index:1,nowUs:20000},
      {ordinal:2,foot:at(3*cap)}]};
  const run=slots=>projectionSchedule(trace,{head:'7',path:[at(0),at(2*cap),at(3*cap)]},capsule(),slots);
  const slot={after:1,at:40000,work_us:18000};
  assert.equal(run([]).target_gap_m,cap);
  const result=run([slot,{...slot,at:58000}]);
  assert(Math.abs(result.ordinary_gap_m-cap)<1e-8);
  assert.equal(result.inserted[1].travel_m,0);
  assert.throws(()=>run([slot,{...slot,at:57999}]),/invalid projection slot/);
  assert.throws(()=>run([{...slot,at:97000}]),/invalid projection slot/);
  assert.throws(()=>run([{...slot,after:2}]),/unmatched projection slot/);
});

test('return callbacks need a single free interval and preserve both boundaries',()=>{
  const tasks=[[35,50],[5,18],[10,25],[27,27],[59,80]];
  assert.deepEqual(returnSlot(10,60,10,tasks),{at:25,longest_us:10,work_us:10});
  assert.equal(returnSlot(10,60,11,tasks).at,null);
  assert.equal(returnSlot(30,20,1,[]).at,null);
  assert.equal(returnSlot(10,60,50,[]).at,10);
  assert.throws(()=>returnSlot(10,60,10,[[25,24]]));
});

test('return service keeps both neighbours and excludes a key-up tie',()=>{
  const link=(index,submit_us,wait_draw_us)=>({index,display_us:submit_us+wait_draw_us+10,
    pipeline:{submit_us,receive_us:2,wait_draw_us,draw_us:3,swap_us:5}});
  const links=[link(0,10,10),link(1,35,1)];
  const slot={at:15},late={at:25};
  assert.deepEqual(returnService(links,0,0,0,39,slot,late),{serial_us:8,service_us:8});
  assert(slot.fits && !late.ordered && !late.fits);
  returnService(links,0,0,0,38,slot);
  assert.equal(slot.margin_us,-1);
  assert(!slot.fits);
  links[1].display_us++;
  assert.throws(()=>returnService(links,0,0,0,39,slot));
});

test('opening read coverage combines clock uncertainty with overlapping page tasks',()=>{
  const read={start:5,end:50,readUnixMs:30,decodedUnixMs:31};
  const trace={privateOpenings:[{session:'1',actor:'2',revision:'3',restart:'8',tail:'9',
    admittedUs:'10000',independent:read,at:32}],timeline:{marks:[0,40]}};
  const proof={start:5,end:50,bytes:45,admission_to_read_ms:[19,21],
    read_to_decode_ms:1,decode_to_listener_ms:1};
  const wire={session:'1',actor:'2',host_minus_predictor_clock_ms:[-1,1],
    private_openings:[{revision:3,restart:8,tail:9,admitted_us:10000,independent:proof}]};
  const aligned={metadata:{spread_us:500},tasks:[[9000,14000],[12000,15000],[20000,32000]]};
  const run=()=>openingReadCoverage(trace,wire,aligned);
  const [row]=run();
  assert.deepEqual(row.busy_us,[13000,17000]);
  assert.equal(row.uncovered_min_us,4000);
  assert.equal(row.largest_uncovered_min_us,4000);
  read.end++;
  assert.throws(run,/unverified independent/);
  read.end--;
  trace.timeline.marks[0]=10;
  assert.throws(run,/outside page measurements/);
});

test('a private callback cannot recover the delay before its task by running earlier inside it',()=>{
  const aligned={metadata:{spread_us:3},tasks:[[98,150],[198,230]]};
  const frames=[[100,110,120,130,148]];
  const target={earlier_by_us:100,latest_extension_draw:0};
  const run=()=>previewDispatch(frames,{receipt_us:200,targets:[target,target]},aligned);
  assert.deepEqual(run(),[{index:0,task_lead_us:100,receipt_after_start_us:[100,104],
    receipt_task_prefix_us:[0,4]}]);
  aligned.tasks.push([197,225]);
  assert.match(run()[0].excluded,/ambiguous/);
});

test('a closed window can fill after its last accepted pose without using rejected feet',()=>{
  const keys={actor:'1',session:'2',generation:1,realm:'visit',ownerEpoch:'3',available:true};
  const panel={...keys,revision:'3',open:true,atUnixMs:65};
  const row=(ordinal,pending)=>({...keys,revision:'2',open:false,atUnixMs:ordinal,doneUnixMs:ordinal+.5,
    window:{ordinal,applied:'10',resumeAt:0,pending,draining:pending===48}});
  const anchor={...row(50,46),seq:'10',admittedThrough:'10',headSeq:'56',accepted:true};
  const steps=Array.from({length:48},(_,i)=>({...row(i<46?i+1:i+5,i+1),seq:String(i+11)}));
  const rejected={...row(53,48),accepted:false,previousApplied:'10',headSeq:'58',feet:[99,0,0]};
  const trace={steps,acks:[anchor,rejected]};
  const original=structuredClone(trace);
  const run=cutoff=>openingWindow(trace,panel,anchor,cutoff);
  assert.deepEqual(run().fill,{ordinal:52,doneUnixMs:52.5,initial:46,added:2});
  assert.equal(run().head,58n);
  assert.deepEqual(trace,original);
  assert.throws(()=>run(52.5),/before full/);
  for(const patch of [{seq:'57'},{ownerEpoch:'8'},{open:true},{revision:'3'},{session:'3'},
      {atUnixMs:51},{window:{...steps[47].window,draining:false}}]){
    const saved=steps[47];
    steps[47]={...saved,...patch};
    assert.throws(()=>run());
    steps[47]=saved;
  }
  rejected.accepted=true;
  assert.throws(()=>run(),/changed pose/);
  rejected.accepted=false;
  steps.splice(46,1);
  assert.throws(()=>run(),/changed closed window/);
});

test('a held preview cannot use server admission before private receipt',()=>{
  const keys={actor:'1',session:'2',generation:1,realm:'visit',ownerEpoch:'3',available:true};
  const anchor={...keys,accepted:true,open:false,revision:'2',seq:'7',admittedThrough:'7',headSeq:'13',
    window:{ordinal:11,pending:6,draining:true},feet:[0,0,0],doneUnixMs:1};
  const panel={...keys,source:'observe',open:true,revision:'3',atUnixMs:5};
  const notice={...keys,epoch:'3',revision:'3',applied:'7',restart:'8',tail:'13',admittedUs:'11000',at:60};
  const path=Array.from({length:7},(_,i)=>[i*.02,0,0]);
  const opening={base:'7',head:'13',ordinal:11,path};
  const pose={accepted:true,doneUnixMs:65,window:{ordinal:13}};
  const rejected={accepted:false,doneUnixMs:30,window:{ordinal:12}};
  const draw=(ordinal,nowUs)=>({ordinal,nowUs,phase:'projected',index:4,foot:path[4],cap_m:.09});
  const trace={acks:[anchor,rejected,pose],states:[panel],privateOpenings:[notice],
    walkDisplays:[{foot:path[0]},draw(11,10000),draw(12,40000),
      {...draw(13,70000),index:6,receipt:60},{nowUs:100000,cap_m:.09,ordinary:[.32,0,0]}]};
  const wire={...keys,host_minus_predictor_clock_ms:[-1,2],private_openings:[
    {revision:3,restart:8,tail:13,admitted_us:11000,applied:7,delay_ms:[48,51]}]};
  const run=()=>previewWindow(trace,opening,1,4,4,wire);
  const proof=run(),[row]=proof.targets;
  assert.equal(proof.target,6);
  assert.deepEqual(proof.preview.map(p=>p.rejected),[0,1]);
  assert.equal(row.latest_extension_draw,2);
  assert.equal(row.earlier_by_us,20000);
  assert.deepEqual(row.delivery_budget_us,[28000,31000]);
  assert(Math.abs(row.minimum_gap_m-.0398)<1e-8);
  assert.equal(proof.independent,undefined);
  notice.independent={start:5,end:42,readUnixMs:38,decodedUnixMs:39};
  assert.deepEqual(run().independent,{bytes:37,read_us:38000,decoded_us:39000,
    admission_to_read_us:[26000,29000],read_to_decode_us:1000,decode_to_listener_us:21000});
  assert.equal(run().targets[0].read_from_deadline_us,-2000);
  notice.independent.decodedUnixMs=61;
  assert.throws(run,/invalid independent read/);
  notice.independent=null;
  assert.throws(run,/invalid independent read/);
  delete notice.independent;
  trace.walkDisplays[4].ordinary[0]=.4;
  assert.equal(run().targets[0].latest_extension_draw,null);
  trace.walkDisplays[2].index=5;
  assert.throws(run,/unverified preview/);
  trace.walkDisplays[2].index=4;
  rejected.accepted=true;
  assert.match(run().excluded,/pose before/);
  rejected.accepted=false;
  wire.private_openings[0].tail=12;
  assert.throws(run,/unverified preview notice/);
});

test('return bounds distinguish a held endpoint from a turn or a repeated moving target',()=>{
  const samples=[0,.09,.09,.09,.18,.27].map((x,i)=>({
    foot:[x,0,0],cap_m:.09,index:i<4?4:8,ordinary:[.35,0,0]}));
  const result=returnBounds(samples,1,5,5);
  assert.deepEqual(result.held,[2,3]);
  const [target]=result.targets;
  assert.equal(target.from_projection_m,0);
  assert(Math.abs(target.after_hold_m-.0798)<1e-8);
  assert(Math.abs(target.from_return_m-.0799)<1e-8);
  samples[4].foot[0]+=.001;
  assert.throws(()=>returnBounds(samples,1,5,5));
});

test('return travel separates the empty-window offset, target motion and available draws',()=>{
  const at=x=>[x,0,0],cap=4*1.4/60;
  const event=(n,x)=>({window:{ordinal:n},after:at(x)});
  const trace={
    states:[{source:'observe',revision:'4',open:false,ownerEpoch:'1',atUnixMs:300,
      previous:{open:true,revision:'3',ownerEpoch:'1'}}],
    steps:[event(1,0),event(3,2*cap)],
    acks:[{...event(2,cap),before:at(0),accepted:true,seq:'7',headSeq:'7',
      atUnixMs:190,doneUnixMs:191,open:true,revision:'3'}],
    walkFrames:[0,50,200].map(t=>[t,t,t,t,t+(t===50?80:1)]),
    walkDisplays:[{ordinal:1,foot:at(0)},
      {ordinal:1,foot:at(cap),ordinary:at(0),phase:'projected',index:1,nowUs:50000,cap_m:cap},
      {ordinal:3,foot:at(1.5*cap),ordinary:at(1.5*cap),phase:'joined',nowUs:200000,
       cap_m:cap,seconds:Math.log(2)/12}]
  };
  const replay=()=>returnTravel(trace,{head:'7',path:[at(0),at(2*cap)]},capsule());
  const r=replay();
  const insert=stamp=>returnTravel(trace,{head:'7',path:[at(0),at(2*cap)]},capsule(),
    undefined,[{after:1,at:null,relaxed:{at:stamp}}]).alternatives;
  const [extra]=insert(195000);
  assert(extra.relaxedOnly);
  assert.equal(extra.inserted.phase,'joined');
  assert.equal(extra.stop,'inserted');
  assert(Math.abs(extra.inserted.travel_m-cap)<1e-8);
  assert.throws(()=>insert(191000),/invalid return slot/);
  assert.throws(()=>insert(200000),/invalid return slot/);
  assert.deepEqual(r.projectionOnly[0],r.limits[0]);
  assert.deepEqual(r.returnOnly[0],r.limits[0]);
  assert.deepEqual(r.projectionOnly[1].draws.map(d=>d.cap_m),[5*(1.4/60),cap]);
  assert.deepEqual(r.returnOnly[1].draws.map(d=>d.cap_m),[cap,5*(1.4/60)]);
  assert.equal(r.limits.length,13);
  assert.equal(r.limits[0].join,2);
  assert.equal(r.limits[0].peak_m,cap);
  assert.equal(r.limits[0].empty_gap_m,r.empty_gap_m);
  // Only six steps fit in 50 ms including the two extra steps and rounding allowance.
  for(const candidate of r.limits.slice(2)){
    assert.equal(candidate.draws[0].cap_m,6*1.4/60);
    assert(Math.abs(candidate.peak_m-1.5*cap)<1e-8);
    assert.equal(candidate.join,2);
  }
  assert.equal(r.raw_gap_m,0);
  assert.equal(r.empty_gap_m,cap);
  assert.equal(r.rows[0].phase,'joined');
  assert(Math.abs(r.added_gap_m+cap/2)<1e-8);
  assert.equal(r.fill[0].inserted.length,1);
  assert.equal(r.fill[1].inserted.length,0);
  assert.equal(r.previewSweep,null);
  const identity={realm:'a',actor:'1',generation:'1',session:'1',ownerEpoch:'1',available:true};
  trace.states.unshift({...identity,source:'observe',revision:'3',open:true,atUnixMs:20});
  assert.equal(replay().previewSweep,null);
  trace.acks.unshift({...identity,revision:'2',open:false,seq:'6',admittedThrough:'6',feet:at(cap),
    accepted:true,doneUnixMs:10,window:{pending:1,ordinal:0,draining:true}});
  const preview=returnTravel(trace,{head:'7',path:[at(cap),at(2*cap)]},capsule()).previewSweep;
  assert.equal(preview.index,1);
  assert(Math.abs(preview.second_m-cap)<1e-8);
  assert(preview.remaining_m<1e-8);
  trace.states.shift();
  trace.acks.shift();
  trace.walkDisplays[2].seconds=0;
  assert.throws(replay,/ordinary display mismatch/);
  trace.walkDisplays[2].foot=at(2*cap);
  assert.throws(replay,/camera sweep mismatch/);
});

test('preview replay isolates residual and interval and drops incomplete evidence',()=>{
  const path=Array.from({length:9},(_,i)=>[i*1.4/60,0,0]);
  const identity={actor:'a',realm:'r',generation:'1',ownerEpoch:'1',session:'s',available:true};
  const anchor={...identity,open:false,revision:'2',accepted:true,doneUnixMs:1,seq:'10',headSeq:'18',
    admittedThrough:'10',feet:path[0],after:path[0],window:{ordinal:1,pending:8,draining:true,applied:'10'}};
  const sample=(index,nowUs)=>({ordinal:1,phase:'projected',index,ordinary:path[0],foot:path[index],
    renderer:{camera:{rotation:[0,0,0,1]}},nowUs});
  const trace={states:[{...identity,source:'observe',open:true,revision:'3',atUnixMs:10}],
    acks:[anchor],steps:[],privateOpenings:[{revision:'3',at:205}],heldFrames:[],
    walkFrames:[[0],[50],[130],[210]],walkDisplays:[{foot:path[0]},sample(4,50000),sample(4,130000),sample(8,210000)]};
  const run=()=>previewPacing(trace,{base:'10',head:'18',path},capsule());
  assert.deepEqual(run().arms.map(a=>a.skipped),[[],[],[2],[2]]);
  trace.walkDisplays[0].foot=[-.0004,0,0];
  trace.walkDisplays[1].foot=[path[4][0]-.0004,0,0];
  const result=run();
  assert.deepEqual(result.arms.map(a=>a.skipped),[[],[],[],[2]]);
  assert.ok(Math.abs(result.arms[3].extension_change_m-.0004)<1e-6);
  trace.walkDisplays[2].renderer.camera.rotation=[0,1,0,0];
  assert.ok(run().arms.every(a=>!a.skipped.length));
  trace.heldFrames.push({open:true,index:3});
  assert.match(run().excluded,/missing display/);
});

function pacedPage(delay=10) {
  const view=new WalkPacedView([[0,0,0],[1,0,0]]);
  const grant=Symbol(),input={forward:1,right:0,heading:0};
  const p=new WalkPrediction(capsule(),7n,{x:0,y:0,z:0,applied:0n});
  p.replayFeet=[];
  const sweeps=[];
  p.walker.sweepDisplay=(from,to)=>{
    sweeps.push([from,to]);
    return p.walker.doorPanel.pose.open?to:from;
  };
  for(let i=0;i<48;i++)p.step(input);
  p.walker.doorPanel.pose=open;
  const pose={x:0,y:0,z:-.2,applied:8n,admittedThrough:11n};
  const ordinary={x:0,y:0,z:-.5};
  const draw=(now,keys=input,token=grant)=>view.draw(p,ordinary,keys,now,token);
  view.draw(p,{...ordinary,z:0},input,1000,grant);
  p.reconcile(pose);
  view.accept(p,pose,1000000n,1000+delay,grant);
  return {view,p,pose,grant,sweeps,ordinary,draw};
}

test('paced entry follows saved closed collisions and carries the budget across release',()=>{
  const {p,draw,ordinary,sweeps}=pacedPage();
  const saved=structuredClone([p.pending,p.panelHistory,p.position,p.offset]);
  assert.equal(p.replayFeet.length,6);
  assert.ok(p.replayFeet.every(f=>f.z===-.2));
  assert.equal(draw(1050).z,-4*1.4/60);
  assert.equal(draw(1100).z,-8*1.4/60);
  assert.equal(draw(1150).z,-.2);
  assert.deepEqual([p.pending,p.panelHistory,p.position,p.offset],saved);
  p.reconcile({...ordinary,applied:48n});
  assert.equal(draw(1160).z,-.2-.028);
  for(let t=1210;t<=1360;t+=50)draw(t);
  const count=sweeps.length;
  assert.equal(draw(1400),ordinary);
  assert.equal(sweeps.length,count);
});

test('closure clips from the last shown foot and checks again until clear',()=>{
  const {p,draw,ordinary,sweeps}=pacedPage();
  const shown=draw(1050);
  p.walker.doorPanel.pose={...closed,revision:4n};
  assert.equal(draw(1100),shown);
  assert.equal(draw(1150),shown);
  assert.deepEqual(sweeps.at(-1),[shown,ordinary]);
  p.walker.doorPanel.pose={...open,revision:5n};
  assert.equal(draw(1200),ordinary);
});

test('reversal stops pacing, a new grant discards the old path',()=>{
  const {draw,ordinary,sweeps}=pacedPage();
  const shown=draw(1050);
  assert.equal(draw(1060,{forward:-1,right:0,heading:0}),ordinary);
  assert.deepEqual(sweeps.at(-1),[shown,ordinary]);
  const next=pacedPage();
  next.draw(1050);
  assert.equal(next.draw(1060,undefined,Symbol()),next.ordinary);
  assert.equal(next.sweeps.length,1);
});

test('late ACK bypasses pacing and a stale draw projects zero steps',()=>{
  const late=pacedPage(700);
  assert.equal(late.draw(1710),late.ordinary);
  const {p,draw,view,pose,grant}=pacedPage();
  for(const foot of p.replayFeet)foot.z=-.4;
  view.accept(p,pose,1110000n,1110,grant);
  draw(1050);draw(1100);
  assert.equal(draw(1150),pose);
});

function chordPage(mode='chord') {
  const View=['release','project'].includes(mode)?WalkPanelRelease:WalkChordView;
  const view=new View([[0,0,0],[1,0,0]],mode);
  const p={walker:capsule(),draining:true},grant=Symbol(),input={forward:1,right:0,heading:0};
  const calls=[];
  p.walker.sweepDisplay=(from,to)=>{
    calls.push({from,to,panel:p.walker.doorPanel.pose});
    return p.walker.doorPanel.pose.open?to:from;
  };
  const draw=(z,keys=input,token=grant,now)=>view.draw(p,{x:.5,y:0,z},keys,token,now);
  draw(.3);
  p.walker.doorPanel.pose=open;
  return {view,p,draw,calls,grant};
}

function projectPage(mode='project') {
  const page=chordPage(mode), {view,p,grant}=page;
  p.pending=Array.from({length:6},()=>({forward:1,right:0,heading:0,run:false}));
  const accept=(applied,z,admittedThrough)=>{
    p.applied=applied;
    p.lastPose={x:.5,y:0,z,applied,admittedThrough};
    view.accept(p,p.lastPose,grant);
  };
  accept(10n,.30,14n);
  accept(12n,.26,16n);
  return {...page,accept};
}

test('projection advances only the swept display and respects the admitted prefix',()=>{
  const {draw,p,view,calls,grant,accept}=projectPage();
  const saved=structuredClone(p.pending);
  view.accept(p,p.lastPose,grant);
  assert.ok(Math.abs(draw(.28).z-.20)<1e-9);
  assert.equal(view.marker.projected,true);
  assert.equal(calls.length,1);
  assert.deepEqual(p.pending,saved);
  assert.equal(p.applied,12n);
  assert.equal(p.lastPose.z,.26);
  accept(14n,.22,15n);
  assert.ok(Math.abs(draw(.26).z-.20)<1e-9);
  accept(16n,.02,20n);
  draw(.22);
  assert.ok(Math.abs(draw(.22).z-1e-6)<1e-9);
  assert.equal(draw(-.01).z,-.01);
  assert.equal(view.marker.projected,false);
  const control=projectPage('release');
  assert.equal(control.draw(.28).z,.28);
  assert.equal(control.view.marker.projected,undefined);
});

test('projection discards invalid receipts, stopped motion and changed replicas',()=>{
  for(const reason of ['missing','empty','future','reverse','stationary','pending','stop','turn','drained',
                       'closed','revision','owner','grant','pose','applied','predictor','blocked']){
    const {draw,p,view,grant,accept}=projectPage();
    let input,token=grant;
    if(reason==='missing')accept(13n,.24,undefined);
    if(reason==='empty')accept(13n,.24,13n);
    if(reason==='future')accept(13n,.24,20n);
    if(reason==='reverse')accept(13n,.27,14n);
    if(reason==='stationary')accept(13n,.26,14n);
    if(reason==='pending')p.pending[1].forward=0;
    if(reason==='stop')input={forward:0,right:0,heading:0};
    if(reason==='turn')input={forward:-1,right:0,heading:0};
    if(reason==='drained')p.draining=false;
    if(reason==='closed'){p.walker.doorPanel.pose=closed;p.walker.sweepPanel=from=>from;}
    if(reason==='revision')p.walker.doorPanel.pose={...open,revision:5n};
    if(reason==='owner')p.walker.doorPanel.pose={...open,ownerEpoch:2n};
    if(reason==='grant')token=Symbol();
    if(reason==='pose')p.lastPose={...p.lastPose};
    if(reason==='applied')p.applied++;
    if(reason==='predictor')view.draw({...p},{x:.5,y:0,z:.28},{forward:1,right:0,heading:0},token);
    if(reason==='blocked')p.walker.sweepDisplay=from=>from;
    const foot=draw(.28,input,token);
    assert.equal(view.marker.projected,reason==='blocked',reason);
    assert.equal(foot.z,['closed','blocked'].includes(reason)?.30:.28,reason);
  }
});

test('active projection ends on input release without reusing the old pair',()=>{
  for(const forward of [0,-1]){
    const {draw,view}=projectPage();
    draw(.28);
    assert.equal(view.marker.projected,true);
    draw(.28,{forward,right:0,heading:0});
    assert.equal(view.marker.projected,false);
    draw(.28);
    assert.equal(view.marker.projected,false);
  }
});

test('panel release follows the last guarded foot and reaches the confirmed station once',()=>{
  const {draw,p,view,grant}=chordPage('release');
  p.walker.doorPanel.pose=closed;
  p.walker.sweepPanel=from=>from;
  assert.equal(draw(.18).z,.3);
  p.walker.doorPanel.pose=open;
  assert.ok(Math.abs(draw(.17).z-.2)<1e-10);
  p.applied=12n;
  p.lastPose={x:.5,y:0,z:-.004,applied:p.applied};
  view.accept(p,p.lastPose,grant);
  assert.ok(Math.abs(draw(-.3).z+.004)<1e-10);
  assert.ok(Math.abs(view.marker.budget-.204)<1e-10);
  p.draining=false;
  assert.ok(Math.abs(draw(-.14).z+.104)<1e-10);
  assert.equal(view.marker.budget,.1);
  assert.equal(draw(-.14).z,-.14);
  assert.equal(draw(-.4).z,-.4);
  assert.equal(view.marker.active,false);
});

test('release rejects stale confirmations, new grants and discontinuous revisions',()=>{
  for(const stale of ['pose','grant','revision','owner','applied','outside']){
    const {draw,p,view,grant}=chordPage('release');
    if(stale==='revision')p.walker.doorPanel.pose={...open,revision:5n};
    if(stale==='owner')p.walker.doorPanel.pose={...open,ownerEpoch:2n};
    p.applied=4n;
    p.lastPose={x:.5,y:0,z:-.3,applied:4n};
    view.accept(p,p.lastPose,grant);
    if(stale==='pose')p.lastPose={...p.lastPose};
    if(stale==='applied')p.applied++;
    const reset=['grant','owner','revision'].includes(stale);
    const z=draw(-.4,undefined,stale==='grant'?Symbol():grant).z;
    assert.ok(Math.abs(z-(reset?-.4:.2))<1e-9);
    if(!reset){
      const next=draw(-.4).z;
      assert.ok(Math.abs(next-(stale==='outside'?-.01:.1))<1e-9);
    }
  }
});

test('chord cap spends one horizontal budget per draw through drain and key release',()=>{
  const {draw,p,calls,view}=chordPage();
  assert.ok(Math.abs(draw(-.04).z-.2)<1e-10);
  p.draining=false;
  const idle={forward:0,right:0,heading:0};
  assert.ok(Math.abs(draw(-.04,idle).z-.1)<1e-10);
  assert.ok(Math.abs(draw(-.04,idle).z)<1e-10);
  assert.equal(draw(-.04,idle).z,-.04);
  assert.equal(view.last.adjusted,false);
  assert.equal(draw(-.04,idle).z,-.04);
  assert.equal(calls.length,4);
  assert(calls.every(({from,to})=>Math.abs(to.z-from.z)<=.1));
});

test('chord view cancels on reversal and sweeps a closed return until clear',()=>{
  const reverse=chordPage();
  const shown=reverse.draw(-.15);
  assert.equal(reverse.draw(.5,{forward:-1,right:0,heading:0}).z,.5);
  assert.equal(reverse.calls.at(-1).from,shown);
  assert(!reverse.view.last.active);
  const {p,draw,calls}=chordPage();
  const last=draw(-.15);
  p.walker.doorPanel.pose={...closed,revision:4n};
  assert.equal(draw(-.15),last);
  assert.equal(draw(-.15),last);
  assert.equal(calls.at(-1).from,last);
  assert.equal(calls.at(-1).panel.open,false);
});

test('chord view requires the same grant, epoch and consecutive opening',()=>{
  for(const panel of [{...open,ownerEpoch:2n},{...open,revision:5n}]) {
    const {draw,p,calls}=chordPage();
    p.walker.doorPanel.pose=panel;
    assert.equal(draw(-.4).z,-.4);
    assert.equal(calls.length,0);
  }
  const {draw,calls}=chordPage();
  draw(-.3);
  assert.equal(draw(-.5,undefined,Symbol()).z,-.5);
  assert.equal(calls.length,1);
});

test('chord view keeps a clipped mesh point and rejects over-budget slides',()=>{
  const {p,draw}=chordPage();
  p.walker.sweepDisplay=(from,to)=>({...to,z:.26});
  assert.equal(draw(-.1).z,.26);
  p.walker.sweepDisplay=(from,to)=>({...to,x:.9});
  assert.equal(draw(-.1).z,.26);
  p.walker.sweepDisplay=(from,to)=>to;
  assert.ok(Math.abs(draw(-.1).z-.16)<1e-10);
});

function expiringPage(hint=10n,at=1000000n,mode='expiring') {
  const page=chordPage(mode);
  const {p,view,grant}=page;
  p.pending=Object.freeze([1,2,3]);
  p.applied=10n;
  p.lastPose=Object.freeze({x:.5,y:0,z:.25,applied:10n,admittedThrough:hint});
  view.accept(p,p.lastPose,at,1010,grant);
  return {...page,show:(now,keys,token)=>page.draw(-.1,keys,token,now)};
}

test('empty tail expires after the inclusive frozen budget without pulling back',()=>{
  const {view,show,p}=expiringPage();
  assert.equal(show(1050).z,.25);
  assert(view.last.held);
  assert.equal(show(1050).z,.25);
  assert.ok(Math.abs(show(1050.001).z-.15)<1e-9);
  assert(!view.last.held);
  assert.deepEqual(p.pending,[1,2,3]);
  assert.equal(p.applied,10n);
});

test('missing, future, stale and nonempty hints leave the cap alone',()=>{
  for(const page of [expiringPage(null),expiringPage(11n),expiringPage(9n),
      expiringPage(10n,null),expiringPage(10n,1011000n),expiringPage(10n,959999n)]) {
    assert.ok(Math.abs(page.show(1020).z-.2)<1e-9);
    assert(!page.view.last.held);
  }
  const {view,show,p,grant}=expiringPage();
  p.lastPose={...p.lastPose,admittedThrough:undefined};
  view.accept(p,p.lastPose,1010000n,1015,grant);
  show(1020);
  assert(!view.last.held);
});

test('release, reversal, closure, grant replacement and clock regression cancel an active hold',()=>{
  for(const stop of ['release','reverse','close','grant','clock']) {
    const {view,show,p}=expiringPage();
    assert.equal(show(1020).z,.25);
    if(stop==='release')p.draining=false;
    if(stop==='close')p.walker.doorPanel.pose={...closed,revision:4n};
    const foot=show(stop==='clock'?1019:1030,stop==='reverse'?{forward:-1}:undefined,
      stop==='grant'?Symbol():undefined);
    assert(!view.last.held);
    assert.equal(view.anchor,undefined);
    if(stop==='close')assert.equal(foot.z,.25);
    if(stop==='release')assert.ok(Math.abs(foot.z-.15)<1e-9);
  }
});

test('a later confirmed point behind the shown foot cannot pull the eye back',()=>{
  const {p,view,grant,show}=expiringPage();
  const shown=show(1020);
  p.lastPose={...p.lastPose,z:.4};
  view.accept(p,p.lastPose,1021000n,1022,grant);
  assert.equal(show(1023),shown);
  assert(view.last.held);
  assert.ok(show(1072).z<shown.z);
  assert(!view.last.held);
});

test('combined waits for a clipped forward draw before spending full admission',()=>{
  const {show,view,p}=expiringPage(13n,1000000n,'combined');
  assert.ok(Math.abs(show(1020).z-.2)<1e-9);
  assert.equal(view.last.budget,.1);
  assert(view.last.clipped);
  assert.ok(Math.abs(show(1050).z-.05)<1e-9);
  assert.equal(view.last.budget,.15);
  assert.ok(Math.abs(show(1050.01).z+.05)<1e-9);
  assert.equal(view.last.budget,.1);
  assert.deepEqual(p.pending,[1,2,3]);
  assert.equal(p.applied,10n);
});

test('combined uses confirmed distance after release and clears permission on new grant',()=>{
  const {p,view,grant,show}=expiringPage(13n,1000000n,'combined');
  p.draining=false;
  p.lastPose={...p.lastPose,z:.1,admittedThrough:undefined};
  view.accept(p,p.lastPose,undefined,1015,grant);
  assert.ok(Math.abs(show(1020).z-.15)<1e-9);
  assert.equal(view.last.budget,.15);
  show(1025,undefined,Symbol());
  assert.equal(view.confirmed,undefined);
  assert(!view.last.active);
});

test('combined falls back on missing, partial and invalid permission after clipping',()=>{
  for(const hint of [undefined,11n,14n]) {
    const {p,view,grant,show}=expiringPage(13n,1000000n,'combined');
    show(1020);
    p.lastPose={...p.lastPose,admittedThrough:hint};
    view.accept(p,p.lastPose,1010000n,1021,grant);
    show(1025);
    assert.equal(view.last.budget,.1);
    assert(!view.last.held);
  }
});

test('combined clears the streak at a held target, then cancels on closure or reversal',()=>{
  for(const close of [false,true]) {
    const {p,view,grant,show}=expiringPage(13n,1000000n,'combined');
    show(1020);
    p.lastPose={...p.lastPose,z:.18,admittedThrough:10n};
    view.accept(p,p.lastPose,1010000n,1021,grant);
    assert.equal(show(1022).z,.18);
    assert(view.last.held && !view.last.clipped);
    p.lastPose={...p.lastPose,admittedThrough:13n};
    view.accept(p,p.lastPose,1015000n,1023,grant);
    const foot=show(1024);
    assert.equal(view.last.budget,.1);
    if(close)p.walker.doorPanel.pose={...closed,revision:4n};
    const returned=show(1025,close?undefined:{forward:-1});
    if(close)assert.equal(returned,foot);
    assert(!view.last.active && !view.anchor && !view.confirmed);
  }
});

function idleSweep(){
  const walker=capsule(),p={walker:capsule()},grant={},queue=[];
  const from={x:0,y:0,z:0},target={x:.25,y:0,z:0};
  p.walker.doorPanel.pose={...open};
  const move=walker.move;
  let moves=0;
  walker.move=(...args)=>{moves++;return move(...args);};
  const view=new IdleSweepView(walker),control=new WalkCatchupView(capsule());
  for(const v of [view,control])v.draw(p,from,null,1000,2,4,grant);
  const scene={current:{}};
  const schedule=()=>view.schedule(target,()=>scene.current,fn=>queue.push(fn));
  const fire=(ms=6)=>queue.shift()({timeRemaining:()=>ms});
  const args=[p,from,target,17667,2,4,grant];
  return {view,control,queue,p,grant,from,target,scene,schedule,fire,args,moves:()=>moves};
}

test('idle camera sweep charges no live moves and retains the actual clock and return',()=>{
  const {view,control,queue,schedule,fire,args,moves,p,from,grant}=idleSweep();
  schedule();schedule();
  assert.equal(queue.length,1);
  fire();
  assert.equal(moves(),4);
  assert.equal(view.foot,from);
  assert.equal(view.stamp,1000);
  assert.deepEqual(view.draw(...args),control.draw(...args));
  assert(view.used);
  assert.equal(view.stamp,17667);
  assert.equal(moves(),4);
  assert.deepEqual(view.draw(p,from,null,19000,0,4,grant),control.draw(p,from,null,19000,0,4,grant));
  assert(!view.used);
});

test('idle sweep invalidation always follows the synchronous camera',()=>{
  for(const reason of ['short','late','scene','inactive','foot','target','changedPoint','panel',
    'revision','epoch','closed','grant','predictor','source','inline','cap','return']){
    const {view,control,schedule,fire,args,moves,scene,from,target,p}=idleSweep();
    schedule();
    if(reason!=='late')fire(reason==='short'?5.99:8);
    if(reason==='scene')scene.current={};
    if(reason==='inactive')scene.current=null;
    if(reason==='foot')from.y=.2;
    if(reason==='target')target.z=.3;
    if(reason==='changedPoint')args[2]={...target};
    if(reason==='panel')p.walker.doorPanel.pose={...open};
    if(reason==='revision')p.walker.doorPanel.pose.revision++;
    if(reason==='epoch')p.walker.doorPanel.pose.ownerEpoch++;
    if(reason==='closed')p.walker.doorPanel.pose={...closed};
    if(reason==='grant')args[6]={};
    if(reason==='predictor')args[0]={walker:p.walker};
    if(reason==='source')p.walker={doorPanel:p.walker.doorPanel};
    if(reason==='inline')args[4]=3;
    if(reason==='cap')args[5]=2;
    if(reason==='return')args[2]=null;
    assert.deepEqual(view.draw(...args),control.draw(...args),reason);
    assert(!view.used,reason);
    const count=moves();
    if(reason==='late')fire();
    assert.equal(moves(),count);
    assert.equal(view.pending,undefined);
  }
});

test('idle sweep refuses stale callbacks, zero travel and nonmonotone draws',()=>{
  const {view,p,from,moves,schedule,fire,queue,args}=idleSweep();
  view.schedule(from,()=>true,fn=>queue.push(fn));
  assert.equal(queue.length,0);
  schedule();
  p.walker.doorPanel.pose={...open};
  fire();
  assert.equal(moves(),0);
  assert.throws(()=>view.draw(...args.slice(0,3),1000,2,4,args[6]),/draw time/);
});

test('idle camera uses the frozen opening path without spending input or changing a later return',()=>{
  const {p,notice}=openingFixture(),grant=Symbol();
  const camera=capsule(),prefix=capsule(),view=new WalkOpeningView(camera,undefined,prefix);
  const control=new WalkOpeningView(capsule(),undefined,capsule());
  view.travel=new IdleSweepView(camera);
  const draw=at=>{
    const row=view.draw(p,p.position,at,false,false,grant);
    assert.deepEqual(row,control.draw(p,p.position,at,false,false,grant));
    return row;
  };
  p.walker.doorPanel.pose=closed;
  draw(990000);
  p.walker.doorPanel.pose=open;
  for(const v of [view,control])assert(v.accept(p,notice,1300000));
  const row=draw(1300000);
  assert.equal(row.index,24);
  const path=structuredClone(view.current.path),pending=structuredClone(p.pending);
  view.travel.schedule(view.current.path[row.index],()=>view.current,
    fn=>fn({timeRemaining:()=>10}));
  assert.deepEqual(view.current.path,path);
  draw(1350000);
  assert(view.travel.used);
  assert.deepEqual(p.pending,pending);
  p.draining=false;
  draw(1400000);
  assert(!view.travel.used);
});

function prefixSweepFixture(){
  const {p,view,queue}=idleOpening(),grant=Symbol();
  const {p:other,view:control}=idleOpening(),state=view.current;
  view.travel=new IdleSweepView(view.travel.walker);
  control.travel=new WalkCatchupView(control.travel.walker);
  const draw=at=>{
    const row=view.draw(p,p.position,at,false,false,grant);
    assert.deepEqual(row,control.draw(other,other.position,at,false,false,grant));
    return row;
  };
  draw(1200000);
  assert.equal(view.current.path.length,7);
  const live={scene:state};
  const schedule=()=>view.travel.schedulePrefix(view,()=>live.scene,fn=>queue.push(fn));
  schedule();schedule();
  assert.equal(queue.length,1);
  const fire=()=>queue.shift()({timeRemaining:()=>10});
  return {p,view,control,state,queue,fire,draw,live};
}

test('one idle chunk uses only an admitted prefix and sweeps its exact endpoint',()=>{
  const {p,view,state,queue,fire,draw}=prefixSweepFixture();
  const foot=view.travel.foot,inputs=structuredClone(p.pending);
  fire();
  assert.equal(state.path.length,11);
  assert(!state.queued && !queue.length);
  assert.equal(view.travel.foot,foot);
  assert.equal(view.travel.pending.target,state.path[10]);
  assert.equal(draw(1266667).index,10);
  assert(view.travel.used);
  assert.deepEqual(p.pending,inputs);
  draw(1320000);
});

test('idle prefix preparation respects the second deadline and rejects stale results',()=>{
  for(const reason of ['short','spent','scene','late','target','panel','drain','admission']){
    const {view,p,state,queue,draw,live}=prefixSweepFixture();
    if(reason==='scene')live.scene={};
    if(reason==='panel')p.walker.doorPanel.pose={...open};
    if(reason==='drain')p.draining=false;
    if(reason==='admission')p.lastPose.admittedThrough=p.applied;
    if(reason==='late')draw(1210000);
    let reads=0;
    queue.shift()({timeRemaining:()=>reason==='short' || (reason==='spent' && reads++)?5:10});
    assert.equal(queue.length,0);
    assert.equal(state.path.length,['spent','target'].includes(reason)?11:7,reason);
    if(reason!=='target')assert(!view.travel.pending,reason);
    if(['spent','short','target'].includes(reason)){
      draw(reason==='target'?1250000:1266667);
      assert(!view.travel.used,reason);
    }
  }
});

test('one accepted pose extends one frozen input without advancing the camera',()=>{
  const {p,view}=idleOpening(),control=idleOpening();
  const state=view.current,length=state.path.length,foot=view.travel.foot;
  const inputs=structuredClone(p.pending);
  const receipts=[];
  p.recordOpeningPath=(...args)=>receipts.push(args.slice(0,5));
  extendOnPose(view,p,p.lastPose);
  extendOnPose(view,p,p.lastPose);
  assert.equal(state.path.length,length+1);
  assert.equal(view.travel.foot,foot);
  assert.deepEqual(p.pending,inputs);
  assert.equal(receipts.length,1);
  assert.equal(receipts[0][0],'ack');
  assert.deepEqual(receipts[0].slice(3),[length-1,length]);
  for(const time of [1200000,1300000,1400000])
    assert.deepEqual(view.draw(p,p.position,time),control.view.draw(control.p,control.p.position,time));
});

test('pose path work rejects stale admission, queue and panel changes',()=>{
  for(const reason of ['old','tail','head','pending','panel','drain','resume','applied']){
    const {p,view}=idleOpening(),state=view.current,length=state.path.length;
    const pose={...p.lastPose};
    if(reason!=='old')p.lastPose=pose;
    if(reason==='tail')pose.admittedThrough=state.base+BigInt(length-1);
    if(reason==='head')pose.admittedThrough=state.head+1n;
    if(reason==='pending')p.pending.pop();
    if(reason==='panel')p.walker.doorPanel.pose={...open};
    if(reason==='drain')p.draining=false;
    if(reason==='resume')p.resumeAt=1;
    if(reason==='applied')pose.applied++;
    extendOnPose(view,p,pose);
    assert.equal(state.path.length,length,reason);
  }
});

test('posted notice work uses only the receipt clock and preserves the draw',()=>{
  for(const [age,tail,expected] of [[0,32n,6],[150000,32n,8],[150000,13n,5]]){
    const {p,notice}=openingFixture(),view=new WalkOpeningView(capsule(),undefined,capsule());
    const control=new WalkOpeningView(capsule(),undefined,capsule());
    notice.tail=tail;
    const now=1000000+age;
    for(const v of [view,control]){
      v.draw(p,p.position,990000);
      assert(v.accept(p,notice,now));
    }
    const queue=[],before=structuredClone(p.pending);
    for(let i=0;i<2;i++)postNoticePath(view,p,notice,now,()=>true,fn=>queue.push(fn));
    assert.equal(queue.length,1);
    queue[0]();
    assert.equal(view.current.path.length-1,expected);
    assert.deepEqual(p.pending,before);
    for(const at of [now+50000,now+130000])
      assert.deepEqual(view.draw(p,p.position,at),control.draw(p,p.position,at));
  }
});

test('a late or invalidated background task cannot extend the opening path',()=>{
  for(const reason of ['late','panel','grant','head','drain','tail','unsupported']){
    const {p,notice}=openingFixture(),view=new WalkOpeningView(capsule(),undefined,capsule());
    view.draw(p,p.position,990000);
    assert(view.accept(p,notice,1150000));
    const events=[];
    p.recordNoticeTask=status=>events.push(status);
    let task,live=true;
    postNoticePath(view,p,notice,1150000,()=>live,reason==='unsupported'?undefined:fn=>{task=fn;});
    if(reason==='late')view.draw(p,p.position,1160000);
    if(reason==='panel')p.walker.doorPanel.pose={...open};
    if(reason==='grant')live=false;
    if(reason==='head')p.pending.pop();
    if(reason==='drain')p.draining=false;
    if(reason==='tail')notice.tail--;
    const length=view.current.path.length;
    task?.();
    assert.equal(view.current.path.length,length,reason);
    assert.deepEqual(events,reason==='unsupported'?['unsupported']:['requested','stale']);
  }
});

test('direct path commits only on open sweeps and resets the count for a new path',()=>{
  const source=capsule();
  const walker=directPathWalker({reset:foot=>source.reset(foot),move(dx,dz,panel,batch){
    if(batch)batch.commits=(batch.commits??0)+1;
    return source.move(dx,dz,panel);
  }});
  const foot={x:1,y:0,z:2};
  walker.reset(foot);
  assert.deepEqual(walker.move(1,0,closed),foot);
  assert.equal(walker.commits,0);
  assert.deepEqual(walker.move(1,0,open),{...foot,x:2});
  assert.equal(walker.commits,1);
  walker.reset(foot);
  assert.equal(walker.commits,0);
});
