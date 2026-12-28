// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {WalkPrediction} from './prediction.js';

const input={forward:1,right:0,heading:0};
const origin={x:0,y:0,z:0,applied:0n};
function fixture({followPassy=true,support='collider/passy-avenue',clearance=.008,...options}={}){
  const walker={
    followPassy,
    reset(p){this.p=p;},
    move(dx,dz){
      const {x,z}=this.p;
      return this.p={x:x+dx,y:.008,z:z+dz,support,grounded:true,clearance};
    },
    sweepDisplay(_,p){return p;}
  };
  return new WalkPrediction(walker,1n,origin,options);
}
function acknowledge(p,applied,y=0){
  p.reconcile({...origin,z:p.position.z,applied,y});
}

test('repeated full acknowledgements retain one clearance across display rates',()=>{
  for(const hz of [30,60,120]){
    const p=fixture();
    for(let i=1;i<=120;i++){
      p.step(input);
      if(i%2===0)acknowledge(p,BigInt(i));
      assert.equal(p.display(0).y,.008);
      if(hz===30 && i%2)continue;
      for(let j=0;j<Math.ceil(hz/60);j++)assert.ok(p.display(1/hz).y<=.008);
    }
    const before=p.display(0).y;
    p.step({...input,forward:0});
    assert.equal(p.display(0).y,before);
    assert.ok(Math.abs(p.display(.1).y-before*Math.exp(-1.2))<1e-12);
    p.step(input);
    assert.equal(p.display(0).y,.008);
  }
});

test('same-sequence refinement keeps its own offset and a teleport clears it',()=>{
  const p=fixture();
  p.step(input);
  acknowledge(p,1n);
  acknowledge(p,1n,.001);
  p.step(input);
  assert.ok(Math.abs(p.display(0).y-.007)<1e-12);
  acknowledge(p,2n,2);
  assert.equal(p.display(0).y,2);
  p.step(input);
  assert.equal(p.display(0).y,.008);
});

test('legacy, unrelated, swept and handoff paths retain ordinary smoothing',()=>{
  for(const options of [{followPassy:false},{support:'collider/cygnes'},{initialRecovery:true},
                         {support:'collider/road',clearance:.031},{support:'collider/road',clearance:NaN},
                         {handoffDisplay:{steps:1,through:1n}},{handoffDisplay:{steps:1,through:4n}}]){
    const p=fixture(options);
    p.step(input);
    acknowledge(p,1n);
    p.step(input);
    assert.equal(p.display(0).y,.016);
  }
});

test('only accumulated road clearance retires on the next sweep',()=>{
  for(const clearance of [-.012725,.012725]){
    for(const options of [{},{followPassy:false},{clearance:NaN},{clearance:.031}]){
      const p=fixture({support:'collider/road',clearance,...options});
      p.step(input);
      acknowledge(p,1n,.008-clearance);
      p.step(input);
      assert.ok(Math.abs(p.display(0).y-(.008+clearance))<1e-12);
      acknowledge(p,2n,.008-clearance);
      assert.ok(Math.abs(p.display(0).y-(.008+clearance))<1e-12);
      p.display(1/60);
      p.step(input);
      const retained=Object.keys(options).length?2*clearance:Math.sign(clearance)*.02;
      const expected=.008+retained*Math.exp(-12/60);
      assert.ok(Math.abs(p.display(0).y-expected)<1e-12);
      p.step(input);
      assert.ok(Math.abs(p.display(0).y-expected)<1e-12);
    }
  }
});
