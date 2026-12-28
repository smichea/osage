// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// The same Rust queue and closed panel drive all presentation variants.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {timerDraws} from './walk-frame-gaps.mjs';
import {WalkPrediction} from './prediction.js';

const step=1000,ms=60;
const xyz=({x,y,z})=>[x,y,z];
const pose=([x,y,z],seq)=>({x,y,z,applied:BigInt(seq)});
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
const p95=values=>values.toSorted((a,b)=>a-b)[Math.ceil(.95*values.length)-1];

// Keep the visible sequence monotone across a flush and the next acknowledgement.
export function prefixEnd(made,applied,shown,frame,reserve,flushThrough) {
  assert(0<=applied && applied<=made && shown<=made && made<=frame);
  return Math.max(applied,shown,Math.min(made,Math.max(1,frame-reserve,flushThrough)));
}

// At release, advance at least two commands when available. Elapsed time
// or a newer acknowledgement may advance further. A reversal can skip a stationary tail only when
// the independent capsule confirms that the hidden feet coincide.
export function transitionEnd(state,path,ack,made,frame,{released,reversed,firstBack=made},limit=4,afterTurn=limit) {
  if(reversed) {
    const hidden=path.slice(Math.max(0,state.shown-ack),Math.max(0,firstBack-ack));
    if(hidden.length && hidden.every(p=>distance(p,state.points.at(-1))<.001))
      state.turn=firstBack;
  }
  const reserve=state.turn===undefined?limit:Math.min(afterTurn,Math.ceil((frame-state.turn)/2));
  return prefixEnd(made,ack,state.shown,frame,reserve,released?state.shown+2:0);
}

export async function replayTurn({trial,command,spec,request,make,latency,scenario,validation}) {
  const index=validation?.index;
  const approach=validation?(scenario==='contact'?54:24)+index:scenario==='contact'?65:20;
  const reverse=scenario!=='release';
  const last=approach+(reverse?(validation?29-index:18):0);
  const foot=[...trial.credit_service.gateway_early.initial_foot];
  if(validation) {
    const shift=.12+.03*index;
    foot[0]=Math.fround(foot[0]+shift*Math.sin(command.heading));
    foot[2]=Math.fround(foot[2]+shift*Math.cos(command.heading));
  }
  const history=[[0,foot]];
  const {hinge,size,frame_yaw_deg,angle_deg}=spec;
  const entity=BigInt(trial.actor);
  const [walker,display]=await Promise.all([make(),make()]);
  for(const w of [walker,display])w.doorPanel.observe({id:spec.id,open:false,revision:2n,
    ownerEpoch:BigInt(command.ownerEpoch)});
  const predictor=new WalkPrediction(walker,entity,pose(foot,0),{deferRepeats:true,confirmedIdle:true});
  await request({at:0,start:{foot,hinge,size,frame_yaw_deg,angle_deg,paired:true}});
  const events=[],offers=[],draws=[];
  let now=0,made=0,applied=0,latest=0,region=foot,agreement;
  async function service(event) {
    const row=await request({at:now,...event});
    for(const [at,n,pos] of row.moves) {
      assert(at===now && n===applied+1 && n<=made);
      assert(distance(pos,region)<=1.4/60+.00001);
      applied=n;
      region=pos;
      history.push([at,pos]);
    }
    assert.equal(applied,row.applied);
    assert.deepEqual(region,row.foot);
    return row;
  }
  const session={datagramDesiredSize:1,sendWalk(actor,first,inputs) {
    assert(actor===entity && inputs.length>0 && inputs.length<=24);
    const packet={first:Number(first),steps:inputs.map(s=>[s.forward,s.right,s.heading])};
    const id=offers.push([now,packet]);
    if(id%17)events.push({at:now+(latency+id*7%11)*ms,run:()=>service({packet})});
  }};
  function sample() {
    if(made<last) {
      assert(!predictor.draining);
      predictor.step({forward:made<approach?1:-1,right:0,heading:command.heading,run:false});
      made++;
    }
    predictor.send(session);
  }
  async function publish(tick) {
    const row=await service({tick});
    // Only the second state part carries the pose. The other part cannot advance the cursor.
    if(tick%13)events.push({at:now+(latency+(tick*3+14)%13)*ms,run() {
      if(tick<=latest)return;
      latest=tick;
      predictor.reconcile({...pose(row.foot,row.applied),admittedThrough:BigInt(row.tail)});
      assert.equal(Number(predictor.applied),row.applied);
      if(row.applied===last && distance(xyz(predictor.position),region)<.001)agreement??=now;
    }});
  }
  const variants=['immediate','hold','flush'].map(name=>({name,shown:0,points:[]}));
  for(const limit of [1,2,3,4])
    variants.push({name:limit===4?'progressive':'progressive'+limit,limit,shown:0,points:[]});
  variants.push({name:'adaptive',limit:3,afterTurn:4,shown:0,points:[]});
  const until=last+42;
  for(let f=1;f<=until;f++) {
    events.push({at:f*step,run:sample});
    if(f%2===0)events.push({at:f*step,run:()=>publish(f/2)});
  }
  const regular=Array.from({length:until},(_,i)=>(i+1)*step);
  const clocks=[{id:'regular',times:regular,variants,draws}];
  if(validation) {
    for(const lead of [0,1,2,3])
      variants.push({name:'observed'+lead,lead,shown:0,points:[]});
    for(let quarter=0;quarter<4;quarter++) {
      const start=Math.floor(validation.frames.length*quarter/4);
      const times=drawTimes(validation.frames.slice(start),until);
      const suffix=quarter?'_q'+quarter:'';
      clocks.push({id:'recorded'+suffix,times,variants:structuredClone(variants),draws:[]});
      if(validation.opportunities) {
        for(const minimum of [1000,1500,2000,2500,3000]) {
          const extra=timerDraws(times,validation.frames[start][1],validation.opportunities,until,minimum);
          clocks.push({id:'timer'+minimum+suffix,times:extra,variants:structuredClone(variants),draws:[]});
        }
        continue;
      }
      for(const gap of [2000,2500,3000,4000])
        clocks.push({id:'gap'+gap+suffix,times:fillGaps(times,until,gap),variants:structuredClone(variants),draws:[]});
    }
  }
  for(const time of [...new Set(clocks.flatMap(c=>c.times))].sort((a,b)=>a-b)) {
    const frame=Math.floor(time/step);
    while(events.length) {
      events.sort((a,b)=>a.at-b.at);
      if(events[0].at>time)break;
      const event=events.shift();
      now=event.at;
      await event.run();
    }
    const ack=Number(predictor.applied);
    assert.equal(ack+predictor.pending.length,made);
    const copy=new WalkPrediction(display,entity,predictor.lastPose);
    const path=[xyz(copy.position)];
    for(const s of predictor.pending) {
      copy.step(s);
      path.push(xyz(copy.position));
    }
    assert(distance(path.at(-1),xyz(predictor.position))<.001);
    for(const clock of clocks) {
      if(clock.times[clock.draws.length]!==time)continue;
      const previous=clock.times[clock.draws.length-1]??0;
      const reversed=reverse && frame>approach && previous<(approach+1)*step;
      for(const v of clock.variants) {
        const transition=frame>last?last:frame>approach?approach+1:0;
        const limit=v.lead===undefined?v.limit:observedReserve(latest,ack,v.lead,last);
        v.shown=limit!==undefined?
          transitionEnd(v,path,ack,made,frame,{released:frame>last,reversed,firstBack:approach+1},limit,v.afterTurn):
          prefixEnd(made,ack,v.shown,frame,v.name==='immediate'?0:4,v.name==='flush'?transition:0);
        v.points.push(path[v.shown-ack]);
      }
      clock.draws.push(region);
    }
  }
  assert(agreement && !predictor.pending.length && applied===last);
  const ahead=pos=>(foot[0]-pos[0])*Math.sin(command.heading)+(foot[2]-pos[2])*Math.cos(command.heading);
  const peak=Math.max(...draws.map(ahead));
  const contact=points=>points.findIndex(p=>ahead(p)>=peak-.001);
  const offer_sha256=createHash('sha256').update(JSON.stringify(offers)).digest('hex');
  if(validation) {
    const schedules={};
    for(const {id,times,draws,variants} of clocks)
      schedules[id]=measureSchedule({times,draws,variants,history,approach,last,region,foot,ahead,contact,scenario});
    return {scenario,latency_ms:latency,foot,approach,commands:made,offer_sha256,...schedules};
  }
  const results={};
  for(const {name,points} of variants) {
    const gaps=points.map((pos,i)=>distance(pos,i?points[i-1]:foot));
    const errors=points.map((pos,i)=>distance(pos,draws[i]));
    const stopped=points.findLastIndex(p=>distance(p,region)>.001)+1;
    const back=points.findIndex((p,i)=>i>=approach && ahead(p)<ahead(points[i-1])-.001);
    assert(!reverse || back>=approach);
    assert(distance(points.at(-1),region)<.001 && distance(points[0],foot)>.001);
    if(scenario==='contact')assert(contact(points)>=0 && contact(points)<approach);
    results[name]={approach_p95_m:p95(errors.slice(0,approach)),
      reverse_p95_m:reverse?p95(errors.slice(approach,last)):null,
      contact_frame:scenario==='contact'?contact(points)+1:null,
      reverse_frames:reverse?back-approach:null,
      turn_jump_m:reverse?gaps[approach]:null,settle_frames:Math.max(0,stopped-last),
      after_release_m:distance(points[last-1],region),release_jump_m:gaps[last],
      max_jump_m:Math.max(...gaps),max_error_m:Math.max(...errors)};
  }
  return {scenario,latency_ms:latency,commands:made,agreement_ms:(agreement-last*step)/ms,
    offer_sha256,results};
}

// Align the first draw with command one and retain the subsequent recorded gaps.
export function drawTimes(frames,until) {
  const times=frames.map(([,stamp])=>step+Math.round((stamp-frames[0][1])*ms));
  assert(times.at(-1)>=until*step && times.every((t,i)=>!i || t>times[i-1]));
  return times.filter(t=>t<=until*step);
}

// A missed draw leaves the old foot on screen even while paired service advances.
export function heldErrors(times,points,history,approach,last) {
  const forward=[],backward=[];
  let i=0,j=0;
  for(let t=step;t<(last+1)*step;t+=ms) {
    while(times[i+1]<=t)i++;
    while(history[j+1]?.[0]<=t)j++;
    (t<(approach+1)*step?forward:backward).push(distance(points[i],history[j][1]));
  }
  return {held_approach_p95_m:p95(forward),held_reverse_p95_m:backward.length?p95(backward):null};
}

// Counterfactual draws only. Preserve every original draw and all network events.
export function fillGaps(times,until,gap=2*step) {
  assert(Number.isSafeInteger(gap) && gap>0);
  const filled=[];
  for(const time of times) {
    while(filled.at(-1)+gap<time)filled.push(filled.at(-1)+gap);
    filled.push(time);
  }
  while(filled.at(-1)+gap<=until*step)filled.push(filled.at(-1)+gap);
  return filled;
}

// Valid only on the common virtual clock with two service slots per publication.
// Delayed receipts describe their own tick. Stop accumulating lag after release.
export function observedReserve(latest,ack,lead,last=Infinity) {
  return latest?Math.max(0,Math.min(last,2*latest)-ack-lead):3;
}

function measureSchedule({times,draws,variants,history,approach,last,region,foot,ahead,contact,scenario}) {
  assert.equal(draws.length,times.length);
  const reverse=last>approach;
  const turn=times.findIndex(t=>t>=(approach+1)*step);
  const release=times.findIndex(t=>t>=(last+1)*step);
  assert(turn>0 && release>=turn && (!reverse || release>turn));
  const results={};
  for(const {name,points} of variants) {
    const errors=points.map((pos,i)=>distance(pos,draws[i]));
    const stopped=points.findLastIndex(p=>distance(p,region)>.001)+1;
    const back=points.findIndex((p,i)=>i>=turn && ahead(p)<ahead(points[i-1])-.001);
    assert(!reverse || back>=turn);
    assert(distance(points.at(-1),region)<.001 && distance(points[0],foot)>.001);
    const hit=contact(points);
    const held=heldErrors(times,points,history,approach,last);
    results[name]={approach_p95_m:p95(errors.slice(0,turn)),
      reverse_p95_m:reverse?p95(errors.slice(turn,release)):null,...held,
      contact_ms:scenario==='contact' && hit>=0 && hit<turn?times[hit]/ms:null,
      reverse_ms:reverse?(times[back]-(approach+1)*step)/ms:null,
      settle_ms:(times[Math.max(stopped,release)]-(last+1)*step)/ms,
      release_jump_m:distance(points[release],points[release-1]),
      max_jump_m:Math.max(...points.map((p,i)=>distance(p,i?points[i-1]:foot)))};
  }
  return {times,results};
}

// Pool four timing windows per physical path without treating them as new paths.
export function summarizeDraws(rows) {
  const keys=new Set(rows.map(r=>[r.turn,r.arm,r.guard,r.scenario,r.latency_ms].join('/')));
  assert.equal(keys.size,54);
  assert.equal(rows.length,keys.size);
  const summary={};
  const experiments=rows[0].timer1000?['timer3000','timer2500','timer2000','timer1500','timer1000']:
    ['gap4000','gap3000','gap2500','gap2000'];
  for(const clock of ['regular','recorded',...experiments]) {
    const suffixes=clock==='regular'?['']:['','_q1','_q2','_q3'];
    const schedules=suffixes.flatMap(s=>rows.map(row=>{
      const schedule=row[clock+s];
      if(experiments.includes(clock)) {
        const times=new Set(schedule.times);
        assert(row['recorded'+s].times.every(t=>times.has(t)));
        assert(schedule.times.every((t,i)=>!i || t>schedule.times[i-1]));
        if(clock.startsWith('gap'))
          assert(schedule.times.every((t,i)=>!i || t-schedule.times[i-1]<=Number(clock.slice(3))));
      }
      return schedule;
    }));
    const results={};
    for(const name of Object.keys(rows[0].regular.results)) {
      const views=schedules.map(s=>s.results[name]);
      const score=prefix=>{
        const errors=views.map(v=>Math.max(v[prefix+'approach_p95_m'],v[prefix+'reverse_p95_m']??0));
        assert(errors.every(Number.isFinite));
        const pass=errors.map(e=>e<=.10);
        return {passed:pass.filter(Boolean).length,worst_p95_m:Math.max(...errors),
          all_windows:rows.filter((_,i)=>suffixes.every((_,j)=>pass[i+j*rows.length])).length};
      };
      results[name]={draw:score(''),held:score('held_'),contacts:views.filter(v=>v.contact_ms!==null).length,
        max_jump_m:Math.max(...views.map(v=>v.max_jump_m)),
        max_reverse_ms:Math.max(...views.map(v=>v.reverse_ms??0)),
        max_settle_ms:Math.max(...views.map(v=>v.settle_ms))};
    }
    summary[clock]={cases:schedules.length,draws:schedules.reduce((n,s)=>n+s.times.length,0),results};
  }
  return summary;
}
