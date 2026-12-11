// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {observeReplacements, capture, checkAdapter} from './check-descent-scene.mjs';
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
const paging=fixture.pages, pageBase=new URL('/pages/',assets).href;
const pageRequests=new Map(), fineFlights=new Set();
let networkPeak=0;
const tab = await openTab(debug,(method,p)=>{
  if (method==='Network.requestWillBeSent') {
    const url=p.request.url;
    requests.push(url);
    if (paging && url.startsWith(pageBase)) {
      const file=url.slice(pageBase.length);
      pageRequests.set(p.requestId,{file,url,id:p.requestId});
      if (paging.assets[file]?.kind==='fine') fineFlights.add(p.requestId);
      networkPeak=Math.max(networkPeak,fineFlights.size);
    }
  }
  const page=pageRequests.get(p.requestId);
  if (page && method==='Network.responseReceived') Object.assign(page,{status:p.response.status,disk:p.response.fromDiskCache});
  if (page && (method==='Network.loadingFinished'||method==='Network.loadingFailed')) {
    fineFlights.delete(p.requestId);
    Object.assign(page,method==='Network.loadingFinished'?{finished:true,wireBytes:p.encodedDataLength}:{failed:p.errorText,cancelled:p.canceled});
  }
  if (method==='Network.responseReceived') responses.set(p.response.url,{id:p.requestId,...p.response});
  if (['Network.webSocketCreated','Network.webTransportCreated'].includes(method)) connections.push(p.url);
  if (method==='Runtime.consoleAPICalled' && p.type==='error') {
    failures.push(p.args.map(value=>value.value??value.description).join(' '));
  }
  if (method==='Runtime.exceptionThrown') failures.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text);
});

async function pageBodies(routes) {
  assert.equal(fineFlights.size,0);
  assert(networkPeak>0 && networkPeak<=4,'actual concurrent fine-page requests exceeded four');
  const completed=[],aborted=[];
  for (const request of pageRequests.values()) {
    const source=paging.assets[request.file];
    assert(source,'unexpected page resource '+request.file);
    if (request.failed) {
      assert(request.cancelled || request.failed==='net::ERR_ABORTED','unexpected page failure '+request.failed);
      aborted.push({file:request.file,reason:request.failed});
      continue;
    }
    assert(request.finished && request.status===200,request.file);
    const body=await tab.call('Network.getResponseBody',{requestId:request.id});
    const bytes=Buffer.from(body.body,body.base64Encoded?'base64':'utf8');
    assert.equal(bytes.length,source.bytes);
    assert.equal(sha(bytes),source.sha256,request.file);
    completed.push({kind:source.kind,file:request.file,bytes:bytes.length,sha256:source.sha256,
                    disk:request.disk,wireBytes:request.wireBytes});
  }
  for (const name of [paging.index,paging.parent])
    assert.equal(completed.filter(x=>x.file===name).length,1,'expected one complete '+name);
  const fine=new Set(completed.filter(x=>x.kind==='fine').map(x=>x.file));
  assert(fine.size>=2,'expected multiple distinct fine pages');
  for (const route of Object.values(routes)) {
    const snap=route.result.visualPages;
    assert.equal(snap.index,pageBase+paging.index);
    assert.deepEqual(snap.errors,[]);
    assert(snap.maxInFlight>=1 && snap.maxInFlight<=4);
    const tiles=snap.residentTiles.map(v=>v.join('/')).sort();
    assert.equal(new Set(tiles).size,snap.resident);
    assert.equal(tiles.length,snap.resident);
    assert(tiles.length>0);
    for (const key of tiles) assert(fine.has(paging.tiles[key].file),'resident without a measured response: '+key);
    assert.equal(snap.parentPlacementsHidden,tiles.reduce((n,key)=>n+paging.tiles[key].count,0));
    assert.deepEqual(route.draws.last.tiles,tiles);
    assert.equal(route.draws.last.hidden,snap.parentPlacementsHidden);
    assert.deepEqual(route.draws.issues,[]);
    assert(route.draws.count>0 && route.draws.combined>0);
  }
  return {maxConcurrentFine:networkPeak,distinctFine:fine.size,completed,aborted};
}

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

// Count the commands that reach Dawn, independently of three.js renderer statistics.
function observeGPU(mode) {
  if (mode==='webgpu-fallback') {
    Object.defineProperty(navigator,'gpu',{value:undefined});
    return;
  }
  const audit=window.gpuDraws={direct:0,indirect:0,errors:[],adapter:null};
  for (const method of ['draw','drawIndexed','drawIndirect','drawIndexedIndirect']) {
    const prototype=GPURenderPassEncoder.prototype, original=prototype[method];
    prototype[method]=function(...args) {
      audit[method.endsWith('Indirect')?'indirect':'direct']++;
      return original.apply(this,args);
    };
  }
  const original=GPUAdapter.prototype.requestDevice;
  GPUAdapter.prototype.requestDevice=async function(...args) {
    const device=await original.apply(this,args), info=this.info;
    audit.adapter={vendor:info.vendor,architecture:info.architecture,fallback:info.isFallbackAdapter};
    device.addEventListener('uncapturederror', e=>audit.errors.push(e.error.message));
    return device;
  };
}


try {
  await tab.call('Network.enable',{maxTotalBufferSize:64000000,maxResourceBufferSize:20000000});
  await tab.call('Runtime.enable');
  await tab.call('Page.enable');
  if (fixture.renderer?.startsWith('webgpu')) {
    await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:'('+observeGPU.toString()+')('+JSON.stringify(fixture.renderer)+')'});
  }
  if (paging) {
    await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:'('+observeReplacements.toString()+')('+JSON.stringify(paging.tiles)+')'});
  }
  await tab.call('Emulation.setDeviceMetricsOverride',{width:1280,height:880,deviceScaleFactor:1,mobile:false});
  await tab.call('Page.bringToFront');
  const url = new URL('/descent.html',site);
  url.search = new URLSearchParams({manifest:manifestUrl,route:'rail',audit:'1'});
  if (fixture.renderer?.startsWith('webgpu')) url.searchParams.set('renderer',
    fixture.renderer==='webgpu-fallback'?'webgpu':fixture.renderer);
  if (paging) url.searchParams.set('pages',pageBase+paging.index);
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
    const photo = await capture(tab,out,id);
    assert.equal(result.manifest,fixture.manifest);
    assert.equal(result.tick,expected.ticks);
    assert.deepEqual(result.viewport,photo.buffer);
    assert(result.frameIntervals>0 && Number.isFinite(result.frameP95Ms) && result.frameP95Ms>0);
    const gpu = ['webgpu','webgpu-direct'].includes(fixture.renderer);
    assert.equal(result.backend,gpu?'webgpu':'webgl2');
    checkAdapter(fixture.graphics,photo.renderer);
    if (!gpu) assert(Number.isInteger(result.triangles) && result.triangles>0);
    if (fixture.renderer==='webgpu-fallback') assert(await tab.evaluate("document.body.innerText.includes('WebGPU indisponible')"));
    const camera = {eye:separation(result.eye,expected.eye),aim:separation(result.aim,expected.aim)};
    assert(camera.eye<1e-5 && camera.aim<1e-5,'final camera differs from replay');
    assert(result.firstContact,'missing first contact on '+id);
    const error = separation(result.firstContact.point,expected.point);
    routes[id] = {result,expected,point_error_m:error,camera_error_m:camera,screenshot:photo};
    if (gpu) {
      const draws=await tab.evaluate('window.gpuDraws');
      assert.deepEqual(draws.errors,[]);
      assert(draws.direct>0);
      const previous=Object.values(routes).at(-2)?.gpuDraws?.indirect ?? 0;
      if (fixture.renderer==='webgpu') assert(draws.indirect>previous,'no indirect draw on '+id);
      else assert.equal(draws.indirect,0);
      routes[id].gpuDraws=draws;
    }
    if (paging) routes[id].draws=await tab.evaluate('window.pageDraws');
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
  const immutable=requests.filter(u=>new URL(u).origin===assets && !(paging && u.startsWith(pageBase)));
  assert.deepEqual(immutable.sort(),Object.values(wanted).sort());
  const pageNetwork=paging?await pageBodies(routes):undefined;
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
  console.log(JSON.stringify({routes,bodies,connections,requests,liveRequests,pageNetwork}));
} finally {
  await tab.close();
}
