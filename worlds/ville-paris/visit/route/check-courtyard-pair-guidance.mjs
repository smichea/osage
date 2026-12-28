// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {openTab} from './browser-tab.mjs';
import {click,enter} from './s6-browser-controls.mjs';
import {courtyardArrowKeys} from './courtyard-arrow-keys.mjs';

const [debug,site,gateway,manifest,out,playerDebug,playerGateway]=process.argv.slice(2);
const [playerCredential]=JSON.parse(process.env.OSAGE_SCOPE_CREDS);
const arrows=['↑','↗','→','↘','↓','↙','←','↖'];
const walker=await openTab(debug), player=await openTab(playerDebug);
try {
  await enter(walker,'',false,site,gateway);
  await enter(player,playerCredential,false,site,playerGateway);
  await click(walker,'#walk');
  await walker.evaluate("document.querySelector('#walk').focus()");
  await player.waitFor("document.querySelector('#door-action')?.disabled===false");
  const arrowKeys=courtyardArrowKeys(walker);
  const rows=[];let opened=false, arrived=false, closed=false;
  const start=Date.now();
  while(Date.now()-start<200000){
    const state=await walker.evaluate(`(()=>{const g=document.querySelector('#courtyard-guidance'),c=document.querySelector('#door-cue');return {guide:g?.innerText||'',cue:document.querySelector('#door-cue-text')?.innerText||'',phase:c?.dataset.phase||'',open:c?.dataset.open||'',pose:scopeProbe.pose,keys:scopeProbe.trustedKeys};})()`);
    const playerState=await player.evaluate(`(()=>({identity:scopeProbe.identity,pose:scopeProbe.pose,button:document.querySelector('#door-action')?.innerText,disabled:document.querySelector('#door-action')?.disabled,status:document.querySelector('#door-status')?.dataset.open,revision:document.querySelector('#door-status')?.dataset.revision,guide:document.querySelector('#courtyard-guidance')?.innerText||''}))()`);
    rows.push({at_ms:Date.now()-start,walker:state,player:playerState});
    if(state.phase==='threshold'&&!opened){
      assert.match(state.cue,/attendez qu’un joueur l’ouvre ou rejoignez la visite en joueur/i,
        'observer at the closed threshold was not told to wait or join as a player');
      await arrowKeys.stop();
      await click(player,'#door-action');opened=true;
      await walker.waitFor("document.querySelector('#door-cue')?.dataset.open==='true'");
    }
    if(opened&&!arrived&&/Cour rejointe/i.test(state.guide)){arrived=true;await arrowKeys.stop();}
    if(arrived&&!closed){
      await click(player,'#door-action');closed=true;
      await walker.waitFor("document.querySelector('#door-cue')?.dataset.open==='false'");
      const own=await walker.evaluate("({guide:document.querySelector('#courtyard-guidance')?.innerText,cue:document.querySelector('#door-cue-text')?.innerText,pose:scopeProbe.pose})");
      assert.match(own.guide,/Cour rejointe/i);
      assert.match(own.guide,/Retour vers le pont/i);
      assert.match(own.cue,/Vous êtes dans la cour.*Attendez qu’un joueur l’ouvre pour retourner au pont/i);
      assert.doesNotMatch(own.cue,/Ouvrez-la pour entrer dans la cour/i);
      const other=await player.evaluate("({guide:document.querySelector('#courtyard-guidance')?.innerText,pose:scopeProbe.pose})");
      assert.doesNotMatch(other.guide,/Cour rejointe/i,'the player who only opened the door received courtyard admission');
      rows.push({at_ms:Date.now()-start,post_close:{walker:own,player:other}});
      break;
    }
    if(rows.length%10===0)await writeFile(join(out,'courtyard-pair-guidance.json'),JSON.stringify({status:'walking',rows},null,2)+'\n');
    await arrowKeys.follow(state.guide);
  }
  await arrowKeys.stop();
  const final={arrived,opened,closed,elapsed_ms:Date.now()-start,rows,
    walker:await walker.evaluate("({guide:document.querySelector('#courtyard-guidance')?.innerText,cue:document.querySelector('#door-cue-text')?.innerText,pose:scopeProbe.pose,keys:scopeProbe.trustedKeys,identity:scopeProbe.identity})"),
    player:await player.evaluate("({guide:document.querySelector('#courtyard-guidance')?.innerText,pose:scopeProbe.pose,actions:scopeProbe.actions,identity:scopeProbe.identity})")};
  await writeFile(join(out,'courtyard-pair-guidance.json'),JSON.stringify(final,null,2)+'\n');
  assert(arrived&&opened&&closed,`paired walk did not complete: ${JSON.stringify(final)}`);
  assert(final.walker.keys>0,'walker received no trusted keyboard events');
  console.log(`Paired guidance arrived after ${final.elapsed_ms} ms; door opened and closed by ${final.player.identity}.`);
} finally {await walker.close();await player.close();}
