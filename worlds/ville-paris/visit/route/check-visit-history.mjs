// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';
import {openTab} from './browser-tab.mjs';
import {click} from './s6-browser-controls.mjs';

const [debug,site,gateway,output]=process.argv.slice(2), reason=[];
const route=new URL('/route.html',site);
route.search=new URLSearchParams({world:gateway,transport:'websocket'});
const tab=await openTab(debug,(method,event)=>{
  if (method==='Page.backForwardCacheNotUsed') reason.push(event.notRestoredExplanations.map(e=>e.reason));
});
function watch(){
  const id=window.historyTestId=crypto.randomUUID();
  function record(type,detail={}){
    const log=JSON.parse(sessionStorage.getItem('visit-history-test')||'[]');
    log.push({type,id,page:location.pathname,...detail});
    sessionStorage.setItem('visit-history-test',JSON.stringify(log));
  }
  addEventListener('pagehide',e=>record('hide',{persisted:e.persisted,trusted:e.isTrusted}),true);
  addEventListener('pageshow',e=>record('show',{persisted:e.persisted,trusted:e.isTrusted}),true);
  const close=AudioContext.prototype.close;
  AudioContext.prototype.close=function(){
    record('close-audio',{before:this.state});
    return close.call(this);
  };
}
const form="document.querySelector('#join-visit')?.hidden===false";
async function waitNew(before){
  const limit=Date.now()+15000;
  while (Date.now()<limit){
    try{
      if(await tab.evaluate(form+' && historyTestId!=='+JSON.stringify(before)))return;
    }catch(error){if(!/context|navigat/i.test(error.message))throw error;}
    await pause(100);
  }
  throw Error('Cleaned visit did not return to an active join form');
}
async function sample(){return tab.evaluate("JSON.parse(sessionStorage.getItem('visit-history-test'))");}
async function historyBack(){
  const before=await tab.evaluate('historyTestId');
  const {entries,currentIndex}=await tab.call('Page.getNavigationHistory');
  await tab.call('Page.navigate',{url:site+'/visit.css'});
  await tab.waitFor("location.pathname==='/visit.css' && document.readyState==='complete'");
  await tab.call('Page.navigateToHistoryEntry',{entryId:entries[currentIndex].id});
  await waitNew(before);
  const events=(await sample()).filter(e=>e.id===before);
  const hide=events.find(e=>e.type==='hide'&&e.trusted);
  assert(hide,'ordinary navigation must dispatch pagehide');
  return {old:before,new:await tab.evaluate('historyTestId'),cached:events.some(e=>e.type==='show'&&e.persisted&&e.trusted),
    offered:hide.persisted,closed:events.filter(e=>e.type==='close-audio'&&e.before==='running').length};
}
async function join(){
  await tab.evaluate(`(async()=>{const {Session}=await import('@osage/sdk');const deliver=Session.prototype.deliver;
    Session.prototype.deliver=function(...args){window.historyReader={session:String(this.welcome.sessionId),identity:this.welcome.identity.perWorldId};
      return deliver.apply(this,args);};})()`);
  await tab.evaluate("document.querySelector('#credential').value="+JSON.stringify(process.env.OSAGE_HISTORY_CREDENTIAL));
  await tab.evaluate("document.querySelector('#join-visit button').scrollIntoView({block:'center'})");
  await click(tab,'#join-visit button');
  await tab.waitFor("document.querySelector('#join-visit').hidden");
  await tab.waitFor("window.historyReader && document.querySelector('#door-status')?.dataset.revision==='0' && !document.querySelector('#courtyard-audio').hidden");
  for (const selector of ['#footstep-audio','#courtyard-audio']){
    await tab.evaluate('document.querySelector('+JSON.stringify(selector)+').scrollIntoView({block:"center"})');
    await click(tab,selector);
    await tab.waitFor('document.querySelector('+JSON.stringify(selector)+').getAttribute("aria-pressed")==="true"');
  }
  return tab.evaluate('historyReader');
}
try{
  await tab.call('Page.enable');
  await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:'('+watch.toString()+')()'});
  await tab.call('Page.navigate',{url:route.href});
  await tab.waitFor(form);
  const waiting=await historyBack();
  const first=await join(), active=await historyBack();
  assert.equal(active.closed,2);
  const second=await join();
  assert.notEqual(second.session,first.session);assert.equal(second.identity,first.identity);
  // Also drive the documented persisted lifecycle on an active connection when
  // the browser excludes WebSocket documents from its history cache.
  const current=await tab.evaluate('historyTestId');
  await tab.evaluate("dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))");
  await pause(200);assert.equal(await tab.evaluate('historyTestId'),current);
  await tab.evaluate("dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));true");
  await waitNew(current);
  const third=await join();
  assert.notEqual(second.session,third.session);assert.equal(second.identity,third.identity);
  const events=await sample();
  assert.equal(events.filter(e=>e.id===current&&e.type==='close-audio'&&e.before==='running').length,2);
  const receipt={waiting,active,first,second,third,ordinaryHistoryExclusions:reason,events};
  await writeFile(output,JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify({waiting,active,sessions:[first,second,third].map(r=>r.session),ordinaryHistoryExclusions:reason}));
}finally{await tab.close();}
