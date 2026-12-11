// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Test build only. Time physical work, actual sends and authority inside the
// worker even when the browser main thread cannot deliver messages to the UI.
import {Session,World} from '@osage/sdk';
import {createFileRegistry,fromBinary} from '@bufbuild/protobuf';
import {WalkPrediction} from './prediction.js';
import './walk-worker.js';

let origin=performance.timeOrigin, rows=[];
self.addEventListener('message',({data})=>{
  if(data.type==='trace') origin=data.data;
});
const now=()=>performance.timeOrigin-origin+performance.now();
const xyz=p=>[p.x,p.y,p.z];
const body=p=>[p.walker.position.x,p.walker.position.y-p.walker.foot,p.walker.position.z];
const step=WalkPrediction.prototype.step, reconcile=WalkPrediction.prototype.reconcile;
WalkPrediction.prototype.step=function(input) {
  const previous=this.applied+BigInt(this.pending.length);
  step.call(this,input);
  rows.push({kind:'physical',t:now(),n:Number(this.applied)+this.pending.length,ack:Number(this.applied),
    ...input,grounded:this.position.grounded,numbered:this.applied+BigInt(this.pending.length)>previous,p:body(this)});
};
WalkPrediction.prototype.reconcile=function(pose) {
  const from=body(this), previous=this.applied;
  reconcile.call(this,pose);
  if(previous!==this.applied) rows.push({kind:'replay',t:now(),n:Number(this.applied),remaining:this.pending.length,from,p:body(this)});
};
const packetSchema=new WeakMap();
const intent=Session.prototype.sendIntent;
Session.prototype.sendIntent=function(n,actor,type,value) {
  const wire=fromBinary(packetSchema.get(this),value);
  rows.push({kind:'send',t:now(),first:Number(wire.first),count:wire.steps.length,bytes:value.length,n:Number(n),actor:String(actor),transport:this.transport});
  return intent.call(this,n,actor,type,value);
};
const listen=Session.prototype.onMessage;
Session.prototype.onMessage=function(listener) {
  const w=new World(this.welcome), who=this.welcome.identity.perWorldId;
  const files=this.welcome.schemas.descriptors.file;
  const reg=createFileRegistry(files.find(f=>f.package==='paris.v1'),n=>files.find(f=>f.name===n));
  const schema=reg.getMessage('paris.v1.WalkPose');
  packetSchema.set(this,reg.getMessage('paris.v1.WalkSteps'));
  let actor;
  return listen.call(this,e=>{
    const events=w.apply(e);
    if(events.some(e=>e.kind!=='changed' || e.typeName==='osage.controller/1')) actor=w.controlledBy(who);
    if(e.message.case==='state' && actor!==undefined && events.some(ev=>ev.entity===actor && ev.typeName==='paris.walk_pose/1')){
      const p=w.get(actor,'paris.walk_pose/1',schema), state=e.message.value;
      rows.push({kind:'server',t:now(),server:Number(state.serverTimeUs)/1000-origin,tick:String(state.tick),actor:String(actor),n:Number(p.applied),p:xyz(p)});
    }
    listener(e);
  });
};
setInterval(()=>{
  if(rows.length) {self.postMessage({type:'walkTrace',data:rows});rows=[];}
},80);
