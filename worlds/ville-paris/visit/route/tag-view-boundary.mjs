// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';
import {suspendIncomingTarget} from './tag-incoming-suspension.mjs';
import {targetKey} from './tag-target-page.mjs';

// Records only what Chromium drew. Distances are signed metres from a fixed
// cross-section of the route in the manifest's local coordinate system.
export function observeBoundary(line,position='origin') {
  const audit=court.boundary={};
  court.observeRender=frame=>{
    const now=performance.now(), enabled=!document.querySelector('#tag-action').disabled;
    if(!frame) {
      if(audit.waiting && audit.last && !audit.hidden && !enabled)
        audit.hidden={at:now,ageMs:now-audit.last.at,enabled,visible:court.scene.shapes.length,
          sceneStatus:document.querySelector('#status').textContent};
      return;
    }
    if(audit.last?.tick===frame.view)return;
    const [x,,z]=frame[position];
    const signed=(x-line.point[0])*line.normal[0]+(z-line.point[1])*line.normal[1];
    const row={tick:frame.view,x,z,signed,at:now,enabled,target:frame.player};
    if(!audit.first)audit.first=row;
    if(!audit.crossing && audit.last?.signed<0 && signed>=0)audit.crossing=[audit.last,row];
    audit.last=row;
    audit.hidden=undefined;
  };
}

export async function crossBoundary(config,waypoint,tab,shoot,original) {
  const {evaluate,waitFor,call}=tab;
  const cli=(cmd,...args)=>execFileSync(config.server,[cmd,config.journal,...args.map(String)],
    {encoding:'utf8',timeout:5000}).trim();
  const status=()=>JSON.parse(cli('walker-transfer-status'));
  const clock=async()=>Number(await readFile(config.clock,'utf8'));
  const movingTarget=config.targetBoundary;
  const sourceRegion=movingTarget ? 'B' : 'A', destinationRegion=movingTarget ? 'A' : 'B';
  const actor=movingTarget ? original.ui.target : original.shot.actor;
  const principal=await evaluate((movingTarget ? 'remote.session' : 'court.shooter')+'.welcome.identity.perWorldId');
  const connections=()=>evaluate('({shooter:String(court.shooter.welcome.sessionId),target:String(remote.session.welcome.sessionId),targetActor:court.target,shooterActor:court.attempts[0].actor,shooterPrincipal:court.shooter.welcome.identity.perWorldId,targetPrincipal:remote.session.welcome.identity.perWorldId,open:!court.shooterClosed&&!remote.closed})');
  const before=await connections(), previousScore=await evaluate('remote.score()');
  assert(before.open && before.shooter===original.shot.session);
  const length=Math.hypot(...waypoint.bridgeOffset), normal=waypoint.bridgeOffset.map(v=>v/length);
  // Keep the plane tied to the surveyed course path even if admission jitters.
  const planeMetres=movingTarget ? 95 : 0.5;
  const point=waypoint.goal.map((v,i)=>v-waypoint.bridgeOffset[i]+planeMetres*normal[i]);
  const line={point,normal};
  await evaluate('('+observeBoundary.toString()+')('+JSON.stringify(line)+','+JSON.stringify(movingTarget ? 'feet' : 'origin')+')');
  if(movingTarget)await evaluate('targetPage.walkingTarget.line='+JSON.stringify(line));
  await waitFor('court.boundary.first');
  assert((await evaluate('court.boundary.first.signed'))<0,'walker starts on source side');
  await evaluate("document.querySelector('#walk').focus()");
  const key=(type,code,key,virtual)=>call('Input.dispatchKeyEvent',{type,code,key,windowsVirtualKeyCode:virtual});
  const move=type=>movingTarget ? targetKey(tab,type) : key(type,'KeyW','w',87);
  await move('keyDown');
  try {await waitFor('court.boundary.crossing');} finally {await move('keyUp');}
  let targetMovement;
  if(movingTarget) {
    await waitFor('targetPage.walkingTarget.crossing');
    targetMovement=await evaluate('({poses:targetPage.walkingTarget.crossing,keys:targetPage.walkingTarget.keys.slice()})');
    const [a,b]=targetMovement.poses;
    assert(a.actor===actor && b.actor===actor && b.applied>a.applied);
    assert(a.signed<0 && b.signed>=0);
    assert(targetMovement.keys.length>=2 && targetMovement.keys.every(k=>k.trusted));
    await evaluate("focus();document.querySelector('#walk').focus()");
  }
  const crossing=await evaluate('court.boundary.crossing');
  assert(Number(crossing[1].tick)>Number(crossing[0].tick));
  const elapsedTicks=Number(crossing[1].tick)-Number(crossing[0].tick);
  assert(crossing[1].signed-crossing[0].signed<=elapsedTicks*1.4/30+0.015,
    'drawn displacement must fit the normal walk speed across the observed tick interval');
  const capture=await clock()+12, boundary=capture+1, first=boundary+1;
  await evaluate('court.boundary.waiting='+boundary);
  cli('transfer-walker',sourceRegion,destinationRegion,actor,principal,capture,1);
  // Let the clock continue. Only the operator's decision is delayed. The
  // barrier keeps both simulations at their last completed tick meanwhile.
  const deadline=Date.now()+5000;
  let prepared;
  do {
    prepared=status();
    if(prepared.target_ready && prepared.ack_tick===boundary)break;
    await pause(12);
  } while(Date.now()<deadline);
  assert.equal(prepared.ack_tick,boundary);
  assert.equal(prepared.owner,sourceRegion);
  async function testBlank() {
    // A coalesced or delayed scene may never draw the final committed source
    // tick. Measure the last frame people actually saw and its subsequent loss.
    await pause(450);
    await waitFor('court.boundary.last && court.boundary.hidden && !court.frame && document.querySelector("#tag-action").disabled');
    const timed=await evaluate('({last:court.boundary.last,hidden:court.boundary.hidden})');
    assert(Number(timed.last.tick)<=boundary && Number(timed.last.tick)>=Number(crossing[1].tick));
    assert.equal(timed.last.target,'tag-player/'+before.targetActor);
    assert(timed.last.enabled && !timed.hidden.enabled && timed.hidden.visible===0,JSON.stringify(timed));
    assert(timed.hidden.ageMs>0 && timed.hidden.sceneStatus.includes('quartier chargés'));
    const attempts=await evaluate(`(()=>{const canvas=document.querySelector('#walk');
      canvas.addEventListener('keydown',e=>{court.blankKey={code:e.code,trusted:e.isTrusted,
        focused:document.activeElement===canvas,disabled:document.querySelector('#tag-action').disabled,
        visible:Boolean(court.frame)};},{once:true,capture:true});return court.attempts.length;})()`);
    await key('keyDown','Space',' ',32);
    await key('keyUp','Space',' ',32);
    await pause(120);
    assert.equal(await evaluate('court.attempts.length'),attempts,'a blank frame sent no action');
    timed.key=await evaluate('court.blankKey');
    assert.deepEqual(timed.key,{code:'Space',trusted:true,focused:true,disabled:true,visible:false});
    assert.deepEqual(await connections(),before);
    assert.deepEqual(await evaluate('remote.score()'),previousScore);
    return timed;
  }
  let timed,beforeCommit,suspension;
  if(config.suspendIncoming) {
    await evaluate('court.firstTargetTick='+first);
    if(config.pageSuffix)await evaluate('for(const page of [window,targetPage])page.formatProbe.arm('+JSON.stringify(actor)+','+first+')');
    suspension=await suspendIncomingTarget({config,tab,actor,first,clock,cli,status,testBlank});
    ({timed,beforeCommit}=suspension);
  } else {
    timed=await testBlank();
    beforeCommit=await clock();
    assert(beforeCommit>first,'operator clock advanced while the decision was outstanding');
    assert.equal(status().first_target_tick,null);
    assert.equal(cli('commit-walker',first,1),'2');
  }
  const subsequent=await shoot(1,true,undefined,movingTarget ? 90 : 95);
  const owner=tick=>JSON.parse(cli('walker-owner-at',actor,tick));
  const source=owner(boundary), destination=owner(first), adjudicated=owner(Number(subsequent.ui.tick));
  assert.equal(source.owner,sourceRegion); assert.equal(source.epoch,1);
  assert.equal(destination.owner,destinationRegion); assert.equal(destination.epoch,2);
  assert.equal(adjudicated.owner,destinationRegion);
  assert(subsequent.shot.sameSocket && subsequent.shot.session===before.shooter);
  assert.equal(subsequent.shot.actor,original.shot.actor);
  assert.equal(subsequent.ui.target,before.targetActor);
  await waitFor('remote.score()?.[1]==='+Number(subsequent.ui.revision));
  const score=await evaluate('remote.score()');
  assert.equal(score[0],previousScore[0]+1);
  assert.deepEqual(await connections(),before);
  if(movingTarget) {
    await waitFor('targetPage.document.querySelector("#tag-score").dataset.revision==='+JSON.stringify(subsequent.ui.revision));
    targetMovement.ui=await evaluate('targetPage.document.querySelector("#tag-score").textContent');
    assert(targetMovement.ui.endsWith(String(score[0])));
    assert.deepEqual(subsequent.shot.frame.origin,original.shot.frame.origin,'the shooter stayed still');
  }
  if(suspension) {
    const rendered=await evaluate('court.firstTargetFrame');
    assert(Number(rendered.view)>=first && rendered.player==='tag-player/'+actor);
    assert.deepEqual(owner(Number(rendered.view)),{actor:Number(actor),tick:Number(rendered.view),epoch:2,owner:'A'});
    for(const i of [0,2])assert(Math.abs(rendered.feet[i]-suspension.checkpoint.feet[i])<0.001);
    suspension.firstRendered=rendered;
  }
  return {line,suspension,targetMovement,crossing,capture,boundary,first,beforeCommit,source,destination,adjudicated,timed,
    blankSpaceRequests:0,connections:before,previousScore,score,subsequent};
}
