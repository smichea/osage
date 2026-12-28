// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {openTab} from './browser-tab.mjs';
import {click,enter,keyboardWalk} from './s6-browser-controls.mjs';
import {installPixelProbe} from './door-framebuffer.mjs';

const [debug,site,gateway,manifestFile,out,region]=process.argv.slice(2);
const creds=JSON.parse(process.env.OSAGE_SCOPE_CREDS);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const distance=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
const bytes=await readFile(manifestFile),manifest=JSON.parse(bytes),digest=sha(bytes);
async function role(key){
  const obj=manifest.files[key],body=await readFile(join(dirname(dirname(manifestFile)),obj.path));
  assert.equal(sha(body),obj.sha256);return JSON.parse(body);
}
const [route,court,door,geometry]=await Promise.all(['route','courtyard','door','doorAcoustics'].map(role));

async function observe(){
  const {World,Session,FrameReader,components,types,v0}=await import('@osage/sdk');
  const {createFileRegistry,fromBinary}=await import('@bufbuild/protobuf');
  const {Vector3}=await import('three');
  const help=document.querySelector('#join-help');
  const p=window.doorRead={states:[],clicks:[],answers:[],joinHelp:help?.getClientRects().length ? help.textContent.trim() : null};
  const now=()=>performance.timeOrigin+performance.now();
  let registry,entity;
  const reads=new Map(),wire=globalThis.doorWireCapture;
  const datagramReads=[],doorChanges=new Map();
  const changeKey=(id,s)=>[id,s.ownerEpoch,s.revision,s.open].join('/');
  if(wire)wire.datagramReads=datagramReads;
  if(wire)wire.observeReader=(connection,lane)=>{
    const frames=lane==='wt-stream'?new FrameReader():null;
    return (bytes,requestedUnixMs,readUnixMs)=>{
      // Only the final chunk can make a stream frame available to the SDK.
      if(frames)frames.push(bytes);
      for(let body=frames?frames.next():bytes;body;body=frames?.next()){
        if(!globalThis.doorNetworkRecording)continue;
        const m=fromBinary(v0.ServerMessageSchema,body).message;
        // Export metadata once at the end, without a CDP event per datagram.
        const read={connection,lane,requestedUnixMs,readUnixMs};
        if(!frames){
          if(datagramReads.length>=100000)throw Error('door datagram capacity exceeded');
          read.index=datagramReads.length;
          const state=m.case==='state'?{tick:String(m.value.tick),preparedUs:String(m.value.serverTimeUs)}:{};
          if(m.case==='state' && p.transformType)
            state.transforms=m.value.values.filter(e=>e.component?.type===p.transformType).map(e=>String(e.entity));
          datagramReads.push({...read,bytes:bytes.byteLength,...state});
        }
        if(frames && m.case==='componentChanged' && !m.value.removed &&
           p.doorType && m.value.component?.type===p.doorType){
          const s=fromBinary(registry.getMessage('paris.v1.DoorState'),m.value.component.value);
          const key=changeKey(m.value.entity,s);
          if(doorChanges.has(key))throw Error('ambiguous door change on game stream');
          doorChanges.set(key,read);
        }
        if(m.case!=='state' || !p.poseType)continue;
        for(const e of m.value.values){
          if(e.component?.type!==p.poseType)continue;
          const key=[m.value.tick,m.value.serverTimeUs,e.entity].join('/');
          reads.set(key,read);
          if(reads.size>256)reads.delete(reads.keys().next().value);
        }
      }
    };
  };
  const deliver=Session.prototype.deliver,apply=World.prototype.apply;
  Session.prototype.deliver=function(packet,...rest){
    const received=now();
    if(!registry){
      const files=this.welcome.schemas.descriptors.file;
      registry=createFileRegistry(files.find(f=>f.package==='paris.v1'),name=>files.find(f=>f.name===name));
    }
    p.transformType??=this.welcome.schemas.types.find(t=>t.name==='osage.transform/1')?.id;
    p.transport=this.transport;
    p.assurance=v0.AssuranceLevel[this.welcome.identity.level];
    const m=packet.message;
    if(m.case==='actionResult'){
      const row=m.value,s=row.status===1&&fromBinary(registry.getMessage('paris.v1.DoorState'),row.result);
      p.answers.push({atUnixMs:now(),id:String(row.requestId),status:row.status,revision:s&&String(s.revision),open:s&&s.open});
    }
    if(!globalThis.doorNetworkRecording || m.case!=='state')return deliver.call(this,packet,...rest);
    // Keep the envelope only for its synchronous SDK dispatch. Repeated poses
    // can acknowledge the same input on different regional ticks.
    const prior=globalThis.doorPosePacket;
    const state=m.value,session=String(this.welcome.sessionId);
    const type=p.poseType??=this.welcome.schemas.types.find(t=>t.name==='paris.walk_pose/1')?.id;
    globalThis.doorPosePacket=(actor,authority)=>{
      const matches=state.values.filter(e=>e.entity===actor && e.component?.type===type);
      if(matches.length!==1)return;
      const pose=fromBinary(registry.getMessage('paris.v1.WalkPose'),matches[0].component.value);
      if(!['applied','x','y','z','admittedThrough'].every(k=>pose[k]===authority[k]))return;
      const key=[state.tick,state.serverTimeUs,actor].join('/');
      const read=reads.get(key);
      reads.delete(key);
      return {session,tick:String(state.tick),preparedUs:String(state.serverTimeUs),receivedUnixMs:received,
        read,readError:wire?.readError};
    };
    try{return deliver.call(this,packet,...rest);}finally{globalThis.doorPosePacket=prior;}
  };
  World.prototype.apply=function(packet){
    const result=apply.call(this,packet);
    p.doorType??=this.typeId('paris.door/1');
    p.walkStepsType??=this.typeId('paris.walk_steps/1');
    for(const e of result){
      if(!registry || (e.kind!=='entered'&&e.typeName!=='paris.door/1'))continue;
      const s=this.get(e.entity,'paris.door/1',registry.getMessage('paris.v1.DoorState'));
      if(!s)continue;
      entity=e.entity;
      const key=changeKey(entity,s);
      const streamRead=packet.message.case==='componentChanged' && doorChanges.get(key);
      if(streamRead)doorChanges.delete(key);
      p.states.push({atUnixMs:now(),...(streamRead && {streamRead}),entity:String(entity),id:s.id,open:s.open,revision:String(s.revision),owner:s.ownerRegion,
        epoch:String(s.ownerEpoch),message:packet.message.case,snapshot_tick:packet.message.value?.snapshotTick?.toString()??null,
        observed_world_tick:String(this.tick)});
    }
    if(p.networkActor!==undefined && registry && result.some(e=>e.entity===p.networkActor)){
      const rev=this.get(p.networkActor,'paris.walk_pose/1',registry.getMessage('paris.v1.WalkPose'));
      const feet=rev??this.get(p.networkActor,types.transform,components.TransformSchema)?.translation;
      if(feet && p.networkRemote.length<8192)p.networkRemote.push({atUnixMs:now(),tick:String(this.tick),
        applied:rev?String(rev.applied):null,feet:[feet.x,feet.y,feet.z]});
    }
    if(entity!==undefined){
      const t=this.get(entity,types.transform,components.TransformSchema)?.translation;
      if(t)p.hinge=[t.x,t.y,t.z];
    }
    return result;
  };
  document.querySelector('#door-action').addEventListener('click',e=>p.clicks.push(e.isTrusted));
  window.__THREE_DEVTOOLS__.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    p.setOperatorRatio=ratio=>{
      const gl=r.getContext();
      if(gl.canvas!==document.querySelector('#walk') || r.getPixelRatio()!==1)
        throw Error('unexpected initial operator renderer');
      const full=[gl.drawingBufferWidth,gl.drawingBufferHeight];
      r.setPixelRatio(ratio);
      p.operatorSetup={full,ratio,at:performance.timeOrigin+performance.now(),
        viewport:[innerWidth,innerHeight],css:[gl.canvas.clientWidth,gl.canvas.clientHeight]};
    };
    const render=r.render,setRatio=r.setPixelRatio;
    r.setPixelRatio=function(ratio){
      const sample=globalThis.doorTimedDraw;
      if(!sample)return setRatio.call(this,ratio);
      if(sample.resize)throw Error('multiple pixel ratio changes in a walking draw');
      const from=this.getPixelRatio(),start=now();
      const answer=setRatio.call(this,ratio);
      sample.resize={start,end:now(),from,to:this.getPixelRatio()};
      return answer;
    };
    r.render=function(scene,camera){
      const sample=globalThis.doorTimedDraw;
      if(sample){
        if(sample.start!==undefined)throw Error('multiple renderer calls in a walking draw');
        sample.start=now();
      }
      const answer=render.call(this,scene,camera);
      if(globalThis.doorReadOpacity)globalThis.doorReadOpacity(this.getContext());
      if(sample){
        sample.end=now();
        if(globalThis.doorOpacity)sample.solidBackground=scene.background?.isColor===true &&
          this.getRenderTarget()===null && this.autoClear && this.autoClearColor;
        sample.ratio=this.getPixelRatio();
        sample.calls=this.info.render.calls;
        sample.triangles=this.info.render.triangles;
        sample.camera={eye:camera.position.toArray(),rotation:camera.quaternion.toArray(),
          projection:camera.projectionMatrix.toArray()};
      }
      const leaf=scene.getObjectByName('grenelle-door');
      if(leaf?.visible){
        const panel=leaf.children[0];
        const {width,height}=panel.geometry.parameters;
        // Measure the actual authored panel, including its mesh offset, from the drawn scene.
        const corners=[];
        for(const x of [-width/2,width/2])for(const y of [-height/2,height/2]){
          corners.push(panel.localToWorld(new Vector3(x,y,0)).toArray());
        }
        if(sample)sample.panel=corners;
        p.mesh={angle_deg:leaf.rotation.y*180/Math.PI,frame_yaw_deg:leaf.parent.rotation.y*180/Math.PI,
          hinge:leaf.getWorldPosition(new Vector3()).toArray(),corners};
        if(p.timing && p.timing.clicks.length){
          p.timing.draws++;
          const revision=p.states.at(-1)?.revision;
          if(p.timing.panels.at(-1)?.revision!==revision)
            p.timing.panels.push({atUnixMs:now(),angle:p.mesh.angle_deg,revision});
        }
        if(p.draws && p.states.length && scopeProbe.pose) {
          const revision=p.states.at(-1).revision;
          if(!p.draws[revision]) p.draws[revision]={revision,atUnixMs:now(),angle:p.mesh.angle_deg,
            hinge:p.mesh.hinge,eye:camera.position.toArray(),pose:scopeProbe.pose};
        }
      }
      p.operatorDraw?.(r,camera);
      window.doorPixelProbe?.rendered(r,render,scene,camera,leaf);
      return answer;
    };
  });
}
const live=process.env.OSAGE_LIVE_DOOR_AUDIO?(await import('./live-door-audio.mjs')).liveDoorAudio(geometry,process.env.OSAGE_LIVE_DOOR_AUDIO,out,digest):undefined;
const networkMode=process.env.OSAGE_DOOR_NETWORK;
const network=networkMode?(await import('./door-network-observer.mjs')).createNetworkObserver(networkMode):undefined;
const transport=networkMode?process.env.OSAGE_DOOR_TRANSPORT:'websocket';
const walkSend=networkMode?process.env.OSAGE_WALK_SEND:undefined;
const recovery=process.env.OSAGE_DOOR_RECOVERY==='1';
const contactMode=process.env.OSAGE_DOOR_COLLISION;
const contact=contactMode&&!networkMode?(await import('./door-contact-observer.mjs')).doorContactObserver(contactMode):undefined;
const tabs=[];
async function state(tab,revision){
  await tab.waitFor("doorRead.states.at(-1)?.revision==="+JSON.stringify(String(revision)));
  return tab.evaluate("({states:doorRead.states,mesh:doorRead.mesh,serverHinge:doorRead.hinge,principal:scopeProbe.identity,session:scopeProbe.sessions,pose:scopeProbe.pose,clicks:doorRead.clicks,answers:doorRead.answers,actions:scopeProbe.actions,manifest:document.querySelector('#door-status').dataset.manifest})");
}
async function guidance(tab,phase,access,open,revision){
  const expected={phase,access,open:String(open)};
  await tab.waitFor(`(()=>{
    const cue=document.querySelector('#door-cue');
    return cue?.getClientRects().length && Object.entries(${JSON.stringify(expected)}).every(([k,v])=>cue.dataset[k]===v);
  })()`);
  const row=await tab.evaluate(`(()=>{
    const cue=document.querySelector('#door-cue'), upgrade=document.querySelector('#join-player');
    const button=document.querySelector('#door-action'), door=doorRead.states.at(-1);
    return {phase:cue.dataset.phase,access:cue.dataset.access,text:document.querySelector('#door-cue-text').innerText,
      open:door.open,revision:door.revision,buttonInCue:cue.contains(button),upgradeInCue:cue.contains(upgrade),
      joinHelp:doorRead.joinHelp,upgrade:upgrade.getClientRects().length>0 ? upgrade.innerText : null,
      disabled:button.disabled,button:button.innerText,principal:scopeProbe.identity,assurance:doorRead.assurance,
      pose:scopeProbe.pose};
  })()`);
  assert.equal(row.revision,String(revision));
  assert.equal(row.open,open);
  assert.match(row.joinHelp,/observateur/i);
  assert.equal(row.upgrade,access==='observer'?'Rejoindre en joueur':null);
  assert.equal(row.disabled,access==='observer');
  assert.equal(row.buttonInCue,phase==='threshold' && access==='player');
  assert.equal(row.upgradeInCue,phase==='threshold' && access==='observer');
  assert.match(row.text,phase==='approach'?/Rejoignez la porte de la cour/i:
    open?/La porte est ouverte/i:access==='observer'?/attendez qu’un joueur l’ouvre ou rejoignez la visite en joueur/i:/La porte est fermée/i);
  if(phase==='threshold'){
    assert(Math.hypot(row.pose.x-door.target[0],row.pose.z-door.target[2])<2);
    if(open)assert.match(row.text,/vous pouvez traverser/i);
  }
  if(access==='observer'){
    assert.equal(row.assurance,'A0');
    if(phase==='threshold'&&!open)assert.match(row.text,/attendez qu’un joueur l’ouvre ou rejoignez la visite en joueur/i);
    else assert.match(row.text,/observateur/i);
  }else{
    assert.equal(row.assurance,'A1');
    if(phase==='threshold'){
      assert.equal(row.button,open?'Fermer la porte':'Ouvrir la porte');
      if(!open)assert.match(row.text,/ouvrez-la pour entrer/i);
    }
  }
  return row;
}
async function capture(tab,label){
  await tab.evaluate("document.querySelector('#walk').scrollIntoView({block:'center'});doorPixelProbe.frame=null;doorPixelProbe.request=true");
  await tab.waitFor('doorPixelProbe.frame');
  const f=await tab.evaluate('doorPixelProbe.frame');
  for(const key of ['normal','ablated'])await writeFile(join(out,label+'-'+key+'.png'),Buffer.from(f[key],'base64'));
  const screen=await tab.call('Page.captureScreenshot',{format:'png',fromSurface:true});
  await writeFile(join(out,label+'-screen.png'),Buffer.from(screen.data,'base64'));
  return {changed_pixels:f.samples.length,normal_sha256:sha(Buffer.from(f.normal,'base64')),
    ablated_sha256:sha(Buffer.from(f.ablated,'base64')),camera:f.camera,screen_sha256:sha(Buffer.from(screen.data,'base64'))};
}
async function approach(walk,timeoutMs,reachCue){
  const corners=[...route.route.slice(1,5).map(st=>st.xz),...court.route_xz.slice(1,-1),[door.eye[0],door.eye[2]]];
  // The authored camera stands 2.45 m outside the opening. The cue appears within 2 m.
  if(reachCue)corners.push([0,2].map(i=>(door.eye[i]+door.target[i])/2));
  try{
    for(const goal of corners)await walk.go(goal,timeoutMs);
    await walk.aim([door.target[0],door.target[2]]);
  }finally{await walk.keys([]);}
}
async function visit(){
  // Approach in the foreground so both cameras observe their own actual position.
  const ordinary=!network && !contact && !live;
  const cues=[];
  const moving=network && process.env.OSAGE_MOVING_OPERATOR_DEBUGGER;
  const reader=await openTab(moving || debug);tabs.push(reader);
  await enter(reader,ordinary?'':creds[1],false,site,networkMode?process.env.OSAGE_OPERATOR_GATEWAY:gateway,undefined,observe,transport);
  if(moving && process.env.OSAGE_OPERATOR_QUALITY){
    const ratio=process.env.OSAGE_OPERATOR_QUALITY==='fixed' ? .65 : 1;
    await reader.evaluate('doorRead.setOperatorRatio('+ratio+')');
  }
  if(ordinary){
    cues.push(await guidance(reader,'approach','observer',false,0));
    const guestWalk=await keyboardWalk(reader,async()=>{});
    await approach(guestWalk,30000,true);
    cues.push(await guidance(reader,'threshold','observer',false,0));
  }
  const writer=await openTab(debug,live?.event??contact?.event??network?.event);tabs.push(writer);
  if(live)await live.install(writer);
  if(contact)await contact.start(writer);
  if(network)await network.start(writer);
  await enter(writer,creds[0],(networkMode??contactMode)==='worker',site,gateway,undefined,observe,transport,walkSend,recovery);
  await writer.evaluate('('+installPixelProbe.toString()+')()');
  await writer.waitFor("document.querySelector('#status').textContent==='Façade et quartier chargés.'");
  if(ordinary){
    const intro=await writer.evaluate("({heading:document.querySelector('h1').textContent,instructions:document.querySelector('#walk-instructions').textContent})");
    assert.match(intro.heading,/cour de Grenelle/i);
    assert.match(intro.instructions,/flèche.*porte partagée.*attendez qu’un joueur l’ouvre.*entrez dans la cour/i);
  }
  if(ordinary)cues.push(await guidance(writer,'approach','player',false,0));
  if(network)await network.requireWalkingWrites(transport);
  const marks=[];
  const walk=await keyboardWalk(writer,async row=>{
    marks.push(row);await writeFile(join(out,'approach.json'),JSON.stringify(marks)+'\n');
  });
  const approachTimeoutMs=networkMode ? Number(process.env.OSAGE_S5_APPROACH_MS ?? 90000) : 30000;
  if(!Number.isSafeInteger(approachTimeoutMs) || approachTimeoutMs<=0)throw Error('Invalid approach deadline');
  const operatorWalk=moving ? await keyboardWalk(reader,async()=>{}) : undefined;
  await Promise.all([approach(walk,approachTimeoutMs,ordinary),
    operatorWalk && approach(operatorWalk,approachTimeoutMs,false)]);
  await pause(450);
  if(network){
    const {exerciseDoorNetwork}=await import('./check-door-network.mjs');
    await exerciseDoorNetwork({walker:writer,operator:reader,operatorWalk,walk,observer:network,door,geometry,out,
      state,mode:networkMode,transport,region,manifest:digest,walkSend:walkSend||null});
    return;
  }
  if(ordinary) await writer.evaluate(`(()=>{
    const timing=doorRead.timing={clicks:[],paints:[],callbacks:[],panels:[],draws:0};
    document.querySelector('#door-action').addEventListener('click',event=>{
      if(!event.isTrusted) return;
      timing.clicks.push(performance.timeOrigin+event.timeStamp);
      const before=timing.draws;
      requestAnimationFrame(()=>timing.callbacks.push({atUnixMs:performance.timeOrigin+performance.now(),
        draws:timing.draws-before}));
    },true);
    new PerformanceObserver(list=>{
      for(const row of list.getEntries()) if(row.identifier.startsWith('door-') && row.renderTime>0) {
        const {width,height}=row.intersectionRect;
        if(width*height>0) timing.paints.push({label:row.identifier,atUnixMs:performance.timeOrigin+row.renderTime,width,height});
      }
    }).observe({type:'element'});
  })()`);
  const changes=[];
  if(recovery) {
    assert(await writer.evaluate("new URL(location.href).searchParams.get('walk-recovery')==='observed'"));
    await writer.evaluate('doorRead.draws={}');
  }
  async function toggle(revision) {
    const operator=recovery?reader:writer;
    await operator.evaluate("document.querySelector('#door-action').scrollIntoView({block:'center'})");
    await operator.waitFor("!document.querySelector('#door-action').disabled");
    await click(operator,'#door-action');
    const [walkerState]=await Promise.all([state(writer,revision),state(reader,revision)]);
    if(ordinary || recovery)await operator.waitFor("doorRead.answers.at(-1)?.revision==="+JSON.stringify(String(revision))+" && !document.querySelector('#door-action').disabled");
    const angle=revision%2?door.angle_deg:0;
    await writer.waitFor('doorRead.mesh?.angle_deg==='+angle);
    if(recovery) {
      const answer=await operator.evaluate('doorRead.answers.at(-1)');
      const draw=await writer.evaluate('doorRead.draws['+revision+']');
      const replica=walkerState.states.at(-1);
      assert.equal(answer.status,1);
      assert.equal(answer.revision,replica.revision);
      assert.equal(answer.open,replica.open);
      assert(draw.atUnixMs>=replica.atUnixMs && draw.angle===angle);
      assert(distance(draw.hinge,door.hinge)<.001);
      const error=Math.hypot(draw.eye[0]-draw.pose.x,draw.eye[2]-draw.pose.z);
      changes.push({answer,replica,draw,error});
      await writeFile(join(out,'door-recovery.json'),JSON.stringify(changes,null,2)+'\n');
      assert(error<.06,'stationary camera separated from walker by '+error);
    }
  }
  if(contact){
    const {measureContact}=await import('./check-door-contact.mjs');
    const result=await measureContact({writer,reader,walk,observer:contact,door,geometry,court,toggle,state,out,recovery});
    await writeFile(join(out,'page-states.json'),JSON.stringify({...result,mode:contactMode,manifest_sha256:digest},null,2)+'\n');
    return;
  }
  const first=live?2:0;
  if(live){
    await toggle(1);
    await live.activate(writer,walk);
  }
  const states=[],witness=[];
  for(const [index,open] of [[0,false],[1,true],[2,false]]){
    const revision=first+index;
    if(revision)await toggle(revision);
    const [a,b]=await Promise.all([state(writer,revision),state(reader,revision)]);
    const s=a.states.at(-1),other=b.states.at(-1),label=['closed','opened','closed-again'][index];
    assert.equal(s.open,open);assert.equal(s.owner,region);assert.equal(s.epoch,'1');assert.equal(s.id,door.id);
    assert.equal(other.entity,s.entity);assert.equal(other.revision,s.revision);assert.equal(other.open,s.open);
    assert.equal(a.manifest,digest);assert.equal(b.manifest,digest);
    if(ordinary){
      cues.push(await guidance(writer,'threshold','player',open,revision));
      if(revision)cues.push(await guidance(reader,'threshold','observer',open,revision));
    }
    const expectedAngle=open?door.angle_deg:0;
    await writer.waitFor('doorRead.mesh?.angle_deg==='+expectedAngle);
    if(live)await live.phase(writer,['closed','open','reclosed'][index],revision);
    const pixels=await capture(writer,label),mesh=await writer.evaluate('doorRead.mesh');
    assert(distance(mesh.hinge,door.hinge)<1e-6);assert(distance(a.serverHinge,door.hinge)<.001);
    assert(Math.abs(mesh.frame_yaw_deg-door.frame_yaw_deg)<1e-6);
    const expected=geometry.panel_corners_m[open?'open':'closed'];
    assert.equal(expected.length,4);
    for(const corner of expected)assert(Math.min(...mesh.corners.map(v=>distance(v,corner)))<.002,'rendered panel is offset from the acoustic plane');
    const near=Math.hypot(a.pose.x-door.target[0],a.pose.z-door.target[2]);assert(near<4,'writer did not reach the threshold');
    states.push({...s,angle_deg:expectedAngle,mesh,pixels,writer_distance_m:near,writer_pose:a.pose});
    witness.push(other);
  }
  if(live){
    await toggle(5);
    await live.crossToSource(writer,walk);
    await toggle(6);
    await live.finish(writer,6);
  }
  const paired=ordinary && process.env.OSAGE_BUTTON_TIMING==='1';
  const finalRevision=paired?42:live?6:2,entity=states[0].entity;
  if(paired){
    // Balance both opening and closing, reversing order every four
    // clicks. Only the one-shot frame request differs between arms.
    await writer.evaluate(`(async()=>{
      const {DoorFeedback}=await import('/route/door-motion.js');
      const arm=DoorFeedback.prototype.arm;
      doorRead.timing.arms=[];
      DoorFeedback.prototype.arm=function(...args){
        const index=doorRead.timing.clicks.length-3;
        const enabled=[false,true,true,false,true,false,false,true][index%8];
        doorRead.timing.arms.push(enabled);
        if(enabled) arm.apply(this,args);
      };
    })()`);
    for(let revision=3;revision<=finalRevision;revision++){
      await toggle(revision);
      const label=revision%2?'door-close':'door-open';
      await writer.waitFor(`doorRead.timing.paints.some(p=>p.atUnixMs>=doorRead.timing.clicks.at(-1) && p.label==='${label}')`);
      if(revision%8===2) console.log('Timed door revision',revision);
      await pause(250);
    }
  }
  const a=await state(writer,finalRevision),b=await state(reader,finalRevision);
  const history=Array.from({length:finalRevision+1},(_,rev)=>[entity,String(rev),rev%2===1]);
  for(const s of [a,b])assert.deepEqual(s.states.map(v=>[v.entity,v.revision,v.open]),history);
  assert.equal(a.session.length,1);assert.equal(b.session.length,1);assert.notEqual(a.session[0],b.session[0]);
  assert.deepEqual(a.clicks,Array(finalRevision).fill(true));assert.deepEqual(b.clicks,[]);
  assert.deepEqual(a.actions.map(q=>[q.action,q.target]),Array(finalRevision).fill(['paris.door.set/1',entity]));
  assert.deepEqual(a.answers.map(q=>[q.id,q.status,q.revision]),history.slice(1).map(([,rev])=>[rev,1,rev]));
  assert.equal(b.actions.length,0);assert.equal(b.answers.length,0);
  assert(states[0].pixels.changed_pixels>64 && states[2].pixels.changed_pixels>64,'closed leaf did not contribute visible pixels');
  assert.notEqual(states[0].pixels.normal_sha256,states[1].pixels.normal_sha256);
  const record={version:1,manifest_sha256:digest,region,principal:a.principal,session:a.session[0],entity:states[0].entity,id:door.id,
    door_sha256:manifest.files.door.sha256,acoustics_sha256:manifest.files.doorAcoustics.sha256,states,
    witness:{principal:b.principal,session:b.session[0],states:witness,history:b.states},history:a.states,actions:a.actions,receipts:a.answers};
  if(ordinary){
    const timing=await writer.evaluate('doorRead.timing');
    await writeFile(join(out,'door-timing.json'),JSON.stringify(timing,null,2));
    assert.equal(timing.clicks.length,finalRevision);
    assert.equal(timing.callbacks.length,finalRevision);
    if(paired) assert.equal(timing.arms.length,40);
    record.responses=timing.clicks.map((at,i)=>{
      const paints=timing.paints.filter(p=>p.atUnixMs>=at && p.atUnixMs<(timing.clicks[i+1]??Infinity));
      const ready=paints.find(p=>p.label===(i%2?'door-open':'door-close'));
      assert(ready,'missing visible next action for revision '+(i+1));
      const panel=timing.panels.find(p=>p.revision===String(i+1) && p.atUnixMs>=at);
      assert(panel && panel.angle===(i%2?0:door.angle_deg));
      const answer=a.answers[i];
      assert.equal(answer.revision,String(i+1));
      assert(answer.atUnixMs>=at);
      return {revision:answer.revision,clickUnixMs:at,firstLabel:paints[0].label,yieldRequested:timing.arms?.[i-2],
        panelSubmittedMs:panel.atUnixMs-at,firstCallbackDraws:timing.callbacks[i].draws,
        firstVisibleMs:paints[0].atUnixMs-at,authorityMs:answer.atUnixMs-at,readyMs:ready.atUnixMs-at};
    });
    console.log('Door responses',record.responses);
    await reader.call('Page.bringToFront');
    const address=await reader.evaluate('location.href');
    await reader.evaluate("document.querySelector('#join-player').scrollIntoView({block:'center'})");
    await click(reader,'#join-player');
    await reader.waitFor("document.querySelector('#join-visit')?.hidden===false");
    assert.equal(await reader.evaluate('location.href'),address);
    assert.equal(await reader.evaluate("document.querySelector('#credential').value"),'');
    // Exercise explicit authentication failure in a third, ordinary tab with its own journal.
    const retry=await openTab(debug);tabs.push(retry);
    await retry.call('Page.enable');
    await retry.call('Page.navigate',{url:address});
    await retry.waitFor("document.querySelector('#join-visit')?.hidden===false");
    await retry.evaluate("document.querySelector('#credential').value='invalid-test-credential';document.querySelector('#join-visit button').scrollIntoView()");
    await click(retry,'#join-visit button');
    await retry.waitFor("document.querySelector('#reload-visit')?.getClientRects().length && document.querySelector('#reload-visit').innerText==='Saisir un autre justificatif'");
    const refusal=await retry.evaluate("document.querySelector('#reload-visit').innerText");
    await retry.evaluate("document.querySelector('#reload-visit').scrollIntoView({block:'center'})");
    await click(retry,'#reload-visit');
    await retry.waitFor("document.querySelector('#join-visit')?.hidden===false");
    assert.equal(await retry.evaluate('location.href'),address);
    assert.equal(await retry.evaluate("document.querySelector('#credential').value"),'');
    await retry.evaluate("document.querySelector('#credential').value="+JSON.stringify(creds[1]));
    await retry.evaluate("document.querySelector('#join-visit button').scrollIntoView()");
    await click(retry,'#join-visit button');
    await retry.waitFor("document.querySelector('#door-cue')?.dataset.access==='player' && document.querySelector('#door-status')?.dataset.revision==='"+finalRevision+"' && !document.querySelector('#door-action').disabled");
    assert.equal(await retry.evaluate("document.querySelector('#join-player').hidden"),true);
    record.guidance={observations:cues,observer_returned_to_form:true,refusal,corrected_credential_revision:finalRevision};
  }
  await writeFile(join(out,'page-states.json'),JSON.stringify(record,null,2)+'\n');
}
try{await visit();}finally{for(const tab of tabs.reverse())await tab.close();}
