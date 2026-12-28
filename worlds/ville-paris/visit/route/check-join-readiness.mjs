// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {openTab} from './browser-tab.mjs';
import {click} from './s6-browser-controls.mjs';
import {watchTransportWrites} from './door-network-writes.mjs';

const [debug,site,gateway,assets,transport,cache,manifestFile,output,mode='modules',wasmPolicy='ordinary']=process.argv.slice(2);
const manifest=JSON.parse(readFileSync(manifestFile));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const hash=sha(readFileSync(manifestFile));
const time=()=>performance.timeOrigin+performance.now();
const bundlePath='/route/visit-dependencies.js';
const dependencyPath=path=>path===bundlePath || path.startsWith('/osage-sdk/') || path.startsWith('/protobuf/');
assert(['modules','bundle'].includes(mode));

// Installed before navigation. No browser imports or requests.
function observe() {
  const sample=window.bootSample={writes:[]}, stamp=()=>performance.timeOrigin+performance.now();
  window.osageDoorNetwork=raw=>sample.writes.push(JSON.parse(raw));
  window.addEventListener('submit',e=>{
    if(e.target.id==='join-visit' && e.isTrusted)sample.submit=stamp();
  },true);
  window.addEventListener('keydown',e=>{
    if(e.isTrusted && e.target.id==='walk' && e.code==='KeyW') sample.key=stamp();
  },true);
  // WebGL2 copies the pixels of this exact frame to a buffer. Poll a fence so input
  // and rendering can continue during SwiftShader completion and readback.
  function verifyPixels(gl,frame) {
    const buffer=gl.createBuffer(), target=gl.PIXEL_PACK_BUFFER;
    const pixels=new Uint8Array(frame.width*frame.height*4);
    const previous=gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
    gl.bindBuffer(target,buffer);
    gl.bufferData(target,pixels.length,gl.STREAM_READ);
    gl.readPixels(0,0,frame.width,frame.height,gl.RGBA,gl.UNSIGNED_BYTE,0);
    gl.bindBuffer(target,previous);
    const fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
    gl.flush();
    function poll(){
      const done=gl.clientWaitSync(fence,0,0);
      if(done===gl.TIMEOUT_EXPIRED){setTimeout(poll,8);return;}
      if(done===gl.WAIT_FAILED)throw Error('WebGL readiness fence failed');
      const old=gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
      gl.bindBuffer(target,buffer);
      gl.getBufferSubData(target,0,pixels);
      gl.bindBuffer(target,old);
      gl.deleteSync(fence);
      gl.deleteBuffer(buffer);
      const colours=new Set();
      for(let i=0;i<pixels.length;i+=4*127)colours.add((pixels[i]<<16)|(pixels[i+1]<<8)|pixels[i+2]);
      Object.assign(frame,{colours:colours.size,readback:stamp()});
    }
    setTimeout(poll,8);
  }
  const dev=window.__THREE_DEVTOOLS__=new EventTarget();
  dev.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    let fineRoot, fineDraws;
    const renderDirect=r.renderBufferDirect;
    r.renderBufferDirect=function(camera,scene,geometry,material,object) {
      if(fineRoot){
        let node=object;
        while(node && node!==fineRoot)node=node.parent;
        if(node)fineDraws++;
      }
      return renderDirect.apply(this,arguments);
    };
    const render=r.render;
    r.render=function(scene,camera) {
      if(sample.ready && sample.detail && sample.acceptedFrame)return render.apply(this,arguments);
      const fine=scene.children.find(o=>o.visible && o.userData?.originWgs84 && o.userData.units==='metres');
      fineRoot=fine; fineDraws=0;
      const result=render.apply(this,arguments), at=stamp(), p=sample.display;
      fineRoot=undefined;
      const eye=camera.position.toArray();
      const controlled=p?.grounded && p.support==='collider/road' && p.eye.every((x,i)=>Math.abs(x-eye[i])<1e-5);
      const ready=!sample.ready && controlled;
      const confirmed=sample.confirmed && !sample.acceptedFrame && controlled && p.actor===sample.confirmed.actor;
      if(ready || confirmed || (!sample.detail && fineDraws>0)){
        const gl=r.getContext();
        const f={renderReturned:at,frames:r.info.render.frame,width:gl.drawingBufferWidth,height:gl.drawingBufferHeight,
          triangles:r.info.render.triangles,eye,projection:camera.projectionMatrix.toArray(),
          actor:p?.actor,support:p?.support,fine:fine?.name??null,fineDraws};
        if(ready)sample.ready=f;
        if(confirmed)sample.acceptedFrame=f;
        if(fineDraws>0 && !sample.detail)sample.detail=f;
        verifyPixels(gl,f);
      }
      return result;
    };
  });
}

// client.js already statically imports this exact URL before making its form visible.
async function observePrediction() {
  const {WalkPrediction}=await import('/route/prediction.js');
  const s=window.bootSample, stamp=()=>performance.timeOrigin+performance.now();
  const {display,step,reconcile}=WalkPrediction.prototype;
  WalkPrediction.prototype.display=function(...args){
    const p=display.apply(this,args);
    if(!s.acceptedFrame)s.display={actor:String(this.entity),grounded:p.grounded,support:p.support,eye:[p.x,p.y+1.65,p.z]};
    return p;
  };
  WalkPrediction.prototype.step=function(input){
    const length=this.pending.length,before={x:this.position.x,y:this.position.y,z:this.position.z};
    const result=step.call(this,input);
    if(!s.movement && input.forward && this.pending.length>length)
      s.movement={at:stamp(),actor:String(this.entity),seq:Number(this.applied)+this.pending.length,before,
                  after:{x:this.position.x,y:this.position.y,z:this.position.z},forward:input.forward};
    return result;
  };
  WalkPrediction.prototype.reconcile=function(pose){
    const result=reconcile.call(this,pose);
    if(!s.confirmed && s.movement && this.lastPose===pose && Number(pose.applied)>=s.movement.seq)
      s.confirmed={at:stamp(),actor:String(this.entity),seq:Number(pose.applied),feet:[pose.x,pose.y,pose.z]};
    return result;
  };
}

const requests=[],responses=new Map(),completed=new Map();
const wireRequests=new Map(), wireResponses=new Map();
const tab=await openTab(debug,(method,p)=>{
  if(method==='Network.requestWillBeSent') requests.push({id:p.requestId,url:p.request.url,wallMs:p.wallTime*1000,monotonic:p.timestamp});
  if(method==='Network.requestWillBeSentExtraInfo')wireRequests.set(p.requestId,p.headers);
  if(method==='Network.responseReceivedExtraInfo')wireResponses.set(p.requestId,p);
  if(method==='Network.responseReceived')responses.set(p.requestId,p.response);
  if(method==='Network.loadingFinished')completed.set(p.requestId,{bytes:p.encodedDataLength,monotonic:p.timestamp});
});
async function responseBody(request) {
  const body=await tab.call('Network.getResponseBody',{requestId:request.id});
  return Buffer.from(body.body,body.base64Encoded?'base64':'utf8');
}
async function scriptRecord(request, revalidate=false){
  const r=responses.get(request.id), finish=completed.get(request.id);
  assert(r?.status===200 && r.url===request.url && (revalidate || !r.fromDiskCache) && !r.fromServiceWorker && finish);
  const raw=await responseBody(request);
  const header=(headers,name)=>Object.entries(headers??{}).find(([k])=>k.toLowerCase()===name)?.[1];
  const cacheControl=header(r.headers,'cache-control');
  assert(finish.monotonic>=request.monotonic);
  let validation;
  if(revalidate){
    const wire=wireResponses.get(request.id);
    const etag=header(r.headers,'etag');
    const ifNoneMatch=header(wireRequests.get(request.id),'if-none-match');
    assert.equal(cacheControl,'no-cache');
    assert.equal(header(r.headers,'content-encoding'),'gzip');
    assert(etag && !etag.startsWith('W/'));
    // A warm content cache may still need a full response for a separate application resource.
    if(wire?.statusCode===304){
      assert.equal(cache,'warm');
      assert.equal(ifNoneMatch,etag);
    }else{
      assert.equal(wire?.statusCode,200);
      assert.notEqual(ifNoneMatch,etag);
      assert(finish.bytes>0 && finish.bytes<raw.length);
    }
    validation={status:wire.statusCode,etag,ifNoneMatch:ifNoneMatch??null,encoding:'gzip'};
  }else{
    assert.equal(cacheControl,'no-store',request.url);
    assert(finish.bytes>=raw.length);
  }
  return {path:new URL(request.url).pathname,sha256:sha(raw),bodyBytes:raw.length,cacheControl,
          ...(validation?{validation}:{}),encodedTransferBytes:finish.bytes,requestWallMs:request.wallMs,
          durationMs:(finish.monotonic-request.monotonic)*1000};
}
async function clock() {
  const rounds=[];
  for(let i=0;i<6;i++){
    const l=time(),browser=await tab.evaluate('performance.timeOrigin+performance.now()'),r=time();
    rounds.push([l-browser,r-browser]);
  }
  return rounds;
}
try{
  await tab.call('Page.enable');
  await tab.call('Network.enable',{maxTotalBufferSize:128000000,maxResourceBufferSize:12000000});
  await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:'('+observe.toString()+')();('+watchTransportWrites.toString()+')()'});
  const url=new URL('/route.html',site);
  url.search=new URLSearchParams({world:gateway,transport});
  await tab.call('Page.navigate',{url:url.href});
  await tab.waitFor("document.querySelector('#join-visit')?.hidden===false");
  const predictionRequests=()=>requests.filter(r=>new URL(r.url).pathname==='/route/prediction.js').length;
  assert.equal(predictionRequests(),1);
  const beforeProbe=requests.length;
  await tab.evaluate('('+observePrediction.toString()+')()');
  const calibration=await clock();
  const initial=requests.map(r=>r.url);
  assert.equal(predictionRequests(),1,'the probe fetched the predictor');
  const late=initial.slice(beforeProbe).map(u=>new URL(u).pathname);
  assert(late.every(path=>path==='/favicon.ico'),JSON.stringify(late));
  assert(initial.every(u=>!u.startsWith(assets+'/') && !dependencyPath(new URL(u).pathname) && new URL(u).pathname!=='/route/shared.js'),
         'authenticated SDK or content was fetched before submit');
  assert.equal(await tab.evaluate('bootSample.writes.length'),0);
  await tab.evaluate("document.querySelector('#credential').value="+JSON.stringify(process.env.OSAGE_VISIT_CREDENTIAL));
  await click(tab,'#join-visit button');
  await tab.waitFor('Boolean(bootSample.ready)');
  await tab.evaluate("document.querySelector('#walk').focus()");
  await tab.call('Input.dispatchKeyEvent',{type:'keyDown',key:'w',code:'KeyW',windowsVirtualKeyCode:87});
  await tab.waitFor('Boolean(bootSample.confirmed)');
  await tab.call('Input.dispatchKeyEvent',{type:'keyUp',key:'w',code:'KeyW',windowsVirtualKeyCode:87});
  await tab.waitFor('bootSample.detail?.readback && bootSample.acceptedFrame?.readback && bootSample.ready?.readback');
  calibration.push(...await clock());
  const {writes,display,...sample}=await tab.evaluate('bootSample');
  assert(sample.submit<sample.ready.renderReturned && sample.ready.renderReturned<=sample.key && sample.key<=sample.movement.at);
  assert(sample.movement.at<sample.confirmed.at && sample.detail.renderReturned>sample.submit);
  assert(sample.confirmed.at<=sample.acceptedFrame.renderReturned);
  for(const frame of [sample.ready,sample.detail,sample.acceptedFrame])assert(frame.colours>1 && frame.triangles>0 && frame.projection.every(Number.isFinite));
  assert.equal(sample.ready.actor,sample.movement.actor);
  assert.equal(sample.ready.actor,sample.confirmed.actor);
  const sent=writes.find(w=>w.message===2 && w.actor===sample.movement.actor && Number(w.first)<=sample.movement.seq &&
    Number(w.last)>=sample.movement.seq && w.atUnixMs>=sample.key && w.doneUnixMs<=sample.confirmed.at);
  assert(sent && !sent.threw && sent.lane===(transport==='websocket'?'websocket':'wt-datagram'));
  assert(writes[0].message===1 && writes[0].atUnixMs>=sample.submit);
  const objects={};
  const specs={manifest:{path:'manifests/'+hash+'.json',sha256:hash,bytes:readFileSync(manifestFile).length}};
  for(const k of ['route','contact','door','visual'])specs[k]=manifest.files[k];
  for(const [role,file] of Object.entries(specs)){
    const chosen=requests.filter(r=>r.url===assets+'/'+file.path);
    assert.equal(chosen.length,1);
    const {id,wallMs}=chosen[0],r=responses.get(id),bytes=completed.get(id)?.bytes;
    assert(r && r.status===200 && !r.fromServiceWorker && Number.isFinite(bytes));
    const raw=await responseBody(chosen[0]);
    assert.equal(raw.length,file.bytes);
    assert.equal(sha(raw),file.sha256);
    assert.equal(Boolean(r.fromDiskCache),cache==='warm',role+' disk cache');
    assert(cache==='warm'?bytes===0:bytes>=file.bytes);
    objects[role]={path:file.path,sha256:file.sha256,bodyBytes:file.bytes,encodedTransferBytes:bytes,
                   disk:Boolean(r.fromDiskCache),requestWallMs:wallMs};
  }
  const atPath=path=>requests.filter(r=>new URL(r.url).origin===site && new URL(r.url).pathname===path);
  const one=path=>{const matches=atPath(path);assert.equal(matches.length,1,path);return matches[0];};
  const dependencies=requests.filter(r=>new URL(r.url).origin===site && dependencyPath(new URL(r.url).pathname));
  const authenticated=[...requests.filter(r=>r.url.startsWith(assets+'/')),...dependencies,one('/route/shared.js')];
  assert(authenticated.every(r=>r.wallMs>=sample.submit-2));
  const expectedImports=mode==='bundle'?[bundlePath,bundlePath]:['/osage-sdk/index.js','/protobuf/index.js'];
  // Read browser response bodies only after recording all timed milestones.
  const html=await responseBody(one('/route.html'));
  const importMap=/<script type="importmap">([\s\S]*?)<\/script>/;
  const match=html.toString().match(importMap);
  assert(match);
  const map=JSON.parse(match[1]);
  assert.deepEqual([map.imports['@osage/sdk'],map.imports['@bufbuild/protobuf']],expectedImports);
  map.imports['@osage/sdk']='/osage-sdk/index.js';
  map.imports['@bufbuild/protobuf']='/protobuf/index.js';
  const normalizedHtml=html.toString().replace(importMap,'<script type="importmap">'+JSON.stringify(map)+'</script>');
  const routeDocument={sha256:sha(html),normalizedSha256:sha(normalizedHtml),imports:expectedImports};
  const graph=await Promise.all(dependencies.map(scriptRecord));
  assert.equal(new Set(graph.map(f=>f.path)).size,graph.length);
  if(mode==='bundle')assert.deepEqual(graph.map(f=>f.path),[bundlePath]);
  else {
    assert(graph.every(f=>f.path!==bundlePath));
    for(const path of expectedImports)one(path);
  }
  const sdk=one(expectedImports[0]), firstDependency=Math.min(...graph.map(f=>f.requestWallMs));
  assert(firstDependency>=sample.submit-2 && firstDependency<=writes[0].atUnixMs+2);
  const wasm=await scriptRecord(one('/route/bollard-motion.wasm'),wasmPolicy==='revalidate');
  const sessionEntry=await scriptRecord(one('/route/shared.js'));
  const hostMinusBrowserMs=[Math.max(...calibration.map(r=>r[0]))-1,Math.min(...calibration.map(r=>r[1]))+1];
  assert(hostMinusBrowserMs[0]<=hostMinusBrowserMs[1]);
  writeFileSync(output,JSON.stringify({transport,cache,manifest:hash,sample,wireOffer:sent,
    mode,routeDocument,graph,wasm,sessionEntry,sdkRequestWallMs:sdk.wallMs,hello:writes[0],objects,naturalPrejoinRequests:initial.map(u=>new URL(u).pathname),hostMinusBrowserMs},null,2)+'\n');
}finally{await tab.close();}
