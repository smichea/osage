// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Three normal route pages. Observe their SDK deliveries and the hinge transform
// handed to Three.js; all actions and motion enter through trusted browser input.
import assert from 'node:assert/strict';
import {readFile,rename,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {sampleMembership,stopSampling} from './reentry-clock.mjs';
import {progressWhileStopped,installProgress,healthyProjection} from './unrelated-progress.mjs';
import {dropFirstActionResult} from './door-receipt-fault.mjs';
import {openTab} from './browser-tab.mjs';
import {trackTransport,rejoinWhileHeld,verifyReturn} from './door-rejoin.mjs';
import {installPixelProbe,frameDoor,capturePixels,comparePixels} from './door-framebuffer.mjs';

const [debug,site,regionA,regionB,transport,out]=process.argv.slice(2);
const [ticketA,ticketB,ticketNew]=JSON.parse(process.env.OSAGE_TAG_CREDENTIALS);
const lostReceipt=process.env.OSAGE_DOOR_REJOIN==='lost';
const progress=process.env.OSAGE_UNRELATED_PROGRESS;
const rejoin=lostReceipt || process.env.OSAGE_DOOR_REJOIN==='1';
const pixelSettings=process.env.OSAGE_DOOR_PIXELS&&JSON.parse(process.env.OSAGE_DOOR_PIXELS);
async function save(name,value) {
  const path=join(out,name);
  await writeFile(path+'.new',JSON.stringify(value,null,2)+'\n');
  await rename(path+'.new',path);
}
async function barrier(name) {
  const deadline=Date.now()+120000;
  while(Date.now()<deadline) {
    try {return JSON.parse(await readFile(join(out,name),'utf8'));}
    catch(error){if(error.code!=='ENOENT')throw error;}
    await pause(30);
  }
  throw Error('Missing operator marker '+name);
}

async function inspect() {
  const {Session,World,v0}=await import('@osage/sdk');
  const {create,createFileRegistry,fromBinary,toBinary}=await import('@bufbuild/protobuf');
  const THREE=await import('three');
  const p=window.doorTrial={sessions:[],poses:{},moving:[],sent:[],answers:[],discarded:[],trusted:[],frames:0};
  p.receipt=row=>{
    const state=row.status===1 && fromBinary(schemas.getMessage('paris.v1.DoorState'),row.result);
    return {id:String(row.requestId),status:row.status,reason:row.reason,revision:state&&String(state.revision),
      open:state&&state.open,bytes:Array.from(toBinary(v0.ActionResultSchema,row))};
  };
  const subscribe=Session.prototype.onMessage, send=Session.prototype.send, sendIntent=Session.prototype.sendIntent;
  let active,schemas,world;
  Session.prototype.onMessage=function(receiver) {
    if(active!==this) {
      active=this;world=new World(this.welcome);
      const files=this.welcome.schemas.descriptors.file;
      schemas=createFileRegistry(files.find(f=>f.package==='paris.v1'),name=>files.find(f=>f.name===name));
      const record={session:String(this.welcome.sessionId),principal:this.welcome.identity.perWorldId,transport:this.transport,closed:false};
      p.sessions.push(record);
      p.progress?.welcomed(this,world,schemas);
      this.closed().then(()=>{record.closed=true;});
    }
    return subscribe.call(this,packet=>{
      const m=packet.message;
      const changes=world.apply(packet);
      p.actor=String(world.controlledBy(this.welcome.identity.perWorldId)??'');
      p.progress?.received(m,changes,p.actor,world,schemas);
      for(const e of changes) {
        if(e.kind==='left')delete p.poses[String(e.entity)];
        else if(e.kind==='entered'||e.typeName==='paris.walk_pose/1') {
          const pose=world.get(e.entity,'paris.walk_pose/1',schemas.getMessage('paris.v1.WalkPose'));
          if(pose)p.poses[String(e.entity)]={applied:String(pose.applied),x:pose.x,y:pose.y,z:pose.z};
        }
      }
      if(m.case==='actionResult')p.answers.push(p.receipt(m.value));
      return receiver(packet);
    });
  };
  Session.prototype.send=function(m) {
    if(m.case==='actionRequest') {
      const args=fromBinary(schemas.getMessage('paris.v1.DoorSet'),m.value.arguments);
      p.sent.push({id:String(m.value.requestId),target:String(m.value.target),action:m.value.action,incarnation:args.incarnation,
        bytes:Array.from(toBinary(v0.ActionRequestSchema,create(v0.ActionRequestSchema,m.value))),open:args.open,expectedRevision:String(args.expectedRevision),expectedOwnerEpoch:String(args.expectedOwnerEpoch)});
    }
    return send.apply(this,arguments);
  };
  Session.prototype.sendIntent=function(last,id,type,bytes) {
    if(world?.typeId('paris.walk_steps/1')===type) {
      const packet=fromBinary(schemas.getMessage('paris.v1.WalkSteps'),bytes);
      if(p.progress?.outgoing(id,last,packet)===false)return;
      const firstMoving=packet.steps.findIndex(s=>s.forward!==0||s.right!==0);
      if(firstMoving>=0 && p.moving.length<256)p.moving.push({actor:String(id),first:String(packet.first),last:String(last),
        moved:String(packet.first+BigInt(firstMoving))});
    }
    return sendIntent.apply(this,arguments);
  };
  for(const [sel,event] of [['#door-action','click'],['#walk','keydown'],['#walk','keyup']]) {
    document.querySelector(sel).addEventListener(event,e=>p.trusted.push({event,code:e.code,trusted:e.isTrusted}),true);
  }
  const dev=window.__THREE_DEVTOOLS__=new EventTarget();
  dev.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    const render=r.render;
    r.render=function(scene,camera) {
      const leaf=scene.getObjectByName('grenelle-door');
      const result=render.apply(this,arguments);
      if(leaf?.visible){p.angle=leaf.rotation.y;p.frames++;}
      window.doorPixelProbe?.rendered(r,render,scene,camera,leaf);
      return result;
    };
  });
  // Ensure the same Three module has been loaded before the application's renderer is created.
  if(!THREE.WebGLRenderer)throw Error('WebGL renderer unavailable');
}

async function open(gateway,credential,options={}) {
  const tab=options.tab??await openTab(debug);
  if(!options.tab)tabs.push(tab);
  await tab.call('Emulation.setDeviceMetricsOverride',{width:640,height:480,deviceScaleFactor:1,mobile:false});
  const url=new URL('/route.html',site);url.search=new URLSearchParams({world:gateway,transport,'confirmed-idle':'1'});
  if(process.env.OSAGE_MATCH_CHECKPOINT && gateway===regionA) {
    url.searchParams.set('walk-pressure','defer');
    url.searchParams.set('single-neutral','1');
  }
  await tab.call('Page.navigate',{url:url.href});
  await tab.waitFor("document.querySelector('#join-visit')?.hidden===false");
  if(rejoin && credential===ticketB)await tab.evaluate('('+trackTransport.toString()+')('+JSON.stringify(transport)+')');
  if(pixelSettings)await tab.evaluate('('+installPixelProbe.toString()+')()');
  await tab.evaluate('('+inspect.toString()+')()');
  if(progress)await tab.evaluate('('+installProgress.toString()+')('+JSON.stringify(Boolean(options.reference))+')');
  if(options.prepareOnly)return tab;
  return submitVisit(tab,credential,options.awaitScene!==false);
}
async function submitVisit(tab,credential,awaitScene) {
  if(progress)await tab.evaluate('doorTrial.progress.joined=performance.now()');
  await tab.evaluate("document.querySelector('#credential').value="+JSON.stringify(credential)+";document.querySelector('#join-visit').requestSubmit()");
  await tab.call('Page.bringToFront');
  if(awaitScene)await tab.waitFor("doorTrial.frames>0 && doorTrial.sessions.length===1 && document.querySelector('#door-status').dataset.entity");
  return tab;
}
async function snapshot(tab) {
  return tab.evaluate(`(()=>{const detail=document.querySelector('#door-status'),button=document.querySelector('#door-action'),p=doorTrial;
    return {state:{...detail.dataset},text:detail.textContent,button:{enabled:!button.disabled,label:button.textContent},
      angle:p.angle,frames:p.frames,actor:p.actor,poses:p.poses,sessions:p.sessions,sent:p.sent,answers:p.answers,discarded:p.discarded,moving:p.moving,trusted:p.trusted};})()`);
}
async function fresh(tab) {
  await tab.call('Page.bringToFront');
  const previous=await tab.evaluate('doorTrial.frames');
  await tab.waitFor('doorTrial.frames>'+previous);
  return snapshot(tab);
}
async function click(tab) {
  await tab.call('Page.bringToFront');
  const {x,y}=await tab.evaluate(`(()=>{const b=document.querySelector('#door-action');b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  for(const type of ['mousePressed','mouseReleased'])await tab.call('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1});
}
const tabs=[];
let finishing=false;
async function exercise() {
  await save('page-synchronized-required',true);
  const a=await open(regionA,ticketA),b=await open(regionB,ticketB),observer=await open(regionB,'');
  await a.waitFor('doorTrial.actor && doorTrial.poses[doorTrial.actor]');
  if(process.env.OSAGE_REENTRY_FD)sampleMembership(Number(process.env.OSAGE_REENTRY_FD),observer)
    .catch(error=>{if(!finishing)throw error;});
  const framing=pixelSettings&&await frameDoor(b,pixelSettings,out);
  const initial=await Promise.all(tabs.map(snapshot));
  const actor=initial[0].actor,principal=initial[0].sessions[0].principal;
  for(const snap of initial){
    assert.equal(snap.sessions[0].transport,transport);
    assert.equal(snap.state.revision,'0');assert.equal(snap.state.open,'false');assert.equal(snap.angle,0);
    assert.equal(snap.state.entity,initial[0].state.entity);
  }
  assert.equal(initial[2].button.enabled,false);
  assert.notEqual(initial[1].sessions[0].principal,principal);
  await save('ready.json',{actor,principal,pages:initial});
  if(progress)await healthyProjection('before',observer,actor,save,barrier);
  const prepared=process.env.OSAGE_PREPARE_ARRIVAL && await open(regionB,ticketNew,{prepareOnly:true});
  if(prepared) {
    const before=await snapshot(prepared);
    assert.equal(before.sessions.length,0);
    assert.equal(before.actor,undefined);
    await save('prepared-arrival.json',{sessions:0,joined:false});
  }
  const settled=await barrier('settled');
  await a.waitFor('doorTrial.poses['+JSON.stringify(actor)+']?.applied==='+JSON.stringify(String(settled.confirmedApplied)));
  const closedPixels=pixelSettings&&await capturePixels(b,out,'before');
  await save('page-synchronized',{actor,applied:String(settled.confirmedApplied),framing});
  const held=await barrier('held');
  const baseline=(await snapshot(a)).poses[actor];
  assert.equal(baseline.applied,String(held.confirmedApplied));
  if(progress)return progressWhileStopped({a,b,observer,actor,baseline,held,mode:progress,open,prepared,submitVisit,regionB,ticketNew,ticketA,snapshot,save,barrier});
  await a.call('Page.bringToFront');
  await a.evaluate("document.querySelector('#walk').focus()");
  const key={key:'ArrowUp',code:'ArrowUp',windowsVirtualKeyCode:38};
  try {
    await a.call('Input.dispatchKeyEvent',{type:'keyDown',...key});
    await a.waitFor('doorTrial.moving.length>0');
  } finally {await a.call('Input.dispatchKeyEvent',{type:'keyUp',...key});}
  if(lostReceipt)await b.evaluate(`(async()=>{
    const {Session}=await import('@osage/sdk');
    (${dropFirstActionResult.toString()})(Session,r=>r.status===1 && String(r.requestId)===doorTrial.sent[0]?.id,
      (_session,r)=>doorTrial.discarded.push(doorTrial.receipt(r)));
  })()`);
  await click(b);
  await b.waitFor(lostReceipt?'doorTrial.discarded.length===1':'doorTrial.answers.length>0');
  const writer=await fresh(b), reader=await fresh(observer), traveller=await snapshot(a);
  await save('page-during-evidence.json',{held,baseline,writer,reader,traveller});
  assert.equal(writer.sent.length,1);assert.equal(writer.sent[0].action,'paris.door.set/1');
  assert.equal(writer.sent[0].target,writer.state.entity);assert.equal(writer.sent[0].expectedRevision,'0');
  const observed=lostReceipt?writer.discarded:writer.answers;
  assert.equal(observed.length,1);assert.equal(observed[0].id,writer.sent[0].id);
  assert.equal(observed[0].status,1);assert.equal(observed[0].revision,'1');assert.equal(observed[0].open,true);
  if(lostReceipt) {
    assert.equal(writer.answers.length,0);
    assert.equal(writer.state.receiptRevision,'');assert.equal(writer.state.pending,'true');
    assert.equal(writer.button.enabled,false);
    await save('page-lost.json',{request:writer.sent[0],discarded:observed[0],state:writer.state});
    await barrier('loss-verified');
  } else {
    assert.equal(writer.state.receiptRevision,'1');assert.equal(writer.state.pending,'false');assert.equal(writer.state.sceneBehind,'true');
    assert.equal(writer.button.enabled,true);assert.equal(writer.button.label,'Fermer la porte');
  }
  assert(writer.trusted.some(e=>e.event==='click'&&e.trusted));assert.equal(reader.state.receiptRevision,'');
  for(const s of [writer,reader]){assert.equal(s.state.revision,'0');assert.equal(s.state.open,'false');assert.equal(s.angle,0);}
  assert.deepEqual(traveller.poses[actor],baseline);
  assert(traveller.trusted.some(e=>e.event==='keydown'&&e.trusted&&e.code==='ArrowUp'));
  const movement=traveller.moving[0];assert.equal(movement.actor,actor);assert(BigInt(movement.moved)>BigInt(baseline.applied));
  const heldPixels=pixelSettings&&await capturePixels(b,out,'held');
  const rejoined=rejoin && await rejoinWhileHeld({b,regionB,transport,ticket:ticketB,ticketNew,writer,open,snapshot,save,lostReceipt});
  await save('page-during.json',{actor,held,writer,reader,traveller});
  await barrier('resumed');
  await a.call('Page.bringToFront');
  await a.waitFor('BigInt(doorTrial.poses['+JSON.stringify(actor)+']?.applied??0)>=BigInt('+JSON.stringify(movement.moved)+') && Math.hypot(doorTrial.poses['+JSON.stringify(actor)+'].x-('+JSON.stringify(baseline.x)+'),doorTrial.poses['+JSON.stringify(actor)+'].z-('+JSON.stringify(baseline.z)+'))>0.005');
  const reconnection=rejoin && await verifyReturn({b,...rejoined,writer,snapshot,save,lostReceipt,click});
  const after=[];
  for(const tab of tabs) {
    await tab.waitFor("document.querySelector('#door-status').dataset.revision==='1'");
    after.push(await fresh(tab));
  }
  for(let i=0;i<after.length;i++) {
    if(!rejoin || (i!==1 && i<initial.length))assert.deepEqual(after[i].sessions,initial[i].sessions);
    assert.equal(after[i].sessions[0].closed,false);
    if(!rejoin || (i!==1 && i<initial.length))assert.equal(after[i].actor,initial[i].actor);
    assert.equal(after[i].state.entity,initial[0].state.entity);assert.equal(after[i].state.open,'true');
    assert(Math.abs(after[i].angle)>0.1);assert.equal(after[i].angle,after[0].angle);
    assert.equal(after[i].state.sceneBehind,'false');
  }
  assert.equal(after[1].sent.length,rejoin&&!lostReceipt?0:1);
  if(pixelSettings) {
    const openedPixels=await capturePixels(b,out,'after');
    await save('pixels.json',{framing,...comparePixels(closedPixels,heldPixels,openedPixels)});
  }
  await save('page-after.json',{actor,baseline,movement,after,reconnection,render:pixelSettings?'WebGL framebuffer, verified door-leaf ablation and composited browser screenshot.':'Hinge transform after Three.js WebGL render; frustum visibility and final pixel coverage were not measured.'});
}
try {await exercise();} finally {
  finishing=true;stopSampling();
  await Promise.allSettled(tabs.map(t=>t.close()));
}
