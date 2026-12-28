// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {WalkPrediction} from './prediction.js';
import {Session} from '@osage/sdk';
import {createFileRegistry,fromBinary} from '@bufbuild/protobuf';

// Only the first session walks. Drop its offers until the close reaches both
// replicas, then let the ordinary full-window repeats reach Paris. Coalesce
// volatile snapshots to expose one correction for the entire history.
export function installGate(waitForInput=false) {
  // Loading the scene may take seconds. Reserve the first history for the
  // approach, then leave all subsequent commands (including idle) intact.
  if(waitForInput) {
    const {step}=WalkPrediction.prototype;
    if(globalThis.thresholdReplace) {
      // The new connection must send ordinary idle commands immediately.
      const {onMessage}=Session.prototype;
      Session.prototype.onMessage=function(...args) {
        if(this.welcome.sessionId!==1n) WalkPrediction.prototype.step=step;
        Session.prototype.onMessage=onMessage;
        return onMessage.apply(this,args);
      };
    }
    WalkPrediction.prototype.step=function(input) {
      if(!input.forward && !input.right) return;
      // Feed the same distinct strides to prediction and the ordinary SDK encoder.
      const offsets=globalThis.thresholdOffsets;
      if(offsets) {
        const index=this.pending.length;
        if(index===offsets.length-1) WalkPrediction.prototype.step=step;
        return step.call(this,{...input,heading:Math.fround(input.heading+offsets[index])});
      }
      WalkPrediction.prototype.step=step;
      return step.call(this,input);
    };
  }
  const channel=new BroadcastChannel('threshold');
  if(globalThis.thresholdS5 && globalThis.WebTransport) {
    // Capture only the walker and only event names, never URLs or credentials.
    globalThis.WebTransport=class extends globalThis.WebTransport {
      constructor(url,options) {
        super(url,options);
        if(new URL(url).hostname!=='127.0.0.2') return;
        const attempt=crypto.randomUUID();
        const record=(event,detail)=>channel.postMessage({transportEvent:{
          attempt,event,detail,unixMs:performance.timeOrigin+performance.now(),
        }});
        record('created');
        this.ready.then(()=>record('ready'),error=>record('failed',error.name));
        this.closed.then(info=>record('closed',info.closeCode),error=>record('rejected',error.name));
        const close=this.close.bind(this);
        this.close=(...args)=>{record('client-close');return close(...args);};
      }
    };
  }
  const {sendIntent,deliver}=Session.prototype;
  const {recoverWalk}=WalkPrediction.prototype;
  let observed=false;
  WalkPrediction.prototype.recoverWalk=function(...args) {
    const active=recoverWalk.apply(this,args);
    if(active && !observed) {
      observed=true;
      channel.postMessage({activation:Number(this.applied)});
    }
    return active;
  };
  // S5 loses real packets in a disposable kernel network namespace.
  // Observe the two full offers without withholding any input or state.
  if(globalThis.thresholdS5) {
    let schema,prefix,full=false;
    const repeats=[];
    let fresh;
    channel.onmessage=({data})=>{
      if(!data.snapshot) return;
      Session.prototype.sendIntent=sendIntent;
      channel.postMessage({repeats});
    };
    Session.prototype.sendIntent=function(...args) {
      sendIntent.apply(this,args);
      const [end,actor,,bytes]=args;
      const replacement=globalThis.thresholdReplace && this.welcome.sessionId>2n;
      if(!replacement && (this.welcome.sessionId!==1n || (end!==24n && end!==48n))) return;
      if(!schema) {
        const {file}=this.welcome.schemas.descriptors;
        schema=createFileRegistry(file.find(f=>f.package==='paris.v1'),n=>file.find(f=>f.name===n))
          .getMessage('paris.v1.WalkSteps');
      }
      const packet=fromBinary(schema,bytes);
      if(replacement) {
        fresh??={actor:String(actor),session:String(this.welcome.sessionId),transport:this.transport,
          first:Number(packet.first),last:0,neutral:true};
        fresh.neutral&&=packet.steps.every(s=>!s.forward && !s.right && !s.run);
        fresh.last=Number(end);
        if(end>=48n) {
          channel.postMessage({fresh});
          Session.prototype.sendIntent=sendIntent;
        }
        return;
      }
      if(packet.steps.length!==24 || packet.first!==end-23n) return;
      repeats.push([performance.timeOrigin+performance.now(),Number(end)]);
      if(full) return;
      if(end===24n) prefix=packet.steps;
      else if(prefix) {
        channel.postMessage({offers:{transport:this.transport,actor:String(actor),steps:[...prefix,...packet.steps]}});
        full=true;
      }
    };
    return;
  }
  let released=false,actor,schema,type;
  channel.onmessage=({data})=>{
    if(!data.coalesce) actor=undefined;
    released=true;
  };
  Session.prototype.sendIntent=function(...args) {
    if(this.welcome.sessionId===1n && !released) {
      actor=args[1];
      if(args[0]===48n) channel.postMessage('full');
      return;
    }
    sendIntent.apply(this,args);
  };
  Session.prototype.deliver=function(packet,...rest) {
    if(actor && this.welcome.sessionId===1n && packet.message.case==='state') {
      if(!schema) {
        const {types,descriptors:{file}}=this.welcome.schemas;
        type=types.find(t=>t.name==='paris.walk_pose/1').id;
        schema=createFileRegistry(file.find(f=>f.package==='paris.v1'),n=>file.find(f=>f.name===n))
          .getMessage('paris.v1.WalkPose');
      }
      const row=packet.message.value.values.find(v=>v.entity===actor && v.component?.type===type);
      if(!row || fromBinary(schema,row.component.value).applied<48n) return;
      actor=undefined;
    }
    deliver.call(this,packet,...rest);
  };
}
