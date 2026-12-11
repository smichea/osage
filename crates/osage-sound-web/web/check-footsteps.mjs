// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
// The production worklet, executed at the render quantum with the actual Wasm and no audio device.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const module = await WebAssembly.compile(await readFile(process.argv[2]));
globalThis.sampleRate = 48000;
globalThis.currentFrame = 0;
const replies = [];
globalThis.AudioWorkletProcessor = class {
  port = {postMessage: message => replies.push(message)};
};
let Processor;
globalThis.registerProcessor = (name, type) => {assert.equal(name,'osage-footsteps');Processor=type;};
await import('./footsteps-worklet.js');
const processor = new Processor({processorOptions:{module}});
assert.deepEqual(replies.shift(), {type:'ready'});
const send = data => processor.port.onmessage({data});
const strike = (id,generation=0,speed=1.4) => send({type:'strike',generation,id,speed});
const reset = generation => send({type:'reset',generation});
function block() {
  const left=new Float32Array(128), right=new Float32Array(128);
  assert.equal(processor.process([],[[left,right]]),true);
  assert.deepEqual(left,right);
  assert(left.every(Number.isFinite));
  globalThis.currentFrame+=128;
  return left;
}
const silence = new Float32Array(128);
assert.deepEqual(block(),silence);
strike(1);strike(1);strike(2);strike(3);
const first = block();
assert.equal(replies[0].id,1);
assert.equal(replies[0].firstNonzeroFrame,128+first.findIndex(x=>x!==0));
assert.equal(replies.length,1);
block();
assert.deepEqual(replies.map(row=>row.id),[1,2]);
reset(1);strike(9,0);reset(0);
for(let i=0;i<6;i++) assert.deepEqual(block(),silence); // old queued 3 and previous sole are gone.
strike(1,1,1e-90);strike(1,1,Infinity);strike(1,1,1e300);
assert.deepEqual(block(),silence);
strike(1,1);
assert.deepEqual(block(),first);
assert.deepEqual(replies.map(({generation,id})=>[generation,id]),[[0,1],[0,2],[1,1]]);
for(let i=0;i<64;i++) strike(i+2,1);
for(let i=0;i<2000;i++) block();
assert.deepEqual(replies.filter(e=>e.generation===1).map(e=>e.id),Array.from({length:33},(_,i)=>i+1));
assert.deepEqual(block(),silence);
console.log('Worklet: isolated stereo PCM, duplicate/stale/invalid strikes, reset, queued strikes and silence passed.');
