// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {click,enter,keyboardWalk} from './s6-browser-controls.mjs';
import {openTab} from './browser-tab.mjs';

const [debugA,debugB,site,gateway,file,journal,out,pathMode,courtyardFile]=process.argv.slice(2);
const route=JSON.parse(await readFile(file));
const frames=process.env.OSAGE_SCOPE_FRAMES==='1';
function beginFrames(){
  const trace=window.s6Frames={start:performance.now(),rows:[],stops:[],interruptions:[]};
  const interrupt=event=>trace.interruptions.push(event.type);
  if(document.hidden)trace.interruptions.push('hidden');
  document.addEventListener('visibilitychange',interrupt);
  document.querySelector('#walk').addEventListener('webglcontextlost',interrupt);
  window.__THREE_DEVTOOLS__.osageDrawReturned=canvas=>{
    if(trace.rows.length>=150000){trace.overflow=true;return;}
    trace.rows.push([performance.now(),scopeProbe.pose.tick,canvas.width,canvas.height]);
  };
}
const guide=process.env.OSAGE_SCOPE_GUIDE;
const tokens=JSON.parse(process.env.OSAGE_SCOPE_CREDS);
const digest=async()=>createHash('sha256').update(await readFile(journal)).digest('hex');
const save=(name,data)=>writeFile(join(out,name+'.json'),JSON.stringify(data,null,2)+'\n');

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
  await enter(actor,tokens[0],guide==='writer-worker',site,gateway);await enter(witness,tokens[1],guide==='writer-main',site,gateway);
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
  if(guide || frames) {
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
  if(frames)await Promise.all(tabs.map(tab=>tab.evaluate('('+beginFrames.toString()+')()')));
  const {go,keys,aim}=await keyboardWalk(actor,async row=>{
    if(frames)await Promise.all(tabs.map(tab=>tab.evaluate('s6Frames.stops.push([performance.now(),scopeProbe.pose.tick])')));
    log.push({...row,elapsed_ms:Date.now()-start});await save('stations',log);
  });
  async function photo(label,lookAt){
    await aim(lookAt);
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
  if(frames){
    const traces=await Promise.all(tabs.map(tab=>tab.evaluate(`(()=>{
      delete window.__THREE_DEVTOOLS__.osageDrawReturned;
      return {...s6Frames,end:performance.now(),actor:scopeProbe.actor};
    })()`)));
    const data=JSON.stringify(traces)+'\n';
    await writeFile(join(out,'frames.json'),data);
    result.frames_sha256=createHash('sha256').update(data).digest('hex');
  }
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
