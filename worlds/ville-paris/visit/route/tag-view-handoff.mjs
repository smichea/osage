// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile,rename,rm,writeFile} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';

// Only the operator clock and the ordinary handoff CLI run outside Chromium.
// Both players stay on their original gateways throughout the transfer.
export async function transferTarget(config, tab, shoot, original) {
  const {evaluate,waitFor}=tab;
  const cli=(command,...args)=>execFileSync(config.server,[command,config.journal,...args.map(String)],
    {encoding:'utf8',timeout:5000}).trim();
  const status=()=>JSON.parse(cli('walker-transfer-status'));
  const connection=()=>evaluate('({actor:court.target,principal:remote.session.welcome.identity.perWorldId,session:String(remote.session.welcome.sessionId)})');
  const target=await connection();
  assert(BigInt(target.session)>0n && BigInt(original.shot.session)>0n);
  const owner=tick=>JSON.parse(cli('walker-owner-at',target.actor,tick));
  const confirmOwner=(tick,expected,epoch)=>{
    const proof=owner(tick);
    assert.equal(proof.owner,expected);
    assert.equal(proof.epoch,epoch);
    assert.equal(String(proof.actor),target.actor);
    assert.equal(proof.tick,tick);
    return proof;
  };
  // A paused, numbered walker has a transferable checkpoint. Its first two
  // commands switch the target from the legacy stroll used to walk the bridge.
  await evaluate('remote.steps(1,[{},{}])');
  assert.equal(await evaluate('remote.applied()'),2);
  const before=await evaluate('({position:remote.feet(),score:remote.score()})');
  const liveTick=Number(await readFile(config.clock,'utf8'));
  // The moving gate is clear at half of its 48-tick period. Leave enough
  // ordinary ticks to register the request before its capture.
  const boundary=Math.ceil(liveTick/48)*48+24;
  const first=boundary+1;
  await writeFile(config.hold+'.new',String(boundary));
  await rename(config.hold+'.new',config.hold);
  await evaluate('court.firstTargetTick='+first);
  let crossing,prepared,source;
  try {
    cli('transfer-walker','B','A',target.actor,target.principal,boundary-1,1);
    // Space goes through the real canvas while its rendered frame still
    // belongs to B. Only the operator's commit may release the next tick.
    crossing=await shoot(1,true,{tick:boundary,afterSend:async()=>{
      const until=Date.now()+3000;
      do {
        prepared=status();
        if(prepared.target_ready && prepared.ack_tick===boundary)break;
        await pause(10);
      } while(Date.now()<until);
      assert(prepared.target_ready && prepared.ack_tick===boundary,JSON.stringify(prepared));
      assert.equal(prepared.owner,'B');
      source=confirmOwner(boundary,'B',1);
      assert.equal(cli('commit-walker',first,1),'2');
      await rm(config.hold);
    }});
  } finally {await rm(config.hold,{force:true});}
  assert.equal(Number(crossing.shot.view),boundary);
  assert(Number(crossing.ui.tick)>=first);
  assert.equal(crossing.shot.session,original.shot.session);
  assert.equal(crossing.shot.actor,original.shot.actor);
  const firstOwner=confirmOwner(first,'A',2);
  const creditOwner=confirmOwner(Number(crossing.ui.tick),'A',2);
  await waitFor('Boolean(court.firstTargetFrame)');
  const arrived=await evaluate('({frame:court.firstTargetFrame,position:remote.feet()})');
  const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
  assert(distance(before.position,arrived.position)<0.00001,'stationary target moved at cutover');
  assert(distance(arrived.frame.feet,crossing.shot.frame.feet)<0.00001,'drawn capsule jumped at cutover');
  assert.equal(arrived.frame.player,crossing.shot.frame.player);
  assert.equal(crossing.shot.frame.player,'tag-player/'+target.actor);
  const firstRenderedOwner=confirmOwner(Number(arrived.frame.view),'A',2);

  // Move towards the shooter on the original B socket. These numbered steps
  // must now execute on A and appear on both the source socket and the canvas.
  await evaluate(`(async()=>{const p=remote.feet(),eye=court.camera;
    const heading=Math.atan2(p[0]-eye[0],p[2]-eye[2]);
    await remote.steps(3,[{forward:1,heading,run:true},{forward:1,heading,run:true}]);
  })()`);
  const after=await evaluate('remote.feet()');
  const moved=distance(after,before.position);
  assert(moved>0.05 && moved<0.16,'two local-scale substeps '+moved);
  await waitFor(`court.frame && Math.hypot(court.frame.feet[0] - (${after[0]}),court.frame.feet[2] - (${after[2]})) < 0.001`);
  const subsequent=await shoot(1,true);
  assert.equal(subsequent.shot.session,original.shot.session);
  assert.equal(subsequent.shot.actor,original.shot.actor);
  assert.equal(subsequent.ui.target,target.actor);
  const subsequentOwner=confirmOwner(Number(subsequent.shot.view),'A',2);
  assert.deepEqual(await connection(),target);
  await waitFor('remote.score()?.[1]==='+Number(subsequent.ui.revision));
  const score=await evaluate('remote.score()');
  assert.equal(score[0],before.score[0]+2);
  return {target,before,source,firstOwner,creditOwner,firstRenderedOwner,subsequentOwner,
    capture:boundary-1,boundary,ack:prepared.ack_tick,first,arrived,after,moved,applied:await evaluate('remote.applied()'),
    crossing,subsequent,score};
}
