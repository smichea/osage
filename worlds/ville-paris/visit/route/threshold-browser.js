// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {joinVisit} from './shared.js';
import {walkThread} from './walk-thread.js';
import {createWalker,stepTime} from './walker.js';
import {WalkPrediction} from './prediction.js';
import {installGate} from './threshold-gate.js';

async function run() {
  const json=async name=>(await fetch('/'+name)).json();
  const [path,mesh,spec,room,module,config]=await Promise.all([json('route'),json('contact'),json('door'),
    json('doorAcoustics'),WebAssembly.compileStreaming(fetch('/motion')),json('config')]);
  const {worker,gateway,credentials,coalesce}=config;
  if(!worker) installGate();
  const channel=new BroadcastChannel('threshold');
  let full=false,activation;
  channel.onmessage=({data})=>{
    if(data==='full') full=true;
    else activation=data.activation;
  };
  const scope=new AbortController(),thread=worker?walkThread(scope.signal):undefined;
  const doorShape={spec,module},options={initialRecovery:true,twoPackets:true};
  const walker=thread?undefined:await createWalker(path,mesh,doorShape);
  thread?.scene(path,mesh,options,doorShape);
  const centre=room.rooms[0].origin_m,yaw=spec.frame_yaw_deg*Math.PI/180;
  const station=p=>p && (p.x-centre[0])*Math.sin(yaw)+(p.z-centre[2])*Math.cos(yaw);
  const moving={forward:1,right:0,run:false,heading:yaw+Math.PI};
  let model,pose,shown,last,timer,operator,remote,local,firstAck;
  const visit=joinVisit(gateway,'websocket',credentials[0],update=>{
    if(update.doorAvailable!==undefined) walker?.doorPanel.announce(update.doorAvailable);
    walker?.doorPanel.observe(update.state,update.entity);
    local=update;
  },thread?.open);
  visit.onWalk((actor,next)=>{
    if(actor===undefined) return;
    pose=next;
    if(next.applied>0n) firstAck??=Number(next.applied);
    if(thread) thread.grant(actor);
    else if(!model) model=new WalkPrediction(walker,actor,next,options);
    else model.reconcile(next,visit.walkGrant);
  });
  async function wait(name,done,sample=()=>{}) {
    const start=performance.now();
    for(;;) {
      const now=await new Promise(requestAnimationFrame);
      shown=thread?.readDisplay()??model?.display(last===undefined?stepTime:(now-last)/1000);
      last=now;
      const elapsed=now-start;
      if(shown) sample(station(shown));
      if(done(elapsed)) return elapsed;
      if(elapsed>6000) throw Error(JSON.stringify({name,worker,full,shown:station(shown),pose:station(pose),
        applied:String(pose?.applied),local:local?.message,remote:remote?.message,revision:String(local?.state?.revision)}));
    }
  }
  const changes=[];
  async function toggle(n) {
    operator.submit();
    await wait('revision '+n,()=>[local.state,remote.state,remote.confirmation].every(s=>
      s?.revision===BigInt(n) && s.open===(n%2===1)) && !remote.pending);
    changes.push({revision:n,applied:Number(pose.applied),shown:station(shown)});
  }
  try {
    visit.ready();
    await wait('arrival',()=>shown && local?.state?.revision===0n && pose?.applied===0n);
    const start=station(pose);
    if(Math.abs(start+.34)>.001) throw Error('unexpected arrival '+start);
    operator=joinVisit(gateway,'websocket',credentials[1],update=>{remote=update;});
    operator.ready();
    await wait('operator',()=>remote?.enabled);
    await toggle(1);
    if(thread) {
      thread.input(moving);
      thread.enable(true);
    } else {
      timer=setInterval(()=>{
        if(!full) model.step(moving);
        model.send(visit);
      },stepTime*1000);
    }
    await wait('pending',()=>full && station(shown)>.6);
    thread?.input({...moving,forward:0});
    await toggle(2);
    channel.postMessage({coalesce});
    let nearest=Infinity;
    const sample=z=>{nearest=Math.min(nearest,z-.30-spec.size[2]/2);};
    await wait('contact',()=>pose.applied>=48n && station(shown)<.33,sample);
    clearInterval(timer);
    const confirmed=station(pose);
    const holdMs=await wait('hold',ms=>ms>=300,sample);
    const held=station(shown);
    await toggle(3);
    const settleMs=await wait('settle',()=>Math.hypot(shown.x-pose.x,shown.y-pose.y,shown.z-pose.z)<.001);
    const final=station(shown);
    await toggle(4);
    return {worker,coalesce,start,changes,firstAck,activation,confirmed,nearest,held,holdMs,settleMs,final};
  } finally {
    clearInterval(timer);
    operator?.stop();
    visit.stop();
    scope.abort();
    channel.close();
  }
}
const result=await run().catch(error=>({error:String(error),stack:error.stack}));
await fetch('/result',{method:'POST',body:JSON.stringify(result)});
