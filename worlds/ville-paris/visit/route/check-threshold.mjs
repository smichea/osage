// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {openSync,closeSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {networkInterfaces,tmpdir} from 'node:os';
import {join} from 'node:path';
import {assets,hash,stageThreshold} from './door-browser-assets.mjs';
import {checkDraws,checkReplacement,checkTransfer} from './threshold-draws.mjs';

assert(Object.values(networkInterfaces()).flat().every(address=>address.internal),'use loopback only');
const [manifestFile,wasm,bin]=process.argv.slice(2);
const render=process.argv.includes('--render');
const s5=process.argv.includes('--s5');
const transport=process.argv.includes('--webtransport')?'webtransport':'websocket';
assert(s5 || transport==='websocket','WebTransport requires the S5 runner');
const control=s5 && createInterface({input:process.stdin});
const pauseSource=process.argv.includes('--pause-source');
async function network(command,details={},source) {
  const reply=once(control,'line');
  console.log(JSON.stringify({command,...details}));
  const [status]=await reply;
  if(status==='pause-source') {
    assert(pauseSource && command==='cut' && source);
    // Only the disposable courtyard child is stopped. Keep Chromium and the clock writer live.
    assert(source.kill('SIGSTOP'));
    let expired=false;
    const watchdog=setTimeout(()=>{expired=true;source.kill('SIGCONT');},3000);
    try {
      const until=performance.now()+1000;
      while(!/^State:\s+T/m.test(await readFile('/proc/'+source.pid+'/status','utf8'))) {
        assert(performance.now()<until,'courtyard did not stop');
        await new Promise(resolve=>setTimeout(resolve,2));
      }
      await network('paused',{at:performance.timeOrigin+performance.now()});
      assert(!expired,'courtyard suspension watchdog fired');
      assert(/^State:\s+T/m.test(await readFile('/proc/'+source.pid+'/status','utf8')),
        'courtyard resumed during rule installation');
    } finally {
      clearTimeout(watchdog);
      source.kill('SIGCONT');
    }
    await network('resumed',{at:performance.timeOrigin+performance.now()});
  } else assert.equal(status,'ok');
}
const reopen=process.argv.includes('--reopen');
const replace=process.argv.includes('--replace');
const transfer=process.argv.includes('--transfer-door');
const reopenPending=process.argv.includes('--reopen-pending');
const closePending=process.argv.includes('--close-pending');
const distinct=process.argv.includes('--distinct-headings');
const offsets=distinct && Array.from({length:48},(_,i)=>(i%2?-1:1)*(.060+Math.floor(i/2)*.001));
const queued=process.argv.includes('--queued-walker');
const transferWalker=process.argv.includes('--transfer-walker');
const follow=process.argv.includes('--follow');
const reclose=process.argv.includes('--reclose');
const pause=reclose || process.argv.includes('--pause');
assert(!pause || render,'--pause requires --render');
const entry=render?'threshold-camera':'threshold-browser';
// These hooks exist only in the in-memory test bundle. Observe the actual
// renderer after drawing and the independent feet supplied by the session.
const probe={name:'threshold-camera',transform(code,id) {
  if(!id.endsWith('/route/client.js')) return;
  for(const [marker,extra] of [
    ['function frame(t) {','if(window.thresholdPaused(doorState,thread?.latest)){requestAnimationFrame(frame);return;}'],
    ['pitch=.03;','yaw=doorSpec.frame_yaw_deg*Math.PI/180+Math.PI;'],
    ['doorState = update.state;','window.thresholdDoor(doorState);'],
    ['visitSession?.onWalk((actor,pose,preparedUs) => {','window.thresholdPose(actor,pose,visitSession.walkGrant);'],
    ['renderer.render(scene,camera);','if(visual && prediction) window.thresholdDraw(current,camera,renderer,doorState,doorLeaf);else if(visual) window.thresholdWaiting(camera);'],
  ]) {
    assert(code.includes(marker),marker);
    code=code.replace(marker,marker+extra);
  }
  return code;
}};
const {bytes,resources}=await assets(manifestFile,wasm,{'threshold-browser':entry,'walk-worker':'threshold-worker'},{
  'threshold-camera':{rolldownOptions:{plugins:[probe],external:['/sound/footsteps.js'],output:{codeSplitting:false}}}
});
if(s5) for(const entry of ['threshold-browser','walk-worker']) {
  const path='/route/'+entry+'.bundle.js';
  resources.set(path,'globalThis.thresholdOffsets='+JSON.stringify(offsets)+';globalThis.thresholdReplace='+(replace || follow)+';globalThis.thresholdS5=true;\n'+resources.get(path));
}
const html=render?(await readFile(new URL('./route.html',import.meta.url),'utf8')).replace('/route/client.js','/route/threshold-browser.bundle.js'):
  '<!doctype html><script type="module" src="/route/threshold-browser.bundle.js"></script>';
if(render) {
  resources.set('/route/bollard-motion.wasm',resources.get('/motion'));
  resources.set('/visit.css',await readFile(new URL('../visit.css',import.meta.url)));
}
const spec=JSON.parse(resources.get('/door')),yaw=spec.frame_yaw_deg*Math.PI/180;
async function trial(dir,worker,coalesce,overlap) {
  const manifest=await stageThreshold(dir,manifestFile,bytes,resources),journal=join(dir,'door.json'),ledger=join(dir,'ledger');
  const result=Promise.withResolvers();
  let config,timer,region,browser,peer,site;
  const server=join(bin,'paris-server');
  const walkerFlags=name=>transferWalker?['--region-tick-file',join(dir,'tick'),
    '--visit-walker-store',join(dir,'walker.json'),'--visit-walker-region',name]:[];
  const logEnv={...process.env,RUST_LOG:'warn,osage_server::gateway=info,osage_door_motion=trace,osage_input_timing=trace',NO_COLOR:'1'};
  const page=createServer(async(req,res)=>{
    if(s5 && req.method==='POST' && ['/hold','/cut','/resume','/restore'].includes(req.url)) {
      try {
        if(transfer && req.url===(queued?'/hold':'/cut')) {
          assert(!peer);
          const log=openSync(join(dir,'peer.log'),'w');
          try {
            peer=spawn(server,[...walkerFlags('bank'),'--visit-manifest',manifest,'--content-url',site,
              '--visit-fixed-walk','--trust-dev-issuer','--entity-id-ledger',ledger,
              '--visit-door-store',journal,'--door-region','bank','--visit-route-door-actions',
              '--webtransport','off','--listen','127.0.0.1:0'],
              {stdio:['ignore',log,log],env:logEnv});
            peer.once('error',result.reject);
            peer.once('exit',(code,signal)=>result.reject(Error('bank exited '+(signal??code))));
          } finally { closeSync(log); }
        }
        await network(req.url.slice(1),{dir,manifest,actor:req.headers['x-threshold-actor']},region);
        res.end();
      } catch(error) {result.reject(error);res.writeHead(500).end();}
    } else if(req.url==='/result' && req.method==='POST') {
      let body='';
      for await(const part of req) body+=part;
      res.end();
      result.resolve(JSON.parse(body));
    } else if(req.url==='/config' && config) {
      res.setHeader('cache-control','no-store');
      res.end(JSON.stringify(config));
      config=undefined;
    } else if(render && /^\/(objects|manifests)\/[a-f0-9]{64}\.[a-zA-Z0-9]+$/.test(req.url)) {
      try {res.end(await readFile(join(dir,req.url)));}
      catch {res.writeHead(404).end();}
    } else if(resources.has(req.url)) {
      res.setHeader('content-type',req.url==='/visit.css'?'text/css':req.url.endsWith('.wasm') || req.url==='/motion'?'application/wasm':req.url.endsWith('.js')?'text/javascript':'application/json');
      res.end(resources.get(req.url));
    } else if(req.url.split('?')[0]==='/') {
      res.setHeader('content-type','text/html');
      res.end(html);
    } else res.writeHead(404).end();
  });
  try {
    page.listen(0,'127.0.0.1');
    await once(page,'listening');
    site='http://127.0.0.1:'+page.address().port+'/';
    const flags=['--visit-manifest',manifest,'--content-url',site];
    execFileSync(server,[...flags,'--create-entity-id-ledger',ledger,'1000','32']);
    const credentials=['threshold-walker','threshold-operator'].map(id=>
      execFileSync(join(bin,'osage-dev-credential'),[id,'A1','osage-paris','60'],{encoding:'utf8'}).trim());
    config={worker,transport,replace,follow,transfer,queued,closePending,reopenPending,reopen,coalesce,pause,reclose,overlap,credentials,gateway:'ws://127.0.0.1:7878'};
    if(s5) {
      config.operatorGateway=config.gateway;
      config.gateway='ws://127.0.0.2:7878';
    }
    const log=s5 && openSync(join(dir,'region.log'),'w');
    if(transferWalker) await network('clock',{dir});
    region=spawn(server,[...flags,...walkerFlags('courtyard'),'--visit-fixed-walk','--trust-dev-issuer','--entity-id-ledger',ledger,
      '--visit-door-store',journal,'--door-region','courtyard',...(transfer?['--visit-route-door-actions']:[]),'--visit-bollard-store',join(dir,'bollard.json'),
      '--webtransport',transport==='webtransport'?'0.0.0.0:7879':'off','--listen',s5?'0.0.0.0:7878':'127.0.0.1:7878'],s5?
        {stdio:['ignore',log,log],env:logEnv}:
        {stdio:['ignore','ignore','inherit']});
    if(s5) closeSync(log);
    const url=new URL(site);
    if(render) url.search=new URLSearchParams({world:config.gateway,transport,'walk-recovery':'observed',
      'walk-send':'two-packets','walk-worker':worker?'1':'0','operator-aa':'off'});
    browser=spawn(process.env.CHROMIUM??'chromium',['--headless=new','--no-sandbox',...(render?['--use-angle=swiftshader','--enable-unsafe-swiftshader','--window-size=480,360']:['--disable-gpu']),
      '--disable-dev-shm-usage','--no-first-run','--disable-background-networking','--mute-audio',
      '--user-data-dir='+join(dir,'profile'),url.href],{stdio:process.env.OSAGE_CHROMIUM_LOG?['ignore','ignore','inherit']:'ignore'});
    for(const proc of [browser,region]) {
      proc.once('error',result.reject);
      proc.once('exit',(code,signal)=>result.reject(Error(proc.spawnfile+' exited '+(signal??code))));
    }
    timer=setTimeout(()=>result.reject(Error('threshold timeout')),render?90000:30000);
    const row=await result.promise;
    if(s5 && row.revoked) await network('revoked',row.revoked);
    if(row.error) throw Error(row.error+' '+row.stack);
    const stored=JSON.parse(await readFile(journal));
    assert(manifest.endsWith(Buffer.from(stored.manifest_sha256).toString('hex')+'.json'));
    if(transfer) {
      assert.deepEqual([stored.owner,stored.epoch,stored.previous_owner],['bank',2,'courtyard']);
      assert(row.changes.every(c=>c.entity===String(stored.door.identity.entity)));
      assert.deepEqual(row.changes.map(c=>[c.owner,c.epoch]),[
        ['courtyard','1'],['courtyard','1'],['bank','2'],['bank','2'],
      ]);
      try {
        row.authority=checkTransfer(row.draws,row.grants.length>1,queued,reopenPending);
      } catch(error) {
        const frames=row.draws.map(({at,revision,owner,epoch,applied})=>[at,revision,owner,epoch,applied]);
        console.error(JSON.stringify({failed_authority_frames:frames,worker,grants:row.grants.length}));
        throw error;
      }
    }
    if(distinct && reopenPending) {
      row.panelTimeline=Object.entries(stored.door.panel.poses).map(([tick,pose])=>({effective:Number(tick),...pose}));
      assert.deepEqual(row.panelTimeline.map(p=>[p.revision,p.open]),[0,1,2,3,4].map(n=>[n,n%2===1]));
    }
    assert.deepEqual(Object.keys(stored.door.writers),['threshold-operator']);
    assert.deepEqual(Object.values(stored.door.writers['threshold-operator']).map(entries=>
      entries.map(r=>[r.sequence,r.revision,r.desired,r.accepted])),[(reclose?[1,2,3,4,5,6]:[1,2,3,4]).map(n=>[n,n,n%2===1,true])]);
    const replaced=replace || (follow && row.grants.length>1);
    if(s5) {
      row.outcome=replaced?'replaced':'retained';
      if(!replaced) assert.deepEqual(row.grants.map(g=>[g.actor,g.grant]),[[row.offers.actor,1]]);
      assert.equal(row.offers.transport,transport);
      assert.equal(row.operatorTransport,transport);
      assert.equal(row.offers.steps.length,48);
      assert(row.offers.steps.every((step,i)=>step.forward===1 && !step.right && !step.run &&
        Math.abs(step.heading-yaw-Math.PI-(offsets?offsets[i]:0))<1e-5));
      if(distinct) assert.equal(new Set(row.offers.steps.map(step=>step.heading)).size,48);
      await network('audit',{offers:row.offers,confirmedFeet:row.confirmedFeet,fresh:row.fresh,grants:row.grants});
    }
    assert.equal(row.worker,worker);
    if(replaced) {
      row.clearance=checkReplacement(row,spec,reopen);
      if(follow) {
        const [,,next]=row.grants;
        assert(row.waiting.length>0 && row.ignoredKey,'no input during grant loss');
        const origin=row.waiting[0].eye;
        for(const {at,eye} of row.waiting) {
          assert(at>=row.grants[1].at && at<=next.at);
          assert(Math.hypot(...eye.map((v,i)=>v-origin[i]))<.001,'camera moved without a grant');
        }
      }
    }
    else if(queued) {
      const phases=row.draws.filter((d,i)=>d.revision!==row.draws[i-1]?.revision);
      assert.deepEqual(phases.map(d=>d.revision),reopenPending && !phases.some(d=>d.revision===2)?[0,1,3,4]:[0,1,2,3,4]);
      assert(row.draws.every(d=>Number.isFinite(d.angle) && Math.abs(d.angle-(d.revision%2?spec.angle_deg:0))<.001));
      assert(row.firstAck>=48);
      assert(row.draws.every(d=>d.actor===row.offers.actor && d.calls>0 && d.error<.000001 && Math.abs(d.eye-d.shown)<.000001));
      assert(row.holdMs>=300 && Math.abs(row.final-row.confirmed)<.001);
      const expected=row.offers.steps.reduce((station,step,i)=>
        closePending && i>=6 && !(reopenPending && i>=18)?station:
          station+Math.cos(step.heading-yaw-Math.PI)*1.4/60,row.start);
      assert(Math.abs(row.confirmed-expected)<.001);
      if(reopenPending) {
        assert(Math.abs(row.held-row.confirmed)<.001);
        assert(row.draws.filter(d=>d.revision===2 || d.revision===4).every(d=>d.eye>.3245));
        assert(row.peak<=.18001);
      } else if(closePending) {
        assert(row.nearest>.002 && Math.abs(row.held-.3255)<.001,JSON.stringify({nearest:row.nearest,held:row.held,first:row.firstAckAt,close:row.closeDelivery}));
        assert(row.peak<=.18001);
      } else {
        assert(row.nearest>.45);
        assert(row.draws.filter(d=>d.revision>=2).every(d=>d.eye>.77 && d.shown>.77));
        assert(Math.abs(row.held-row.confirmed)<.001);
      }
    }
    else if(render) checkDraws(row,spec,pause,reclose,overlap,s5);
    const closing=s5?row.changes[1].submitted:row.changes[1];
    assert(Math.abs(row.start+.34)<.001 && closing.applied===0 && closing.shown>.77);
    if(!replaced && !queued) {
      assert(row.activation>=row.firstAck && row.activation<=48);
      if(coalesce) assert.equal(row.firstAck,48);
      else assert(row.firstAck>0 && row.firstAck<48);
      assert(Math.abs(row.confirmed+.3225)<.002 && row.nearest>.002 && row.nearest<.005);
      assert(Math.abs(row.held-.3255)<.001 && row.holdMs>=300 && Math.abs(row.final-row.confirmed)<.001);
    }
    console.log(JSON.stringify({...row,source:hash(bytes),manifest:Buffer.from(stored.manifest_sha256).toString('hex')}));
  } finally {
    clearTimeout(timer);
    page.close();
    page.closeAllConnections();
    for(const proc of [browser,region,peer]) if(proc?.pid && proc.exitCode===null && proc.signalCode===null) {
      proc.kill();
      await once(proc,'exit');
    }
  }
}

const predictors=process.argv.includes('--worker-only')?[true]:process.argv.includes('--page-only')?[false]:[true,false];
for(const overlap of reclose?[false,true]:[false]) for(const coalesce of s5?[false]:[false,true]) for(const worker of predictors) {
  const dir=await mkdtemp(join(tmpdir(),'osage-threshold-'));
  try {await trial(dir,worker,coalesce,overlap);}
  finally {await rm(dir,{recursive:true,force:true,maxRetries:5});}
}

if(s5) control.close();
