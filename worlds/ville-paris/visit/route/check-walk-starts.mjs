// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Run after summarize-door-admission.py --partial-matrix.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {frameWalkDue,stepTime,wakeWalkStart,WalkPrediction} from './prediction.js';
import {WalkRestartView} from './walk-restart-view.js';
import {createWalker} from './walker.js';

const [manifestFile,wasmFile,runs]=process.argv.slice(2);
const digest=b=>createHash('sha256').update(b).digest('hex');
const manifestBytes=await readFile(manifestFile), manifest=JSON.parse(manifestBytes);
async function asset(name) {
  const file=manifest.files[name];
  const bytes=await readFile(join(dirname(dirname(manifestFile)),file.path));
  assert.equal(digest(bytes),file.sha256);
  return JSON.parse(bytes);
}
const wasm=await readFile(wasmFile);
const [route,mesh,spec,module]=await Promise.all([
  asset('route'),asset('contact'),asset('door'),WebAssembly.compile(wasm)]);
const limit=22;

function schedule(trace,key,credit) {
  const movement=trace.steps.filter(s=>s.atUnixMs>=key);
  const first=movement[0];
  const batches=[];
  for(const c of trace.sendCalls) {
    if(c.atUnixMs<key) continue;
    assert(c.timer && c.timer.atUnixMs>=key && c.timer.atUnixMs<=c.atUnixMs);
    const count=Number(BigInt(c.applied)+BigInt(c.pending)-BigInt(first.seq)+1n);
    assert(count>(batches.at(-1)?.count??0));
    batches.push({at:c.timer.atUnixMs-key,source:c.timer.source,count});
    if(count>=limit) break;
  }
  assert(batches.at(-1)?.count>=limit);
  assert.equal(batches[0].source,credit.first_source);
  assert.equal(batches[0].count,credit.first_batch_steps);
  const steps=movement.slice(0,batches.at(-1).count);
  assert.equal(steps.length,batches.at(-1).count);
  for(const [i,s] of steps.entries()) {
    assert.equal(BigInt(s.seq),BigInt(first.seq)+BigInt(i));
    assert(s.available && s.forward===1 && !s.right && !s.run);
    for(const field of ['actor','realm','session','generation','heading','revision','open','ownerEpoch'])
      assert.equal(s[field],first[field],field);
  }
  const [x,,z]=first.before;
  assert.equal(steps.findIndex(s=>Math.hypot(s.after[0]-x,s.after[2]-z)>=.5)+1,limit);
  const events=batches.filter(b=>b.source==='interval');
  // A timer that consumed no step leaves the same elapsed credit between
  // samples below the stall clamp. Refuse longer gaps with missing callbacks.
  let previous=0;
  for(const {at} of events) {
    assert(at>=previous && at-previous<100,'ambiguous elapsed time');
    previous=at;
  }
  let frameEnd;
  for(const [entry,drawStart,,exit,end] of trace.walkFrames) {
    for(const [source,t] of [['frame-entry',entry],['frame-exit',exit]]) {
      const actual=batches[0].source===source && t<=key+batches[0].at &&
        key+batches[0].at<=(source==='frame-entry'?drawStart:end);
      if(actual) frameEnd=end-key;
      if(t>=key && t<=key+batches[0].at) events.push({source,at:actual?batches[0].at:t-key});
    }
  }
  if(batches[0].source!=='interval') assert(frameEnd!==undefined);
  return {first,steps,batches,frameEnd,events:events.sort((a,b)=>a.at-b.at)};
}

async function replay({first,steps,events},credit,partial) {
  const walker=await createWalker(route,mesh,{module,spec});
  walker.doorPanel.observe({id:'grenelle-door',open:first.open,revision:BigInt(first.revision),
    ownerEpoch:BigInt(first.ownerEpoch)});
  const [x,y,z]=first.before;
  const p=new WalkPrediction(walker,BigInt(first.actor),{x,y,z,applied:BigInt(first.seq)-1n},
    {confirmedIdle:true,deferRepeats:true});
  let now=0, remainder=credit, due=frameWalkDue(0,credit,partial);
  const offers=[],feet=[];
  let source, maxRecordedError=0;
  const session={sendWalk(actor,start,inputs) {
    assert.equal(start,BigInt(first.seq));
    assert.equal(actor,BigInt(first.actor));
    offers.push({at:now,source,count:inputs.length});
  }};
  for(const event of events) {
    if(event.source!=='interval' && (due===undefined || event.at<due)) continue;
    source=event.source;
    remainder+=(event.at-now)/1000;
    now=event.at;
    if(remainder<stepTime) continue;
    due=undefined;
    while(remainder>=stepTime) {
      p.step({forward:1,right:0,heading:first.heading});
      const foot=[p.position.x,p.position.y,p.position.z];
      const recorded=steps[feet.length];
      assert(recorded, "unexpected extra step");
      maxRecordedError=Math.max(maxRecordedError,Math.hypot(...foot.map((v,i)=>v-recorded.after[i])));
      feet.push(foot);
      remainder-=stepTime;
    }
    p.send(session);
  }
  assert.equal(feet.length,steps.length);
  const half=feet.findIndex(([a,,b])=>Math.hypot(a-x,b-z)>=.5)+1;
  assert.equal(half,limit);
  const at=n=>offers.find(o=>o.count>=n).at;
  return {offers,feet,max_recorded_error_mm:1000*maxRecordedError,first_ms:at(1),second_ms:at(2),half_ms:at(half)};
}

async function starts() {
  const matrix=JSON.parse(await readFile(join(runs,'partial-matrix.json')));
  const results=[];
  for(const turn of ['now','settled']) {
    for(const arm of ['frame','partial']) {
      const report=matrix[turn][arm];
      assert.equal(report.manifest_sha256,digest(manifestBytes));
      assert.equal(report.served_assets['/route/bollard-motion.wasm'],digest(wasm));
      const bytes=await readFile(join(runs,'partial-'+turn,'partial-'+arm,'network-trace.json'));
      const trace=JSON.parse(bytes);
      for(const leg of ['outbound_deadline','deadline']) {
        const {credit}=report[leg];
        const matches=trace.walkCredits.filter(c=>c.atUnixMs===credit.at_ms);
        assert.equal(matches.length,1);
        const c=matches[0];
        assert.equal(c.creditMs,credit.credit_ms);
        if(credit.first_source==='key') continue;
        const elapsed=c.creditMs-c.remainderMs;
        assert(Math.abs(c.atUnixMs-c.previousUnixMs-elapsed)<.002);
        const initial=wakeWalkStart(-elapsed,c.remainderMs/1000,0);
        assert(initial>=0 && initial<stepTime);
        const run=schedule(trace,c.atUnixMs,credit);
        const frame=await replay(run,initial,false), partial=await replay(run,initial,true);
        const actual=arm==='frame'?frame:partial;
        assert.equal(actual.offers.length,run.batches.length);
        for(const [i,b] of run.batches.entries()) {
          const o=actual.offers[i];
          assert.equal(o.count,b.count);
          assert.equal(o.source,b.source);
          assert(Math.abs(o.at-b.at)<=.2,'callback differs from recording');
        }
        assert.deepEqual(frame.feet,partial.feet);
        // A timer after the observed frame could be silent in the partial
        // run yet send the first step in the control. It cannot interrupt
        // the frame, or be silent once the next interval is due.
        const latest=frame.first_ms;
        let earliest=latest;
        if(run.frameEnd!==undefined && run.frameEnd<(run.batches[0].count+1)*1000*stepTime-c.creditMs)
          earliest=Math.min(run.frameEnd,latest);
        const summary=({feet,...times})=>times;
        results.push({turn,arm,leg,trace_sha256:digest(bytes),credit_ms:c.creditMs,
          first_advance_ms:[earliest-partial.first_ms,latest-partial.first_ms],
          frame:summary(frame),partial:summary(partial)});
      }
    }
  }
  assert(results.length,'no fractional starts');
  return results;
}

async function refillContacts() {
  const {visits}=JSON.parse(await readFile(join(runs,'refill-matrix.json')));
  const results=[];
  for(const visit of visits) {
    const {matrix,turn,arm,head,extra,conditional_feedback:feedback}=visit;
    if(!extra) continue;
    assert(feedback);
    assert.equal(visit.manifest_sha256,digest(manifestBytes));
    assert.equal(visit.kernel_sha256,digest(wasm));
    const bytes=await readFile(join(runs,matrix+'-'+turn,matrix+'-'+arm,'network-trace.json'));
    assert.equal(digest(bytes),visit.trace_sha256);
    const trace=JSON.parse(bytes);
    const held=trace.steps.find(s=>Number(s.seq)===head);
    const resumed=trace.steps.find(s=>Number(s.seq)===head+1);
    assert(!held.open && resumed.open && held.revision==='2' && resumed.revision==='3');
    assert.equal(held.ownerEpoch,resumed.ownerEpoch);
    const [before,after]=feedback.regional_feet;
    const pose=([x,y,z],n)=>({x,y,z,applied:BigInt(n)});
    const distance=(a,b)=>1000*Math.hypot(a.x-b.x,a.z-b.z);
    const walker=await createWalker(route,mesh,{module,spec});
    const observe=s=>walker.doorPanel.observe({id:'grenelle-door',open:s.open,
      revision:BigInt(s.revision),ownerEpoch:BigInt(s.ownerEpoch)});
    const actor=BigInt(held.actor);
    const initial=pose(before,head), target=pose(after,head+1);
    // Reconcile the original head while the extra step is still pending.
    // The predictor must retain the panel pose sampled with that input.
    observe(held);
    const p=new WalkPrediction(walker,actor,pose(held.before,head-1));
    p.step(held);
    p.step(held);
    observe(resumed);
    p.reconcile(initial);
    assert.equal(p.pending.length,1);
    assert.equal(p.panelHistory[0].open,false);
    const closed=p.position;
    p.reconcile(target);
    assert.equal(p.pending.length,0);
    const current=new WalkPrediction(walker,actor,initial);
    current.step(resumed);
    assert.equal(distance(closed,current.position),0,'panel state changed the refill step');
    assert(distance(closed,target)<1,'refill step differs from the regional foot by at least 1 mm');
    results.push({matrix,turn,arm,head,closed_mm:distance(initial,closed),
      open_mm:distance(initial,current.position),regional_mm:distance(initial,target),
      panel_delta_mm:distance(closed,current.position),correction_mm:distance(closed,target)});
  }
  assert(results.length,'no refill inputs');
  return results;
}

const deadlines=process.argv.includes('--pose-deadlines');
async function creditContacts() {
  const results=[];
  for(const base of ['', 'guard']) {
    const report=JSON.parse(await readFile(join(runs,base,deadlines?'credit-pose.json':'credit.json')));
    for(const turn of base?['settled']:['now','settled'])for(const arm of ['wake','frame']) {
      const trial=(base?report:report[turn])[arm];
      assert.equal(trial.manifest_sha256,digest(manifestBytes));
      assert.equal(trial.served_assets['/route/bollard-motion.wasm'],digest(wasm));
      const bytes=await readFile(join(runs,base,'frame-'+turn,'frame-'+arm,'network-trace.json'));
      const {gateway_early:early,gateway_late:late,trace_sha256}=trial.credit_service;
      assert.equal(digest(bytes),trace_sha256);
      assert.deepEqual(early,late);
      assert.equal(early.revision_changes.length,0);
      const trace=JSON.parse(bytes);
      if(deadlines || process.argv.includes('--frames')) {
        const {replayFrames,poseDeadline,approachDraws}=await import('./replay-walk-frames.mjs');
        const folder=join(runs,base,'frame-'+turn,'frame-'+arm);
        const positions=await readFile(join(folder,'positions-and-latency.json'));
        assert.equal(digest(positions),trial.visit.sha256['positions-and-latency.json']);
        const evidence=JSON.parse(positions);
        const client=await readFile(join(folder,'network-client.json'));
        assert.equal(digest(client),evidence.files['network-client.json']);
        assert.equal(evidence.files['network-trace.json'],trace_sha256);
        const make=()=>createWalker(route,mesh,{module,spec});
        const row=replayFrames(trial,trace,evidence.cut_removed_unix_ms,
          JSON.parse(client).presses[1].upAtUnixMs,await make(),await make());
        if(deadlines) {
          row.pose_deadline=poseDeadline(trial,trace,row.arrival);
          row.approach_draws=approachDraws(trial,trace,JSON.parse(client),await make());
        }
        results.push({turn,arm,guard:Boolean(base),...row});
        continue;
      }
      const inputs=new Map(trace.steps.map(s=>[Number(s.seq),s]));
      let n=trial.return_start.seq;
      const walker=await createWalker(route,mesh,{module,spec});
      const [x,y,z]=early.initial_foot;
      const p=new WalkPrediction(walker,BigInt(trial.actor),{x,y,z,applied:BigInt(n-1)});
      const epoch=inputs.get(n).ownerEpoch;
      let previous=-Infinity,maxError=0,opened=0,closed=0;
      // Start with the maximum carry. Keep sub-microsecond rounding
      // tolerance separate from the budget, even over long runs.
      let credit=2;
      for(const [seq,at,foot,revision,open] of early.movement) {
        assert(seq===n++ && at>=previous);
        credit=Math.min(2,credit+(at-previous)*60/1000)-1;
        assert(credit>=-.0001,'projected movement exceeds two stored steps and elapsed time');
        previous=at;
        const command=inputs.get(seq);
        assert(command.actor===trial.actor && command.session===trial.session && command.ownerEpoch===epoch);
        assert(command.forward===1 && !command.right && !command.run);
        assert.equal(revision,open?3:2);
        walker.doorPanel.observe({id:'grenelle-door',open,revision:BigInt(revision),ownerEpoch:BigInt(epoch)});
        assert.equal(walker.doorPanel.pose.open,open);
        // Use the regional panel at application, even when the page saw
        // an older revision while sampling this numbered input.
        p.move(command,walker.doorPanel.pose);
        maxError=Math.max(maxError,1000*Math.hypot(p.position.x-foot[0],p.position.z-foot[2]));
        if(open)opened++;else closed++;
      }
      assert(opened && closed && n>trial.travel.contact_seq);
      assert(maxError<1,'projected walker differs from the region by at least 1 mm');
      results.push({turn,arm,guard:Boolean(base),closed,opened,max_error_mm:maxError});
    }
  }
  return results;
}

// Rebuild the frozen suffix from the last accepted anchor before local opening.
// No future regional foot or application timestamp enters the collision replay.
async function openingPath(trace,walker,cutoff=Infinity) {
  const panel=trace.states.find(s=>s.source==='observe' && s.revision==='3' && s.open && s.available);
  assert(panel);
  const anchor=trace.acks.findLast(a=>a.accepted && a.doneUnixMs<Math.min(panel.atUnixMs,cutoff));
  const {openingWindow}=await import('./replay-walk-frames.mjs');
  const {steps,head,fill}=openingWindow(trace,panel,anchor,cutoff);
  const base=BigInt(anchor.seq);
  const [x,y,z]=anchor.feet;
  if(fill){
    walker.doorPanel.observe({id:'grenelle-door',open:false,revision:2n,ownerEpoch:BigInt(panel.ownerEpoch)});
    const closed=new WalkPrediction(walker,BigInt(anchor.actor),{x,y,z,applied:base});
    let error=0;
    function compare([a,b,c]){
      const foot=closed.position;
      error=Math.max(error,Math.hypot(foot.x-a,foot.y-b,foot.z-c));
      assert(error<.0001,'closed fill collision mismatch');
    }
    if(!fill.initial)compare(anchor.after);
    for(const [i,s] of steps.entries()){
      if(i>=fill.initial)compare(s.before);
      closed.move(s,walker.doorPanel.pose);
      if(i+1===fill.initial)compare(anchor.after);
      if(i>=fill.initial)compare(s.after);
    }
    fill.max_error_m=error;
  }
  walker.doorPanel.observe({id:'grenelle-door',open:true,revision:3n,ownerEpoch:BigInt(panel.ownerEpoch)});
  const prediction=new WalkPrediction(walker,BigInt(anchor.actor),{x,y,z,applied:base});
  const path=[anchor.feet];
  for(const s of steps){
    prediction.move(s,walker.doorPanel.pose);
    const {x,y,z}=prediction.position;
    path.push([x,y,z]);
  }
  assert.equal(base+BigInt(path.length-1),head);
  return {base:anchor.seq,head:String(head),ordinal:anchor.window.ordinal,path,...(fill?{fill}:{})};
}

// Sample the actual restart view on the predictor foot. Store every callback
// and every whole interval where the reserve can change between callbacks.
function restartPaths(trace,walker,head,up,down,linked=false) {
  const events=[...trace.acks,...trace.steps].sort((a,b)=>a.window.ordinal-b.window.ordinal);
  const approach=down!==undefined;
  const release=approach ? events.findLast(e=>e.doneUnixMs<down && e.headSeq!==undefined && !e.window.pending)
    : events.find(e=>e.accepted && e.seq===head && !e.window.pending);
  assert(release && release.open===!approach && release.revision===(approach?'2':'3') && !release.window.draining);
  walker.doorPanel.observe({id:'grenelle-door',open:release.open,revision:BigInt(release.revision),
    ownerEpoch:BigInt(release.ownerEpoch)});
  const pose=e=>({x:e.feet[0],y:e.feet[1],z:e.feet[2],applied:BigInt(e.seq)});
  const xyz=p=>[p.x,p.y,p.z];
  const anchor=approach ? {...release,feet:release.after,seq:release.window.applied} : release;
  const p=new WalkPrediction(walker,BigInt(release.actor),pose(anchor));
  const lastMove=trace.steps.findLast(e=>e.forward || e.right);
  if(!approach)assert(lastMove.doneUnixMs<=up);
  const kind=approach?'approach':'restart';
  const inWindow=(s,i)=>s[kind] && (!approach || trace.walkFrames[i][1]>=down);
  const live=linked && trace.walkDisplays.find(inWindow)?.[kind];
  const caught=live && trace.walkDisplays.findIndex((s,i)=>inWindow(s,i) && s[kind].caught);
  const base=approach?anchor.seq:head;
  if(live)assert(caught>=0 && live.base===base && Number.isSafeInteger(live.firstUs),'missing reserve catch-up');
  const stop=live && !approach?trace.walkFrames[caught][1]:approach || linked ? up : events.at(-1).doneUnixMs;
  const gap=(r,j)=>Math.hypot(r.feet[j][0]-r.raw[0],r.feet[j][2]-r.raw[2]);
  let views;
  const rows=[];
  const draws=new Map();
  if(linked) {
    const join=approach?trace.walkFrames.findLastIndex(f=>f[1]<down)
      :trace.walkDisplays.findIndex(s=>s.phase==='joined' && s.ordinal>=release.window.ordinal);
    assert(join>=0,'missing prior draw');
    if(live)assert(caught>join && (approach?trace.walkFrames[caught][1]<=up:stop>=up));
    for(let i=join+1;i<trace.walkDisplays.length && trace.walkFrames[i][1]<=stop;i++){
      const {ordinal,phase}=trace.walkDisplays[i];
      assert(phase===undefined && ordinal>=release.window.ordinal);
      if(!draws.has(ordinal))draws.set(ordinal,[]);
      draws.get(ordinal).push(i);
    }
  }
  let first,interval=1;
  const stamp=t=>live?Math.round(t*1000):(t-release.doneUnixMs)*1000;
  function draw(at,us) {
    if(!views){
      const raw=xyz(p.position);
      rows.push({at,feet:[raw,raw,raw,raw],raw});
      return;
    }
    const feet=views.map(v=>xyz(v.at(p,p.position,us)));
    assert(views.every(v=>v.predictor===p));
    if(first===at && views[0].count===1)assert(feet.every(f=>f.every((x,j)=>x===xyz(p.position)[j])));
    rows.push({at,feet,raw:xyz(p.position)});
  }
  for(const [i,e] of events.entries()){
    if(e.window.ordinal<release.window.ordinal)continue;
    if(e.doneUnixMs>stop)break;
    assert.equal(e.window.ordinal,i+1);
    assert(e.open===release.open && e.available && e.revision===release.revision && !e.window.draining);
    for(const k of ['realm','generation','session','actor','ownerEpoch'])assert.equal(e[k],release[k]);
    if(e!==release){
      if(e.headSeq===undefined){
        const before=p.position;
        if(!views && (e.forward || e.right)){
          assert(!approach || e.doneUnixMs>=down);
          first=e.doneUnixMs;
          if(live)assert(stamp(first)<=live.firstUs && live.firstUs<=stamp(events[i+1].doneUnixMs));
          views=[1,2,3,4].map(n=>new WalkRestartView(p,n,{approach}));
        }
        p.step(e);
        if(views)for(const v of views)v.sample(p,before,live && !v.count?live.firstUs:stamp(e.doneUnixMs));
      }else{
        const a=pose(e);
        p.reconcile(a);
        assert.equal(p.lastPose===a,e.accepted);
      }
    }
    assert.equal(p.applied,BigInt(e.window.applied));
    assert.equal(p.pending.length,e.window.pending);
    assert(Math.hypot(...xyz(p.position).map((x,j)=>x-e.after[j]))<.0001);
    if(linked){
      for(const index of draws.get(e.window.ordinal)??[]){
        const at=trace.walkFrames[index][1];
        assert(e.doneUnixMs<=at && at<=(events[i+1]?.doneUnixMs??Infinity));
        const sample=trace.walkDisplays[index], mark=sample[kind];
        const [x,y,z]=sample.ordinary??sample.foot;
        if(live && index>caught){
          assert(!mark && !sample.ordinary);
          rows.push({index,feet:Array(4).fill(sample.foot)});
          continue;
        }
        if(live && views){
          const v=views[1];
          assert(mark && sample.ordinary && mark.base===base && mark.firstUs===live.firstUs);
          assert.equal(mark.count,v.count);
          assert.equal(mark.moving,v.moving);
          assert.equal(mark.stopped,Boolean(v.stopped));
          assert(Number.isSafeInteger(mark.nowUs) && stamp(trace.walkFrames[index][0])<=mark.nowUs &&
                 mark.nowUs<=stamp(at));
        }
        const feet=views?views.map(v=>xyz(v.at(p,{x,y,z},mark?.nowUs??stamp(at)))):Array(4).fill([x,y,z]);
        assert(!views || views.every(v=>v.predictor===p));
        if(mark){
          assert(Math.hypot(...feet[1].map((n,j)=>n-sample.foot[j]))<.0001,'live restart foot mismatch');
          const blocked=approach && views[1].recent.length===4 &&
            views[1].recent.every(([dx,dz])=>Math.hypot(dx,dz)<.0001);
          const gap=Math.hypot(feet[1][0]-x,feet[1][2]-z);
          assert.equal(mark.caught,(blocked && gap<.0001) || (mark.stopped && gap===0));
          if(mark.caught)feet[1]=sample.ordinary;
        }
        rows.push({index,feet});
      }
      continue;
    }
    draw(e.doneUnixMs,stamp(e.doneUnixMs));
    const end=Math.min(stop,events[i+1]?.doneUnixMs??stop);
    while(first!==undefined && first+interval*1000/60<=end){
      draw(first+interval*1000/60,stamp(first)+interval*1e6/60);
      interval++;
    }
    // With no further moving commands the pacing cursor cannot fall behind again.
    if(!approach && end>=up && views && views.every((_,j)=>gap(rows.at(-1),j)<=1e-6))break;
  }
  assert(first!==undefined);
  if(linked){
    assert(rows.length && rows.length===[...draws.values()].flat().length);
    return rows;
  }
  const end=rows.findLast(r=>r.at<=up);
  const endGap=views.map((_,j)=>gap(end,j));
  const catchUp=approach ? undefined : views.map((_,j)=>{
    const last=rows.findLastIndex(r=>gap(r,j)>1e-6);
    assert(last<rows.length-1);
    return Math.max(0,rows[last+1].at-up);
  });
  return {release:release.doneUnixMs,first,up,endGap,catchUp,rows:rows.filter(r=>r.at<=up)};
}

// Keep the first notice and all ordinary feet fixed. Change only the
// projection of accepted poses, then sweep the independent capsule again.
async function cameraClocks(trace,walker,extensions,clock,admission=false) {
  const {WalkCatchupView,openingIndex}=await import('./walk-drain-view.js');
  const opening=await openingPath(trace,walker);
  const base=BigInt(opening.base),head=BigInt(opening.head);
  const xyz=([x,y,z])=>({x,y,z}), path=opening.path.map(xyz);
  const event=trace.privateOpenings.find(e=>e.revision==='3');
  assert.equal(BigInt(event.restart),base+1n);
  const fallback=BigInt(event.applied)>base;
  const notice=fallback?undefined:{admittedUs:BigInt(event.admittedUs),tail:BigInt(event.tail)};
  const frames=trace.walkFrames, samples=trace.walkDisplays;
  const restart=trace.acks.find(a=>a.accepted && BigInt(a.seq)>base);
  assert(restart && restart.actor===event.actor && restart.session===event.session);
  if(fallback)assert(restart.doneUnixMs<=event.at && !samples.some(s=>s.receipt===event.at));
  const first=fallback?frames.findIndex(f=>f[0]>=restart.doneUnixMs):samples.findIndex(s=>s.receipt===event.at);
  assert(first>0 && !samples[first].trigger);
  const previousDraw=samples[first-1];
  const panel=trace.states.find(s=>s.source==='observe' && s.revision===event.revision);
  assert(panel?.open && panel.atUnixMs<=event.at);
  const direct=previousDraw.index===undefined && previousDraw.phase===undefined &&
    frames[first-1][4]<=panel.atUnixMs && event.at<=frames[first][0];
  assert(direct || previousDraw.index===4,'expected closed frame or four-step preview');
  const leads=new Set(samples.filter(s=>s.preparedUs!==undefined).map(s=>s.poseLead??4));
  assert(leads.size<=1 && [...leads].every(n=>n===4 || n===7),'inconsistent preparation lead');
  const control=leads.size?'prepared'+[...leads][0]:'draw';
  const acks=trace.acks.filter(a=>a.accepted && BigInt(a.seq)>=base);
  const p={walker:{doorPanel:walker.doorPanel}};
  const cases={};
  const us=t=>Math.round(t*1000);
  // Only draw boundaries can change the first usable extension. Replay
  // one representative for each distinct whole-millisecond delay range.
  const cuts=new Set([0,151]);
  for(let i=first;i<frames.length && samples[i].phase==='projected';i++){
    for(const [at] of extensions){
      const cut=Math.floor(frames[i][0]+clock[0]-at)+1;
      if(cut>0 && cut<151)cuts.add(cut);
    }
  }
  const limits=[...cuts].sort((a,b)=>a-b);
  const intervals=limits.slice(0,-1).map((lo,i)=>[lo,limits[i+1]-1]);
  const names=admission?[control,...Array.from({length:8},(_,n)=>'extra'+(n+1)),'tail']:
    ['draw','callback','tail','instantDraw','instantTail',
    ...intervals.map(([lo])=>'delay'+lo),
    ...Array.from({length:11},(_,n)=>n).flatMap(n=>['prepared'+n,'instantPrepared'+n])];
  for(const name of names) {
    const delay=name.startsWith('delay')?Number(name.slice(5)):undefined;
    const instant=name.startsWith('instant') || delay!==undefined;
    const view=new WalkCatchupView(walker);
    view.draw(p,xyz(samples[first-1].foot),undefined,samples[first-1].nowUs??us(frames[first-1][0]));
    let previous,seen,joined=false;
    const rows=[];
    for(let i=first;i<frames.length;i++) {
      const sample=samples[i], frame=frames[i], now=sample.nowUs??us(frame[0]);
      assert(Number.isSafeInteger(now) && now>=us(frame[0]) && now<=us(frame[1]));
      const ack=acks.findLast(a=>a.window.ordinal<=sample.ordinal);
      assert(ack && ack.doneUnixMs<=frame[0] && ack.actor===event.actor && ack.session===event.session);
      if(previous!==ack){previous=ack;seen=now;}
      const applied=BigInt(ack.seq);
      if(admission){
        for(const key of ['realm','generation','ownerEpoch','actor','session'])assert.equal(ack[key],panel[key]);
        assert(!sample.closing && ack.available);
        if(applied>base)assert(ack.open && ack.revision===panel.revision);
      }
      let index,tail;
      if(applied<head) {
        if(opening.fill && applied===base){
          assert(ack.window.ordinal===opening.ordinal && sample.ordinal>=opening.fill.ordinal &&
            opening.fill.doneUnixMs<=frame[0]);
        }else assert(ack.window.draining && BigInt(ack.headSeq)===head);
        tail=BigInt(ack.admittedThrough);
        assert(tail>=applied && tail<=head);
        if(instant) {
          const ext=extensions.findLast(([at])=>at+(delay??0)<=frame[0]+clock[0]);
          if(ext && BigInt(ext[1])>tail)tail=BigInt(ext[1]);
        }
        const prepared=delay!==undefined || name.toLowerCase().includes('prepared');
        const origin=prepared ? Number(ack.packet.preparedUs) : name==='callback'?us(ack.doneUnixMs):seen;
        assert(Number.isSafeInteger(origin) && origin<=now);
        const lead=prepared && delay===undefined?Number(name.match(/[0-9]+$/)[0]):4;
        index=openingIndex(base,head,4,notice,{applied,admittedThrough:tail},origin,now,lead);
        if(admission && name!==control){
          // Use only the ordinary pose already received by this callback.
          const recorded=cases[control][i-first].index;
          const extra=name==='tail'?Infinity:Number(name.slice(5));
          index=Math.max(recorded,Math.min(recorded+extra,Number(tail-base)));
        }else if(name.toLowerCase().endsWith('tail'))index=Math.max(index,Number(tail-base));
        assert(index>=0 && index<path.length);
      }
      const ordinary=xyz(sample.ordinary??sample.foot);
      const row=view.draw(p,ordinary,path[index],now,2,4);
      assert(row);
      const {x,y,z}=row.foot;
      if(name===control){
        if(leads.size && applied>base && applied<head)
          assert.equal(sample.preparedUs,Number(ack.packet.preparedUs));
        assert.equal(index,sample.index,'baseline target at draw '+i);
        assert(Math.hypot(x-sample.foot[0],y-sample.foot[1],z-sample.foot[2])<.0001,'baseline foot at draw '+i);
      }
      rows.push({index,tail:tail===undefined?undefined:Number(tail-base),foot:[x,y,z]});
      if(row.phase==='joined'){joined=true;break;}
    }
    assert(joined,'camera did not rejoin '+name);
    cases[name]=rows;
  }
  return {control,first,cases,intervals,direct,fallback,...(admission?{admission:true}:{})};
}

// Rebuild each acknowledged suffix from the original commands and panel
// snapshots. The reference always runs every collision sweep.
// Two independent walkers run the same inputs. Only the candidate's
// designated moves use the experimental commit. Reset and continuation
// always run unmodified on both worlds.
async function kinematicTerrain(){
  const {default:R}=await import('@dimforge/rapier3d-compat');
  const results=[];
  for(const [x,z] of [[0,0],[125,151]]){
    const indices=[0,1,2,0,2,3];
    const ground=(name,grade=0)=>({name,indices,footstepMaterial:'stone',
      positions:[x-8,-8*grade,z-5, x-8,-8*grade,z+5, x+8,8*grade,z+5, x+8,8*grade,z-5]});
    const wall=[0,0,-2, 0,3,-2, 0,3,2, 0,0,2];
    for(const scenario of ['slope','fall','wall','moving']){
      const grade=scenario==='slope'?.25:0;
      const shapes=[ground('ground',grade)];
      if(scenario==='wall')shapes.push({name:'wall',indices,
        positions:wall.map((v,i)=>v+[x+1,0,z][i%3])});
      const make=kinematicReplay=>createWalker({scene_sha256:scenario,route:[{xz:[x,z]}]},
        {scene_sha256:scenario,shapes},undefined,undefined,{kinematicReplay});
      const reference=await make(false),candidate=await make(true);
      const walkers=[reference,candidate];
      let commits=0,ordinary=0;
      function reset(dx,y){
        for(const walker of walkers)walker.reset({x:x+dx,y,z});
      }
      function move(dx,dz=0,fast=true){
        const control=fast?{}:undefined, replay=fast?{}:undefined;
        const expected=reference.move(dx,dz,undefined,control);
        const got=candidate.move(dx,dz,undefined,replay);
        assert.equal(control?.commits,undefined);
        if(fast){
          assert.equal(replay.commits,1);
          commits++;
        }else ordinary++;
        assert.deepEqual(got,expected,scenario+' at '+x+' move '+(commits+ordinary));
        assert.deepEqual(candidate.position,reference.position);
        return got;
      }
      function walk(n,dx,fast=true){
        let final;
        for(let i=0;i<n;i++)final=move(dx,0,fast);
        return final;
      }
      if(scenario==='slope'){
        const top=walk(100,.025);
        assert(top.grounded && top.y>.45 && top.support==='ground');
        const bottom=walk(150,-.025);
        assert(bottom.grounded && bottom.y<-.1 && bottom.footstepMaterial==='stone');
      }else if(scenario==='fall'){
        reset(0,3);
        const air=walk(12,.01);
        assert(!air.grounded && air.support===null && air.y<3 && air.y>2);
        const landing=walk(60,.01);
        assert(landing.grounded && landing.support==='ground' && Math.abs(landing.y)<.03);
        reset(-1,4);
        assert(!walk(8,0).grounded);
      }else{
        const obstacles=scenario==='moving'?walkers.map(w=>w.movableMesh('gate',
          new Float32Array(wall),new Uint32Array(indices))):[];
        function place(distance){
          for(const gate of obstacles)gate.place({x:x+distance,y:0,z},{x:0,y:0,z:0,w:1});
        }
        place(1);
        const blocked=walk(60,.025);
        assert(blocked.x>x+.6 && blocked.x<x+.72 && blocked.grounded);
        if(obstacles.length){
          place(2);
          const again=walk(60,.025);
          assert(again.x>x+1.6 && again.x<x+1.72);
          for(const gate of obstacles)gate.hide();
          assert(walk(40,.025).x>x+2.6);
          place(3.4);
          assert(walk(40,.025).x<x+3.12);
          for(const gate of obstacles)gate.hide();
        }
      }
      // Exercise the first full world step with the candidate's current state.
      walk(6,-.02,false);
      reset(-2,-2*grade+.01);
      const resumed=walk(20,.02,false);
      assert(resumed.grounded && resumed.x>x-1.8 && resumed.support==='ground');
      results.push({scenario,x,z,commits,ordinary});
    }
  }
  return {rapier:R.version(),results};
}

// Offline only. Wrap the outer Rapier calls without changing the served walker.
// Measure moving, stationary and already reused steps separately.
async function collisionStages(batches,compare){
  const {default:R}=await import('@dimforge/rapier3d-compat');
  const methods=[
    [R.KinematicCharacterController,'computeColliderMovement','sweep'],
    [R.World,'step','physics'],
    [R.World,'castRay','support'],
    [R.World,'castRayAndGetNormal','floor'],
    [R.RigidBody,'setTranslation','reset'],
    [R.World,'propagateModifiedBodyPositionsToColliders','reset'],
    [R.World,'updateSceneQueries','reset']
  ];
  const stages=[...new Set(methods.map(m=>m[2]))];
  const empty=()=>Object.fromEntries(stages.map(name=>[name,0]));
  const restore=[], rounds={world:[],kinematic:[]};
  let active,inside=false;
  try {
    for(const [type,method,name] of methods){
      const proto=type.prototype, original=proto[method];
      assert.equal(typeof original,'function');
      restore.push(()=>{proto[method]=original;});
      proto[method]=function(...args){
        if(!active || inside)return original.apply(this,args);
        inside=true;
        const start=performance.now();
        try {return original.apply(this,args);}
        finally {
          active.ms[name]+=performance.now()-start;
          active.calls[name]++;
          inside=false;
        }
      };
    }
    for(let i=0;i<12;i++){
      const order=compare?['world','kinematic']:['world'];
      if(i%2)order.reverse();
      for(const mode of order)runRound(i,mode);
    }
    function runRound(i,mode){
      const groups={};
      function measure(kind,move,input,panel){
        const group=groups[kind]??={steps:0,calls:empty(),ms:empty(),total:0};
        active=group;
        const start=performance.now();
        try {move(input,panel);}
        finally {
          group.total+=performance.now()-start;
          active=undefined;
        }
        group.steps++;
      }
      for(const batch of batches)batch(measure,mode==='kinematic');
      if(i>=3)rounds[mode].push(groups);
    }
  } finally {
    for(const undo of restore)undo();
  }
  const median=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
  function summarize(samples){
    const result={};
    for(const [kind,{steps,calls}] of Object.entries(samples[0])){
      const groups=samples.map(r=>r[kind]);
      for(const group of groups){
        assert.equal(group.steps,steps);
        assert.deepEqual(group.calls,calls);
        assert(group.total>=Object.values(group.ms).reduce((a,b)=>a+b,0)-1e-6);
      }
      if(kind==='reused')assert.deepEqual(calls,empty());
      const perStep=fn=>median(groups.map(g=>1000*fn(g)/steps));
      const us=Object.fromEntries(stages.map(name=>[name,perStep(g=>g.ms[name])]));
      us.other=perStep(g=>g.total-Object.values(g.ms).reduce((a,b)=>a+b,0));
      us.total=perStep(g=>g.total);
      result[kind]={steps,calls,median_us_per_step:us};
    }
    return result;
  }
  return {stages:summarize(rounds.world),kinematic:compare?summarize(rounds.kinematic):undefined};
}

async function closedReplays(trace,make,target,profiles,allBatches=false) {
  const ordinary=await make(), cached=await make();
  const live=trace.replayMode==='kinematic';
  if(live)assert(trace.reuseClosed);
  const candidate=live || profiles?await make(true):undefined;
  const key=s=>[s.realm,s.session,s.actor,s.generation,s.seq].join('/');
  const inputs=new Map(trace.steps.map(s=>[key(s),s]));
  assert.equal(inputs.size,trace.steps.length);
  const panels=new Map();
  const rows=[];
  let boundaries=false;
  async function checkBoundaries(ack,commands,poses,index) {
    const walker=await make();
    const [x,y,z]=ack.feet;
    const initial={x,y,z,applied:BigInt(ack.seq)};
    const changes=['panel','open','direction','reset','neutral','fresh'];
    for(const change of changes) {
      const p=new WalkPrediction(walker,BigInt(ack.actor),initial,{reuseClosed:true});
      p.closedBatch={};
      for(let j=0;j<index;j++)p.move(commands[j],poses[j]);
      const input=commands[index],panel=poses[index];
      assert(p.closedBatch.feet);
      if(change==='reset')walker.reset(p.position);
      if(change==='neutral'){
        assert(p.position.grounded);
        p.move({forward:0,right:0},panel);
      }
      if(change==='fresh')p.closedBatch={};
      p.move(change==='direction'?{...input,heading:input.heading+.1}:input,
        change==='panel'?{...panel}:change==='open'?{...panel,open:true}:panel);
      assert(!p.closedBatch.reused,'unexpected reuse after '+change);
    }
    boundaries=true;
  }
  let offset=0;
  for(const ack of trace.acks) {
    const batch=trace.replays.slice(offset,offset+ack.replayCount);
    offset+=ack.replayCount;
    if(!batch.length)continue;
    const commands=batch.map(s=>inputs.get(key(s)));
    const hits=batch.filter(s=>s.reused).length;
    if(target!==undefined) {
      if(!ack.accepted || !target.includes(ack.seq))continue;
      // A covering command can precede the local open notification.
      assert(['2','3'].includes(ack.revision) && ack.open===(ack.revision==='3'));
      assert(commands.every(s=>s?.forward===1));
    } else if(allBatches){
      if(batch.length===1){
        assert(!batch[0].kinematic && !batch[0].reused);
        continue;
      }
      // A leading neutral can depend on pre-acknowledgement support.
      assert(commands[0]?.forward || commands[0]?.right,'missing initial moving command');
    } else if(!hits && (ack.revision!=='3' || !commands.every(s=>s?.forward===1)))continue;
    assert(ack.accepted && batch.length===ack.replayCount && batch.length<=48);
    assert.equal(BigInt(ack.seq)+BigInt(batch.length),BigInt(ack.headSeq));
    const poses=batch.map((step,i)=>{
      const command=commands[i];
      assert(command && command.available && step.available);
      assert.equal(step.ackSeq,ack.seq);
      assert.equal(key(step),key({...ack,seq:String(BigInt(ack.seq)+BigInt(i+1))}));
      for(const field of ['revision','ownerEpoch','open'])assert.equal(step[field],command[field]);
      const id=[step.revision,step.ownerEpoch,step.open].join('/');
      if(!panels.has(id))panels.set(id,Object.freeze({open:step.open,
        revision:BigInt(step.revision),ownerEpoch:BigInt(step.ownerEpoch)}));
      return panels.get(id);
    });
    function run(walker,reuseClosed,measure) {
      const [x,y,z]=ack.feet,applied=BigInt(ack.seq);
      const p=new WalkPrediction(walker,BigInt(ack.actor),{x,y,z,applied:applied-1n},{reuseClosed});
      p.pending=[{},...commands];
      p.panelHistory=[undefined,...poses];
      const samples=[],used=[],commits=[];
      const move=p.move.bind(p);
      p.move=(input,panel)=>{
        const step=batch[samples.length];
        const xyz=point=>[point.x,point.y,point.z];
        assert.deepEqual(xyz(p.position),step.before);
        const before=p.closedBatch?.commits;
        if(measure){
          const kind=step.reused?'reused':step.before.every((v,k)=>v===step.after[k])?'stationary':'moving';
          measure(kind,move,input,panel);
        } else move(input,panel);
        assert.deepEqual(xyz(p.position),step.after);
        samples.push({...p.position});
        used.push(Boolean(p.closedBatch?.reused));
        commits.push(before!==p.closedBatch?.commits);
      };
      p.reconcile({x,y,z,applied});
      assert.equal(p.closedBatch,undefined);
      assert.equal(samples.length,batch.length);
      // Untimed continuations exercise the ordinary world step before the
      // next reset. Probe a turn, reversal and stop with the live panel.
      const continuation=[];
      if(profiles){
        const panel={open:ack.open,revision:BigInt(ack.revision),ownerEpoch:BigInt(ack.ownerEpoch)};
        const input=commands.at(-1);
        for(const [forward,right] of [[1,0],[0,1],[-1,0],[0,0]]){
          move({...input,forward,right},panel);
          continuation.push({...p.position});
        }
      }
      return {samples,used,commits,offset:p.offset,continuation};
    }
    const reference=run(ordinary,false), fast=run(cached,true);
    if(!boundaries && (target!==undefined || ack.revision==='3') && fast.used.includes(true))
      await checkBoundaries(ack,commands,poses,fast.used.indexOf(true));
    const selected=live?run(candidate,true):(trace.reuseClosed?fast:reference);
    assert.deepEqual(selected.samples,reference.samples);
    assert.deepEqual(selected.offset,reference.offset);
    assert.deepEqual(selected.commits,batch.map(s=>Boolean(s.kinematic)));
    profiles?.push((measure,kinematic)=>{
      const timed=run(kinematic?candidate:cached,trace.reuseClosed,measure);
      assert.deepEqual(timed.commits,kinematic && live?selected.commits:
        batch.map(s=>Boolean(kinematic && trace.reuseClosed && batch.length>1 && !s.reused)));
      assert.deepEqual(timed.samples,reference.samples);
      assert.deepEqual(timed.offset,reference.offset);
      assert.deepEqual(timed.continuation,reference.continuation);
      assert.deepEqual(timed.used,batch.map(s=>Boolean(s.reused)));
    });
    assert.deepEqual(fast.samples,reference.samples);
    assert.deepEqual(fast.offset,reference.offset);
    assert.deepEqual(fast.continuation,reference.continuation);
    assert.deepEqual(batch.map(s=>Boolean(s.reused)),(trace.reuseClosed?fast:reference).used);
    rows.push({seq:ack.seq,revision:ack.revision,steps:batch.length,hits,
      ...(live && {commits:selected.commits.filter(Boolean).length}),
      eligible:fast.used.filter(Boolean).length,elapsed_ms:ack.doneUnixMs-ack.atUnixMs});
  }
  assert.equal(offset,trace.replays.length);
  if(target!==undefined) {
    assert.deepEqual(rows.map(r=>r.seq),target);
    assert.equal(boundaries,rows.some(r=>r.eligible>0));
    return rows;
  }
  if(allBatches){
    assert(rows.length);
    assert.equal(rows.reduce((n,r)=>n+(r.commits??0),0),trace.replays.filter(s=>s.kinematic).length);
    return rows;
  }
  assert(boundaries);
  assert(rows.some(r=>r.revision==='3' && r.eligible),'no repeated fixed point during restart');
  return rows;
}

// Keep every recorded extension boundary. The candidate still performs
// each sweep but commits the isolated path body without a world step.
async function openingCommits(trace,make){
  const {WalkOpeningView}=await import('./walk-drain-view.js');
  const source=await make(),camera=await make();
  const {base,head,path}=await openingPath(trace,source);
  const applied=BigInt(base),panel=source.doorPanel.pose;
  const pending=trace.steps.filter(s=>applied<BigInt(s.seq) && BigInt(s.seq)<=BigInt(head));
  const [x,y,z]=path[0];
  const p={walker:source,entity:BigInt(pending[0].actor),applied,pending,draining:true,resumeAt:0,
    lastPose:{x,y,z,applied,admittedThrough:applied},
    panelHistory:pending.map(s=>({open:s.open,revision:BigInt(s.revision),ownerEpoch:BigInt(s.ownerEpoch)}))};
  const spans=trace.openingPaths;
  assert(panel.open && spans.length>1 && spans[0].to===4);
  for(const [i,s] of spans.entries()){
    assert(s.base===base && s.head===head && s.from===(i?spans[i-1].to:0) &&
      s.from<s.to && s.to<=pending.length && s.feet.length===s.to-s.from);
    for(const [j,foot] of s.feet.entries())assert.deepEqual(foot,path[s.from+1+j]);
  }
  const {directPathWalker}=await import('./walk-idle-sweep.js');
  const ordinary=await make(),direct=directPathWalker(await make(true));
  function run(walker,fast){
    const view=new WalkOpeningView(camera,undefined,walker);
    const start=performance.now();
    const state=view.path(p);
    const costs=[performance.now()-start];
    for(const s of spans.slice(1)){
      const before=performance.now();
      view.extend(state,s.to,s.handler);
      costs.push(performance.now()-before);
    }
    assert.equal(state.path.length,spans.at(-1).to+1);
    return {feet:state.path,costs,commits:fast?walker.commits:0};
  }
  const pairs=[];
  for(let i=0;i<24;i++){
    const [world,kinematic]=i%2?[run(ordinary,false),run(direct,true)]:[run(direct,true),run(ordinary,false)].reverse();
    assert.deepEqual(kinematic.feet,world.feet);
    assert.equal(kinematic.commits,spans.at(-1).to);
    for(const [j,{x,y,z}] of world.feet.entries())assert.deepEqual([x,y,z],path[j]);
    if(i>=4)pairs.push({world:world.costs,kinematic:kinematic.costs});
  }
  return {base,head,steps:spans.at(-1).to,spans:spans.map(({index,handler,from,to})=>({index,handler,from,to})),pairs};
}

// Compare the two real path builders on identical commands. Walker creation
// and validation are outside the timed intervals. Alternate execution order.
async function openingCost(trace,make) {
  const {WalkOpeningView}=await import('./walk-drain-view.js');
  const source=await make();
  const {base,head,path}=await openingPath(trace,source);
  const panel=source.doorPanel.pose;
  const applied=BigInt(base);
  const pending=trace.steps.filter(s=>applied<BigInt(s.seq) && BigInt(s.seq)<=BigInt(head));
  assert(pending.length>4 && pending.every(s=>!s.run));
  const [x,y,z]=path[0];
  const p={walker:source,entity:BigInt(pending[0].actor),applied,pending,draining:true,resumeAt:0,
    lastPose:{x,y,z,applied,admittedThrough:applied},
    panelHistory:pending.map(s=>({open:s.open,revision:BigInt(s.revision),ownerEpoch:BigInt(s.ownerEpoch)}))};
  const full=await make(), travel=await make(), prefix=await make();
  function run(split){
    const view=split?new WalkOpeningView(travel,undefined,prefix):new WalkOpeningView(full);
    const start=performance.now();
    const state=view.path(p);
    const ready=performance.now();
    const built=state.path.length-1;
    if(split)view.extend(state,pending.length,'draw');
    const end=performance.now();
    assert.equal(state.panel,panel);
    assert.equal(built,split?4:pending.length);
    assert.equal(state.path.length,path.length);
    for(const [i,{x,y,z}] of state.path.entries()){
      const [a,b,c]=path[i];
      assert(Math.hypot(x-a,y-b,z-c)<.0001,'opening cost changed collision path');
    }
    return {first_ms:ready-start,remaining_ms:split?end-ready:0};
  }
  const pairs=[];
  for(let i=0;i<24;i++){
    const pair=i%2?{prefix:run(true),full:run(false)}:{full:run(false),prefix:run(true)};
    if(i>=4)pairs.push(pair);
  }
  const batches=[];
  if(trace.pathMode==='prefix'){
    const [initial,...spans]=trace.openingPaths;
    assert(initial.from===0 && initial.to===4 && initial.base===base && initial.head===head);
    for(let i=0;i<24;i++){
      const view=new WalkOpeningView(travel,undefined,prefix);
      const state=view.path(p),chunks=[];
      for(const span of spans){
        assert(span.base===base && span.head===head && span.from===state.path.length-1 &&
          span.to>span.from && span.to<=pending.length && span.handler==='draw');
        const durations=[];
        for(let from=span.from;from<span.to;from+=4){
          const end=Math.min(from+4,span.to);
          const start=performance.now();
          view.extend(state,end,'draw');
          durations.push(performance.now()-start);
          assert.equal(state.path.length,end+1);
        }
        chunks.push({index:span.index,from:span.from,to:span.to,durations_ms:durations});
      }
      for(const [j,{x,y,z}] of state.path.entries()){
        const [a,b,c]=path[j];
        assert(Math.hypot(x-a,y-b,z-c)<.0001,'split changed collision path');
      }
      if(i>=4)batches.push(chunks);
    }
  }
  return {base,head,steps:pending.length,pairs,batches};
}

// Replay the whole moving interval. Only accepted poses may advance
// the independent path before a draw reveals its destination.
async function replayPosePath(trace,opening,rows,camera,prefix){
  const {extendOnPose}=await import('./walk-idle-sweep.js');
  const {WalkOpeningView}=await import('./walk-drain-view.js');
  const base=BigInt(opening.base),head=BigInt(opening.head);
  const inputs=trace.steps.filter(s=>base<BigInt(s.seq) && BigInt(s.seq)<=head);
  const panel=camera.doorPanel.pose;
  const identity=trace.states.find(e=>e.source==='observe' && e.revision==='3');
  const [x,y,z]=opening.path[0];
  const replay=new WalkPrediction(prefix,BigInt(identity.actor),{x,y,z,applied:base});
  const p={walker:{doorPanel:{pose:panel}}};
  const view=new WalkOpeningView(camera,undefined,prefix);
  const state=view.current={p,base,head,panel,inputs,replay,path:[replay.position],preview:0};
  const initial=rows[0].built,draws=[];
  view.extend(state,initial,'draw');
  let steps=0,fallback=0,maxError=0,previous=rows[0].after-1;
  for(const {after} of rows){
    assert.equal(after,++previous);
    const [a,b]=trace.walkDisplays.slice(after,after+2);
    const before=state.path.length-1;
    let ordinal=a.ordinal;
    for(const ack of trace.acks){
      if(!ack.accepted || ack.window.ordinal<=a.ordinal || ack.window.ordinal>b.ordinal)continue;
      for(const key of ['actor','realm','generation','session','ownerEpoch'])assert.equal(ack[key],identity[key]);
      assert(ack.open && ack.revision==='3' && ack.window.ordinal>ordinal &&
        ack.doneUnixMs>=trace.walkFrames[after][4] && ack.doneUnixMs<=trace.walkFrames[after+1][0]);
      ordinal=ack.window.ordinal;
      const applied=BigInt(ack.seq),admittedThrough=BigInt(ack.admittedThrough);
      assert(BigInt(ack.headSeq)===head && applied>=base && applied+BigInt(ack.window.pending)===head &&
        applied<=admittedThrough && admittedThrough<=head);
      Object.assign(p,{applied,lastPose:{applied,admittedThrough},pending:inputs.slice(Number(applied-base)),
        draining:ack.window.draining,resumeAt:ack.window.resumeAt});
      const old=state.path.length-1;
      extendOnPose(view,p,p.lastPose);
      const expected=p.draining && p.resumeAt===0 && base+BigInt(old)<admittedThrough;
      assert.equal(state.path.length-1,old+Number(expected));
    }
    const ready=state.path.length-1,remaining=Math.max(0,b.index-ready);
    if(remaining)view.extend(state,b.index,'draw');
    steps+=ready-before;
    fallback+=remaining;
    draws.push({index:after+1,before,ready,target:b.index,remaining});
  }
  for(const [i,foot] of state.path.entries()){
    const [x,y,z]=opening.path[i];
    maxError=Math.max(maxError,Math.hypot(foot.x-x,foot.y-y,foot.z-z));
  }
  assert(maxError<.0001 && state.path.length===initial+steps+fallback+1);
  const finalTarget=Math.max(initial,...draws.map(d=>d.target));
  return {initial,steps,fallback,unused:state.path.length-1-finalTarget,maxError,draws};
}

// Reset to the archived prefix for each independent opportunity. Give
// the idle callback ample time to check both a hit and the ordinary miss.
async function replayPreparation(trace,opening,rows,camera,prefix){
  const {IdleSweepView}=await import('./walk-idle-sweep.js');
  const {WalkOpeningView}=await import('./walk-drain-view.js');
  const base=BigInt(opening.base),head=BigInt(opening.head);
  const inputs=trace.steps.filter(s=>base<BigInt(s.seq) && BigInt(s.seq)<=head);
  const point=([x,y,z])=>({x,y,z});
  const delta=(p,[x,y,z])=>Math.hypot(p.x-x,p.y-y,p.z-z);
  let hits=0,probes=0,maxError=0;
  for(const row of rows){
    const [a,b]=trace.walkDisplays.slice(row.after,row.after+2);
    if(a.trigger || b.trigger || b.cap_m!==4*1.4/60)continue;
    const ack=trace.acks.findLast(e=>e.accepted && e.window.ordinal<=a.ordinal);
    const panel={open:true,revision:3n,ownerEpoch:BigInt(ack.ownerEpoch)};
    const applied=BigInt(ack.seq),admittedThrough=BigInt(ack.admittedThrough);
    const p={walker:{doorPanel:{pose:panel}},draining:true,resumeAt:0,applied,
      lastPose:{applied,admittedThrough},pending:inputs.slice(Number(applied-base))};
    const replay=new WalkPrediction(prefix,BigInt(ack.actor),{...point(opening.path[0]),applied:base});
    const view=new WalkOpeningView(camera,undefined,prefix),grant=Symbol();
    view.travel=new IdleSweepView(camera);
    const state=view.current={p,base,head,panel,inputs,replay,path:[replay.position],preview:0};
    view.extend(state,row.built,'draw');
    view.travel.draw(p,point(a.foot),null,a.nowUs,2,4,grant);
    view.travel.schedulePrefix(view,()=>state,fn=>fn({timeRemaining:()=>50}));
    assert.equal(state.path.length-1,row.predicted??row.built);
    if(view.travel.pending?.row)probes++;
    // Select the real destination only after speculative work is finished.
    if(state.path.length<=b.index)view.extend(state,b.index,'draw');
    for(const [i,foot] of state.path.entries())assert(delta(foot,opening.path[i])<.0001);
    const next=view.travel.draw(p,point(b.ordinary),state.path[b.index],b.nowUs,2,4,grant);
    assert.equal(view.travel.used,row.hit);
    if(view.travel.used)hits++;
    maxError=Math.max(maxError,delta(next.foot,b.foot));
    assert(next.phase==='projected' && next.cap_m===b.cap_m && maxError<.0001,
      'prepared camera diverged at '+(row.after+1));
  }
  return {probes,hits,maxError};
}

async function presentationReplay(folder) {
  const {replayFrames}=await import('./replay-walk-frames.mjs');
  const files={};
  async function load(name) {
    const bytes=await readFile(join(folder,name));
    files[name]=digest(bytes);
    return JSON.parse(bytes);
  }
  const network=await load('network.json');
  assert.equal(network.manifest_sha256,digest(manifestBytes));
  assert.equal(network.served_assets['/route/bollard-motion.wasm'],digest(wasm));
  if(process.argv.includes('--projection-slots')){
    let input='';
    for await(const chunk of process.stdin)input+=chunk;
    const {source,schedules,preparation,profiles,eventClock}=JSON.parse(input);
    const root=source?pathToFileURL(join(source,'walker.js')):new URL('walker.js',import.meta.url);
    for(const name of ['walker.js','prediction.js','door-motion.js','bollard-motion.js']){
      assert.equal(network.served_assets['/route/'+name],digest(await readFile(new URL(name,root))));
    }
    for(const name of ['prediction.js','walk-drain-view.js']){
      assert.equal(network.served_assets['/route/'+name],digest(await readFile(new URL(name,import.meta.url))));
    }
    const {createWalker:make}=await import(root.href);
    const {projectionSchedule,projectionMovement}=await import('./replay-walk-frames.mjs');
    const trace=await load('network-trace.json'),positions=await load('positions-and-latency.json');
    await load('network-client.json');
    const wire=await load('walk-bytes.json');
    assert.equal(files['network-trace.json'],positions.files['network-trace.json']);
    assert.equal(files['network-trace.json'],wire.trace_sha256);
    const walker=await make(route,mesh,{module,spec});
    const opening=await openingPath(trace,walker);
    const replay=slots=>projectionSchedule(trace,opening,walker,slots);
    const result={files,control:replay([]),results:schedules.map(replay)};
    if(eventClock){
      const {projectionEvents,projectionWakes}=await import('./walk-frame-gaps.mjs');
      const {WalkProjectionTimer,WalkProjectionScheduler}=await import('./walk-projection-timer.js');
      result.dispatchEvents=projectionEvents(trace,opening,eventClock,WalkProjectionTimer);
      if(eventClock.delays)result.wakes=projectionWakes(trace,opening,eventClock,WalkProjectionScheduler);
    }
    if(profiles)result.movement=projectionMovement(trace,opening,walker,profiles);
    if(preparation?.length){
      const prefix=await make(route,mesh,{module,spec});
      result.preparation=await replayPreparation(trace,opening,preparation,walker,prefix);
      result.posePath=await replayPosePath(trace,opening,preparation,walker,prefix);
    }else if(preparation)result.preparation={probes:0,hits:0,maxError:0};
    return result;
  }
  for(const name of ['walker.js','prediction.js'])
    assert.equal(network.served_assets['/route/'+name],digest(await readFile(new URL(name,import.meta.url))));
  const trace=await load('network-trace.json');
  const make=(kinematicReplay=false)=>createWalker(route,mesh,{module,spec},undefined,{kinematicReplay});
  if(process.argv.includes('--confirmation-replay')){
    const target=process.argv[process.argv.indexOf("--confirmation-replay")+1];
    assert(/^\d+(,\d+)*$/.test(target));
    assert.equal(network.served_assets['/route/door-motion.js'],digest(await readFile(new URL('door-motion.js',import.meta.url))));
    const profiles=process.argv.includes('--collision-stages')?[]:undefined;
    const rows=await closedReplays(trace,make,target.split(','),profiles);
    const timing=profiles && await collisionStages(profiles,process.argv.includes('--kinematic'));
    return {files,enabled:trace.reuseClosed,rows,...timing};
  }
  const positions=await load('positions-and-latency.json');
  const client=await load('network-client.json');
  const wire=await load('walk-bytes.json');
  const trial={credit_service:{clock_ms:wire.host_minus_predictor_clock_ms}};
  if(process.argv.includes('--opening-reads')){
    for(const name of ['network.json','network-client.json','network-trace.json'])
      assert.equal(files[name],positions.files[name]);
    assert.equal(files['network-trace.json'],wire.trace_sha256);
    const {alignTimeline,openingReadCoverage}=await import('./walk-frame-gaps.mjs');
    const frames=trace.walkFrames.map(f=>f.map(t=>Math.round(t*1000)));
    return {files,reads:openingReadCoverage(trace,wire,alignTimeline(trace.timeline,frames))};
  }
  if(process.argv.includes('--opening-commits')){
    for(const name of ['walk-drain-view.js','door-motion.js','bollard-motion.js'])
      assert.equal(network.served_assets['/route/'+name],digest(await readFile(new URL(name,import.meta.url))));
    for(const name of ['network.json','network-trace.json','network-client.json'])
      assert.equal(files[name],positions.files[name]);
    assert.equal(files['network-trace.json'],wire.trace_sha256);
    return {files,...await openingCommits(trace,make)};
  }
  if(process.argv.includes('--opening-cost')){
    for(const name of ['walk-drain-view.js','door-motion.js'])
      assert.equal(network.served_assets['/route/'+name],digest(await readFile(new URL(name,import.meta.url))));
    assert.equal(files['network-trace.json'],positions.files['network-trace.json']);
    return {files,...await openingCost(trace,make)};
  }
  const admission=process.argv.includes('--admission-travel');
  if(admission || process.argv.includes('--return-slots') || process.argv.includes('--return-travel') || process.argv.includes('--preview-pacing')){
    assert.equal(files['network-trace.json'],positions.files['network-trace.json']);
    assert.equal(files['network-trace.json'],wire.trace_sha256);
    assert.equal(network.served_assets['/route/door-motion.js'],digest(await readFile(new URL('door-motion.js',import.meta.url))));
    if(admission){
      assert.equal(network.served_assets['/route/walk-drain-view.js'],digest(await readFile(new URL('walk-drain-view.js',import.meta.url))));
      return {files,...await cameraClocks(trace,await make(),[],wire.host_minus_predictor_clock_ms,true)};
    }
    const {returnTravel,previewPacing,previewWindow}=await import('./replay-walk-frames.mjs');
    const {streetFootTest}=await import('./walk-drain-view.js');
    const street=streetFootTest((await asset('doorAcoustics')).panel_corners_m,spec);
    const opening=await openingPath(trace,await make());
    if(process.argv.includes('--return-slots')){
      for(const name of ['network.json','network-client.json','network-trace.json'])
        assert.equal(files[name],positions.files[name]);
      assert.equal(network.served_assets['/route/walk-drain-view.js'],digest(await readFile(new URL('walk-drain-view.js',import.meta.url))));
      const {returnSlots,alignTimeline,previewDispatch}=await import('./walk-frame-gaps.mjs');
      const release=trace.acks.find(e=>e.accepted && e.seq===opening.head && !e.window.pending);
      const first=trace.walkDisplays.findIndex(s=>s.ordinal>=release.window.ordinal);
      const join=trace.walkDisplays.findIndex(s=>s.phase==='joined');
      const up=client.presses.at(-1).upAtUnixMs;
      assert(first>0 && join>=first && up>release.doneUnixMs);
      const frames=trace.walkFrames.map(f=>f.map(t=>Math.round(t*1000)));
      const aligned=alignTimeline(trace.timeline,frames);
      const gaps=returnSlots(trace,release,first,join,up,aligned);
      const travel=returnTravel(trace,opening,await make(),street,gaps);
      assert.equal(travel.rows.at(-1).i,join);
      const preview=previewWindow(trace,opening,first-travel.projected,first,join,wire);
      preview.dispatch=previewDispatch(frames,preview,aligned);
      return {files,first,join,gaps,preview,...(opening.fill?{fill:opening.fill}:{}),bounds:travel.bounds,alternatives:travel.alternatives};
    }
    const travel=returnTravel(trace,opening,await make(),street);
    if(process.argv.includes('--preview-pacing'))
      return {files,opening,pacing:previewPacing(trace,opening,await make())};
    if(trace.openingPaths?.length)travel.opening=opening;
    if(trace.timeline && trace.pageWork){
      const {cameraSlots}=await import('./walk-frame-gaps.mjs');
      const release=trace.acks.find(e=>e.accepted && e.seq===opening.head && !e.window.pending);
      const plan=travel.fill.find(r=>r.intervalUs===33334 && r.allowWork);
      travel.slots=cameraSlots(trace,plan.inserted,release.atUnixMs);
    }
    return {files,...travel};
  }
  if(process.argv.includes('--closing-replay')){
    assert.equal(files['network-trace.json'],positions.files['network-trace.json']);
    assert.equal(files['network-trace.json'],wire.trace_sha256);
    const {WalkCatchupView,streetFootTest}=await import('./walk-drain-view.js');
    const live=trace.walkDisplays.some(s=>s.closing);
    for(const name of live ? ['door-motion.js','walk-drain-view.js','client.js'] : ['door-motion.js'])
      assert.equal(network.served_assets['/route/'+name],digest(await readFile(new URL(name,import.meta.url))));
    const test=streetFootTest((await asset('doorAcoustics')).panel_corners_m,spec);
    const view=new WalkCatchupView(await make(),test);
    const state=trace.states.find(s=>s.source==='observe' && s.revision==='4');
    const pose=s=>({open:s.open,revision:BigInt(s.revision),ownerEpoch:BigInt(s.ownerEpoch)});
    const first=trace.walkFrames.findIndex(f=>f[0]>=state.atUnixMs);
    const before=trace.walkDisplays[first-1],grant=Symbol();
    const foot=([x,y,z])=>({x,y,z});
    const p={walker:{doorPanel:{pose:pose(state)}}};
    assert.equal(before.phase,'returning');
    Object.assign(view,{predictor:p,grant,panel:pose(state.previous),active:true,
      returning:true,foot:foot(before.foot),stamp:before.nowUs});
    const rows=[];
    for(let i=first;i<trace.walkDisplays.length;i++) {
      const s=trace.walkDisplays[i],last=view.foot;
      const at=s.nowUs??Math.round(trace.walkFrames[i][0]*1000);
      assert(!trace.states.some(t=>t.source==='observe' && t.atUnixMs>state.atUnixMs && t.atUnixMs<=at/1000));
      const row=view.draw(p,foot(s.ordinary??s.foot),null,at,2,4,grant);
      assert(row?.closing);
      const travel=Math.hypot(last.x-row.foot.x,last.z-row.foot.z);
      assert(travel<=4*1.4/60+.0001);
      assert.equal(Boolean(s.closing),live);
      if(live){
        assert(s.ordinary);
        assert.equal(row.phase,s.phase);
        assert(Math.hypot(row.foot.x-s.foot[0],row.foot.y-s.foot[1],row.foot.z-s.foot[2])<.0001);
      }
      rows.push({i,travel,phase:row.phase,live});
      if(row.phase==='joined')return {files,rows};
    }
    assert.fail('no join after closure');
  }
  if(process.argv.includes('--closed-replays') || process.argv.includes('--replay-batches')){
    assert.equal(network.served_assets['/route/door-motion.js'],digest(await readFile(new URL('door-motion.js',import.meta.url))));
    assert.equal(files['network-trace.json'],positions.files['network-trace.json']);
    assert.equal(files['network-trace.json'],wire.trace_sha256);
    return {files,enabled:trace.reuseClosed,rows:await closedReplays(trace,make,undefined,undefined,
      process.argv.includes('--replay-batches'))};
  }
  if(process.argv.includes('--approach-displays')){
    if(trace.walkDisplays.some(s=>s.approach))
      assert.equal(network.served_assets['/route/walk-restart-view.js'],
        digest(await readFile(new URL('walk-restart-view.js',import.meta.url))));
    const down=client.presses.at(-1).downAtUnixMs;
    const cut=positions.cut_installed_unix_ms-wire.host_minus_predictor_clock_ms[0];
    return {files,rows:restartPaths(trace,await make(),null,cut,down,true)};
  }
  if(process.argv.includes('--restart-displays')){
    if(trace.walkDisplays.some(s=>s.restart))
      assert.equal(network.served_assets['/route/walk-restart-view.js'],
        digest(await readFile(new URL('walk-restart-view.js',import.meta.url))));
    const {head}=await openingPath(trace,await make());
    const rows=restartPaths(trace,await make(),head,client.presses.at(-1).upAtUnixMs,undefined,true);
    return {files,rows};
  }
  if(process.argv.includes('--camera-clocks')){
    let input='';
    for await(const chunk of process.stdin)input+=chunk;
    return {files,...await cameraClocks(trace,await make(),JSON.parse(input),wire.host_minus_predictor_clock_ms)};
  }
  if(process.argv.includes('--opening-path')){
    const opening=await openingPath(trace,await make());
    const restart=restartPaths(trace,await make(),opening.head,client.presses.at(-1).upAtUnixMs);
    const down=client.presses.at(-1).downAtUnixMs;
    const approach=restartPaths(trace,await make(),null,
      positions.cut_installed_unix_ms-trial.credit_service.clock_ms[0],down);
    const cutoff=process.argv.find(arg=>arg.startsWith('--anchor-before='));
    const early=cutoff ? await openingPath(trace,await make(),Number(cutoff.split('=')[1])) : undefined;
    return {files,...opening,restart,approach,down,early};
  }
  const tail=process.argv.find(arg=>arg.startsWith('--admission-tail='));
  const schedules=process.argv.find(arg=>arg.startsWith('--admission-schedules='));
  const repeats=process.argv.find(arg=>arg.startsWith('--repeat-schedules='));
  const receipts=process.argv.find(arg=>arg.startsWith('--receipt-schedules='));
  const admitted=process.argv.find(arg=>arg.startsWith('--admission-us='));
  const notification=tail && {walker:await make(),tail:BigInt(tail.split('=')[1]),
    baseUs:receipts && Math.round(network.profile.one_way_delay_ms*1000),
    repeats:repeats && JSON.parse(repeats.slice('--repeat-schedules='.length)),
    receipts:receipts && JSON.parse(receipts.slice('--receipt-schedules='.length)),
    admittedUs:admitted && Number(admitted.slice('--admission-us='.length)),
    schedules:schedules && JSON.parse(schedules.slice('--admission-schedules='.length))};
  const result=replayFrames(trial,trace,positions.cut_removed_unix_ms,client.presses.at(-1).upAtUnixMs,
    await make(),await make(),{presentation:true,catchupWalker:await make(),openingWalker:await make(),
      localWalkers:[await make(),await make()],notification});
  return {files,...result};
}

const results=process.argv.includes('--kinematic-terrain')?await kinematicTerrain():
  ['--projection-slots','--confirmation-replay','--replay-batches','--preview-pacing','--return-slots','--return-travel','--admission-travel','--opening-cost','--opening-reads','--opening-commits','--closing-replay','--closed-replays','--camera-clocks','--restart-displays','--approach-displays','--presentation','--opening-path']
  .some(flag=>process.argv.includes(flag)) ? await presentationReplay(runs)
  : deadlines || process.argv.includes('--credit') || process.argv.includes('--frames') ? await creditContacts()
  : process.argv.includes('--refill') ? await refillContacts() : await starts();
console.log(JSON.stringify(results,null,2));
