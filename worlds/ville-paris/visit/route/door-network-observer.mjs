// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {watchTransportWrites} from './door-network-writes.mjs';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';

// Injected by CDP. Keep this self-contained so both JS realms run the identical
// observer. Only instrument the test tab; never feed measured values to physics.
export function watchDoorPrediction(prototype, sessionId) {
  if (globalThis.doorNetworkInstalled) return;
  globalThis.doorNetworkInstalled=true;
  const realm=globalThis.doorNetworkRealm=crypto.randomUUID(), stamp=()=>performance.timeOrigin+performance.now();
  const xyz=p=>[p.x,p.y,p.z], ids=new WeakMap(), watched=new WeakMap(), sampled=new WeakSet();
  let generation=0;
  const emit=(kind,data)=>globalThis.osageDoorNetwork(JSON.stringify({kind,realm,...data}));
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
    const call={...identity(this),cycle:++cycle,applied:String(this.applied),pending:this.pending.length,
      ...(this.lastPose?.admittedThrough!=null && {admittedThrough:String(this.lastPose.admittedThrough)})};
    const atUnixMs=stamp();
    globalThis.doorPredictionSend={...call,packetIndex:0};
    try{return send.apply(this,args);}finally{
      globalThis.doorPredictionSend=prior;
      // An independent record also exists for a call that offered no buffer.
      emit('sendCall',{...call,atUnixMs,doneUnixMs:stamp()});
    }
  };
  const step=prototype.step, reconcile=prototype.reconcile, move=prototype.move;
  // A reconciliation can replay several still-pending steps. Copy the panel
  // argument the production call actually supplies, including older revisions.
  const replaying=new WeakMap();
  prototype.move=function(input,panelPose) {
    const batch=replaying.get(this);
    if(!batch)return move.call(this,input,panelPose);
    const before=xyz(this.position), atUnixMs=stamp();
    const result=move.call(this,input,panelPose);
    const seq=this.applied+BigInt(batch.rows.length+1);
    batch.rows.push({seq:String(seq),atUnixMs,before,after:xyz(this.position),...pose(panelPose)});
    return result;
  };
  prototype.step=function(input) {
    attach(this);
    if (!globalThis.doorNetworkRecording) return step.call(this,input);
    const n=this.pending.length, before=xyz(this.position), atUnixMs=stamp();
    const result=step.call(this,input);
    if(this.pending.length>n) {
      emit('step',{...identity(this),atUnixMs,doneUnixMs:stamp(),seq:String(this.applied+BigInt(n+1)),before,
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
    // The panel reported here is from this predictor's replica at reconciliation.
    emit('ack',{...identity(this),atUnixMs,doneUnixMs:stamp(),accepted,previousApplied:String(previousApplied),
      seq:String(authority.applied),...(authority.admittedThrough!=null && {admittedThrough:String(authority.admittedThrough)}),
      feet:xyz(authority),before,after:xyz(this.position),headSeq:String(head),
      ...pose(this.walker.doorPanel?.pose),replayed:batch.rows});
    return result;
  };
  emit('realm',{atUnixMs:stamp(),originUnixMs:performance.timeOrigin});
}

const now=()=>performance.timeOrigin+performance.now();
const binding='osageDoorNetwork';
const workerFile='/route/walk-worker.bundle.js';
const pageSession="()=>globalThis.scopeProbe?.sessions.at(-1)";
const workerSession="()=>session?.welcome?.sessionId";
const sha=source=>createHash('sha256').update(source).digest('hex');

export function createNetworkObserver(mode) {
  assert(['page','worker'].includes(mode));
  let call,tab,activeWorker,workerLine,armed=false,recording=false,error,arming;
  const steps=[],acks=[],states=[],replays=[],realms=[],clocks=[],lifecycle=[];
  const walkWrites=[],sendCalls=[],wireInstall='('+watchTransportWrites.toString()+')()';
  let sourceHash,restoreScript;
  const installPage='(async()=>('+watchDoorPrediction.toString()+')((await import("/route/prediction.js")).WalkPrediction.prototype,'+pageSession+'))()';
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
      }else{
        assert(activeWorker,'missing active walking worker');
        workerLine=source.split('\n').findIndex(s=>s.includes('prediction.step(input)'));
        assert(workerLine>=0,'ordinary prediction.step site missing');
        await setupWorker(activeWorker,false);
      }
      armed=true;
      await clock(undefined,'page:arm');
      if(error)throw error;
      return {mode,source_sha256:sourceHash,source:site};
    },
    async begin() {
      assert(armed && !recording,'arm before one continuous recording');
      if(mode==='page'){
        const {identifier}=await call('Page.addScriptToEvaluateOnNewDocument',{source:
          'if(location.pathname==="/route.html"){globalThis.doorNetworkRecording=true;void '+installPage+';}'});
        restoreScript=identifier;
      }
      recording=true;
      await live(mode==='worker'?activeWorker:undefined,true);
    },
    async end() {
      recording=false;
      if(mode==='page'||activeWorker)await live(mode==='worker'?activeWorker:undefined,false);
      const target=mode==='worker'?activeWorker:undefined;
      if(mode==='page'||target)await evaluate('if(globalThis.doorWireCapture)doorWireCapture.active=false',target);
      await clock(undefined,'page:end');
      if(mode==='worker' && activeWorker)await clock(activeWorker,'worker:end');
      if(restoreScript)await call('Page.removeScriptToEvaluateOnNewDocument',{identifier:restoreScript});
      await arming;
      if(error)throw error;
      assert(realms.length && steps.length && acks.length,'missing real steps/acknowledgements');
      assert([...steps,...acks].every(r=>r.session!==null),'unbound prediction session');
      return {mode,source_sha256:sourceHash,steps,acks,states,replays,realms,clocks,lifecycle,walkWrites,sendCalls};
    }
  };
}
