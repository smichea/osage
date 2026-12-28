// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {SplitQueue,limitedDraws,recoveryFloor} from './walk-split-queue.mjs';

function run(priority,keepLoss) {
  const queue=new SplitQueue(priority,keepLoss);
  const receipts=[];
  for(const tick of [11,12])queue.offer(tick,2,part=>receipts.push([tick,part]));
  assert.throws(()=>queue.report());
  for(let at=27;at<=30;at++)queue.send(at,(_,receive)=>receive());
  return {receipts,stats:queue.report(),sent:queue.sent};
}

test('priority moves the loss to the walker without creating a transmission slot',()=>{
  const fifo=run(false),fast=run(true);
  assert.deepEqual(fifo.receipts,[[11,2],[12,1],[12,2]]);
  assert.deepEqual(fast.receipts,[[12,2],[11,1],[12,1]]);
  assert.deepEqual(fast.sent.map(s=>s.jitter),fifo.sent.map(s=>s.jitter));
  assert.equal(fast.stats.pose.bytes,1294);
  assert.equal(fast.stats.sibling.bytes,2766);
  assert.equal(fast.stats.pose.lost_bytes,647);
  assert.equal(fifo.stats.sibling.lost_bytes,1383);
});

test('holding loss on the original component isolates service order',()=>{
  const fast=run(true,true);
  assert.deepEqual(fast.receipts,[[11,2],[12,2],[12,1]]);
  assert.equal(fast.stats.sibling.lost_bytes,1383);
  assert.equal(fast.stats.pose.lost,0);
  assert.deepEqual(fast.sent.map(s=>s.wait),[5,4,7,6]);
});

test('draws cap travel from the last visible point and converge after a burst',()=>{
  const samples=[[0,[0,0,0]],[1,[.1,0,0]],[3,[.11,0,0]]];
  const result=limitedDraws(samples,1,4,1);
  assert.equal(result.over,1);
  assert.equal(result.peak,.1);
  assert.equal(result.limited[1][1][0],2*1.4/60);
  assert.equal(result.limited[2][1][0],4*1.4/60);
  assert.equal(result.limited.at(-1)[1][0],.11);
  assert.equal(samples[1][1][0],.1);
});

test('age limit releases the oldest sibling even with fresh poses waiting',()=>{
  for(const posePart of [1,2]) {
    const queue=new SplitQueue(true,false,8);
    for(let slot=0;slot<=24;slot++) {
      if(slot%2===0 && slot<=18)queue.offer(slot/2,posePart,()=>{});
      if(slot>=5)queue.send(slot,()=>{});
    }
    assert.deepEqual(queue.sent.slice(0,4).map(s=>[s.pose,s.tick,s.wait]),
      [[true,0,5],[true,1,4],[true,2,3],[false,0,8]]);
    assert.equal(queue.report().sibling.max_ms,8000/60);
    for(const pose of [true,false])
      assert.deepEqual(queue.sent.filter(s=>s.pose===pose).map(s=>s.tick),Array.from({length:10},(_,i)=>i));
  }
});

test('restoration slots move the first lost pose across publications',()=>{
  function lost(posePart,keepLoss,maxWait) {
    const queue=new SplitQueue(true,keepLoss,maxWait);
    for(let slot=150;slot<=176;slot++) {
      if(slot%2===0 && slot<=170)queue.offer(slot/2,posePart,()=>{});
      if(slot>=155)queue.send(slot,()=>{});
    }
    return queue.sent.find(s=>s.pose && s.lost).tick;
  }
  for(const part of [1,2]) {
    assert.equal(lost(part,false),79);
    assert.equal(lost(part,true),part===1?77:78);
    assert.equal(lost(part,false,8),78);
  }
});

test('loss sweep replaces just the early pose losses and preserves the other component',()=>{
  function slots(drop) {
    const queue=new SplitQueue(true,true,8,{begin:75,end:82,drop});
    for(let slot=150;slot<=184;slot++) {
      if(slot%2===0 && slot<=178)queue.offer(slot/2,1,()=>{});
      if(slot>=155)queue.send(slot,()=>{});
    }
    queue.report();
    return queue.sent;
  }
  const control=slots(null);
  assert.deepEqual(control.filter(s=>s.lost).map(s=>s.tick),[78,88]);
  for(let tick=75;tick<=82;tick++) {
    assert.deepEqual(slots(tick),control.map(s=>s.pose && s.tick===tick?{...s,lost:true}:s));
  }
  assert.throws(()=>slots(83));
  assert.throws(()=>new SplitQueue(true,false,8,{begin:75,end:82,drop:77}));
});

test('first eligible draw gets one correction allowance even at a receipt tie',()=>{
  const point=x=>[x,0,0];
  const draws=[0,1,2,3,4,5].map(at=>[at,point(at<3?0:.04)]);
  const region=[[0,point(0)],[1,point(.19)],[3,point(.21)],[5,point(9)]];
  const report=recoveryFloor(draws,region,1,2,4,5);
  assert.equal(report.first,2);
  assert.deepEqual(report.misses,{waiting:1,draining:2,resumed:1});
  assert.equal(report.floor_m,.19);
  assert.equal(report.unavoidable,3);
  assert.equal(recoveryFloor(draws,region,1,2.01,4,5).first,3);
  assert.throws(()=>recoveryFloor([[0,point(0)],[1,point(.19)]],region,1,1,2,3));
});

test('replacing a cumulative pose leaves its sibling and transmission budget intact',()=>{
  for(const part of [1,2]) {
    const queue=new SplitQueue(true,true,8,{begin:75,end:82,drop:75});
    const receipts=[];
    for(let slot=150;slot<=170;slot++) {
      if(slot%2===0 && slot<=164) {
        const tick=slot/2;
        queue.offer(tick,part,p=>receipts.push([tick,p]),true);
      }
      if(slot>=155)queue.send(slot,(_,receive)=>receive());
    }
    const report=queue.report();
    assert.deepEqual(report.replacement,{idle:2,ticks:[75,76],bytes:1294});
    assert.equal(report.pose.offered,8);
    assert.equal(report.pose.lost,0);
    assert.equal(report.sibling.offered,8);
    assert.equal(report.sibling.lost,1);
    assert.equal(queue.sent.length+report.replacement.idle,16);
    assert.deepEqual(receipts[0],[77,part]);
    assert.deepEqual(queue.sent.filter(s=>!s.pose).map(s=>s.tick),[75,76,77,78,79,80,81,82]);
    assert.throws(()=>queue.send(171,()=>{}));
  }
});

function repeatTrial(start,count,{moving=78,maxWait=8,repeat=true,align=false}={}) {
  const burst={begin:155,end:160,start,count};
  const queue=new SplitQueue(true,false,maxWait,{burst,repeat,align});
  const receipts=[];
  for(let at=150;at<=170;at++) {
    if(at%2===0 && at<=164) {
      const tick=at/2;
      queue.offer(tick,2,part=>receipts.push([tick,part]),true,tick===moving);
    }
    if(at>=155)queue.send(at,(_,receive)=>receive());
  }
  return {sent:queue.sent,receipts,report:queue.report()};
}

test('repeat choice is independent of slot loss and spends one superseded part',()=>{
  const schedule=r=>r.sent.map(s=>[s.tick,s.part,s.repeated,s.wait]);
  const clean=repeatTrial(155,0);
  assert.deepEqual(schedule(clean).slice(0,4),
    [[77,2,false,1],[78,2,false,0],[78,2,true,1],[75,1,false,8]]);
  for(const [start,count,arrivals] of [[155,0,2],[156,1,1],[157,1,1],[156,2,0]]) {
    const run=repeatTrial(start,count);
    assert.deepEqual(schedule(run),schedule(clean));
    assert.equal(run.receipts.filter(([tick,part])=>tick===78 && part===2).length,arrivals);
    assert.equal(run.report.replacement.idle,1);
    assert.equal(run.sent.length,15);
    assert.equal(run.report.sibling.offered,8);
    assert.equal(run.report.pose.offered,8);
    assert.equal(run.sent.reduce((n,s)=>n+s.bytes,0),8*(647+1383)-647);
  }
});

test('a newer pose, an urgent sibling or an empty replacement budget suppresses the copy',()=>{
  for(const options of [{moving:77},{maxWait:7},{moving:0},{repeat:false}]) {
    const run=repeatTrial(155,0,options);
    assert(!run.sent.some(s=>s.repeated));
    assert.equal(run.report.replacement.idle,2);
  }
  const queue=new SplitQueue(true,false,8,{repeat:true,burst:{begin:2,end:3,start:2,count:0}});
  queue.offer(1,1,()=>{},true,true);
  queue.send(2,()=>{});
  queue.send(3,()=>{});
  assert.equal(queue.report().sibling.offered,1);
  assert(!queue.sent.some(s=>s.repeated));
});

test('serving the sibling before the next refresh restores the original slots',()=>{
  const base=repeatTrial(156,1,{repeat:false});
  const aligned=repeatTrial(156,1,{align:true});
  assert.deepEqual(aligned.report.replacement,{idle:2,ticks:[75,76,79],bytes:1941});
  assert.equal(aligned.sent[2].repeated,true);
  assert.deepEqual(aligned.sent[3],{...base.sent[2],wait:8,jitter:base.sent[3].jitter});
  assert.deepEqual(aligned.sent.slice(4),base.sent.slice(4));
  assert.deepEqual(aligned.receipts[1],[78,2]);
});
