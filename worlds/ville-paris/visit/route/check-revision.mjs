// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// The Python S5 runner replaces the real region after this tab requests its old visual.
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {openTab} from './browser-tab.mjs';

const [debug, site, gateway, transport, oldDigest, newDigest, visualPath, marker] = process.argv.slice(2);
const oldURL = new URL(visualPath,site).href;
const paused = Promise.withResolvers();
const tab = await openTab(debug,(method,params)=>{
  if (method==='Fetch.requestPaused' && params.request.url===oldURL) paused.resolve(params.responseStatusCode);
});
try {
  const url = new URL('/route.html',site);
  url.search = new URLSearchParams({world:gateway,transport});
  const button = "document.querySelector('#door-action')";
  const meta = "document.querySelector('#door-status').dataset";
  const login = async()=>{
    await tab.waitFor("document.querySelector('#join-visit')?.hidden === false");
    await tab.evaluate("document.querySelector('#credential').value="+JSON.stringify(process.env.OSAGE_VISIT_CREDENTIAL)+
      ";document.querySelector('#join-visit').requestSubmit()");
  };
  await tab.call('Fetch.enable',{patterns:[{urlPattern:oldURL,requestStage:'Response'}]});
  await tab.call('Page.navigate',{url:url.href});
  await tab.evaluate(`(()=>{
    const original=window.fetch;
    window.fetch=async function(input,options){
      if(String(input)!==${JSON.stringify(oldURL)}) return original(input,options);
      try { const reply=await original(input,options); window.oldVisual='received'; return reply; }
      catch(error){ window.oldVisual=error.name; throw error; }
    };
  })()`);
  await login();
  const oldStatus = await paused.promise;
  assert.equal(oldStatus,200);
  await tab.waitFor(`${meta}.manifest===${JSON.stringify(oldDigest)} && !${button}.disabled`);
  await writeFile(marker,'old visual requested\n',{flag:'wx'});
  await tab.waitFor("document.querySelector('#reload-visit').hidden===false && window.oldVisual==='AbortError'");
  assert(await tab.evaluate(`${button}.disabled && ${meta}.manifest==='' && document.querySelector('#walk').style.visibility==='hidden'`));
  const reason = await tab.evaluate("document.querySelector('#status').textContent");
  assert.match(reason,/quartier a changé/i);
  await tab.call('Fetch.disable');
  await tab.evaluate("document.querySelector('#reload-visit').click()");
  await login();
  await tab.waitFor(`${meta}.manifest===${JSON.stringify(newDigest)} && !${button}.disabled &&
    document.querySelector('#status').textContent==='Façade et quartier chargés.'`);
  const state=await tab.evaluate(`({...${meta}})`);
  assert.equal(state.object,'grenelle-door');
  assert.equal(state.revision,'0');
  console.log(JSON.stringify({transport,oldManifest:oldDigest,newManifest:state.manifest,oldStatus,oldVisual:'AbortError',
    restoredEntity:state.entity,restoredRevision:state.revision,reason}));
} finally { await tab.close(); }
