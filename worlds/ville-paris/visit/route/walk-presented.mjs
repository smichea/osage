// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';

const submit='SubmitCompositorFrameToPresentationCompositorFrame';
const phases=['SubmitToReceiveCompositorFrame','ReceiveCompositorFrameToStartDraw','StartDrawToSwapStart','Swap'];

// Local async tracks are reused. Only join an end to the currently open
// span on that process, track and event name, preserving order at ties.
function spans(events) {
  const active=new Map(),output=[];
  for(const e of events) {
    if(!e.local || !['b','e'].includes(e.ph))continue;
    const key=[e.pid,e.local,e.name].join('/');
    if(e.ph==='b') {
      assert(!active.has(key),'overlapping Chromium spans on the same local track');
      active.set(key,e);
    }else if(active.has(key)) {
      output.push({...active.get(key),end:e.ts});
      active.delete(key);
    }
  }
  return output;
}

const inside=(outer,inner)=>outer.local===inner.local && outer.ts<=inner.ts && inner.end<=outer.end;

export function presentedFrames(events,main) {
  const page=events.filter(e=>e.pid===main.pid).sort((a,b)=>a.ts-b.ts);
  const marks=page.filter(e=>e.tid===main.tid && e.name.startsWith('osage.walk.'));
  const intervals=spans(page);
  const named=name=>intervals.filter(e=>e.name===name);
  const renders=named('AnimationFrame::Render').filter(e=>e.tid===main.tid);
  const animations=named('AnimationFrame').filter(e=>e.tid===main.tid);
  const presentations=page.filter(e=>e.name==='AnimationFrame::Presentation' && e.ph==='n');
  const displays=new Set(events.filter(e=>e.name==='Display::FrameDisplayed' && e.ph==='I').map(e=>e.ts));
  const reporters=named('PipelineReporter');
  const submissions=named(submit);
  const parts=phases.map(named);
  const seen=new Set();
  return marks.map((mark,index)=>{
    const row={index,mark_us:mark.ts};
    const render=renders.filter(e=>e.ts<=mark.ts && mark.ts<=e.end);
    if(render.length!==1)return {...row,missing:'render'};
    const frames=animations.filter(e=>inside(e,render[0]));
    if(frames.length!==1 || !frames[0].animation)return {...row,missing:'animation'};
    const frame=frames[0];
    assert(!seen.has(frame.animation),'two walking marks in one animation');
    seen.add(frame.animation);
    row.animation=frame.animation;
    const matches=presentations.filter(e=>e.animation===frame.animation && e.local===frame.local);
    if(matches.length!==1)return {...row,missing:'presentation'};
    const presentation=matches[0];
    if(presentation.ts<frame.end)return {...row,missing:'display',display_failure:'before-animation-end'};
    if(!displays.has(presentation.ts))return {...row,missing:'display',display_failure:'no-display-event'};
    row.display_us=presentation.ts;
    row.latency_us=presentation.ts-mark.ts;
    // The animation's original BeginFrame owns the main-thread update. A later
    // partial compositor frame can be presented at the same timestamp.
    if(!Number.isSafeInteger(frame.sequence) || !Number.isSafeInteger(frame.source))
      return {...row,missing:'begin-frame'};
    const candidates=reporters.filter(e=>e.state==='STATE_PRESENTED_ALL' &&
      e.sequence===frame.sequence && e.source===frame.source && e.ts<=mark.ts && e.end>=presentation.ts);
    const links=candidates.flatMap(e=>submissions.filter(s=>inside(e,s) &&
      s.ts>=mark.ts && s.end===presentation.ts));
    if(links.length!==1)return {...row,missing:'submission'};
    const link=links[0];
    const stages=parts.map(list=>list.filter(s=>inside(link,s)));
    if(stages.some(list=>list.length!==1))return {...row,missing:'stages'};
    const [receive,wait,draw,swap]=stages.map(([s])=>s);
    if(link.ts!==receive.ts || receive.end!==wait.ts || wait.end!==draw.ts ||
       draw.end!==swap.ts || swap.end!==link.end)return {...row,missing:'boundaries'};
    row.pipeline={sequence:frame.sequence,source:frame.source,submit_us:link.ts,
      to_submit_us:link.ts-mark.ts,receive_us:receive.end-receive.ts,
      wait_draw_us:wait.end-wait.ts,draw_us:draw.end-draw.ts,swap_us:swap.end-swap.ts};
    return row;
  });
}

// Every mark is taken after drawing. Count later marks already reached at
// each boundary on the same Chromium clock, without assuming FIFO depth.
export function presentationSummary(rows) {
  const complete=rows.filter(row=>row.pipeline);
  const duration={},newer={};
  if(complete.length) {
    for(const field of ['latency_us','to_submit_us','receive_us','wait_draw_us','draw_us','swap_us']) {
      const values=complete.map(r=>field==='latency_us'?r.latency_us:r.pipeline[field]).sort((a,b)=>a-b);
      duration[field]={median:values[Math.ceil(values.length/2)-1],p95:values[Math.ceil(.95*values.length)-1]};
    }
    for(const row of complete) {
      const p=row.pipeline;
      const draw=p.submit_us+p.receive_us+p.wait_draw_us;
      assert.equal(draw+p.draw_us+p.swap_us,row.display_us);
      for(const [name,time] of Object.entries({submit:p.submit_us,draw,swap:draw+p.draw_us,display:row.display_us})) {
        const depth=rows.findLastIndex(r=>r.mark_us<=time)-row.index;
        assert(depth>=0);
        const counts=newer[name]??={};
        counts[depth]=(counts[depth]??0)+1;
      }
    }
  }
  return {marks:rows.length,linked:rows.filter(r=>r.display_us!==undefined).length,
    complete:complete.length,duration,newer};
}
