// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

function observePrediction(prototype) {
  if(globalThis.doorContactTrace)return;
  const trace=globalThis.doorContactTrace={recording:false,steps:[],acks:[]};
  const step=prototype.step,reconcile=prototype.reconcile;
  const xyz=p=>[p.x,p.y,p.z];
  prototype.step=function(input){
    const length=this.pending.length,old=xyz(this.position);
    const result=step.call(this,input);
    if(trace.recording && this.pending.length>length){
      if(trace.steps.length>=4096)throw Error('door step capture overflow');
      trace.steps.push({seq:String(this.applied+BigInt(this.pending.length)),before:old,after:xyz(this.position),
        forward:input.forward,right:input.right,heading:input.heading});
    }
    return result;
  };
  prototype.reconcile=function(pose){
    if(trace.recording&&pose.applied>this.applied){
      if(trace.acks.length>=4096)throw Error('door acknowledgement capture overflow');
      trace.acks.push({seq:String(pose.applied),feet:xyz(pose)});
    }
    return reconcile.call(this,pose);
  };
}

export function doorContactObserver(mode){
  let call,session,workerEvaluate;
  const parsed=new Map();
  const sha=b=>createHash('sha256').update(b).digest('hex');
  return {
    event(method,p){
      if(method==='Debugger.scriptParsed' && p.url)parsed.set(new URL(p.url,'http://localhost').pathname,p.scriptId);
      if(method==='Target.attachedToTarget' && p.targetInfo.type==='worker')session=p.sessionId;
    },
    async start(tab){
      call=tab.call;
      if(mode==='worker')await call('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:false,flatten:true});
    },
    async arm(tab){
      if(mode==='page'){
        await tab.evaluate('(async()=>('+observePrediction.toString()+')((await import("/route/prediction.js")).WalkPrediction.prototype))()');
        await call('Debugger.enable');
        const scriptId=parsed.get('/route/prediction.js');assert(scriptId);
        const {scriptSource}=await call('Debugger.getScriptSource',{scriptId});
        await call('Debugger.disable');
        return {mode,predictor_sha256:sha(Buffer.from(scriptSource))};
      }
      assert(session,'missing movement worker');
      const run=async expression=>{
        const result=await call('Runtime.evaluate',{expression,returnByValue:true},session);
        if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text);
        return result.result.value;
      };
      await call('Debugger.enable',{},session);
      const scriptId=parsed.get('/route/walk-worker.bundle.js');assert(scriptId);
      const {scriptSource:bundle}=await call('Debugger.getScriptSource',{scriptId},session);
      const line=bundle.split('\n').findIndex(s=>s.includes('prediction.step(input)'));
      assert(line>=0,'unable to locate the real worker step');
      await run('globalThis.doorObservePrediction='+observePrediction.toString());
      const {breakpointId}=await call('Debugger.setBreakpointByUrl',{lineNumber:line,urlRegex:'/route/walk-worker\\.bundle\\.js$',
        condition:'(globalThis.doorObservePrediction(Object.getPrototypeOf(prediction)),false)'},session);
      const stop=Date.now()+6000;
      while(!(await run('!!globalThis.doorContactTrace'))&&Date.now()<stop)
        await new Promise(ok=>setTimeout(ok,50));
      assert(await run('!!globalThis.doorContactTrace'),'worker predictor did not take a substep');
      await call('Debugger.removeBreakpoint',{breakpointId},session);
      await call('Debugger.disable',{},session);
      workerEvaluate=run;
      return {mode,worker_sha256:sha(Buffer.from(bundle))};
    },
    async waitForIdle(tab){
      // Release can precede the regional acknowledgement of several older walking
      // inputs. Require the region to consume four new zero-input steps in sequence.
      await this.begin(tab);
      const expression=`(()=>{
        let first;
        for(const step of doorContactTrace.steps){
          if(step.forward||step.right)first=undefined;
          else first??=BigInt(step.seq);
        }
        const last=doorContactTrace.acks.at(-1);
        return first!==undefined&&last!==undefined&&BigInt(last.seq)>=first+3n;
      })()`;
      const until=Date.now()+8000;
      while(Date.now()<until){
        if(await(mode==='worker'?workerEvaluate(expression):tab.evaluate(expression)))
          return this.end(tab);
        await new Promise(ok=>setTimeout(ok,35));
      }
      throw Error('region did not acknowledge the released movement keys');
    },
    async begin(tab){
      const expression='Object.assign(doorContactTrace,{recording:true,steps:[],acks:[]}),true';
      await (mode==='worker'?workerEvaluate(expression):tab.evaluate(expression));
    },
    async end(tab){
      const expression='(doorContactTrace.recording=false,{steps:doorContactTrace.steps,acks:doorContactTrace.acks})';
      return mode==='worker'?workerEvaluate(expression):tab.evaluate(expression);
    }
  };
}
