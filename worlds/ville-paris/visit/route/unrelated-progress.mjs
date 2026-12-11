// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {setTimeout as pause} from 'node:timers/promises';

// Installed before join. Every timestamp below uses that document's monotonic clock.
export async function installProgress(reference) {
  const {create,toBinary}=await import('@bufbuild/protobuf');
  const p=doorTrial;
  let session,registry,world,replaying=false;
  p.progress={joined:0,welcome:null,firstEnter:null,firstOwn:null,poses:[],inputs:{},sentAt:{},watch:null,watchChanges:[],membership:[],timeline:[],
    currentTick(){return String(world.tick);},
    present(){return this.watch!==null && [...world.entities()].includes(BigInt(this.watch));},
    welcomed(s,w,r){session=s;world=w;registry=r;this.welcome=performance.now();},
    received(m,changes,actor,w,r) {
      if(m.case==='entityEnter')this.firstEnter??=performance.now();
      if(this.watch && changes.some(e=>String(e.entity)===this.watch)) {
        for(const e of changes)if(String(e.entity)===this.watch && (e.kind==='left'||e.kind==='entered')) {
          const event={at:performance.now(),kind:e.kind};
          this.membership.push(event);
          this.timeline.push({...event,sequence:this.timeline.length+1,lastDatagramTick:String(w.tick),
            snapshotTick:m.case==='entityEnter' && m.value.snapshotTick!==undefined?String(m.value.snapshotTick):null});
        }
        const v=w.get(BigInt(this.watch),'paris.walk_pose/1',r.getMessage('paris.v1.WalkPose'));
        const pose=v?{applied:String(v.applied),x:v.x,y:v.y,z:v.z}:null;
        if(JSON.stringify(this.watchChanges.at(-1)?.pose)!==JSON.stringify(pose))
          this.watchChanges.push({at:performance.now(),pose});
      }
      if(!actor || !changes.some(e=>String(e.entity)===actor))return;
      const v=w.get(BigInt(actor),'paris.walk_pose/1',r.getMessage('paris.v1.WalkPose'));
      if(!v || this.poses.at(-1)?.applied===String(v.applied))return;
      this.firstOwn??=performance.now();
      this.poses.push({at:performance.now(),applied:String(v.applied),x:v.x,y:v.y,z:v.z});
    },
    outgoing(_actor,_last,packet) {
      if(reference)return replaying;
      for(const [i,s] of packet.steps.entries()) {
        const id=String(packet.first+BigInt(i));
        this.sentAt[id]??=performance.now();
        this.inputs[id]??={forward:s.forward,right:s.right,heading:s.heading,run:s.run};
      }
      return true;
    },
    sendReference(first,steps) {
      if(!reference)throw Error('only the independent reference accepts replay');
      const schema=registry.getMessage('paris.v1.WalkSteps');
      const bytes=toBinary(schema,create(schema,{first:BigInt(first),steps}));
      replaying=true;
      try {session.sendIntent(BigInt(first+steps.length-1),BigInt(p.actor),world.typeId('paris.walk_steps/1'),bytes);}
      finally {replaying=false;}
    }
  };
}

export async function healthyProjection(phase,observer,actor,save,barrier) {
  await barrier('healthy-'+phase+'-start');
  const configure=()=>{const p=doorTrial; p.progress.membership=[];p.progress.watchChanges=[];
    return {at:performance.now(),present:p.progress.present()};};
  await observer.evaluate('doorTrial.progress.watch='+JSON.stringify(actor));
  const start=await observer.evaluate('('+configure.toString()+')()');
  await save('healthy-'+phase+'-armed',start);
  const clock=await barrier('healthy-'+phase+'-finished');
  const end=await observed(observer);
  let present=start.present,previous=start.at,absentMs=0;
  for(const event of end.membership) {
    if(!present)absentMs+=event.at-previous;
    previous=event.at;
    present=event.kind==='entered';
  }
  if(!present)absentMs+=end.now-previous;
  assert.equal(present,end.present,'entity stream and membership at end of observation agree');
  const result={clock,start,end:{at:end.now,present:end.present},absentMs,events:end.membership};
  await save('healthy-'+phase+'.json',result);
  await observer.evaluate('doorTrial.progress.membership=[];doorTrial.progress.watchChanges=[]');
  return result;
}

async function observed(tab) {
  return tab.evaluate(`(()=>{const p=doorTrial,d=p.progress;
    return {now:performance.now(),joined:d.joined,welcome:d.welcome,firstEnter:d.firstEnter,firstOwn:d.firstOwn,poses:d.poses,
      actor:p.actor,session:p.sessions[0],present:d.present(),moving:p.moving,seen:p.poses,watched:d.watchChanges,membership:d.membership};})()`);
}
async function move(tab) {
  await tab.call('Page.bringToFront');
  await tab.evaluate("document.querySelector('#walk').focus()");
  const key={key:'ArrowUp',code:'ArrowUp',windowsVirtualKeyCode:38};
  try {
    await tab.call('Input.dispatchKeyEvent',{type:'keyDown',...key});
    await tab.waitFor('doorTrial.moving.length>0');
  } finally {await tab.call('Input.dispatchKeyEvent',{type:'keyUp',...key});}
  const input=await tab.evaluate('doorTrial.moving[0]');
  assert(input && await tab.evaluate("doorTrial.trusted.some(e=>e.event==='keydown' && e.trusted && e.code==='ArrowUp')"));
  return input;
}
async function applied(tab,input,before) {
  const x=JSON.stringify(before.x),z=JSON.stringify(before.z),threshold=JSON.stringify(input.moved);
  await tab.waitFor(`doorTrial.progress.poses.some(p=>BigInt(p.applied)>=BigInt(${threshold}) && Math.hypot(p.x-(${x}),p.z-(${z}))>.005)`);
  const d=await observed(tab);
  const pose=d.poses.find(p=>BigInt(p.applied)>=BigInt(input.moved) && Math.hypot(p.x-before.x,p.z-before.z)>.005);
  assert.equal(input.actor,d.actor);
  const sentAt=await tab.evaluate('doorTrial.progress.sentAt['+JSON.stringify(input.moved)+']');
  assert(Number.isFinite(sentAt) && pose.at>=sentAt);
  return {input,before,pose,sentAt,confirmedAfterMs:pose.at-sentAt};
}

export async function progressWhileStopped({a,b,observer,actor,baseline,held,mode,open,prepared,submitVisit,regionB,ticketNew,ticketA,snapshot,save,barrier}) {
  for(const tab of [a,b,observer])await tab.evaluate('doorTrial.progress.watch='+JSON.stringify(actor));
  const old=await observed(b);
  const residentStart=old.seen[old.actor];
  const contestedInput=await move(a);
  const residentInput=await move(b);
  const newcomer=prepared?await submitVisit(prepared,ticketNew,false):await open(regionB,ticketNew,{awaitScene:false});
  await newcomer.waitFor('doorTrial.progress.welcome!==null');
  const newAtWelcome=await observed(newcomer);
  let newInput,newStart,newMotion,residentMotion;
  if(mode==='control') {
    await pause(1500);
    const check=await observed(newcomer);
    assert.equal(check.firstEnter,null);assert.equal(check.firstOwn,null);assert.equal(check.moving.length,0);
    assert.deepEqual((await observed(b)).seen[old.actor],residentStart);
  } else {
    await newcomer.waitFor('doorTrial.progress.firstOwn!==null && doorTrial.frames>0');
    const check=await observed(newcomer);
    newStart=check.seen[check.actor];
    newInput=await move(newcomer);
    newMotion=await applied(newcomer,newInput,newStart);
    residentMotion=await applied(b,residentInput,residentStart);
  }
  if(mode==='candidate') {
    for(const motion of [residentMotion,newMotion]) {
      await observer.waitFor('BigInt(doorTrial.poses['+JSON.stringify(motion.input.actor)+']?.applied??0)>=BigInt('+JSON.stringify(motion.input.moved)+')');
    }
  }
  const peerHeld=await observed(observer),aHeld=await observed(a);
  assert.equal(aHeld.actor,actor);
  assert.deepEqual(aHeld.seen[actor],baseline);
  const residentHeld=await observed(b);
  for(const view of [peerHeld,residentHeld,aHeld]) {
    if(view.seen[actor])assert.deepEqual(view.seen[actor],baseline);
    for(const event of view.watched)if(event.pose)assert.deepEqual(event.pose,baseline);
  }
  if(mode==='candidate') {
    for(const motion of [residentMotion,newMotion]) {
      const seen=peerHeld.seen[motion.input.actor];
      assert(seen && BigInt(seen.applied)>=BigInt(motion.input.moved));
      assert(Math.hypot(seen.x-motion.before.x,seen.z-motion.before.z)>.005);
    }
  }
  const newHeld=await observed(newcomer);
  await save('page-during.json',{actor,held,baseline,contestedInput,mode,residentInput,residentMotion,
    newcomer:newHeld,newAtWelcome,newMotion,peerHeld,residentHeld,aHeld});
  await barrier('resumed');
  if(mode==='control') {
    await newcomer.waitFor('doorTrial.progress.firstOwn!==null && doorTrial.frames>0');
    const check=await observed(newcomer);newStart=check.seen[check.actor];
    newInput=await move(newcomer);newMotion=await applied(newcomer,newInput,newStart);
    residentMotion=await applied(b,residentInput,residentStart);
  }
  const newcomerState=await observed(newcomer),spectator=await observed(observer);
  assert.equal(newcomerState.session.principal,'browser-new');
  assert.equal(new Set([actor,old.actor,spectator.actor,newcomerState.actor]).size,4);
  assert.equal(new Set([old.session.session,spectator.session.session,newcomerState.session.session]).size,3);
  assert.equal((await observed(b)).session.session,old.session.session);
  const restored=await applied(a,contestedInput,baseline);
  assert.equal((await observed(a)).session.session,held.homeSession);
  const reference=await open('ws://127.0.0.1:7882',ticketA,{reference:true});
  await reference.waitFor('doorTrial.actor');
  await a.waitFor('Number(doorTrial.poses[doorTrial.actor].applied)===Math.max(...Object.keys(doorTrial.progress.inputs).map(Number))');
  const settled=(await observed(a)).seen[actor];
  const stream=await a.evaluate('doorTrial.progress.inputs');
  const last=Number(settled.applied);
  const expected=[...Array(last)].map((_,i)=>{assert(stream[i+1]);return stream[i+1];});
  const firstMovingAck=Number(restored.pose.applied);
  const referenceChecks=[];
  let first=1;
  for(const limit of new Set([firstMovingAck,last])) {
    while(first<=limit) {
      const end=Math.min(first+15,limit);
      const chunk=expected.slice(first-1,end);
      for(let n=0;n<40;n++) {
        await reference.evaluate('doorTrial.progress.sendReference('+first+','+JSON.stringify(chunk)+')');
        await pause(45);
        if(await reference.evaluate('BigInt(doorTrial.poses[doorTrial.actor]?.applied??0)>='+end+'n'))break;
      }
      await reference.waitFor('BigInt(doorTrial.poses[doorTrial.actor]?.applied??0)>='+end+'n');
      first=end+1;
    }
    const r=await observed(reference);
    const {at,...firstApplied}=restored.pose;
    const expectedPose=limit===firstMovingAck?firstApplied:settled;
    assert.deepEqual(r.seen[r.actor],expectedPose,'single-region replay must agree at the same applied sequence');
    referenceChecks.push({actor:r.actor,pose:expectedPose});
  }
  const healthyAfter=await healthyProjection('after',observer,actor,save,barrier);
  const finish=await Promise.all([a,b,observer,newcomer].map(snapshot));
  const projected=finish[2].poses[actor]??null;
  await save('page-after.json',{actor,baseline,restored,residentMotion,newMotion,newcomer:await observed(newcomer),
    settled,healthyAfter,projected,reference:{checks:referenceChecks,inputs:expected},after:finish});
}
