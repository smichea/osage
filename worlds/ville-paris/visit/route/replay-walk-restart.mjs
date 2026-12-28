// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';

const us=ms=>Math.round(ms*1000);
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
const p95=values=>values.toSorted((a,b)=>a-b)[Math.ceil(.95*values.length)-1];

// Keep the first movement immediate. Never hide an acknowledged input or
// more than four steps. The display clock continues after the last sample.
export function shownSteps(count,ack,elapsedUs,reserve) {
  assert(Number.isInteger(count) && count>=0 && ack>=0 && ack<=count);
  assert(Number.isInteger(reserve) && reserve>=0 && reserve<=3);
  if(!count)return 0;
  assert(elapsedUs>=0);
  return Math.min(count,Math.max(1,ack,count-4,1+Math.floor(elapsedUs*60/1e6)-reserve));
}

// A gateway endpoint can belong to more than one offer. Preserve that
// uncertainty separately from the browser-to-host clock interval.
export function stageAt(row,drawUs,hostUs) {
  if(drawUs<us(row.offer_ms))return 'offer';
  if(hostUs<us(row.gateway_ms[0]))return 'transport';
  if(hostUs<us(row.gateway_ms[1]))return 'uncertain';
  if(hostUs<us(row.admitted_ms))return 'admission';
  if(hostUs<us(row.applied_ms))return 'service';
  return 'applied';
}

function ranges(rows,key) {
  const values=rows.map(r=>r[key]);
  return [0,1].map(i=>p95(values.map(v=>v[i])));
}

export function restartAudit(trial,trace,release) {
  const timeline=trial.restart_timeline;
  const head=trial.restart_supply.head;
  const last=head+timeline.length;
  const steps=trace.steps.filter(s=>Number(s.seq)>head && Number(s.seq)<=last);
  const first=steps[0];
  const ack=trace.acks.find(a=>a.accepted && Number(a.seq)===head && !a.window.draining);
  const finalAck=trace.acks.find(a=>a.accepted && Number(a.seq)>=last);
  assert(ack && finalAck && ack.doneUnixMs<=first.atUnixMs && finalAck.doneUnixMs>=release);
  assert.equal(steps.length,timeline.length);
  const {recorded_path:path}=trial.credit_service;
  const applied=new Map(path.map(([at,foot,n])=>[n,{at,foot}]));
  const batches=new Map();
  for(const [i,s] of steps.entries()) {
    const row=timeline[i];
    assert.equal(Number(s.seq),head+1+i);
    assert.equal(row.seq,Number(s.seq));
    assert.equal(row.sample_ms,s.doneUnixMs);
    const call=trace.sendCalls[row.cycle-1],prev=trace.sendCalls[row.cycle-2];
    assert(call.cycle===row.cycle && prev.cycle+1===row.cycle);
    assert(Number(prev.applied)+prev.pending<row.seq && row.seq<=Number(call.applied)+call.pending);
    assert(call.atUnixMs<=row.offer_ms && row.offer_ms<=call.doneUnixMs);
    assert.equal(row.applied_ms,applied.get(row.seq).at);
    assert(s.forward===1 && !s.right && !s.run && s.heading===first.heading && s.open &&
      s.revision===first.revision && s.ownerEpoch===first.ownerEpoch);
    assert(distance(s.after,applied.get(row.seq).foot)<.001);
    batches.set(row.cycle,(batches.get(row.cycle)??0)+1);
  }
  const draws=[];
  const controls=[0,1,2,3,1].map((reserve,i)=>({reserve,half:i===4,rows:[],firstDraw:null,maxHidden:0,
    previous:0,stationary:0,peakJump:0}));
  const until=finalAck.doneUnixMs;
  const targetFoot=applied.get(last).foot;
  for(const s of trace.steps.filter(s=>s.doneUnixMs>=release && s.doneUnixMs<until))
    assert(!s.forward && !s.right && !s.run);
  let prior;
  function show(c,stamp,display,count,acknowledged) {
    const elapsed=stamp-us(first.doneUnixMs);
    let shown=shownSteps(count,acknowledged,elapsed,c.reserve);
    if(c.half && count>=2 && shown===1 && elapsed*60>=1e6)shown=1.5;
    assert(shown>=c.previous);
    const point=display.slice();
    // Subtract only deferred movement from the ordinary smoothed display.
    for(let i=Math.floor(shown);i<count;i++)
      for(const axis of [0,2])point[axis]-=(steps[i].after[axis]-steps[i].before[axis])*Math.min(1,i+1-shown);
    if(shown && c.firstDraw===null)c.firstDraw=stamp;
    if(stamp<us(release) && c.previous && shown===c.previous)c.stationary++;
    if(c.previousPoint)c.peakJump=Math.max(c.peakJump,distance(point,c.previousPoint));
    c.previousPoint=point;
    c.previous=shown;
    c.maxHidden=Math.max(c.maxHidden,count-shown);
    if(shown===steps.length && !c.settled) {
      c.settled=stamp;
      c.finalError=distance(point,targetFoot);
      assert.deepEqual(point,display);
    }
    return point;
  }
  function finish(stamp,display,p,streaming) {
    const count=Number(p.applied)+p.pending.length-head;
    assert(count>=steps.length && !p.draining);
    for(const c of controls) {
      if(!c.settled)assert(p.walker.doorPanel.pose.open && p.walker.doorPanel.pose.ownerEpoch===BigInt(first.ownerEpoch));
      const point=show(c,stamp,display,steps.length,Math.min(steps.length,Number(p.applied)-head));
      if(c.half)assert(distance(streaming,point)<.000001);
    }
  }
  function draw(stamp,display,p,streaming) {
    const count=Number(p.applied)+p.pending.length-head;
    assert(count>=0 && count<=steps.length);
    assert(!count || stamp>=us(steps[count-1].doneUnixMs));
    const elapsed=stamp-us(first.doneUnixMs);
    const variants=controls.map(c=>{
      const point=show(c,stamp,display,count,Number(p.applied)-head);
      if(c.half)assert(distance(streaming,point)<.000001);
      const row={error:[Infinity,0],behind:[Infinity,-Infinity],point};
      c.rows.push(row);
      return row;
    });
    const row={stamp,count,stages:new Set(),needed:new Set(),batch:count?batches.get(timeline[count-1].cycle):0,
      burst:count?Math.max(0,count-1-Math.floor(elapsed*60/1e6)):0};
    draws.push(row);
    prior=stamp;
    return (now,foot,seq,lead)=>{
      for(const v of variants) {
        const error=distance(v.point,foot);
        const behind=(v.point[0]-foot[0])*Math.sin(first.heading)+(v.point[2]-foot[2])*Math.cos(first.heading);
        v.error[0]=Math.min(v.error[0],error);
        v.error[1]=Math.max(v.error[1],error);
        v.behind[0]=Math.min(v.behind[0],behind);
        v.behind[1]=Math.max(v.behind[1],behind);
      }
      if(lead<=.10) {
        row.stages.add('within');
        return;
      }
      const target=timeline.find(s=>s.seq>seq && s.seq<=head+count &&
        distance(display,applied.get(s.seq).foot)<=.10);
      assert(target,'no sampled step can close the measured lead');
      const stage=stageAt(target,stamp,now);
      assert.notEqual(stage,'applied');
      row.stages.add(stage);
      row.needed.add(target.seq);
    };
  }
  function recovery(drain,control=controls.find(c=>c.half)) {
    return ranges([...drain.map(error=>({error})),...control.rows],'error');
  }
  function report(drain) {
    assert(draws.length && prior<us(release));
    const variants=controls.map(c=>{
      assert(c.firstDraw===draws.find(d=>d.count).stamp);
      assert(c.settled && c.settled<us(until) && c.finalError<.001);
      return {reserve:c.reserve,half:c.half,maxHidden:c.maxHidden,stationary:c.stationary,peakJump:c.peakJump,
        p95_m:ranges(c.rows,'error'),behind_m:ranges(c.rows,'behind'),
        above:[0,1].map(i=>c.rows.filter(r=>r.error[i]>.10).length),
        recovery_m:recovery(drain,c),
        final_draw_ms:(c.settled-us(release))/1000,final_error_mm:c.finalError*1000};
    });
    const stages={};
    for(const key of ['offer','transport','uncertain','admission','service'])
      stages[key]=[draws.filter(r=>r.stages.size===1 && r.stages.has(key)).length,
        draws.filter(r=>r.stages.has(key)).length];
    return {head,commands:steps.length,firstBatch:batches.get(timeline[0].cycle),
      sample_ms:first.doneUnixMs-ack.doneUnixMs,first_draw_ms:controls[0].firstDraw/1000-ack.doneUnixMs,
      final_ack_ms:finalAck.doneUnixMs-release,stages,variants,
      draws:draws.map(r=>({...r,stages:[...r.stages],needed:[...r.needed]}))};
  }
  return {draw,finish,report,release,until,recovery};
}
