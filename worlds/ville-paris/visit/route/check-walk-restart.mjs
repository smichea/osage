// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {presentedFrames,presentationSummary} from './walk-presented.mjs';
import {fitCameraSlots,frameGaps,timerDraws} from './walk-frame-gaps.mjs';
import {WalkRestartView,WalkRestartReserve} from './walk-restart-view.js';
import {shownSteps,stageAt} from './replay-walk-restart.mjs';
import {prefixEnd,transitionEnd,drawTimes,heldErrors,fillGaps,observedReserve,summarizeDraws} from './replay-walk-turns.mjs';

test('restart presents the first movement immediately and retains at most four steps',()=>{
  for(let reserve=0;reserve<=3;reserve++) {
    assert.equal(shownSteps(0,0,-1,reserve),0);
    assert.equal(shownSteps(1,0,0,reserve),1);
    assert.equal(shownSteps(5,0,0,reserve),1);
    assert.equal(shownSteps(6,0,0,reserve),2);
    assert.equal(shownSteps(6,5,0,reserve),5);
    assert.equal(shownSteps(6,0,200000,reserve),6);
    assert.throws(()=>shownSteps(6,7,0,reserve));
  }
});

test('restart consumes elapsed time once across sparse draws, batches and ACKs',()=>{
  assert.equal(shownSteps(4,0,49999,0),3);
  assert.equal(shownSteps(4,0,50000,0),4);
  assert.equal(shownSteps(4,0,50000,2),2);
  for(let reserve=0;reserve<=3;reserve++) {
    let previous=0;
    for(const [sampled,ack,time] of [[3,0,0],[6,0,20000],[7,4,27000],[8,4,30000],[8,5,55000],[8,5,180000]]) {
      const cursor=shownSteps(sampled,ack,time,reserve);
      assert(cursor>=previous && cursor>=ack && cursor<=sampled && sampled-cursor<=4);
      previous=cursor;
    }
    assert.equal(previous,8);
  }
});

test('draw attribution distinguishes gateway ambiguity, admission and service at ties',()=>{
  const row={offer_ms:12,gateway_ms:[40,45],admitted_ms:50,applied_ms:55};
  assert.equal(stageAt(row,11999,12000),'offer');
  for(const [at,stage] of [[39999,'transport'],[40000,'uncertain'],[45000,'admission'],
      [50000,'service'],[55000,'applied']])
    assert.equal(stageAt(row,at-1000,at),stage);
  row.gateway_ms=[40,40];
  assert.equal(stageAt(row,40000,40000),'admission');
});

function fixture(reserve) {
  const panel={open:true,ownerEpoch:1n,revision:3n};
  const p={walker:{doorPanel:{pose:panel}},position:{x:0,y:0,z:0},pending:[],applied:11n,draining:false};
  const view=new WalkRestartView(p,reserve);
  function sample(us,heading=0,forward=1) {
    const from=p.position;
    p.position={...from,z:from.z-forward};
    p.pending.push({forward,right:0,run:false,heading});
    view.sample(p,from,us);
  }
  return {p,view,sample};
}

test('a closed approach counts one pending neutral before the first paced step',()=>{
  const {p}=fixture();
  const approach=()=>new WalkRestartView(p,2,{approach:true});
  assert.equal(approach().predictor,undefined);
  p.walker.doorPanel.pose={open:false,ownerEpoch:1n,revision:2n};
  assert.equal(new WalkRestartView(p).predictor,undefined);
  p.pending.push({forward:0,right:0});
  const view=approach();
  assert.equal(view.start,12n);
  for(let i=1;i<=2;i++){
    const before=p.position;
    p.position={...before,z:-i};
    p.pending.push({forward:1,right:0,run:false,heading:0});
    view.sample(p,before,0);
    assert.equal(view.at(p,p.position,0).z,-1);
  }
  assert.equal(approach().predictor,undefined);
  p.pending.splice(0,2);
  p.applied+=2n;
  assert.equal(approach().predictor,undefined);
  assert.equal(view.at(p,p.position,0).z,-1);
  p.walker.doorPanel.pose={open:true,ownerEpoch:1n,revision:3n};
  assert.equal(view.at(p,p.position,1),p.position);
});

test('streaming presentation matches the prefix bound without changing position, offset or history',()=>{
  const {p,view,sample}=fixture();
  const schedule=[0,1,2,25000,32000,32001,32002,42000,45000];
  for(const [i,t] of schedule.entries()) {
    sample(t);
    const display={...p.position,z:p.position.z+.125};
    const before=structuredClone(p);
    const projected=view.at(p,display,t);
    assert.equal(projected.z,.125-[1,1,1,1.5,1.5,2,3,4,5][i]);
    assert.deepEqual(p,before);
    assert.equal(display.z,.125-i-1);
    assert(view.recent.length<=4);
  }
  p.applied+=8n;
  p.pending.splice(0,8);
  assert.equal(view.at(p,p.position,46000).z,-8);
  sample(47000,0,0);
  assert.equal(view.at(p,p.position,50000).z,-8);
  assert.equal(view.at(p,p.position,150000),p.position);
});

test('restart falls back on a turn, closure, new grant, new drain, sequence gap or clock reversal',()=>{
  for(const change of [
    ({sample})=>sample(10,1),
    ({p})=>{p.walker.doorPanel.pose={open:false,revision:4n,ownerEpoch:1n};},
    ({p})=>{p.walker.doorPanel.pose={open:true,revision:3n,ownerEpoch:2n};},
    ({p,view})=>view.at({...p},p.position,10),
    ({p})=>{p.draining=true;},
    ({p,sample})=>{p.pending.push({});sample(10);},
    ({p,view})=>view.at(p,p.position,-1),
    ({sample})=>{sample(5,0,0);sample(10);},
  ]) {
    const f=fixture();
    f.sample(0);
    f.sample(1);
    assert.equal(f.view.at(f.p,f.p.position,2).z,-1);
    change(f);
    assert.equal(f.view.at(f.p,f.p.position,11),f.p.position);
  }
});

test('at 60 Hz the second stride is split across the next two draws',()=>{
  const {p,view,sample}=fixture();
  const positions=[];
  for(let i=0;i<6;i++) {
    const us=(160+i)*1e6/60;
    sample(us);
    positions.push(view.at(p,p.position,us).z);
  }
  assert.deepEqual(positions,[-1,-1.5,-2,-3,-4,-5]);
  assert.equal(view.at(p,p.position,166*1e6/60).z,-6);
});

test('larger reserves ease into full speed without delaying the first step or the final ACK',()=>{
  for(const reserve of [0,1.5,5,NaN])assert.throws(()=>fixture(reserve),RangeError);
  for(const reserve of [1,2,3,4]) {
    const {p,view,sample}=fixture(reserve);
    let shown=0;
    for(let i=0;i<12;i++) {
      const us=i*1e6/60;
      sample(us);
      const next=-view.at(p,p.position,us).z;
      assert.equal(next-shown,i===0 || i>2*reserve?1:.5);
      assert(i+1-next<=reserve);
      shown=next;
    }
    assert.equal(shown,12-reserve);
    assert.equal(view.at(p,p.position,(11+reserve)*1e6/60),p.position);
    p.applied+=12n;
    p.pending.length=0;
    assert.equal(view.at(p,p.position,300000),p.position);
  }
});

test('turn replay never retracts a shown or acknowledged command',()=>{
  assert.equal(prefixEnd(1,0,0,1,4,0),1);
  assert.equal(prefixEnd(9,0,2,9,4,0),5);
  assert.equal(prefixEnd(9,8,2,9,4,0),8);
  assert.equal(prefixEnd(9,2,7,9,4,0),7);
  assert.equal(prefixEnd(9,2,7,9,4,10),9);
  assert.throws(()=>prefixEnd(9,10,7,9,4,0));
});

test('release uses two steps and a reversal only skips a stationary prefix',()=>{
  const state={shown:6,points:[[0,0,0]]};
  assert.equal(transitionEnd(state,[],5,10,11,{released:true}),8);
  assert.equal(transitionEnd(state,[],9,10,11,{released:true}),9);
  const path=Array.from({length:6},()=>[0,0,0]);
  path[5]=[-.02,0,0];
  path[3]=[0,0,.001];
  assert.equal(transitionEnd(state,path,6,11,11,{reversed:true}),7);
  assert.equal(state.turn,undefined);
  path[3]=[0,0,0];
  assert.equal(transitionEnd(state,path,6,11,11,{reversed:true}),11);
  assert.equal(state.turn,11);
  state.shown=11;
  assert.equal(transitionEnd(state,path,7,12,12,{}),11);
  assert.equal(transitionEnd(state,path,8,13,13,{}),12);
  assert.equal(transitionEnd(state,path,8,19,19,{}),15);
});

test('after a stationary turn the selected reserve grows every other draw and stays bounded',()=>{
  for(const limit of [1,2,3,4]) {
    const state={shown:10-limit,points:[[0,0,0]]};
    const path=Array.from({length:limit+2},()=>[0,0,0]);
    path.at(-1)[0]=.02;
    for(let i=0;i<12;i++) {
      const frame=11+i;
      state.shown=transitionEnd(state,path,10-limit,frame,frame,{reversed:i===0},limit);
      assert.equal(frame-state.shown,Math.min(limit,Math.ceil(i/2)));
    }
  }
});

test('the longer reserve only applies after a confirmed stationary reversal',()=>{
  const moving={shown:7,points:[[0,0,0]]};
  const fixed={shown:7,points:[[0,0,0]]};
  const path=Array.from({length:5},()=>[0,0,0]);
  path[4][0]=-.02;
  fixed.shown=transitionEnd(fixed,path,7,11,11,{reversed:true},3,4);
  path[3][0]=.02;
  moving.shown=transitionEnd(moving,path,7,11,11,{reversed:true},3,4);
  assert.equal(transitionEnd(fixed,[],10,19,19,{},3,4),15);
  assert.equal(transitionEnd(moving,[],10,19,19,{},3,4),16);
});

test('recorded draws keep fractional gaps and reject a short or regressing clock',()=>{
  const frames=[10,22.5,50,91].map(t=>[0,t]);
  assert.deepEqual(drawTimes(frames,4),[1000,1750,3400]);
  assert.throws(()=>drawTimes(frames,6));
  assert.throws(()=>drawTimes([frames[0],frames[2],frames[1],frames[3]],4));
});

test('a late draw scans only the forward tail and counts elapsed steps from the reversal',()=>{
  const state={shown:6,points:[[0,0,0]]};
  const path=Array.from({length:8},(_,i)=>[Math.max(0,i-4)*.02,0,0]);
  assert.equal(transitionEnd(state,path,6,13,13,{reversed:true,firstBack:11},3,4),12);
  assert.equal(state.turn,11);
  const stale={shown:6,points:[[0,0,0]]};
  assert.equal(transitionEnd(stale,path.slice(5),11,13,13,{reversed:true,firstBack:11},3,4),11);
  assert.equal(stale.turn,undefined);
});

test('held error includes service between draws and takes the last move at a paired tick',()=>{
  const left=[0,0,0],right=[.12,0,0];
  const history=[[0,left],[2000,[.4,0,0]],[2000,right],[3000,left]];
  assert.deepEqual(heldErrors([1000,3000],[left,left],history,2,4),
    {held_approach_p95_m:.12,held_reverse_p95_m:0});
  assert.deepEqual(heldErrors([1000,2000],[left,right],history,2,2),
    {held_approach_p95_m:0,held_reverse_p95_m:null});
});

test('filling a draw gap preserves real timestamps and covers the tail',()=>{
  assert.deepEqual(fillGaps([1000,3000,7100],12),[1000,3000,5000,7000,7100,9100,11100]);
});

test('the observed reserve uses the accepted pose tick and stops growing after release',()=>{
  assert.equal(observedReserve(0,0,2,20),3);
  assert.equal(observedReserve(7,8,2,20),4);
  assert.equal(observedReserve(7,13,2,20),0);
  assert.equal(observedReserve(13,16,2,20),2);
  assert.equal(observedReserve(14,20,2,20),0);
});

test('timing windows reuse each path and reject missing draws or duplicate paths',()=>{
  const results={adaptive:{approach_p95_m:.1,reverse_p95_m:null,held_approach_p95_m:.1,
    held_reverse_p95_m:null,contact_ms:null,max_jump_m:0,reverse_ms:null,settle_ms:0}};
  const rows=Array.from({length:54},(_,i)=>{
    const row={turn:i,regular:{times:[1000],results}};
    for(const s of ['','_q1','_q2','_q3'])
      for(const clock of ['recorded','gap4000','gap3000','gap2500','gap2000'])
        row[clock+s]={times:[1000,3000],results};
    return row;
  });
  rows[2].recorded_q2.results={adaptive:{...results.adaptive,held_approach_p95_m:.11}};
  const report=summarizeDraws(rows);
  assert.equal(report.regular.cases,54);
  assert.equal(report.recorded.results.adaptive.draw.passed,216);
  assert.deepEqual(report.recorded.results.adaptive.held,{passed:215,all_windows:53,worst_p95_m:.11});
  assert.throws(()=>summarizeDraws([...rows.slice(1),rows[1]]));
  rows[2].gap2000_q3.times.pop();
  assert.throws(()=>summarizeDraws(rows));
});

function pageTrace() {
  const span=(atUnixMs,doneUnixMs)=>({realm:'page',atUnixMs,doneUnixMs});
  return {mode:'page',realms:[{realm:'page'}],lifecycle:[],
    walkFrames:[[0,1,10,11,12],[80,82,87,88,89],[130,132,135,136,137]],
    steps:[span(22,25)],acks:[span(10,15),span(70,81)],
    sendCalls:[{...span(26,30),timer:{source:'interval',atUnixMs:20}},
      {...span(50,52),timer:{source:'key',atUnixMs:48}}]};
}

test('gap coverage clips spans, counts nested steps once and excludes exact 50 ms gaps',()=>{
  const {gaps,opportunities}=frameGaps(pageTrace());
  assert.deepEqual(opportunities,[30000]);
  assert.deepEqual(gaps,[{index:1,period_us:81000,draw_us:9000,exit_us:2000,
    between_us:68000,entry_us:2000,covered_us:27000,uncovered_us:41000,
    longest_uncovered_us:18000,interval_calls:1,reconciliations:0}]);
});

test('reject mixed page clocks, reordered frames and invalid timer stamps',()=>{
  for(const change of [t=>t.acks[0].realm='worker',t=>t.lifecycle.push({}),
    t=>t.walkFrames[1][0]=11,t=>t.sendCalls[0].timer.atUnixMs=28]) {
    const trace=pageTrace();
    change(trace);
    assert.throws(()=>frameGaps(trace));
  }
});

test('only interval completions after the minimum elapsed time add a draw',()=>{
  const times=[1000,4000,4100,7000];
  const opportunities=[0,100000,120000,125000,150000,160000,200000,225000,260000];
  assert.deepEqual(timerDraws(times,100,opportunities,9,1500),[1000,2500,4000,4100,7000,8500]);
  assert.deepEqual(timerDraws(times,100,[],9,1500),times);
});

test('page tasks add only coverage outside walking and render spans stay separate',()=>{
  const trace=pageTrace();
  trace.realms[0].originUnixMs=0;
  trace.pageWork={origin:0,rows:[
    {type:'longtask',start:4,end:60},
    {type:'long-animation-frame',start:2,render:40,end:90}]};
  const [g]=frameGaps(trace).gaps;
  assert.equal(g.long_task_us,48000);
  assert.equal(g.task_outside_walk_us,31000);
  assert.equal(g.long_frame_render_us,40000);
  trace.pageWork.origin=1;
  assert.throws(()=>frameGaps(trace));
});

function timelineTrace() {
  const trace=pageTrace();
  const event=(name,ts,dur,tid=2)=>({name,pid:1,tid,ts,dur,ph:dur===undefined?'I':'X'});
  trace.timeline={marks:[12,89.1,137],events:[
    event('osage.walk.1',11000),event('osage.walk.2',88000),event('osage.walk.3',136000),
    event('RunTask',10000,30000),event('RunTask',20000,5000),
    event('RunTask',1000,130000,9),event('TimerFire',18000,14000),
    event('FireAnimationFrame',0,12000),event('Display::FrameDisplayed',10000,undefined,8),
    event('Display::FrameDisplayed',80950,undefined,8),event('Display::FrameDisplayed',81000,undefined,8)]};
  return trace;
}

test('align one page thread and bound display counts across clock rounding at a draw',()=>{
  const {timeline,gaps:[g]}=frameGaps(timelineTrace());
  assert.equal(timeline.spread_us,100);
  assert.equal(timeline.offset_us,1000);
  assert.deepEqual(timeline.intervals,[{certain:1,possible:2},{certain:1,possible:2}]);
  assert.equal(g.main_task_us,29000);
  assert.equal(g.timer_fire_us,14000);
  assert.equal(g.animation_callback_us,1000);
  assert.equal(g.main_outside_walk_us,16000);
  assert.equal(g.remaining_us,25000);
});

test('reject missing, displaced and cross-thread timeline anchors and mixed displays',()=>{
  for(const change of [t=>t.events.shift(),t=>t.events[0].tid=4,t=>t.marks[0]=10,
    t=>t.marks[1]=92,t=>t.events.at(-1).pid=3,t=>t.events[2].name='osage.walk.2']) {
    const trace=timelineTrace();
    change(trace.timeline);
    assert.throws(()=>frameGaps(trace));
  }
});

test('a single display between callbacks partitions the uncovered time exactly',()=>{
  const trace=timelineTrace();
  trace.timeline.events=trace.timeline.events.filter(e=>e.name!=='Display::FrameDisplayed');
  trace.timeline.events.push({name:'Display::FrameDisplayed',ph:'I',ts:49000,pid:3,tid:9});
  const [g]=frameGaps(trace).gaps;
  assert.equal(g.split_display,1);
  assert.equal(g.to_display_us,38000);
  assert.equal(g.from_display_us,30000);
  assert.equal(g.uncovered_to_display_us,7000);
  assert.equal(g.uncovered_to_display_us+g.uncovered_from_display_us,g.remaining_us);
  assert.equal(g.edge_task_us+g.interior_task_us,g.main_task_us);
  assert.equal(frameGaps(timelineTrace()).gaps[0].split_display,undefined);
});

function submitted(index=1,base=0) {
  const events=[];
  function event(name,ts,ph,local,fields={}) {
    events.push({pid:1,tid:2,name,ts:ts+base,ph,local,...fields});
  }
  function span(name,start,end,local,fields) {
    event(name,start,'b',local,fields);
    event(name,end,'e',local);
  }
  const animation='walk'+index;
  const frame={sequence:index,source:8};
  span('AnimationFrame',1,12,'page',{animation,...frame});
  span('AnimationFrame::Render',4,12,'page');
  event('osage.walk.'+index,10,'I');
  event('AnimationFrame::Presentation',30,'n','page',{animation,sequence:index+1,source:8});
  event('Display::FrameDisplayed',30,'I',undefined,{pid:9,tid:10});
  span('PipelineReporter',2,31,'cc',{...frame,state:'STATE_PRESENTED_ALL'});
  span('SubmitCompositorFrameToPresentationCompositorFrame',14,30,'cc');
  span('SubmitToReceiveCompositorFrame',14,15,'cc');
  span('ReceiveCompositorFrameToStartDraw',15,19,'cc');
  span('StartDrawToSwapStart',19,21,'cc');
  span('Swap',21,30,'cc');
  return events;
}

test('reused local tracks join the animation ID to the original full reporter',()=>{
  const events=[...submitted(),...submitted(2,32)];
  const rows=presentedFrames(events,events[0]);
  assert.deepEqual(rows.map(r=>r.display_us),[30,62]);
  assert.deepEqual(rows[1].pipeline,{sequence:2,source:8,submit_us:46,to_submit_us:4,
    receive_us:1,wait_draw_us:4,draw_us:2,swap_us:9});
});

test('missing feedback, partial reporters and broken stage boundaries cannot certify a submission',()=>{
  for(const [name,change,reason] of [
    ['AnimationFrame::Presentation',e=>e.animation='other','presentation'],
    ['Display::FrameDisplayed',e=>e.ts++,'display'],
    ['PipelineReporter',e=>e.state='STATE_PRESENTED_PARTIAL','submission'],
    ['PipelineReporter',e=>e.source++,'submission'],
    ['Swap',e=>e.ts++,'boundaries']]) {
    const events=submitted();
    change(events.find(e=>e.name===name));
    const [row]=presentedFrames(events,events[0]);
    assert.equal(row.missing,reason);
    assert.equal(row.pipeline,undefined);
  }
});

test('early presentation and absent display feedback stay unlinked',()=>{
  for(const [stamp,reason] of [[11,'before-animation-end'],[31,'no-display-event']]){
    const events=submitted();
    events.find(e=>e.name==='AnimationFrame::Presentation').ts=stamp;
    const [row]=presentedFrames(events,events[0]);
    assert.equal(row.missing,'display');
    assert.equal(row.display_failure,reason);
    assert.equal(row.display_us,undefined);
    assert.equal(row.pipeline,undefined);
  }
});

test('depth counts later marks at each boundary and retains missing submissions in the denominator',()=>{
  const events=submitted();
  const [first]=presentedFrames(events,events[0]);
  const summary=presentationSummary([first,{index:1,mark_us:18},{index:2,mark_us:30}]);
  assert.equal(summary.complete,1);
  assert.equal(summary.marks,3);
  assert.equal(summary.linked,1);
  assert.deepEqual(summary.newer,{submit:{0:1},draw:{1:1},swap:{1:1},display:{2:1}});
  assert.equal(summary.duration.latency_us.p95,20);
});

function liveReserve() {
  const {p}=fixture(2);
  p.resumeAt=0;
  const grant=Symbol(), reserve=new WalkRestartReserve();
  const path={p,head:p.applied,panel:p.walker.doorPanel.pose};
  reserve.arm(p,grant,path);
  function step(us,forward=1,heading=0) {
    const before=p.position;
    p.pending.push({forward,right:0,run:false,heading});
    p.position={...before,z:before.z-forward};
    reserve.sample(p,grant,true,before,us);
  }
  const draw=(us,opening)=>reserve.draw(p,grant,true,opening,p.position,us);
  return {p,grant,path,reserve,step,draw};
}

test('live reserve collects steps during return and releases the final neutral once',()=>{
  const {p,reserve,step,draw}=liveReserve();
  step(0);
  assert.equal(draw(1,{phase:'returning'}),undefined);
  assert.equal(draw(2,{phase:'joined'}),undefined);
  assert.equal(draw(3).foot,p.position);
  step(16667);
  assert.equal(draw(16670).foot.z,-1.5);
  step(33333);
  step(50000,0);
  const original=structuredClone([p.position,p.pending,p.applied]);
  const stop=draw(50001);
  assert.equal(stop.foot.z,-2.5);
  assert(stop.stopped && !stop.caught);
  const end=draw(70000);
  assert(end.caught && end.foot===p.position);
  assert.equal(reserve.view,undefined);
  assert.equal(draw(80000),undefined);
  assert.deepEqual([p.position,p.pending,p.applied],original);
});

test('restart reserve invalidates stale grants, panels, headings and disabled motion',()=>{
  for(const reason of ['grant','panel','heading','disabled','predictor','drain']){
    const {p,grant,reserve,step,draw}=liveReserve();
    draw(0,{phase:'joined'});
    step(1);
    step(2,1,reason==='heading'?1:0);
    if(reason==='panel')p.walker.doorPanel.pose={...p.walker.doorPanel.pose};
    if(reason==='drain')p.draining=true;
    const row=reserve.draw(reason==='predictor'?{...p}:p,reason==='grant'?Symbol():grant,
      reason!=='disabled',undefined,p.position,3);
    assert.equal(row,undefined);
    assert.equal(reserve.view,undefined);
    assert.equal(draw(4),undefined);
  }
});

test('restart reserve requires an empty release on the same frozen path',()=>{
  const {p,grant,reserve,path,step}=liveReserve();
  for(const change of [{p:{}},{panel:{...path.panel}},{head:p.applied-1n}]){
    reserve.arm(p,grant,{...path,...change});
    assert.equal(reserve.view,undefined);
  }
  reserve.arm(p,grant,path);
  step(0,0);
  assert.equal(reserve.view,undefined);
  reserve.arm(p,grant,path);
  assert.equal(reserve.view,undefined);
});

function closedApproach() {
  const {p}=fixture(2);
  p.confirmedIdle=true;
  p.idle={stable:true};
  p.position.grounded=true;
  p.walker.doorPanel.pose={open:false,ownerEpoch:1n,revision:2n};
  const reserve=new WalkRestartReserve(), grant=Symbol();
  const input={forward:1,right:0,run:false,heading:0};
  const arm=()=>reserve.armApproach(p,grant,input);
  const draw=us=>reserve.draw(p,grant,true,undefined,p.position,us);
  const step=(us,dz)=>{
    const from=p.position;
    p.position={...from,z:from.z+dz};
    p.pending.push(input);
    reserve.sample(p,grant,true,from,us);
  };
  return {p,reserve,arm,step,draw,input};
}

test('closed approach starts only from stable grounded idle with an empty window',()=>{
  for(const reason of ['moving','support','idle','pending','draining','open','turn','run','back']){
    const {p,reserve,input,arm}=closedApproach();
    if(reason==='moving')p.idle=null;
    if(reason==='support')p.position.grounded=false;
    if(reason==='idle')p.idle.stable=false;
    if(reason==='pending')p.pending.push(input);
    if(reason==='draining')p.draining=true;
    if(reason==='open')p.walker.doorPanel.pose.open=true;
    if(reason==='turn')input.right=1;
    if(reason==='run')input.run=true;
    if(reason==='back')input.forward=-1;
    arm();
    assert.equal(reserve.view,undefined,reason);
  }
});

test('closed approach catches up after four stationary sweeps while forward remains held',()=>{
  const {p,reserve,arm,step,draw}=closedApproach();
  arm();
  step(0,-.02);
  assert.equal(draw(1).foot,p.position);
  step(16667,-.02);
  assert.equal(draw(16670).foot.z,-.03);
  for(let i=2;i<=5;i++){
    step(i*16667,0);
    const row=draw(i*16667+1);
    assert.equal(row.caught,i===5);
    assert.equal(row.stopped,false);
    if(row.caught)assert.equal(row.foot,p.position);
  }
  assert.equal(reserve.view,undefined);
  assert.equal(draw(110000),undefined);
});

test('an opening invalidates the closed reserve before the next projection',()=>{
  const {p,arm,step,draw,reserve}=closedApproach();
  arm();
  step(1,-.02);
  p.walker.doorPanel.pose={open:true,ownerEpoch:1n,revision:3n};
  assert.equal(draw(2),undefined);
  assert.equal(reserve.view,undefined);
});

test('camera slots separate nested page work, delayed fits and compositor ordering',()=>{
  const frames=[[0,0,0,0,10000],[100000,100000,100000,100000,110000]];
  const link=(index,start)=>({index,display_us:start+80000,pipeline:{
    submit_us:start+12000,receive_us:1000,wait_draw_us:2000,draw_us:5000}});
  const timing={presented:[link(0,0),link(1,100000)],offset_us:0,spread_us:100};
  const run=(tasks=[],page=[],until=120000,cuts=[])=>fitCameraSlots(frames,timing,tasks,page,
    [{after:0,at:40000},{after:0,at:80000}],until,cuts);
  const free=run();
  assert.equal(free.fit,2);
  assert.equal(free.feasible_gaps,1);
  assert.deepEqual(free.gaps[0].slots[1].pending,[0,1]);
  const busy=run([[39000,45000],[40000,43000],[90000,92000]],[[43000,46000]]);
  assert.equal(busy.occupied,1);
  assert.equal(busy.fit,0);
  assert.equal(busy.gaps[0].slots[0].busy_us,6000);
  assert.equal(busy.gaps[0].first_fit_us,46000);
  assert.equal(run([[0,98000]]).feasible_gaps,0);
  const cuts=[[41000,47000],[45000,51000]];
  assert.equal(run([[0,98000],[43000,46000]],[],120000,cuts).gaps[0].first_fit_us,41000);
  assert.equal(run([[0,98000]],[],120000,[[41000,50999]]).feasible_gaps,0);
  assert.throws(()=>run([],[],120000,cuts.reverse()));
  timing.presented[1].pipeline.submit_us=55000;
  assert.equal(run().pipeline,0);
  timing.presented[1]=link(1,100000);
  timing.presented[1].display_us=120000;
  assert.equal(run().feasible_gaps,0);
  assert.throws(()=>run([[45000,44000]]));
  assert.throws(()=>run([],[],90000));
  delete timing.presented[1].pipeline;
  assert.throws(()=>run(),/missing camera pipeline/);
});
