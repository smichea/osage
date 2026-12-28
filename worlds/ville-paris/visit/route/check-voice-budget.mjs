// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Same facades, processors and Wasm as S6. Only the audio clock,
// port delivery and output device are replaced.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createFootstepAudio,createRemoteFootstepAudio} from '../../../../crates/osage-sound-web/web/footsteps.js';

const wasm=await readFile(process.argv[2]);
const processors=new Map(),nodes=new Set();
globalThis.fetch=async()=>new Response(wasm,{headers:{'Content-Type':'application/wasm'}});
globalThis.sampleRate=48000;
globalThis.currentFrame=globalThis.currentTime=0;
globalThis.registerProcessor=(name,processor)=>processors.set(name,processor);
globalThis.AudioWorkletProcessor=class {
  port={postMessage:data=>queueMicrotask(()=>this.reply(data))};
};
globalThis.AudioContext=class {
  state='running';
  get currentTime(){return currentTime;}
  audioWorklet={addModule:url=>import(url)};
  async resume(){}
  async close(){this.state='closed';}
};
globalThis.AudioWorkletNode=class {
  constructor(context,name,options){
    const processor=this.processor=new (processors.get(name))(options);
    this.port={postMessage:data=>processor.port.onmessage({data:structuredClone(data)}),close(){}};
    this.carStarts=0;
    processor.reply=data=>{
      if(data.type==='car-start') this.carStarts++;
      this.port.onmessage?.({data});
    };
    this.channels=[new Float32Array(128),new Float32Array(128)];
  }
  connect(){nodes.add(this);}
  disconnect(){nodes.delete(this);}
};
async function draw(silent=false){
  const start=performance.now();
  for(const node of nodes) assert(node.processor.process([], [node.channels]));
  const elapsed=performance.now()-start;
  for(const node of nodes){
    for(const channel of node.channels){
      assert(channel.every(x=>Number.isFinite(x) && Math.abs(x)<=1));
      if(silent) assert(channel.every(x=>x===0));
      else if(channel.some(x=>x!==0)) node.audible=true;
    }
  }
  globalThis.currentFrame+=128;
  globalThis.currentTime=currentFrame/sampleRate;
  await Promise.resolve();
  return elapsed;
}
const path={energy:[1,1,1],relative:[0,0,-.343],revision:'0'};
const impact={name:'steel',tick:1n,strength:.3,offset:0,material:[190,.7,1,.3,.08,0],...path};
async function trial(restricted,lanes=0,handoff){
  const before=handoff?{energy:[.8,.7,.1],relative:[-6.86,0,0]}:path;
  const after=handoff?{energy:[1,1,1],relative:[3.43,0,0]}:path;
  const road=lanes>0;
  const starts=[[],[],[]];
  const options=i=>({onStrike:event=>starts[i].push(event.type)});
  const local=createFootstepAudio(options(0));
  const remote=[lanes===2?'convoy':road?'road':'nearby','fixed'].map((banks,i)=>createRemoteFootstepAudio({
    ...options(i+1),banks:restricted?banks:undefined
  }));
  const graphs=[local,...remote];
  await Promise.all(graphs.map(g=>g.activate()));
  assert.equal(nodes.size,3);
  for(let pass=0;pass<2;pass++){
    for(const result of starts) result.length=0;
    for(const node of nodes) {node.audible=false;node.carStarts=0;}
    for(const [i,g] of remote.entries()) assert.equal(g.remotePath(path),!restricted || i===1);
    const motor={id:4n,tick:30n,speed:15,accel:0,power:8000,wet:true,received:performance.now()};
    assert.equal(remote[0].car(motor,path),road);
    assert.equal(remote[1].car(motor,path),false);
    assert.equal(remote[0].car({...motor,id:5n},before,1),lanes===2);
    for(const lane of [-1,.5,lanes])assert.equal(remote[0].car(motor,path,lane),false);
    await draw(!road);
    if(road) assert([...nodes].find(n=>n.processor.road).audible);
    for(let id=1;id<=9;id++){
      // All three banks overlap. The two fixed queues can hold a ninth
      // request, while the actual voice starts must stop at eight.
      assert(local.strike(id));
      for(const [i,g] of remote.entries()){
        const nearby=!restricted || i===0, fixed=!restricted || i===1;
        assert.equal(g.groundStep(2*id,1.4,[0,0,0],path),nearby && id<=8-lanes);
        assert.equal(g.impact({...impact,id:String(id)}),nearby);
        assert.equal(g.remoteStrike(2*id+1,1.4),fixed);
      }
      await draw();
    }
    for(const node of nodes) assert(node.audible);
    const counts=starts.map(events=>events.length);
    assert.deepEqual(counts,restricted?[8,16-lanes,8]:[8,24,24]);
    for(const [i,events] of starts.entries()){
      for(const type of new Set(events)) assert.equal(events.filter(e=>e===type).length,type==='ground-result'?8-lanes:8);
      assert.equal(new Set(events).size,Math.ceil(counts[i]/8));
    }
    // Time render calls and the initial control update separately. Keep the ninth requests queued
    // through the interval to detect a slot released too early.
    const ms=[];
    let controlMs;
    for(let i=0;i<32;i++) {
      if(i%10===0){
        const start=performance.now();
        for(let lane=0;lane<lanes;lane++){
          const id=handoff && lane===1?6n:4n+BigInt(lane);
          const retire=handoff==='drain' && lane===1 && i===0?5n:undefined;
          assert(remote[0].car({...motor,id,tick:31n+BigInt(i),received:performance.now()},lane?after:path,lane,retire));
        }
        if(i===0 && handoff)controlMs=performance.now()-start;
      }
      ms.push(await draw());
    }
    const startsTotal=[...nodes].reduce((sum,n)=>sum+n.carStarts,0);
    assert.equal(startsTotal,lanes+Number(Boolean(handoff)));
    const cars=road?[...nodes].find(n=>n.processor.road).processor.motors.filter(Boolean).length:0;
    assert.equal(cars,lanes);
    assert.deepEqual(starts.map(events=>events.length),counts);
    const transitionMaxMs=handoff?Math.max(ms[0]+controlMs,...ms.slice(1,5)):undefined;
    ms.sort((a,b)=>a-b);
    console.log(JSON.stringify({restricted,road,pass,counts,cars,handoff,controlMs,transitionMaxMs,voices:counts.reduce((a,b)=>a+b)+cars,
      p95Ms:ms[Math.ceil(ms.length*.95)-1],maxMs:ms.at(-1)}));
    local.reset();
    for(const g of remote) g.resetRemote();
    await draw(true);
  }
  await Promise.all(graphs.map(g=>g.dispose()));
  assert.equal(nodes.size,0);
}
assert.throws(()=>createRemoteFootstepAudio({banks:'unknown'}),RangeError);
await trial(false);
await trial(true);
await trial(true,1);
await trial(true,2);
await trial(true,2,'cut');
await trial(true,2,'drain');
