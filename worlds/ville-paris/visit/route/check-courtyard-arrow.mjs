// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {openTab} from './browser-tab.mjs';
import {click,enter} from './s6-browser-controls.mjs';
import {courtyardArrowKeys} from './courtyard-arrow-keys.mjs';

const [debug,site,gateway,manifest,out]=process.argv.slice(2);
const [credential]=JSON.parse(process.env.OSAGE_SCOPE_CREDS);
const tab=await openTab(debug);
try {
  await enter(tab,credential,false,site,gateway,undefined,undefined,'websocket');
  await tab.waitFor("document.querySelector('#status').textContent==='Façade et quartier chargés.' && document.querySelector('#courtyard-guidance')?.hidden===false");
  await click(tab,'#walk');
  const arrowKeys=courtyardArrowKeys(tab), rows=[]; let clicked=false, arrived=false, keysAfterClick=null, keysAfterResumedWalk=null;
  const start=Date.now();
  while(Date.now()-start<150000){
    const state=await tab.evaluate(`(()=>{const g=document.querySelector('#courtyard-guidance'),c=document.querySelector('#door-cue'),b=document.querySelector('#door-action');return {guide:g?.innerText||'',cue:c?.innerText||'',phase:c?.dataset.phase||'',open:c?.dataset.open||'',disabled:b?.disabled,pose:scopeProbe.pose,yaw:scopeProbe.camera?.yaw,keys:scopeProbe.trustedKeys};})()`);
    rows.push({at_ms:Date.now()-start,...state});
    if(rows.length%10===0)await writeFile(join(out,'courtyard-arrow.json'),JSON.stringify({status:'walking',rows},null,2)+'\n');
    if(/Cour rejointe/i.test(state.guide)){arrived=true;await arrowKeys.stop();break;}
    if(state.phase==='threshold' && !clicked && state.disabled===false){
      await arrowKeys.stop();await click(tab,'#door-action');clicked=true;await new Promise(resolve=>setTimeout(resolve,250));
      keysAfterClick=await tab.evaluate('scopeProbe.trustedKeys');
    }
    await arrowKeys.follow(state.guide);
    if(clicked && keysAfterResumedWalk===null)keysAfterResumedWalk=await tab.evaluate('scopeProbe.trustedKeys');
  }
  await arrowKeys.stop();
  const final=await tab.evaluate(`(()=>({guide:document.querySelector('#courtyard-guidance')?.innerText,cue:document.querySelector('#door-cue')?.innerText,pose:scopeProbe.pose,keys:scopeProbe.trustedKeys,actions:scopeProbe.actions,identity:scopeProbe.identity}))()`);
  const report={arrived,clicked,keysAfterClick,keysAfterResumedWalk,elapsed_ms:Date.now()-start,final,rows};
  await writeFile(join(out,'courtyard-arrow.json'),JSON.stringify(report,null,2)+'\n');
  assert(arrived,`did not reach the courtyard within deadline: ${JSON.stringify(final)}`);
  assert(final.keys>0,'no trusted keyboard input was recorded');
  assert(keysAfterResumedWalk>keysAfterClick,'keyboard movement did not resume immediately after the mouse click');
  console.log(`Courtyard arrow walk arrived after ${report.elapsed_ms} ms; ${final.keys} trusted key events, clicked=${clicked}.`);
} finally {await tab.close();}
