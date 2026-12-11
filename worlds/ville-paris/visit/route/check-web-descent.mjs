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
  if (method==='Runtime.exceptionThrown') failures.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text);
});

// Observe Three's actual scene graph just before rendering. A fine group must
// replace precisely its indexed parent children on every captured draw.
function observeReplacements(tiles) {
  const tools = window.__THREE_DEVTOOLS__ = new EventTarget();
  const audit=window.pageDraws={count:0,withFine:0,combined:0,issues:[],last:null,owners:{parent:null,tiles:{}}};
  const issue=s=>{if (audit.issues.length<10) audit.issues.push(s);};
  tools.addEventListener('observe',({detail:renderer})=>{
    if (!renderer.isWebGLRenderer) return;
    const render=renderer.render;
    renderer.render=function(scene,camera) {
      const parents=scene.children.filter(g=>g.name==='osage/visual-parent');
      const fine=scene.children.filter(g=>g.name.startsWith('osage/visual-tile/'));
      const ids=fine.map(g=>g.name.slice('osage/visual-tile/'.length));
      const keys=[...new Set(ids)].sort();
      if (parents.length!==1 || !parents[0]?.visible) issue('missing/duplicate visible parent');
      if (keys.length!==fine.length || fine.some(g=>!g.visible)) issue('duplicate or invisible fine group');
      const nodes=g=>g.children.map(child=>child.userData.osage_source_node);
      if (parents[0] && !audit.owners.parent) audit.owners.parent=nodes(parents[0]);
      fine.forEach((group,i)=>{
        const ownerIds=nodes(group),key=ids[i], prior=audit.owners.tiles[key];
        if (!ownerIds.every(Number.isInteger)) issue('missing source owner '+key);
        if (prior && (ownerIds.length!==prior.length || ownerIds.some((n,j)=>n!==prior[j]))) issue('owner changed on reload '+key);
        if (!prior) audit.owners.tiles[key]=ownerIds;
      });
      const hidden=new Set();
      for (const key of keys) {
        const t=tiles[key];
        if (!t) { issue('unknown tile '+key); continue; }
        for(let i=t.first;i<t.first+t.count;i++) {
          if (hidden.has(i)) issue('overlapping placement '+i);
          hidden.add(i);
        }
      }
      const children=parents[0]?.children??[];
      if ([...hidden].some(i=>i<0||i>=children.length)) issue('parent range missing from render tree');
      if (children.some((child,i)=>child.visible===hidden.has(i))) issue('double or missing tile replacement');
      audit.count++;
      if (fine.length) audit.withFine++;
      if (fine.length && children.length>hidden.size) audit.combined++;
      audit.last={tiles:keys,hidden:hidden.size,parentSize:children.length};
      return render.call(this,scene,camera);
    };
  });
}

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
  if (paging) {
    await tab.call('Page.enable');
    await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:'('+observeReplacements.toString()+')('+JSON.stringify(paging.tiles)+')'});
  }
  await tab.call('Emulation.setDeviceMetricsOverride',{width:1280,height:880,deviceScaleFactor:1,mobile:false});
  await tab.call('Page.bringToFront');
  const url = new URL('/descent.html',site);
  url.search = new URLSearchParams({manifest:manifestUrl,route:'rail',audit:'1'});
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
