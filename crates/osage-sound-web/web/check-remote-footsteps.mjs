// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
// Exercise the production facade and both actual processors; only the stereo sinks
// and clock are mocked. The timeline can be replayed independently by the native ABI.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createRemoteFootstepAudio,createFootstepAudio} from './footsteps.js';

const [filename, output] = process.argv.slice(2);
const wasm = await readFile(filename);
globalThis.fetch = async () => new Response(wasm,{headers:{'content-type':'application/wasm'}});
globalThis.sampleRate = 48000;
globalThis.currentFrame = 0;
const processors = new Map(), live = new Map();
globalThis.registerProcessor = (name, type) => processors.set(name,type);
globalThis.AudioWorkletProcessor = class {
  constructor() {this.port = {postMessage:data => queueMicrotask(() => this.deliver(data))};}
};
const contexts=[];
globalThis.AudioContext = class {
  constructor(options){contexts.push(options);}
  state='running';
  audioWorklet={addModule:async url => import(url)};
  resume(){return Promise.resolve();}
  close(){this.state='closed';return Promise.resolve();}
};
globalThis.AudioWorkletNode = class {
  constructor(_ctx,name,opts) {
    const p = new (processors.get(name))(opts);
    this.port = {postMessage:data=>p.port.onmessage({data}),close(){}};
    p.deliver = data => this.port.onmessage?.({data});
    live.set(name,p);
  }
  connect(){} disconnect(){}
};
const receipts=[], remote=createRemoteFootstepAudio({onStrike:e=>receipts.push(e)}), local=createFootstepAudio();
await remote.activate();
assert.deepEqual([...live.keys()],['osage-remote-footsteps']);
await local.activate();
assert.deepEqual(contexts,[
  {sampleRate:48000,latencyHint:128/48000},
  {sampleRate:48000,latencyHint:'interactive'},
]);

const energy=[0.25,0.04,0.0025], clear=[1,1,1], mute=[0,0,0];
const geometry=[-0.9,0,-2];
const ops=[];
function path(energy,relative,revision){
  assert(remote.remotePath({energy,relative,revision}));
  ops.push({block:currentFrame/128,path:[...energy,...relative]});
}
function strike(id,speed){
  assert(remote.remoteStrike(id,speed));assert(!remote.remoteStrike(id,speed));
  ops.push({block:currentFrame/128,strike:[id,speed]});
}
const frames=500*128, samples=new Float32Array(frames*2);
const dry = new WebAssembly.Instance(await WebAssembly.compile(wasm),{}).exports;
let dryPeak=0;
for(let b=0;b<500;b++) {
  if(b===0){path(clear,geometry,'0');strike(1,1.4);}
  if(b===8) path(energy,geometry,'1'); // during the heel
  if(b===35) path(energy,[0.9,0,-2],'1'); // move the listener without opening the leaf
  if(b===42){assert(local.strike(1,1.4,'paving'));assert(dry.footsteps_strike_material(1,1.4,1));}
  if(b===43) path(mute,geometry,'2');
  if(b===48) assert(!remote.remotePath({energy,relative:geometry,revision:'1'}));
  if(b===52) {remote.resetRemote();ops.push({block:b,reset:true});assert(!remote.remoteStrike(1,1.4));}
  if(b===74) {path(energy,geometry,'0');strike(1,1.4);}
  if(b===250) {path(clear,[0.9,0,-2],'1');strike(2,2.1);}
  const channels=()=>[new Float32Array(128),new Float32Array(128)];
  const leftRight=channels(), dryChannels=channels();
  live.get('osage-remote-footsteps').process([], [leftRight]);
  live.get('osage-footsteps').process([], [dryChannels]);
  const ptr=dry.footsteps_render();
  const ref=new Float32Array(dry.memory.buffer,ptr,128);
  assert.deepEqual(dryChannels[0],ref);assert.deepEqual(dryChannels[1],ref);
  for(let i=0;i<128;i++){
    samples[2*(currentFrame+i)]=leftRight[0][i];
    samples[2*(currentFrame+i)+1]=leftRight[1][i];
    dryPeak=Math.max(dryPeak,Math.abs(ref[i]));
  }
  if(b>=44 && b<74) assert(leftRight.every(ch=>ch.every(v=>v===0)));
  globalThis.currentFrame+=128;
  await Promise.resolve();
}
assert(dryPeak>.05);
assert.deepEqual(receipts.map(r=>[r.id,r.frame/128,r.revision]),[[1,0,'0'],[1,74,'0'],[2,250,'1']]);
const peak=(b,end,ch)=>samples.filter((_,i)=>i>=b*256&&i<end*256&&i%2===ch).reduce((m,x)=>Math.max(m,Math.abs(x)),0);
assert(peak(74,200,0)>peak(74,200,1)); assert(peak(250,450,0)<peak(250,450,1));
const first = samples.findIndex(x=>x!==0)>>1;
assert.equal(first,Math.round(Math.hypot(...geometry)/343*48000));
if(output){
  await writeFile(output,Buffer.from(samples.buffer));
  await writeFile(output+'.json',JSON.stringify({ops,blocks:500,receipts,first_frame:first,dry_peak:dryPeak}));
}
await remote.dispose(); await local.dispose();
console.log('500 quanta: dry local PCM exact in both channels; changed material, mute, moved listener, reset and stale revision checked.');
