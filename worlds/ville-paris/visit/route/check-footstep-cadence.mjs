// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {FootstepCadence, WalkPrediction, stepTime} from './prediction.js';
import {walkThread} from './walk-thread.js';

const cadence=new FootstepCadence();
const origin={x:0,y:0,z:0,grounded:true};
function advance(metres,grounded=true,moving=true) {
  return cadence.advance(origin,{...origin,x:metres,grounded},moving);
}
for(let i=0;i<30;i++) assert.equal(advance(0.02),0);
for(let i=0;i<60;i++) {
  assert.equal(advance(0),0);               // Walking against a wall.
  assert.equal(advance(0.023,false),0);    // Horizontal travel while airborne.
  assert.equal(advance(0.023,true,false),0); // Solver drift without walking input.
}
for(let i=0;i<14;i++) assert.equal(advance(0.01),0);
assert.equal(advance(0.01),1); // Resume the partial step after standing still.
assert.ok(Math.abs(cadence.speed-0.6)<1e-10);
assert.equal(cadence.advance(origin,{...origin,y:1},true),0);
cadence.reset();
assert.equal(cadence.metres,0);
assert.equal(cadence.id,0);

// Use the production prediction and a simple grounded plane. Every reconciliation
// replays the pending steps, and the authoritative frame can also relocate the walker.
const plane={
  reset(p){this.p={...p,grounded:true};},
  move(dx,dz){return this.p={...this.p,x:this.p.x+dx,z:this.p.z+dz,grounded:true};},
};
const prediction=new WalkPrediction(plane,8n,{...origin,applied:0n});
const input={forward:1,right:0,heading:0};
const ids=[];
for(let i=0;i<140;i++) {
  const before=prediction.position;
  prediction.step(input);
  const id=cadence.advance(before,prediction.position,true);
  if(id) ids.push(id);
  if(i===60) {
    assert.equal(prediction.pending.length,48); // No sound during the full-window pause.
    prediction.reconcile({...origin,applied:48n,x:400});
  }
  prediction.display(1/120);
}
assert.deepEqual(ids,[1,2]);
assert.ok(Math.abs(cadence.metres-(96*1.4*stepTime-1.5))<1e-9);

// Exercise the real page-side worker bridge. An actor switch, new session or
// hide/mute epoch invalidates a notification that was already queued in the browser.
const workers=[];
globalThis.Worker=class {
  constructor(){workers.push(this);}
  postMessage(){}
  terminate(){}
  emit(type,data){this.onmessage({data:{type,data}});}
};
const held=new AbortController(),heard=[];
const thread=walkThread(held.signal,(id,speed)=>heard.push([id,speed]));
const open=()=>thread.open('ws://example.invalid',{},{}).catch(()=>{});
const first=open();
thread.grant(8n);
thread.footsteps(1);
const event={actor:8n,id:1,generation:1,speed:0.6};
workers[0].emit('footstep',event);
thread.footsteps(undefined);
workers[0].emit('footstep',{...event,id:2});
thread.footsteps(3);
thread.grant(9n);
workers[0].emit('footstep',{...event,generation:3});
workers[0].emit('footstep',{...event,actor:9n,generation:3});
workers[0].emit('closed');
await first;
const second=open();
thread.grant(9n);
thread.footsteps(4);
workers[0].emit('footstep',{...event,actor:9n,generation:4});
workers[1].emit('footstep',{...event,actor:9n,generation:3});
workers[1].emit('footstep',{...event,actor:9n,generation:4});
held.abort();
await second;
assert.deepEqual(heard,[[1,.6],[1,.6],[1,.6]]);
console.log('Grounded distance, stop/resume, physical speed, ACK replay, full queue and obsolete worker notifications passed.');
