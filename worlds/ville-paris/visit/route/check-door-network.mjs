// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFile,rename,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {click} from './s6-browser-controls.mjs';

function observeUI(actor){
  const page=window.doorNetwork={keys:[],clicks:[],pressed:false};
  doorRead.networkActor=BigInt(actor);
  doorRead.networkRemote=[];
  const now=()=>performance.timeOrigin+performance.now();
  for(const name of ['keydown','keyup'])document.addEventListener(name,e=>{
    if(e.code!=='KeyW')return;
    page.keys.push({name,trusted:e.isTrusted,atUnixMs:now(),target:e.target.id});
    page.pressed=name==='keydown';
  },true);
  document.querySelector('#door-action').addEventListener('click',e=>{
    page.clicks.push({trusted:e.isTrusted,atUnixMs:now(),previous:doorRead.states.at(-1)?.revision});
  },true);
}
function sample(){
  return {atUnixMs:performance.timeOrigin+performance.now(),session:scopeProbe.sessions.at(-1),actor:scopeProbe.actor,
    principal:scopeProbe.identity,pose:scopeProbe.pose,revision:doorRead.states.at(-1)?.revision,
    walkSend:new URL(location.href).searchParams.get('walk-send'),transport:doorRead.transport,pressed:doorNetwork.pressed,visible:document.visibilityState,
    drawnAngle:doorRead.mesh?.angle_deg,remotePose:doorRead.networkRemote.at(-1)};
}
async function waitFile(path,timeout=10000){
  const until=Date.now()+timeout;
  while(Date.now()<until){
    try{return JSON.parse(await readFile(path,'utf8'));}
    catch(err){if(err.code!=='ENOENT')throw err;}
    await delay(15);
  }
  throw Error('Timed out waiting for '+path);
}
const output=(path,data)=>writeFile(path,JSON.stringify(data,null,2)+'\n');
// This check also operates on the serialized client receipt, after Chromium exits.
export function checkHeldKeys(record){
  for(const press of record.presses){
    const keys=record.keys.filter(k=>k.atUnixMs>=press.downAtUnixMs && k.atUnixMs<=press.upAtUnixMs);
    assert.deepEqual(keys.map(k=>[k.name,k.trusted,k.target]),[['keydown',true,'walk'],['keyup',true,'walk']]);
    const click=record.clicks.find(c=>c.revision===press.opening);
    assert(click && keys[0].atUnixMs<click.atUnixMs && click.atUnixMs<keys[1].atUnixMs);
  }
}
export async function exerciseDoorNetwork({walker,operator,walk,observer,door,geometry,out,state,mode,transport,region,manifest,walkSend}){
  const actor=await walker.evaluate('scopeProbe.actor');
  const walk_steps_type=await walker.evaluate('doorRead.walkStepsType');
  assert(Number.isInteger(walk_steps_type)&&walk_steps_type>0);
  for(const tab of [walker,operator])await tab.evaluate('('+observeUI.toString()+')('+JSON.stringify(actor)+')');
  const [w,o]=await Promise.all([walker,operator].map(t=>t.evaluate('('+sample.toString()+')()')));
  assert.equal(w.walkSend,walkSend);assert.equal(o.walkSend,null);
  assert.notEqual(w.session,o.session);assert.notEqual(w.principal,o.principal);
  assert.equal(w.transport,transport);assert.equal(o.transport,transport);
  const authority=(await state(walker,0)).states[0];
  assert.equal(authority.owner,region);assert.equal(authority.id,door.id);
  const hinge=geometry.hinge_m,ends=geometry.panel_corners_m,thickness=door.size[2],width=door.size[0];
  const vector=end=>[(end[0]-hinge[0])/width,(end[2]-hinge[2])/width];
  const normal=vector(ends.open[1]),along=vector(ends.closed[1]),widthMid=width/2,clearance=.3+thickness/2;
  const coords=pose=>{
    const x=pose.x-hinge[0],z=pose.z-hinge[2];return {along:x*along[0]+z*along[1],normal:x*normal[0]+z*normal[1]};
  };
  const fromDoor=(u,n)=>[hinge[0]+along[0]*u+normal[0]*n,hinge[2]+along[1]*u+normal[1]*n];
  const snapshot=t=>t.evaluate('('+sample.toString()+')()');
  const r={manifest,mode,transport,actor,walk_steps_type,entity:authority.entity,revision:0,owner:region,epoch:authority.epoch,
    walkSend:{walker:w.walkSend,operator:o.walkSend},transports:{walker:w.transport,operator:o.transport},principals:{walker:w.principal,operator:o.principal},
    sessions:{walker:w.session,operator:o.session},hinge,alongXZ:along,normalXZ:normal,width,thickness,clearance,
    markers:[],clicks:[],presses:[]};
  const save=()=>output(join(out,'network-progress.json'),r);
  async function mark(name){
    const [a,b]=await Promise.all([snapshot(walker),snapshot(operator)]);
    const row={name,atUnixMs:a.atUnixMs,walker:a,operator:b};r.markers.push(row);await save();return row;
  }
  async function waitFoot(predicate,description,limit=14000){
    const end=Date.now()+limit;let s,c;
    while(Date.now()<end){
      s=await snapshot(walker);c=coords(s.pose);
      if(predicate(c,s))return {...s,local:c};
      await delay(25);
    }
    throw Error('Foot did not '+description+': '+JSON.stringify([s,c]));
  }
  async function operatorClick(revision,cut=false){
    await operator.evaluate("document.querySelector('#door-action').scrollIntoView({block:'center'})");
    await operator.waitFor("!document.querySelector('#door-action').disabled");
    await click(operator,'#door-action');
    const row=await state(operator,revision);
    await operator.waitFor('doorRead.answers.some(a=>a.status===1&&a.revision==='+JSON.stringify(String(revision))+')');
    const event=await operator.evaluate('doorNetwork.clicks.at(-1)'),receipt=await operator.evaluate('doorRead.answers.at(-1)');
    assert.equal(event.previous,String(revision-1));assert(event.trusted);
    const opState=row.states.at(-1);
    const op={revision,atUnixMs:event.atUnixMs,receipt,operatorObservedAtUnixMs:opState.atUnixMs};
    r.clicks.push(op);r.revision=revision;
    if(!cut){
      const walkerState=(await state(walker,revision)).states.at(-1);
      op.walkerObservedAtUnixMs=walkerState.atUnixMs;
    }
    await save();return op;
  }
  async function pressure(side,opening,sign,cut){
    const start=await snapshot(walker);
    await walk.aim([start.pose.x+3*sign*normal[0],start.pose.z+3*sign*normal[1]]);
    await walker.evaluate("document.querySelector('#walk').focus()");
    await mark(side+'-before-key');
    await walk.keys(['W']);
    const down=await walker.evaluate('doorNetwork.keys.at(-1)');
    assert(down.trusted&&down.name==='keydown'&&down.target==='walk');
    const press={side,opening,downAtUnixMs:down.atUnixMs,normalXZ:normal.map(v=>sign*v)};
    r.presses.push(press);
    try{
      const blocked=await waitFoot((c,s)=>s.pressed&&Math.abs(-sign*c.normal-clearance)<.012,'reach held '+side+' face');
      await delay(400);
      const held=await waitFoot((c,s)=>s.pressed&&BigInt(s.pose.applied)>BigInt(blocked.pose.applied)
        &&Math.abs(-sign*c.normal-clearance)<.012,'confirm a second blocked input');
      assert(held.local.along>.22&&held.local.along<width-.22);
      press.blocked=held;await mark(side+'-blocked');
      if(cut){
        const request=join(out,'cut-request.json');
        await output(request+'.tmp',{atUnixMs:Date.now(),walkerSession:w.session,actor,revision:opening-1});
        await rename(request+'.tmp',request);
        r.cutHeld=await waitFile(join(out,'cut-held.json'));
        await mark('cut-held');
      }
      const op=await operatorClick(opening,cut);
      const committed=await mark(side+'-operator-confirmed');
      assert(committed.walker.pressed,'walker released movement before the operator response');
      if(cut){
        assert.equal(committed.walker.revision,String(opening-1),'walker already observed the new door before the cut ended');
        r.cutEnded=await waitFile(join(out,'cut-ended.json'));await mark('cut-ended');
        op.walkerObservedAtUnixMs=(await state(walker,opening)).states.at(-1).atUnixMs;
      }
      press.crossed=await waitFoot((c,s)=>s.pressed&&c.normal*sign>.72,'cross '+side+' under held pressure');
    }finally{await walk.keys([]);}
    const up=await walker.evaluate('doorNetwork.keys.at(-1)');
    assert(up.trusted&&up.name==='keyup');press.upAtUnixMs=up.atUnixMs;
    assert(press.downAtUnixMs<r.clicks.at(-1).atUnixMs && r.clicks.at(-1).atUnixMs<press.upAtUnixMs);
    await mark(side+'-released');
  }
  await walk.go(fromDoor(widthMid,-1.0));
  r.observer=await observer.arm(walker);await observer.begin(walker);
  try{
    await pressure('street',1,1,false);
    await operatorClick(2);await mark('closed-in-courtyard');
    await pressure('courtyard',3,-1,true);
    await operatorClick(4);await mark('closed-on-street');
    await delay(650);await mark('final');
  }finally{
    await walk.keys([]);
    const trace=await observer.end(walker);await output(join(out,'network-trace.json'),trace);await save();
  }
  const [walkerState,otherState]=await Promise.all([state(walker,4),state(operator,4)]);
  r.states={walker:walkerState.states,operator:otherState.states};
  for(const row of [walkerState,otherState]){
    assert.deepEqual(row.states.map(s=>[s.entity,s.owner,s.epoch,s.revision,s.open]),
      Array.from({length:5},(_,i)=>[r.entity,region,r.epoch,String(i),i%2===1]));
    assert.equal(row.session.length,1);assert.equal(row.manifest,manifest);
  }
  assert.equal(walkerState.actions.length,0);assert.equal(walkerState.clicks.length,0);
  assert.equal(otherState.actions.length,4);assert.deepEqual(otherState.clicks,[true,true,true,true]);
  assert.deepEqual(otherState.answers.map(a=>[a.status,a.revision]),[1,2,3,4].map(n=>[1,String(n)]));
  r.keys=await walker.evaluate('doorNetwork.keys');r.operatorActions=otherState.actions;
  r.peerViews={operator:await operator.evaluate('doorRead.networkRemote'),walker:await walker.evaluate('doorRead.networkRemote')};
  checkHeldKeys(r);
  await output(join(out,'network-client.json'),r);
  await output(join(out,'page-states.json'),{entity:r.entity,mode,manifest_sha256:manifest,history:otherState.states,
    session:o.session,witness:{history:walkerState.states,session:w.session},receipts:otherState.answers});
}
