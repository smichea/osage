// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';

export function installRenderWindow() {
  const dev=window.__THREE_DEVTOOLS__??=new EventTarget();
  dev.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    const gl=r.getContext(), extension=gl.getExtension('WEBGL_debug_renderer_info');
    const state=window.renderWindow={rows:null,ready:false,renderer:extension&&gl.getParameter(extension.UNMASKED_RENDERER_WEBGL)};
    const render=r.render;
    r.render=function(scene,camera) {
      const start=state.rows && performance.now();
      const value=render.call(this,scene,camera);
      const width=gl.drawingBufferWidth,height=gl.drawingBufferHeight;
      state.ready=width===1280 && height===720;
      if(state.rows){
        const end=performance.now(),group=scene.children.find(c=>c.name==='sporting-visit');
        state.rows.push({at:performance.timeOrigin+start,cpuMs:end-start,width,height,
          eye:camera.position.toArray(),tick:Number(group?.userData.viewTick??0),meshes:group?.children.length??0,
          calls:r.info.render.calls,triangles:r.info.render.triangles,visible:document.visibilityState==='visible'});
      }
      return value;
    };
  });
}

// Use a separate document and SDK connection for the spectator, without starting a renderer.
async function joinObserver(gateway,transport,target) {
  const {connect,hello,v0,World}=await import('@osage/sdk');
  const {createFileRegistry}=await import('@bufbuild/protobuf');
  const session=await connect(gateway,hello('frame-window-observer','1',v0.Role.OBSERVER,v0.Tier.T1_MINIMAL),{transport});
  const world=new World(session.welcome), files=session.welcome.schemas.descriptors.file;
  const registry=createFileRegistry(files.find(f=>f.package==='paris.v1'),n=>files.find(f=>f.name===n));
  const score=registry.getMessage('paris.v1.TagPlayer'),display=registry.getMessage('paris.v1.TagDisplay');
  const live=window.frameObserver={session:String(session.welcome.sessionId),transport:session.transport,
    selected:session.welcome.suffixComponents,closed:false,messages:0,tick:0,revision:'0'};
  session.closed().then(()=>{live.closed=true;});
  session.onMessage(packet=>{
    world.apply(packet);live.messages++;
    const value=world.get(BigInt(target),'paris.tag_player/1',score);
    const pose=world.get(BigInt(target),'paris.tag_display/1',display);
    if(value)live.revision=String(value.lastTagRevision);
    if(pose?.complete)live.tick=Number(pose.tick);
  });
}

export async function addFrameObserver(tab,gateway,transport) {
  const {evaluate,waitFor}=tab;
  await evaluate(`(()=>{const f=document.createElement('iframe');f.hidden=true;f.id='frame-observer';
    f.src=targetPage.location.href;document.body.append(f);window.observerPage=f.contentWindow;})()`);
  await waitFor("observerPage.document.querySelector('#join-visit')?.hidden===false");
  const target=await evaluate('court.target');
  await evaluate('observerPage.eval('+JSON.stringify('('+joinObserver.toString()+')('+[gateway,transport,target].map(x=>JSON.stringify(x)).join(',')+')')+')');
  await waitFor('observerPage.frameObserver?.tick>0');
}

function summary(rows) {
  assert(rows.length>=10,'need at least ten completed renders per window');
  assert(rows.every(r=>r.width===1280&&r.height===720&&r.visible&&r.calls>0&&r.triangles>0));
  const active=rows.filter(r=>r.meshes>0&&r.tick>0);
  assert(new Set(active.map(r=>r.tick)).size>=5,'sporting time must advance in the visible scene');
  const intervals=rows.slice(1).map((r,i)=>r.at-rows[i].at);
  assert(intervals.every(ms=>ms>0));
  const q=(v,f)=>[...v].sort((a,b)=>a-b)[Math.ceil(f*v.length)-1];
  return {frames:rows.length,populatedSportFrames:active.length,intervalP50Ms:q(intervals,.5),intervalP95Ms:q(intervals,.95),
    renderCallP95Ms:q(rows.map(r=>r.cpuMs),.95),above33ms:intervals.filter(ms=>ms>1000/30).length,
    callsP50:q(rows.map(r=>r.calls),.5),trianglesP50:q(rows.map(r=>r.triangles),.5)};
}

export async function measureFrames(tab,format,transport,revision,waypointFile) {
  const {call,evaluate,waitFor}=tab;
  await waitFor(`observerPage.frameObserver.revision===${JSON.stringify(revision)}`);
  await call('Emulation.setDeviceMetricsOverride',{width:2560,height:720,deviceScaleFactor:1,mobile:false});
  await evaluate(`(()=>{const iframe=document.querySelector('#target-route');
    iframe.style.cssText='position:fixed;top:0;left:1280px;width:1280px;height:720px;border:0;z-index:1001';
    for(const w of [window,targetPage]){
      const c=w.document.querySelector('#walk');c.style.cssText='position:fixed;top:0;left:0;width:1280px;height:720px;max-width:none;z-index:1000';
    }})()`);
  await waitFor(`renderWindow.ready && targetPage.renderWindow.ready && document.elementFromPoint(640,360)===document.querySelector('#walk') &&
    document.elementFromPoint(1920,360)===document.querySelector('#target-route') && targetPage.document.elementFromPoint(640,360)===targetPage.document.querySelector('#walk')`);
  const shot=await call('Page.captureScreenshot',{format:'png',fromSurface:true});
  const png=Buffer.from(shot.data,'base64');
  assert.equal(png.readUInt32BE(16),2560);assert.equal(png.readUInt32BE(20),720);
  await writeFile(join(dirname(waypointFile),transport,'frame-window.png'),png);
  const raw=await evaluate(`(async()=>{
    await new Promise(r=>setTimeout(r,1200));
    const states=[renderWindow,targetPage.renderWindow],probe=()=>[formatProbe,targetPage.formatProbe].map(p=>p.report(court.target));
    const before=structuredClone(observerPage.frameObserver),wireBefore=structuredClone(probe()),start=performance.timeOrigin+performance.now();
    for(const state of states)state.rows=[];
    await new Promise(r=>setTimeout(r,8000));
    const end=performance.timeOrigin+performance.now(), pages=states.map(({renderer,rows})=>({renderer,rows}));
    for(const state of states)state.rows=null;
    const paths=w=>[...new Set(w.performance.getEntriesByType('resource').map(e=>new URL(e.name).pathname))].sort();
    return {start,end,pages,resources:[paths(window),paths(targetPage)],observerBefore:before,observerAfter:structuredClone(observerPage.frameObserver),wireBefore,wireAfter:probe()};})()`);
  const a=raw.observerBefore,b=raw.observerAfter;
  assert.equal(a.session,b.session);assert.equal(a.transport,transport);assert.equal(b.revision,revision);
  assert(!b.closed&&b.messages>a.messages&&b.tick>a.tick&&b.selected.length===0);
  for(const [i,p] of raw.pages.entries()){
    p.summary=summary(p.rows);assert.match(p.renderer,/SwiftShader/i);
    const prev=raw.wireBefore[i],next=raw.wireAfter[i];
    assert.equal(next.session,prev.session);assert.equal(next.transport,transport);
    const compact=i===1&&format==='compact-target';
    assert.equal(next.selected.includes(next.display),compact);
    const kind=compact?'componentSuffix':'componentChanged';
    assert(next.wireForActor[kind]>prev.wireForActor[kind]);
    if(!compact)assert.equal(next.wireForActor.componentSuffix,0);
    assert(p.rows[0].at<=raw.start+1000 && p.rows.at(-1).at>=raw.end-1000);
  }
  assert.notEqual(raw.wireAfter[1].session,b.session);
  return {...raw,format,screenshotSha256:createHash('sha256').update(png).digest('hex')};
}
