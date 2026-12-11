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
export async function enter(tab,token,worker,site,gateway,condition,extra,transport='websocket',walkSend){
  await tab.call('Page.enable');
  await tab.call('Emulation.setDeviceMetricsOverride',{width:480,height:360,deviceScaleFactor:1,mobile:false});
  const url=new URL('/route.html',site);
  url.search=new URLSearchParams({world:gateway,transport});
  if(walkSend)url.searchParams.set('walk-send',walkSend);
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
  async function aim(lookAt){
    await keys([]);
    // Turn the normal pointer-controlled camera toward the way back into the passage.
    await actor.evaluate("document.querySelector('#walk').scrollIntoView({block:'center'})");
    for(let i=0;i<15;i++){
      const {eye,yaw}=await actor.evaluate('scopeProbe.camera');
      const aim=Math.atan2(eye[0]-lookAt[0],eye[2]-lookAt[1]);
      const delta=Math.atan2(Math.sin(yaw-aim),Math.cos(yaw-aim));
      if(Math.abs(delta)<.03)break;
      const dx=Math.max(-105,Math.min(105,Math.round(delta/.004)));
      const pos=await actor.evaluate("(()=>{const r=document.querySelector('#walk').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()");
      await actor.call('Input.dispatchMouseEvent',{type:'mouseMoved',...pos});
      await actor.call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...pos});
      await actor.call('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:pos.x+dx,y:pos.y});
      await actor.call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:pos.x+dx,y:pos.y});
      await pause(240);
    }
  }
  return {go,keys,aim};
}
