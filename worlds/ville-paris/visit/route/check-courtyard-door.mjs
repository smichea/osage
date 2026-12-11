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
  const {World,Session,components,types}=await import('@osage/sdk');
  const {createFileRegistry,fromBinary}=await import('@bufbuild/protobuf');
  const {Vector3}=await import('three');
  const p=window.doorRead={states:[],clicks:[],answers:[]};
  const now=()=>performance.timeOrigin+performance.now();
  let registry,entity;
  const deliver=Session.prototype.deliver,apply=World.prototype.apply;
  Session.prototype.deliver=function(packet){
    if(!registry){
      const files=this.welcome.schemas.descriptors.file;
      registry=createFileRegistry(files.find(f=>f.package==='paris.v1'),name=>files.find(f=>f.name===name));
    }
    p.transport=this.transport;
    const m=packet.message;
    if(m.case==='actionResult'){
      const row=m.value,s=row.status===1&&fromBinary(registry.getMessage('paris.v1.DoorState'),row.result);
      p.answers.push({atUnixMs:now(),id:String(row.requestId),status:row.status,revision:s&&String(s.revision),open:s&&s.open});
    }
    return deliver.call(this,packet);
  };
  World.prototype.apply=function(packet){
    const result=apply.call(this,packet);
    p.walkStepsType??=this.typeId('paris.walk_steps/1');
    for(const e of result){
      if(!registry || (e.kind!=='entered'&&e.typeName!=='paris.door/1'))continue;
      const s=this.get(e.entity,'paris.door/1',registry.getMessage('paris.v1.DoorState'));
      if(!s)continue;
      entity=e.entity;
      p.states.push({atUnixMs:now(),entity:String(entity),id:s.id,open:s.open,revision:String(s.revision),owner:s.ownerRegion,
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
    const render=r.render;
    r.render=function(scene,camera){
      const answer=render.call(this,scene,camera),leaf=scene.getObjectByName('grenelle-door');
      if(leaf?.visible){
        const panel=leaf.children[0];
        const {width,height}=panel.geometry.parameters;
        // Measure the actual authored panel, including its mesh offset, from the drawn scene.
        const corners=[];
        for(const x of [-width/2,width/2])for(const y of [-height/2,height/2]){
          corners.push(panel.localToWorld(new Vector3(x,y,0)).toArray());
        }
        p.mesh={angle_deg:leaf.rotation.y*180/Math.PI,frame_yaw_deg:leaf.parent.rotation.y*180/Math.PI,
          hinge:leaf.getWorldPosition(new Vector3()).toArray(),corners};
      }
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
const contactMode=process.env.OSAGE_DOOR_COLLISION;
const contact=contactMode&&!networkMode?(await import('./door-contact-observer.mjs')).doorContactObserver(contactMode):undefined;
const tabs=[];
async function state(tab,revision){
  await tab.waitFor("doorRead.states.at(-1)?.revision==="+JSON.stringify(String(revision)));
  return tab.evaluate("({states:doorRead.states,mesh:doorRead.mesh,serverHinge:doorRead.hinge,principal:scopeProbe.identity,session:scopeProbe.sessions,pose:scopeProbe.pose,clicks:doorRead.clicks,answers:doorRead.answers,actions:scopeProbe.actions,manifest:document.querySelector('#door-status').dataset.manifest})");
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
async function visit(){
  // The reader joins first; the writer's ordinary foreground page performs the walk.
  const reader=await openTab(debug);tabs.push(reader);
  await enter(reader,creds[1],false,site,networkMode?process.env.OSAGE_OPERATOR_GATEWAY:gateway,undefined,observe,transport);
  const writer=await openTab(debug,live?.event??contact?.event??network?.event);tabs.push(writer);
  if(live)await live.install(writer);
  if(contact)await contact.start(writer);
  if(network)await network.start(writer);
  await enter(writer,creds[0],(networkMode??contactMode)==='worker',site,gateway,undefined,observe,transport,walkSend);
  await writer.evaluate('('+installPixelProbe.toString()+')()');
  await writer.waitFor("document.querySelector('#status').textContent==='Façade et quartier chargés.'");
  if(network)await network.requireWalkingWrites(transport);
  const marks=[];
  const walk=await keyboardWalk(writer,async row=>{
    marks.push(row);await writeFile(join(out,'approach.json'),JSON.stringify(marks)+'\n');
  });
  try{
    // S5 can slow the approach before the first measured press. Keep the same
    // waypoints, SDK and camera tolerances, and the usual deadline inside the trial.
    const approachTimeoutMs=networkMode ? Number(process.env.OSAGE_S5_APPROACH_MS ?? 90000) : 30000;
    if(!Number.isSafeInteger(approachTimeoutMs) || approachTimeoutMs<=0)throw Error('Invalid approach deadline');
    for(const xz of [...route.route.slice(1,5).map(st=>st.xz),...court.route_xz.slice(1,-1),[door.eye[0],door.eye[2]]])await walk.go(xz,approachTimeoutMs);
    await walk.aim([door.target[0],door.target[2]]);
  }finally{await walk.keys([]);}
  await pause(450);
  if(network){
    const {exerciseDoorNetwork}=await import('./check-door-network.mjs');
    await exerciseDoorNetwork({walker:writer,operator:reader,walk,observer:network,door,geometry,out,
      state,mode:networkMode,transport,region,manifest:digest,walkSend:walkSend||null});
    return;
  }
  async function toggle(revision) {
    await writer.evaluate("document.querySelector('#door-action').scrollIntoView({block:'center'})");
    await writer.waitFor("!document.querySelector('#door-action').disabled");
    await click(writer,'#door-action');
    await Promise.all([state(writer,revision),state(reader,revision)]);
    await writer.waitFor('doorRead.mesh?.angle_deg==='+((revision%2)?door.angle_deg:0));
  }
  if(contact){
    const {measureContact}=await import('./check-door-contact.mjs');
    const result=await measureContact({writer,reader,walk,observer:contact,door,geometry,toggle,state,out});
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
  const finalRevision=live?6:2,entity=states[0].entity;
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
  await writeFile(join(out,'page-states.json'),JSON.stringify(record,null,2)+'\n');
}
try{await visit();}finally{for(const tab of tabs.reverse())await tab.close();}
