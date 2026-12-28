// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {presentedFrames,presentationSummary} from './walk-presented.mjs';
import {pathToFileURL} from 'node:url';

function us(t) {
  const value=Math.round(t*1000);
  assert(Number.isSafeInteger(value));
  return value;
}

// Every interval belongs to the page. A send or a step can be nested in tickWalk.
function coverage(intervals,start,end) {
  let cursor=start,busy=0,silence=0;
  for(const [a,b] of intervals) {
    if(b<=start || a>=end)continue;
    silence=Math.max(silence,a-cursor);
    busy+=Math.max(0,Math.min(end,b)-Math.max(cursor,a));
    cursor=Math.max(cursor,b);
  }
  return {busy,silence:Math.max(silence,end-cursor)};
}

// A user timing mark follows each recorded frame on the walker's main thread.
// Its paired timestamps align the Chromium monotonic and page epoch clocks.
export function alignTimeline({events,marks},frames) {
  assert(marks.length===frames.length && marks.length>1);
  const thread=e=>e.pid+':'+e.tid;
  const anchors=events.filter(e=>e.name.startsWith('osage.walk.')).sort((a,b)=>a.ts-b.ts);
  assert.equal(anchors.length,marks.length);
  const main=thread(anchors[0]);
  const offsets=anchors.map((e,i)=>{
    assert(e.name==='osage.walk.'+(i+1) && e.ph==='I' && thread(e)===main);
    assert(Number.isSafeInteger(e.ts) && (!i || e.ts>anchors[i-1].ts));
    const t=us(marks[i]);
    assert(t>=frames[i][4] && (!frames[i+1] || t<=frames[i+1][0]));
    return t-e.ts;
  }).sort((a,b)=>a-b);
  const lo=offsets[0],hi=offsets.at(-1),offset=offsets[Math.floor(offsets.length/2)];
  assert(hi-lo<=1000,'page and Chromium clocks disagree by over one millisecond');
  const tasks=[],timers=[],callbacks=[],displays=[];
  for(const e of events) {
    if(e.name==='Display::FrameDisplayed' && e.ph==='I') {
      assert(Number.isSafeInteger(e.ts));
      displays.push(e);
    }
    if(thread(e)!==main || e.ph!=='X')continue;
    const spans=e.name==='RunTask'?tasks:e.name==='TimerFire'?timers:e.name==='FireAnimationFrame'?callbacks:null;
    if(!spans)continue;
    assert(Number.isSafeInteger(e.ts) && Number.isSafeInteger(e.dur) && e.dur>=0);
    spans.push([e.ts+offset,e.ts+offset+e.dur]);
  }
  for(const spans of [tasks,timers,callbacks])spans.sort((a,b)=>a[0]-b[0]);
  assert(tasks.length && callbacks.length,'missing page task trace');
  assert.equal(new Set(displays.map(thread)).size,1,'expected one Chromium display thread');
  // Count displays at the extremes of the observed offset range. A display
  // event describes the whole browser and carries no walking frame identity.
  const intervals=frames.slice(1).map((frame,i)=>{
    const start=frames[i][1],end=frame[1];
    let certain=0,possible=0;
    for(const {ts} of displays) {
      if(start<=ts+lo && ts+hi<end)certain++;
      if(start<=ts+hi && ts+lo<end)possible++;
    }
    return {certain,possible};
  });
  const displayTimes=displays.map(e=>e.ts+offset).sort((a,b)=>a-b);
  const distances=frames.map(([,start])=>Math.min(...callbacks.map(([a,b])=>Math.max(0,a-start,start-b))));
  const metadata={main,display:thread(displays[0]),offset_us:offset,spread_us:hi-lo,intervals,
    draws_inside_callback:distances.filter(d=>d===0).length,max_callback_distance_us:Math.max(...distances)};
  if(events.some(e=>e.name==='AnimationFrame' && e.ph==='b')) {
    metadata.presented=presentedFrames(events,anchors[0]);
    metadata.submission=presentationSummary(metadata.presented);
  }
  return {metadata,tasks,timers,callbacks,displayTimes};
}

export function frameGaps(trace) {
  assert(trace.mode==='page' && trace.realms.length===1 && !trace.lifecycle.length);
  const frames=trace.walkFrames.map(frame=>frame.map(us));
  assert(frames.length>1);
  const intervals=(rows,timer=false)=>rows.map(row=>{
    assert.equal(row.realm,trace.realms[0].realm);
    const start=us(timer?row.timer.atUnixMs:row.atUnixMs);
    const end=us(row.doneUnixMs);
    assert(start<=us(row.atUnixMs) && us(row.atUnixMs)<=end);
    return [start,end];
  });
  const calls=intervals(trace.sendCalls,true);
  const acks=intervals(trace.acks);
  const all=[...calls,...acks,...intervals(trace.steps)].sort((a,b)=>a[0]-b[0]);
  const timers=calls.filter((_,i)=>trace.sendCalls[i].timer.source==='interval');
  const gaps=[],opportunities=[];
  const tasks=[],render=[];
  if(trace.pageWork) {
    assert.equal(trace.pageWork.origin,trace.realms[0].originUnixMs);
    for(const row of trace.pageWork.rows) {
      const start=us(row.start),end=us(row.end);
      assert(start<=end);
      if(row.type==='longtask')tasks.push([start,end]);
      else {
        assert.equal(row.type,'long-animation-frame');
        if(row.render!==null) {
          const time=us(row.render);
          assert(start<=time && time<=end);
          render.push([time,end]);
        }
      }
    }
    for(const list of [tasks,render])list.sort((a,b)=>a[0]-b[0]);
  }
  const aligned=trace.timeline?alignTimeline(trace.timeline,frames):undefined;
  const mainAndWalk=aligned?[...all,...aligned.tasks].sort((a,b)=>a[0]-b[0]):[];
  const combined=[...all,...tasks].sort((a,b)=>a[0]-b[0]);
  for(const [i,frame] of frames.entries()) {
    assert(frame.length===5 && frame.every((t,j)=>!j || frame[j-1]<=t));
    if(!i)continue;
    const [,draw,drawEnd,,end]=frames[i-1];
    const [enter,next]=frame;
    assert(end<=enter && next>draw);
    const eligible=timers.filter(([a,b])=>end<=a && b<=enter);
    opportunities.push(...eligible.map(([,b])=>b));
    if(next-draw<=50000)continue;
    const {busy,silence}=coverage(all,end,enter);
    // Rendering phases can include scheduling waits. Keep them separate
    // from the union of synchronous calls and long task intervals.
    const extra=trace.pageWork?{long_task_us:coverage(tasks,end,enter).busy,
      task_outside_walk_us:coverage(combined,end,enter).busy-busy,
      long_frame_render_us:coverage(render,end,enter).busy}:{};
    if(aligned) {
      const {certain,possible}=aligned.metadata.intervals[i-1];
      const union=coverage(mainAndWalk,end,enter).busy;
      const taskTime=coverage(aligned.tasks,end,enter).busy;
      const edgeTasks=aligned.tasks.filter(([a,b])=>a<end || b>enter);
      const edgeTime=coverage(edgeTasks,end,enter).busy;
      const first=aligned.displayTimes.find(t=>t>=draw);
      if(certain===1 && possible===1 && end<=first && first<enter) {
        const before=coverage(mainAndWalk,end,first).busy;
        Object.assign(extra,{split_display:1,to_display_us:first-end,from_display_us:enter-first,
          uncovered_to_display_us:first-end-before,uncovered_from_display_us:enter-first-(union-before)});
      }
      Object.assign(extra,{display_min:certain,display_max:possible,
        edge_task_us:edgeTime,interior_task_us:taskTime-edgeTime,
        display_before_end:Number(first<end),display_between_callbacks:Number(first>=end && first<enter),
        main_task_us:taskTime,
        main_outside_walk_us:union-busy,remaining_us:enter-end-union,
        timer_fire_us:coverage(aligned.timers,end,enter).busy,
        animation_callback_us:coverage(aligned.callbacks,end,enter).busy});
    }
    gaps.push({...extra,index:i,period_us:next-draw,draw_us:drawEnd-draw,exit_us:end-drawEnd,
      between_us:enter-end,entry_us:next-enter,covered_us:busy,uncovered_us:enter-end-busy,
      longest_uncovered_us:silence,interval_calls:eligible.length,
      reconciliations:acks.filter(([a,b])=>end<=a && b<=enter).length});
  }
  return {gaps,timeline:aligned?.metadata,opportunities:[...new Set(opportunities)].sort((a,b)=>a-b)};
}

// The simulation uses 60 units per ms. Keep every original draw. An interval
// callback may offer an extra draw only after its send has returned.
export function timerDraws(times,originMs,opportunities,until,minimum) {
  assert(minimum>0 && times[0]===1000);
  const origin=us(originMs);
  const candidates=opportunities.map(t=>1000+Math.round((t-origin)*.06));
  const result=[];
  let i=0;
  for(const t of candidates) {
    if(t<=times[0] || t>until*1000)continue;
    while(times[i]<=t)result.push(times[i++]);
    if(t-result.at(-1)>=minimum)result.push(t);
  }
  return result.concat(times.slice(i));
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const presentationsOnly=process.argv[2]==='--presentations-only';
  const paths=process.argv.slice(presentationsOnly?3:2);
  assert(paths.length,'pass network-trace.json paths');
  const reports=[];
  for(const path of paths) {
    const bytes=await readFile(path);
    const trace=JSON.parse(bytes);
    // Ordinary walking has no wake timer samples. Presentation feedback
    // needs only the captured draws and their Chromium timeline anchors.
    if(presentationsOnly) {
      assert(trace.mode==='page' && trace.realms.length===1 && !trace.lifecycle.length);
      const frames=trace.walkFrames.map(frame=>frame.map(us));
      for(const [i,frame] of frames.entries()) {
        assert(frame.length===5 && frame.every((t,j)=>!j || frame[j-1]<=t));
        assert(!i || frames[i-1][4]<=frame[0]);
      }
      const {metadata}=alignTimeline(trace.timeline,frames);
      reports.push({path,sha256:createHash('sha256').update(bytes).digest('hex'),
        frames:frames.length,timeline:metadata});
      continue;
    }
    const {gaps,timeline}=frameGaps(trace);
    const totals={};
    for(const gap of gaps)for(const [key,value] of Object.entries(gap)) {
      if(key!=='index' && key!=='longest_uncovered_us')totals[key]=(totals[key]??0)+value;
    }
    reports.push({path,sha256:createHash('sha256').update(bytes).digest('hex'),
      frames:trace.walkFrames.length,timeline,page_work:Boolean(trace.pageWork),count:gaps.length,totals,gaps});
  }
  process.stdout.write(JSON.stringify(reports,null,2)+'\n');
}

// Test a copy of the preceding callback and pipeline against fixed observed
// times. Swap can overlap. Require ordered submission and display, and
// separate compositor draws. A fit is only a scheduling opportunity.
export function cameraSlots(trace,inserted,releaseMs) {
  const frames=trace.walkFrames.map(f=>f.map(us));
  const {metadata,tasks,timers}=alignTimeline(trace.timeline,frames);
  const walk=[...trace.steps,...trace.acks,...trace.sendCalls].map(e=>[us(e.timer?.atUnixMs??e.atUnixMs),us(e.doneUnixMs)]);
  const long=trace.pageWork.rows.filter(r=>r.type==='longtask').map(r=>[us(r.start),us(r.end)]);
  const result=fitCameraSlots(frames,metadata,tasks,[...walk,...long],inserted,us(releaseMs));
  const sources={walk,timers,tasks,acks:trace.acks.map(e=>[us(e.atUnixMs),us(e.doneUnixMs)])};
  for(const [name,ranges] of Object.entries(sources)){
    ranges.sort((a,b)=>a[0]-b[0]);
    for(const g of result.gaps)for(const slot of g.slots)
      slot[name+'_us']=coverage(ranges,slot.at,slot.at+g.work_us).busy;
  }
  // Optimistic control. Remove even nested work during reconciliation,
  // holding every other time fixed. This cannot free an enclosing task
  // for real dispatch without a yield.
  const cuts=sources.acks;
  const relaxed=fitCameraSlots(frames,metadata,tasks,[...walk,...long],inserted,us(releaseMs),cuts);
  result.without_ack_gaps=relaxed.feasible_gaps;
  for(const [i,g] of relaxed.gaps.entries()){
    result.gaps[i].without_ack_us=g.first_fit_us;
    result.gaps[i].without_ack_free_us=g.free_us;
  }
  return result;
}

// One extra callback. Keep both neighbours, and charge a complete copy
// of the selected callback before the next recorded work.
export function returnSlot(start,end,work,occupied){
  assert([start,end,work].every(Number.isSafeInteger) && work>0);
  let cursor=start,longest=0,at=null;
  for(const [a,b] of [...occupied].sort((x,y)=>x[0]-y[0]).concat([[end,end+1]])){
    assert(Number.isSafeInteger(a) && Number.isSafeInteger(b) && a<=b);
    if(a===b || b<=cursor)continue;
    const room=Math.min(a,end)-cursor;
    longest=Math.max(longest,room);
    if(at===null && room>=work)at=cursor;
    cursor=Math.max(cursor,b);
    if(cursor>=end)break;
  }
  return {at,longest_us:longest,work_us:work};
}

export function returnService(presented,i,source,stamp,cutoff,...slots){
  const left=presented[i],right=presented[i+1],copy=presented[source].pipeline;
  assert(left.index===i && right.index===i+1 && left.pipeline && right.pipeline &&
    left.display_us<right.display_us && left.pipeline.submit_us<right.pipeline.submit_us);
  for(const image of [left,right]){
    const p=image.pipeline;
    assert([p.submit_us,p.receive_us,p.wait_draw_us,p.draw_us,p.swap_us].every(x=>Number.isSafeInteger(x) && x>=0));
    assert.equal(p.submit_us+p.receive_us+p.wait_draw_us+p.draw_us+p.swap_us,image.display_us);
  }
  const deadline=Math.min(right.display_us-right.pipeline.swap_us-right.pipeline.draw_us,cutoff-1);
  for(const result of slots){
    if(result.at===null)continue;
    const submit=copy.submit_us+result.at-stamp;
    // Give the copy no extra queue delay. Preserve receipt, draw and swap.
    const draw=Math.max(left.display_us,submit+copy.receive_us);
    result.ordered=left.pipeline.submit_us<submit && submit<right.pipeline.submit_us;
    result.margin_us=deadline-draw-copy.draw_us-copy.swap_us;
    result.fits=result.ordered && result.margin_us>=0;
  }
  return {serial_us:deadline-left.display_us,service_us:copy.draw_us+copy.swap_us};
}

// Bound page activity between admission and the final stream read.
// An uncovered interval is not evidence that the record had arrived.
export function openingReadCoverage(trace,wire,{metadata,tasks}){
  const events=trace.privateOpenings,rows=wire.private_openings;
  const [lo,hi]=wire.host_minus_predictor_clock_ms,spread=metadata.spread_us;
  assert(events.length && events.length===rows.length && lo<=hi);
  const expanded=tasks.map(([a,b])=>[a-spread,b+spread]);
  const contracted=tasks.filter(([a,b])=>b-a>2*spread).map(([a,b])=>[a+spread,b-spread]);
  let cursor=0;
  return events.map((e,i)=>{
    const row=rows[i],r=e.independent,proof=row.independent;
    assert(e.session===wire.session && e.actor===wire.actor && row.revision===Number(e.revision) &&
      row.restart===Number(e.restart) && row.tail===Number(e.tail) && row.admitted_us===Number(e.admittedUs));
    assert(r && proof && r.start>=cursor && r.end>r.start && r.start===proof.start && r.end===proof.end &&
      proof.bytes===r.end-r.start && r.readUnixMs<=r.decodedUnixMs && r.decodedUnixMs<=e.at,
      'unverified independent opening read');
    cursor=r.end;
    assert.equal(proof.read_to_decode_ms,r.decodedUnixMs-r.readUnixMs);
    assert.equal(proof.decode_to_listener_ms,e.at-r.decodedUnixMs);
    assert.deepEqual(proof.admission_to_read_ms,[lo,hi].map(d=>r.readUnixMs+d-row.admitted_us/1000));
    const end=us(r.readUnixMs);
    const earliest=row.admitted_us-Math.ceil(hi*1000),latest=row.admitted_us-Math.floor(lo*1000);
    const marks=trace.timeline.marks;
    assert(earliest<=end && earliest>=us(marks[0]) && end<=us(marks.at(-1)),
      'opening outside page measurements');
    const start=Math.min(end,latest);
    const minimum=coverage(contracted,start,end),maximum=coverage(expanded,earliest,end);
    const occupied=coverage(expanded,start,end);
    return {revision:row.revision,restart:row.restart,...proof,
      busy_us:[minimum.busy,maximum.busy],uncovered_min_us:end-start-occupied.busy,
      largest_uncovered_min_us:occupied.silence};
  });
}

// A separate delivery task must finish before the draw task starts.
// The callback could start anywhere in its enclosing task. Credit even
// the whole leading part of that task to the delivery in this bound.
export function previewDispatch(frames,preview,{metadata,tasks}){
  if(!preview.targets)return [];
  const spread=metadata.spread_us;
  function enclosing(start,end){
    const hits=tasks.filter(([a,b])=>Math.max(-spread,end-b)<=Math.min(spread,start-a));
    return hits.length===1?hits[0]:null;
  }
  const receipt=enclosing(preview.receipt_us,preview.receipt_us);
  const indices=new Set(preview.targets.filter(t=>t.earlier_by_us>0).map(t=>t.latest_extension_draw));
  return [...indices].map(index=>{
    const f=frames[index],draw=enclosing(f[0],f[4]);
    if(!draw || !receipt)return {index,excluded:'ambiguous page task'};
    const lo=Math.max(-spread,f[4]-draw[1],preview.receipt_us-receipt[1]);
    const hi=Math.min(spread,f[0]-draw[0],preview.receipt_us-receipt[0]);
    assert(lo<=hi,'inconsistent page task alignment');
    return {index,task_lead_us:receipt[0]-draw[0],
      receipt_after_start_us:[hi,lo].map(d=>preview.receipt_us-d-draw[0]),
      receipt_task_prefix_us:[hi,lo].map(d=>preview.receipt_us-d-receipt[0])};
  });
}

export function returnSlots(trace,release,first,join,upMs,aligned){
  const frames=trace.walkFrames.map(f=>f.map(us));
  const {metadata,tasks}=aligned??alignTimeline(trace.timeline,frames);
  const {spread_us:spread,offset_us:offset,presented}=metadata;
  const occupied=tasks.map(([a,b])=>[a-spread,b+spread]);
  for(const e of [...trace.steps,...trace.acks,...trace.sendCalls])
    occupied.push([us(e.timer?.atUnixMs??e.atUnixMs),us(e.doneUnixMs)]);
  for(const e of trace.pageWork.rows)if(e.type==='longtask')occupied.push([us(e.start),us(e.end)]);
  const fresh=trace.steps.find(e=>e.window.ordinal>release.window.ordinal);
  assert(fresh && fresh.forward===1);
  // A repeated acknowledgement can precede the first new command.
  const next=[...trace.steps,...trace.acks].find(e=>e.window.ordinal===release.window.ordinal+1);
  assert(next && next.window.ordinal<=fresh.window.ordinal);
  const up=us(upMs),gaps=[];
  for(let i=first-1;i<join && frames[i][0]<up;i++){
    const empty=i<first,source=empty?first:i;
    const work=frames[source][4]-frames[source][0];
    const start=Math.max(frames[i][4]+1,trace.walkDisplays[i].nowUs+16667,us(release.doneUnixMs)+1);
    const end=Math.min(up-1,frames[i+1][0]-1,empty?us(next.atUnixMs)-1:up);
    const latest=frames[i+1][0]-16667;
    const stop=Math.min(end,latest+work);
    const slot=returnSlot(start,stop,work,occupied);
    // Keep page events fixed even in the control without Chromium tasks.
    const relaxed=returnSlot(start,stop,work,occupied.slice(tasks.length));
    const service=returnService(presented,i,source,frames[source][0],up-offset-spread,slot,relaxed);
    const shown=presented[i+1].display_us+offset;
    const visibility=shown+spread<up?'before':shown-spread<up?'uncertain':'late';
    const gap={after:i,empty,start,end,visibility,...service,...slot,relaxed};
    gaps.push(gap);
  }
  return gaps;
}

function subtractSpans(ranges,cuts){
  const remaining=[];
  let j=0;
  for(const [start,end] of ranges){
    let cursor=start;
    while(j<cuts.length && cuts[j][1]<=start)j++;
    for(let k=j;k<cuts.length && cuts[k][0]<end;k++){
      const [a,b]=cuts[k];
      if(cursor<a)remaining.push([cursor,a]);
      cursor=Math.max(cursor,b);
    }
    if(cursor<end)remaining.push([cursor,end]);
  }
  return remaining.sort((a,b)=>a[0]-b[0]);
}

export function fitCameraSlots(frames,metadata,tasks,page,inserted,release,cuts=[]) {
  const {presented,offset_us:offset,spread_us:spread}=metadata;
  assert(Number.isSafeInteger(release) && Number.isSafeInteger(offset) && spread>=0);
  assert([...tasks,...page].every(([x,y])=>Number.isSafeInteger(x) && Number.isSafeInteger(y) && x<=y));
  const order=(a,b)=>a[0]-b[0];
  const occupied=margin=>[...page,...tasks.map(([a,b])=>[a-margin,b+margin])].sort(order);
  assert(cuts.every(([x,y],i)=>x<=y && (!i || cuts[i-1][0]<=x)));
  const nominal=occupied(0),guarded=subtractSpans(occupied(spread),cuts);
  const draw=p=>p.submit_us+p.receive_us+p.wait_draw_us;
  const gaps=[];
  for(const {after:i,at} of inserted){
    const a=presented[i],b=presented[i+1];
    assert(a.index===i && b.index===i+1 && a.pipeline && b.pipeline,'missing camera pipeline');
    const left=a.pipeline,right=b.pipeline;
    const start=frames[i][0],work=frames[i][4]-start,next=frames[i+1][0];
    const stop=Math.min(release-work,next-Math.max(work,16667));
    assert(work>0 && at>frames[i][4] && at<stop && b.display_us>a.display_us);
    // Translate the observed preceding stages by the shift in page time.
    // The common clock offset cancels when comparing two Chromium events.
    const earliest=start+left.draw_us;
    const latest=start+Math.min(right.submit_us-left.submit_us-1,
      draw(right)-draw(left)-left.draw_us,b.display_us-a.display_us-1);
    let gap=gaps.at(-1);
    if(gap?.after!==i){
      assert(!gap || gap.after<i);
      const end=Math.min(release,next);
      gap={after:i,work_us:work,slots:[],free_us:coverage(guarded,at,end).silence};
      gaps.push(gap);
      // Search once per gap, starting at its first proposed draw. A
      // deferred start may replace multiple competing proposals.
      let cursor=Math.max(at,earliest);
      for(const [x,y] of guarded){
        if(cursor+work<=x)break;
        if(cursor<y)cursor=y;
      }
      if(cursor<stop && cursor<=latest)gap.first_fit_us=cursor;
    }
    const pending=delta=>presented.slice(0,i+1).filter(r=>r.display_us+offset+delta>at).length;
    assert(!gap.slots.length || gap.slots.at(-1).at+work<=at);
    const busy=coverage(nominal,at,at+work).busy;
    const overlap=coverage(guarded,at,at+work).busy;
    const pipeline=earliest<=at && at<=latest;
    gap.slots.push({at,busy_us:busy,guarded_us:overlap,pending:[pending(-spread),pending(spread)],
      display_slack_us:b.display_us-a.display_us-(at-start),pipeline,fit:pipeline && !overlap});
  }
  const slots=gaps.flatMap(g=>g.slots);
  return {gaps,proposed:slots.length,occupied:slots.filter(s=>s.busy_us).length,
    pipeline:slots.filter(s=>s.pipeline).length,fit:slots.filter(s=>s.fit).length,
    feasible_gaps:gaps.filter(g=>g.first_fit_us!==undefined).length};
}

// Reconstruct event delivery from the original page clock. Only the
// driver sees the timeline. A timer at a draw or release loses the tie.
function projectionTimeline(trace,opening,clock){
  const events=[];
  const busy=[];
  const [pid,tid]=clock.main.split(':').map(Number);
  for(const e of trace.timeline.events){
    if(e.pid===pid && e.tid===tid && e.name==='RunTask' && e.ph==='X'){
      const at=e.ts+clock.offset_us;
      busy.push([at,at+e.dur]);
    }
  }
  for(const e of [...trace.steps,...trace.acks,...trace.sendCalls])
    busy.push([us((e.timer??e).atUnixMs),us(e.doneUnixMs)]);
  for(const e of trace.pageWork.rows)
    if(e.type==='longtask')busy.push([us(e.start),us(e.end)]);
  busy.sort((a,b)=>a[0]-b[0]);
  const release=trace.acks.find(e=>e.accepted && e.seq===opening.head && !e.window.pending);
  const stop=us(release.atUnixMs);
  const frames=trace.walkFrames;
  for(const [i,s] of trace.walkDisplays.entries()){
    if(s.phase!=='projected')continue;
    events.push({at:us(frames[i][4]),kind:'draw',i});
    events.push({at:us(frames[i+1][0]),kind:'reset'});
  }
  events.push({at:stop,kind:'release'});
  // The accepted pose can precede the step that filled the window.
  // openingWindow verified the intervening inputs and their ordinals.
  if(opening.fill){
    const step=trace.steps.find(e=>e.window.ordinal===opening.fill.ordinal);
    assert(step && step.window.draining && step.seq===opening.head &&
      step.window.applied===opening.base && step.doneUnixMs===opening.fill.doneUnixMs);
    events.push({at:us(step.doneUnixMs),kind:'fill',pending:step.window.pending,applied:step.window.applied});
  }
  for(const e of trace.sendCalls)events.push({at:us(e.doneUnixMs),kind:'send',pending:e.pending,applied:e.applied});
  for(const e of trace.acks)
    if(e.accepted && e!==release)events.push({at:us(e.doneUnixMs),kind:'pose',pending:e.window.pending,applied:e.seq});
  events.sort((a,b)=>a.at-b.at);

  return {events,busy};
}

export function projectionEvents(trace,opening,clock,Timer){
  const timer=new Timer(),records=[];
  const {events,busy}=projectionTimeline(trace,opening,clock);
  const frames=trace.walkFrames;
  let ticket,wake,cursor=0;
  for(const event of events){
    const {at,kind,i}=event;
    if(ticket && wake<at){
      records.push(timer.deliver(ticket,wake));
      break;
    }
    if(kind==='reset' || kind==='release'){
      const cancelled=timer.invalidate(at,kind==='release');
      if(cancelled)records.push(cancelled);
      ticket=undefined;
      if(kind==='release')break;
    }else if(kind==='draw'){
      const s=trace.walkDisplays[i];
      timer.projected(i,us(frames[i][0]),s.nowUs,at,s.foot,opening.path[s.index]);
    }else if(kind==='send'){
      const armed=timer.sent(at,event.pending);
      if(!armed)continue;
      ticket=armed;
      wake=armed.due_us;
      while(cursor<busy.length && busy[cursor][1]<=at)cursor++;
      for(let j=cursor;j<busy.length && busy[j][0]<=wake;j++)wake=Math.max(wake,busy[j][1]);
    }
  }
  return records;
}

// Delay the host timeout before accounting for page occupancy. The
// scheduler itself sees only the current projection and delivered events.
export function projectionWakes(trace,opening,clock,Scheduler){
  const {events,busy}=projectionTimeline(trace,opening,clock);
  const point=([x,y,z])=>({x,y,z});
  const path=opening.path.map(point),head=BigInt(opening.head);
  const first=events.findIndex(e=>e.kind==='draw');
  assert(first>=0);
  // Before the first projection only the four latest sends affect
  // timer history. Keep pose updates from the opening anchor onward.
  const history=events.slice(0,first).filter(e=>e.kind==='send').slice(-4);
  const stream=events.slice(first);
  const anchor=trace.acks.find(e=>e.window.ordinal===opening.ordinal && e.seq===opening.base);
  assert(anchor);
  const initial=events.slice(0,first).findLast(e=>(e.kind==='pose' || e.kind==='fill') && BigInt(e.applied)>=BigInt(opening.base));
  const panel={open:true,revision:3n,ownerEpoch:BigInt(anchor.ownerEpoch)};
  function simulate(delay){
    assert(Number.isSafeInteger(delay) && delay>=0);
    const records=[];
    let now=0,alarm,cursor=0;
    const host={
      nowUs:()=>now,
      setTimeout(run,ms){
        assert(!alarm && ms===1);
        let wake=now+ms*1000+delay;
        while(cursor<busy.length && busy[cursor][1]<=now)cursor++;
        for(let j=cursor;j<busy.length && busy[j][0]<=wake;j++)wake=Math.max(wake,busy[j][1]);
        return alarm={run,wake};
      },
      clearTimeout(handle){assert.equal(handle,alarm);alarm=undefined;}
    };
    const p={walker:{doorPanel:{pose:panel}},draining:true,resumeAt:0,pending:[]};
    const page={prediction:p,grant:Symbol(),opening:{head,path,panel,p}};
    const scheduler=new Scheduler({clock:host,read:()=>page,record:r=>records.push(r),
      visibility:new EventTarget(),signal:new AbortController().signal});
    for(const e of history){
      now=e.at;
      p.pending.length=e.pending;
      scheduler.sent();
    }
    p.applied=BigInt(initial?.applied??opening.base);
    p.pending.length=initial?.pending??anchor.window.pending;
    for(const e of stream){
      if(alarm && alarm.wake<e.at){
        now=alarm.wake;
        const {run}=alarm;
        alarm=undefined;
        run();
        break;
      }
      now=e.at;
      if(e.kind==='release'){
        scheduler.close();
        break;
      }
      if(e.kind==='reset')scheduler.beginFrame();
      if(e.kind==='draw'){
        const s=trace.walkDisplays[e.i];
        assert.equal(p.applied+BigInt(p.pending.length),head);
        scheduler.projected(e.i,us(trace.walkFrames[e.i][0]),{phase:s.phase,trigger:s.trigger,
          foot:point(s.foot),index:s.index,nowUs:s.nowUs});
      }
      if(e.kind==='pose' || e.kind==='send'){
        p.applied=BigInt(e.applied);
        p.pending.length=e.pending;
        if(e.kind==='send')scheduler.sent();
      }
    }
    assert(!alarm);
    return records;
  }
  return clock.delays.map(simulate);
}
