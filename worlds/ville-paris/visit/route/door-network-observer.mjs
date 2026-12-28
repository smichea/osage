// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {watchTransportWrites} from './door-network-writes.mjs';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';

// Injected by CDP. Keep this self-contained so both JS realms run the identical
// observer. Only instrument the test tab; never feed measured values to physics.
export function watchDoorPrediction(prototype, sessionId, captureFrames=false, probe) {
  if (globalThis.doorNetworkInstalled) return;
  globalThis.doorNetworkInstalled=true;
  if(probe)globalThis.doorProjectionProbe=probe;
  const realm=globalThis.doorNetworkRealm=crypto.randomUUID(), stamp=()=>performance.timeOrigin+performance.now();
  const xyz=p=>[p.x,p.y,p.z], ids=new WeakMap(), watched=new WeakMap(), sampled=new WeakSet();
  let generation=0;
  const emit=(kind,data)=>{
    globalThis.doorStride?.observe(kind,data);
    globalThis.osageDoorNetwork(JSON.stringify({kind,realm,...data}));
  };
  const pose=p=>({revision:p?.revision?.toString()??null,open:p?.open??null,
    ownerEpoch:p?.ownerEpoch?.toString()??null,available:p?.available!==false && p!==undefined});
  function identity(p) {
    if (!ids.has(p)) ids.set(p,{actor:String(p.entity),session:sessionId()?.toString()??null,generation:++generation});
    return ids.get(p);
  }
  function attach(p) {
    const id=identity(p), panel=p.walker.doorPanel;
    if (globalThis.doorNetworkRecording && !sampled.has(p)) {
      sampled.add(p);
      emit('state',{...id,atUnixMs:stamp(),source:'first-sample',previous:null,...pose(panel?.pose)});
    }
    if (!panel) return;
    if(watched.has(panel)) {watched.set(panel,p);return;}
    watched.set(panel,p);
    for (const method of ['observe','announce']) {
      const original=panel[method];
      panel[method]=function(...args) {
        const before=this.pose;
        const result=original.apply(this,args);
        if(probe && before!==this.pose)probe.panelChanged();
        if(globalThis.doorNetworkRecording && before!==this.pose) emit('state',{
          ...identity(watched.get(this)),atUnixMs:stamp(),source:method,previous:pose(before),...pose(this.pose)});
        return result;
      };
    }
  }
  const send=prototype.send;let cycle=0;
  prototype.send=function(...args) {
    if(!globalThis.doorNetworkRecording)return send.apply(this,args);
    const prior=globalThis.doorPredictionSend;
    const offset=this.openingOffset?.(args[0]);
    const call={...identity(this),cycle:++cycle,applied:String(this.applied),pending:this.pending.length,
      ...(offset && {openingSuffix:{offset,receipt:this.openingSuffix.notice.at}}),
      ...(this.sendOnPose && {sendOnPose:true,fromPose:args[1]===true}),
      ...(this.timerSample && args[1]!==true && {timer:this.timerSample}),
      ...(this.pacer && {pace:this.pacer.sample}),
      ...(this.deferRepeats && {deferRepeats:true,desiredSize:args[0]?.datagramDesiredSize,
        offeredEnd:this.offeredEnd?.toString()}),
      ...(this.lastPose?.admittedThrough!=null && {admittedThrough:String(this.lastPose.admittedThrough)})};
    const atUnixMs=stamp();
    globalThis.doorPredictionSend={...call,packetIndex:0};
    try{return send.apply(this,args);}finally{
      globalThis.doorPredictionSend=prior;
      if(this.retryBlocked)call.retryAt=this.retryAt;
      // An independent record also exists for a call that offered no buffer.
      const doneUnixMs=stamp();
      probe?.sent(this,args[0],call.cycle,Math.round(doneUnixMs*1000));
      emit('sendCall',{...call,atUnixMs,doneUnixMs});
    }
  };
  const step=prototype.step, reconcile=prototype.reconcile, move=prototype.move;
  // A reconciliation can replay several still-pending steps. Copy the panel
  // argument the production call actually supplies, including older revisions.
  const replaying=new WeakMap();
  let ordinal=0;
  // Preserve the actual step/pose order even when browser timestamps tie.
  const auditWindow=new URLSearchParams(globalThis.location?.search).has('walk-resume');
  const clock=new URLSearchParams(globalThis.location?.search).get('walk-clock');
  if(['frame','partial'].includes(clock)){
    const credits=globalThis.doorWalkCredits=[];
    prototype.recordWalkCredit=(previous,remainder,now,credit,due)=>{
      if(!globalThis.doorNetworkRecording)return;
      const origin=performance.timeOrigin;
      credits.push({previousUnixMs:origin+previous,remainderMs:1000*remainder,atUnixMs:origin+now,
        creditMs:1000*credit,dueUnixMs:due===undefined ? null : origin+due});
    };
  }
  const recordDraws=captureFrames || ['wake','frame','partial'].includes(clock);
  if(recordDraws){
    const frames=globalThis.doorWalkFrames=[],displays=globalThis.doorWalkDisplays=[];
    const display=prototype.display;
    let drawn;
    prototype.display=function(seconds) {
      if(globalThis.doorNetworkRecording)probe?.begin(this);
      const point=display.call(this,seconds);
      drawn=globalThis.doorNetworkRecording ? {seconds,foot:xyz(point),ordinal} : undefined;
      if(drawn && globalThis.doorMotionBuffer)globalThis.doorTimedDraw=drawn.renderer={};
      if(drawn)globalThis.doorStride?.arm();
      return point;
    };
    prototype.recordRigWork=(player,eligible,evaluations,poseMs,switchMs,clip,time,body,direct)=>{
      const sample=globalThis.doorTimedDraw;
      if(!sample)return;
      const group=player?'players':'passers';
      const work=sample.rigs??={};
      const count=work[group]??={actors:0,eligible:0,deferred:0,evaluations:0};
      count.actors++;
      if(eligible)count.eligible++;
      if(!evaluations)count.deferred++;
      count.evaluations+=evaluations;
      if(direct)count.shared=(count.shared??0)+evaluations;
      const pose=sample.poseMs??={players:0,passers:0};
      pose[group]+=poseMs;
      const samples=sample.poseSamples??={players:[],passers:[]};
      if(evaluations)samples[group].push([clip,time,body,poseMs]);
      const clips=sample.clipSwitch??={count:0,ms:0};
      if(switchMs!==undefined){
        clips.count++;
        clips.ms+=switchMs;
      }
    };
    prototype.recordDrawSetup=stage=>{
      const sample=globalThis.doorTimedDraw;
      if(!sample)return;
      const setup=sample.setup??={};
      if(Object.hasOwn(setup,stage))throw Error('duplicate walking draw setup stage');
      setup[stage]=performance.timeOrigin+performance.now();
    };
    const openingPaths=globalThis.doorOpeningPaths=[];
    const pathIdle=globalThis.doorPathIdle=[];
    const noticeTasks=globalThis.doorNoticeTasks=[];
    prototype.recordNoticeTask=(status,receipt,nowUs,from,to)=>{
      if(globalThis.doorNetworkRecording)noticeTasks.push({status,receipt,nowUs,from,to,index:frames.length,
        at:performance.timeOrigin+performance.now()});
    };
    prototype.recordPathIdle=(status,remaining)=>{
      if(globalThis.doorNetworkRecording)pathIdle.push({status,remaining,ordinal,index:frames.length,
        at:performance.timeOrigin+performance.now()});
    };
    prototype.recordOpeningPath=(handler,start,end,from,to,s)=>{
      if(!globalThis.doorNetworkRecording)return;
      probe?.path(s);
      openingPaths.push({handler,start,end,from,to,index:frames.length,base:String(s.base),head:String(s.head),
        ...(handler==='idle' || handler==='ack'?{ordinal,applied:String(s.p.applied),admitted:String(s.p.lastPose.admittedThrough)}:{}),
        ...(s.replay?.walker?.commits!==undefined?{commits:s.replay.walker.commits}:{}),
        feet:s.path.slice(from+1,to+1).map(xyz)});
    };
    const held=globalThis.doorHeldFrames=[];
    const idle=globalThis.doorIdleFrames=[];
    const previousBones=new WeakMap();
    function districtPose(name,slot,position){
      const t=slot.baseline?.pose.translation;
      if(slot.received===undefined || !t || t.x!==position.x || t.y!==position.y || t.z!==position.z)return;
      return {name,player:Boolean(slot.row.player),tick:String(slot.baseline.tick),
        received:performance.timeOrigin+slot.received,foot:xyz(position)};
    }
    prototype.recordDistrictDraw=(name,slot,position)=>{
      if(!drawn)return;
      const sample=districtPose(name,slot,position);
      if(!sample){
        (drawn.unmatchedDistrict??=[]).push(name);
        return;
      }
      const model=slot.instance;
      let rig;
      if(model){
        // Compare the actual skinning transforms after rendering. Never
        // bridge an absent actor or reuse a previous skeleton's snapshot.
        let delta=0,continuous=model.skeletons.size>0;
        for(const skeleton of model.skeletons){
          const values=skeleton.boneMatrices;
          const prior=previousBones.get(skeleton);
          if(prior?.index===frames.length-1 && prior.values.length===values.length){
            for(let i=0;i<values.length;i++)delta=Math.max(delta,Math.abs(values[i]-prior.values[i]));
          }else continuous=false;
          previousBones.set(skeleton,{index:frames.length,values:values.slice()});
        }
        rig={rotation:model.root.quaternion.toArray(),clip:slot.clip,time:model.actionTime,
          lod:model.lod,boneDelta:continuous?delta:null};
      }
      if(rig)sample.rig=rig;
      (drawn.district??=[]).push(sample);
    };
    prototype.recordIdleFrame=function(enter,skipped,yaw,pitch,interval){
      if(!globalThis.doorNetworkRecording)return;
      if(idle.length>=30000)throw Error('idle capture capacity exceeded');
      idle.push({at:performance.timeOrigin+enter,index:frames.length,ordinal,skipped,yaw,pitch,interval,
        applied:String(this.applied),pending:this.pending.length,stable:this.idle?.stable,
        grounded:this.position.grounded,foot:xyz(this.position),offset:xyz(this.offset),
        ...pose(this.walker.doorPanel.pose)});
    };
    prototype.recordHeldFrame=function(enter,interval,district) {
      if(!globalThis.doorNetworkRecording)return;
      if(held.length>=30000)throw Error('held frame capture capacity exceeded');
      const players=[];
      const sampled=this.walker.doorPanel.pose?.open && district?.forEachPlayer?.((name,slot,position)=>{
        const sample=districtPose(name,slot,position);
        if(sample)players.push(sample);
      });
      held.push({interval,at:performance.timeOrigin+enter,index:frames.length,ordinal,applied:String(this.applied),
        ...(sampled && {players}),
        pending:this.pending.length,draining:this.draining,...pose(this.walker.doorPanel.pose)});
    };
    prototype.recordPanelDisplay=(foot,release)=>{
      if(drawn)drawn={...drawn,panelTarget:drawn.foot,foot:xyz(foot),...(release && {panelRelease:release})};
    };
    prototype.recordChordDisplay=(foot,active,expiry)=>{
      if(drawn)drawn={...drawn,ordinary:drawn.foot,foot:xyz(foot),chord:active,...(expiry && {expiry})};
    };
    prototype.recordPacedDisplay=(foot,anchor,pace)=>{
      if(drawn)drawn={...drawn,ordinary:drawn.foot,foot:xyz(foot),paced:{anchor,pace}};
    };
    prototype.recordApproachDisplay=({foot,...approach})=>{
      if(drawn)drawn={...drawn,ordinary:drawn.foot,foot:xyz(foot),approach};
    };
    prototype.recordRestartDisplay=({foot,...restart})=>{
      if(drawn)drawn={...drawn,ordinary:drawn.foot,foot:xyz(foot),restart};
    };
    prototype.recordOpeningDisplay=({foot,trigger,phase,closing,index,cap_m,receipt,nowUs,preparedUs,poseLead})=>{
      if(drawn)drawn={...drawn,ordinary:drawn.foot,foot:xyz(foot),trigger,phase,closing,index,cap_m,receipt,nowUs,preparedUs,poseLead};
    };
    prototype.recordWalkFrame=(enter,drawStart,drawEnd,leave,end)=>{
      if(!globalThis.doorNetworkRecording)return;
      if(frames.length>=30000)throw Error('walk frame capture capacity exceeded');
      if(!drawn)throw Error('missing walker display sample');
      globalThis.doorTimedDraw=undefined;
      if(globalThis.doorMotionBuffer)drawn.buffer=globalThis.doorMotionBuffer();
      frames.push([enter,drawStart,drawEnd,leave,end].map(t=>performance.timeOrigin+t));
      globalThis.doorStride?.finish();
      displays.push(drawn);
      if(probe)probe.frame(frames.length-1,Math.round(frames.at(-1)[0]*1000),Math.round(frames.at(-1)[4]*1000),drawn);
      if(globalThis.doorTimelineMarks) {
        const mark=performance.mark('osage.walk.'+frames.length);
        globalThis.doorTimelineMarks.push(performance.timeOrigin+mark.startTime);
      }
      drawn=undefined;
    };
  }
  const windowState=p=>p.deferRepeats && auditWindow
    ? {window:{ordinal:++ordinal,resumeAt:p.resumeAt,confirmedIdle:p.confirmedIdle,
      ...(p.singleNeutral && {singleNeutral:true}),applied:String(p.applied),
      pending:p.pending.length,draining:p.draining}}
    : recordDraws ? {drawOrder:{ordinal:++ordinal,applied:String(p.applied)}} : {};
  prototype.move=function(input,panelPose) {
    const batch=replaying.get(this);
    if(!batch)return move.call(this,input,panelPose);
    const before=xyz(this.position), atUnixMs=stamp();
    const commits=this.closedBatch?.commits;
    const result=move.call(this,input,panelPose);
    const seq=this.applied+BigInt(batch.rows.length+1);
    batch.rows.push({seq:String(seq),atUnixMs,before,after:xyz(this.position),...pose(panelPose),
      ...(this.closedBatch?.commits!==commits && {kinematic:true}),
      ...(this.closedBatch?.reused && {reused:true})});
    return result;
  };
  prototype.step=function(input) {
    attach(this);
    if (!globalThis.doorNetworkRecording) return step.call(this,input);
    const n=this.pending.length, before=xyz(this.position), atUnixMs=stamp();
    const result=step.call(this,input);
    if(this.pending.length>n) {
      emit('step',{...identity(this),...windowState(this),atUnixMs,doneUnixMs:stamp(),seq:String(this.applied+BigInt(n+1)),before,
        after:xyz(this.position),...pose(this.panelHistory?.[n]),forward:input.forward,right:input.right,
        heading:input.heading,run:Boolean(input.run)});
    }
    return result;
  };
  prototype.reconcile=function(authority) {
    attach(this);
    if (!globalThis.doorNetworkRecording) return reconcile.call(this,authority);
    const head=this.applied+BigInt(this.pending.length), previousApplied=this.applied;
    const previous=this.lastPose, before=xyz(this.position), atUnixMs=stamp();
    const batch={rows:[]};replaying.set(this,batch);
    let result;
    try {result=reconcile.call(this,authority);} finally {replaying.delete(this);}
    const accepted=this.lastPose!==previous;
    if(accepted)probe?.reconciled(this);
    // The panel reported here is from this predictor's replica at reconciliation.
    emit('ack',{...identity(this),...windowState(this),atUnixMs,doneUnixMs:stamp(),accepted,previousApplied:String(previousApplied),
      packet:globalThis.doorPosePacket?.(this.entity,authority),
      maxDatagramReads:globalThis.doorWireCapture?.maxDatagramReads,
      seq:String(authority.applied),...(authority.admittedThrough!=null && {admittedThrough:String(authority.admittedThrough)}),
      feet:xyz(authority),before,after:xyz(this.position),headSeq:String(head),
      ...pose(this.walker.doorPanel?.pose),replayed:batch.rows});
    return result;
  };
  emit('realm',{atUnixMs:stamp(),originUnixMs:performance.timeOrigin});
}

// Optional page-only timing probe. Store numeric intervals without script URLs.
export function observePageWork() {
  const origin=performance.timeOrigin;
  const rows=[],observers=[];
  let overflow=false;
  const collect=entries=>{
    for(const entry of entries) {
      if(rows.length>=30000) {overflow=true;return;}
      rows.push({type:entry.entryType,start:origin+entry.startTime,end:origin+entry.startTime+entry.duration,
        render:entry.renderStart?origin+entry.renderStart:null});
    }
  };
  for(const type of ['longtask','long-animation-frame']) {
    if(!PerformanceObserver.supportedEntryTypes.includes(type))throw Error('missing '+type);
    const observer=new PerformanceObserver(list=>collect(list.getEntries()));
    observer.observe({type});
    observers.push(observer);
  }
  globalThis.doorPageWork=()=>{
    for(const observer of observers) {
      collect(observer.takeRecords());
      observer.disconnect();
    }
    if(overflow)throw Error('page work capacity exceeded');
    return {origin,rows};
  };
}

const now=()=>performance.timeOrigin+performance.now();
const binding='osageDoorNetwork';
const workerFile='/route/walk-worker.bundle.js';
const pageSession="()=>globalThis.scopeProbe?.sessions.at(-1)";
const workerSession="()=>session?.welcome?.sessionId";
const sha=source=>createHash('sha256').update(source).digest('hex');

// Keep only timing metadata. Trace arguments may contain unrelated page data.
export function pageTimeline(frames=false) {
  const phases=new Set(['AnimationFrame','AnimationFrame::Render','AnimationFrame::Presentation',
    'PipelineReporter','SubmitCompositorFrameToPresentationCompositorFrame','SubmitToReceiveCompositorFrame',
    'ReceiveCompositorFrameToStartDraw','StartDrawToSwapStart','Swap']);

  const events=[];
  let finish;
  const complete=new Promise(resolve=>{finish=resolve;});
  const names=new Set(['RunTask','ThreadControllerImpl::RunTask','FireAnimationFrame','TimerFire',
    'BeginMainThreadFrame','DrawFrame','Display::FrameDisplayed','FunctionCall','EventDispatch']);
  return {
    event(method,p) {
      if(method==='Tracing.tracingComplete')finish(p.dataLossOccurred);
      if(method!=='Tracing.dataCollected')return;
      for(const {name,pid,tid,ts,dur,ph,id2,args,tdur} of p.value) {
        const callback=frames && ['RequestAnimationFrame','CancelAnimationFrame','FireAnimationFrame'].includes(name);
        if(callback || (frames && /^osage\.projection\.\d+$/.test(name)) || names.has(name) || /^osage\.walk\.\d+$/.test(name))
          events.push({name,pid,tid,ts,dur,ph,...(frames && {tdur}),
            ...(callback && Number.isSafeInteger(args?.data?.id) && {callback:args.data.id})});
        if(!frames || !phases.has(name) || !id2?.local)continue;
        const reporter=args?.frame_reporter;
        const begin=args?.begin_frame_id??args?.animation_frame_timing_info?.begin_frame_id;
        events.push({name,pid,tid,ts,ph,local:id2.local,
          ...(typeof args?.id==='string' && {animation:args.id}),
          ...(begin && {sequence:begin.sequence_number,source:begin.source_id}),
          ...(reporter && {sequence:reporter.frame_sequence,source:reporter.frame_source,
            state:reporter.state,kind:reporter.frame_type})});
      }
    },
    async start(call) {
      await call('Tracing.start',{categories:'-*,blink.user_timing,devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-display.framedisplayed'+
        (frames?',disabled-by-default-devtools.timeline.frame':''),
        transferMode:'ReportEvents'});
    },
    async end(call) {
      await call('Tracing.end');
      let timeout;
      try {
        const lost=await Promise.race([complete,new Promise((_,reject)=>{
          timeout=setTimeout(()=>reject(Error('missing Chromium trace completion')),30000);
        })]);
        assert(!lost,'Chromium dropped trace data');
      } finally {clearTimeout(timeout);}
      return events;
    }
  };
}

// Test tab only. The visit schedules its next frame after display() and
// before recordWalkFrame(). Leave every other animation callback alone.
export function installDrawStride(trigger) {
  const request=globalThis.requestAnimationFrame;
  const skipped=[],events=[];
  let armed=false,visit,extra=false,pending=[];
  globalThis.doorStride={
    observe(kind,data) {
      if(!trigger || !globalThis.doorNetworkRecording || !data.open || data.revision!=='3')return;
      const reason=kind==='state' && data.source==='observe' ? 'opening' :
        kind==='ack' && data.accepted && data.window?.draining && data.admittedThrough!=null &&
        BigInt(data.admittedThrough)>BigInt(data.seq) ? 'pose' : undefined;
      if(!reason || events.some(e=>e.reason===reason))return;
      const event={reason,index:globalThis.doorWalkFrames.length,
        at:data.doneUnixMs??data.atUnixMs,ordinal:data.window?.ordinal};
      events.push(event);
      pending.push(event);
    },
    arm(){armed=true;pending=[];},
    finish(){if(armed)throw Error('walking frame did not schedule its successor');},
    stop(){
      globalThis.requestAnimationFrame=request;
      delete globalThis.doorStride;
      return trigger?{mode:trigger,skipped,events}:skipped;
    }
  };
  globalThis.requestAnimationFrame=function(callback) {
    if(!armed || callback.name!=='frame')return request.call(globalThis,callback);
    if(visit && visit!==callback)throw Error('walking frame callback changed');
    visit=callback;
    armed=false;
    // The extra draw must still schedule the next ordinary walking callback.
    if(extra)return request.call(globalThis,callback);
    return request.call(globalThis,time=>{
      if(globalThis.doorNetworkRecording) {
        const at=performance.timeOrigin+performance.now();
        for(const event of pending)event.opportunity=at;
        if(pending.length && trigger==='promote') {
          extra=true;
          try {callback(time);} finally {extra=false;}
          return;
        }
        skipped.push(at);
      }
      request.call(globalThis,callback);
    });
  };
}

export function createNetworkObserver(mode) {
  assert(['page','worker'].includes(mode));
  const frames=process.env.OSAGE_DOOR_TIMELINE==='frames';
  const timeline=mode==='page' && (frames || process.env.OSAGE_DOOR_TIMELINE==='1')?pageTimeline(frames):undefined;
  const stride=process.env.OSAGE_DOOR_DRAW_STRIDE==='2';
  const trigger=process.env.OSAGE_DOOR_DRAW_TRIGGER;
  if(trigger!==undefined)assert(stride && ['observe','promote'].includes(trigger),'draw trigger requires stride 2');
  if(stride)assert(frames && mode==='page','draw stride requires the page frame trace');
  const pageWork=mode==='page' && process.env.OSAGE_DOOR_PAGE_WORK==='1';
  const projection=process.env.OSAGE_DOOR_PROJECTION_TIMER==='1';
  if(projection)assert(frames && pageWork,'projection timer requires page frames and page work');
  const quality=process.env.OSAGE_DOOR_MOTION_QUALITY;
  if(quality!==undefined)assert(frames && mode==='page' && ['default','motion'].includes(quality),
    'motion quality comparison requires page frames and default or motion');
  let call,tab,activeWorker,workerLine,armed=false,recording=false,error,arming;
  const steps=[],acks=[],states=[],replays=[],realms=[],clocks=[],lifecycle=[];
  const walkWrites=[],sendCalls=[],wireInstall='('+watchTransportWrites.toString()+')()';
  let sourceHash,restoreScript;
  const installPage=`(async()=>{
    if(globalThis.doorNetworkInstalled)return;
    const {WalkPrediction}=await import("/route/prediction.js");
    ${projection?`const query=new URLSearchParams(location.search);
    if(query.get("walk-opening")!=="frame" || query.get("walk-resume")!=="0")
      throw Error("projection timer requires frame opening and a full drain");
    const {observeProjectionTimers}=await import("/route/walk-projection-timer.js");
    const probe=observeProjectionTimers({mark:i=>performance.mark('osage.projection.'+i)});`:""}
    (${watchDoorPrediction.toString()})(WalkPrediction.prototype,${pageSession},${frames}${projection?",probe":""});
  })()`;
  async function evaluate(expression,id) {
    const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},id);
    if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);
    return r.result.value;
  }
  async function clock(id,where) {
    const rounds=[];
    for(let i=0;i<3;i++) {
      const hostBeforeUnixMs=now();
      const sample=await evaluate('({atUnixMs:performance.timeOrigin+performance.now(),originUnixMs:performance.timeOrigin,realm:globalThis.doorNetworkRealm??null})',id);
      const hostAfterUnixMs=now();
      rounds.push({...sample,hostBeforeUnixMs,hostAfterUnixMs});
    }
    clocks.push({where,target:id??'page',rounds});
  }
  const record=p=>{
    const {kind,realm,...data}=JSON.parse(p.payload);
    if(kind==='transportWrite'){
      if(walkWrites.length>=100000) {error??=Error('door transport write capacity exceeded');return;}
      walkWrites.push({realm,...data});return;
    }
    if(kind==='realm'){realms.push({realm,...data});return;}
    const row={realm,...data};
    if(kind==='sendCall')sendCalls.push(row);
    if(kind==='step')steps.push(row);
    if(kind==='state')states.push(row);
    if(kind==='ack') {
      const {replayed,...ack}=row;
      for(const s of replayed)replays.push({realm,actor:ack.actor,session:ack.session,generation:ack.generation,
        ackSeq:ack.seq,...s});
      acks.push({...ack,replayCount:replayed.length});
    }
    if(steps.length+acks.length+replays.length+sendCalls.length>300000) error??=Error('door-network capture capacity exceeded');
  };
  const live=async(id,flag)=>evaluate('globalThis.doorNetworkRecording='+Boolean(flag),id);
  async function beforeWorkerOpen(id) {
    // At waitForDebuggerOnStart a new DedicatedWorker can still lack
    // secure-context globals. Its normal SDK connect site runs after setup
    // of those globals and before acquisition of either writable writer.
    const source=await tab.evaluate('(async()=>{const r=await fetch('+JSON.stringify(workerFile)+');if(!r.ok)throw Error(r.status);return r.text()})()');
    const lineNumber=source.split('\n').findIndex(line=>line.includes('session = await connect(url, hello, options)'));
    // A prediction-only fixture and older workers may have no SDK connect
    // site. WebSocket is already available on this provisional global.
    if(lineNumber<0){await evaluate(wireInstall,id);return;}
    await call('Debugger.enable',{},id);
    await call('Debugger.setBreakpointByUrl',{urlRegex:'/route/walk-worker\\.bundle\\.js$',
      lineNumber,condition:'('+wireInstall+',false)'},id);
  }
  async function setupWorker(id,paused) {
    try {
      await call('Runtime.enable',{},id);await call('Runtime.addBinding',{name:binding},id);
      if(paused)await beforeWorkerOpen(id);
      await live(id,recording);
      await call('Debugger.enable',{},id);
      const condition='(globalThis.doorNetworkInstalled || ('+watchDoorPrediction.toString()+
        ')(Object.getPrototypeOf(prediction),'+workerSession+'),false)';
      const {breakpointId}=await call('Debugger.setBreakpointByUrl',{urlRegex:'/route/walk-worker\\.bundle\\.js$',
        lineNumber:workerLine,condition},id);
      if(paused)await call('Runtime.runIfWaitingForDebugger',{},id);
      const until=Date.now()+40000;
      while(activeWorker===id && !(await evaluate('!!globalThis.doorNetworkInstalled',id)) && Date.now()<until)await sleep(30);
      if(activeWorker===id){
        assert(await evaluate('!!globalThis.doorNetworkInstalled',id),'worker did not start a real predictor');
        await call('Debugger.removeBreakpoint',{breakpointId},id);await call('Debugger.disable',{},id);
        await clock(id,'worker');
      }
    } catch(e){if(activeWorker===id)throw e;}
  }
  return {
    event(method,p) {
      timeline?.event(method,p);
      if(method==='Runtime.bindingCalled' && p.name===binding){if(!error)record(p);return;}
      if(mode!=='worker')return;
      if(method==='Target.detachedFromTarget'){
        lifecycle.push({event:'detached',target:p.sessionId,atHostUnixMs:now()});
        if(activeWorker===p.sessionId)activeWorker=undefined;
      }
      if(method==='Target.attachedToTarget' && p.targetInfo.type==='worker'){
        const id=p.sessionId;
        if(p.targetInfo.url && !p.targetInfo.url.endsWith(workerFile)){
          void call('Runtime.runIfWaitingForDebugger',{},id).catch(e=>{error=e});return;
        }
        activeWorker=id;lifecycle.push({event:'attached',target:id,atHostUnixMs:now()});
        if(armed) arming=setupWorker(id,true).catch(e=>{error=e});
        else void (async()=>{
          await call('Runtime.enable',{},id);await call('Runtime.addBinding',{name:binding},id);
          await beforeWorkerOpen(id);await call('Runtime.runIfWaitingForDebugger',{},id);
        })().catch(e=>{error=e});
      }
    },
    async start(target) {
      tab=target;call=tab.call;await call('Runtime.enable');
      if(mode==='worker')await call('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:true,flatten:true});
      else {
        await call('Runtime.addBinding',{name:binding});
        await call('Page.addScriptToEvaluateOnNewDocument',{source:wireInstall});
      }
    },
    async requireWalkingWrites(transport) {
      const {actor,type}=await tab.evaluate('({actor:scopeProbe.actor,type:doorRead.walkStepsType})');
      assert(typeof actor==='string' && Number.isInteger(type) && type>0,'walker or component missing from admission');
      const wt=transport==='webtransport', helloLane=wt?'wt-stream':'websocket', walkLane=wt?'wt-datagram':'websocket';
      const limit=Date.now()+10000;
      do {
        if(error)throw error;
        const hello=walkWrites.find(r=>r.message===1 && r.lane===helloLane);
        if(hello && walkWrites.some(r=>r.realm===hello.realm && r.connection===hello.connection &&
          r.lane===walkLane && r.actor===actor && r.component===type && r.count>0 && r.id>hello.id)){
          if(mode==='worker')await call('Debugger.disable',{},activeWorker);
          return;
        }
        await sleep(50);
      } while(Date.now()<limit);
      throw Error('missing SDK Hello and numbered WalkSteps on the walking '+transport+' connection');
    },
    async arm() {
      const site=mode==='worker'?workerFile:'/route/prediction.js';
      const source=await tab.evaluate('(async()=>{const r=await fetch('+JSON.stringify(site)+');if(!r.ok)throw Error(r.status);return r.text()})()');
      sourceHash=sha(source);
      if(mode==='page'){
        await tab.evaluate(installPage);
        if(quality!==undefined)await evaluate(`(()=>{
          const option=document.querySelector('#motion-quality');
          const canvas=document.querySelector('#walk'), gl=canvas.getContext('webgl2');
          if(!gl || option.checked || option.disabled || !option.getClientRects().length)
            throw Error('expected default motion control on live WebGL2 canvas');
          if(${quality==='motion'})option.click();
          if(option.checked!==${quality==='motion'})throw Error('motion option did not change');
          const full=[gl.drawingBufferWidth,gl.drawingBufferHeight];
          const context=()=>({attributes:gl.getContextAttributes(),samples:gl.getParameter(gl.SAMPLES),
            defaultBuffer:gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)===null});
          const initial=context();
          let lost=false;
          canvas.addEventListener('webglcontextlost',()=>{lost=true;},{once:true});
          globalThis.doorContext=()=>({initial,final:context(),lost,setting:new URLSearchParams(location.search).get('walk-aa')});
          globalThis.doorMotionBuffer=()=>({enabled:option.checked,full,
            width:gl.drawingBufferWidth,height:gl.drawingBufferHeight});
          if(!['sync','opaque'].includes(new URLSearchParams(location.search).get('walk-present')))return;
          // Read the next completed scene once, before timing or timeline marks begin.
          return new Promise((resolve,reject)=>{
            const timeout=setTimeout(()=>reject(Error('missing opacity draw')),5000);
            globalThis.doorReadOpacity=source=>{
              delete globalThis.doorReadOpacity;
              clearTimeout(timeout);
              try{
                if(source!==gl || globalThis.doorNetworkRecording || gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)!==null)
                  throw Error('unexpected opacity buffer');
                const width=gl.drawingBufferWidth,height=gl.drawingBufferHeight;
                const pixels=new Uint8Array(width*height*4);
                gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
                if(gl.getError()!==gl.NO_ERROR)throw Error('opacity read failed');
                let translucent=0;
                for(let i=3;i<pixels.length;i+=4)if(pixels[i]!==255)translucent++;
                globalThis.doorOpacity={width,height,translucent,at:performance.timeOrigin+performance.now()};
                resolve();
              }catch(error){reject(error);}
            };
          });
        })()`);
      }else{
        assert(activeWorker,'missing active walking worker');
        workerLine=source.split('\n').findIndex(s=>s.includes('prediction.step(input)'));
        assert(workerLine>=0,'ordinary prediction.step site missing');
        await setupWorker(activeWorker,false);
      }
      armed=true;
      await clock(undefined,'page:arm');
      if(error)throw error;
      return {mode,source_sha256:sourceHash,source:site,quality};
    },
    async begin() {
      assert(armed && !recording,'arm before one continuous recording');
      if(mode==='page'){
        const {identifier}=await call('Page.addScriptToEvaluateOnNewDocument',{source:
          'if(location.pathname==="/route.html"){globalThis.doorNetworkRecording=true;void '+installPage+';}'});
        restoreScript=identifier;
      }
      if(timeline) {
        await timeline.start(call);
        await evaluate('globalThis.doorTimelineMarks=[]');
      }
      if(pageWork)await evaluate('('+observePageWork.toString()+')()');
      if(stride)await evaluate('('+installDrawStride.toString()+')('+JSON.stringify(trigger)+')');
      recording=true;
      await live(mode==='worker'?activeWorker:undefined,true);
    },
    async end() {
      recording=false;
      let projectionTimers;
      if(projection)projectionTimers=await evaluate(`(()=>{
        globalThis.doorNetworkRecording=false;
        try{return globalThis.doorProjectionProbe.stop();}
        finally{delete globalThis.doorProjectionProbe;}
      })()`);
      else if(mode==='page'||activeWorker)await live(mode==='worker'?activeWorker:undefined,false);
      const skipped=stride?await evaluate('globalThis.doorStride.stop()'):undefined;
      const target=mode==='worker'?activeWorker:undefined;
      if(mode==='page'||target)await evaluate('if(globalThis.doorWireCapture)doorWireCapture.active=false',target);
      // Give the final recorded submissions time to reach presentation feedback.
      if(timeline && frames)await sleep(600);
      const timing=timeline?{events:await timeline.end(call),marks:await evaluate('globalThis.doorTimelineMarks')}:undefined;
      await clock(undefined,'page:end');
      if(mode==='worker' && activeWorker)await clock(activeWorker,'worker:end');
      if(restoreScript)await call('Page.removeScriptToEvaluateOnNewDocument',{identifier:restoreScript});
      await arming;
      if(error)throw error;
      assert(realms.length && steps.length && acks.length,'missing real steps/acknowledgements');
      assert([...steps,...acks].every(r=>r.session!==null),'unbound prediction session');
      const datagrams=mode==='page'?await evaluate(`(()=>{
        const wire=globalThis.doorWireCapture;
        if(wire?.readError)throw Error(wire.readError);
        return {animationMode:new URLSearchParams(location.search).get('walker-animation'),
          poseMode:new URLSearchParams(location.search).get('walker-poses'),
          webgl:globalThis.doorContext?.(),openingPaths:globalThis.doorOpeningPaths,pathIdle:globalThis.doorPathIdle,noticeTasks:globalThis.doorNoticeTasks,pathMode:new URLSearchParams(location.search).get("walk-path"),
          heldFrames:globalThis.doorHeldFrames,privateOpenings:globalThis.doorPrivateOpenings,datagramReads:wire?.datagramReads,datagramWrites:wire?.datagramWrites,walkFrames:globalThis.doorWalkFrames,
          motionScale:new URLSearchParams(location.search).get("walk-motion-scale"),
          motionHold:new URLSearchParams(location.search).get("walk-motion-hold"),
          previewSetting:new URLSearchParams(location.search).get("walk-preview-ms"),
          frozenSetting:new URLSearchParams(location.search).get("walk-frozen-ms"),
          presentationMode:new URLSearchParams(location.search).get("walk-present"),opacity:globalThis.doorOpacity,
          replayMode:new URLSearchParams(location.search).get("walk-replay"),
          reuseClosed:new URLSearchParams(location.search).get("walk-reuse-closed")==="1",
          idleSetting:new URLSearchParams(location.search).get("walk-idle-draw"),idleFrames:globalThis.doorIdleFrames,walkCredits:globalThis.doorWalkCredits,walkDisplays:globalThis.doorWalkDisplays};
      })()`):undefined;
      if(stride) {
        const n=datagrams.walkFrames.length;
        const stamps=trigger?skipped.skipped:skipped;
        const promoted=trigger==='promote'?new Set(skipped.events.filter(e=>e.opportunity!=null).map(e=>e.index)):new Set();
        const gaps=n-1-2*promoted.size+Number(promoted.has(n-1));
        assert(n>1 && (stamps.length===gaps || stamps.length===gaps+1));
        datagrams.skippedDraws=stamps;
        if(trigger)datagrams.drawTrigger={mode:skipped.mode,events:skipped.events};
      }
      if(projection)datagrams.projectionTimers=projectionTimers;
      if(timing)datagrams.timeline=timing;
      if(pageWork)datagrams.pageWork=await evaluate('globalThis.doorPageWork()');
      return {...datagrams,mode,source_sha256:sourceHash,steps,acks,states,replays,realms,clocks,lifecycle,walkWrites,sendCalls};
    }
  };
}
