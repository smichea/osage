// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {watchDoorPrediction,observePageWork,pageTimeline,installDrawStride} from './door-network-observer.mjs';
import {checkHeldKeys} from './check-door-network.mjs';
import {enter,keyboardWalk} from './s6-browser-controls.mjs';
import {DoorPanelState} from './door-motion.js';
import {passerScope} from './passer-scope.js';
import {WalkPrediction} from './prediction.js';

test('return hold starts at the walker observation and preserves trusted key edges',()=>{
  const press={opening:3,downAtUnixMs:1,upAtUnixMs:1250,minimumOpenMs:1200};
  const click={revision:3,atUnixMs:2,walkerObservedAtUnixMs:50};
  const keys=['keydown','keyup'].map((name,i)=>({name,atUnixMs:i?1250:1,trusted:true,target:'walk'}));
  const check=()=>checkHeldKeys({presses:[press],clicks:[click],keys});
  check();
  click.walkerObservedAtUnixMs++;
  assert.throws(check,/short projected return hold/);
  delete press.minimumOpenMs;
  check();
  keys[1].trusted=false;
  assert.throws(check);
});

test('closed replay under projection requires the deferred WebTransport walker and explicit opt-in',async t=>{
  const saved=process.env;
  t.after(()=>{process.env=saved;});
  process.env={OSAGE_DOOR_NETWORK:'page',OSAGE_OPERATOR_GATEWAY:'operator',OSAGE_DOOR_DEFER_REPEATS:'1',
    OSAGE_DOOR_PACED_CAMERA:'project'};
  async function requested(worker=false,gateway='walker',transport='webtransport',sender){
    let target;
    const tab={async call(method,args){
      if(method==='Page.navigate')target=new URL(args.url);
    },async waitFor(){},async evaluate(){return {x:0,y:0};}};
    await enter(tab,'',worker,'http://localhost',gateway,null,null,transport,sender);
    return target.searchParams.get('walk-reuse-closed');
  }
  assert.equal(await requested(),null);
  process.env.OSAGE_DOOR_REUSE_CLOSED='1';
  assert.equal(await requested(),'1');
  assert.equal(await requested(true),null);
  assert.equal(await requested(false,'operator'),null);
  assert.equal(await requested(false,'walker','websocket'),null);
  assert.equal(await requested(false,'walker','webtransport','two-packets'),null);
  process.env.OSAGE_DOOR_PACED_CAMERA='release';
  assert.equal(await requested(),null);
  process.env.OSAGE_DOOR_PACED_CAMERA='project';
  delete process.env.OSAGE_DOOR_DEFER_REPEATS;
  assert.equal(await requested(),null);
});

test('district animation experiment only changes the scheduled private walker',async t=>{
  const saved=process.env;
  t.after(()=>{process.env=saved;});
  process.env={OSAGE_OPERATOR_GATEWAY:'operator',OSAGE_DOOR_PRIVATE_OPENING:'1',OSAGE_DOOR_PRIVATE_DRAW:'frame'};
  async function requested(worker=false,gateway='walker',transport='webtransport'){
    let target;
    const tab={async call(method,args){
      if(method==='Page.navigate')target=new URL(args.url);
    },async waitFor(){},async evaluate(){return {x:0,y:0};}};
    await enter(tab,'',worker,'http://localhost',gateway,null,null,transport);
    return ['walker-animation','walker-poses','walk-replay','walk-present'].map(key=>target.searchParams.get(key));
  }
  const defaults=[null,null,null,null];
  assert.deepEqual(await requested(),defaults);
  process.env.OSAGE_DOOR_POSES='shared';
  assert.deepEqual(await requested(),[null,'shared',null,null]);
  process.env.OSAGE_DOOR_ANIMATION='far-20hz-offscreen';
  Object.assign(process.env,{OSAGE_DOOR_REPLAY:'kinematic',OSAGE_DOOR_RESTART_RESERVE:'2',
    OSAGE_DOOR_MOTION_QUALITY:'motion'});
  assert.deepEqual(await requested(),['far-20hz-offscreen','shared',null,null]);
  process.env.OSAGE_DOOR_REUSE_CLOSED='1';
  const shared=['far-20hz-offscreen','shared','kinematic'];
  process.env.OSAGE_DOOR_PRESENT='desync';
  assert.deepEqual(await requested(),[...shared,null]);
  process.env.OSAGE_DOOR_AA='off';
  for(const mode of ['invalid','sync','desync','opaque']){
    process.env.OSAGE_DOOR_PRESENT=mode;
    assert.deepEqual(await requested(),[...shared,mode==='invalid'?null:mode]);
  }
  assert.deepEqual(await requested(true),defaults);
  assert.deepEqual(await requested(false,'operator'),defaults);
  assert.deepEqual(await requested(false,'walker','websocket'),defaults);
  delete process.env.OSAGE_DOOR_PRIVATE_DRAW;
  assert.deepEqual(await requested(),defaults);
  process.env.OSAGE_DOOR_PRIVATE_DRAW='frame';
  delete process.env.OSAGE_DOOR_PRIVATE_OPENING;
  assert.deepEqual(await requested(),defaults);
});

test('pair a step with its own ACK, retain the original revision during replay, and restart sequence scope',()=>{
  const captured=[];
  let session=10n;
  globalThis.osageDoorNetwork=raw=>captured.push(JSON.parse(raw));
  class Instrumented extends WalkPrediction {}
  watchDoorPrediction(Instrumented.prototype,()=>session);
  globalThis.doorNetworkRecording=true;
  const closed={id:'grenelle-door',open:false,revision:0n,ownerEpoch:1n}, open={...closed,open:true,revision:1n};
  const input={forward:1,right:0,heading:0}, zero={x:0,y:0,z:0,applied:0n,grounded:true};
  function make(Type,actor) {
    const doorPanel=new DoorPanelState();doorPanel.observe(closed);
    const walker={doorPanel,reset(p){this.z=p.z},move(_dx,dz,p){if(p.open)this.z+=dz;return {x:0,y:0,z:this.z,grounded:true}}};
    return new Type(walker,actor,zero);
  }
  // The authority already admitted an open leaf. The client first simulated
  // inputs 1 and 2 with its old replica. Receipt of 1 replays only input 2.
  const first=make(Instrumented,100n),control=make(WalkPrediction,100n);
  function drive(p) {
    p.step(input);p.step(input);p.walker.doorPanel.observe(open);
    p.reconcile({applied:1n,x:0,y:0,z:-1.4/60});
    p.step(input);p.reconcile({applied:3n,x:0,y:0,z:-3*1.4/60});
    p.step(input);p.reconcile({applied:4n,x:0,y:0,z:-4*1.4/60});
    p.reconcile({applied:99n,x:0,y:0,z:-99});
  }
  const packet={session:'10',tick:'44',preparedUs:'12000',receivedUnixMs:17};
  globalThis.doorPosePacket=(actor,pose)=>actor===100n && pose.applied===1n ? packet : undefined;
  try {drive(first);} finally {delete globalThis.doorPosePacket;}
  drive(control);
  for(const key of ['position','pending','offset','lastPose','applied'])assert.deepEqual(first[key],control[key]);
  session=11n;const second=make(Instrumented,101n);second.step(input);
  const steps=captured.filter(r=>r.kind==='step'),acks=captured.filter(r=>r.kind==='ack');
  assert.deepEqual(steps.map(r=>[r.session,r.generation,r.seq,r.revision]),[
    ['10',1,'1','0'],['10',1,'2','0'],['10',1,'3','1'],['10',1,'4','1'],['11',2,'1','0']]);
  assert.deepEqual(acks.map(a=>a.packet),[packet,undefined,undefined,undefined]);
  const a=acks[0];assert.equal(a.revision,'1');assert.equal(a.headSeq,'2');
  assert.deepEqual(a.replayed.map(r=>[r.seq,r.revision]),[['2','0']]);
  assert.equal(a.replayed[0].before[2],a.replayed[0].after[2]);
  const fresh=steps[0];assert.equal(fresh.seq,a.seq);assert.equal(fresh.after[2],0);
  assert.ok(Math.abs(a.feet[2]-fresh.after[2])>.02);
  const restored=acks.find(r=>r.seq==='4');
  assert.equal(restored.accepted,true);assert.ok(Math.abs(restored.feet[2]-steps[3].after[2])<1e-12);
  assert.equal(acks.at(-1).accepted,false);
  assert.ok(captured.some(r=>r.kind==='state'&&r.revision==='1'&&r.previous.revision==='0'));
  assert.ok(steps[0].atUnixMs<=a.atUnixMs && a.atUnixMs<=steps[2].atUnixMs);
  for(const key of ['doorNetworkInstalled','doorNetworkRecording','doorNetworkRealm','osageDoorNetwork'])delete globalThis[key];
});

test('a send call has independent evidence even if it offers no buffer',t=>{
  const events=[], offers=[];
  t.after(()=>{
    for(const key of ['doorNetworkInstalled','doorNetworkRecording','doorNetworkRealm','doorPredictionSend','osageDoorNetwork'])delete globalThis[key];
  });
  globalThis.osageDoorNetwork=raw=>events.push(JSON.parse(raw));
  class Instrumented extends WalkPrediction {}
  watchDoorPrediction(Instrumented.prototype,()=>12n);
  globalThis.doorNetworkRecording=true;
  const walker={reset(){}}, feet={x:0,y:0,z:0,grounded:true,applied:0n};
  const p=new Instrumented(walker,123n,feet);
  const session={sendWalk(actor,first,steps){
    offers.push({cycle:globalThis.doorPredictionSend.cycle,actor,first,count:steps.length});
  }};
  p.send(session);
  p.step({forward:0,right:0,heading:0});
  p.send(session);
  const calls=events.filter(e=>e.kind==='sendCall');
  assert.deepEqual(calls.map(e=>[e.cycle,e.actor,e.session,e.pending]),[[1,'123','12',0],[2,'123','12',1]]);
  assert.ok(calls[0].doneUnixMs<=calls[1].atUnixMs);
  assert.deepEqual(offers,[{cycle:2,actor:123n,first:1n,count:1}]);
});

test('frame timestamps use the prediction clock and only cover active capture',async t=>{
  t.after(()=>{
    for(const key of ['location','doorNetworkInstalled','doorNetworkRecording','doorNetworkRealm',
        'doorWalkFrames','doorWalkDisplays','doorOpeningPaths','doorWalkCredits','doorIdleFrames','doorHeldFrames','osageDoorNetwork'])delete globalThis[key];
  });
  globalThis.location={search:'?walk-clock=frame'};
  globalThis.osageDoorNetwork=()=>{};
  class Instrumented extends WalkPrediction {}
  watchDoorPrediction(Instrumented.prototype,()=>12n);
  const record=Instrumented.prototype.recordWalkFrame;
  record(0,1,2,3,4);
  globalThis.doorNetworkRecording=true;
  const p=new Instrumented({reset(){}},123n,{x:1,y:2,z:3,applied:0n});
  p.offset.x=.1;
  const point=p.display(.02);
  const x=1+.1*Math.exp(-12*.02);
  assert.equal(point.x,x);
  point.x=10;
  record(5,6,7,8,9);
  assert.throws(()=>record(6,7,8,9,10),/missing walker display/);
  assert.deepEqual(globalThis.doorWalkDisplays,[{seconds:.02,foot:[x,2,3],ordinal:0}]);
  const state={base:5n,head:7n,path:[{},point,{x:2,y:4,z:6}]};
  p.recordOpeningPath('draw',12,14,1,2,state);
  assert.deepEqual(globalThis.doorOpeningPaths,[{handler:'draw',start:12,end:14,index:1,
    base:'5',head:'7',from:1,to:2,feet:[[2,4,6]]}]);
  state.p={applied:5n,lastPose:{admittedThrough:7n}};
  p.recordOpeningPath('ack',15,16,1,2,state);
  assert.deepEqual(globalThis.doorOpeningPaths.at(-1),{handler:'ack',start:15,end:16,index:1,
    base:'5',head:'7',from:1,to:2,feet:[[2,4,6]],ordinal:0,applied:'5',admitted:'7'});
  state.replay={walker:{commits:2}};
  p.recordOpeningPath('draw',16,17,1,2,state);
  assert.equal(globalThis.doorOpeningPaths.at(-1).commits,2);
  p.recordNoticeTask('requested',15,15000,4,8);
  const [{at,...request}]=globalThis.doorNoticeTasks;
  assert(Number.isFinite(at));
  assert.deepEqual(request,{status:'requested',receipt:15,nowUs:15000,from:4,to:8,index:1});
  const credit=Instrumented.prototype.recordWalkCredit;
  credit(1,.003,5,.007,15);
  credit(4,.002,8,.006,undefined);
  globalThis.doorNetworkRecording=false;
  record(10,11,12,13,14);
  credit(9,.003,11,.005,20);
  const origin=performance.timeOrigin;
  assert.deepEqual(globalThis.doorWalkCredits,[
    {previousUnixMs:origin+1,remainderMs:3,atUnixMs:origin+5,creditMs:7,dueUnixMs:origin+15},
    {previousUnixMs:origin+4,remainderMs:2,atUnixMs:origin+8,creditMs:6,dueUnixMs:null}
  ]);
  assert.deepEqual(globalThis.doorWalkFrames,[[5,6,7,8,9].map(n=>performance.timeOrigin+n)]);
  const buffer={enabled:true,full:[800,600],width:520,height:390};
  globalThis.doorMotionBuffer=()=>buffer;
  try {
    p.recordIdleFrame(10,false,0,0);
    assert.equal(globalThis.doorIdleFrames.length,0);
    globalThis.doorNetworkRecording=true;
    p.idle={stable:true};
    p.position.grounded=true;
    p.walker.doorPanel={pose:{open:false,revision:2n,ownerEpoch:1n}};
    p.recordHeldFrame(11,33);
    assert.equal(globalThis.doorHeldFrames[0].interval,33);
    assert.equal(globalThis.doorHeldFrames[0].index,1);
    p.recordIdleFrame(12,true,1,.1,50);
    p.recordIdleFrame(15,false,1,.1);
    p.display(.03);
    p.recordDrawSetup('entry');
    const entry=globalThis.doorTimedDraw.setup.entry;
    assert(entry>=origin && entry<=origin+performance.now());
    assert.throws(()=>p.recordDrawSetup('entry'),/duplicate walking draw setup stage/);
    const renderer={start:origin+16,end:origin+17,ratio:.65,setup:{entry}};
    Object.assign(globalThis.doorTimedDraw,renderer);
    p.recordRigWork(true,false,1,.25,0,'Walk_Loop',.2,0);
    p.recordRigWork(false,true,0,0);
    p.recordRigWork(false,true,1,1.5,.75,'Idle_Loop',.1,1,true);
    p.recordRigWork(false,false,1,.5,undefined,'Idle_Loop',.1,1);
    renderer.poseSamples={players:[['Walk_Loop',.2,0,.25]],passers:[['Idle_Loop',.1,1,1.5],['Idle_Loop',.1,1,.5]]};
    renderer.clipSwitch={count:2,ms:.75};
    renderer.poseMs={players:.25,passers:2};
    renderer.rigs={players:{actors:1,eligible:0,deferred:0,evaluations:1},
      passers:{actors:3,eligible:2,deferred:1,evaluations:2,shared:1}};
    const position={x:1,y:2,z:3};
    const slot={row:{player:true},received:11,baseline:{tick:19n,pose:{translation:position}}};
    let now=11;
    const scope=passerScope(async()=>()=>({root:{name:'district-player/1'}}),()=>{},()=>{},assert.fail,()=>now);
    const update=(tick,x)=>scope.update(1n,{player:true,look:1n,tick,pose:{translation:{...position,x}}});
    const district={forEachPlayer(record){
      for(const player of scope.slots.values())
        record(player.instance.root.name,player,player.row.pose.translation);
      return true;
    }};
    assert.equal(globalThis.doorHeldFrames[0].players,undefined);
    p.walker.doorPanel.pose.open=true;
    update(19n,1);
    await Promise.resolve();
    p.recordHeldFrame(12,150,district);
    now=13;
    update(20n,2);
    p.recordHeldFrame(13,150,district);
    update(19n,1);
    p.recordHeldFrame(14,150,district);
    assert.deepEqual(globalThis.doorHeldFrames.slice(1).map(h=>h.players),[
      [{name:'district-player/1',player:true,tick:'19',received:origin+11,foot:[1,2,3]}],
      [{name:'district-player/1',player:true,tick:'20',received:origin+13,foot:[2,2,3]}],
      []]);
    assert.equal(globalThis.doorWalkFrames.length,1);
    p.walker.doorPanel.pose.open=false;
    p.recordDistrictDraw('district-player/1',slot,{...position,x:4});
    p.recordDistrictDraw('district-player/1',slot,position);
    record(15,16,17,18,19);
    assert.deepEqual(globalThis.doorIdleFrames.map(r=>[r.index,r.skipped,r.at,r.ordinal]),
      [[1,true,origin+12,0],[1,false,origin+15,0]]);
    assert.equal(globalThis.doorIdleFrames[0].interval,50);
    assert.deepEqual(globalThis.doorWalkDisplays[1].district,[{name:'district-player/1',
      player:true,tick:'19',received:origin+11,foot:[1,2,3]}]);
    assert.equal(globalThis.doorIdleFrames[0].revision,'2');
    assert(Math.abs(globalThis.doorIdleFrames[0].offset[0]-(x-1))<1e-12);
    assert.deepEqual(globalThis.doorWalkDisplays[1].buffer,buffer);
    assert.deepEqual(globalThis.doorWalkDisplays[1].renderer,renderer);
    assert.equal(globalThis.doorTimedDraw,undefined);
    assert.deepEqual(globalThis.doorWalkDisplays[1].unmatchedDistrict,['district-player/1']);
    const skeleton={boneMatrices:new Float32Array([1,0,0,1])};
    slot.instance={skeletons:new Set([skeleton]),root:{quaternion:{toArray:()=>[0,0,0,1]}},
      actionTime:.4,lod:'full'};
    slot.clip='Idle_Loop';
    const sampleRig=(index,visible=true)=>{
      p.display(.03);
      if(visible)p.recordDistrictDraw('district-player/1',slot,position);
      const t=10*index;
      record(t,t+1,t+2,t+3,t+4);
      return globalThis.doorWalkDisplays[index].district?.[0].rig;
    };
    assert.equal(sampleRig(2).boneDelta,null);
    assert.equal(sampleRig(3).boneDelta,0);
    skeleton.boneMatrices[2]=.25;
    assert.equal(sampleRig(4).boneDelta,.25);
    sampleRig(5,false);
    assert.equal(sampleRig(6).boneDelta,null);
    assert.equal(globalThis.doorWalkDisplays[0].buffer,undefined);
  } finally {
    delete globalThis.doorMotionBuffer;
  }
});

test('the window audit orders poses and new steps through a confirmed stop and a half-window restart',t=>{
  const events=[];
  t.after(()=>{
    for(const key of ['location','doorNetworkInstalled','doorNetworkRecording','doorNetworkRealm','osageDoorNetwork'])delete globalThis[key];
  });
  globalThis.location={search:'?walk-resume=24'};
  globalThis.osageDoorNetwork=raw=>events.push(JSON.parse(raw));
  class Instrumented extends WalkPrediction {}
  watchDoorPrediction(Instrumented.prototype,()=>12n);
  globalThis.doorNetworkRecording=true;
  const feet={x:0,y:0,z:0,grounded:true,applied:0n};
  const walker={reset(){},move(){return {...feet};}};
  const p=new Instrumented(walker,123n,feet,{deferRepeats:true,resumeAt:24,confirmedIdle:true});
  const idle={forward:0,right:0,heading:0},walk={...idle,forward:1};
  p.step(idle);
  p.reconcile({...feet,applied:1n});
  p.step(idle);
  for(let i=0;i<50;i++)p.step(walk);
  p.reconcile({...feet,applied:24n});
  p.step(walk);
  p.reconcile({...feet,applied:25n});
  p.step(walk);
  const rows=events.filter(e=>e.kind==='step'||e.kind==='ack');
  assert.equal(rows.length,53);
  assert(rows.every((e,i)=>e.window.ordinal===i+1 && e.window.confirmedIdle && e.window.resumeAt===24));
  assert.deepEqual(rows.slice(-4).map(e=>[e.kind,e.seq,e.window.applied,e.window.pending,e.window.draining]),[
    ['step','49','1',48,true],['ack','24','24',25,true],['ack','25','25',24,false],['step','50','25',25,false],
  ]);
});

test('absolute projected return uses the same wire angle from either side of the half-turn',async()=>{
  const heading=2.4186945717832464;
  async function turn(yaw,absolute){
    const tab={
      async evaluate(expr){return expr==='scopeProbe.camera'?{yaw,eye:[0,0,0]}:{x:200,y:100};},
      async call(method,event){
        if(event.type==='mouseMoved' && event.buttons===1)yaw-=(event.x-200)*.004;
      },
    };
    const walk=await keyboardWalk(tab);
    await walk.aim([-Math.sin(heading),-Math.cos(heading)],0,absolute);
    return Math.fround(yaw);
  }
  const [a,b,ordinary]=await Promise.all([turn(-.7248337944808433,heading),
    turn(-.7128337944808434,heading),turn(-.7248337944808433)]);
  assert.equal(a,b);
  assert(Math.abs(a-heading)<.002001);
  assert(ordinary<0);
});

test('immediate departure issues the key without waiting for the drag acknowledgement',async()=>{
  const calls=[];
  let finish;
  const tab={
    async evaluate(){return {x:200,y:100};},
    async call(method,event){
      calls.push([method,event.type,event.x,event.code]);
      if(event.type==='mouseMoved' && event.buttons===1)await new Promise(resolve=>{finish=resolve;});
    },
  };
  const walk=await keyboardWalk(tab);
  const started=walk.turnAndWalk(0);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls.slice(-3),[
    ['Input.dispatchMouseEvent','mouseMoved',250,undefined],
    ['Input.dispatchMouseEvent','mouseReleased',250,undefined],
    ['Input.dispatchKeyEvent','keyDown',undefined,'KeyW'],
  ]);
  finish();
  assert.equal((await started).targetMs,0);
  await walk.keys([]);
  assert.deepEqual(calls.at(-1),['Input.dispatchKeyEvent','keyUp',undefined,'KeyW']);
});

test('page timing keeps only numeric intervals and drains queued records before disconnect',()=>{
  const saved=globalThis.PerformanceObserver,closed=[];
  globalThis.PerformanceObserver=class {
    static supportedEntryTypes=['longtask','long-animation-frame'];
    constructor(callback){this.callback=callback;}
    observe({type}) {
      this.type=type;
      if(type==='longtask')this.callback({getEntries:()=>[
        {entryType:type,startTime:2,duration:55,name:'discard',attribution:['discard']}]});
    }
    takeRecords(){return this.type==='longtask'?[]:[
      {entryType:this.type,startTime:1,duration:72,renderStart:60,scripts:['discard']}]}
    disconnect(){closed.push(this.type);}
  };
  try {
    observePageWork();
    const origin=performance.timeOrigin;
    assert.deepEqual(globalThis.doorPageWork(),{origin,rows:[
      {type:'longtask',start:origin+2,end:origin+57,render:null},
      {type:'long-animation-frame',start:origin+1,end:origin+73,render:origin+60}]});
    assert.deepEqual(closed,['longtask','long-animation-frame']);
  } finally {
    globalThis.PerformanceObserver=saved;
    delete globalThis.doorPageWork;
  }
});

test('the Chromium timeline drops event payloads and refuses incomplete traces',async()=>{
  for(const lost of [false,true]) {
    const trace=pageTimeline();
    const call=async(method,params)=>{
      if(method==='Tracing.start')assert.equal(params.transferMode,'ReportEvents');
      else {
        assert.equal(method,'Tracing.end');
        trace.event('Tracing.dataCollected',{value:[
          {name:'RunTask',ts:20,pid:1,tid:2,dur:10,ph:'X',args:{url:'omit'}},
          {name:'unrelated',ts:30},{name:'osage.walk.2',pid:1,tid:2,ts:32,ph:'I'}]});
        trace.event('Tracing.tracingComplete',{dataLossOccurred:lost});
      }
    };
    await trace.start(call);
    if(lost)await assert.rejects(trace.end(call),/dropped/);
    else assert.deepEqual(await trace.end(call),[
      {name:'RunTask',ts:20,pid:1,tid:2,dur:10,ph:'X'},
      {name:'osage.walk.2',pid:1,tid:2,ts:32,dur:undefined,ph:'I'}]);
  }
});

test('frame tracing keeps animation and reporter IDs without retaining unrelated arguments',async()=>{
  const trace=pageTimeline(true);
  await trace.start(async(_,params)=>assert.match(params.categories,/timeline\.frame/));
  trace.event('Tracing.dataCollected',{value:[
    {name:'AnimationFrame',ts:2,pid:1,tid:2,ph:'b',id2:{local:'0x4'},
      args:{id:'fedcba9876543210',url:'omit',animation_frame_timing_info:{begin_frame_id:{source_id:4,sequence_number:16}}}},
    {name:'PipelineReporter',ts:1,pid:1,tid:3,ph:'b',id2:{local:'0x5'},
      args:{frame_reporter:{state:'STATE_PRESENTED_ALL',frame_source:4,frame_sequence:16,display_trace_id:42}}}]});
  const events=await trace.end(async()=>trace.event('Tracing.tracingComplete',{}));
  assert.equal(events[0].animation,'fedcba9876543210');
  assert.equal(events[1].state,'STATE_PRESENTED_ALL');
  assert(events.every(e=>e.source===4 && e.sequence===16 && !e.args && !e.display_trace_id));
});

test('frame tracing keeps only numeric animation callback IDs',async()=>{
  const trace=pageTimeline(true);
  const names=['RequestAnimationFrame','FireAnimationFrame','CancelAnimationFrame','TimerFire'];
  trace.event('Tracing.dataCollected',{value:[...names,'RequestAnimationFrame'].map((name,i)=>({
    name,ts:10+i,pid:1,tid:2,ph:i===1?'X':'I',args:{data:{id:i===4?'private':0,url:'omit'}}
  }))});
  const events=await trace.end(async()=>trace.event('Tracing.tracingComplete',{}));
  assert.deepEqual(events.map(e=>e.callback),[0,0,0,undefined,undefined]);
  assert(events.every(e=>!e.args));
});

test('stride inserts one callback only for the armed walking frame and restores the scheduler',t=>{
  const queue=[],calls=[];
  const request=callback=>queue.push(callback);
  const old=globalThis.requestAnimationFrame;
  t.after(()=>{
    if(old)globalThis.requestAnimationFrame=old;
    else delete globalThis.requestAnimationFrame;
    delete globalThis.doorNetworkRecording;
    delete globalThis.doorStride;
  });
  globalThis.requestAnimationFrame=request;
  globalThis.doorNetworkRecording=true;
  installDrawStride();
  function frame(time){calls.push(time);}
  requestAnimationFrame(frame);
  doorStride.arm();
  requestAnimationFrame(function other(){calls.push('other');});
  assert.throws(()=>doorStride.finish(),/did not schedule/);
  requestAnimationFrame(frame);
  doorStride.finish();
  for(const callback of queue.splice(0))callback(1);
  assert.deepEqual(calls,[1,'other']);
  assert.equal(doorStride.stop().length,1);
  assert.equal(globalThis.requestAnimationFrame,request);
  assert.equal(queue.length,1);
  queue.shift()(2);
  assert.deepEqual(calls,[1,'other',2]);
});

test('opening and pose requests share the next free callback without shifting the normal successor',t=>{
  const queue=[];
  const old=globalThis.requestAnimationFrame;
  t.after(()=>{
    if(old)globalThis.requestAnimationFrame=old;
    else delete globalThis.requestAnimationFrame;
    delete globalThis.doorNetworkRecording;
    delete globalThis.doorWalkFrames;
    delete globalThis.doorStride;
  });
  const opening={source:'observe',open:true,revision:'3',atUnixMs:1};
  const ack={open:true,revision:'3',accepted:true,window:{draining:true,ordinal:9},
    seq:'10',admittedThrough:'12',doneUnixMs:2};
  for(const mode of ['observe','promote']) {
    const calls=globalThis.doorWalkFrames=[];
    globalThis.doorNetworkRecording=true;
    globalThis.requestAnimationFrame=callback=>queue.push(callback);
    installDrawStride(mode);
    function frame(time) {
      calls.push(time);
      doorStride.arm();
      requestAnimationFrame(frame);
      doorStride.finish();
    }
    frame(0);
    doorStride.observe('state',{...opening,revision:'1'});
    doorStride.observe('ack',{...ack,accepted:false});
    doorStride.observe('ack',{...ack,admittedThrough:'10'});
    doorStride.observe('state',opening);
    doorStride.observe('ack',ack);
    queue.shift()(1);
    assert.equal(queue.length,1);
    queue.shift()(2);
    doorStride.observe('ack',ack);
    queue.shift()(3);
    queue.shift()(4);
    assert.deepEqual(calls,mode==='promote'?[0,1,2,4]:[0,2,4]);
    const receipt=doorStride.stop();
    assert.equal(receipt.skipped.length,mode==='promote'?1:2);
    assert.deepEqual(receipt.events.map(e=>[e.reason,e.index,e.at]),[['opening',1,1],['pose',1,2]]);
    assert.equal(receipt.events[0].opportunity,receipt.events[1].opportunity);
    assert.equal(queue.length,1);
    queue.length=0;
  }
});

test('ordinary retries link a displayed foot to its latest acknowledged input without a resume window',t=>{
  t.after(()=>{
    for(const key of ['location','doorNetworkInstalled','doorNetworkRecording','doorNetworkRealm',
        'doorWalkFrames','doorWalkDisplays','doorOpeningPaths','doorWalkCredits','doorIdleFrames','doorHeldFrames','osageDoorNetwork'])delete globalThis[key];
  });
  const events=[];
  globalThis.location={search:''};
  globalThis.osageDoorNetwork=raw=>events.push(JSON.parse(raw));
  class Instrumented extends WalkPrediction {}
  watchDoorPrediction(Instrumented.prototype,()=>12n,true);
  globalThis.doorNetworkRecording=true;
  const doorPanel=new DoorPanelState();
  doorPanel.observe({id:'grenelle-door',open:true,revision:3n,ownerEpoch:1n});
  const walker={doorPanel,reset(){},move(){return {x:0,y:0,z:.05,grounded:true}}};
  const p=new Instrumented(walker,123n,{x:0,y:0,z:0,applied:0n,grounded:true});
  p.step({forward:1,right:0,heading:0});
  p.display(.02);p.recordWalkFrame(1,2,3,4,5);
  p.reconcile({x:0,y:0,z:.05,applied:1n,grounded:true});
  const ordinary=p.display(.02);
  p.recordPacedDisplay({x:0,y:0,z:.02},true,true);
  p.recordWalkFrame(6,7,8,9,10);
  const [base,shown]=globalThis.doorWalkDisplays;
  assert.equal(base.paced,undefined);
  assert.deepEqual(shown.paced,{anchor:true,pace:true});
  assert.deepEqual(shown.ordinary,[ordinary.x,ordinary.y,ordinary.z]);
  assert.deepEqual(shown.foot,[0,0,.02]);
  const rows=events.filter(e=>e.kind==='step'||e.kind==='ack');
  assert.deepEqual(rows.map(e=>[e.kind,e.drawOrder.ordinal,e.drawOrder.applied]),[['step',1,'0'],['ack',2,'1']]);
  assert(rows.every(e=>!e.window));
  assert.deepEqual(globalThis.doorWalkDisplays.map(d=>d.ordinal),[1,2]);
  const next=p.display(.02);
  p.recordChordDisplay({x:0,y:0,z:.03},true,{held:true,at:11});
  p.recordWalkFrame(11,12,13,14,15);
  const clipped=globalThis.doorWalkDisplays.at(-1);
  assert.equal(clipped.chord,true);
  assert.deepEqual(clipped.expiry,{held:true,at:11});
  assert.equal(clipped.paced,undefined);
  assert.deepEqual(clipped.ordinary,[next.x,next.y,next.z]);
  assert.deepEqual(clipped.foot,[0,0,.03]);
  assert(!p.deferRepeats);
});

import {observeProjectionTimers} from './walk-projection-timer.js';

test('injected page timer observes a prediction without advancing it',t=>{
  const saved=Object.getOwnPropertyDescriptors(globalThis);
  t.after(()=>{
    for(const key of Object.getOwnPropertyNames(globalThis)){
      if(/^(door|location$|performance$|osageDoorNetwork$)/.test(key)){
        if(saved[key])Object.defineProperty(globalThis,key,saved[key]);
        else delete globalThis[key];
      }
    }
  });
  let at=0,alarm,offers=0;
  const marks=[];
  Object.defineProperty(globalThis,'performance',{configurable:true,value:{timeOrigin:0,now:()=>at/1000}});
  globalThis.location={search:'?walk-opening=frame&walk-resume=0'};
  globalThis.osageDoorNetwork=()=>{};
  const probe=observeProjectionTimers({mark:i=>marks.push(i),visibility:new EventTarget(),canvas:new EventTarget(),page:new EventTarget(),
    clock:{nowUs:()=>at,setTimeout(fn,ms){assert.equal(ms,1);alarm=fn;},clearTimeout(){alarm=null;}}});
  class Instrumented extends WalkPrediction {}
  Function('return ('+watchDoorPrediction.toString()+')')()(Instrumented.prototype,()=>12n,true,probe);
  globalThis.doorNetworkRecording=true;
  const panel={open:true,revision:3n,ownerEpoch:1n},foot={x:0,y:0,z:0};
  const p=new Instrumented({reset(){},doorPanel:{pose:panel}},123n,{...foot,applied:0n,grounded:true});
  p.pending=Array.from({length:8},()=>({}));
  p.draining=true;
  const session={walkGrant:Symbol(),sendWalk(){offers++;},datagramDesiredSize:1};
  for(at of [0,20000,40000])p.send(session);
  at=60000;
  p.display(.02);
  p.recordOpeningPath('draw',60,61,0,1,{p,panel,base:0n,head:8n,path:[foot,{...foot,x:.3}]});
  p.recordOpeningDisplay({foot,index:1,phase:'projected',nowUs:at});
  at=68700;
  p.recordWalkFrame(60,61,68,68,68.7);
  at=80000;
  p.send(session);
  const snapshot=()=>structuredClone([offers,p.pending,p.applied,p.position,globalThis.doorWalkFrames]);
  const before=snapshot();
  at=81000;
  alarm();
  assert.deepEqual(snapshot(),before);
  assert.deepEqual(marks,[0]);
  const ticket={after:0,work_us:8700,due_us:81000};
  assert.deepEqual(probe.stop(),{version:1,frames:[0],arms:[{...ticket,cycle:4}],
    events:[{...ticket,last_cycle:4,at,outcome:'dispatch',refresh_us:10111,
      cadence:{pending:8,intervals_us:[20000,20000,40000],available_us:12333}}]});
});

test('page probe cancels once and ignores stale callbacks',()=>{
  for(const reason of ['hidden','pagehide','loss','panel','release','frame','stop','late']){
    const visibility=new EventTarget(),page=new EventTarget(),canvas=new EventTarget();
    let at=0,alarm,cleared=0;
    const probe=observeProjectionTimers({visibility,page,canvas,clock:{nowUs:()=>at,
      setTimeout(fn){alarm=fn;return 0;},clearTimeout(id){assert.equal(id,0);cleared++;}}});
    const panel={open:true,revision:3n,ownerEpoch:1n},session={walkGrant:1};
    const p={walker:{doorPanel:{pose:panel}},draining:true,resumeAt:0,applied:0n,pending:Array(8)};
    [0,20000,40000].forEach((time,i)=>probe.sent(p,session,i+1,at=time));
    probe.path({p,panel,head:8n,path:[{x:.3,y:0,z:0}]});
    probe.frame(0,60000,at=68700,{phase:'projected',nowUs:60000,foot:[0,0,0],index:0});
    probe.sent(p,session,4,at=80000);
    at=82412;
    switch(reason){
      case 'hidden':visibility.hidden=true;visibility.dispatchEvent(new Event('visibilitychange'));break;
      case 'pagehide':page.dispatchEvent(new Event('pagehide'));break;
      case 'loss':canvas.dispatchEvent(new Event('webglcontextlost'));break;
      case 'panel':probe.panelChanged();break;
      case 'release':p.draining=false;probe.reconciled(p);break;
      case 'frame':probe.begin(p);break;
      case 'stop':probe.stop();break;
      case 'late':alarm();break;
    }
    alarm();
    const {events}=probe.stop();
    assert.equal(events.length,1,reason);
    assert.equal(events[0].outcome,reason==='late'?'veto':'cancel',reason);
    assert.equal(cleared,reason==='late'?0:1,reason);
  }
  const probe=observeProjectionTimers({visibility:new EventTarget(),page:new EventTarget(),canvas:new EventTarget()});
  probe.frame(0,0,1,{phase:'projected'});
  assert.throws(()=>probe.stop(),/unbound/);
});

test('projection marks retain only a numeric frame index on a frame trace',async()=>{
  for(const frames of [false,true]){
    const trace=pageTimeline(frames);
    trace.event('Tracing.dataCollected',{value:['osage.projection.12','osage.projection.private'].map(name=>
      ({name,ts:123,pid:1,tid:2,ph:'I',args:{url:'omit'}}))});
    const rows=await trace.end(async()=>trace.event('Tracing.tracingComplete',{}));
    assert.deepEqual(rows.map(e=>e.name),frames?['osage.projection.12']:[]);
    assert(rows.every(e=>!e.args));
  }
});
