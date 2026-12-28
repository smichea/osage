// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {FootstepCadence, WalkPrediction, stepTime} from './prediction.js';
import {walkThread} from './walk-thread.js';

import {materialOnsets} from './footstep-materials.mjs';

// The recorded 17th heel and sole straddle a 4,852-frame silent gap.
// A second, distinct heel after the material window must still count.
{
  const raw=Buffer.alloc(27000*4);
  for(const frame of [0,1952,6804,10158,25984]) raw.writeFloatLE(.5,frame*4);
  assert.deepEqual(materialOnsets(raw,468096),[
    {frame:468096,peak:.5,end:478254},
    {frame:494080,peak:.5,end:494080}
  ]);
  raw.writeFloatLE(NaN,4500*4);
  assert.throws(()=>materialOnsets(raw,468096));
}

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

// The worklet port is granted only to the matching worker session. A cached
// worker without direct audio can still move and never receives a transferred port.
const workers=[];
globalThis.Worker=class {
  constructor(){this.messages=[];workers.push(this);}
  postMessage(message,transfer=[]){this.messages.push(structuredClone(message,{transfer}));}
  terminate(){}
  emit(type,data){this.onmessage({data:{type,data}});}
};
const held=new AbortController(), thread=walkThread(held.signal);
const open=()=>thread.open('ws://example.invalid',{},{});
const welcome={independentComponents:[],suffixComponents:[]};
const first=open();
workers[0].emit('welcome',{welcome,footstepPort:true});
await first;
assert(thread.supportsFootsteps);
const pair=new MessageChannel();
thread.grant(8n);
thread.footsteps(2,()=>pair.port2);
const {data:binding}=workers[0].messages.at(-1);
assert.equal(binding.generation,2);
assert.equal(binding.actor,8n);
const struck=new Promise(resolve=>{pair.port1.onmessage=e=>resolve(e.data);});
binding.port.postMessage({generation:2,id:1});
assert.deepEqual(await struck,{generation:2,id:1});
binding.port.close();pair.port1.close();
thread.grant(undefined);
thread.footsteps(3,()=>assert.fail('no port on revocation'));
assert.equal(workers[0].messages.at(-1).data,undefined);
workers[0].emit('closed');
const second=open();
workers[1].emit('welcome',{welcome});
await second;
workers[0].emit('welcome',{welcome,footstepPort:true});
assert.equal(thread.supportsFootsteps,false);
thread.grant(10n);
thread.footsteps(4,()=>assert.fail('no port for an older worker'));
assert(!workers[1].messages.some(m=>m.type==='footstepPort'));
held.abort();
console.log('Grounded distance, stop/resume, physical speed, ACK replay, transfer to the granted worker and legacy fallback passed.');
