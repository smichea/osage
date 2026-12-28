// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {connect} from '@osage/sdk';
import {handoffClearance,liveCorner} from './check-handoff-clearance.mjs';
import {joinVisit} from './shared.js';
import {createWalker,stepTime} from './walker.js';
import {WalkPrediction} from './prediction.js';
import {decisionSchema,sampleSchema} from './walk-fixture-schemas.js';

function check(ok,reason) {
  if(!ok) throw Error(reason);
}

// Flat, unobstructed section of the Paris fixture, with the capsule skin below the feet.
async function makeWalker() {
  const path={scene_sha256:'loopback',route:[{xz:[.15,0],y:0}]};
  const y=-.008;
  return createWalker(path,{scene_sha256:path.scene_sha256,shapes:[{
    name:'collider/road',positions:[-2,y,-2,-2,y,2,2,y,2,2,y,-2],indices:[0,1,2,0,2,3]
  }]});
}

function distance(a,b) {
  return Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
}

// Clock each offered input separately. Keep the sender independent of
// both acknowledgement delivery and the display refresh rate.
function stream(prediction,session,count,forward,checked,correction,paused,bounded,limited) {
  const start=performance.now(), samples=[];
  correction[forward>0?'outgoing':'incoming']=samples;
  const send=checked(()=>{
    const elapsed=performance.now()-start;
    const remaining=(samples.length+1)*stepTime*1000-elapsed;
    if(remaining>0) return setTimeout(send,Math.ceil(remaining));
    const input={right:0,forward,heading:0,run:false};
    prediction.step(input);
    paused?.step(input);
    samples.push([elapsed,prediction.pending.length]);
    if(bounded) {
      bounded.step(input);
      limited.step(input);
      check(distance(limited.position,bounded.position)<1e-7,'limited prediction diverged');
      check(distance(prediction.position,bounded.position)<1e-7,'bounded prediction diverged');
      // Send the candidate packet through the SDK only after comparing
      // the actor, sequence and all inputs with the default sender.
      const packets=[];
      prediction.send({sendWalk:(actor,first,inputs)=>packets.push([actor,first,inputs])});
      limited.send({sendWalk(actor,first,inputs){
        const [id,seq,expected]=packets.shift();
        check(id===actor && seq===first && JSON.stringify(inputs)===JSON.stringify(expected),'bounded send changed');
        session.sendWalk(actor,first,inputs);
      }});
      check(!packets.length,'missing bounded send');
    } else prediction.send(session);
    if(samples.length<count) setTimeout(send,0);
  });
  send();
}

function clockedVisit(walkers,holdInput,delayed,tcp) {
  return new Promise((resolve,reject)=>{
    const gateway='ws://127.0.0.1:'+location.hash.slice(1);
    const acknowledgements=[],offers=[],comparisons=[];
    const walkAuthority={
      typeName:'fixture.decision/1',schema:decisionSchema,
      decision:()=>false,remove:()=>{},
      sample:{typeName:'fixture.sample/1',schema:sampleSchema,accept:()=>reject(Error('unexpected private cursor'))}
    };
    const session=joinVisit(gateway,'websocket',undefined,()=>{},undefined,{walkAuthority});
    let prediction,timer,closed=false;
    const checked=fn=>(...args)=>{
      if(closed) return;
      try { return fn(...args); }
      catch(error) { closed=true;clearInterval(timer);session.stop();reject(error); }
    };
    session.descriptor.catch(reject);
    session.ready();
    session.onWalk(checked((actor,pose)=>{
      if(actor===undefined) {
        if(!prediction) return;
        check(!session.walkGrant && offers.at(-1)?.[2]===24,'premature replacement');
        closed=true;
        session.stop();
        resolve({holdInput,delayed,tcp,acknowledgements,offers,
          inherited:prediction.pending.length,lag:comparisons.map(c=>c.lag)});
        return;
      }
      check(actor===2n && pose.admittedThrough===undefined,'invalid clocked public pose');
      if(!prediction) {
        check(pose.applied===0n,'wrong clocked start');
        prediction=new WalkPrediction(walkers[0],actor,pose);
        for(const [i,steps] of [8,20].entries()) {
          comparisons.push({lag:0,model:new WalkPrediction(walkers[i+1],actor,pose,
            {handoffDisplay:{steps,through:pose.applied+22n}})});
        }
        comparisons.push({lag:0,model:new WalkPrediction(walkers[3],actor,pose,{initialRecovery:true})});
        // Match the default visit timer's elapsed-time cap and one send per
        // wakeup, even when multiple simulation intervals have elapsed.
        const start=performance.now(), input={right:0,forward:1,heading:0,run:false};
        let previous=start,credit=0,steps=0;
        timer=setInterval(checked(()=>{
          const now=performance.now();
          credit+=Math.min(.1,(now-previous)/1000);
          previous=now;
          if(credit<stepTime) return;
          while(credit>=stepTime && steps<24) {
            prediction.step(input);
            const shown=prediction.display(stepTime);
            for(const trial of comparisons) {
              trial.model.step(input);
              trial.lag=Math.max(trial.lag,distance(shown,trial.model.display(stepTime)));
            }
            steps++;
            credit-=stepTime;
          }
          prediction.send(session);
          offers.push([now-start,prediction.pending.length,steps]);
          if(steps===24) clearInterval(timer);
        }),1000*stepTime);
        return;
      }
      prediction.reconcile(pose,session.walkGrant);
      for(const {model} of comparisons) {
        model.reconcile(pose,session.walkGrant);
        check(model.applied===prediction.applied && distance(model.position,prediction.position)<1e-7,
          'clocked physics changed');
      }
      check(prediction.applied===pose.applied,'clocked acknowledgement outside history');
      acknowledgements.push(Number(pose.applied));
    }));
  });
}

function visit(tcp,direction,delayed,firstWalker,nextWalker,pausedWalker,boundedWalker,limitedWalker,timed=false,corner) {
  const long=Boolean(pausedWalker);
  const holdPrivate=delayed && !timed;
  return new Promise((resolve,reject)=>{
    const inherited=long?22:2;
    const actor=2n, applied=[], tails=[], x=[], rejected=[], received=[];
    const gateway='ws://127.0.0.1:'+location.hash.slice(1);
    let next,q,binding,lost=false,finished=false;
    let p,scope,epoch,held,sender,permissionLost=false;
    const checked=fn=>(...args)=>{
      if(finished) return;
      try { return fn(...args); }
      // Report the browser failure before the runner closes both sockets.
      catch(error) { finished=true; reject(error); }
    };
    function offer(tick) {
      if(timed && tick===21) return stream(p,sender,24,1,checked,correction);
      const count=tick===20?0:tick===21?inherited+2:tick===17?4:2;
      for(let i=0;i<count;i++) p.step({right:tick===17?direction:0,forward:tick===21?1:0,heading:0,run:false});
      p.send(sender);
    }
    function consume(sample,expected) {
      const before=p.pending.slice(), done=p.applied, cursor=p.admittedThrough;
      const accepted=p.acceptWalkSample(sender,sample);
      check(accepted===expected,'unexpected sample decision');
      check(p.applied===done && before.length===p.pending.length &&
        before.every((step,i)=>step===p.pending[i]),'sample changed command history');
      if(accepted) {
        check(p.admittedThrough===sample.tail,'missing cursor');
        tails[Number(sample.tick)-17]=Number(p.admittedThrough);
      } else {
        check(p.admittedThrough===cursor,'obsolete sample changed cursor');
        rejected.push(Number(sample.tick));
      }
    }
    function release(tick) {
      check(held?.tick===tick,'missing delayed sample');
      consume(held,false);
      held=undefined;
    }
    const poses=[[],[]], privateTicks=[[],[]], successor=[], nextTails=[];
    let prefix,original;
    const correction={residual:[]};
    const report={timed,long,correction,tcp,direction,delayed,applied,tails,x,rejected,privateTicks,successor,nextTails};
    function finish() {
      if(!lost || successor.length!==(long?11:3) || poses.some(rows=>rows.length<5+successor.length) || (long && !frameDone)) return;
      if(corner && (!report.corner || poses.some(rows=>rows.length<37))) return;
      check(JSON.stringify(poses[0])===JSON.stringify(poses[1]),'different public poses');
      check(sender.walkGrant===undefined,'former player regained control');
      finished=true;
      sender.stop();
      next.stop();
      resolve(report);
    }
    // Observe decoded envelopes alongside the visit, including the passive intervals.
    function observe(index) {
      return async (...args)=>{
        const session=await connect(...args);
        const subscribe=session.onMessage.bind(session);
        session.onMessage=listener=>subscribe(checked(envelope=>{
          const m=envelope.message;
          if(m.case==='state') {
            const {values,tick}=m.value;
            check(values.length===1,'unexpected state batch');
            const [{entity,component}]=values;
            if(entity===actor) {
              check(Number(tick)===17+poses[index].length,'public gap');
              poses[index].push(Array.from(component.value));
            } else {
              check(entity===BigInt(400+index) && component.type===92,'misdirected private state');
              privateTicks[index].push(Number(tick));
            }
          }
          listener(envelope);
          finish();
        }));
        return session;
      };
    }
    let proposed;
    let paused,lastPoint,lastTime,pausedPoint,pausedTime,frameDone=false;
    let bounded,lastBounded,limited,lastLimited,settlingAt,drawnSteps=0,pausedBounded;
    const frames=[],resets=[],ackFrames=[];
    // Compare identical inputs and acknowledgements on independent capsules.
    // Only the second display pauses while both predictions keep advancing.
    function show(time) {
      const elapsed=lastPoint?(time-lastTime)/1000:0;
      const point=q.display(elapsed);
      if(timed) {
        // Even a small pending queue can accumulate several corrections
        // between two animation callbacks. Measure decay apart from input.
        const target=limited.handoff?.point??limited.position;
        const origin={x:target.x+limited.offset.x,y:target.y+limited.offset.y,z:target.z+limited.offset.z};
        const error=distance(origin,target);
        proposed=undefined;
        const candidate=bounded.display(elapsed),capped=limited.display(elapsed);
        const request=proposed??capped;
        const corrected=distance(origin,request),clip=distance(request,capped);
        check(Math.abs(distance(request,target)+corrected-error)<1e-7,'correction changed direction');
        // The only obstacle here is the ground at -8 mm. The query
        // capsule has 10 mm of extra vertical clearance.
        if(clip>1e-7) check(Math.min(request.y,lastLimited?.y??0)<-.017,'unexpected flat-road contact');
        check(capped.y>=-.0181,'swept display passed through the road');
        const generated=correction.incoming.length;
        if(lastPoint) frames.push([elapsed,distance(lastPoint,point),distance(lastBounded,candidate),
          generated-drawnSteps,distance(point,candidate),distance(lastLimited,capped),distance(candidate,capped),error,corrected,clip]);
        lastLimited=capped;
        lastBounded=candidate;
        drawnSteps=generated;
      } else if(lastPoint) frames.push([elapsed,distance(lastPoint,point)]);
      lastPoint=point;
      lastTime=time;
    }
    function timedFrame(time) {
      show(time);
      if(q.applied!==32n) return requestAnimationFrame(checked(timedFrame));
      if(settlingAt===undefined) {
        settlingAt=time;
        correction.finalFrame=frames.length;
      }
      if(time-settlingAt<600) return requestAnimationFrame(checked(timedFrame));
      check(!q.pending.length && !bounded.pending.length && !bounded.handoff,'undrained timed queue');
      correction.remaining=[distance(lastPoint,q.position),distance(lastBounded,bounded.position),
        distance(lastLimited,limited.position)];
      correction.frames=frames;
      correction.resets=resets;
      correction.original=distance(original,q.position);
      correction.ackFrames=ackFrames;
      frameDone=true;
      finish();
    }
    function settlePause(start,elapsed) {
      let lastTime=start,prior=limited.display(elapsed);
      const samples=correction.resume=[[0,distance(pausedBounded,prior),
        distance(prior,limited.position),correction.pausedBounded.remaining]];
      requestAnimationFrame(checked(function frame(time) {
        const dt=(time-lastTime)/1000;
        const point=limited.display(dt),control=bounded.display(dt);
        samples.push([time-start,distance(prior,point),distance(point,limited.position),
          distance(control,bounded.position)]);
        prior=point;
        lastTime=time;
        if(samples.at(-1)[2]>=.001 && time-start<2000) return requestAnimationFrame(checked(frame));
        check(!limited.handoffCorrection,'correction limit outlived settling');
        frameDone=true;
        finish();
      }));
    }
    function present() {
      const start=performance.now();
      requestAnimationFrame(checked(function frame(time) {
        show(time);
        if(time-start<30) requestAnimationFrame(checked(frame));
        else if(q.pending.length) q.send(next);
        else {
          const elapsed=(time-pausedTime)/1000;
          correction.pause=[elapsed,distance(pausedPoint,paused.display(elapsed))];
          const target=bounded.display(0);
          const resumed=bounded.display(elapsed);
          correction.pausedBounded={
            error:distance(pausedBounded,bounded.position),
            reset:distance(pausedBounded,target),
            displacement:distance(pausedBounded,resumed),
            remaining:distance(resumed,bounded.position)
          };
          correction.frames=frames;
          correction.resets=resets;
          correction.original=distance(original,q.position);
          corner?.resume(next,time,elapsed,checked,result=>{report.corner=result;finish();});
          settlePause(time,elapsed);
        }
      }));
    }
    function retry(count) {
      for(let i=0;i<count;i++) {
        const input={right:0,forward:-1,heading:0,run:false};
        q.step(input);
        paused?.step(input);
        bounded?.step(input);
        limited?.step(input);
        if(q.applied===10n && i===1) prefix=q.position;
      }
      if(long) requestAnimationFrame(checked(time=>{
        show(time);
        pausedPoint=paused.display(0);
        pausedBounded=bounded.display(0);
        check(distance(pausedBounded,limited.display(0))<1e-7,'different bounded starting points');
        pausedTime=time;
        check(distance(pausedPoint,lastPoint)<1e-7,'different starting points');
        q.send(next);
      }));
      else q.send(next);
    }
    function connectSuccessor() {
      const authority={
        typeName:'fixture.decision/1',schema:decisionSchema,
        decision:checked(row=>{
          check(row.actor===actor && row.epoch===4n && row.home && row.enter &&
            row.scope.entity===401n && row.scope.snapshotTick===21n,'wrong successor authority');
          if(!timed) check(q.observeAuthority(next,row),'successor grant rejected');
          binding=row;
          if(timed) {
            requestAnimationFrame(checked(timedFrame));
            stream(q,next,22,-1,checked,correction,paused,bounded,limited);
          } else retry(long?22:4);
          return true;
        }),
        sample:{
          typeName:'fixture.sample/1',schema:sampleSchema,
          accept:checked(row=>{
            check(row.scope===binding.scope && q.acceptWalkSample(next,row),'successor sample rejected');
            nextTails.push(Number(q.admittedThrough));
          })
        }
      };
      next=joinVisit(gateway,'websocket',undefined,()=>{},observe(1),{walkAuthority:authority});
      next.descriptor.catch(reject);
      next.ready();
      next.onWalk(checked((id,position)=>{
        if(id===undefined && !q) return;
        check(id===actor && position.admittedThrough===undefined,'wrong successor actor');
        if(!q) {
          check(position.applied===10n,'missing inherited pose');
          corner?.start(actor,position);
          if(long && (!timed || delayed)) paused=new WalkPrediction(pausedWalker,actor,position);
          q=new WalkPrediction(nextWalker,actor,position,{admittedPrefix:!timed});
          if(long) {
            const handoffDisplay={steps:20,through:position.applied+22n};
            bounded=new WalkPrediction(boundedWalker,actor,position,{handoffDisplay});
            const observed=timed ? {...limitedWalker,sweepDisplay(from,to){
              proposed=to;
              return limitedWalker.sweepDisplay(from,to);
            }} : limitedWalker;
            limited=new WalkPrediction(observed,actor,position,{
              handoffDisplay:{...handoffDisplay,maxCorrection:.18,sweep:true}
            });
          }
          return;
        }
        corner?.acknowledge(position);
        if(corner && position.applied>32n) return;
        const before=q.position, visible=q.display(0);
        if(timed) q.reconcile(position,next.walkGrant);
        else q.reconcile(position,next.walkGrant,binding.epoch,binding.scope);
        const jump=distance(visible,q.display(0));
        if(long) {
          successor.push(Number(q.applied));
          const limitedBefore=limited.display(0);
          limited.reconcile(position,next.walkGrant);
          check(limited.applied===q.applied && distance(q.position,limited.position)<1e-7,'limited replay diverged');
          check(distance(limitedBefore,limited.display(0))<1e-7,'limited display reset');
          const boundedBefore=bounded.display(0);
          bounded.reconcile(position,next.walkGrant);
          check(bounded.applied===q.applied && distance(q.position,bounded.position)<1e-7,'bounded replay diverged');
          check(distance(boundedBefore,bounded.display(0))<1e-7,'bounded display reset');
          if(timed) {
            check(position.applied===q.applied,'timed pose exceeded generated inputs');
            ackFrames.push(frames.length);
            // Compare the same live inputs with a replica that only sees
            // the final public acknowledgement after the delayed burst.
            if(paused && position.applied===32n) {
              const predicted=paused.display(0);
              paused.reconcile(position);
              check(!paused.pending.length && distance(paused.position,q.position)<1e-7,'coalesced state mismatch');
              correction.coalesced=distance(predicted,paused.display(0));
            }
            if(jump>1e-7) resets.push([Number(q.applied),jump]);
            return;
          }
          check(q.pending.length===22-2*successor.length,'wrong inherited queue');
          check(jump<1e-7,'paced display reset');
          const prior=paused.display(0);
          paused.reconcile(position);
          check(paused.applied===q.applied && distance(paused.position,q.position)<1e-7,'prediction diverged');
          const reset=distance(prior,paused.display(0));
          if(reset>1e-7) resets.push([Number(paused.applied),reset]);
          present();
          return;
        }
        check(jump<1e-7,'visible jump on acknowledgement');
        if(position.applied===12n) {
          check(prefix.support==='collider/road' && q.position.support==='collider/road','lost ground');
          // Both predictions end at step 12, before replaying steps 13 and 14.
          correction.original=distance(original,position);
          correction.originalZ=original.z-position.z;
          correction.error=prefix.z-position.z;
          correction.replay=before.z-q.position.z;
        }
        // Two 60 Hz display frames per public tick. Follow the final correction to 400 ms.
        for(let i=0;i<(position.applied===16n?20:2);i++)
          correction.residual.push(distance(q.display(stepTime),q.position));
        successor.push(Number(q.applied));
        check(q.pending.length===(successor.length===3?0:2),'wrong successor queue');
        if(successor.length<3) retry(successor.length===1?2:0);
      }));
    }
    const walkAuthority={
      typeName:'fixture.decision/1',schema:decisionSchema,
      decision:checked(row=>{
        check(row.actor===actor && row.epoch===3n && row.home && row.enter,'wrong authority');
        check(p.observeAuthority(sender,row),'authority rejected');
        scope=row.scope;
        epoch=row.epoch;
        offer(17);
        return true;
      }),
      sample:{
        typeName:'fixture.sample/1',schema:sampleSchema,
        accept:checked(sample=>{
          check(sample.scope===scope && sample.epoch===epoch && sample.applied===p.applied &&
            sample.tick===BigInt(16+applied.length) && sample.tail===p.applied+(sample.tick===21n?BigInt(inherited):2n),'unmatched queue');
          received.push(Number(sample.tick));
          if(holdPrivate && (sample.tick===19n || sample.tick===21n)) {
            check(!held,'overwritten sample');
            held=sample;
          } else consume(sample,true);
        })
      },
      remove:checked(row=>{
        check(!row.outOfScope && row.scope===scope && p.removeAuthority(sender,row),'permission not withdrawn');
        check(applied.length===5 && received.join(',')==='18,19,21','incomplete visit');
        if(holdPrivate) {
          check(p.applied===held?.applied && p.pending.length===inherited,'replacement did not isolate authority');
          release(21n);
        }
        check(p.admittedThrough===undefined && !held,'retained old authority');
        check(direction*(x[1]-0.15)>0,'wrong movement direction');
        permissionLost=true;
      })
    };
    sender=joinVisit(gateway,'websocket',undefined,()=>{},observe(0),{walkAuthority});
    sender.descriptor.then(connectSuccessor).catch(reject);
    sender.ready();
    sender.onWalk(checked((id,position)=>{
      if(id===undefined) {
        if(!p) return;
        check(permissionLost && sender.walkGrant===undefined,'controller remained active');
        check(sender.sendWalk(actor,11n,p.pending)===false,'old controller could send');
        p=undefined;
        lost=true;
        return;
      }
      check(id===actor && position.admittedThrough===undefined,'invalid public actor');
      if(!p) {
        check(position.applied===0n && sender.supportsWalk,'missing initial pose');
        p=new WalkPrediction(firstWalker,actor,position,{admittedPrefix:true});
        return;
      }
      const tick=17+applied.length;
      check(position.applied===BigInt(2*(tick-16)),'invalid public sequence');
      p.reconcile(position,sender.walkGrant,epoch,scope);
      check(p.applied===position.applied && p.admittedThrough===undefined,'incorrect reconciliation');
      applied.push(Number(p.applied));
      tails.push(null);
      x.push(position.x);
      check(p.pending.length===(tick===20?0:tick===21?inherited:2),'retained steps');
      if(tick===21) original=p.position;
      if(tick===20 && holdPrivate) release(19n);
      if(tick<21) offer(tick+1);
    }));
  });
}

// Replay saved public poses separately from the live socket runs. A burst
// delivers all updates before the next display, coalescing keeps only the last.
function sweep(walker,[inherited,rows],schedule) {
  const [start,...updates]=rows.map(([applied,x,y,z])=>({applied:BigInt(applied),x,y,z}));
  const prediction=new WalkPrediction(walker,2n,start);
  for(let i=0;i<inherited;i++) prediction.step({right:0,forward:-1,heading:0,run:false});
  const final=updates.at(-1), error=prediction.position.z-final.z;
  const jumps=[];
  let peak=0;
  for(const pose of schedule==='coalesced'?[final]:updates) {
    const before=prediction.display(0);
    prediction.reconcile(pose);
    check(prediction.applied===pose.applied,'missed inherited acknowledgement');
    const after=prediction.display(0);
    const jump=distance(before,after);
    if(jump>1e-7) jumps.push([Number(pose.applied-start.applied),jump]);
    peak=Math.max(peak,distance(after,prediction.position));
    if(schedule==='paced') {
      prediction.display(stepTime);
      prediction.display(stepTime);
    }
  }
  check(!prediction.pending.length && distance(prediction.position,final)===0,'queue did not drain');
  return {inherited,schedule,error,peak,jumps};
}

// The new prediction sees only its starting pose and subsequent public
// messages. Use the same history both with and against the public movement.
function observedRecovery(walkers,[inherited,rows],schedule,forward) {
  const [start,...updates]=rows.map(([seq,x,y,z])=>({applied:BigInt(seq),x,y,z}));
  const full=new WalkPrediction(walkers[0],2n,start);
  const candidate=new WalkPrediction(walkers[1],2n,start,{initialRecovery:true});
  let lag=0,jump=0,maxFrame=0,stalls=0,peakError=0;
  let last=start;
  const frame=moving=>{
    const point=candidate.display(stepTime);
    const delta=distance(point,last);
    if(moving && delta<1e-7) stalls++;
    maxFrame=Math.max(maxFrame,delta);
    lag=Math.max(lag,distance(full.display(stepTime),point));
    last=point;
  };
  const ack=pose=>{
    const before=candidate.display(0);
    for(const model of [full,candidate]) model.reconcile(pose);
    const after=candidate.display(0);
    jump=Math.max(jump,distance(after,before));
    peakError=Math.max(peakError,distance(after,candidate.position));
    check(candidate.applied===pose.applied && distance(full.position,candidate.position)<1e-7,
      'observed recovery changed replay');
  };
  for(let i=1;i<=inherited;i++) {
    const input={right:0,forward,heading:0,run:false};
    for(const model of [full,candidate]) model.step(input);
    check(packet(full)===packet(candidate),'observed recovery changed offers');
    frame(true);
    if(schedule==='prompt' && updates[0]?.applied===start.applied+BigInt(i)) ack(updates.shift());
  }
  for(const pose of schedule==='coalesced'?updates.slice(-1):updates) ack(pose);
  check(!candidate.pending.length,'observed queue did not drain');
  let settleFrames=0;
  for(let i=0;i<60;i++) {
    if(distance(last,candidate.position)>=.001) settleFrames=i+1;
    frame(false);
  }
  return {inherited,schedule,forward,lag,jump,maxFrame,stalls,peakError,settleFrames,
    residual:distance(last,candidate.position)};
}

function packet(p) {
  const offers=[];
  p.send({sendWalk(actor,first,inputs){offers.push([String(actor),String(first),inputs]);}});
  return JSON.stringify(offers);
}

// Keep the window independent of the actual inherited queue, which is
// private. A default 24-step prefix leaves at most 22 after its first tick.
function compareDisplay(walkers,current,steps,count,forward,updates) {
  const full=new WalkPrediction(walkers[0],2n,current);
  const bounded=new WalkPrediction(walkers[1],2n,current,{
    handoffDisplay:{steps,through:current.applied+22n}
  });
  let last=current,lag=0,stalls=0,jump=0,maxFrame=0;
  const frame=moving=>{
    const expected=full.display(stepTime),shown=bounded.display(stepTime);
    lag=Math.max(lag,distance(shown,expected));
    const delta=distance(last,shown);
    if(moving && delta<1e-7) stalls++;
    maxFrame=Math.max(maxFrame,delta);
    last=shown;
  };
  for(let i=1;i<=count;i++) {
    const input={right:0,forward,heading:0,run:false};
    full.step(input);
    bounded.step(input);
    check(packet(full)===packet(bounded),'display changed a numbered send');
    check(distance(full.position,bounded.position)<1e-7,'physical prediction changed');
    frame(true);
    const pose=updates.get(i);
    if(!pose) continue;
    const before=bounded.display(0);
    full.reconcile(pose);
    bounded.reconcile(pose);
    jump=Math.max(jump,distance(before,bounded.display(0)));
    check(full.applied===bounded.applied && distance(full.position,bounded.position)<1e-7 &&
      packet(full)===packet(bounded),'display altered reconciliation');
  }
  check(!bounded.pending.length && bounded.applied===current.applied+BigInt(count),'undrained comparison');
  for(let i=0;i<36;i++) frame(false);
  return {steps,lag,stalls,jump,maxFrame,residual:distance(last,bounded.position)};
}

function matchedControls(walkers,queues) {
  // The recorded Paris path also provides a matched-input control. Its
  // public positions are exactly those for an uninterrupted forward walk.
  const [,rows]=queues.find(([length])=>length===22);
  const [start,...poses]=rows.map(([seq,x,y,z])=>({applied:BigInt(seq),x,y,z}));
  const controls=[];
  for(const period of [2,22]) {
    const updates=new Map(poses.filter(p=>(Number(p.applied-start.applied)%period)===0)
      .map(p=>[Number(p.applied-start.applied),p]));
    for(const steps of [8,20]) controls.push({period,...compareDisplay(walkers,start,steps,22,1,updates)});
  }
  return controls;
}

// Generate every prefix again with the visit sender. After replacement the
// successor sees only the last pose of the inherited commands.
function intakeDelay(walkers,[hold,wait,mode,packets,poses,pending,moving,finalPose]) {
  const pose=([seq,x,y,z])=>({applied:BigInt(seq),x,y,z});
  const [walker]=walkers;
  const player=new WalkPrediction(walker,2n,pose([0,.15,0,0]));
  let generated=0, sent=0;
  const session={sendWalk(actor,first,steps) {
    const [start,end]=packets[sent++];
    check(actor===2n && Number(first)===start && start+steps.length-1===end,'wrong intake prefix');
    check(steps.every((step,i)=>step.forward===(mode==='walk'||start+i<=hold?1:0)),
      'sender changed a queued input');
  }};
  let current;
  for(let offset=0;offset<=wait;offset++) {
    if(offset===0 || mode!=='silent') {
      while(generated<hold+2*offset) {
        const forward=generated<hold || mode==='walk'?1:0;
        player.step({right:0,forward,heading:0,run:false});
        generated++;
        player.send(session);
      }
    }
    current=pose(poses[Math.floor((hold-1)/2)+offset]);
    player.reconcile(current);
    check(player.applied===current.applied,'missed intake acknowledgement');
  }
  check(sent===packets.length && player.pending.length>=pending,'missing intake offer');
  const successor=new WalkPrediction(walker,2n,current);
  for(let i=0;i<pending;i++) successor.step({right:0,forward:-1,heading:0,run:false});
  const before=successor.display(0),final=pose(finalPose);
  successor.reconcile(final);
  check(!successor.pending.length && distance(successor.position,final)<1e-7,'incorrect inherited endpoint');
  const alternatives=[8,20].map(steps=>compareDisplay(walkers,current,steps,pending,-1,new Map([[pending,final]])));
  return {hold,wait,mode,pending,moving,alternatives,local:player.pending.length,
    error:before.z-final.z,jump:distance(before,successor.display(0))};
}

try {
  const reports=[], firstWalker=await makeWalker(), nextWalker=await makeWalker();
  for(const direction of [1,-1]) {
    for(const delayed of [false,true]) {
      for(const tcp of [false,true]) reports.push(await visit(tcp,direction,delayed,firstWalker,nextWalker));
    }
  }
  const corner=await liveCorner();
  const pausedWalker=await makeWalker(), boundedWalker=await makeWalker(), limitedWalker=await makeWalker();
  for(const delayed of [false,true]) {
    for(const tcp of [false,true]) reports.push(await visit(tcp,1,delayed,firstWalker,nextWalker,pausedWalker,boundedWalker,limitedWalker,false,corner));
  }
  for(const delayed of [false,true]) {
    for(const tcp of [false,true]) reports.push(await visit(tcp,1,delayed,firstWalker,nextWalker,pausedWalker,boundedWalker,limitedWalker,true));
  }
  const clocks=[];
  for(const holdInput of [false,true]) {
    for(const delayed of [false,true]) {
      for(const tcp of [false,true]) clocks.push(await clockedVisit([firstWalker,nextWalker,pausedWalker,boundedWalker],holdInput,delayed,tcp));
    }
  }
  const {queues,cornerRows}=await (await fetch('/queues')).json();
  const sweeps=queues.flatMap(row=>['paced','burst','coalesced'].map(mode=>sweep(nextWalker,row,mode)));
  const walkers=[firstWalker,nextWalker];
  const observed=queues.flatMap(row=>['prompt','burst','coalesced'].flatMap(schedule=>
    [1,-1].map(forward=>observedRecovery(walkers,row,schedule,forward))));
  const controls=matchedControls(walkers,queues);
  const delays=(await (await fetch('/intake')).json()).map(row=>intakeDelay(walkers,row));
  const clearance=await handoffClearance(queues,cornerRows);
  await fetch('/result',{method:'POST',body:JSON.stringify({reports,sweeps,clocks,delays,controls,clearance,observed})});
} catch(error) {
  await fetch('/result',{method:'POST',body:JSON.stringify({error:String(error),stack:error.stack})});
}
