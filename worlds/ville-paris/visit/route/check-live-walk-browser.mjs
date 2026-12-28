// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Run inside an isolated loopback namespace with the two Rust test binaries.
import {build} from 'vite';
import {spawn,execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir,networkInterfaces} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';

assert(Object.values(networkInterfaces()).flat().every(address=>address.internal),'use a loopback-only namespace');
const entry=fileURLToPath(new URL('./live-walk-browser.js',import.meta.url));
const built=await build({configFile:false,logLevel:'error',build:{
  write:false,minify:false,target:'esnext',lib:{entry,formats:['es'],fileName:'walk'},
}});
const [chunk]=[built].flat().flatMap(result=>result.output).filter(item=>item.type==='chunk');
const trace=execFileSync(process.env.OSAGE_PARIS_WORLD_TEST,[
  '--exact','handoff::tests::history::browser_inherited_queues','--ignored','--nocapture','--test-threads=1'
],{encoding:'utf8'});
const queues=[...trace.matchAll(/browser-queue=(.*)/g)].map(([,row])=>JSON.parse(row));
const cornerRows=JSON.parse(trace.match(/browser-corner=(.*)/)[1]);
assert.deepEqual(cornerRows.map(([seq])=>seq),Array.from({length:21},(_,i)=>26+i*2));
assert.deepEqual(queues.map(([length])=>length),[2,20,21,22,24,46]);
const intakeTrace=execFileSync(process.env.OSAGE_PARIS_WORLD_TEST,[
  '--exact','handoff::tests::history::browser_intake_delay','--ignored','--nocapture','--test-threads=1'
],{encoding:'utf8'});
const intake=[...intakeTrace.matchAll(/intake-delay=(.*)/g)].map(([,row])=>JSON.parse(row));
const scenarios=Array.from({length:30},(_,i)=>[i+1,0,'walk']);
for(const hold of [22,23,24,30]) for(const wait of [1,4,11,12])
  for(const mode of ['walk','neutral','silent']) scenarios.push([hold,wait,mode]);
assert.deepEqual(intake.map(row=>row.slice(0,3)),scenarios);
const dir=await mkdtemp(join(tmpdir(),'osage-browser-walk-'));
const server=spawn(process.env.OSAGE_SERVER_TEST,['--exact','outbox::browser_walk_loopback','--ignored','--nocapture','--test-threads=1'],
  {env:{...process.env,TMPDIR:dir},stdio:['ignore','pipe','inherit']});
const stopped=once(server,'exit');
let browser,output='',timer;
const result=Promise.withResolvers();
const page=createServer(async(req,res)=>{
  if(req.url==='/result' && req.method==='POST') {
    let data='';
    for await(const part of req) data+=part;
    res.end('received');
    result.resolve(data);
  } else if(req.url==='/intake') {
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify(intake));
  } else if(req.url==='/queues') {
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({queues,cornerRows}));
  } else if(req.url==='/walk.js') {
    res.setHeader('content-type','text/javascript');
    res.end(chunk.code);
  } else if(req.url==='/') {
    res.setHeader('content-type','text/html');
    res.end('<!doctype html><script type="module" src="/walk.js"></script>');
  } else {res.writeHead(404).end();}
});
try {
  const ready=Promise.withResolvers();
  server.stdout.on('data',bytes=>{
    output+=bytes;
    const port=output.match(/browser-port=(\d+)\n/);
    if(port) ready.resolve(port[1]);
  });
  const limit=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('browser timeout')),45000);});
  const port=await Promise.race([ready.promise,limit,stopped.then(()=>{throw Error(output);})]);
  page.listen(0,'127.0.0.1');
  await once(page,'listening');
  browser=spawn(process.env.CHROMIUM??'chromium',['--headless=new','--no-sandbox','--disable-gpu',
    '--disable-dev-shm-usage','--no-first-run','--disable-background-networking','--mute-audio',
    '--user-data-dir='+join(dir,'profile'),'http://127.0.0.1:'+page.address().port+'/#'+port],
    {stdio:'ignore'});
  const failed=stopped.then(([code])=>{
    if(code!==0) throw Error('server test failed: '+code);
    return result.promise;
  });
  const resultBody=JSON.parse(await Promise.race([result.promise,failed,limit,once(browser,'exit').then(()=>{throw Error('Chromium exited');})]));
  if(resultBody.error) throw Error(resultBody.error+' '+resultBody.stack);
  const {reports:receipt,sweeps,clocks,delays,controls,clearance,observed}=resultBody;
  // Each tick confirms two steps. A burst replays progressively shorter suffixes.
  const schedules=[
    // corner, period, latest only, delivered, replayed, peak pending
    [false,0,false,0,0,42],[true,0,false,0,0,42],[true,2,false,21,20,3],
    [true,8,false,21,80,9],[true,16,false,21,148,17],[true,16,true,3,2,17]
  ];
  assert.deepEqual(clearance.map(r=>[r.corner,r.period,r.latest,r.delivered,r.replayed,r.peakPending,r.hz,r.delay]),
    schedules.flatMap(row=>[30,60,120].flatMap(hz=>[0,2,6].map(delay=>[...row,hz,delay]))));
  for(const {corner,delay,control,minPhysical,minDisplay,maxFrame,residual,x,maxJump} of clearance) {
    assert(maxJump<.001,'display jumped on acknowledgement');
    assert(minPhysical>.005 && minDisplay>.002,'insufficient clearance during recovery');
    assert(maxFrame<.19 && residual<.001,'display failed to recover');
    if(corner) {
      assert(x>.69 && minPhysical>.075,'capsule failed to turn past the wall');
      if(delay===0) assert(control<-.1,'corner no longer challenges the display');
    } else {
      assert(x<.16 && Math.abs(control-minDisplay)<1e-6,'solid wall response changed');
    }
  }
  console.log(JSON.stringify(clearance));
  assert.deepEqual(delays.map(r=>[r.hold,r.wait,r.mode]),scenarios);
  for(const {hold,wait,mode,pending,moving,local,error,jump,alternatives} of delays) {
    const spent=2*(wait+1);
    const depth=mode==='silent'?Math.max(0,Math.min(24,hold)-spent):Math.max(0,Math.min(24,hold)-2);
    assert.equal(pending,depth);
    assert.equal(moving,mode==='walk'?depth:Math.min(depth,Math.max(0,hold-spent)));
    assert.equal(local,Math.max(0,hold-(mode==='silent'?Math.min(spent,24):2)));
    const expected=(pending+moving)*1.4/60;
    assert(Math.abs(error-expected)<.003,'incorrect inherited position error');
    assert(Math.abs(jump-(expected>1?expected:0))<.003,'incorrect inherited display reset');
    assert.deepEqual(alternatives.map(a=>a.steps),[8,20]);
    for(const a of alternatives) {
      assert(a.jump<1e-7 && a.maxFrame<.19 && a.residual<.001);
      assert.equal(a.stalls,Math.max(0,depth-a.steps));
    }
  }
  assert.deepEqual(controls.map(c=>[c.period,c.steps]),[[2,8],[2,20],[22,8],[22,20]]);
  for(const {period,steps,stalls,lag,jump,residual} of controls) {
    assert.equal(stalls,Math.max(0,period-steps));
    assert(Math.abs(lag-stalls*1.4/60)<.003);
    assert(jump<1e-7 && residual<.001);
  }
  assert.deepEqual(observed.map(r=>[r.inherited,r.schedule,r.forward]),queues.flatMap(([n])=>
    ['prompt','burst','coalesced'].flatMap(schedule=>[1,-1].map(f=>[n,schedule,f]))));
  console.log(JSON.stringify(observed));
  for(const row of observed) {
    assert(row.jump<1e-7 && row.residual<.001 && row.maxFrame<.19,JSON.stringify(row));
    assert.equal(row.stalls,0);
    if(row.forward===1) assert(row.lag<1e-7,'matched prediction slowed');
    else if(row.schedule!=='prompt') assert(Math.abs(row.peakError-2*row.inherited*1.4/60)<.002);
  }
  console.log(JSON.stringify(controls));
  console.log(JSON.stringify(delays));
  assert.deepEqual(sweeps.map(s=>[s.inherited,s.schedule]),
    queues.flatMap(([n])=>['paced','burst','coalesced'].map(mode=>[n,mode])));
  for(const {inherited,schedule,error,peak,jumps} of sweeps) {
    const travel=steps=>steps*2*1.4/60;
    assert(Math.abs(error-travel(inherited))<.002,'unexpected conflicting command displacement');
    assert(peak>=0 && peak<=1,'display offset exceeded limit');
    if(schedule==='paced') {
      assert.deepEqual(jumps,[]);
      assert(peak<.29,'paced correction failed to settle between ticks');
      continue;
    }
    // A one-metre reset first occurs at 22 opposed steps. A single
    // acknowledgement skips every intermediate reconciliation.
    const expected=schedule==='burst'?[22,44].filter(n=>n<=inherited)
      :inherited>=22?[inherited]:[];
    assert.deepEqual(jumps.map(([step])=>step),expected);
    for(const [,size] of jumps)
      assert(Math.abs(size-travel(schedule==='burst'?22:inherited))<.002,'wrong reset distance');
    if(inherited<22) assert(Math.abs(peak-error)<.002,'missing accumulated correction');
  }
  console.log(JSON.stringify(sweeps));
  const [code]=await Promise.race([stopped,limit]);
  assert.equal(code,0,output);
  const ticks=[...output.matchAll(/browser-clock=(.*)/g)].map(([,row])=>JSON.parse(row));
  assert.equal(clocks.length,8);
  assert.deepEqual(ticks.map(row=>row.slice(0,3)),clocks.map(r=>[r.holdInput,r.delayed,r.tcp]));
  for(const [index,run] of clocks.entries()) {
    const history=ticks[index][3], expected=[];
    let applied=0;
    for(const [i,[tick,us,received,tail,done]] of history.entries()) {
      assert.equal(tick,17+i);
      assert(us>0 && received<=24);
      assert.equal(tail,run.holdInput && received<24?0:received);
      assert.equal(done,Math.min(applied+2,tail));
      if(done!==applied) expected.push(done);
      applied=done;
    }
    assert.equal(history.at(-1)[2],24);
    assert.deepEqual(run.acknowledgements,expected);
    assert.equal(run.inherited,24-applied);
    let generated=0;
    for(const [ms,depth,last] of run.offers) {
      assert(ms>=last/60*1000-.001 && last>generated && last-generated<=6);
      assert(depth>=last-generated && depth<=last);
      generated=last;
    }
    assert.equal(generated,24);
    run.peak=Math.max(...run.offers.map(([,depth])=>depth));
    if(run.holdInput || run.delayed) assert.equal(run.peak,24);
    for(const [i,steps] of [8,20].entries()) {
      if(run.peak<=steps) assert(run.lag[i]<1e-7);
      if(run.peak===24) assert(Math.abs(run.lag[i]-(24-steps)*1.4/60)<.003);
    }
    assert(run.lag[2]<1e-7,'observed recovery delayed an ordinary grant');
    if(run.holdInput) assert.equal(run.inherited,22);
    else assert(run.inherited<22,'prompt intake never advanced before the final packet');
    run.history=history;
  }
  console.log(JSON.stringify(clocks));
  const reports=[...output.matchAll(/browser-walk=(.*)/g)].map(([,row])=>JSON.parse(row));
  assert.deepEqual(receipt.map(r=>[r.direction,r.tcp,r.delayed,r.long,r.timed]),reports);
  assert.equal(receipt.length,16);
  const extended=receipt.filter(r=>r.long && !r.timed);
  assert.deepEqual(extended.map(r=>[r.delayed,r.tcp]),[[false,false],[false,true],[true,false],[true,true]]);
  for(const run of extended) {
    const corner=run.corner;
    assert.deepEqual(corner.poses.map(([seq])=>seq),Array.from({length:21},(_,i)=>34+2*i));
    let replayed=0;
    for(const [seq,steps,x,y,z] of corner.poses) {
      assert(steps>=seq-32 && steps<=42);
      assert(Math.abs(x-(.15+(4+Math.min(seq-32,24))*1.4/60))<1e-5);
      assert(Math.abs(z+(24+Math.max(0,seq-56))*1.4/60)<1e-5 && Math.abs(y)<1e-5);
      replayed+=steps-(seq-32);
    }
    assert.equal(corner.replayed,replayed);
    assert.deepEqual(corner.offers,Array.from({length:42},(_,i)=>
      i+1-2*corner.poses.filter(([,steps])=>steps<=i).length));
    if(run.delayed) assert(replayed>=60 && Math.max(...corner.offers)>=8);
    assert(corner.minPhysical>.075 && corner.minDisplay>.002 && corner.control<0);
    assert(corner.maxJump<.001 && corner.residual<.001);
    assert.deepEqual(run.privateTicks,[[18,19,21],[]]);
    assert.deepEqual(run.successor,Array.from({length:11},(_,i)=>12+2*i));
    assert.deepEqual(run.nextTails,[]);
    assert.deepEqual(run.tails,run.delayed?[null,6,null,null,null]:[null,6,8,null,32]);
    assert.deepEqual(run.rejected,run.delayed?[19,21]:[]);
    const {frames,resets,original,pause}=run.correction;
    assert(original<.01);
    assert.deepEqual(resets.map(([step])=>step),[32]);
    assert(frames.length>=11);
    assert(frames.every(([dt,d])=>dt>0 && d>=0 && d<.30));
    assert(Math.abs(frames.reduce((sum,[dt])=>sum+dt,0)-pause[0])<1e-7);
    assert(Math.abs(pause[1]-22*2*1.4/60)<.002);
    assert(Math.abs(pause[1]-resets[0][1])<1e-7);
    const {reset,error,displacement,remaining}=run.correction.pausedBounded;
    assert(reset<1e-7 && Math.abs(error-42*1.4/60)<.002);
    assert(Math.abs(remaining-error*Math.exp(-12*pause[0]))<1e-7);
    assert(Math.abs(displacement+remaining-error)<1e-7);
    const {resume}=run.correction;
    assert(Math.abs(resume[0][1]-.18)<1e-7);
    assert(Math.abs(resume[0][2]+resume[0][1]-error)<1e-7);
    for(const [i,[ms,travel,left,control]] of resume.entries()) {
      assert(travel>0 && travel<=.18+1e-7);
      assert(Math.abs(control-remaining*Math.exp(-12*ms/1000))<1e-7);
      if(!i) continue;
      const [previous,,prior]=resume[i-1];
      assert(ms>previous && left<prior);
      assert(Math.abs(left+travel-prior)<1e-7);
      assert(Math.abs(travel-Math.min(.18,prior*(1-Math.exp(-12*(ms-previous)/1000))))<1e-7);
    }
    assert(resume.at(-1)[2]<.001);
  }
  const timed=receipt.filter(r=>r.timed);
  assert.deepEqual(timed.map(r=>[r.delayed,r.tcp]),[[false,false],[false,true],[true,false],[true,true]]);
  for(const run of timed) {
    const {incoming,outgoing,original,frames,resets,ackFrames,coalesced}=run.correction;
    assert.deepEqual(run.privateTicks,[[18,19,21],[]]);
    assert.deepEqual(run.tails,[null,6,8,null,32]);
    assert.deepEqual(run.successor,Array.from({length:11},(_,i)=>12+2*i));
    assert.deepEqual(run.nextTails,[]);
    assert(original<.01);
    for(const [samples,count] of [[outgoing,24],[incoming,22]]) {
      assert.equal(samples.length,count);
      samples.forEach(([ms,depth],i)=>{
        assert(ms>=(i+1)/60*1000-.001 && depth>=1 && depth<=i+1);
        if(samples===outgoing || run.delayed) assert.equal(depth,i+1);
      });
    }
    const {finalFrame,remaining}=run.correction;
    assert(frames.length>finalFrame && finalFrame>0);
    assert(frames.every(([dt,d,b,steps,lag])=>dt>0 && d>=0 && b>=0 && lag>=0 && Number.isInteger(steps) && steps>=0));
    assert(frames.slice(finalFrame).reduce((sum,[dt])=>sum+dt,0)>=.5999);
    assert(remaining.length===3 && remaining.every(value=>value<.001));
    const maxSteps=Math.max(...incoming.map(([,depth])=>depth));
    if(maxSteps<=20) assert(frames.every(([,d,b,,lag])=>lag<1e-7 && Math.abs(d-b)<1e-7));
    assert(frames.every(row=>Number.isFinite(row[5]) && Number.isFinite(row[6])));
    let adjusted=false;
    for(const row of frames) {
      const ordinary=row[7]*(1-Math.exp(-12*row[0]));
      assert(Math.abs(row[8]-Math.min(.18,ordinary))<1e-7,'incorrect timed frame correction '+JSON.stringify(row));
      assert(Number.isFinite(row[9]) && row[9]>=0);
      adjusted ||= ordinary>.18 || row[9]>1e-7;
      if(!adjusted) assert(row[6]<1e-7 && Math.abs(row[5]-row[2])<1e-7,'unexpected display separation');
    }
    const active=frames.slice(0,finalFrame).filter(row=>row[3]>0);
    run.correction.displays=[1,2,5].map(column=>({
      max:Math.max(...frames.map(row=>row[column])),
      stationary:active.filter(row=>row[column]<1e-7).length
    }));
    assert.equal(ackFrames.length,11);
    assert(ackFrames.every((index,i)=>index>=0 && (!i || index>=ackFrames[i-1])));
    if(run.delayed) {
      assert(Math.abs(coalesced-22*2*1.4/60)<.002);
      assert(resets.length<=1 && resets.every(([seq,size])=>seq===32 && size>1));
      if(ackFrames[0]===ackFrames.at(-1)) {
        assert.equal(resets.length,1);
        assert(Math.abs(resets[0][1]-coalesced)<1e-7);
      }
    } else {
      assert(Math.max(...incoming.map(([,depth])=>depth))<22);
      assert.deepEqual(resets,[]);
    }
  }
  for(const direction of [1,-1]) {
    const group=receipt.filter(r=>!r.long && r.direction===direction);
    assert.deepEqual(group.map(r=>[r.delayed,r.tcp]),[[false,false],[false,true],[true,false],[true,true]]);
    for(const run of group) {
      const {original,originalZ,error,replay,residual}=run.correction;
      assert.deepEqual(run.correction,group[0].correction);
      // The Paris grid and the capsule have different vertical contacts.
      assert(original<.01 && Math.abs(originalZ)<.002,'unexpected original prediction error');
      const opposite=4*1.4/60;
      assert(Math.abs(error-opposite)<.002,'expected opposite steps at sequence 12');
      assert(Math.abs(replay-opposite)<.002,'wrong correction after replay');
      assert.equal(residual.length,24);
      assert(residual[0]>.07 && residual[0]<.08,'first displayed correction');
      assert(residual.every((value,i)=>value>0 && (!i || value<residual[i-1])),'correction grew');
      assert(residual.at(-1)<.001,'visible error after 400 ms');
      assert.deepEqual(run.privateTicks,[[18,19,21],[22,23]]);
      assert.deepEqual(run.successor,[12,14,16]);
      assert.deepEqual(run.nextTails,[14,16]);
      assert.deepEqual(run.x,group[0].x);
      assert.deepEqual(run.applied,[2,4,6,8,10]);
      assert.deepEqual(run.tails,run.delayed?[null,6,null,null,null]:[null,6,8,null,12]);
      assert.deepEqual(run.rejected,run.delayed?[19,21]:[]);
    }
  }
  console.log(JSON.stringify(receipt.map(run=>({...run,nodelay:process.env.OSAGE_BROWSER_NODELAY==='1'}))));
} catch(error) {
  console.error(output);
  throw error;
} finally {
  clearTimeout(timer);
  page.close();
  page.closeAllConnections();
  for(const proc of [browser,server]) {
    if(proc?.pid && proc.exitCode===null && proc.signalCode===null) {
      proc.kill();
      await once(proc,'exit');
    }
  }
  await rm(dir,{recursive:true,force:true,maxRetries:4});
}
