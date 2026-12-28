// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Tiny CDP lifecycle check: the real predictor and capture run in separate,
// successively destroyed browser workers. No renderer or Paris region is used.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {openTab} from './browser-tab.mjs';
import {createNetworkObserver} from './door-network-observer.mjs';

const out=process.argv[2],projection=process.argv[3]==='--projection';
if(projection)Object.assign(process.env,{OSAGE_DOOR_PROJECTION_TIMER:'1',
  OSAGE_DOOR_TIMELINE:'frames',OSAGE_DOOR_PAGE_WORK:'1'});
assert(out,'supply the output receipt path');
const worker=`import {WalkPrediction} from '/route/prediction.js';
import {DoorPanelState} from '/route/door-motion.js';
let session, prediction, input={forward:1,right:0,heading:0};
const closed={id:'grenelle-door',open:false,revision:0n,ownerEpoch:1n},open={...closed,open:true,revision:1n};
function reset(sessionId,actor){
  session={welcome:{sessionId:BigInt(sessionId)}};
  const doorPanel=new DoorPanelState();doorPanel.observe(closed);
  const walker={doorPanel,reset(p){this.z=p.z},move(_dx,dz,pose){if(pose.open)this.z+=dz;return {x:0,y:0,z:this.z,grounded:true}}};
  prediction=new WalkPrediction(walker,BigInt(actor),{applied:0n,x:0,y:0,z:0,grounded:true});
}
function advance(){
  prediction.step(input);
}
let warm;
onmessage=({data})=>{
  if(data.type==='init'){
    reset(data.session,data.actor);
    if(data.warm)warm=setInterval(()=>{advance();prediction.reconcile({...prediction.position,applied:prediction.applied+1n})},30);
    postMessage('ready');
  } else if(data.type==='run'){
    clearInterval(warm);reset(data.session,data.actor);
    advance();advance();prediction.walker.doorPanel.observe(open);
    prediction.reconcile({applied:1n,x:0,y:0,z:-1.4/60});
    advance();prediction.reconcile({applied:3n,x:0,y:0,z:-3*1.4/60});
    advance();prediction.reconcile({applied:4n,x:0,y:0,z:-4*1.4/60});
    postMessage('done');
  }
};`;
const page=`<!doctype html><title>Worker scope probe</title><script>
let live;window.received='';
window.replaceWorker=(session,actor,warm)=>{
  live?.terminate();window.received='';
  live=new Worker('/route/walk-worker.bundle.js',{type:'module'});
  live.onmessage=e=>window.received=e.data;
  live.postMessage({type:'init',session,actor,warm});
};
window.runWorker=(session,actor)=>live.postMessage({type:'run',session,actor});
</script>`;
const resources=new Map([['/route/walk-worker.bundle.js',worker]]);
for(const name of ['prediction.js','door-motion.js','walk-projection-timer.js'])resources.set('/route/'+name,await readFile(new URL(name,import.meta.url),'utf8'));
const server=createServer((req,res)=>{
  const html=req.url.split('?')[0]==='/route.html';
  const body=html?(projection?'<canvas id="walk"></canvas>':page):resources.get(req.url);
  res.writeHead(body===undefined?404:200,{'content-type':html?'text/html':'text/javascript','cache-control':'no-store'});res.end(body??'');
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const profile=await mkdtemp(join(tmpdir(),'osage-door-observer-')),browser=spawn(process.env.CHROMIUM??'chromium',[
  '--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--disable-background-networking',
  '--disable-component-update','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'
],{stdio:'ignore'});
const exit=once(browser,'exit');
let tab;
try{
  let port;for(let i=0;i<150&&!port;i++){try{port=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]}catch(e){if(e.code!=='ENOENT')throw e;await sleep(40)}}
  assert(port,'Chromium debugger unavailable');
  const observer=createNetworkObserver(projection?'page':'worker');
  tab=await openTab('http://127.0.0.1:'+port,observer.event);await observer.start(tab);
  const url='http://127.0.0.1:'+server.address().port+'/route.html';
  await tab.call('Page.navigate',{url:projection?url+'?walk-opening=frame&walk-resume=0':url});
  if(projection)await checkProjection(tab,observer);
  else await checkReplacement(tab,observer);
}finally{
  if(tab)await tab.close();browser.kill('SIGTERM');await exit;
  await new Promise(ok=>server.close(ok));await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:50});
}

async function checkReplacement(tab,observer){
  await tab.waitFor('typeof replaceWorker==="function"');
  await tab.evaluate('replaceWorker(10,100,true)');
  await tab.waitFor('received==="ready"');
  const source=await observer.arm(tab);await observer.begin(tab);
  await tab.evaluate('runWorker(10,100)');await tab.waitFor('received==="done"');
  await tab.evaluate('replaceWorker(11,101,false)');await tab.waitFor('received==="ready"');
  await tab.evaluate('runWorker(11,101)');await tab.waitFor('received==="done"');
  const trace=await observer.end(tab);
  const keys=[];
  for(const [session,actor] of [['10','100'],['11','101']]){
    const step=trace.steps.find(s=>s.session===session&&s.actor===actor&&s.seq==='1'&&s.forward===1);
    assert(step,'fresh step missing for session '+session);
    const scope=r=>r.realm===step.realm&&r.generation===step.generation&&r.session===session&&r.actor===actor;
    const ack=trace.acks.find(r=>scope(r)&&r.accepted&&r.seq==='1');
    const replay=trace.replays.find(r=>scope(r)&&r.seq==='2'&&r.ackSeq==='1');
    const final=trace.acks.find(r=>scope(r)&&r.accepted&&r.seq==='4');
    assert.equal(step.revision,'0');assert.equal(ack.revision,'1');assert.equal(replay.revision,'0');
    assert.ok(Math.abs(ack.feet[2]-step.after[2])>.02);
    assert.deepEqual(final.feet,trace.steps.find(r=>scope(r)&&r.seq==='4').after);
    assert.ok(trace.clocks.some(c=>c.rounds.some(v=>v.realm===step.realm)),'missing timestamp bracket');
    keys.push([session,actor,step.realm,step.generation]);
  }
  assert.notEqual(keys[0][2],keys[1][2]);assert.equal(trace.realms.length,2);
  assert.equal(trace.lifecycle.filter(e=>e.event==='attached').length,2);
  assert(trace.lifecycle.some(e=>e.event==='detached'));
  await writeFile(out,JSON.stringify({scope:'two real Chromium workers in one document; fixture actors and ACKs',
    source,fixture_sha256:createHash('sha256').update(worker).digest('hex'),keys,trace},null,2)+'\n');
  console.log('Both scoped sequences and historical replays survived the replacement:',keys.map(k=>k.slice(0,2)));
}

// Exercise the injected script, Chromium clock and tracing boundary without
// a region, transport or renderer. The frame cost is synthetic.
async function checkProjection(tab,observer){
  await tab.waitFor('!!document.querySelector("#walk")');
  const source=await observer.arm();
  await observer.begin();
  await tab.evaluate(`(async()=>{
    const {WalkPrediction}=await import('/route/prediction.js');
    globalThis.scopeProbe={sessions:[12n]};
    const panel={open:true,revision:3n,ownerEpoch:1n};
    const foot={x:0,y:0,z:0,grounded:true};
    const walker={doorPanel:{pose:panel},reset(){},move(){return foot;}};
    const p=new WalkPrediction(walker,123n,{...foot,applied:0n});
    for(let i=0;i<9;i++)p.step({forward:1,right:0,heading:0});
    p.reconcile({...foot,applied:1n});
    p.draining=true;
    const session={walkGrant:Symbol(),sendWalk(){},datagramDesiredSize:1};
    const wait=()=>new Promise(resolve=>setTimeout(resolve,25));
    for(let i=0;i<3;i++){p.send(session);await wait();}
    p.display(.02);
    const end=performance.now(),start=end-2;
    p.recordOpeningPath('draw',start,end,0,1,{p,panel,base:1n,head:9n,path:[foot,{...foot,x:.3}]});
    p.recordOpeningDisplay({foot,index:1,phase:'projected',nowUs:Math.round((performance.timeOrigin+start)*1000)});
    p.recordWalkFrame(start,start,end,end,end);
    await wait();
    p.send(session);
    await wait();
  })()`);
  const trace=await observer.end();
  assert.equal(trace.steps.length,9);
  assert.equal(trace.acks.length,1);
  assert.equal(trace.sendCalls.length,4);
  assert.equal(trace.walkFrames.length,1);
  const {frames,arms,events}=trace.projectionTimers;
  assert.deepEqual(frames,[0]);
  assert.equal(arms.length,1);
  assert.equal(arms[0].cycle,4);
  assert.equal(events.length,1);
  const [wake]=events;
  assert(['dispatch','veto'].includes(wake.outcome) && wake.at>=arms[0].due_us);
  const marks=trace.timeline.events.filter(e=>e.name==='osage.projection.0');
  assert.equal(marks.length,1);
  const [mark]=marks;
  assert.equal(mark.ph,'I');
  for(const name of ['RunTask','TimerFire']){
    const spans=trace.timeline.events.filter(e=>e.name===name && e.ph==='X' && e.pid===mark.pid &&
      e.tid===mark.tid && e.ts<=mark.ts && mark.ts<=e.ts+e.dur);
    assert.equal(spans.length,1,name);
  }
  await writeFile(out,JSON.stringify({scope:'synthetic page projection with one real timeout',source,trace},null,2)+'\n');
  console.log('Projection timer:',wake.outcome,wake.at-wake.due_us,'us after deadline');
}
