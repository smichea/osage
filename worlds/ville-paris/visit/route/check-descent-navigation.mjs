// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {openTab} from './browser-tab.mjs';
import {capture, observeReplacements} from './check-descent-scene.mjs';

const [debug, site, manifest, evidence, out] = process.argv.slice(2);
const fixture = JSON.parse(await readFile(evidence));
const roof = JSON.parse(await readFile(join(out,'roof-result.json')));
const pages = new URL('/pages/'+fixture.pages.index,manifest).href;
const walk = new URL('/route.html',site);
walk.search = new URLSearchParams({manifest,pages});

let holding = true;
const held = new Map(), cancelled = new Set(), failures = [];
const tab = await openTab(debug,(method,event) => {
  if (method==='Fetch.requestPaused') {
    if (holding) held.set(event.networkId,event.request.url);
    else tab.call('Fetch.continueRequest',{requestId:event.requestId}).catch(e=>failures.push(e.message));
  }
  if (method==='Network.loadingFailed' && held.has(event.requestId) && event.canceled) {
    cancelled.add(event.requestId);
  }
  if (method==='Runtime.exceptionThrown') failures.push(event.exceptionDetails.exception?.description ?? event.exceptionDetails.text);
});

async function until(predicate,description) {
  const limit=Date.now()+100000;
  while (!await predicate()) {
    assert.deepEqual(failures,[]);
    if (Date.now()>limit) throw Error('Timed out waiting for '+description);
    await sleep(100);
  }
}

try {
  await tab.call('Page.enable');
  await tab.call('Runtime.enable');
  await tab.call('Network.enable');
  await tab.call('Network.setCacheDisabled',{cacheDisabled:true});
  await tab.call('Fetch.enable',{patterns:[{urlPattern:new URL('*.vpage',pages).href,requestStage:'Response'}]});
  await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:
    "if (location.pathname==='/descent.html') ("+observeReplacements.toString()+')('+JSON.stringify(fixture.pages.tiles)+')'});
  await tab.call('Emulation.setDeviceMetricsOverride',{width:1280,height:880,deviceScaleFactor:1,mobile:false});
  await tab.call('Page.bringToFront');
  await tab.call('Page.navigate',{url:walk.href});
  await tab.waitFor("document.querySelector('#descent-link')?.hidden===false");
  const link=await tab.evaluate(`(() => {
    const a=document.querySelector('#descent-link a');
    a.scrollIntoView({block:'center'});
    const r=a.getBoundingClientRect();
    return {href:a.href,x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  const target=new URL(link.href);
  assert.equal(target.origin,site);
  assert.equal(target.pathname,'/descent.html');
  assert.deepEqual(Object.fromEntries(target.searchParams),{manifest,pages});
  for (const type of ['mousePressed','mouseReleased']) {
    await tab.call('Input.dispatchMouseEvent',{type,x:link.x,y:link.y,button:'left',clickCount:1});
  }
  await tab.waitFor("location.pathname==='/descent.html' && !!document.querySelector('canvas')");
  assert.equal(await tab.evaluate('location.href'),link.href);
  await tab.evaluate(`(() => {
    const canvas=document.querySelector('canvas');
    canvas.style.setProperty('width','1280px','important');
    canvas.style.setProperty('height','720px','important');
    document.querySelector('main').style.padding='0';
    document.documentElement.style.overflow='hidden';
  })()`);
  await until(()=>held.size>0,'fine page response on the rail approach');
  const start=await tab.evaluate("({route:document.querySelector('#route').value,count:pageDraws.count})");
  assert.equal(start.route,'rail');
  await tab.waitFor('pageDraws.count > '+(start.count+1));
  const heldDraw=await tab.evaluate('pageDraws.last');
  assert.equal(heldDraw.parentSize,roof.draws.last.parentSize);
  assert.deepEqual(heldDraw.tiles,[]);
  assert.equal(heldDraw.hidden,0);

  holding=false;
  await tab.evaluate("document.querySelector('#route').focus()");
  for (const type of ['keyDown','keyUp']) await tab.call('Input.dispatchKeyEvent',{type,key:'End',code:'End',windowsVirtualKeyCode:35});
  await tab.waitFor("document.querySelector('#route').value==='roof'");
  await until(()=>cancelled.size===held.size,'Chromium cancellation of every held rail response');
  await until(()=>tab.evaluate("document.querySelector('#status').textContent.startsWith('Premier contact')"),'roof landing');
  const final=await tab.evaluate('pageDraws');
  assert.deepEqual(final.issues,[]);
  assert.deepEqual(final.last,roof.draws.last);
  const picture=await capture(tab,out,'navigation-roof');
  assert.equal(picture.sha256,roof.screenshot.sha256,'switched roof differs from the uninterrupted replay');
  assert.deepEqual(failures,[]);
  console.log(JSON.stringify({walk:walk.href,clicked:link.href,from:start.route,to:'roof',
    held:[...held.values()],cancelled:cancelled.size,heldDraw,checkedDraws:final.count,
    final:final.last,screenshot:picture}));
} finally {
  await tab.close();
}
