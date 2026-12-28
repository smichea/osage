// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import './client.js';
import {joinVisit} from './shared.js';
import {installGate} from './threshold-gate.js';

async function run() {
  const json=async name=>(await fetch('/'+name)).json();
  const [{worker,transport,replace,follow,transfer,queued,closePending,reopenPending,reopen,coalesce,pause,reclose,overlap,credentials,gateway,operatorGateway},spec,room]=await Promise.all([json('config'),json('door'),json('doorAcoustics')]);
  const [x,,z]=room.rooms[0].origin_m,yaw=spec.frame_yaw_deg*Math.PI/180;
  const station=p=>p && (p.x-x)*Math.sin(yaw)+(p.z-z)*Math.cos(yaw);
  if(!worker) installGate(true);
  const channel=new BroadcastChannel('threshold');
  const mayReplace=replace || follow;
  const grants=[],tokens=new Map(),transportEvents=[];
  let actor,fresh;
  let offers,full=false,activation,firstAck,pose,remote,shown,revision,operator;
  const draws=[],changes=[],waiting=[];
  let ignoredKey=false;
  window.thresholdWaiting=camera=>{
    if(!follow || grants.length!==2) return;
    waiting.push({at:performance.now(),eye:camera.matrixWorld.elements.slice(12,15)});
    if(waiting.length===1) {
      const key=new KeyboardEvent('keydown',{code:'KeyW',cancelable:true});
      ignoredKey=document.querySelector('#walk').dispatchEvent(key);
    }
  };
  const attempts=new Map();
  channel.onmessage=({data})=>{
    if(data.transportEvent) {
      // A replacement Worker starts with a new global scope. Number on the
      // observing page so late callbacks still refer to the old connection.
      const {attempt,...event}=data.transportEvent;
      if(event.event==='created' && !attempts.has(attempt)) attempts.set(attempt,attempts.size+1);
      transportEvents.push({...event,attempt:attempts.get(attempt)});
    }
    else if(data.fresh) fresh=data.fresh;
    else if(data.offers) {offers=data.offers;full=true;}
    else if(data.repeats) offers.repeats=data.repeats;
    else if(data==='full') full=true;
    else activation=data.activation;
  };
  let suspended;
  window.thresholdPaused=(door,latest)=>{
    if(!pause || suspended?.ms!==undefined) return false;
    if(!suspended) {
      if(door?.revision!==3n) return false;
      if(reclose && overlap && station(shown)>.30) return false;
      // Let the page consume an old stationary pose first. Pause only
      // when the Worker has actually offered movement into the opening.
      if(reclose && worker && (!latest?.swept || station(latest.display)>=station(shown)-.001)) return false;
    }
    const now=performance.now();
    suspended??={at:now,applied:Number(pose.applied),from:station(shown),offered:station(latest?.display)};
    if(reclose && door?.revision!==4n) return true;
    if(now-suspended.at<650) return true;
    if(suspended.ms===undefined) {
      suspended.ms=now-suspended.at;
      suspended.steps=Number(pose.applied)-suspended.applied;
    }
    return false;
  };
  let closeDelivery,firstAckAt;
  window.thresholdDoor=door=>{
    if(door?.revision===2n) closeDelivery??={at:performance.now(),applied:Number(pose?.applied),shown:station(shown)};
  };
  window.thresholdPose=(id,next,grant)=>{
    if(operatorGateway && id!==actor) {
      if(grant && !tokens.has(grant)) tokens.set(grant,tokens.size+1);
      actor=id;
      const at=performance.now(),unixMs=performance.timeOrigin+at;
      grants.push({unixMs,clockErrorMs:Date.now()-unixMs,actor:id===undefined?null:String(id),grant:tokens.get(grant)??0,at,
        applied:Number(next?.applied),feet:next && [next.x,next.y,next.z]});
    }
    if(id===undefined) return;
    pose=next;
    if(next.applied>0n && firstAck===undefined) {
      firstAckAt=performance.now();
      if(operatorGateway && !replace && grants.length===1) channel.postMessage({snapshot:true});
      firstAck=Number(next.applied);
    }
  };
  window.thresholdDraw=(feet,camera,renderer,door,leaf)=>{
    if(!pose || (!door && !mayReplace)) return;
    shown={...feet};
    revision=Number(door?.revision??-1n);
    const [ex,ey,ez]=camera.matrixWorld.elements.slice(12,15);
    draws.push({...(transfer && {owner:door?.ownerRegion,epoch:door?.ownerEpoch?.toString()}),...(mayReplace && {actor:String(actor),feet:[feet.x,feet.y,feet.z]}),revision,at:performance.now(),applied:Number(pose.applied),shown:station(feet),
      eye:station({x:ex,z:ez}),error:Math.hypot(ex-feet.x,ey-feet.y-1.65,ez-feet.z),
      angle:leaf.visible?leaf.rotation.y*180/Math.PI:null,calls:renderer.info.render.calls});
  };
  const form=document.querySelector('#join-visit');
  async function wait(name,done) {
    const start=performance.now();
    for(;;) {
      if(!mayReplace && grants.length>1) {
        const revoked={name,worker,grants,transportEvents};
        throw Object.assign(Error('retained walk grant revoked'),{revoked});
      }
      if(done()) return;
      if(performance.now()-start>(mayReplace?40000:20000)) throw Error(JSON.stringify({name,full,revision,activation,grants,fresh,
        last:draws.at(-1),status:document.querySelector('#status').textContent}));
      await new Promise(requestAnimationFrame);
    }
  }
  async function toggle(n,ready=()=>revision===n) {
    const submitted={applied:Number(pose.applied),shown:station(shown)};
    operator.submit();
    await wait('revision '+n,()=>ready() && !remote.pending && [remote.state,remote.confirmation].every(s=>
      s?.revision===BigInt(n) && s.open===(n%2===1)));
    changes.push({...(transfer && {entity:String(remote.confirmation.entity),
        owner:remote.confirmation.ownerRegion,epoch:remote.confirmation.ownerEpoch.toString()}),
      revision:n,submitted,applied:Number(pose.applied),shown:station(shown)});
  }
  await wait('form',()=>!form.hidden);
  document.querySelector('#credential').value=credentials[0];
  form.requestSubmit();
  await wait('arrival',()=>revision===0 && pose.applied===0n);
  const start=station(pose);
  operator=joinVisit(operatorGateway??gateway,transport,credentials[1],update=>{remote=update;});
  operator.ready();
  await wait('operator',()=>remote?.enabled);
  async function network(command) {
    const response=await fetch('/'+command,{method:'POST',headers:{'X-Threshold-Actor':String(actor)}});
    if(!response.ok) throw Error(command+' failed');
  }
  await toggle(1);
  if(operatorGateway) await network(queued?'hold':'cut');
  document.querySelector('#walk').dispatchEvent(new KeyboardEvent('keydown',{code:'KeyW'}));
  await wait('prediction',()=>full && station(shown)>.77);
  if(!replace) window.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyW'}));
  if(operatorGateway) {
    if(queued) await network('cut');
    await toggle(2,()=>true);
    if(transfer) await wait('door transfer',()=>remote.state?.ownerRegion==='bank' && remote.state.ownerEpoch===2n);
    if(reopenPending) await network('resume');
    if(reopen) await toggle(3,()=>true);
    await network('restore');
  }
  if(follow) await wait('grant or acknowledgement',()=>grants.length>1 || firstAck!==undefined);
  if(replace || (follow && grants.length>1)) {
    await wait('replacement',()=>fresh && grants.length>=3 && draws.at(-1).actor===fresh.actor && draws.at(-1).applied>=48);
    window.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyW'}));
    const atRest=station(pose);
    document.querySelector('#walk').dispatchEvent(new KeyboardEvent('keydown',{code:'KeyS'}));
    await wait('new movement',()=>atRest-station(pose)>(reopen ? .4 : .05));
    window.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyS'}));
    const advanced=atRest-station(pose);
    if(!reopen) await toggle(3);
    await toggle(4);
    const operatorTransport=remote.transport;
    operator.stop();
    return {worker,offers,fresh,grants,transportEvents,waiting,ignoredKey,start,changes,operatorTransport,draws,advanced};
  }
  if(operatorGateway) {
    await wait('replicated door',()=>revision===(reopenPending?3:2));
  } else {
    await toggle(2);
    channel.postMessage({coalesce});
  }
  await wait('contact',()=>draws.at(-1).applied>=48 && (reopenPending?Math.abs(station(shown)-station(pose))<.001:queued && !closePending?station(shown)>.77:station(shown)<.33));
  const contact=draws.at(-1),confirmed=station(pose),confirmedFeet=[pose.x,pose.y,pose.z];
  await wait('hold',()=>draws.at(-1).at-contact.at>=300);
  const holdMs=draws.at(-1).at-contact.at,held=station(shown);
  if(reclose) {
    await toggle(3,()=>Boolean(suspended));
    await toggle(4);
    const resumed=draws.find(d=>d.revision===4);
    await wait('closed again',()=>draws.at(-1).at-resumed.at>=300);
    await toggle(5);
  } else if(!reopenPending) await toggle(3);
  const opened=draws.find(d=>d.revision===(reclose?5:3));
  await wait('settle',()=>Math.hypot(shown.x-pose.x,shown.y-pose.y,shown.z-pose.z)<.001);
  const settleMs=draws.at(-1).at-opened.at,final=station(shown);
  await toggle(reclose?6:4);
  const nearest=Math.min(...draws.filter(d=>d.revision===2).map(d=>d.eye))-.30-spec.size[2]/2;
  if(operatorGateway) await wait('offer counts',()=>offers?.repeats);
  const operatorTransport=remote.transport;
  operator.stop();
  const peak=Math.max(...draws.flatMap((d,i)=>(d.revision===3 || d.revision===5)?[Math.abs(d.eye-draws[i-1].eye)]:[]));
  return {worker,coalesce,grants,transportEvents,operatorTransport,offers,confirmedFeet,closeDelivery,firstAckAt,suspended,peak,start,changes,firstAck,activation,confirmed,nearest,held,holdMs,settleMs,final,draws};
}
const result=await run().catch(error=>({error:String(error),stack:error.stack,revoked:error.revoked}));
await fetch('/result',{method:'POST',body:JSON.stringify(result)});
