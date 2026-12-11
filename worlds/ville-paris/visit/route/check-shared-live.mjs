// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// OSAGE_VISIT_CREDENTIAL (local dev player A1+) authorises two actions in the supplied pilot.
// OSAGE_VISIT_RELOAD=1 exercises tab reload and reauthentication before collecting the result.
// node check-shared-live.mjs CDP_BASE VISIT_BASE GATEWAY [websocket|webtransport]
import assert from 'node:assert/strict';
import {summarizeWalk, assertSupportedWalk} from './walk-trace.mjs';
import {setTimeout as pause} from 'node:timers/promises';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const [debug, site, gateway, selected] = process.argv.slice(2);
const credential = process.env.OSAGE_VISIT_CREDENTIAL;
if (!credential || !debug || !site || !gateway) throw Error('Supply CDP_BASE, VISIT_BASE, GATEWAY and OSAGE_VISIT_CREDENTIAL.');
for (const transport of selected ? [selected] : ['websocket','webtransport']) {
  const tab = await (await fetch(debug+'/json/new?about:blank',{method:'PUT'})).json();
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((ok, fail) => {socket.onopen = ok; socket.onerror = fail;});
  let next = 0;
  const pending = new Map();
  socket.onmessage = ({data}) => {
    const event = JSON.parse(data);
    if (!event.id) return;
    const {resolve, reject} = pending.get(event.id);
    pending.delete(event.id);
    event.error ? reject(Error(event.error.message)) : resolve(event.result);
  };
  function call(method, params={}) {
    return new Promise((resolve, reject) => {
      pending.set(++next,{resolve,reject});
      socket.send(JSON.stringify({id:next,method,params}));
    });
  }
  async function evaluate(expression) {
    const result = await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function waitFor(expression) {
    const limit = Date.now()+40000;
    do {
      if (await evaluate(expression)) return;
      await pause(100);
    } while (Date.now()<limit);
    const status = await evaluate("({route:document.querySelector('#status')?.textContent, door:document.querySelector('#door-status')?.textContent})");
    throw Error('Timed out waiting for '+expression+' '+JSON.stringify(status));
  }
  try {
    const cache = process.env.OSAGE_VISIT_CACHE_STATE || 'existing';
    if (cache === 'cold') {
      await call('Network.enable');
      await call('Network.clearBrowserCache');
    }
    const route = new URL('/route.html', site);
    route.search = new URLSearchParams({world:gateway,transport,audit:'1'}).toString();
    await call('Page.navigate',{url:route.href});
    await waitFor("document.querySelector('#join-visit')?.hidden === false");
    // Disconnect the live SDK after the server commits but before the application receives the acknowledgement.
    async function instrument(dropReceipt) {
      await evaluate(`(async () => {
      const {Session} = await import('@osage/sdk');
      const deliver = Session.prototype.deliver;
      window.receiptAudit = {dropped:0, sends:0};
      const send = Session.prototype.send;
      Session.prototype.send = function(msg) {
        if (msg.case === 'actionRequest') {
          window.receiptAudit.sends++;
          window.receiptAudit.last = [String(msg.value.requestId), Array.from(msg.value.arguments)];
        }
        return send.call(this,msg);
      };
      Session.prototype.deliver = function(envelope) {
        if (${dropReceipt} && envelope.message.case === 'actionResult' && !window.receiptAudit.dropped) {
          window.receiptAudit.dropped++;
          this.close();
          return;
        }
        return deliver.call(this,envelope);
      };
      })()`);
    }
    await instrument(true);
    const authenticate = () => evaluate("document.querySelector('#credential').value="+JSON.stringify(credential)+";document.querySelector('#join-visit').requestSubmit()");
    const start = performance.now();
    await authenticate();
    await waitFor("window.routeAudit && !document.querySelector('#door-action').disabled");
    await evaluate('routeAudit.ready()');
    const joinMs = Math.round(performance.now()-start);
    const assetBytes = await evaluate("performance.getEntriesByType('resource').filter(e=>/\\/(manifests|objects)\\//.test(e.name)).reduce((n,e)=>n+e.transferSize,0)");
    const info = () => evaluate("({...document.querySelector('#door-status').dataset,status:document.querySelector('#door-status').textContent})");
    const before = await info();
    assert.equal(before.object,'grenelle-door');
    assert.match(before.entity,/^[1-9][0-9]*$/);
    assert(['true','false'].includes(before.open));
    assert(before.status.includes(transport));
    const routeResult = await evaluate('routeAudit.advance(routeAudit.fixture.end)');
    const walk = await evaluate('('+summarizeWalk.toString()+')(routeAudit.trace(),routeAudit.fixture)');
    assertSupportedWalk(walk);
    await evaluate("document.querySelector('#door-action').click()");
    await waitFor("receiptAudit.dropped === 1");
    const originalRequest = await evaluate('receiptAudit.last');
    const reloaded = process.env.OSAGE_VISIT_RELOAD === '1';
    if (reloaded) {
      await call('Page.reload');
      await waitFor("document.querySelector('#join-visit')?.hidden === false");
      assert.equal(await evaluate("document.querySelector('#credential').value"), '');
      assert.equal(await evaluate("Object.keys(sessionStorage).some(k => sessionStorage.getItem(k).includes("+JSON.stringify(credential)+"))"), false);
      await instrument(false);
      await authenticate();
    }
    await waitFor("!document.querySelector('#door-action').disabled && document.querySelector('#door-action').textContent.includes('Vérifier')");
    const after = await info();
    assert.equal(after.entity,before.entity);
    assert.equal(after.manifest, before.manifest);
    assert.equal(after.open, before.open === 'true' ? 'false' : 'true');
    assert.equal(BigInt(after.revision), BigInt(before.revision)+1n);
    assert.equal(await evaluate('receiptAudit.sends'), reloaded ? 0 : 1);
    await evaluate("document.querySelector('#door-action').click()");
    await waitFor("document.querySelector('#door-status').textContent.includes('Confirmé')");
    const confirmed = await info();
    assert.equal(confirmed.entity,after.entity);
    assert.equal(confirmed.revision,after.revision);
    assert.equal(confirmed.open,after.open);
    assert.equal(await evaluate('receiptAudit.sends'), reloaded ? 1 : 2);
    assert.deepEqual(await evaluate('receiptAudit.last'), originalRequest);
    if (process.env.OSAGE_VISIT_CAPTURE_DIR) {
      await evaluate('routeAudit.advance(routeAudit.fixture.end)');
      const {data} = await call('Page.captureScreenshot', {format:'png'});
      await writeFile(join(process.env.OSAGE_VISIT_CAPTURE_DIR,transport+'-confirmed.png'), Buffer.from(data,'base64'));
    }
    console.log(JSON.stringify({transport,cache,reloaded,joinMs,assetBytes,before,after,confirmed,routeResult,walk}));
  } finally {
    socket.close();
    await fetch(debug+'/json/close/'+tab.id);
  }
}
