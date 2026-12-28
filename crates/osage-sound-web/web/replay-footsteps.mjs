// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Render a 60 Hz walk on the first whole quantum after each event.
// The worklet and direct ABI have separate instances and audio state.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';

const sha=data=>createHash('sha256').update(data).digest('hex');
const bytes=await readFile(process.argv[2]);
const module=await WebAssembly.compile(bytes);
const raw=await readFile(process.argv[3]);
const {hz,samples,footsteps:{strikes}}=JSON.parse(raw);
assert.equal(hz,60);
assert(Number.isSafeInteger(samples) && samples>0 && samples<=60000 && strikes.length);
globalThis.sampleRate=48000;
globalThis.currentFrame=0;
const quantum=128,perTick=sampleRate/hz;
let Processor;
const replies=[];
globalThis.AudioWorkletProcessor=class {
  port={postMessage:event=>replies.push(event)};
};
globalThis.registerProcessor=(name,processor)=>{
  assert.equal(name,'osage-footsteps');
  Processor=processor;
};
const worklet=new URL('./footsteps-worklet.js',import.meta.url);
await import(worklet);
const processor=new Processor({processorOptions:{module}});
assert.deepEqual(replies.shift(),{type:'ready'});
const reference=new WebAssembly.Instance(module,{}).exports;
assert.equal(reference.sound_block(),quantum);
reference.footsteps_reset();
const left=new Float32Array(quantum),right=new Float32Array(quantum);
const a=Buffer.from(left.buffer),b=Buffer.from(right.buffer);
const channels=[[left,right]];
const hash=createHash('sha256'),lags=[];
const windows=[];
let attack,remaining=0,peak=0,index=0;
// Drain the final sole even if the walk stops immediately after a heel.
while(currentFrame<samples*perTick+sampleRate/2) {
  const next=strikes[index];
  const due=next && currentFrame>=next.sample*perTick;
  if(due) {
    const {id,speed,material,sample}=next;
    assert.equal(id,index+1);
    assert(Number.isSafeInteger(sample) && sample>0 && sample<samples);
    assert(currentFrame-sample*perTick<quantum && Number.isFinite(speed) && speed>0);
    assert(['asphalt','paving'].includes(material));
    processor.port.onmessage({data:{type:'strike',generation:0,id,speed,material}});
    assert.equal(reference.footsteps_strike_material(id,speed,Number(material==='paving')),1);
  }
  assert.equal(processor.process([],channels),true);
  const pointer=reference.footsteps_render();
  assert(a.equals(b) && a.equals(Buffer.from(reference.memory.buffer,pointer,a.length)),
    'PCM mismatch at frame '+currentFrame);
  for(const sample of left) peak=Math.max(peak,Math.abs(sample));
  hash.update(a);
  assert.equal(replies.length,due?1:0);
  if(due) {
    const hit=replies.shift(),offset=left.findIndex(value=>value!==0);
    assert(offset>=0 && hit.firstNonzeroFrame===currentFrame+offset);
    assert(hit.id===next.id && hit.material===next.material && hit.frame===currentFrame);
    assert.equal(remaining,0,'overlapping attack windows');
    attack=createHash('sha256');
    remaining=sampleRate/10;
    lags.push(hit.firstNonzeroFrame-next.sample*perTick);
    index++;
  }
  if(remaining) {
    const n=Math.min(remaining,quantum);
    attack.update(a.subarray(0,n*4));
    remaining-=n;
    if(!remaining) windows.push(attack.digest('hex'));
  }
  globalThis.currentFrame+=quantum;
}
assert.equal(index,strikes.length);
assert.equal(windows.length,index);
assert(peak>0 && peak<=1 && left.every(sample=>sample===0));
lags.sort((a,b)=>a-b);
console.log(JSON.stringify({report_sha256:sha(raw),sound_sha256:sha(bytes),
  worklet_sha256:sha(await readFile(worklet)),mono_f32_sha256:hash.digest('hex'),
  windows,attacks:index,frames:currentFrame,peak,rate:sampleRate,
  p95_frames:lags[Math.ceil(.95*lags.length)-1],max_frames:lags.at(-1)}));
