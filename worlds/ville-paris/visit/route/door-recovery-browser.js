// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {joinVisit} from './shared.js';
import {walkThread} from './walk-thread.js';
import {createWalker,stepTime} from './walker.js';
import {WalkPrediction} from './prediction.js';

const frame=()=>new Promise(requestAnimationFrame);
async function advance(phase) {
  const response=await fetch('/'+phase,{method:'POST'});
  if(!response.ok) throw Error(await response.text());
}

async function trial(scene,worker,sign) {
  const {path,mesh,doorShape,centre}=scene;
  const scope=new AbortController();
  const thread=worker ? walkThread(scope.signal) : undefined;
  const walker=worker ? undefined : await createWalker(path,mesh,doorShape);
  const options={twoPackets:true,initialRecovery:true};
  const yaw=doorShape.spec.frame_yaw_deg*Math.PI/180;
  const station=p=>sign*((p.x-centre[0])*Math.sin(yaw)+(p.z-centre[2])*Math.cos(yaw));
  const moving={forward:-sign,right:0,heading:yaw+Math.PI,run:false};
  const neutral={...moving,forward:0};
  let model,pose,revision,timer,shown,previous,steps=0;
  const phases=[];
  thread?.scene(path,mesh,options,doorShape);
  const visit=joinVisit('ws://127.0.0.1:'+location.hash.slice(1),'websocket',undefined,update=>{
    if(update.doorAvailable!==undefined) walker?.doorPanel.announce(update.doorAvailable);
    walker?.doorPanel.observe(update.state,update.entity);
    revision=Number(update.state?.revision??0n);
    if(phases.at(-1)!==revision) phases.push(revision);
  },thread?.open);
  visit.onWalk((actor,next)=>{
    if(actor===undefined) return;
    pose=next;
    if(thread) thread.grant(actor);
    else if(!model) model=new WalkPrediction(walker,actor,next,options);
    else model.reconcile(next,visit.walkGrant);
  });
  async function wait(name,condition,watch=()=>{}) {
    const start=performance.now();
    for(;;) {
      const now=await frame();
      shown=thread?.readDisplay()??model?.display(previous===undefined?stepTime:(now-previous)/1000);
      previous=now;
      const elapsed=now-start;
      if(shown) watch(station(shown));
      if(condition(elapsed)) return elapsed;
      if(elapsed>5000) throw Error(JSON.stringify({name,worker,sign,revision,applied:String(pose?.applied),shown,phases}));
    }
  }
  try {
    visit.ready();
    await visit.descriptor;
    await wait('grant',()=>shown && revision===1 && pose?.applied===10n);
    if(thread) {
      thread.input(moving);
      thread.enable(true);
    } else {
      timer=setInterval(()=>{
        if(steps++<48) {
          model.step(moving);
          model.send(visit);
        }
      },1000*stepTime);
    }
    await wait('reverse prediction',()=>station(shown)<-1.11);
    clearInterval(timer);
    thread?.input(neutral);
    const predicted=station(shown);
    await advance('close');
    await wait('closed',()=>revision===2);
    await advance('confirm');
    let nearest=Infinity;
    const sample=z=>{nearest=Math.min(nearest,-z-.30-doorShape.spec.size[2]/2);};
    await wait('contact',()=>pose.applied===58n && station(shown)>-.33,sample);
    const confirmed=station(pose);
    await advance('leave');
    await wait('out of scope',ms=>!revision && ms>=250,sample);
    const absent=station(shown);
    await advance('stale');
    await wait('obsolete opening',ms=>ms>=200,sample);
    await advance('return');
    await wait('restored',ms=>revision===2 && ms>=250,sample);
    const held=station(shown);
    await advance('open');
    await wait('open',()=>revision===3);
    const elapsed=await wait('settled',()=>Math.hypot(shown.x-pose.x,shown.y-pose.y,shown.z-pose.z)<.001);
    return {worker,sign,predicted,confirmed,nearest,absent,held,elapsed,final:station(shown),phases:[...phases]};
  } finally {
    clearInterval(timer);
    thread?.enable(false);
    visit.stop();
    await advance('done');
    scope.abort();
  }
}

try {
  const json=async name=>(await fetch('/'+name)).json();
  const [path,mesh,spec,room,module]=await Promise.all([json('route'),json('contact'),json('door'),
    json('doorAcoustics'),WebAssembly.compileStreaming(fetch('/motion'))]);
  const scene={path,mesh,doorShape:{module,spec},centre:room.rooms[0].origin_m};
  const rows=[];
  for(const worker of [false,true]) for(const sign of [-1,1]) rows.push(await trial(scene,worker,sign));
  await fetch('/result',{method:'POST',body:JSON.stringify(rows)});
} catch(error) {
  await fetch('/result',{method:'POST',body:JSON.stringify({error:String(error),stack:error.stack})});
}
