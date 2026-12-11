// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
// Exercise the real JS adapter, real MessagePort transfers and Wasm. Only the audio device
// and its render clock are stand-ins. The main thread cannot forward messages while blocked.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {createFootstepAudio} from './footsteps.js';

async function until(test) {
  const end=performance.now()+4000;
  while(!test()) {
    assert(performance.now()<end,'timed out waiting for a worklet receipt');
    await new Promise(r=>setTimeout(r,2));
  }
}

if (isMainThread) {
  const bytes=await readFile(process.argv[2]);
  globalThis.fetch=()=>Promise.resolve(new Response(bytes,{headers:{'Content-Type':'application/wasm'}}));
  const completion=new Int32Array(new SharedArrayBuffer(4));
  const workers=[];
  const spawn=(options)=>{
    const w=new Worker(new URL(import.meta.url),options);workers.push(w);return w;
  };
  globalThis.AudioContext=class {
    state='running';
    destination={};
    audioWorklet={addModule:async()=>{}};
    async resume() {}
    async close() {this.state='closed';}
  };
  globalThis.AudioWorkletNode=class {
    constructor(_ctx,name,{processorOptions:{module}}) {
      assert.equal(name,'osage-footsteps');
      const channel=new MessageChannel();
      this.port=channel.port1;
      spawn({workerData:{role:'consumer',module,port:channel.port2},transferList:[channel.port2]});
    }
    connect() {}
    disconnect() {}
  };
  const receipts=[];
  const audio=createFootstepAudio({onStrike:r=>receipts.push(r)});
  try {
    assert.equal(audio.workerPort(27),undefined);
    await audio.activate();
    audio.reset();
    const port=audio.workerPort(27);
    assert(port);
    assert.equal(audio.workerPort(27),undefined);
    assert.equal(audio.strike(1),false);
    const producer=spawn({workerData:{role:'producer',port,completion},transferList:[port]});
    const started=await once(producer,'message');
    assert.deepEqual(started,['ready']);
    const ended=once(producer,'message');
    producer.postMessage('go');
    const blocked=Atomics.wait(completion,0,0,4000);
    assert.notEqual(blocked,'timed-out','worker PCM ACKs must arrive while the main thread remains blocked');
    assert.equal(Atomics.load(completion,0),8);
    assert.equal(receipts.length,0,'the blocked main thread has not serviced a single receipt');
    assert.deepEqual((await ended)[0],[1,2,3,4,5,6,7,8]);
    await until(()=>receipts.length>=8);
    const first=receipts.splice(0);
    assert(first.every((r,i)=>r.source==='worker' && r.workerGeneration===27 && r.id===i+1 &&
      r.material===(r.id%2 ? 'asphalt' : 'paving') &&
      Number.isFinite(r.atUnixMs) && r.receivedFrame<=r.frame && r.firstNonzeroFrame>=r.frame));
    // Revoke the transferred channel, start another one with a different token and the same IDs.
    audio.reset();
    const next=audio.workerPort(28);
    producer.postMessage('stale');
    next.postMessage({generation:27,id:100,speed:1.4});
    const replay={generation:28,id:1,speed:1.4,atUnixMs:Date.now()};
    next.postMessage(replay);next.postMessage(replay);
    const [ack]=await once(next,'message');
    assert.deepEqual(ack,{type:'rendered',generation:28,id:1});
    await until(()=>receipts.length>=1);
    assert.deepEqual(receipts.map(r=>[r.workerGeneration,r.id]),[[28,1]]);
    audio.reset();
    assert(audio.strike(1,1.4,'paving'));
    await until(()=>receipts.at(-1)?.source==='page');
    assert.equal(receipts.at(-1).source,'page');
    assert.equal(receipts.at(-1).id,1);
    assert.equal(receipts.at(-1).material,'paving');
    assert.equal(audio.workerPort(99),undefined,'a page generation already producing steps cannot be rebound');
    next.close();
    console.log('Eight PCM acknowledgements reached the producer with the main thread blocked; reset, stale ports, duplicate IDs and return to page passed.');
  } finally {
    await audio.dispose();
    await Promise.all(workers.map(w=>w.terminate()));
  }
} else if (workerData.role==='consumer') {
  globalThis.sampleRate=48000;
  globalThis.currentFrame=0;
  globalThis.AudioWorkletProcessor=class {port=workerData.port;};
  let Processor;
  globalThis.registerProcessor=(_name,type)=>{Processor=type;};
  await import('./footsteps-worklet.js');
  const processor=new Processor({processorOptions:{module:workerData.module}});
  const stereo=[[new Float32Array(128),new Float32Array(128)]];
  setInterval(()=>{processor.process([],stereo);globalThis.currentFrame+=128;},3);
} else {
  const {port,completion}=workerData;
  const ids=[];
  port.onmessage=({data})=>{
    assert.equal(data.type,'rendered');
    assert.equal(data.generation,27);
    ids.push(data.id);
    if(ids.length===8){
      Atomics.store(completion,0,8);Atomics.notify(completion,0);
      parentPort.postMessage(ids);
    }
  };
  parentPort.on('message',command=>{
    if(command==='stale'){port.postMessage({generation:27,id:9,speed:1.4});return;}
    let id=0;
    const timer=setInterval(()=>{
      id++;
      port.postMessage({generation:27,id,speed:1.4,material:id%2 ? undefined : 'paving',atUnixMs:performance.timeOrigin+performance.now()});
      if(id===8) clearInterval(timer);
    },18);
  });
  parentPort.postMessage('ready');
}
