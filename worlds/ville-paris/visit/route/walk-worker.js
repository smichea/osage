// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {connect,World,types,components,v0} from '@osage/sdk';
import {create,createFileRegistry,fromBinary,toBinary} from '@bufbuild/protobuf';
import {bollardSession} from './bollard-session.js';
import {bollardPlacement} from './bollard-pose.js';
import {createWalker} from './walker.js';
import {DoorPanelState} from './door-motion.js';
import {FootstepCadence,WalkPrediction,stepTime} from './prediction.js';

let session, world, who, actor, grant, pose, stepSchema, poseSchema, stepId;
let walker, prediction, walkOptions, enabled=false, timer, next, offsetTime;
let bollard, bollardShape, bollardRow, placeBollard;
let doorSchema, doorEntity;
// Replication can start before the collision mesh finishes loading.
const panel=new DoorPanelState();
function observeDoor(events) {
  if (!world) return;
  panel.announce(Boolean(doorSchema && world.typeId('paris.door/1')));
  if (!panel.available) return;
  // The scene geometry and the initial scope snapshot may arrive in either
  // order. Read the worker's own replica before reconciling that packet's pose.
  const ids=events ? events.filter(e=>e.kind!=='changed' || e.typeName==='paris.door/1').map(e=>e.entity) :
    world.entities();
  for (const id of ids) {
    const row=world.get(id,'paris.door/1',doorSchema);
    if (row?.id==='grenelle-door') {
      doorEntity=id;
      panel.observe(row,id);
    } else if (id===doorEntity) {
      doorEntity=undefined;
      panel.observe(undefined);
    }
  }
}
function installBollard() {
  if (!walker || !bollardShape) return;
  placeBollard = bollardPlacement(walker,bollardShape);
  placeBollard(bollardRow);
}
let closing=false;
let input={forward:0,right:0,heading:0}, travelled=0, outstanding=false, dirty=false;
const period=stepTime*1000;
const cadence=new FootstepCadence();
let footstepLink;
function bindFootsteps(link) {
  footstepLink?.port.close();
  cadence.reset();
  footstepLink=link;
  if (!link) return;
  link.pending=new Set();
  link.port.onmessage=({data})=>{
    if(data.type==='rendered' && data.generation===link.generation) link.pending.delete(data.id);
  };
}
const post=(type,data)=>self.postMessage({type,data});
let offered;
function publish() {
  if (!prediction) return;
  if(outstanding){dirty=true;return;}
  // Sample before display() can retire the final correction. Only an
  // observed sweep waits for the page to consume this display point.
  const recovery=prediction.lastDisplay && prediction.recovery;
  const swept=Boolean(recovery);
  const now=performance.now(),display=prediction.display((now-offsetTime)/1000);
  offsetTime=now;
  if(swept) offered={prediction,recovery,display,pose:prediction.lastPose};
  post('pose',{actor,display,travelled,swept});
  outstanding=true;dirty=false;
}
function tick() {
  if(!enabled || !prediction) return;
  const now=performance.now();
  if(now>=next) {
    const before=prediction.position;
    // Respect the same 100 ms catch-up ceiling and 60 Hz physical timestep as the page.
    next=Math.max(next,now-5*period);
    while(next<=now){
      const from=prediction.position;
      prediction.step(input);
      if (footstepLink && footstepLink.actor===actor) {
        const id=cadence.advance(from,prediction.position,input.forward || input.right);
        if (id && footstepLink.pending.size<32) {
          footstepLink.pending.add(id);
          footstepLink.port.postMessage({id,speed:cadence.speed,material:cadence.material,generation:footstepLink.generation,
            atUnixMs:performance.timeOrigin+performance.now()});
        }
      }
      next+=period;
    }
    if(prediction.pacer)next+=prediction.pacer.workerDelayMs(prediction,input);
    const after=prediction.position;
    travelled+=Math.hypot(after.x-before.x,after.z-before.z);
    prediction.send({sendWalk(entity,first,steps) {
      const bytes=toBinary(stepSchema,create(stepSchema,{first,steps}));
      session.sendIntent(first+BigInt(steps.length)-1n,entity,stepId,bytes);
    }});
    publish();
  }
  timer=setTimeout(tick,Math.max(1,next-performance.now()));
}
function schedule() {
  clearTimeout(timer);
  if(enabled && prediction){next=performance.now()+period;timer=setTimeout(tick,period);}
}
function activate() {
  if(walker && pose && actor!==undefined && actor===grant) {
    if(prediction?.entity===actor) return;
    cadence.reset();
    prediction=new WalkPrediction(walker,actor,pose,walkOptions);
    offsetTime=performance.now();travelled=0;publish();
  } else prediction=undefined;
  schedule();
}
function envelope(e) {
  const events=world.apply(e);
  observeDoor(events);
  bollard?.update(events);
  if(events.some(ev=>ev.kind!=='changed' || ev.typeName===types.controller)) {
    const mine=who ? world.controlledBy(who) : undefined;
    if(actor!==mine){actor=mine;pose=undefined;activate();}
  }
  if(actor!==undefined && events.some(ev=>ev.entity===actor && (ev.kind==='entered' ||
      ev.typeName==='paris.walk_pose/1' || !pose && ev.typeName===types.transform))) {
    const feet=world.get(actor,types.transform,components.TransformSchema)?.translation;
    pose=world.get(actor,'paris.walk_pose/1',poseSchema) ?? (feet && {applied:0n,...feet});
    if(pose && prediction) {prediction.reconcile(pose);publish();}
    else activate();
  }
  post('envelope',e);
}
async function open({url,hello,options}) {
  session=await connect(url,hello,options);
  const files=session.welcome.schemas.descriptors.file;
  const registry=createFileRegistry(files.find(f=>f.package==='paris.v1'),n=>files.find(f=>f.name===n));
  world=new World(session.welcome);
  doorSchema=registry.getMessage('paris.v1.DoorState');
  observeDoor();
  bollard = bollardSession(world,session,name=>registry.getMessage(name),row=>{
    bollardRow = row;
    placeBollard?.(row);
  });
  stepSchema=registry.getMessage('paris.v1.WalkSteps');poseSchema=registry.getMessage('paris.v1.WalkPose');
  stepId=world.typeId('paris.walk_steps/1');who=session.welcome.identity?.perWorldId;
  post('welcome',{welcome:session.welcome,transport:session.transport,footstepPort:true,doorPanel:true});
  session.onMessage(envelope);
  await session.closed();
  clearTimeout(timer);bindFootsteps(undefined);post('closed');
}
self.onmessage=async({data:{type,data}})=>{
  try {
    if(type==='open') await open(data);
    if(type==='scene'){walker=await createWalker(data.path,data.mesh,data.doorShape,panel);observeDoor();walkOptions={pace:data.pace,initialRecovery:data.initialRecovery,confirmedIdle:data.confirmedIdle,twoPackets:data.twoPackets,pacedSuffix:data.pacedSuffix,pacedFullPrefix:data.pacedFullPrefix,admittedPrefix:data.admittedPrefix};installBollard();activate();}
    if(type==='bollardShape'){bollardShape=data;installBollard();}
    if(type==='grant'){grant=data;activate();}
    if(type==='input') input=data;
    if(type==='footstepPort') bindFootsteps(data);
    if(type==='enabled' && enabled!==data){enabled=data;schedule();}
    if(type==='poseRead') {
      if(data && offered && offered.prediction===prediction)
        prediction.clipDisplay(offered,data);
      offered=undefined;
      outstanding=false;
      if(dirty) publish();
    }
    if(type==='send'){
      const m=fromBinary(v0.ClientMessageSchema,data.bytes).message;
      if(m.case==='intent') throw Error('Double producteur de marche.');
      if(m.case==='goodbye') {
        if(!closing) session.close();
        closing=true;
      } else session.send(m);
    }
    if(type==='close' && session && !closing){closing=true;session.close();}
  } catch(error){clearTimeout(timer);post('error',{message:error.message,reason:error.reason});}
};
