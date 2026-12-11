// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {WalkPrediction} from './prediction.js';

const base=9007199254740997n, entity=873n;
const spawn={applied:base,x:0,y:0,z:0,grounded:true};
const commands=Array.from({length:49},(_,i)=>({forward:1,right:0,heading:i/48,run:false}));
function predictor(twoPackets) {
  const walker={reset(p){this.x=p.x;this.z=p.z},move(dx,dz){this.x+=dx;this.z+=dz;return {x:this.x,y:0,z:this.z,grounded:true}}};
  return new WalkPrediction(walker,entity,spawn,twoPackets===undefined?{}:{twoPackets});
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
    const p=predictor(twoPackets);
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
