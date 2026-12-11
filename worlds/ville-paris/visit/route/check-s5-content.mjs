// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Used by check-s5.py. Pause one real Chromium response at its verified contact object.
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {performance} from 'node:perf_hooks';

const [debug, site, world, transport, contactPath, fault] = process.argv.slice(2);
const tab = await (await fetch(debug+'/json/new?about:blank',{method:'PUT'})).json();
const socket = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((resolve,reject) => {socket.onopen=resolve; socket.onerror=reject;});
let id = 0;
const requests = new Map();
const paused = Promise.withResolvers();
function call(method,params={}) {
  const pending = Promise.withResolvers();
  requests.set(++id,pending);
  socket.send(JSON.stringify({id,method,params}));
  return pending.promise;
}
socket.onmessage = ({data}) => {
  const msg=JSON.parse(data);
  if(msg.method==='Fetch.requestPaused') paused.resolve(msg.params);
  if (!requests.has(msg.id)) return;
  const pending = requests.get(msg.id);
  requests.delete(msg.id);
  if(msg.error) pending.reject(Error(msg.error.message)); else pending.resolve(msg.result);
};
async function evaluate(expression) {
  const result = await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}
async function waitUntil(expression) {
  const end = performance.now()+45000;
  while (performance.now()<end) {
    const result = await evaluate(expression);
    if (result) return result;
    await sleep(40);
  }
  throw Error('Page timeout: '+await evaluate('document.querySelector("#status")?.textContent'));
}
try {
  const url = new URL('/route.html',site);
  url.search = new URLSearchParams({world,transport,audit:'1'});
  await call('Network.enable');
  await call('Network.setCacheDisabled',{cacheDisabled:true});
  await call('Fetch.enable',{patterns:[{urlPattern:new URL(contactPath,site).href,requestStage:'Response'}]});
  await call('Page.navigate',{url:url.href});
  await waitUntil("document.querySelector('#join-visit')?.hidden === false");
  await evaluate("document.querySelector('#join-visit').requestSubmit()");
  const response = await paused.promise;
  assert.equal(response.responseStatusCode,200);
  const ready = "Boolean(window.routeAudit || !document.querySelector('#start').disabled)";
  const receipt = {fault,transport,contactPath};
  if(fault==='delay') {
    const start = performance.now();
    assert.equal(await evaluate(ready), false);
    await sleep(500);
    assert.equal(await evaluate(ready), false);
    await call('Fetch.continueResponse',{requestId:response.requestId});
    receipt.delay_ms = Math.round(performance.now()-start);
    await waitUntil('Boolean(window.routeAudit)');
    await evaluate('routeAudit.ready()');
    receipt.run = await evaluate('routeAudit.advance(routeAudit.fixture.end)');
    receipt.unsupported = await evaluate('routeAudit.trace().filter(r=>!r[3]).length');
    assert.equal(receipt.run.support,'collider/quay');
    assert.equal(receipt.unsupported,0);
  } else {
    assert.equal(fault,'corrupt');
    const body = await call('Fetch.getResponseBody',{requestId:response.requestId});
    const bytes = Buffer.from(body.body,body.base64Encoded?'base64':'utf8');
    const offset = Math.floor(bytes.length/2);
    bytes[offset] ^= 1;
    await call('Fetch.fulfillRequest',{requestId:response.requestId,responseCode:200,
      responseHeaders:response.responseHeaders,body:bytes.toString('base64')});
    receipt.offset = offset;
    receipt.error = await waitUntil('window.routeLoadError');
    assert.match(receipt.error,/Contenu divergent/);
    assert.equal(await evaluate("Boolean(window.routeAudit) || !document.querySelector('#door-action').disabled"), false);
    assert.equal(await evaluate("document.querySelector('#start').textContent"), 'Réessayer');
    await call('Fetch.disable');
    await evaluate("document.querySelector('#start').click()");
    await waitUntil("document.querySelector('#join-visit')?.hidden === false");
    await evaluate("document.querySelector('#join-visit').requestSubmit()");
    await waitUntil('Boolean(window.routeAudit)');
    await evaluate('routeAudit.ready()');
    receipt.recovered = await evaluate('routeAudit.advance(routeAudit.fixture.end)');
    assert.equal(receipt.recovered.support,'collider/quay');
  }
  receipt.actual_status = await evaluate("document.querySelector('#door-status').textContent");
  assert(receipt.actual_status.includes(transport));
  console.log(JSON.stringify(receipt));
} finally {
  socket.close();
  await fetch(debug+'/json/close/'+tab.id);
}
