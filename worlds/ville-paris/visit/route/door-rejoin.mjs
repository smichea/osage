// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import {setTimeout as pause} from 'node:timers/promises';

// Keep a reference to the actual native transport, independently of the live SDK.
export function trackTransport(selected) {
  const type=selected==='websocket'?'WebSocket':'WebTransport';
  const Native=window[type];
  window[type]=new Proxy(Native,{construct(target,args) {
    const connection=Reflect.construct(target,args);
    window.doorConnection=connection;
    return connection;
  }});
}

function journal(gateway,principal,manifest) {
  const key='osage.grenelle-door/1/'+JSON.stringify([gateway,principal,manifest]);
  return JSON.parse(sessionStorage.getItem(key));
}

export async function rejoinWhileHeld(options) {
  const {b,regionB,transport,ticket,ticketNew,writer,open,snapshot,save}=options;
  const fields=[new URL(regionB).href,writer.sessions[0].principal,writer.state.manifest];
  const stored=()=>b.evaluate('('+journal.toString()+')(...'+JSON.stringify(fields)+')');
  const original=await stored();
  assert.equal(original.pending,null);
  const request=writer.sent[0],result=writer.answers[0];
  assert.equal(original.sequence,request.id);
  assert.equal(original.confirmation.entity,request.target);
  assert.equal(original.confirmation.revision,result.revision);
  assert.equal(original.confirmation.open,result.open);
  const start=performance.now();
  await b.evaluate('doorConnection.close()');
  await b.waitFor('doorTrial.sessions[0].closed');
  const cutByMs=performance.now()-start;
  const old=await snapshot(b);
  assert.equal(old.sessions.length,1);
  // Recreate the route document in the same tab. Any restored receipt must now
  // come from the per-tab journal; the old SDK and all previous JS state are gone.
  await b.call('Page.navigate',{url:'about:blank'});
  await b.waitFor("location.href==='about:blank'");
  const [,newcomer]=await Promise.all([open(regionB,ticket,{tab:b,awaitScene:false}),
    open(regionB,ticketNew,{awaitScene:false})]);
  const startObservation=performance.now();
  await pause(1500);
  const [returning,firstVisit]=await Promise.all([snapshot(b),snapshot(newcomer)]);
  assert.deepEqual(await stored(),original);
  for(const image of [returning,firstVisit]) {
    assert.equal(image.sent.length,0);
    assert.equal(image.answers.length,0);
    assert(image.state.revision===undefined || image.state.revision==='' || image.state.revision==='0',
      'no public door revision 1 before the blocked ECS resumes');
    if(!image.state.entity)assert(!image.button.enabled,'no action before the initial scene');
  }
  for(const [image,principal] of [[returning,'browser-writer'],[firstVisit,'browser-new']]) {
    assert(image.sessions.length<=1);
    if(image.sessions.length) {
      assert.equal(image.sessions[0].principal,principal);
      assert.equal(image.sessions[0].transport,transport);
    }
  }
  assert.equal(firstVisit.state.receiptRevision??'','');
  const during={old:old.sessions[0],nativeCloseObservedByMs:cutByMs,observedForMs:performance.now()-startObservation,
    returning,firstVisit,stored:original};
  await save('rejoin-held.json',during);
  return {newcomer,original,stored,during};
}

export async function verifyReturn({b,newcomer,original,stored,during,writer,snapshot,save}) {
  const views=[];
  for(const tab of [b,newcomer]) {
    await tab.waitFor("doorTrial.frames>0 && document.querySelector('#door-status').dataset.revision==='1'");
    views.push(await snapshot(tab));
  }
  const [returned,fresh]=views;
  for(const [view,principal] of [[returned,'browser-writer'],[fresh,'browser-new']]) {
    assert.equal(view.sessions.length,1);
    assert.equal(view.sessions[0].principal,principal);
    assert.equal(view.sessions[0].closed,false);
    assert.equal(view.sessions[0].transport,writer.sessions[0].transport);
    assert.notEqual(view.sessions[0].session,writer.sessions[0].session);
    assert.equal(view.sent.length,0);
    assert.equal(view.answers.length,0);
    assert.equal(view.state.entity,writer.state.entity);
    assert.equal(view.state.open,'true');
    assert.equal(view.state.revision,'1');
    assert.equal(view.state.sceneBehind,'false');
    assert.equal(view.state.pending,'false');
    assert(view.button.enabled && !view.text.includes('Lecture seule'),'an admitted writer is writable after its scene arrives');
  }
  assert.notEqual(fresh.sessions[0].session,returned.sessions[0].session);
  assert.equal(returned.state.receiptRevision,original.confirmation.revision);
  assert.equal(returned.state.receiptOpen,String(original.confirmation.open));
  assert(returned.text.includes('Reçu · révision 1'));
  assert.equal(fresh.state.receiptRevision,'');
  assert(!fresh.text.includes('Reçu'));
  assert.deepEqual(await stored(),original);
  const outcome={returned,fresh,oldSession:during.old.session,soleSubmittedRequest:writer.sent[0],
    originalWireReceipt:writer.answers[0],restoredReceipt:original.confirmation};
  await save('rejoin-after.json',outcome);
  return outcome;
}
