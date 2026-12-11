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
