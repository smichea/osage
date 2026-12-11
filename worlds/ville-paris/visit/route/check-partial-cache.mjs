// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {openTab} from './browser-tab.mjs';

const [debug, site, gateway, assets, transport, phase, manifestFile] = process.argv.slice(2);
const manifestBytes = await readFile(manifestFile);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const manifest = digest(manifestBytes);
const urlFor = path => new URL(path, assets).href;
const expected = new Map([[urlFor('manifests/'+manifest+'.json'), {role:'manifest',sha256:manifest,bytes:manifestBytes.length}]]);
const entries = JSON.parse(manifestBytes).files;
for (const role of ['route','contact','door','visual']) expected.set(urlFor(entries[role].path), {role,...entries[role]});
const responses = new Map(), finished = new Map(), hits = new Set(), pagePolicy = {};
const tab = await openTab(debug,(event, p)=>{
  if (event==='Network.responseReceived' && expected.has(p.response.url)) {
    assert(!responses.has(p.response.url), 'multiple responses for one immutable object');
    responses.set(p.response.url,{id:p.requestId,response:p.response});
  }
  if (event==='Network.responseReceived') {
    const url = new URL(p.response.url);
    if (url.origin===site && ['/route.html','/route/client.js'].includes(url.pathname)) {
      const field = Object.entries(p.response.headers).find(([k])=>k.toLowerCase()==='cache-control');
      pagePolicy[url.pathname] = field?.[1];
    }
  }
  if (event==='Network.requestServedFromCache') hits.add(p.requestId);
  if (event==='Network.loadingFinished') finished.set(p.requestId,p.encodedDataLength);
});
const door = "document.querySelector('#door-status')";
const button = "document.querySelector('#door-action')";
try {
  await tab.call('Network.enable',{maxTotalBufferSize:30000000,maxResourceBufferSize:12000000});
  const route = new URL('/route.html',site);
  route.search = new URLSearchParams({world:gateway,transport});
  await tab.call('Page.navigate',{url:route.href});
  await tab.waitFor("document.querySelector('#join-visit')?.hidden === false");
  await tab.evaluate("document.querySelector('#credential').value="+JSON.stringify(process.env.OSAGE_VISIT_CREDENTIAL)+
      ";document.querySelector('#join-visit').requestSubmit()");
  await tab.waitFor(`!${button}.disabled && ${door}.dataset.manifest==='${manifest}' &&
    document.querySelector('#status').textContent==='Façade et quartier chargés.'`);
  const initial = await tab.evaluate(`({... ${door}.dataset})`);
  assert.equal(initial.object,'grenelle-door');
  assert.match(await tab.evaluate(`${door}.textContent`),new RegExp(transport));
  if (phase==='writer') {
    await tab.evaluate(`${button}.click()`);
    await tab.waitFor(`${door}.dataset.revision===${JSON.stringify(String(BigInt(initial.revision)+1n))}`);
  }
  const latest = await tab.evaluate(`({... ${door}.dataset})`);
  const timing = await tab.evaluate("performance.getEntriesByType('resource').filter(r=>/\\/(manifests|objects)\\//.test(r.name)).map(r=>({url:r.name,transfer:r.transferSize,encoded:r.encodedBodySize,decoded:r.decodedBodySize}))");
  assert.equal(timing.length,expected.size);
  assert.equal(responses.size,expected.size);
  const objects = {};
  for (const [url,{role,bytes,sha256}] of expected) {
    const {id,response} = responses.get(url);
    const time = timing.find(r=>r.url===url);
    assert.equal(response.status,200);
    assert.equal(time.encoded,bytes);
    assert.equal(time.decoded,bytes);
    assert.equal(response.fromServiceWorker,false);
    const body = await tab.call('Network.getResponseBody',{requestId:id});
    const decoded = Buffer.from(body.body,body.base64Encoded?'base64':'utf8');
    assert.equal(decoded.length,bytes);
    assert.equal(digest(decoded),sha256);
    const headers = Object.fromEntries(Object.entries(response.headers).map(([k,v])=>[k.toLowerCase(),v]));
    assert.equal(headers['cache-control'],'public, max-age=31536000, immutable');
    assert.equal(headers['access-control-allow-origin'],site);
    assert.equal(headers['timing-allow-origin'],site);
    objects[role] = {url,bytes,sha256,transfer:time.transfer,encodedBody:time.encoded,cdpBytes:finished.get(id),
                     disk:response.fromDiskCache,cachedEvent:hits.has(id),cacheControl:headers['cache-control']};
  }
  assert.deepEqual(pagePolicy,{'/route.html':'no-store','/route/client.js':'no-store'});
  console.log(JSON.stringify({phase,initial,latest,objects,pagePolicy}));
} finally {
  await tab.close();
}
