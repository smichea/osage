// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {WalkPrediction} from './prediction.js';

const base=9007199254740997n, entity=873n;
const spawn={applied:base,x:0,y:0,z:0,grounded:true};
const commands=Array.from({length:49},(_,i)=>({forward:1,right:0,heading:i/48,run:false}));
function predictor(options={}) {
  const walker={reset(p){this.x=p.x;this.z=p.z},move(dx,dz){this.x+=dx;this.z+=dz;return {x:this.x,y:0,z:this.z,grounded:true}}};
  return new WalkPrediction(walker,entity,spawn,options);
}
function packets(p) {
  const sent=[];
  p.send({sendWalk(actor,first,steps){
    assert.equal(actor,entity);assert(steps.length>0&&steps.length<=24);
    sent.push([first,steps]);
  }});
  return sent;
}
for(const twoPackets of [undefined,true]) {
  test(twoPackets?'offer two consecutive packets up to 48 retained inputs':'default offers only the oldest 24 inputs',()=>{
    const p=predictor({twoPackets});
    assert.deepEqual(packets(p),[]);
    for(let n=1;n<=48;n++) {
      p.step(commands[n-1]);
      const expected=[[base+1n,commands.slice(0,Math.min(n,24))]];
      if(twoPackets&&n>24)expected.push([base+25n,commands.slice(24,n)]);
      assert.deepEqual(packets(p),expected);assert.deepEqual(packets(p),expected,'reoffer even when a prefix is lost');
    }
    assert(p.draining);p.step(commands[48]);assert.equal(p.pending.length,48);
    p.reconcile({...spawn,applied:base+3n});
    const partial=[[base+4n,commands.slice(3,27)]];
    if(twoPackets)partial.push([base+28n,commands.slice(27,48)]);
    assert.deepEqual(packets(p),partial);
    p.step(commands[48]);assert.equal(p.pending.length,45,'partial ACK preserves drain');
    p.reconcile({...spawn,applied:base+25n});
    assert.deepEqual(packets(p),[[base+26n,commands.slice(25,48)]]);
    p.reconcile({...spawn,applied:base+48n});assert.deepEqual(packets(p),[]);
    p.step(commands[48]);assert.deepEqual(packets(p),[[base+49n,[commands[48]]]]);
  });
}

test('paced suffix retries identical ranges after 100 ms and changed ranges immediately', t=>{
  let ms=1000;
  t.mock.method(performance,'now',()=>ms);
  const p=predictor({pacedSuffix:true});
  const window=(first,last)=>[base+BigInt(first),commands.slice(first-1,last)];
  for (let n=1;n<=24;n++) p.step(commands[n-1]);
  assert.deepEqual(packets(p),[window(1,24)]);
  for (let n=25;n<=48;n++) {
    p.step(commands[n-1]);
    assert.deepEqual(packets(p),[window(1,24),window(25,n)],'new tail is offered immediately');
    assert.deepEqual(packets(p),[window(1,24)],'unchanged suffix is withheld');
  }
  ms+=99.9;assert.deepEqual(packets(p),[window(1,24)]);
  ms=1100;assert.deepEqual(packets(p),[window(1,24),window(25,48)],'lost suffix is retried at 100 ms');
  p.reconcile({...spawn,applied:base+3n});
  assert(p.draining);
  assert.deepEqual(packets(p),[window(4,27),window(28,48)],'same tail with shifted prefix is a new suffix');
  p.reconcile({...spawn,applied:base+2n});
  p.reconcile({...spawn,applied:base+49n});
  assert.deepEqual(packets(p),[window(4,27)],'stale or impossible ACK cannot enable a retry');
  ms+=500;assert.deepEqual(packets(p),[window(4,27),window(28,48)]);
  assert.deepEqual(packets(p),[window(4,27)],'no burst of missed retries after a pause');
  p.reconcile({...spawn,applied:base+24n});
  assert.deepEqual(packets(p),[window(25,48)]);
  p.reconcile({...spawn,applied:base+48n});
  assert.deepEqual(packets(p),[]);
  for (let n=0;n<25;n++) p.step(commands[n]);
  assert.deepEqual(packets(p),[[base+49n,commands.slice(0,24)],[base+73n,[commands[24]]]]);

  // A new session may receive the same actor and base sequence. Its first
  // suffix has no timing relationship to the previous predictor instance.
  for (let i=0;i<2;i++) {
    const next=predictor({pacedSuffix:true});
    commands.slice(0,25).forEach(row=>next.step(row));
    assert.deepEqual(packets(next),[window(1,24),window(25,25)]);
    assert.deepEqual(packets(next),[window(1,24)]);
  }
});

test('only a stalled full window spaces retries of its oldest 24 inputs', t=>{
  let ms=500;
  t.mock.method(performance,'now',()=>ms);
  const p=predictor({pacedFullPrefix:true});
  for(const input of commands.slice(0,47)) p.step(input);
  const head=[[base+1n,commands.slice(0,24)]];
  assert.deepEqual(packets(p),head);
  assert.deepEqual(packets(p),head);
  p.step(commands[47]);
  assert.deepEqual(packets(p),head,'entering the full window sends immediately');
  p.step(commands[48]);
  assert.equal(p.pending.length,48);
  ms+=49.99;
  assert.deepEqual(packets(p),[]);
  ms=550;
  assert.deepEqual(packets(p),head,'a lost full prefix is offered again');
  p.reconcile({...spawn,applied:base});
  p.reconcile({...spawn,applied:base-1n});
  p.reconcile({...spawn,applied:base+49n});
  assert.deepEqual(packets(p),[],'duplicate, stale and impossible ACKs leave the retry deadline intact');
  ms+=500;
  assert.deepEqual(packets(p),head);
  assert.deepEqual(packets(p),[],'a late call offers one retry');
  p.reconcile({...spawn,applied:base+1n});
  const shifted=[[base+2n,commands.slice(1,25)]];
  assert.deepEqual(packets(p),shifted,'a genuine ACK offers the new head at once');
  assert.deepEqual(packets(p),shifted,'partial windows always retry');
  const reconnected=predictor({pacedFullPrefix:true});
  for(const cmd of commands.slice(0,48)) reconnected.step(cmd);
  assert.deepEqual(packets(reconnected),head,'a new connection has its own deadline');
});

test('admission feedback alternates a targeted packet and an unconditional recovery prefix',()=>{
  const p=predictor({admittedPrefix:true});
  commands.slice(0,24).forEach(input=>p.step(input));
  const hint={...spawn,applied:base+2n,admittedThrough:base+24n};
  p.reconcile(hint);
  assert.deepEqual(packets(p),[[base+3n,commands.slice(2,24)]],'partial window uses its ordinary prefix');
  for (let i=24;i<50;i++) p.step(commands[i%commands.length]);
  const retained=p.pending.slice();
  const targeted=[[base+25n,retained.slice(22,46)]], ordinary=[[base+3n,retained.slice(0,24)]];
  assert.deepEqual(packets(p),targeted);
  p.reconcile(hint);
  p.reconcile({...spawn,applied:base+1n,admittedThrough:base+9n});
  p.reconcile({...spawn,applied:base+51n,admittedThrough:base+51n});
  assert.deepEqual(packets(p),ordinary,'loss of the targeted packet or duplicate/old/impossible ACK');
  assert.deepEqual(packets(p),targeted,'retry the same missing command while the ACK is lost');
  assert.deepEqual(packets(p),ordinary);
  assert.deepEqual(p.pending,retained,'admission never retires unexecuted commands');
  p.reconcile({...spawn,applied:base+3n});
  assert.deepEqual(packets(p),[[base+4n,retained.slice(1,25)]]);
});

test('an absent, invalid or exhausted admission cursor never shifts the prefix',()=>{
  const ordinary=[[base+1n,commands.slice(0,24)]];
  for(const admittedThrough of [undefined,base-1n,base,base+49n,base+48n]){
    const p=predictor({admittedPrefix:true});
    commands.slice(0,48).forEach(input=>p.step(input));
    p.reconcile({...spawn,admittedThrough});
    assert.deepEqual(packets(p),ordinary);
    assert.deepEqual(packets(p),ordinary);
  }
  const p=predictor({admittedPrefix:true});
  commands.slice(0,5).forEach(input=>p.step(input));
  const future={...spawn,admittedThrough:base+47n};
  p.reconcile(future);
  commands.slice(5,48).forEach(input=>p.step(input));
  p.reconcile(future);
  assert.deepEqual(packets(p),ordinary,'a later backlog cannot legitimize an impossible cursor');
  const fresh=predictor({admittedPrefix:true});
  commands.slice(0,48).forEach(input=>fresh.step(input));
  fresh.reconcile(future);
  assert.deepEqual(packets(fresh),[[base+48n,[commands[47]]]],'a short tail offers only its last input');
  const replacement=predictor({admittedPrefix:true});
  commands.slice(0,48).forEach(input=>replacement.step(input));
  assert.deepEqual(packets(replacement),ordinary,'fresh controller generation, even with the same actor and numbering');
  const historical=predictor();
  commands.slice(0,48).forEach(input=>historical.step(input));
  historical.reconcile(future);
  assert.deepEqual(packets(historical),ordinary,'a historical sender ignores the region extension');
});

test('a same-tick sibling copy cannot spend pacing or admission feedback twice',()=>{
  function run(duplicate) {
    const p=predictor({admittedPrefix:true,pace:true});
    for(const input of commands.slice(0,24)) p.step(input);
    const pose={...spawn,x:0.2,applied:base+2n,admittedThrough:base+24n};
    const trim=()=>p.pacer.trim(p,commands[0],0.05);
    trim();
    p.reconcile(pose);
    const first=trim();
    assert(first<0.05);
    for(let i=24;i<50;i++) p.step(commands[i%commands.length]);
    const targeted=packets(p);
    assert.equal(targeted[0][0],base+25n);
    const position=p.position;
    if(duplicate) p.reconcile({...pose});
    assert.equal(p.position,position);
    const recovery=packets(p);
    assert.equal(recovery[0][0],base+3n);
    return {first,next:trim(),targeted,recovery,applied:p.applied,pending:p.pending};
  }
  const once=run(false);
  assert.equal(once.next,0.05);
  assert.deepEqual(run(true),once);
});

test('replacing the walk grant between feedback and send invalidates the sampled tail',()=>{
  const p=predictor({admittedPrefix:true});
  commands.slice(0,48).forEach(command=>p.step(command));
  const sent=[];
  const session={walkGrant:Symbol(),sendWalk(actor,first){assert.equal(actor,entity);sent.push(first)}};
  const hint={...spawn,admittedThrough:base+2n};
  p.reconcile(hint,session.walkGrant);
  const old=session.walkGrant;
  session.walkGrant=Symbol();
  p.send(session);
  session.walkGrant=old;
  p.send(session);
  assert.deepEqual(sent,[base+1n,base+1n]);
  session.walkGrant=Symbol();
  p.reconcile(hint,session.walkGrant);
  p.send(session);
  assert.equal(sent.at(-1),base+3n);
  assert.equal(p.applied,base);
  assert.equal(p.pending.length,48);
});

test('unbound feedback cannot shift the first offer under a new grant',()=>{
  const p=predictor({admittedPrefix:true});
  commands.slice(0,48).forEach(command=>p.step(command));
  p.reconcile({...spawn,admittedThrough:base+2n});
  const sent=[];
  p.send({walkGrant:Symbol(),sendWalk(actor,first){sent.push(first)}});
  assert.deepEqual(sent,[base+1n]);
});

test('regional changes retire only the cursor while the visit grant remains active',()=>{
  const p=predictor({admittedPrefix:true});
  commands.slice(0,48).forEach(command=>p.step(command));
  const sent=[];
  const walkGrant=Symbol();
  const session={walkGrant,sendWalk(actor,first){assert.equal(actor,entity);sent.push(first)}};
  const home={walkGrant,actor:entity,epoch:3n,home:true};
  const hint={...spawn,admittedThrough:base+2n};
  p.reconcile(hint,walkGrant,3n);
  p.send(session);
  assert.equal(sent.at(-1),base+1n,'the hint cannot authorize itself');
  assert(p.observeAuthority(session,home));
  p.reconcile(hint,walkGrant,3n);
  assert(!p.observeAuthority(session,{...home,actor:entity+1n,epoch:4n}));
  assert(!p.observeAuthority(session,{...home,walkGrant:Symbol(),epoch:4n}));
  assert(!p.observeAuthority(session,{...home,epoch:4}));
  assert(!p.observeAuthority(session,{...home,epoch:1n<<64n}));
  assert(p.observeAuthority(session,{...home,home:false,epoch:4n}));
  assert(!p.observeAuthority(session,home));
  p.reconcile(hint,walkGrant,4n);
  p.send(session);
  assert.equal(sent.at(-1),base+1n);
  assert(p.observeAuthority(session,{...home,epoch:5n}));
  p.reconcile(hint,walkGrant,3n);
  p.send(session);
  assert.equal(sent.at(-1),base+1n);
  p.reconcile(hint,walkGrant,5n);
  assert(!p.observeAuthority(session,{...home,epoch:5n}));
  p.send(session);
  assert.equal(sent.at(-1),base+3n);
  assert.equal(p.applied,base);
  assert.deepEqual(p.pending,commands.slice(0,48));
});

test('late regional feedback cannot replace a binding or influence pacing',()=>{
  const p=predictor({admittedPrefix:true,pace:true});
  commands.slice(0,48).forEach(command=>p.step(command));
  const walkGrant=Symbol(),session={walkGrant};
  const home={walkGrant,actor:entity,epoch:5n,home:true};
  assert(p.observeAuthority(session,home));
  p.reconcile({...spawn,admittedThrough:base+8n},walkGrant,5n);
  assert.equal(p.pacer.depth,8);
  p.reconcile({...spawn,admittedThrough:base+16n},Symbol(),5n);
  assert.equal(p.admissionGrant,walkGrant);
  assert.equal(p.pacer.depth,8);
  assert(p.observeAuthority(session,{...home,home:false,epoch:6n}));
  assert.equal(p.pacer.depth,0);
  p.reconcile({...spawn,applied:base+2n,admittedThrough:base+16n},walkGrant,5n);
  assert.equal(p.pacer.depth,0);
  assert.equal(p.admittedThrough,undefined);
  assert.equal(p.applied,base+2n);
  assert.deepEqual(p.pending,commands.slice(2,48));
});

test('companion leave supersedes missing revocations until a newer entry',()=>{
  const p=predictor({admittedPrefix:true});
  commands.slice(0,48).forEach(command=>p.step(command));
  const sent=[];
  const walkGrant=Symbol(),session={walkGrant,sendWalk(actor,first){sent.push(first)}};
  const binding={walkGrant,actor:entity,home:true};
  const hint={...spawn,admittedThrough:base+2n};
  assert(p.observeAuthority(session,{...binding,epoch:3n,enter:true}));
  p.reconcile(hint,walkGrant,3n);
  assert(!p.removeAuthority(session,{...binding,actor:entity+1n}));
  assert(p.removeAuthority(session,binding));
  assert(!p.observeAuthority(session,{...binding,epoch:5n}));
  assert(!p.observeAuthority(session,{...binding,epoch:3n,enter:true}));
  p.reconcile(hint,walkGrant,3n);
  p.send(session);
  assert(p.observeAuthority(session,{...binding,epoch:5n,enter:true}));
  p.reconcile(hint,walkGrant,5n);
  p.send(session);
  assert.deepEqual(sent,[base+1n,base+3n]);
  assert.equal(p.pending.length,48);
});

test('same regional epoch resumes only from a newer matching scope snapshot',()=>{
  const walkGrant=Symbol(),session={walkGrant};
  const scope=Object.freeze({entity:400n,snapshotTick:10n});
  const first={actor:entity,walkGrant,epoch:3n,home:true,enter:true,scope,firstTick:8n};
  for(const outOfScope of [false,true]) {
    const p=predictor({admittedPrefix:true});
    commands.slice(0,48).forEach(command=>p.step(command));
    const hint={...spawn,admittedThrough:base+2n};
    assert(p.observeAuthority(session,first));
    p.reconcile(hint,walkGrant,3n,scope);
    assert.equal(p.admittedThrough,base+2n);
    assert(p.removeAuthority(session,{...first,outOfScope}));
    const newer=Object.freeze({entity:400n,snapshotTick:12n});
    const back={...first,scope:newer};
    for(const invalid of [first,{...back,firstTick:9n},{...back,home:false},
        {...back,scope:{...newer,entity:401n}},{...back,enter:false}]) {
      assert(!p.observeAuthority(session,invalid));
    }
    assert.equal(p.observeAuthority(session,back),outOfScope);
    assert.equal(p.admittedThrough,undefined);
    assert(!p.removeAuthority(session,first));
    assert(!p.observeAuthority(session,{...first,enter:false,epoch:4n,firstTick:13n}));
    p.reconcile(hint,walkGrant,3n,scope);
    assert.equal(p.admittedThrough,undefined);
    p.reconcile(hint,walkGrant,3n,newer);
    assert.equal(p.admittedThrough,outOfScope?base+2n:undefined);
    assert.equal(p.pending.length,48);
  }
});

test('private samples cannot acknowledge, move or replay a public pose',()=>{
  const walkGrant=Symbol(),session={walkGrant};
  const scope=Object.freeze({entity:400n,snapshotTick:10n});
  const p=predictor({admittedPrefix:true});
  for(const command of commands.slice(0,12)) p.step(command);
  const binding={actor:entity,walkGrant,scope,epoch:3n};
  assert(p.observeAuthority(session,{...binding,home:true,enter:true,firstTick:8n}));
  const row={...binding,tick:11n,applied:base,tail:base+2n};
  const retained=p.pending.slice(), position=p.position, pose=p.lastPose;
  for(const invalid of [{tick:10n},{epoch:4n},{actor:400n},{walkGrant:Symbol()},
      {scope:{...scope}},{applied:base+1n},{tail:base},{tail:base+13n}]) {
    assert(!p.acceptWalkSample(session,{...row,...invalid}));
    assert.equal(p.admittedThrough,undefined);
  }
  assert(p.acceptWalkSample(session,row));
  assert(!p.acceptWalkSample(session,{...row,tick:12n,tail:base+3n}));
  assert.equal(p.admittedThrough,base+2n);
  assert.equal(p.applied,base);
  assert.equal(p.position,position);
  assert.equal(p.lastPose,pose);
  assert.deepEqual(p.pending,retained);
});

test('replacement display preserves input numbering and physical replay through a full history',()=>{
  const bounded=predictor({handoffDisplay:{steps:8,through:base+22n}});
  const full=predictor();
  for(const [i,input] of commands.entries()) {
    bounded.step(input);
    full.step(input);
    assert.deepEqual(bounded.position,full.position);
    assert.deepEqual(packets(bounded),packets(full));
    if(i===7) assert.deepEqual(bounded.display(0),full.position);
  }
  assert(bounded.draining);
  const visible=bounded.display(0);
  assert.notDeepEqual(visible,full.position);
  for(const n of [2,2,3,18,22,48]) {
    const pose={...spawn,applied:base+BigInt(n),z:n/100};
    const before=bounded.display(0);
    bounded.reconcile(pose);
    full.reconcile(pose);
    assert.deepEqual(bounded.position,full.position);
    assert.deepEqual(packets(bounded),packets(full));
    assert.deepEqual(bounded.pending,full.pending);
    assert.equal(bounded.draining,full.draining);
    assert.equal(Boolean(bounded.handoff),n<22);
    const after=bounded.display(0);
    assert(Math.hypot(before.x-after.x,before.z-after.z)<1e-8);
    bounded.display(.2);
  }
  assert(!bounded.pending.length);
  assert(Math.abs(bounded.display(1).z-full.position.z)<1e-6);
});

test('replacement display uses a replayed position and ignores invalid acknowledgements',()=>{
  const p=predictor({handoffDisplay:{steps:2,through:base+6n}});
  const input={forward:0,right:1,heading:0,run:false};
  for(let i=0;i<6;i++) p.step(input);
  const before=p.display(0);
  assert(Math.abs(before.x-2*1.4/60)<1e-8);
  p.reconcile({...spawn,applied:base+7n});
  assert.deepEqual(p.display(0),before);
  p.reconcile({...spawn,applied:base+1n,x:.1});
  assert(Math.abs(p.display(0).x-before.x)<1e-8);
  assert(Math.abs(p.display(2).x-(.1+2*1.4/60))<1e-8);
  p.reconcile({...spawn,applied:base+5n,x:.2});
  assert(Math.abs(p.display(2).x-(.2+1.4/60))<1e-8);
  p.step(input);
  p.step(input);
  assert(Math.abs(p.display(0).x-(.2+2*1.4/60))<1e-8);
  p.reconcile({...spawn,applied:base+6n,x:.25});
  assert(Math.abs(p.display(2).x-p.position.x)<1e-8);
  p.step(input);
  assert(Math.abs(p.display(0).x-p.position.x)<1e-8);
});

test('replacement display rejects invalid windows',()=>{
  for(const steps of [-1,0,1.5,49,NaN]) {
    assert.throws(()=>predictor({handoffDisplay:{steps,through:base+22n}}),RangeError);
  }
  for(const through of [base,base-1n,base+49n,42]) {
    assert.throws(()=>predictor({handoffDisplay:{steps:8,through}}),RangeError);
  }
});

test('resumed display bounds the whole correction vector and keeps physical motion',()=>{
  const p=predictor({handoffDisplay:{steps:2,through:base+2n,maxCorrection:.18}});
  const still={right:0,forward:0,heading:0,run:false};
  p.step(still);
  p.step(still);
  p.reconcile({...spawn,applied:base+2n,x:.54,z:.72});
  assert.equal(p.handoff,undefined);
  assert.equal(p.display(0).x,0);
  assert.equal(p.display(0).z,0);
  p.step({...still,right:1});
  const first=p.display(.7);
  assert(Math.abs(first.x-.108-1.4/60)<1e-8);
  assert(Math.abs(first.z-.144)<1e-8);
  assert.equal(p.pending.length,1);
  assert.equal(packets(p)[0][0],base+3n);
  let previous=first;
  for(let i=0;i<42;i++) {
    const next=p.display(1/60);
    assert(Math.hypot(next.x-previous.x,next.z-previous.z)<=.18+1e-8);
    previous=next;
  }
  assert(Math.hypot(previous.x-p.position.x,previous.z-p.position.z)<.001);
  assert.equal(p.handoffCorrection,undefined);
  p.reconcile({...spawn,applied:base+3n,x:.1});
  assert(Math.abs(p.display(1).x-.1)<.00001);
});

test('handoff correction keeps the ordinary decay for small errors and the one metre reset',()=>{
  for(const x of [.05,1.1]) {
    const limited=predictor({handoffDisplay:{steps:2,through:base+1n,maxCorrection:.18}});
    const full=predictor();
    for(const p of [limited,full]) {
      p.step(commands[0]);
      p.reconcile({...spawn,x,applied:base+1n});
    }
    assert.equal(limited.handoffCorrection,undefined);
    assert.deepEqual(limited.display(1/60),full.display(1/60));
  }
  for(const maxCorrection of [0,-1,NaN,Infinity,1.1]) {
    assert.throws(()=>predictor({handoffDisplay:{steps:2,through:base+1n,maxCorrection}}),RangeError);
  }
});

test('resumed display converges across refresh rates and repeated gaps',()=>{
  for(const hz of [15,30,60,120]) {
    const p=predictor({handoffDisplay:{steps:20,through:base+22n,maxCorrection:.18}});
    for(let i=0;i<22;i++) p.step({right:0,forward:-1,heading:0,run:false});
    let last=p.display(0);
    p.reconcile({...spawn,applied:base+22n,z:-22*1.4/60});
    const error=()=>Math.abs(last.z-p.position.z);
    assert(Math.abs(error()-.98)<1e-8);
    for(let i=0;i<=hz;i++) {
      const dt=(i===0 || i===2) ? .7 : 1/hz;
      const expected=Math.min(.18,error()*(1-Math.exp(-12*dt)));
      const point=p.display(dt);
      assert(Math.abs(last.z-point.z-expected)<1e-8);
      last=point;
    }
    assert(error()<.001);
    assert.equal(p.handoffCorrection,undefined);
  }
});

test('display sweeps rebase the visual offset without changing prediction or consuming probes',()=>{
  const walker=predictor().walker;
  const origins=[];
  walker.sweepDisplay=(from,to)=>{
    origins.push({...from});
    return to.x>.1?{...to,x:.1}:to;
  };
  const handoffDisplay={steps:20,through:base+22n,maxCorrection:.18,sweep:true};
  assert.throws(()=>predictor({handoffDisplay}),TypeError);
  const p=new WalkPrediction(walker,entity,spawn,{handoffDisplay});
  for(let i=0;i<8;i++) p.step({forward:0,right:1,heading:0,run:false});
  assert.equal(p.display(0).x,.1);
  assert.equal(p.offset.x,0);
  assert.equal(p.display(1/60).x,.1);
  assert.deepEqual(origins.map(o=>o.x),[0,0]);
  assert(p.position.x>.18);
  assert.equal(p.pending.length,8);
  assert(Math.abs(p.position.x+p.offset.x-.1)<1e-8);
  p.display(1/60);
  assert.equal(origins.at(-1).x,.1);
  p.reconcile({...spawn,applied:base+8n,x:3});
  assert.equal(p.lastDisplay.x,3);
  assert.equal(p.offset.x,0);
});

function observed(applied=base) {
  const walker={
    reset(p){this.x=p.x;this.z=p.z;},
    move(dx,dz){this.x+=dx;this.z+=dz;return {x:this.x,y:0,z:this.z,grounded:true};},
    sweepDisplay(_,to){return to;}
  };
  return new WalkPrediction(walker,entity,{...spawn,applied},{initialRecovery:true});
}

test('ordinary first grant and matching acknowledgements never limit the displayed prefix',()=>{
  for(const initial of [0n,base]) {
    const p=observed(initial);
    for(const input of commands.slice(0,48)) {
      p.step(input);
      assert.deepEqual(p.display(1/60),p.position);
    }
    const last=p.position;
    p.reconcile({...last,applied:initial+48n});
    assert.equal(p.recovery,undefined);
    assert.equal(p.lastDisplay,undefined);
    assert.equal(p.handoffCorrection,undefined);
    assert.deepEqual(packets(p),[]);
  }
});

test('observed recovery handles a full opposite history and expires after settling',()=>{
  const p=observed();
  const stride=1.4/60;
  const input={forward:-1,right:0,heading:0,run:false};
  for(let i=0;i<48;i++) p.step(input);
  const before=p.display(1/60);
  for(const applied of [base-1n,base+49n]) p.reconcile({...spawn,applied,z:50});
  assert.equal(p.applied,base);
  assert.equal(p.recovery.start,base);
  p.reconcile({...spawn,applied:base+48n,z:-48*stride});
  assert(Math.abs(p.display(0).z-before.z)<1e-8);
  assert(Math.abs(p.display(.7).z-before.z+.18)<1e-8);
  p.step(input);
  const prior=p.display(0);
  p.reconcile({...spawn,applied:base+49n,z:-47*stride});
  assert(Math.abs(p.display(0).z-prior.z)<1e-8);
  for(let i=0;i<60;i++) p.display(1/60);
  assert.equal(p.recovery,undefined);
  assert.equal(p.lastDisplay,undefined);
  assert(Math.abs(p.display(0).z-p.position.z)<.001);
  for(let i=0;i<24;i++) p.step(input);
  p.reconcile({...spawn,applied:base+73n,z:-71*stride});
  assert.equal(p.display(0).z,p.position.z);
});

test('observed recovery preserves hard resets on relocation or a change of floor',()=>{
  for(const [count,z,y] of [[1,-1.1,0],[22,-.6,0],[24,-.56,.5],[48,-4,0]]) {
    const p=observed();
    for(let i=0;i<count;i++) p.step({forward:-1,right:0,heading:0,run:false});
    p.display(1/60);
    p.reconcile({...spawn,applied:base+BigInt(count),z,y});
    assert.equal(p.recovery,undefined);
    assert.equal(p.display(0).z,z);
    assert.equal(p.display(0).y,y);
  }
  assert.throws(()=>predictor({initialRecovery:true}),TypeError);
  assert.throws(()=>predictor({initialRecovery:true,handoffDisplay:{steps:2,through:base+2n}}),TypeError);
});

test('fresh discrepancies after the initial window cannot extend a large correction',()=>{
  const p=observed();
  const input={forward:-1,right:0,heading:0,run:false};
  for(let i=0;i<48;i++) p.step(input);
  p.display(1/60);
  p.reconcile({...spawn,applied:base+48n,z:-48*1.4/60});
  p.display(.7);
  p.step(input);
  const z=-49*1.4/60;
  p.reconcile({...spawn,applied:base+49n,z});
  assert.equal(p.recovery,undefined);
  assert.equal(p.display(0).z,z);
  assert.equal(p.lastDisplay,undefined);
});

test('only small equal-sequence refinements retain a large observed correction',()=>{
  const p=observed();
  for(let i=0;i<46;i++) p.step({forward:-1,right:0,heading:0,run:false});
  const shown=p.display(1/60);
  const target={...spawn,applied:base+46n,z:-46*1.4/60};
  p.reconcile(target);
  p.reconcile({...target,x:.001});
  assert(Math.abs(p.display(0).z-shown.z)<1e-8);
  assert.equal(p.position.x,.001);
  p.reconcile({...target,x:2});
  assert.equal(p.lastDisplay,undefined);
  assert.equal(p.recovery,undefined);
  assert.equal(p.display(0).x,2);
  assert.equal(p.display(0).z,target.z);
});

test('prompt acknowledgements can hit the correction limit across a delayed frame',()=>{
  const models=[undefined,.18].map(maxCorrection=>predictor({
    handoffDisplay:{steps:20,through:base+22n,maxCorrection}
  }));
  for(let n=2;n<=12;n+=2) {
    for(const p of models) {
      for(let j=0;j<2;j++) p.step({forward:-1,right:0,heading:0,run:false});
      assert.equal(p.pending.length,2);
      p.reconcile({...spawn,applied:base+BigInt(n),z:-n*1.4/60});
    }
  }
  const [ordinary,limited]=models;
  const before=limited.display(0).z;
  assert.equal(ordinary.display(0).z,before);
  assert(before-ordinary.display(.2).z>.5);
  assert(Math.abs(before-limited.display(.2).z-.18)<1e-8);
});

test('a late door clip corrects only the display after new movement or acknowledgement',()=>{
  for(const mode of ['movement','confirmed','relocated','retired']) {
    const p=observed();
    const input={forward:-1,right:0,heading:0,run:false};
    for(let i=0;i<48;i++) p.step(input);
    p.display(1/60);
    p.reconcile({...spawn,applied:base+48n,z:-1.12});
    if(mode==='retired') while(Math.abs(p.offset.z)>.17) p.display(.2);
    const safe=p.display(0);
    const offered={recovery:p.recovery,pose:p.lastPose,display:p.display(1)};
    assert(Math.abs(safe.z-offered.display.z)>.01);
    if(mode==='retired') assert.equal(p.recovery,undefined);
    else {
      p.step(input);
      if(mode!=='movement')
        p.reconcile({...spawn,applied:base+49n,z:mode==='relocated'?9:p.position.z});
    }
    const position={...p.position},pending=packets(p);
    p.clipDisplay(offered,safe);
    assert.deepEqual(p.position,position);
    assert.deepEqual(packets(p),pending);
    if(mode==='relocated') {
      assert.equal(p.recovery,undefined);
      assert.equal(p.display(0).z,9);
    } else {
      assert.equal(p.recovery,offered.recovery);
      assert.deepEqual(p.lastDisplay,safe);
      const movement=mode==='retired'?0:1.4/60;
      assert(Math.abs(p.display(0).z-safe.z-movement)<1e-8);
    }
  }
});

test('worker pacing changes the next deadline without changing the numbered offer',()=>{
  const ordinary=predictor(),paced=predictor({pace:true});
  for(const p of [ordinary,paced])for(const input of commands.slice(0,8))p.step(input);
  assert.equal(ordinary.pacer,undefined);
  assert.equal(paced.pacer.workerDelayMs(paced,commands[7]),0);
  for(const p of [ordinary,paced]){
    p.reconcile({...spawn,applied:base+2n,admittedThrough:base+6n});
    p.step(commands[8]);
  }
  assert.equal(paced.pacer.workerDelayMs(paced,commands[8]),1);
  assert.equal(paced.pacer.workerDelayMs(paced,commands[8]),0);
  assert.deepEqual(packets(paced),packets(ordinary));
  assert.deepEqual(paced.position,ordinary.position);
  for(const p of [ordinary,paced]){
    p.reconcile({...spawn,applied:base+3n});
    p.step(commands[9]);
  }
  assert.equal(paced.pacer.workerDelayMs(paced,commands[9]),0);
  assert.deepEqual(packets(paced),packets(ordinary));
});

test('mixed walking and running preserve speed, direction and replay after a partial acknowledgement',()=>{
  const p=predictor();
  const walk={forward:1,right:0,heading:0,run:false};
  const run={...walk,right:1,run:true};
  const inputs=[walk,run,run,walk];
  for(const input of inputs)p.step(input);
  const dx=2*4/60/Math.SQRT2;
  assert(Math.abs(p.position.x-dx)<1e-8);
  assert(Math.abs(p.position.z+dx+2*1.4/60)<1e-8);
  assert.deepEqual(packets(p),[[base+1n,inputs]]);
  p.reconcile({...spawn,applied:base+1n,x:.01,z:-1.4/60});
  assert(Math.abs(p.position.x-.01-dx)<1e-8);
  assert(Math.abs(p.position.z+dx+2*1.4/60)<1e-8);
  assert.deepEqual(packets(p),[[base+2n,inputs.slice(1)]]);
});
