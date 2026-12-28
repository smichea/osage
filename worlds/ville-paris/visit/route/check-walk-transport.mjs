// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// The walking_transport Rust test owns stdin and stdout.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {createInterface} from 'node:readline';
import {SplitQueue,limitedDraws,recoveryFloor} from './walk-split-queue.mjs';
import {WalkPrediction} from './prediction.js';
import {WalkRestartView} from './walk-restart-view.js';
import {WalkDrainView} from './walk-drain-view.js';
import {createWalker} from './walker.js';

const {OSAGE_CREDIT_RUNS:runs,OSAGE_WALK_MANIFEST:file,OSAGE_WALK_WASM:kernel}=process.env;
const digest=b=>createHash('sha256').update(b).digest('hex');
const bytes=await readFile(file),manifest=JSON.parse(bytes),wasm=await readFile(kernel);
async function asset(key) {
  const entry=manifest.files[key];
  const data=await readFile(join(dirname(dirname(file)),entry.path));
  assert.equal(digest(data),entry.sha256);
  return JSON.parse(data);
}
const [route,mesh,spec,module]=await Promise.all([
  asset('route'),asset('contact'),asset('door'),WebAssembly.compile(wasm)]);
const lines=createInterface({input:process.stdin});
const replies=lines[Symbol.asyncIterator]();
async function request(event) {
  process.stdout.write(JSON.stringify(event)+'\n');
  const reply=await replies.next();
  assert(!reply.done);
  return JSON.parse(reply.value);
}

// Integer clock in sixtieths of a millisecond. Outage drops in-flight traffic too.
const ms=60,step=1000,cut=1100*ms,openAt=1800*ms,restore=2500*ms,release=4000*ms,end=5500*ms;
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
const xyz=p=>[p.x,p.y,p.z];
const pose=([x,y,z],seq)=>({x,y,z,applied:BigInt(seq)});
function p95(client,region,begin,stop,interval=ms) {
  let i=0,j=0;
  const errors=[];
  for(let t=begin;t<stop;t+=interval) {
    while(client[i+1]?.[0]<=t)i++;
    while(region[j+1]?.[0]<=t)j++;
    errors.push(distance(client[i][1],region[j][1]));
  }
  errors.sort((a,b)=>a-b);
  return errors[Math.ceil(.95*errors.length)-1];
}

// Evaluate alternatives on an independent capsule while the sender is
// draining. Never feed an extrapolated foot or projected cursor into send().
function drainViews(walker,epoch) {
  const full=[],held=[];
  const clocks=[-20,-10,-1,0,1,10,20].map(offset=>({offset,samples:[]}));
  const timed=new WalkDrainView(walker);
  let base,latest;
  function reset(p,row,at,snapshot) {
    base=undefined;
    if(!p.draining || !p.walker.doorPanel.pose.open)return;
    const count=row.tail-row.applied;
    assert(count>=0 && count<=p.pending.length);
    assert(p.panelHistory.every(panel=>panel.open===false));
    walker.doorPanel.observe({id:spec.id,open:true,revision:3n,ownerEpoch:BigInt(epoch)});
    const view=new WalkPrediction(walker,p.entity,snapshot);
    base=row.foot;
    for(const input of p.pending)view.move(input,walker.doorPanel.pose);
    latest=xyz(view.position);
    // Duplicate snapshots can update delivery statistics without replacing
    // the sender's accepted pose or the start of its projection.
    if(p.lastPose===snapshot)timed.prepare(p,snapshot,at/ms);
  }
  function sample(now,p) {
    const current=xyz(p.position);
    full.push([now,base?latest:current]);
    held.push([now,base??current]);
    for(const {offset,samples} of clocks) {
      // Perturb only estimated pose age, never the delivery clock.
      const point=timed.at(p,now/ms+offset);
      samples.push([now,point?xyz(point):current]);
    }
  }
  return {reset,sample,full,clocks,held};
}

async function simulate(trial,command,paired,latency,posePart,policy,sweep) {
  const queue=policy && new SplitQueue(policy!=='fifo',policy==='fixedLoss' || Boolean(sweep && !sweep.burst),
    policy==='bounded' || policy==='latest'?8:Infinity,sweep);
  const foot=trial.credit_service.gateway_early.initial_foot;
  const walker=await createWalker(route,mesh,{module,spec});
  const observe=open=>walker.doorPanel.observe({id:spec.id,open,revision:open?3n:2n,ownerEpoch:BigInt(command.ownerEpoch)});
  observe(false);
  const p=new WalkPrediction(walker,BigInt(trial.actor),pose(foot,0),{deferRepeats:true,confirmedIdle:true});
  const {hinge,size,frame_yaw_deg,angle_deg}=spec;
  await request({at:0,start:{foot,hinge,size,frame_yaw_deg,angle_deg,paired}});
  const views=drainViews(await createWalker(route,mesh,{module,spec}),command.ownerEpoch);
  views.sample(0,p);
  const client=[[0,foot]],region=[[0,foot]],states=[],offers=[];
  const crossing=pos=>(hinge[0]-pos[0])*Math.sin(command.heading)+(hinge[2]-pos[2])*Math.cos(command.heading);
  assert(crossing(foot)<0);
  let priorRow,stationary=false,duplicates=0;
  let restart,firstPose,openStep,firstPacket,publication,received;
  const restarted=[];
  const alternatives=policy==='latest'?[2,3,4].map(reserve=>({reserve,points:[]})):[];
  function present() {
    if(!restart)return;
    const us=now*1000/ms;
    restarted.push([now,xyz(restart.at(p,p.position,us))]);
    for(const a of alternatives)a.points.push([now,xyz(a.view.at(p,p.position,us))]);
  }
  let now=0,made=0,applied=0,lastTick=0,drain,resume,cross,agreement;
  const events=[];
  function schedule(at,run) {
    assert(at>now);
    events.push({at,run});
  }
  function deliver(delay,run) {
    const at=now+delay*ms;
    if(at<cut || now>=restore)schedule(at,run);
  }
  async function service(event) {
    const row=await request({at:now,...event});
    for(const [at,n,pos] of row.moves) {
      assert(at>=region.at(-1)[0] && at<=now && n===++applied && n<=made);
      assert(distance(pos,region.at(-1)[1])<=1.4/60+.00001);
      if(at>=restore)openStep??=n;
      if(crossing(pos)>=0)cross??=at;
      region.push([at,pos]);
    }
    assert.equal(row.applied,applied);
    assert.deepEqual(row.foot,region.at(-1)[1]);
    assert(row.tail>=applied && row.tail<=made && row.tail-applied<=48);
    return row;
  }
  const session={datagramDesiredSize:1,sendWalk(actor,first,inputs) {
    assert.equal(actor,p.entity);
    const packet={first:Number(first),steps:inputs.map(s=>[s.forward,s.right,s.heading])};
    assert(inputs.length>0 && inputs.length<=24 && packet.first+inputs.length-1<=made);
    const id=offers.length+1;
    offers.push([now,packet.first,inputs.length]);
    const offered=now;
    if(id%17!==0)deliver(latency+id*7%11,()=>{
      if(now>=restore)firstPacket??={offered,arrival:now};
      return service({packet});
    });
  }};
  function sample() {
    if(now<=release && !p.draining) {
      const previous=p.position;
      p.step({forward:1,right:0,heading:command.heading,run:false});
      restart?.sample(p,previous,now*1000/ms);
      for(const a of alternatives)a.view?.sample(p,previous,now*1000/ms);
      made++;
      if(p.draining)drain??=now;
    }
    assert.equal(Number(p.applied)+p.pending.length,made);
    client.push([now,xyz(p.position)]);
    views.sample(now,p);
    present();
    p.send(session);
  }
  async function publish(tick) {
    const row=await service({tick});
    const state={tick,at:now,parts:0,accepted:false};
    states.push(state);
    if(openStep!==undefined && row.applied>=openStep)publication??=state;
    // split_state sends complete components. The datagram containing the
    // pose can advance the walker even when its sibling never arrives.
    function receive(part) {
      if((state.parts & part) && part===posePart) {
        assert(state.accepted && tick<=lastTick);
        duplicates++;
      }
      state.parts|=part;
      if(part!==posePart || tick<=lastTick)return;
      state.accepted=true;
      lastTick=tick;
      const held=p.draining;
      const snapshot={...pose(row.foot,row.applied),admittedThrough:BigInt(row.tail)};
      p.reconcile(snapshot);
      assert.equal(Number(p.applied),row.applied);
      if(held && !p.draining) {
        assert.equal(p.pending.length,0);
        assert(!restart);
        restart=new WalkRestartView(p);
        for(const a of alternatives)a.view=new WalkRestartView(p,a.reserve);
        resume=now;
      }
      client.push([now,xyz(p.position)]);
      if(p.draining && p.walker.doorPanel.pose.open && p.lastPose===snapshot &&
         row.applied>=openStep) {
        firstPose??=now;
        received??=state;
      }
      views.reset(p,row,state.at,snapshot);
      views.sample(now,p);
      present();
      if(now>release && row.applied===made && !p.pending.length &&
         distance(row.foot,xyz(p.position))<.001)agreement??=now;
    }
    if(queue && now>=restore) {
      const advanced=priorRow && row.applied>priorRow.applied && distance(row.foot,priorRow.foot)>.001;
      queue.offer(tick,posePart,receive,policy==='latest',stationary && advanced);
      stationary=Boolean(priorRow && row.applied===priorRow.applied &&
        distance(row.foot,priorRow.foot)<.001);
      priorRow=row;
      for(const gap of [5,6])schedule(now+gap*step,()=>{
        queue.send(now/step,(jitter,run)=>deliver(latency+jitter,run));
      });
      return;
    }
    for(const part of [1,2]) {
      if(tick%(part===1?11:13)===0)continue;
      deliver(latency+(tick*3+part*7)%13,()=>receive(part));
    }
  }
  schedule(openAt,()=>service({open:true}));
  // Reliable component delivery is independent of the volatile walker.
  schedule(restore+(latency+4)*ms,()=>observe(true));
  // A receipt tied with a publication runs after that publication.
  for(let at=step;at<=end;at+=step) {
    schedule(at,sample);
    if(at%(2*step)===0)schedule(at,()=>publish(at/(2*step)));
  }
  while(events.length) {
    events.sort((a,b)=>a.at-b.at);
    const event=events.shift();
    now=event.at;
    if(!queue && now>end)break;
    await event.run();
  }
  const contact=region.findLast(([at])=>at<cut)[1];
  const travel=distance(foot,contact);
  const firstContact=trial.travel.contact_seq-trial.return_start.seq+1;
  const reference=trial.credit_service.gateway_early;
  assert(distance(region[firstContact][1],reference.movement[firstContact-1][2])<.001);
  assert(Math.abs(distance(foot,region[firstContact][1])-trial.travel.distance_m)<.001);
  assert(Math.abs(travel-reference.travel_at_cut_m)<.001,'closed travel differs from capture');
  assert(region.filter(([at])=>at>=cut && at<openAt).every(([,pos])=>distance(contact,pos)<.001));
  assert(drain>cut && drain<restore && resume>restore && resume<release);
  assert(cross>restore && cross<release && walker.doorPanel.pose.open);
  assert(agreement<=end && !p.draining && !p.pending.length && made===applied);
  const split={complete:0,partial:0,unseen:0};
  for(const s of states) {
    assert.equal(s.accepted,Boolean(s.parts & posePart));
    if(s.at>=cut && s.at<restore)assert.equal(s.parts,0);
    if(s.at>=restore && s.at<restore+1000*ms)
      split[s.parts===3?'complete':s.parts?'partial':'unseen']++;
  }
  assert.equal(split.complete+split.partial+split.unseen,30);
  const partialAcks=states.filter(s=>s.at>=restore && s.at<restore+1000*ms &&
    s.parts!==3 && s.accepted).length;
  assert(partialAcks>0 && partialAcks<split.partial);
  const before=p95(client,region,0,cut), recovery=p95(client,region,restore,release);
  const ageSweep=views.clocks.map(({offset,samples})=>({
    offset_ms:offset,recovery_m:p95(samples,region,restore,release),
    drain_m:p95(samples,region,restore,resume)}));
  const exact=ageSweep.find(r=>!r.offset_ms);
  const combined=views.clocks.find(c=>!c.offset).samples.filter(([t])=>t<resume).concat(restarted);
  assert.equal(restarted[0][0],resume);
  assert(distance(restarted.find(([t])=>t===agreement)[1],region.at(-1)[1])<.001);
  const restart_m=p95(restarted,region,resume,release);
  const combined_m=p95(combined,region,restore,release);
  let comparison;
  if(queue) {
    const {draws,limited,peak,over}=limitedDraws(combined,restore,end,step);
    const drawError=points=>p95(points,region,restore,release,step);
    assert(distance(limited.at(-1)[1],region.at(-1)[1])<.001);
    assert(firstPose>=restore && firstPose<resume);
    comparison={policy,first_ms:(firstPose-restore)/ms,...queue.report(),peak_m:peak,over,
      drawn_m:drawError(draws),limited_m:drawError(limited)};
    if(sweep) {
      const poses=queue.sent.filter(s=>s.pose);
      const lost=poses.filter(s=>s.tick<=sweep.end && s.lost).map(s=>s.tick);
      const omitted=comparison.replacement?.ticks??[];
      if(!sweep.burst)assert.deepEqual(lost,sweep.drop===null || omitted.includes(sweep.drop)?[]:[sweep.drop]);
      const dispatch=poses.find(s=>s.tick>=publication.tick && !s.lost);
      assert.equal(dispatch.tick,received.tick);
      const movement=region[openStep][0];
      const {arrival,offered}=firstPacket;
      const sent=received.at+dispatch.wait*step;
      assert(restore<=offered && offered<=arrival && arrival<=movement && movement<=publication.at);
      assert.equal(firstPose,sent+(latency+dispatch.jitter)*ms);
      const {first,...floor}=recoveryFloor(limited,region,restore,firstPose,resume,release);
      assert(floor.floor_m<=comparison.limited_m+1e-8);
      comparison.loss={drop:sweep.drop,publication:publication.tick,received:received.tick,
        offer_ms:(offered-restore)/ms,input_ms:(arrival-offered)/ms,service_ms:(movement-arrival)/ms,
        publish_ms:(publication.at-movement)/ms,replacement_ms:(received.at-publication.at)/ms,
        queue_ms:(sent-received.at)/ms,return_ms:(firstPose-sent)/ms,draw_ms:(first-firstPose)/ms,
        ...floor};
      if(sweep.burst) {
        const {start,count}=sweep.burst;
        const copies=poses.filter(p=>p.repeated);
        assert.equal(copies.length,Number(sweep.repeat && latency===80));
        const first=poses.find(p=>p.tick===publication.tick);
        if(copies.length) {
          assert.equal(copies[0].tick,first.tick);
          assert.equal(copies[0].wait,first.wait+1);
        }
        assert.equal(duplicates,Number(Boolean(copies.length && !copies[0].lost && !first.lost)));
        const bytes=queue.sent.reduce((n,s)=>n+s.bytes,0);
        const slots=comparison.pose.offered+comparison.sibling.offered;
        assert.equal(queue.sent.length+queue.idle,slots);
        assert.equal(bytes+647*queue.idle,comparison.pose.bytes+comparison.sibling.bytes);
        const siblings=queue.sent.filter(s=>!s.pose);
        assert.deepEqual(siblings.map(s=>s.tick),Array.from({length:91},(_,i)=>75+i));
        comparison.burst={start,count,repeat:sweep.repeat,bytes,slots,duplicates,
          copy_jitter_ms:copies[0]?.jitter,
          first_slot:2*first.tick+first.wait,first_lost:first.lost,
          copy_lost:copies[0]?.lost??null,used_copy:dispatch.repeated,
          sibling_wait:siblings.map(s=>s.wait),sibling_losses:siblings.filter(s=>s.lost).map(s=>s.tick),
          lost_slots:queue.sent.filter(s=>s.lost).map(s=>2*s.tick+s.wait)};
      }
      if(alternatives.length)comparison.reserves=alternatives.map(({reserve,points,view})=>{
        assert(view.predictor===p && view.first!==undefined);
        const firstStep=points.findIndex(([t])=>t*1000/ms>=view.first);
        assert(firstStep>=0);
        assert.deepEqual(points[firstStep],restarted[firstStep]);
        const path=combined.filter(([t])=>t<resume).concat(points);
        const alt=limitedDraws(path,restore,end,step);
        assert(distance(alt.limited.at(-1)[1],region.at(-1)[1])<.001);
        const settled=alt.limited.find(([at,pos])=>at>=release && distance(pos,region.at(-1)[1])<.001);
        assert(settled && settled[0]<=agreement);
        const bound=recoveryFloor(alt.limited,region,restore,firstPose,resume,release);
        assert.equal(bound.floor_m,floor.floor_m);
        return {reserve,limited_m:drawError(alt.limited),misses:bound.misses,
          settled_ms:(settled[0]-release)/ms};
      });
    }
  }
  return {comparison,paired,posePart,partialAcks,latency_ms:latency,commands:made,offers:offers.length,offer_sha256:digest(JSON.stringify(offers)),
    travel_m:travel,drain_ms:drain/ms,resume_ms:(resume-restore)/ms,cross_ms:(cross-restore)/ms,
    agreement_after_release_ms:(agreement-release)/ms,split,before_m:before,recovery_m:recovery,
    before_pass:before<=.10,recovery_pass:recovery<=.10,
    held_m:p95(views.held,region,restore,release),full_m:p95(views.full,region,restore,release),
    ageSweep,timed_m:exact.recovery_m,timed_drain_m:exact.drain_m,
    resumed_m:p95(client,region,resume,release),restart_m,combined_m};
}

async function lossSweep(trial,command,visit,output,policies) {
  const begin=restore/(2*step),end=begin+7;
  for(const posePart of [1,2])for(const latency of [40,80])for(const policy of policies) {
    let control;
    for(const drop of [null,...Array.from({length:8},(_,i)=>begin+i)]) {
      const row=await simulate(trial,command,true,latency,posePart,policy,{begin,end,drop});
      const c=row.comparison;
      control??=c;
      assert.deepEqual(c.sibling,control.sibling);
      assert.equal(c.pose.bytes,control.pose.bytes);
      const omitted=c.replacement?.ticks??[];
      assert.deepEqual(omitted,policy==='latest'?[begin,begin+1]:[]);
      assert.equal(c.pose.lost,control.pose.lost+Number(drop!==null && !omitted.includes(drop)));
      assert.equal(c.loss.publication,control.loss.publication);
      assert.equal(c.loss.received,c.loss.publication+Number(drop===c.loss.publication));
      output.push({...visit,...row});
    }
  }
}

async function burstSweep(trial,command,visit,output,mode) {
  const begin=restore/step+5,end=begin+5;
  for(const posePart of [1,2])for(const latency of [40,80]) {
    for(const count of [0,1,2])for(let start=begin;start<=(count?end+1-count:begin);start++) {
      const burst={begin,end,start,count};
      const row=await simulate(trial,command,true,latency,posePart,'latest',{burst,repeat:mode!=='single',align:mode==='align'});
      const {lost_slots}=row.comparison.burst;
      assert.deepEqual(lost_slots.filter(s=>s>=begin && s<=end),Array.from({length:count},(_,i)=>start+i));
      output.push({...visit,...row});
    }
  }
}

async function main() {
  const sweep=process.env.OSAGE_WALK_LOSS_SWEEP;
  const timers=process.env.OSAGE_WALK_TURNS==='timers';
  const recorded=timers || process.env.OSAGE_WALK_TURNS==='recorded';
  const visits=[];
  const turns=recorded || process.env.OSAGE_WALK_TURNS==='1';
  assert(!turns || !sweep);
  const burst=['repeat','single','jitter','align'].includes(sweep);
  assert(!sweep || burst || sweep==='1' || sweep==='latest');
  const policies=sweep==='latest'?['latest']:['priority','bounded'];
  const results=[],queued=[];
  for(const base of ['','guard']) {
    const report=JSON.parse(await readFile(join(runs,base,'credit.json')));
    for(const turn of base?['settled']:['now','settled'])for(const arm of ['wake','frame']) {
      const trial=(base?report:report[turn])[arm];
      assert.equal(trial.manifest_sha256,digest(bytes));
      assert.equal(trial.served_assets['/route/bollard-motion.wasm'],digest(wasm));
      const data=await readFile(join(runs,base,'frame-'+turn,'frame-'+arm,'network-trace.json'));
      assert.equal(digest(data),trial.credit_service.trace_sha256);
      const trace=JSON.parse(data);
      const command=trace.steps.find(s=>Number(s.seq)===trial.return_start.seq);
      assert(command.forward===1 && !command.run && !command.right && !command.open);
      if(turns) {
        const {replayTurn}=await import('./replay-walk-turns.mjs');
        const make=()=>createWalker(route,mesh,{module,spec});
        const validation=recorded?{index:Math.floor(results.length/9),frames:trace.walkFrames}:undefined;
        if(timers) {
          const {frameGaps}=await import('./walk-frame-gaps.mjs');
          const {gaps,opportunities}=frameGaps(trace);
          validation.opportunities=opportunities;
          visits.push({turn,arm,guard:Boolean(base),trace_sha256:digest(data),gaps,opportunities});
        }
        for(const latency of [20,40,80])for(const scenario of ['release','reverse','contact']) {
          const row=await replayTurn({trial,command,spec,request,make,latency,scenario,validation});
          results.push({turn,arm,guard:Boolean(base),...row});
        }
        continue;
      }
      if(sweep) {
        const visit={turn,arm,guard:Boolean(base)};
        if(sweep==='jitter') {
          // Lose the first moving transmission, then perturb only its copy.
          for(const posePart of [1,2])for(let copyJitter=0;copyJitter<=12;copyJitter++) {
            const burst={begin:155,end:160,start:156,count:1,copyJitter};
            const row=await simulate(trial,command,true,80,posePart,'latest',{burst,repeat:true});
            assert(row.comparison.burst.used_copy);
            results.push({...visit,...row});
          }
        } else if(burst)await burstSweep(trial,command,visit,results,sweep);
        else await lossSweep(trial,command,visit,results,policies);
        continue;
      }
      for(const posePart of [1,2])for(const latency of [20,40,80])for(const paired of [true,false]) {
        const row=await simulate(trial,command,paired,latency,posePart);
        results.push({turn,arm,guard:Boolean(base),...row});
        if(latency>=40) {
          const group={};
          for(const policy of ['fifo','priority','fixedLoss','bounded']) {
            const run=await simulate(trial,command,paired,latency,posePart,policy);
            assert.equal(run.before_m,row.before_m);
            queued.push({turn,arm,guard:Boolean(base),...run});
            group[policy]=run;
          }
          const {fifo,priority,fixedLoss,bounded}=group;
          assert.deepEqual(fixedLoss.split,fifo.split);
          for(const key of ['pose','sibling'])
            assert.equal(fixedLoss.comparison[key].lost_bytes,fifo.comparison[key].lost_bytes);
          const loss=r=>r.pose.lost+r.sibling.lost;
          for(const {comparison:c} of [priority,fixedLoss,bounded]) {
            const base=fifo.comparison;
            for(const key of ['pose','sibling']) {
              assert.equal(c[key].bytes,base[key].bytes);
              assert.equal(c[key].offered,base[key].offered);
            }
            assert.equal(loss(c),loss(base));
            assert(c.pose.p95_ms<base.pose.p95_ms);
            assert(c.sibling.p95_ms>base.sibling.p95_ms);
          }
          assert(bounded.comparison.sibling.max_ms<priority.comparison.sibling.max_ms);
        }
      }
    }
  }
  if(turns) {
    assert.equal(results.length,54);
    if(recorded) {
      const {summarizeDraws}=await import('./replay-walk-turns.mjs');
      const summary=summarizeDraws(results);
      if(timers) {
        assert.equal(visits.length,6);
        await writeFile(join(runs,'transport-gaps.json'),JSON.stringify({visits,summary},null,2)+'\n');
      }else await writeFile(join(runs,'transport-draws.json'),JSON.stringify(summary,null,2)+'\n');
    }
    await writeFile(join(runs,timers?'transport-timers.json':recorded?'transport-recorded.json':'transport-turns.json'),JSON.stringify(results,null,2)+'\n');
    return;
  }
  if(burst) {
    assert.equal(results.length,sweep==='jitter'?156:288);
    await writeFile(join(runs,'transport-'+sweep+'.json'),JSON.stringify(results,null,2)+'\n');
    return;
  }
  if(sweep) {
    assert.equal(results.length,216*policies.length);
    const output=sweep==='latest'?'transport-latest.json':'transport-loss.json';
    await writeFile(join(runs,output),JSON.stringify(results,null,2)+'\n');
    return;
  }
  assert.equal(results.length,72);
  for(let i=0;i<results.length;i+=2)
    assert.notEqual(results[i].offer_sha256,results[i+1].offer_sha256);
  for(const row of results) {
    assert.deepEqual(row.split,{complete:24,partial:6,unseen:0});
    assert.equal(row.partialAcks,3);
    if(!row.paired && row.latency_ms<=40) {
      assert(row.before_pass && row.timed_m<=.10);
    }
  }
  assert.equal(queued.length,192);
  await writeFile(join(runs,'transport-queue.json'),JSON.stringify(queued,null,2)+'\n');
  await writeFile(join(runs,'transport.json'),JSON.stringify(results,null,2)+'\n');
}
try {await main();} finally {lines.close();process.stdin.unref();}
