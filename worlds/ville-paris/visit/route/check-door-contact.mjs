// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

export async function measureContact({writer,reader,walk,observer,door,geometry,court,toggle,state,out,recovery=false}){
  const line=geometry.panel_corners_m.closed,hinge=line[0],length=door.size[0];
  const unit=(a,b)=>[a[0]-b[0],a[2]-b[2]].map(v=>v/length);
  const along=unit(line[1],hinge),normal=unit(geometry.panel_corners_m.open[1],hinge);
  const local=([x,,z])=>[(x-hinge[0])*along[0]+(z-hinge[2])*along[1],
    (x-hinge[0])*normal[0]+(z-hinge[2])*normal[1]];
  const world=([u,n])=>[hinge[0]+u*along[0]+n*normal[0],hinge[2]+u*along[1]+n*normal[1]];
  const midpoint=length/2;
  const record={observer:await observer.arm(writer),hinge,length,thickness:door.size[2],along,normal,observations:[]};
  const save=()=>writeFile(join(out,'door-contact.json'),JSON.stringify(record,null,2)+'\n');
  const position=async()=>writer.evaluate('({p:scopeProbe.pose,yaw:scopeProbe.camera.yaw,eye:scopeProbe.camera.eye})');
  const coords=p=>local([p.x,p.y,p.z]);
  const focus=()=>writer.evaluate("document.querySelector('#walk').focus()");
  function keysToward(yaw,dx,dz){
    const f=-dx*Math.sin(yaw)-dz*Math.cos(yaw),r=dx*Math.cos(yaw)-dz*Math.sin(yaw);
    const a=Math.round(Math.atan2(r,f)/(Math.PI/4)),keys=[];
    if(Math.abs(a)<=1)keys.push('W');if(Math.abs(a)>=3)keys.push('S');
    if(a>0&&a<4)keys.push('D');if(a<0&&a> -4)keys.push('A');
    return keys;
  }
  async function go(goal,tolerance=.12){
    await focus();const target=world(goal),until=Date.now()+25000,route=[];
    try{
      while(Date.now()<until){
        const {p,yaw}=await position(),dx=target[0]-p.x,dz=target[1]-p.z,distance=Math.hypot(dx,dz);
        route.push({at:coords(p),applied:p.applied,yaw});
        if(distance<tolerance)return;
        // A page can already have multiple input blocks in flight. Pulse the keys,
        // release them and let the real confirmed foot settle before steering again.
        const start=p.applied;
        await walk.keys(keysToward(yaw,dx,dz));
        await delay(Math.max(35,Math.min(240,400*distance)));
        await walk.keys([]);
        const settle=Date.now()+2000;
        let previous=null,stable=0;
        while(Date.now()<settle){
          await delay(70);
          const {p:now}=await position();
          if(now.applied!==start&&now.x===previous?.x&&now.z===previous?.z)stable++;
          else stable=0;
          if(stable>=3)break;
          previous=now;
        }
      }
      throw Error('could not reach door coordinates '+goal+' from '+JSON.stringify(route));
    }finally{await walk.keys([]);}
  }
  async function press(label,rev,axis,sign){
    const start=await position(),before=coords(start.p);
    // Aim a few metres along the panel's true finite normal, so W sends no drift along it.
    const dir=axis===1?normal:along;
    await walk.aim([start.p.x+3*dir[0]*sign,start.p.z+3*dir[1]*sign]);
    await focus();await observer.begin(writer);
    try{
      await walk.keys(['W']);await delay(2000);
    }finally{await walk.keys([]);}
    await delay(320);
    const trace=await observer.end(writer),after=await position();
    const bySeq=new Map(trace.steps.filter(s=>s.forward||s.right).map(s=>[s.seq,s]));
    const matched=trace.acks.filter(a=>bySeq.has(a.seq)).map(a=>{
      const s=bySeq.get(a.seq);return {seq:a.seq,predicted:local(s.after),confirmed:local(a.feet)};
    });
    const progress=axis===1?value=>-sign*value[1]:value=>value[0];
    const minimum=.30+door.size[2]/2;
    const tail=matched.slice(-6);
    const row={label,revision:rev,before,after:coords(after.p),sdk:after.p,matched,trace,
      targetCentreToPlaneM:minimum,terminal:tail.map(s=>({seq:s.seq,
        predictedM:progress(s.predicted),confirmedM:progress(s.confirmed)}))};
    record.observations.push(row);await save();
    assert(matched.length>=12,'insufficient acknowledgements paired with fresh input '+label);
    for(const {predicted,confirmed} of matched){
      for(const sample of [predicted,confirmed]){
        assert(progress(sample)>=minimum-.015,label+' crossed the sheet at '+sample);
        const edge=sample[1-axis];
        assert(edge>.18&&edge<length-.18,label+' reached the end of the sheet at '+sample);
      }
    }
    for(const tail of matched.slice(-6)){
      for(const sample of [tail.predicted,tail.confirmed])
        assert(Math.abs(progress(sample)-minimum)<.025,label+' failed to reach the leaf at '+sample);
    }
  }
  await go([midpoint,-.78]);await press('street-face',0,1,1);
  await toggle(1);await go([midpoint,.98]);
  const admissionCue=await writer.evaluate("document.querySelector('#courtyard-guidance')?.textContent");
  assert.match(admissionCue,/Retour vers le pont · Cour rejointe ·/,'authoritative street-to-courtyard passage did not advance the visit');
  const admissionPose=await position();
  const toArrival=Math.hypot(admissionPose.p.x-court.arrival_xz[0],admissionPose.p.z-court.arrival_xz[1]);
  assert(toArrival>1,'admission cue was not triggered by arrival or crossing at the actual door');
  record.admission={pose:admissionPose.p,cue:admissionCue,remainingToArrivalM:toArrival};await save();
  await press('open-leaf-side',1,0,-1);
  await go([midpoint,.98]);await toggle(2);await press('courtyard-face',2,1,-1);
  await toggle(3);
  let idle,preclose;
  for(let attempt=0;attempt<3;attempt++){
    await go([midpoint,.065],.075);
    idle=await observer.waitForIdle(writer);
    preclose=coords((await position()).p);
    if(Math.abs(preclose[1])<.16)break;
  }
  assert(Math.abs(preclose[1])<.16,'resident did not occupy the closing volume');
  await observer.begin(writer);await toggle(4);await delay(420);
  const stationary=await observer.end(writer),at=await position(),inside=coords(at.p);
  record.occupant={preclose,at:inside,atSDK:at.p,idle,stationary};await save();
  assert(stationary.steps.length && stationary.acks.length,'missing both sides of stationary close');
  for(const sample of [...stationary.steps.map(s=>s.after),...stationary.acks.map(a=>a.feet)]){
    const [u,n]=local(sample);assert(Math.hypot(inside[0]-u,inside[1]-n)<.06,'movement without input during closing');
  }
  assert(Math.hypot(inside[0]-preclose[0],inside[1]-preclose[1])<.06,'closing teleported occupant');
  const side=inside[1]<0?-1:1;
  await observer.begin(writer);await go([midpoint,side*.75]);
  record.occupant.escape=await observer.end(writer);
  record.occupant.after=coords((await position()).p);
  assert(record.occupant.escape.steps.some(s=>Math.sign(local(s.after)[1])===side && Math.abs(local(s.after)[1])>.45));
  assert(record.occupant.escape.acks.some(a=>Math.sign(local(a.feet)[1])===side && Math.abs(local(a.feet)[1])>.45));
  const a=await state(writer,4),b=await state(reader,4);
  for(const s of [a,b])assert.deepEqual(s.states.map(x=>[x.entity,x.revision,x.open]),
    Array.from({length:5},(_,i)=>[a.states[0].entity,String(i),i%2===1]));
  assert.equal(a.session.length,1);assert.equal(b.session.length,1);assert.notEqual(a.session[0],b.session[0]);
  assert.notEqual(a.principal,b.principal);assert.equal(a.manifest,b.manifest);
  for(const sample of [...a.states,...b.states]){
    assert.equal(sample.id,door.id);assert.equal(sample.epoch,'1');
    assert.equal(sample.owner,a.states[0].owner);
  }
  const [operator,witness]=recovery?[b,a]:[a,b];
  assert.deepEqual(operator.clicks,[true,true,true,true]);assert.deepEqual(witness.clicks,[]);
  assert.equal(operator.actions.length,4);assert.equal(witness.actions.length,0);
  assert(operator.answers.every(x=>x.status===1));assert.equal(operator.answers.length,4);
  assert.equal(witness.answers.length,0);
  record.session=a.session;record.entity=a.states[0].entity;record.trustedKeys=await writer.evaluate('scopeProbe.trustedKeys');assert(record.trustedKeys>0);
  await save();return {entity:record.entity,session:a.session[0],history:a.states,witness:{history:b.states,session:b.session[0]},receipts:operator.answers,operatorSession:operator.session[0]};
}
