// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Exercise the hosted route modules and two real sessions without loading the renderer.
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {openTab} from './browser-tab.mjs';

const [debug,site,gateway,manifest,bundleHash,output]=process.argv.slice(2);
const [writerCredential,readerCredential]=JSON.parse(process.env.OSAGE_SCOPE_CREDS);
const tabs=[];

async function join(tab,credential) {
  const attach=async (gateway,token)=>{
    const {joinVisit}=await import('/route/shared.js');
    const {connect}=await import('@osage/sdk');
    window.observed=undefined;
    window.visit=joinVisit(gateway,'websocket',token,view=>{window.observed=view;},async (...args)=>{
      const session=await connect(...args);
      window.principal=session.welcome.identity.perWorldId;
      window.sessionId=String(session.welcome.sessionId);
      return session;
    });
    const descriptor=await visit.descriptor;
    visit.ready();
    return descriptor.digest;
  };
  const digest=await tab.evaluate('('+attach+')('+JSON.stringify(gateway)+','+JSON.stringify(credential)+')');
  assert.equal(digest,manifest);
  await tab.waitFor('window.observed?.enabled && !!window.observed?.state');
}

async function enter(credential) {
  const tab=await openTab(debug);
  tabs.push(tab);
  await tab.call('Page.navigate',{url:site+'/state'});
  await tab.waitFor('location.pathname === "/state" && document.readyState === "complete"');
  const install=async ()=>{
    const source=await (await fetch('/route.html')).text();
    const importMap=new DOMParser().parseFromString(source,'text/html').querySelector('script[type=importmap]');
    const tag=document.createElement('script');
    tag.type='importmap'; tag.textContent=importMap.textContent; document.head.append(tag);
    return JSON.parse(tag.textContent).imports;
  };
  const imports=await tab.evaluate('('+install+')()');
  assert.equal(imports['@osage/sdk'],'/route/visit-dependencies.js');
  assert.equal(imports['@bufbuild/protobuf'],imports['@osage/sdk']);
  await join(tab,credential);
  return tab;
}

async function sample(tab,revision,open) {
  await tab.waitFor('window.observed?.state?.revision === '+revision+'n && window.observed.state.open === '+open);
  return tab.evaluate('({entity:String(observed.entity),revision:String(observed.state.revision),open:observed.state.open,principal,sessionId})');
}

try {
  const writer=await enter(writerCredential), reader=await enter(readerCredential);
  const rows=[];
  for (let revision=0;revision<=2;revision++) {
    if (revision) await writer.evaluate('visit.submit()');
    const [w,r]=await Promise.all([writer,reader].map(tab=>sample(tab,revision,revision===1)));
    assert.equal(w.entity,r.entity);
    assert.notEqual(w.principal,r.principal);
    assert.notEqual(w.sessionId,r.sessionId);
    if (rows.length) assert.equal(w.entity,rows[0].writer.entity);
    rows.push({writer:w,reader:r});
    if (revision) await writer.waitFor('observed.confirmation?.revision === '+revision+'n && !observed.pending');
  }
  await reader.evaluate('visit.stop()');
  await join(reader,readerCredential);
  const restored=await sample(reader,2,false);
  assert.equal(restored.entity,rows[0].reader.entity);
  assert.equal(restored.principal,rows[0].reader.principal);
  assert.notEqual(restored.sessionId,rows[0].reader.sessionId);
  const resources=[];
  for (const tab of tabs) {
    const trace=await tab.evaluate('performance.getEntriesByType("resource").map(e=>new URL(e.name).pathname)');
    assert.equal(trace.filter(p=>p==='/route/visit-dependencies.js').length,1);
    assert.ok(!trace.some(p=>p.startsWith('/osage-sdk/') || p.startsWith('/protobuf/') || p.startsWith('/three/')));
    const hash=await tab.evaluate(`(async()=>{
      const body=await (await fetch('/route/visit-dependencies.js')).arrayBuffer();
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',body)),b=>b.toString(16).padStart(2,'0')).join('');
    })()`);
    assert.equal(hash,bundleHash);
    resources.push(trace);
  }
  await writeFile(output,JSON.stringify({manifest,bundleHash,rows,restored,resources},null,2)+'\n',{flag:'wx'});
} finally {
  for (const tab of tabs) await tab.close();
}
