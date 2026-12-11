// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {openTab} from './browser-tab.mjs';
import {summarizeWalk, assertSupportedWalk} from './walk-trace.mjs';

const [debug, site, manifestUrl] = process.argv.slice(2);
const manifest = await (await fetch(manifestUrl)).json();
const root = new URL('../',manifestUrl);
const expected = [manifestUrl, ...['route','contact','door','visual'].map(k=>new URL(manifest.files[k].path,root).href)].sort();
const requests = [], connections = [];
const tab = await openTab(debug,(method,params)=>{
  if (method === 'Network.requestWillBeSent') requests.push(params.request.url);
  if (['Network.webSocketCreated','Network.webTransportCreated'].includes(method)) connections.push(params.url);
});
try {
  await tab.call('Network.enable');
  const route = new URL('/route.html',site);
  route.searchParams.set('manifest',manifestUrl);
  route.searchParams.set('audit','1');
  await tab.call('Page.navigate',{url:route.href});
  await tab.waitFor('window.routeAudit?.loaded()');
  const fixture = await tab.evaluate('routeAudit.fixture');
  assert.equal(fixture.digest,manifest.files.visual.sha256);
  const end = await tab.evaluate('routeAudit.advance(routeAudit.fixture.end)');
  const walk = await tab.evaluate('('+summarizeWalk.toString()+')(routeAudit.trace(),routeAudit.fixture)');
  assertSupportedWalk(walk);
  assert.deepEqual(requests.filter(url=>/\/(?:objects|manifests)\/[^/?]+$/.test(new URL(url).pathname)).sort(),expected);

  route.searchParams.delete('audit');
  await tab.call('Page.navigate',{url:route.href});
  await tab.waitFor("location.search.indexOf('audit') < 0 && document.querySelector('#status')?.textContent === 'Façade et quartier chargés.'");
  assert(await tab.evaluate("document.querySelector('#join-visit').hidden && document.querySelector('#shared-door').hidden"));
  await tab.evaluate("document.querySelector('#walk').focus()");
  const key = {code:'KeyW',key:'w',windowsVirtualKeyCode:87};
  await tab.call('Input.dispatchKeyEvent',{type:'keyDown',...key});
  await tab.waitFor("parseInt(document.querySelector('#distance').value,10) >= 2");
  await tab.call('Input.dispatchKeyEvent',{type:'keyUp',...key});
  const support = await tab.evaluate("document.querySelector('#surface').textContent");
  assert.equal(support,'Chaussée du pont');
  assert.deepEqual(connections,[]);
  const forbidden = requests.filter(url=>/^\/(?:state$|door$|route\/data\/|osage-sdk\/|\.well-known\/)/.test(new URL(url).pathname));
  assert.deepEqual(forbidden,[]);
  console.log(JSON.stringify({manifest:manifestUrl,objects:expected.length-1,scene:fixture.digest,end,walk,
    manualSupport:support,liveConnections:connections.length,legacyOrLiveRequests:forbidden.length}));
} finally {
  await tab.close();
}
