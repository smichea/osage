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
  const {b,regionB,transport,ticket,ticketNew,writer,open,snapshot,save,lostReceipt}=options;
  const fields=[new URL(regionB).href,writer.sessions[0].principal,writer.state.manifest];
  const stored=()=>b.evaluate('('+journal.toString()+')(...'+JSON.stringify(fields)+')');
  const original=await stored();
  const request=writer.sent[0],result=lostReceipt?writer.discarded[0]:writer.answers[0];
  assert.equal(original.sequence,request.id);
  if(lostReceipt) {
    assert.equal(original.confirmation??null,null);
    assert.equal(original.incarnation,request.incarnation);
    assert.deepEqual(original.pending,{entity:request.target,open:true,expectedRevision:request.expectedRevision,
      expectedOwnerEpoch:request.expectedOwnerEpoch});
  } else {
    assert.equal(original.pending,null);
    assert.equal(original.confirmation.entity,request.target);
    assert.equal(original.confirmation.revision,result.revision);
    assert.equal(original.confirmation.open,result.open);
  }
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
    if(lostReceipt)assert.equal(image.sessions.length,1,'return and new admission receive Welcome during the lock');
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

export async function verifyReturn({b,newcomer,original,stored,during,writer,snapshot,save,lostReceipt,click}) {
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
    assert.equal(view.state.pending,lostReceipt && principal==='browser-writer'?'true':'false');
    assert(view.button.enabled && !view.text.includes('Lecture seule'),'an admitted writer is writable after its scene arrives');
  }
  assert.notEqual(fresh.sessions[0].session,returned.sessions[0].session);
  assert.equal(fresh.state.receiptRevision,'');
  assert(!fresh.text.includes('Reçu'));
  assert.deepEqual(await stored(),original);
  let recovered=returned;
  if(lostReceipt) {
    assert.equal(returned.state.receiptRevision,'');
    assert.match(returned.button.label,/Vérifier/);
    await save('before-replay.json',{returned,pending:original.pending});
    await click(b);
    await b.waitFor("doorTrial.answers.length===1 && document.querySelector('#door-status').dataset.pending==='false'");
    recovered=await snapshot(b);
    assert.equal(recovered.sent.length,1);
    assert.deepEqual(recovered.sent[0],writer.sent[0]);
    assert.deepEqual(recovered.answers,[writer.discarded[0]]);
    assert(recovered.trusted.some(e=>e.event==='click' && e.trusted));
  }
  const finalJournal=await stored();
  assert.equal(finalJournal.sequence,original.sequence);
  assert.equal(finalJournal.incarnation,original.incarnation);
  assert.equal(finalJournal.pending,null);
  assert.equal(finalJournal.confirmation.entity,writer.sent[0].target);
  assert.equal(recovered.state.receiptRevision,finalJournal.confirmation.revision);
  assert.equal(recovered.state.receiptOpen,String(finalJournal.confirmation.open));
  assert(recovered.text.includes('Reçu · révision 1'));
  if(!lostReceipt)assert.deepEqual(finalJournal,original);
  const outcome={returned:recovered,fresh,oldSession:during.old.session,originalRequest:writer.sent[0],
    originalWireReceipt:(lostReceipt?writer.discarded:writer.answers)[0],restoredReceipt:finalJournal.confirmation};
  if(!lostReceipt)outcome.soleSubmittedRequest=writer.sent[0];
  await save('rejoin-after.json',outcome);
  return outcome;
}
