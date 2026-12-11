// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';

// Observe the sender independently of the page event loop, including while the page
// cannot handle its own JavaScript. The CDP binding records a copy and never handles
// input, audio samples or delivery of the original MessagePort command.
export function workerStrikes(breakpoint) {
  let call, failure;
  const events=[];
  async function attach({sessionId,targetInfo}) {
    try {
      if(targetInfo.type!=='worker')return;
      await call('Runtime.enable',{},sessionId);
      if(breakpoint){
        await call('Debugger.enable',{},sessionId);
        await call('Debugger.setBreakpointByUrl',breakpoint,sessionId);
      }
      await call('Runtime.addBinding',{name:'osageFootstepCapture'},sessionId);
      const result=await call('Runtime.evaluate',{expression:`(()=>{
        let previousPublishedPose;
        const send=self.postMessage;
        self.postMessage=function(message,...rest) {
          if(message?.type==='pose')previousPublishedPose={actor:String(message.data.actor),metres:message.data.travelled};
          return send.call(this,message,...rest);
        };
        const post=MessagePort.prototype.postMessage;
        MessagePort.prototype.postMessage=function(value,...rest) {
          if(Number.isFinite(value?.atUnixMs) && Number.isInteger(value?.id) && Number.isFinite(value?.speed)) osageFootstepCapture(JSON.stringify({
            origin:'worker', id:value.id,generation:value.generation,previousPublishedPose,
            actor:value.actor?.toString(),speed:value.speed,material:value.material,pose:self.osageFootstepPose,
            atUnixMs:value.atUnixMs ?? performance.timeOrigin+performance.now()
          }));
          return post.call(this,value,...rest);
        };
      })()`},sessionId);
      assert(!result.exceptionDetails);
    } catch(error) {failure=error;}
    finally {await call('Runtime.runIfWaitingForDebugger',{},sessionId);}
  }
  return {
    event(method,data) {
      if(method==='Target.attachedToTarget')void attach(data);
      if(method==='Runtime.bindingCalled'&&data.name==='osageFootstepCapture')events.push(JSON.parse(data.payload));
    },
    async start(tab) {
      call=tab.call;
      await call('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:true,flatten:true});
    },
    take(){if(failure)throw failure;return events.splice(0);}
  };
}

export function distribution(numbers) {
  if(!numbers.length)return null;
  const sorted=[...numbers].sort((a,b)=>a-b);
  return {n:sorted.length,min:sorted[0],p50:sorted[Math.ceil(sorted.length*.5)-1],
    p95:sorted[Math.ceil(sorted.length*.95)-1],max:sorted.at(-1)};
}

export function timing(event,received,command,onset,origin,rate) {
  const sampleTime=onset.frame/rate;
  // Choose the callback-side clock sample closest to the onset. Chromium's
  // getOutputTimestamp maps that graph position to the software output timeline.
  const anchor=command ?? received;
  if(command)onset.eventToPortMs=command.now-event.atUnixMs;
  if(received.receivedFrame!==undefined)onset.queueToPcmMs=1000*(onset.frame-received.receivedFrame)/rate;
  onset.eventToPcmMs=(anchor.now-event.atUnixMs)+1000*(sampleTime-anchor.graphTime);
  if(anchor.output.contextTime>0&&anchor.output.performanceTime>0) {
    onset.eventToSoftwareOutputMs=origin+anchor.output.performanceTime
      +1000*(sampleTime-anchor.output.contextTime)-event.atUnixMs;
  }
}
