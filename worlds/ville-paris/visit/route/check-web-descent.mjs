// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {openTab} from './browser-tab.mjs';

const [debug, site, manifestUrl, evidence, out] = process.argv.slice(2);
const fixture = JSON.parse(await readFile(evidence));
const assets = new URL(manifestUrl).origin;
assert.notEqual(assets, site);
const sha = data => createHash('sha256').update(data).digest('hex');
const separation = (a,b) => {
  for (const v of [a,b]) assert(Array.isArray(v) && v.length===3 && v.every(Number.isFinite));
  return Math.hypot(...a.map((x,i)=>x-b[i]));
};
const responses = new Map(), requests = [], connections = [], failures = [];
const tab = await openTab(debug,(method,p)=>{
  if (method==='Network.requestWillBeSent') requests.push(p.request.url);
  if (method==='Network.responseReceived') responses.set(p.response.url,{id:p.requestId,...p.response});
  if (['Network.webSocketCreated','Network.webTransportCreated'].includes(method)) connections.push(p.url);
  if (method==='Runtime.exceptionThrown') failures.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text);
});

async function completed(id,ticks) {
  const deadline = Date.now()+Math.max(90000, 8000*ticks/fixture.tick_hz);
  while (Date.now()<deadline) {
    const state = await tab.evaluate(`({failed:document.querySelector('#status')?.dataset.failed==='true',
      message:document.querySelector('#status')?.textContent, result:document.querySelector('canvas')?.dataset.result})`);
    if (state.failed || failures.length) throw Error([state.message,...failures].join('\n'));
    if (state.result) {
      const result = JSON.parse(state.result);
      if (result.route===id) return result;
    }
    await sleep(100);
  }
  throw Error('No completed descent for '+id);
}

async function capture(id) {
  const dom = await tab.evaluate(`(()=>{
    const canvas = document.querySelector('canvas'), r = canvas.getBoundingClientRect();
    const gl = canvas.getContext('webgl2'), ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return {clip:{x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1},
      buffer:[gl?.drawingBufferWidth,gl?.drawingBufferHeight], contextLost:gl?.isContextLost(),
      renderer:ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)};
  })()`);
  assert.equal(dom.contextLost,false);
  assert.deepEqual(dom.buffer,[1280,720]);
  const picture = await tab.call('Page.captureScreenshot',{format:'png',fromSurface:true,clip:dom.clip,captureBeyondViewport:true});
  const bytes = Buffer.from(picture.data,'base64');
  const pixels = await tab.evaluate(`(async()=>{
    const png = new Blob([Uint8Array.fromBase64(${JSON.stringify(picture.data)})],{type:'image/png'});
    const bitmap = await createImageBitmap(png);
    const ctx = new OffscreenCanvas(80,45).getContext('2d');
    ctx.drawImage(bitmap,0,0,80,45);
    const rgb = ctx.getImageData(0,0,80,45).data, counts = new Map();
    for (let i=0;i<rgb.length;i+=4) {
      const key=(rgb[i]<<16)|(rgb[i+1]<<8)|rgb[i+2];
      counts.set(key,(counts.get(key)??0)+1);
    }
    return {width:bitmap.width,height:bitmap.height,sampleColours:counts.size,
            nonModalSamples:80*45-Math.max(...counts.values())};
  })()`);
  assert(pixels.sampleColours>16 && pixels.nonModalSamples>40,'canvas screenshot lacks scene variation');
  const file=id+'.png';
  await writeFile(join(out,file),bytes);
  return {file,sha256:sha(bytes),...pixels,...dom};
}

try {
  await tab.call('Network.enable',{maxTotalBufferSize:64000000,maxResourceBufferSize:20000000});
  await tab.call('Runtime.enable');
  await tab.call('Emulation.setDeviceMetricsOverride',{width:1280,height:880,deviceScaleFactor:1,mobile:false});
  await tab.call('Page.bringToFront');
  const url = new URL('/descent.html',site);
  url.search = new URLSearchParams({manifest:manifestUrl,route:'rail',audit:'1'});
  await tab.call('Page.navigate',{url:url.href});
  await tab.waitFor("!!document.querySelector('canvas')");
  await tab.evaluate(`(() => {
    const canvas = document.querySelector('canvas');
    canvas.style.setProperty('width','1280px','important');
    canvas.style.setProperty('height','720px','important');
    document.querySelector('main').style.padding='0';
    document.documentElement.style.overflow='hidden';
  })()`);
  const routes = {};
  for (const id of ['rail','road','roof']) {
    const expected = fixture.routes[id];
    if (id!=='rail') await tab.evaluate(`(()=>{
      const select=document.querySelector('#route'); select.value=${JSON.stringify(id)};
      select.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    const result = await completed(id,expected.ticks);
    const photo = await capture(id);
    assert.equal(result.manifest,fixture.manifest);
    assert.equal(result.tick,expected.ticks);
    assert.deepEqual(result.viewport,photo.buffer);
    assert(result.frameIntervals>0 && Number.isFinite(result.frameP95Ms) && result.frameP95Ms>0);
    assert(Number.isInteger(result.triangles) && result.triangles>0);
    const camera = {eye:separation(result.eye,expected.eye),aim:separation(result.aim,expected.aim)};
    assert(camera.eye<1e-5 && camera.aim<1e-5,'final camera differs from replay');
    assert(result.firstContact,'missing first contact on '+id);
    const error = separation(result.firstContact.point,expected.point);
    routes[id] = {result,expected,point_error_m:error,camera_error_m:camera,screenshot:photo};
    await writeFile(join(out,id+'-result.json'),JSON.stringify(routes[id],null,2)+'\n');
    assert.equal(result.firstContact.surface,'collider/'+expected.support);
    assert.equal(result.firstContact.tick,expected.tick,'first contact tick differs on '+id);
    assert(error<=.01,`first contact on ${id} differs by ${error} m`);
  }
  assert.equal(new Set(Object.values(routes).map(r=>r.screenshot.sha256)).size,3);
  assert.deepEqual(connections,[]);
  assert.deepEqual(failures,[]);
  assert(requests.every(u=>[site,assets].includes(new URL(u).origin)), 'unexpected external request');
  const liveRequests = requests.filter(u=>/^\/(?:\.well-known\/|osage-sdk\/|state$|door$)/.test(new URL(u).pathname));
  assert.deepEqual(liveRequests,[]);
  const wanted = Object.fromEntries(Object.entries(fixture.objects).map(([role,f])=>[role,new URL(f.path,assets+'/').href]));
  assert.deepEqual(requests.filter(u=>new URL(u).origin===assets).sort(),Object.values(wanted).sort());
  const bodies = {};
  for (const [role,url] of [...Object.entries(wanted),['wasm',site+'/route/descent.wasm']]) {
    assert.equal(requests.filter(x=>x===url).length,1);
    const response=responses.get(url);
    assert.equal(response?.status,200);
    assert.equal(response.fromServiceWorker,false);
    const body=await tab.call('Network.getResponseBody',{requestId:response.id});
    const data=Buffer.from(body.body,body.base64Encoded?'base64':'utf8');
    const expected=role==='wasm'?fixture.wasm:fixture.objects[role];
    assert.equal(data.length,expected.bytes);
    assert.equal(sha(data),expected.sha256);
    bodies[role]={url,bytes:data.length,sha256:sha(data),disk:response.fromDiskCache};
  }
  console.log(JSON.stringify({routes,bodies,connections,requests,liveRequests}));
} finally {
  await tab.close();
}
