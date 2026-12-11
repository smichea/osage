// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {openTab} from './browser-tab.mjs';

const [debugA,debugB,site,gateway,file,journal,out,pathMode,courtyardFile]=process.argv.slice(2);
const route=JSON.parse(await readFile(file));
const guide=process.env.OSAGE_SCOPE_GUIDE;
const tokens=JSON.parse(process.env.OSAGE_SCOPE_CREDS);
const digest=async()=>createHash('sha256').update(await readFile(journal)).digest('hex');
const save=(name,data)=>writeFile(join(out,name+'.json'),JSON.stringify(data,null,2)+'\n');

async function instrument() {
  const {Session,World,types,components}=await import('@osage/sdk');
  const {createFileRegistry}=await import('@bufbuild/protobuf');
  const p=window.scopeProbe={sessions:[],states:[],actions:[],trustedKeys:0,clicks:0,mesh:undefined};
  document.querySelector('#walk').addEventListener('keydown',e=>{if(e.isTrusted)p.trustedKeys++;},true);
  document.querySelector('#detach-bollard').addEventListener('click',e=>{if(e.isTrusted)p.clicks++;},true);
  p.worker={opens:0,welcomes:0,poses:0};
  const post=Worker.prototype.postMessage;
  Worker.prototype.postMessage=function(message){
    if(message?.type==='open'){
      p.worker.opens++;
      this.addEventListener('message',({data})=>{
        if(data?.type==='welcome')p.worker.welcomes++;
        if(data?.type==='pose')p.worker.poses++;
      });
    }
    return post.apply(this,arguments);
  };
  let registry;
  const deliver=Session.prototype.deliver,send=Session.prototype.send,apply=World.prototype.apply;
  Session.prototype.deliver=function(packet){
    const session=String(this.welcome.sessionId);
    if(!p.sessions.includes(session))p.sessions.push(session);
    p.identity=this.welcome.identity.perWorldId;
    const files=this.welcome.schemas.descriptors.file;
    registry??=createFileRegistry(files.find(f=>f.package==='paris.v1'),n=>files.find(f=>f.name===n));
    const m=packet.message;
    if(m.case==='actionResult')p.result={id:String(m.value.requestId),status:m.value.status};
    return deliver.apply(this,arguments);
  };
  Session.prototype.send=function(m){
    if(m.case==='actionRequest')p.actions.push({action:m.value.action,id:String(m.value.requestId),target:String(m.value.target)});
    return send.apply(this,arguments);
  };
  World.prototype.apply=function(packet){
    const events=apply.apply(this,arguments);
    if(!registry)return events;
    const actor=this.controlledBy(p.identity);
    if(actor!==undefined){
      p.actor=String(actor);
      const cp=this.get(actor,'paris.walk_pose/1',registry.getMessage('paris.v1.WalkPose'));
      const feet=cp??this.get(actor,types.transform,components.TransformSchema)?.translation;
      if(feet)p.pose={x:feet.x,y:feet.y,z:feet.z,applied:String(cp?.applied??0),tick:String(this.tick)};
    }
    for(const e of events){
      if(e.kind==='left' && String(e.entity)===p.object){
        p.states.push({kind:'left',pose:p.pose});continue;
      }
      if(e.kind!=='entered' && e.typeName!=='paris.bollard/1')continue;
      const b=this.get(e.entity,'paris.bollard/1',registry.getMessage('paris.v1.BollardState'));
      if(b){p.object=String(e.entity);p.states.push({kind:e.kind,id:p.object,revision:String(b.revision),
        detached:b.detached,model:Array.from(b.modelSha256,x=>x.toString(16).padStart(2,'0')).join(''),pose:p.pose});}
    }
    return events;
  };
  const dev=window.__THREE_DEVTOOLS__=new EventTarget();
  dev.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    const render=r.render;
    r.render=function(scene,camera) {
      const result=render.apply(this,arguments),root=scene.getObjectByName('grenelle-bollard');
      p.camera={yaw:camera.rotation.y,eye:camera.position.toArray(),aim:camera.quaternion.toArray()};
      if(root)p.mesh={visible:root.visible,revision:root.userData.revision,rotation:root.quaternion.toArray()};
      return result;
    };
  });
}

async function click(tab,sel){
  const pos=await tab.evaluate('(()=>{const r=document.querySelector('+JSON.stringify(sel)+').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()');
  for(const type of ['mousePressed','mouseReleased'])await tab.call('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...pos});
}
async function enter(tab,token,worker){
  await tab.call('Page.enable');
  await tab.call('Emulation.setDeviceMetricsOverride',{width:480,height:360,deviceScaleFactor:1,mobile:false});
  const url=new URL('/route.html',site);
  url.search=new URLSearchParams({world:gateway,transport:'websocket'});
  if(worker)url.searchParams.set('walk-worker','1');
  await tab.call('Page.navigate',{url:url.href});
  await tab.waitFor("document.querySelector('#join-visit')?.hidden===false");
  await tab.evaluate('('+instrument.toString()+')()');
  await tab.evaluate("document.querySelector('#credential').value="+JSON.stringify(token));
  await click(tab,'#join-visit button');
  await tab.waitFor("scopeProbe.pose && scopeProbe.mesh?.visible && scopeProbe.mesh.revision==='0'");
}
const tabs=[],states=tab=>tab.evaluate('scopeProbe'),log=[];
const start=Date.now();
try{
  const scripts=[];
  for(const debug of [debugA,debugB]){
    const ids=new Map();scripts.push(ids);
    tabs.push(await openTab(debug,(method,e)=>{
      if(method==='Debugger.scriptParsed' && e.url.startsWith(site+'/route/'))ids.set(new URL(e.url).pathname,e.scriptId);
    }));
  }
  const [actor,witness]=tabs;
  await enter(actor,tokens[0],guide==='writer-worker');await enter(witness,tokens[1],guide==='writer-main');
  const first=await Promise.all(tabs.map(states));
  assert.deepEqual(first.map(p=>p.identity),['bollard-traveller','bollard-witness']);
  assert.notEqual(first[0].actor,first[1].actor);
  assert.notEqual(first[0].sessions[0],first[1].sessions[0]);
  assert.equal(first[0].object,first[1].object);
  const labels={};
  async function guidance(stage,expected){
    if(!guide)return;
    const text="(()=>{const label=document.querySelector('#courtyard-guidance');return label && !label.hidden && label.textContent;})()";
    try {
      await Promise.all(tabs.map((tab,i)=>tab.waitFor("("+text+"||'').startsWith("+JSON.stringify(i===0?expected:'Cour de Grenelle')+")")));
    } catch(error) {
      const observed=await Promise.all(tabs.map(tab=>tab.evaluate('({label:'+text+',camera:scopeProbe.camera,pose:scopeProbe.pose})')));
      await save('guidance-failure',{stage,expected,observed});throw error;
    }
    labels[stage]=await Promise.all(tabs.map(tab=>tab.evaluate(text)));
    await save('guidance',labels);
  }
  await guidance('departure','Cour de Grenelle');
  await click(actor,'#detach-bollard');
  await Promise.all(tabs.map(t=>t.waitFor("scopeProbe.mesh?.revision==='1' && scopeProbe.mesh.visible")));
  await actor.waitFor('scopeProbe.result?.status===1');
  const committed=await digest(), result={object:first[0].object,first,committed:await Promise.all(tabs.map(states)),stations:log};
  if(guide) {
    result.pageSourceSha256=await Promise.all(tabs.map(async(tab,i)=>{
      await tab.call('Debugger.enable');
      const hashes={};
      for(const path of ['/route/client.js','/route/courtyard-guide.js','/route/shared.js']){
        assert(scripts[i].has(path),'missing application script '+path);
        const {scriptSource}=await tab.call('Debugger.getScriptSource',{scriptId:scripts[i].get(path)});
        hashes[path]=createHash('sha256').update(scriptSource).digest('hex');
      }
      await tab.call('Debugger.disable');
      return hashes;
    }));
    assert.deepEqual(result.pageSourceSha256[0],result.pageSourceSha256[1]);
  }
  await save('committed',result);
  const spawn=first[0].pose;
  let held=[];
  async function keys(next) {
    const key=k=>({key:k.toLowerCase(),code:'Key'+k,windowsVirtualKeyCode:k.charCodeAt(0)});
    for(const k of held.filter(k=>!next.includes(k)))await actor.call('Input.dispatchKeyEvent',{type:'keyUp',...key(k)});
    for(const k of next.filter(k=>!held.includes(k)))await actor.call('Input.dispatchKeyEvent',{type:'keyDown',...key(k)});
    held=next;
  }
  await actor.evaluate("document.querySelector('#walk').focus()");
  async function go(goal){
    const limit=Date.now()+30000;
    while(Date.now()<limit){
      const {p,yaw}=await actor.evaluate('({p:scopeProbe.pose,yaw:scopeProbe.camera.yaw})');
      const fx=-Math.sin(yaw),fz=-Math.cos(yaw);
      const dx=goal[0]-p.x,dz=goal[1]-p.z;
      if(Math.hypot(dx,dz)<.48){
        await keys([]);
        // The guide advances on a drawn pose. Let the departing input drain and observe
        // a render at this corner before starting the next leg from an SDK sample.
        const at=await actor.evaluate("({pose:scopeProbe.pose,camera:scopeProbe.camera,guide:document.querySelector('#courtyard-guidance')?.textContent})");
        if(Math.hypot(at.camera.eye[0]-goal[0],at.camera.eye[2]-goal[1])<.72){
          log.push({goal,...at,elapsed_ms:Date.now()-start});await save('stations',log);return;
        }
        await pause(100);continue;
      }
      const sector=Math.round(Math.atan2(-dx*fz+dz*fx,dx*fx+dz*fz)/(Math.PI/4));
      const next=[];
      if(Math.abs(sector)<=1)next.push('W');
      if(Math.abs(sector)>=3)next.push('S');
      if(sector>0 && sector<4)next.push('D');
      if(sector<0 && sector>-4)next.push('A');
      await keys(next);await pause(130);
    }
    throw Error('Travel stalled before '+JSON.stringify(goal)+' at '+JSON.stringify(await actor.evaluate('scopeProbe.pose')));
  }
  async function photo(label,lookAt){
    await keys([]);
    // Turn the normal pointer-controlled camera toward the way back into the passage.
    await actor.evaluate("document.querySelector('#walk').scrollIntoView({block:'center'})");
    for(let i=0;i<15;i++){
      const {eye,yaw}=await actor.evaluate('scopeProbe.camera');
      const aim=Math.atan2(eye[0]-lookAt[0],eye[2]-lookAt[1]);
      const delta=Math.atan2(Math.sin(yaw-aim),Math.cos(yaw-aim));
      if(Math.abs(delta)<.03)break;
      const dx=Math.max(-105,Math.min(105,Math.round(delta/.004)));
      const pos=await actor.evaluate("(()=>{const r=document.querySelector('#walk').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()");
      await actor.call('Input.dispatchMouseEvent',{type:'mouseMoved',...pos});
      await actor.call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...pos});
      await actor.call('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:pos.x+dx,y:pos.y});
      await actor.call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:pos.x+dx,y:pos.y});
      await pause(240);
    }
    const screenshot=await actor.call('Page.captureScreenshot',{format:'png',fromSurface:true});
    const bytes=Buffer.from(screenshot.data,'base64');await writeFile(join(out,label+'.png'),bytes);
    const {camera,pose}=await actor.evaluate('scopeProbe');
    result.photos??={};result.photos[label]={camera,pose,lookAt,sha256:createHash('sha256').update(bytes).digest('hex')};
  }
  const passy=Array.from({length:20},(_,i)=>route.route[0].xz.map((v,k)=>v-(i+1)*10*route.bridge_direction_xz[k]));
  const excursions=[];
  if(pathMode==='courtyard-passy'){
    const court=JSON.parse(await readFile(courtyardFile));
    assert(Math.hypot(...court.route_xz[0].map((v,i)=>v-route.route[4].xz[i]))<.001);
    assert(Math.hypot(...court.passy_xz.map((v,i)=>v-passy.at(-1)[i]))<.001);
    const approach=route.route.slice(1,5).map(s=>s.xz);
    excursions.push({label:'courtyard',stations:[...approach,...court.route_xz.slice(1)]});
    result.courtyard={building:court.building,street:court.street,arrival:court.arrival_xz,support:court.support_id};
  }
  excursions.push({label:pathMode==='quay'?'quay':'passy',stations:pathMode==='quay'?route.route.slice(1).map(s=>s.xz):passy});
  result.pathMode=pathMode;
  if(guide){result.predictors=guide;result.guidance=labels;}
  result.away={};
  try{
    for(const {label,stations} of excursions){
      for(const goal of stations)await go(goal);
      await actor.waitFor("scopeProbe.states.at(-1)?.kind==='left' && !scopeProbe.mesh.visible && document.querySelector('#bollard').hidden");
      result.away[label]=await Promise.all(tabs.map(states));await save('away-'+label,result.away[label]);
      assert(result.away[label][1].mesh.visible && result.away[label][1].mesh.revision==='1');
      await guidance(label,label==='courtyard'?'Retour vers le pont':'Retour à la borne');
      if(pathMode==='courtyard-passy')await photo(label,stations.at(-2));
      for(const goal of stations.slice(0,-1).reverse())await go(goal);
      if(guide)await go(route.route[0].xz);
      await go([spawn.x,spawn.z]);
      await guidance(label+'-return',label==='courtyard'?'Rive de Passy':'Circuit terminé');
    }
  } finally{await keys([]);}
  await actor.waitFor("scopeProbe.mesh?.visible && scopeProbe.mesh.revision==='1' && !document.querySelector('#bollard').hidden");
  result.final=await Promise.all(tabs.map(states));
  const [a,b]=result.final;
  assert.deepEqual(a.states.map(s=>s.kind),['entered','changed',...excursions.flatMap(()=>['left','entered'])]);
  assert.deepEqual(b.states.map(s=>s.kind),['entered','changed']);
  for(const [i,p] of result.final.entries()){
    if(guide){
      const worker=(i===0)===(guide==='writer-worker');
      assert.equal(p.worker.opens,Number(worker));assert.equal(p.worker.welcomes,Number(worker));
      assert.equal(p.worker.poses>0,worker);
    }
    assert.deepEqual(p.sessions,first[i].sessions);assert.equal(p.actor,first[i].actor);
    for(const s of p.states.filter(s=>s.kind!=='left')) {
      if(s!==p.states[0]){assert.equal(s.revision,'1');assert.equal(s.detached,true);}
      assert.equal(s.id,result.object);assert.equal(s.model,first[0].states[0].model);
    }
    assert.equal(p.states.at(-1).revision,'1');assert.equal(p.states.at(-1).detached,true);
    assert.deepEqual(p.mesh,result.committed[i].mesh);
  }
  assert.deepEqual(a.actions,[{action:'paris.detach_bollard/1',id:a.result.id,target:result.object}]);
  assert.equal(a.clicks,1);assert(a.trustedKeys>0);
  assert.equal(b.actions.length+b.trustedKeys+b.clicks,0);
  assert(Math.hypot(b.pose.x-first[1].pose.x,b.pose.z-first[1].pose.z)<.001);
  assert(Math.hypot(a.pose.x-spawn.x,a.pose.z-spawn.z)<.75);
  assert.equal(await digest(),committed);result.journal_sha256=committed;
  await save('browser',result);
} finally {for(const tab of tabs)await tab.close();}
