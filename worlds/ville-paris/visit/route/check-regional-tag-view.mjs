// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Inspect the real route's completed WebGL renders and drive its normal UI.
// The second client may move the remote participant; it never submits a tag.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {addFrameObserver,installRenderWindow,measureFrames} from './sport-frame-window.mjs';
import {createSdkRealm,installGpuProfile} from './sport-viewport-profile.mjs';
import {openTab} from './browser-tab.mjs';
import {installFormatProbe,verifyMixedPages} from './tag-page-format.mjs';
import {targetKey,walkTargetPage} from './tag-target-page.mjs';
import {crossBoundary} from './tag-view-boundary.mjs';
import {transferTarget} from './tag-view-handoff.mjs';
import {walkToWaypoint} from './tag-wire-walk.mjs';

const [debug,site,gatewayA,gatewayB,transport,waypointFile]=process.argv.slice(2);
const [credentialA,credentialB]=JSON.parse(process.env.OSAGE_TAG_CREDENTIALS);
const waypoint=JSON.parse(await readFile(waypointFile,'utf8'));
const tab=await openTab(debug);
const {evaluate,waitFor,call}=tab;
const invoke=(fn,...args)=>evaluate('('+fn.toString()+')('+args.map(x=>JSON.stringify(x)).join(',')+')');

async function inspectRoute() {
  const {Session}=await import('@osage/sdk');
  const {createFileRegistry,fromBinary}=await import('@bufbuild/protobuf');
  const THREE=await import('three');
  const a=window.court={attempts:[]};
  for(const [selector,event] of [['#tag-action','click'],['#walk','keydown']]) {
    document.querySelector(selector).addEventListener(event,e=>{
      if(event==='click'||e.code==='Space')a.trusted=e.isTrusted;
    },true);
  }
  const send=Session.prototype.send, deliver=Session.prototype.deliver;
  Session.prototype.send=function(m) {
    if(m.case==='actionRequest' && m.value.action==='paris.tag/1'){
      if(!a.shooter) {a.shooter=this; this.closed().then(()=>{a.shooterClosed=true;});}
      const files=this.welcome.schemas.descriptors.file;
      const schemas=createFileRegistry(files.find(f=>f.package==='paris.v1'),n=>files.find(f=>f.name===n));
      const args=fromBinary(schemas.getMessage('paris.v1.TagAttempt'),m.value.arguments);
      a.resultSchema=schemas.getMessage('paris.v1.TagResult');
      a.attempts.push({request:String(m.value.requestId),view:String(args.viewTick),actor:String(m.value.target),session:String(this.welcome.sessionId),
        origin:[args.origin.x,args.origin.y,args.origin.z],direction:[args.direction.x,args.direction.y,args.direction.z],
        sameSocket:this===a.shooter,transport:this.transport,submitted:performance.now(),trusted:a.trusted,frame:a.frame});
    }
    return send.call(this,m);
  };
  Session.prototype.deliver=function(e) {
    const m=e.message;
    if(m.case==='actionResult') {
      const shot=a.attempts.findLast(s=>s.request===String(m.value.requestId));
      if(shot) {
        const r=m.value.status===1 && fromBinary(a.resultSchema,m.value.result);
        shot.answer={status:m.value.status,reason:m.value.reason,time:performance.now(),revision:r&&String(r.revision)};
      }
    }
    return deliver.apply(this,arguments);
  };
  const dev=window.__THREE_DEVTOOLS__=new EventTarget();
  dev.addEventListener('observe',({detail:renderer})=>{
    if(!renderer.isWebGLRenderer)return;
    const render=renderer.render;
    renderer.render=function(scene,camera) {
      const group=scene.children.find(c=>c.name==='sporting-visit');
      const shapes=group?.children??[], drawn=new Set(), hooks=new Map();
      for(const mesh of shapes){
        const after=mesh.onAfterRender;
        hooks.set(mesh,after);
        mesh.onAfterRender=function(...args){ drawn.add(this); return after.apply(this,args); };
      }
      const result=render.call(this,scene,camera);
      for(const [mesh,after] of hooks)mesh.onAfterRender=after;
      a.camera=camera.position.toArray();
      const player=shapes.find(m=>m.name==='tag-player/'+a.target), gate=shapes.find(m=>m.name.startsWith('tag-gate/'));
      a.scene={tick:group?.userData.viewTick,shapes:shapes.map(m=>({name:m.name,tick:m.userData.viewTick,
        drawn:drawn.has(m),position:m.position.toArray(),ndc:m.position.clone().project(camera).toArray()})),
        camera:a.camera,angles:[camera.rotation.y,camera.rotation.x]};
      a.frame=undefined;
      if(!player||!gate||!drawn.has(player)||!drawn.has(gate)||!group.userData.viewTick){a.observeRender?.();return result;}
      const direction=camera.getWorldDirection(new THREE.Vector3());
      const ray=new THREE.Ray(camera.position,direction);
      const distance=mesh=>{
        const p=ray.intersectBox(new THREE.Box3().setFromObject(mesh),new THREE.Vector3());
        return p ? p.distanceTo(ray.origin) : Infinity;
      };
      const targetHit=distance(player), gateHit=distance(gate);
      const projected=player.position.clone().project(camera);
      if(Math.abs(projected.x)>1 || Math.abs(projected.y)>1 || Math.abs(projected.z)>1)return result;
      const delta=player.position.clone().sub(camera.position);
      a.frame={view:String(group.userData.viewTick),playerTick:String(player.userData.viewTick),gateTick:String(gate.userData.viewTick),
        player:player.name,gate:gate.name,distance:Math.hypot(delta.x,delta.z),feet:player.position.toArray(),
        rotation:player.quaternion.toArray(),gatePosition:gate.position.toArray(),origin:camera.position.toArray(),direction:direction.toArray(),
        pitch:camera.rotation.x,yaw:camera.rotation.y,
        aimPitch:Math.atan2(delta.y,Math.hypot(delta.x,delta.z)),aimYaw:Math.atan2(-delta.x,-delta.z),
        expected:gateHit<=100 && gateHit<=targetHit ? 2 : targetHit<=100 ? 1 : 3,at:performance.now()};
      a.observeRender?.(a.frame);
      if(a.firstTargetTick && !a.firstTargetFrame && Number(a.frame.view)>=a.firstTargetTick)a.firstTargetFrame=a.frame;
      return result;
    };
  });
}

async function secondPlayer(url,transport,credential) {
  const {connect,hello,withIdentity,types,v0,components,World}=await import('@osage/sdk');
  const {create,createFileRegistry,toBinary}=await import('@bufbuild/protobuf');
  const session=await connect(url,withIdentity(hello('regional-court-target','1',v0.Role.PLAYER,v0.Tier.T1_MINIMAL),credential),{transport});
  if(session.transport!==transport)throw Error('Unexpected target transport '+session.transport);
  const world=new World(session.welcome), files=session.welcome.schemas.descriptors.file;
  const registry=createFileRegistry(files.find(f=>f.package==='paris.v1'),n=>files.find(f=>f.name===n));
  const stroll=registry.getMessage('paris.v1.Stroll'), score=registry.getMessage('paris.v1.TagPlayer');
  const walkSteps=registry.getMessage('paris.v1.WalkSteps'),walkPose=registry.getMessage('paris.v1.WalkPose');
  const b=window.remote={session,messages:0}, id=()=>world.controlledBy(session.welcome.identity.perWorldId);
  session.closed().then(()=>{b.closed=true;});
  let seq=0n;
  b.feet=()=>{const p=world.get(id(),types.transform,components.TransformSchema)?.translation;return p&&[p.x,p.y,p.z]};
  b.walk=(forward,heading)=>session.sendIntent(++seq,id(),world.typeId('paris.stroll/1'),
    toBinary(stroll,create(stroll,{forward,heading,run:true})));
  b.applied=()=>Number(world.get(id(),'paris.walk_pose/1',walkPose)?.applied??0n);
  b.steps=async(first,steps)=>{
    const last=first+steps.length-1, until=performance.now()+5000;
    const packet=toBinary(walkSteps,create(walkSteps,{first:BigInt(first),steps}));
    while(b.applied()<last){
      if(performance.now()>=until)throw Error('Missing numbered walking acknowledgement '+last);
      session.sendIntent(BigInt(last),id(),world.typeId('paris.walk_steps/1'),packet);
      await new Promise(done=>setTimeout(done,35));
    }
  };
  b.score=()=>{const p=world.get(id(),'paris.tag_player/1',score);return p&&[Number(p.timesTagged),Number(p.lastTagRevision)]};
  session.onMessage(m=>{b.messages++;world.apply(m);if(id())window.court.target=String(id());});
}

async function drag(dx,dy) {
  if(!dx&&!dy)return;
  const pt=await evaluate("(()=>{const c=document.querySelector('#walk');c.scrollIntoView({block:'center'});const r=c.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
  await call('Input.dispatchMouseEvent',{type:'mouseMoved',...pt});
  await call('Input.dispatchMouseEvent',{type:'mousePressed',...pt,button:'left',buttons:1,clickCount:1});
  await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:pt.x+dx,y:pt.y+dy,button:'left',buttons:1});
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:pt.x+dx,y:pt.y+dy,button:'left',clickCount:1});
}

async function shoot(expected,keyboard,boundary,minDistance=99.8) {
  const until=Date.now()+40000;
  while(Date.now()<until) {
    if(boundary){
      // Resolve inside the rendered page as soon as this exact frame is ready.
      await evaluate(`new Promise((ok,fail)=>{const end=performance.now()+10000;
        function check(){if(Number(court.frame?.view)===${boundary.tick} && court.frame.expected===${expected} &&
          !document.querySelector('#tag-action').disabled)ok();
          else if(performance.now()>=end)fail(Error('missing cutover frame: '+JSON.stringify(court.scene)));
          else requestAnimationFrame(check);}check();})`);
    } else await waitFor(`court.frame?.expected===${expected} && !document.querySelector('#tag-action').disabled`);
    const before=await evaluate('court.attempts.length');
    if(keyboard) {
      await call('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32});
      await call('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});
    } else {
      const pt=await evaluate("(()=>{const b=document.querySelector('#tag-action');b.scrollIntoView({block:'nearest'});const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
      await call('Input.dispatchMouseEvent',{type:'mousePressed',...pt,button:'left',clickCount:1});
      await call('Input.dispatchMouseEvent',{type:'mouseReleased',...pt,button:'left',clickCount:1});
    }
    const sent=await evaluate('court.attempts.length');
    if(boundary){
      assert.equal(sent,before+1,'trusted click on the held final source frame');
      await boundary.afterSend();
    }
    if(sent===before)continue;
    await waitFor(`court.attempts[${before}]?.answer`);
    const shot=await evaluate(`court.attempts[${before}]`);
    assert(shot.trusted && shot.frame,'trusted tag on the real canvas/button must have a rendered frame');
    assert.equal(shot.transport,transport);
    assert.equal(shot.view,shot.frame.view);
    assert.equal(shot.view,shot.frame.playerTick);
    assert.equal(shot.view,shot.frame.gateTick);
    for(const k of ['origin','direction'])for(let i=0;i<3;i++)assert(Math.abs(shot[k][i]-shot.frame[k][i])<1e-5,k);
    assert(shot.frame.distance>=minDistance && shot.frame.distance<=100.2,JSON.stringify(shot.frame));
    if(!boundary && shot.answer.status===2 && ['view tick expired','tag cooldown','view tick unavailable'].includes(shot.answer.reason))continue;
    assert.equal(shot.answer.status,1,JSON.stringify(shot));
    await waitFor("document.querySelector('#tag-status').dataset.revision==="+JSON.stringify(shot.answer.revision));
    const ui=await evaluate("({...document.querySelector('#tag-status').dataset})");
    assert.equal(Number(ui.decision),shot.frame.expected,JSON.stringify({shot,ui}));
    if(Number(ui.decision)===1)assert.equal(ui.target,shot.frame.player.split('/')[1]);
    if(Number(ui.decision)===expected)return {shot,ui};
  }
  throw Error('No retained displayed result '+expected);
}

try {
  await call('Emulation.setDeviceMetricsOverride',{width:640,height:480,deviceScaleFactor:1,mobile:false});
  const cadence=process.env.OSAGE_SPORT_FRAME_WINDOW;
  const single=cadence?.startsWith('single-');
  const config=process.env.OSAGE_TAG_HANDOFF && JSON.parse(process.env.OSAGE_TAG_HANDOFF);
  const url=new URL('/route.html',site);
  url.search=new URLSearchParams({world:gatewayA,transport});
  if(config?.pageSuffix==='A'||cadence==='single-compact')url.searchParams.set('tag-display','suffix');
  await call('Page.navigate',{url:url.href});
  await waitFor("document.querySelector('#join-visit')?.hidden===false");
  await invoke(inspectRoute);
  if(config?.pageSuffix||cadence)await invoke(installFormatProbe,false);
  if(cadence)await invoke(installRenderWindow);
  if(single)await invoke(installGpuProfile);
  await evaluate("document.querySelector('#credential').value="+JSON.stringify(credentialA)+";document.querySelector('#join-visit').requestSubmit()");
  let walk;
  if(single){
    await createSdkRealm(tab,'targetPage');
    await evaluate('targetPage.court=court;true');
    const join='('+secondPlayer.toString()+')('+[gatewayB,transport,credentialB].map(x=>JSON.stringify(x)).join(',')+')';
    await evaluate('targetPage.eval('+JSON.stringify(join)+')');
    await evaluate('window.remote=targetPage.remote;true');
    await waitFor('court.target && remote.feet()');
    await addFrameObserver(tab,gatewayB,transport,true);
  } else if(config?.targetBoundary||cadence) {
    const targetUrl=new URL('/route.html',site);targetUrl.searchParams.set('world',gatewayB);
    if(config?.pageSuffix==='B'||cadence==='compact-target')targetUrl.searchParams.set('tag-display','suffix');
    walk=await walkTargetPage(tab,targetUrl,transport,credentialB,waypoint,Boolean(config?.pageSuffix||cadence),Boolean(cadence));
    if(cadence) {
      // Stage the last metres with the same keyboard controller, leaving room for
      // acknowledgements before adjusting a short final press on the S5 link.
      const distance=()=>evaluate('Math.hypot(remote.feet()[0]-court.camera[0],remote.feet()[2]-court.camera[2])');
      const pause=ms=>new Promise(done=>setTimeout(done,ms));
      await pause(800);
      for(let i=0;i<16;i++) {
        const delta=99.89-await distance();
        if(Math.abs(delta)<.08)break;
        const key=delta>0?'KeyS':'KeyW';
        await targetKey(tab,'keyDown',key);
        try {await pause(Math.min(5000,Math.max(20,Math.abs(delta)*1000/1.4)));}
        finally {await targetKey(tab,'keyUp',key);}
        await pause(700);
      }
      walk.frameStationM=await distance();
      console.error(`frame window keyboard station ${walk.frameStationM.toFixed(3)} m`);
      assert(walk.frameStationM>=99.8&&walk.frameStationM<=100,'target keyboard station '+walk.frameStationM);
    }
  } else await invoke(secondPlayer,gatewayB,transport,credentialB);
  await waitFor("document.querySelector('#status').textContent.includes('quartier chargés') && remote.feet() && court.camera");
  if(!walk)walk=await evaluate('('+walkToWaypoint.toString()+')('+JSON.stringify(waypoint.goal)+','+
    JSON.stringify(waypoint.bridgeOffset)+',()=>court.camera,remote.feet,remote.walk)');
  // The marked bridge course can run behind the route's initial heading.
  // Turn towards its known endpoint through ordinary captured pointer drags.
  const turn=await evaluate(`(()=>{const [x,y,z]=remote.feet(),c=court.scene;
    const dx=x-c.camera[0],dz=z-c.camera[2],dy=y+.925-c.camera[1];
    const a=c.angles[0]-Math.atan2(-dx,-dz);
    return [Math.round(Math.atan2(Math.sin(a),Math.cos(a))/.004),
      Math.round((c.angles[1]-Math.atan2(dy,Math.hypot(dx,dz)))/.004)];})()`);
  let [dx,dy]=turn;
  while(dx || dy) {
    const x=Math.max(-100,Math.min(100,dx)), y=Math.max(-80,Math.min(80,dy));
    await drag(x,y);
    dx-=x; dy-=y;
  }
  const minDistance=config?.targetBoundary ? 85 : 99.8;
  await waitFor('court.frame?.distance>='+minDistance);
  const clear=await shoot(1,false,undefined,minDistance);
  await evaluate("document.querySelector('#walk').focus()");
  const blocked=await shoot(2,true,undefined,minDistance);
  await waitFor('remote.score()?.[0]>=1');
  const renderWindow=cadence && await measureFrames(tab,cadence,transport,clear.ui.revision,waypointFile);
  const handoff=config && (config.boundary ? await crossBoundary(config,waypoint,tab,shoot,clear) :
    await transferTarget(config,tab,shoot,clear));
  const mixed=config?.pageSuffix && await verifyMixedPages(tab,config.pageSuffix,handoff);
  console.log(JSON.stringify({transport,walk,clear,blocked,handoff,mixed,renderWindow,targetScore:await evaluate('remote.score()'),
    attempts:await evaluate("court.attempts.map(({view,frame,answer})=>({view,rendered:frame?.expected,answer}))")}));
} catch(e) {
  console.error(await evaluate("JSON.stringify({status:document.querySelector('#status')?.textContent,tag:document.querySelector('#tag-status')?.textContent,target:window.court?.target,scene:window.court?.scene,frame:window.court?.frame,shots:window.court?.attempts?.slice(-2)})"));
  throw e;
} finally {await tab.close();}
