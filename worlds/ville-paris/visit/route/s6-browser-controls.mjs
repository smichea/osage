// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {setTimeout as pause} from 'node:timers/promises';

async function instrument() {
  const {Session,World,types,components}=await import('@osage/sdk');
  const {createFileRegistry}=await import('@bufbuild/protobuf');
  const p=window.scopeProbe={sessions:[],states:[],actions:[],trustedKeys:0,clicks:0,mesh:undefined};
  document.querySelector('#walk').addEventListener('keydown',e=>{if(e.isTrusted)p.trustedKeys++;},true);
  document.querySelector('#detach-bollard').addEventListener('click',e=>{if(e.isTrusted)p.clicks++;},true);
  p.worker={opens:0,welcomes:0,poses:0};
  const post=Worker.prototype.postMessage;
  Worker.prototype.postMessage=function(message){
    if(message?.type==='open'){
      p.worker.opens++;
      this.addEventListener('message',({data})=>{
        if(data?.type==='welcome')p.worker.welcomes++;
        if(data?.type==='pose')p.worker.poses++;
      });
    }
    return post.apply(this,arguments);
  };
  let registry;
  const deliver=Session.prototype.deliver,send=Session.prototype.send,apply=World.prototype.apply;
  Session.prototype.deliver=function(packet){
    const session=String(this.welcome.sessionId);
    if(!p.sessions.includes(session))p.sessions.push(session);
    p.identity=this.welcome.identity.perWorldId;
    const files=this.welcome.schemas.descriptors.file;
    registry??=createFileRegistry(files.find(f=>f.package==='paris.v1'),n=>files.find(f=>f.name===n));
    const m=packet.message;
    if(m.case==='actionResult')p.result={id:String(m.value.requestId),status:m.value.status};
    return deliver.apply(this,arguments);
  };
  Session.prototype.send=function(m){
    if(m.case==='actionRequest')p.actions.push({action:m.value.action,id:String(m.value.requestId),target:String(m.value.target)});
    return send.apply(this,arguments);
  };
  World.prototype.apply=function(packet){
    const events=apply.apply(this,arguments);
    if(!registry)return events;
    const actor=this.controlledBy(p.identity);
    if(actor!==undefined){
      p.actor=String(actor);
      const cp=this.get(actor,'paris.walk_pose/1',registry.getMessage('paris.v1.WalkPose'));
      const feet=cp??this.get(actor,types.transform,components.TransformSchema)?.translation;
      if(feet)p.pose={x:feet.x,y:feet.y,z:feet.z,applied:String(cp?.applied??0),tick:String(this.tick)};
    }
    for(const e of events){
      if(e.kind==='left' && String(e.entity)===p.object){
        p.states.push({kind:'left',pose:p.pose});continue;
      }
      if(e.kind!=='entered' && e.typeName!=='paris.bollard/1')continue;
      const b=this.get(e.entity,'paris.bollard/1',registry.getMessage('paris.v1.BollardState'));
      if(b){p.object=String(e.entity);p.states.push({kind:e.kind,id:p.object,revision:String(b.revision),
        detached:b.detached,model:Array.from(b.modelSha256,x=>x.toString(16).padStart(2,'0')).join(''),pose:p.pose});}
    }
    return events;
  };
  const dev=window.__THREE_DEVTOOLS__=new EventTarget();
  dev.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    const render=r.render;
    r.render=function(scene,camera) {
      const result=render.apply(this,arguments),root=scene.getObjectByName('grenelle-bollard');
      p.camera={yaw:camera.rotation.y,eye:camera.position.toArray(),aim:camera.quaternion.toArray()};
      if(root)p.mesh={visible:root.visible,revision:root.userData.revision,rotation:root.quaternion.toArray()};
      return result;
    };
  });
}

export async function click(tab,sel){
  const pos=await tab.evaluate('(()=>{const r=document.querySelector('+JSON.stringify(sel)+').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()');
  for(const type of ['mousePressed','mouseReleased'])await tab.call('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...pos});
}
export async function enter(tab,token,worker,site,gateway,condition,extra,transport='websocket',walkSend,observedRecovery=false){
  await tab.call('Page.enable');
  await tab.call('Emulation.setDeviceMetricsOverride',{width:480,height:360,deviceScaleFactor:1,mobile:false});
  const url=new URL('/route.html',site);
  url.search=new URLSearchParams({world:gateway,transport});
  if(observedRecovery)url.searchParams.set('walk-recovery','observed');
  if(walkSend)url.searchParams.set('walk-send',walkSend);
  if(!worker && transport==='webtransport' && process.env.OSAGE_DOOR_PRIVATE_OPENING==='1'
      && gateway===process.env.OSAGE_OPERATOR_GATEWAY && process.env.OSAGE_OPERATOR_QUALITY==='default'
      && process.env.OSAGE_OPERATOR_AA==='off')url.searchParams.set('operator-aa','off');
  if(!worker && transport==='webtransport' && process.env.OSAGE_DOOR_PRIVATE_OPENING==='1'
      && gateway!==process.env.OSAGE_OPERATOR_GATEWAY) {
    const draw=process.env.OSAGE_DOOR_PRIVATE_DRAW;
    if(draw==='frame' && process.env.OSAGE_DOOR_ANIMATION==='far-20hz-offscreen')
      url.searchParams.set('walker-animation','far-20hz-offscreen');
    if(draw==='frame' && process.env.OSAGE_DOOR_POSES==='shared')
      url.searchParams.set('walker-poses','shared');
    if(draw==='frame' && process.env.OSAGE_DOOR_AA==='off'){
      url.searchParams.set('walk-aa','off');
      const presentation=process.env.OSAGE_DOOR_PRESENT;
      if(['sync','desync','opaque'].includes(presentation))url.searchParams.set('walk-present',presentation);
    }
    if(draw==='frame' && ['prefix','idle','ack','posted','direct'].includes(process.env.OSAGE_DOOR_PATH))
      url.searchParams.set('walk-path',process.env.OSAGE_DOOR_PATH);
    if(draw==='frame' && process.env.OSAGE_DOOR_OPENING_SUFFIX==='1')url.searchParams.set('walk-suffix','opening');
    if(draw==='frame' && process.env.OSAGE_DOOR_MOTION_QUALITY==='motion' &&
       process.env.OSAGE_DOOR_RESTART_RESERVE==='2'){
      url.searchParams.set('walk-restart','2');
      if(process.env.OSAGE_DOOR_MOTION_SCALE==='50')url.searchParams.set('walk-motion-scale','50');
      const hold=process.env.OSAGE_DOOR_MOTION_HOLD;
      if(hold==='key' || hold==='ready')url.searchParams.set('walk-motion-hold',hold);
      if(process.env.OSAGE_DOOR_REUSE_CLOSED==='1'){
        url.searchParams.set('walk-reuse-closed','1');
        if(process.env.OSAGE_DOOR_REPLAY==='kinematic')url.searchParams.set('walk-replay','kinematic');
      }
      if(process.env.OSAGE_DOOR_APPROACH_RESERVE==='2')url.searchParams.set('walk-approach','2');
      const interval=process.env.OSAGE_DOOR_IDLE_DRAW;
      if(['50','100'].includes(interval))url.searchParams.set('walk-idle-draw',interval);
    }
    const hold=process.env.OSAGE_DOOR_HOLD_CLOSED;
    const clock=process.env.OSAGE_DOOR_POSE_CLOCK;
    if(draw==='frame' && ['prepared','prepared7'].includes(clock))url.searchParams.set('walk-pose-clock',clock);
    if(draw==='frame' && hold==='preview' && process.env.OSAGE_DOOR_PREVIEW_MS==='150')
      url.searchParams.set('walk-preview-ms','150');
    const frozen=process.env.OSAGE_DOOR_FROZEN_MS;
    if(draw==='frame' && hold==='preview' && ['33','60','120'].includes(frozen))
      url.searchParams.set('walk-frozen-ms',frozen);
    if(draw==='frame' && (hold==='1' || hold==='preview'))url.searchParams.set('walk-hold',hold==='1'?'closed':'preview');
    url.searchParams.set('walk-opening',draw==='frame'?'frame':draw==='1'?'correct':'observe');
  }
  if(!worker && transport==='webtransport' && ['1','chord','expiring','combined','panel','release','project'].includes(process.env.OSAGE_DOOR_PACED_CAMERA)
      && process.env.OSAGE_DOOR_NETWORK==='page' && gateway!==process.env.OSAGE_OPERATOR_GATEWAY)
    url.searchParams.set('walk-display',process.env.OSAGE_DOOR_PACED_CAMERA==='1'?'paced':process.env.OSAGE_DOOR_PACED_CAMERA);
  if(!worker && transport==='webtransport' && process.env.OSAGE_DOOR_READ_AHEAD==='1'
      && process.env.OSAGE_DOOR_NETWORK==='page' && gateway!==process.env.OSAGE_OPERATOR_GATEWAY)
    url.searchParams.set('walk-read','ahead');
  if(!worker && transport==='webtransport' && process.env.OSAGE_DOOR_DEFER_REPEATS==='1'
      && process.env.OSAGE_DOOR_NETWORK==='page' && gateway!==process.env.OSAGE_OPERATOR_GATEWAY) {
    url.searchParams.set('walk-pressure','defer');
    if(!walkSend && process.env.OSAGE_DOOR_PRIVATE_OPENING!=='1' &&
       process.env.OSAGE_DOOR_PACED_CAMERA==='project' && process.env.OSAGE_DOOR_REUSE_CLOSED==='1')
      url.searchParams.set('walk-reuse-closed','1');
    if(process.env.OSAGE_DOOR_SEND_ON_POSE==='1')url.searchParams.set('walk-send-on-pose','1');
    if(process.env.OSAGE_DOOR_RETRY_BLOCKED==='1')url.searchParams.set('walk-retry','250');
    if(process.env.OSAGE_DOOR_CLOCK)url.searchParams.set('walk-clock',process.env.OSAGE_DOOR_CLOCK);
    if(process.env.OSAGE_DOOR_IDLE_MODE==='confirmed')url.searchParams.set('confirmed-idle','1');
    if(process.env.OSAGE_DOOR_SINGLE_NEUTRAL==='1')url.searchParams.set('single-neutral','1');
    if(process.env.OSAGE_DOOR_RESUME_AT)url.searchParams.set('walk-resume',process.env.OSAGE_DOOR_RESUME_AT);
  }
  if(condition)url.searchParams.set('condition',condition);
  if(worker)url.searchParams.set('walk-worker','1');
  await tab.call('Page.navigate',{url:url.href});
  await tab.waitFor("document.querySelector('#join-visit')?.hidden===false");
  await tab.evaluate('('+instrument.toString()+')()');
  if(extra)await tab.evaluate('('+extra.toString()+')()');
  await tab.evaluate("document.querySelector('#credential').value="+JSON.stringify(token));
  await click(tab,'#join-visit button');
  await tab.waitFor("scopeProbe.pose && scopeProbe.mesh?.visible && scopeProbe.mesh.revision==='0'");
}

export async function keyboardWalk(actor,reached){
  let held=[];
  async function keys(next) {
    const key=k=>({key:k.toLowerCase(),code:'Key'+k,windowsVirtualKeyCode:k.charCodeAt(0)});
    for(const k of held.filter(k=>!next.includes(k)))await actor.call('Input.dispatchKeyEvent',{type:'keyUp',...key(k)});
    for(const k of next.filter(k=>!held.includes(k)))await actor.call('Input.dispatchKeyEvent',{type:'keyDown',...key(k)});
    held=next;
  }
  await actor.evaluate("document.querySelector('#walk').focus()");
  async function go(goal, timeoutMs=30000){
    const limit=Date.now()+timeoutMs;
    while(Date.now()<limit){
      const {p,yaw}=await actor.evaluate('({p:scopeProbe.pose,yaw:scopeProbe.camera.yaw})');
      const fx=-Math.sin(yaw),fz=-Math.cos(yaw);
      const dx=goal[0]-p.x,dz=goal[1]-p.z;
      if(Math.hypot(dx,dz)<.48){
        await keys([]);
        // The guide advances on a drawn pose. Let the departing input drain and observe
        // a render at this corner before starting the next leg from an SDK sample.
        const at=await actor.evaluate("({pose:scopeProbe.pose,camera:scopeProbe.camera,guide:document.querySelector('#courtyard-guidance')?.textContent})");
        if(Math.hypot(at.camera.eye[0]-goal[0],at.camera.eye[2]-goal[1])<.72){
          await reached({goal,...at});return;
        }
        await pause(100);continue;
      }
      const sector=Math.round(Math.atan2(-dx*fz+dz*fx,dx*fx+dz*fz)/(Math.PI/4));
      const next=[];
      if(Math.abs(sector)<=1)next.push('W');
      if(Math.abs(sector)>=3)next.push('S');
      if(sector>0 && sector<4)next.push('D');
      if(sector<0 && sector>-4)next.push('A');
      await keys(next);await pause(130);
    }
    throw Error('Travel stalled before '+JSON.stringify(goal)+' at '+JSON.stringify(await actor.evaluate('scopeProbe.pose')));
  }
  async function aim(lookAt,offset=0,absoluteHeading){
    await keys([]);
    // Turn the normal pointer-controlled camera toward the way back into the passage.
    await actor.evaluate("document.querySelector('#walk').scrollIntoView({block:'center'})");
    for(let i=0;i<15;i++){
      const {eye,yaw}=await actor.evaluate('scopeProbe.camera');
      const aim=absoluteHeading??(Math.atan2(eye[0]-lookAt[0],eye[2]-lookAt[1])+offset);
      // A shortest half-turn can choose opposite windings on consecutive
      // captures. An absolute trial targets the same pointer increment.
      const delta=absoluteHeading===undefined ? Math.atan2(Math.sin(yaw-aim),Math.cos(yaw-aim)) : yaw-aim;
      if(Math.abs(delta)<(absoluteHeading===undefined ? .03 : .002001))return;
      const dx=Math.max(-105,Math.min(105,Math.round(delta/.004)));
      const pos=await actor.evaluate("(()=>{const r=document.querySelector('#walk').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()");
      await actor.call('Input.dispatchMouseEvent',{type:'mouseMoved',...pos});
      await actor.call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...pos});
      await actor.call('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:pos.x+dx,y:pos.y});
      await actor.call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:pos.x+dx,y:pos.y});
      await pause(240);
    }
    if(absoluteHeading!==undefined)throw Error('Projected return heading did not settle');
  }
  async function turnAndWalk(targetMs){
    const pos=await actor.evaluate(`(()=>{
      const r=document.querySelector('#walk').getBoundingClientRect();
      doorNetwork.turn=[];
      return {x:r.x+r.width/2,y:r.y+r.height/2};
    })()`);
    const mouse=(type,data)=>actor.call('Input.dispatchMouseEvent',{type,...pos,...data});
    await mouse('mouseMoved',{});
    await mouse('mousePressed',{button:'left',buttons:1,clickCount:1});
    // Schedule both inputs from the same clock. A CDP acknowledgement can
    // arrive several frames after a gesture and must not set the deadline.
    const start=performance.now();
    const drag=mouse('mouseMoved',{button:'left',buttons:1,x:pos.x+50});
    const up=mouse('mouseReleased',{button:'left',clickCount:1,x:pos.x+50});
    let issuedMs;
    const press=async()=>{
      if(targetMs)await pause(Math.max(0,targetMs-(performance.now()-start)));
      issuedMs=performance.now()-start;
      await keys(['W']);
    };
    await Promise.all([drag,up,press()]);
    return {targetMs,issuedMs};
  }
  return {go,keys,aim,turnAndWalk};
}
