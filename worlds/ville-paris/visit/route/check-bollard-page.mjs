// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {kernelObserver,driveToBollard} from './observe-bollard-kernel.mjs';
import {openTab} from './browser-tab.mjs';

const [debug,site,gateway,recipeFile,out,mode]=process.argv.slice(2);
const spec=JSON.parse(await readFile(recipeFile,'utf8'));
const token=process.env.OSAGE_BOLLARD_CREDENTIAL;
const errors=[];
const kernel=process.env.OSAGE_BOLLARD_WASM_SHA256 && kernelObserver();
const tab=await openTab(debug,(method,event)=>{
  kernel?.event(method,event);
  if(method==='Runtime.exceptionThrown')errors.push(event.exceptionDetails.exception?.description||event.exceptionDetails.text);
});
const {call,evaluate,waitFor}=tab;
async function install() {
  const {Session}=await import('@osage/sdk');
  const {createFileRegistry,fromBinary}=await import('@bufbuild/protobuf');
  const p=window.bollardProbe={states:[],requests:[],results:[],trusted:false};
  if(new URL(location.href).searchParams.get('walk-worker')==='1') {
    const post=Worker.prototype.postMessage;
    const instances=new WeakSet();
    p.worker={opens:0,welcomes:0,envelopes:0,shapes:[]};
    Worker.prototype.postMessage=function(message) {
      if(message?.type==='open'&&!instances.has(this)){
        instances.add(this);p.worker.opens++;
        this.addEventListener('message',({data})=>{
          if(data?.type==='welcome')p.worker.welcomes++;
          if(data?.type==='envelope')p.worker.envelopes++;
        });
      }
      if(instances.has(this)&&message?.type==='bollardShape') {
        const {spec,vertices,indices}=message.data;
        p.worker.shapes.push({id:spec.id,model:spec.model_sha256,vertices:vertices.length/3,triangles:indices.length/3});
      }
      return post.apply(this,arguments);
    };
  }
  const digest=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  function schema(session,name) {
    const files=session.welcome.schemas.descriptors.file;
    const reg=createFileRegistry(files.find(f=>f.package==='paris.v1'),n=>files.find(f=>f.name===n));
    return reg.getMessage('paris.v1.'+name);
  }
  document.querySelector('#detach-bollard').addEventListener('click',e=>p.trusted=e.isTrusted,true);
  const send=Session.prototype.send,deliver=Session.prototype.deliver;
  Session.prototype.send=function(m) {
    if(m.case==='actionRequest'&&m.value.action==='paris.detach_bollard/1') {
      const args=fromBinary(schema(this,'DetachBollard'),m.value.arguments);
      p.requests.push({request:String(m.value.requestId),target:String(m.value.target),id:args.id,
        expectedRevision:String(args.expectedRevision),incarnation:args.incarnation});
    }
    return send.apply(this,arguments);
  };
  Session.prototype.deliver=function(frame) {
    const m=frame.message;
    p.session=String(this.welcome.sessionId);
    p.identity=this.welcome.identity.perWorldId;
    p.level=this.welcome.identity.level;
    if(m.case==='entityEnter'||m.case==='componentChanged') {
      const marker=this.welcome.schemas.types.find(t=>t.name==='paris.bollard/1')?.id;
      for(const c of m.value.components??[m.value.component]) if(c?.type===marker){
        const s=fromBinary(schema(this,'BollardState'),c.value);
        p.states.push({kind:m.case,id:s.id,target:String(m.value.entity),model:digest(s.modelSha256),revision:String(s.revision),detached:s.detached});
      }
    } else if(m.case==='actionResult'&&p.requests.some(r=>r.request===String(m.value.requestId))) {
      const s=m.value.status===1&&fromBinary(schema(this,'BollardState'),m.value.result);
      p.results.push({request:String(m.value.requestId),status:m.value.status,id:s.id,model:s&&digest(s.modelSha256),detached:s.detached,revision:String(s.revision)});
    }
    return deliver.apply(this,arguments);
  };
  const dev=window.__THREE_DEVTOOLS__=new EventTarget();
  dev.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    const render=r.render;
    r.render=function(scene,camera){
      const result=render.apply(this,arguments);
      const root=scene.getObjectByName('grenelle-bollard');
      if(!root?.visible)return result;
      p.rootRevision=root.userData.revision;
      if(p.capture){
        const resolve=p.capture;
        p.capture=null;
        const gl=r.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
        const read=()=>{const a=new Uint8Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,a);return a;};
        const shown=read();
        let hidden;
        try { root.visible=false;render.call(this,scene,camera);hidden=read(); }
        finally { root.visible=true;render.call(this,scene,camera); }
        let pixels=0,xMin=w,xMax=0,yMin=h,yMax=0;
        const mask=new Uint8Array(w*h);
        for(let i=0;i<w*h;i++) {
          const k=i*4;
          if(shown[k]===hidden[k]&&shown[k+1]===hidden[k+1]&&shown[k+2]===hidden[k+2]) continue;
          mask[i]=1;pixels++;
          const x=i%w,y=h-1-Math.floor(i/w);
          xMin=Math.min(xMin,x);xMax=Math.max(xMax,x);yMin=Math.min(yMin,y);yMax=Math.max(yMax,y);
        }
        const detail=gl.getExtension('WEBGL_debug_renderer_info');
        const row={pixels,box:[xMin,yMin,xMax,yMax],size:[w,h],position:root.position.toArray(),
          rotation:root.quaternion.toArray(),revision:root.userData.revision,triangles:root.getObjectByName('bollard').geometry.index.count/3,
          eye:camera.position.toArray(),camera:camera.quaternion.toArray(),device:gl.getParameter(detail.UNMASKED_RENDERER_WEBGL),
          status:document.querySelector('#bollard-status').textContent,disabled:document.querySelector('#detach-bollard').disabled,
          session:p.session,identity:p.identity,level:p.level,states:[...p.states]};
        crypto.subtle.digest('SHA-256',mask).then(hash=>resolve({...row,maskSha256:Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')}));
      }
      return result;
    };
  });
}
async function click(selector) {
  const {x,y}=await evaluate('(()=>{const r=document.querySelector('+JSON.stringify(selector)+').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()');
  for(const type of ['mousePressed','mouseReleased']) await call('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,x,y});
}
async function enter() {
  await waitFor("document.querySelector('#join-visit')?.hidden===false");
  await evaluate('('+install.toString()+')()');
  await evaluate("document.querySelector('#credential').value="+JSON.stringify(token));
  await click('#join-visit button');
  await waitFor('window.bollardProbe?.rootRevision!==undefined');
  // Tilt the normal visit camera towards the road so both poses fit the same view.
  const {x,y}=await evaluate("(()=>{const r=document.querySelector('#walk').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/3};})()");
  await call('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
  await call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,x,y,clickCount:1});
  await call('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x,y:y+145});
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,x,y:y+145,clickCount:1});
}
const data={mode};
async function sample(label,revision) {
  await waitFor('window.bollardProbe?.rootRevision==='+JSON.stringify(revision));
  const r=await evaluate('new Promise(resolve=>{bollardProbe.capture=resolve;})');
  await writeFile(join(out,label+'-observation.json'),JSON.stringify(r,null,2));
  assert.match(r.device,/SwiftShader/i);assert.match(r.status,new RegExp('révision '+revision));
  assert.equal(r.identity,'bollard-page');assert(r.level>=1);
  const expected=revision==='0'?spec.anchor_m:spec.detached_pivot_m;
  assert(expected.every((v,i)=>Math.abs(v-r.position[i])<1e-5));
  assert((revision==='0'?[0,0,0,1]:spec.detached_rotation_xyzw).every((v,i)=>Math.abs(v-r.rotation[i])<1e-5));
  assert.equal(r.disabled,revision!=='0');assert(r.pixels>0,'visible bollard contributes no framebuffer pixels');
  assert(r.triangles>0);assert(r.states.some(s=>s.id===spec.id && s.model===spec.model_sha256 && s.revision===revision && s.detached===(revision!=='0')));
  const shot=await call('Page.captureScreenshot',{format:'png',fromSurface:true});
  await writeFile(join(out,label+'.png'),Buffer.from(shot.data,'base64'));
  if(mode==='worker') {
    r.worker=await evaluate('bollardProbe.worker');
    assert.equal(r.worker.opens,1);assert.equal(r.worker.welcomes,1);assert(r.worker.envelopes>0);
    assert(r.worker.shapes.some(s=>s.id===spec.id&&s.model===spec.model_sha256&&s.triangles===r.triangles));
  }
  data[label]=r;
}
try {
  await call('Runtime.enable');await call('Page.enable');
  await call('Emulation.setDeviceMetricsOverride',{width:960,height:640,deviceScaleFactor:1,mobile:false});
  if(kernel)await kernel.install(tab);
  const url=new URL('/route.html',site);url.search=new URLSearchParams({world:gateway,transport:'websocket'});
  if(mode==='worker')url.searchParams.set('walk-worker','1');
  await call('Page.navigate',{url:url.href});await enter();await sample('anchored','0');
  await click('#detach-bollard');
  await waitFor('bollardProbe.results.length===1');
  await sample('detached','1');
  const op=await evaluate('({requests:bollardProbe.requests,results:bollardProbe.results,trusted:bollardProbe.trusted})');
  assert(op.trusted);assert.equal(op.requests.length,1);
  const [action]=op.requests;data.action=action;const [result]=op.results;data.result=result;
  assert.equal(action.id,spec.id);assert.equal(action.expectedRevision,'0');assert(action.incarnation);
  assert.deepEqual(result,{request:action.request,status:1,id:spec.id,model:spec.model_sha256,detached:true,revision:'1'});
  assert.notEqual(data.anchored.maskSha256,data.detached.maskSha256);
  assert(data.anchored.eye.every((v,i)=>Math.abs(v-data.detached.eye[i])<.001));
  assert.deepEqual(data.anchored.camera,data.detached.camera);
  if(kernel)data.motion=await driveToBollard(tab,kernel,mode,process.env.OSAGE_BOLLARD_WASM_SHA256,spec,data.detached);
  await call('Page.reload',{ignoreCache:false});await enter();await sample('rejoined','1');
  assert.notEqual(data.rejoined.session,data.anchored.session);
  assert(data.rejoined.states.some(s=>s.kind==='entityEnter'&&s.target===action.target&&s.revision==='1'));
  assert.equal(await evaluate('bollardProbe.requests.length'),0);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify(data));
} finally {await tab.close();}
