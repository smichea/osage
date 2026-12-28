// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {walkThread} from './walk-thread.js';

test('only the frame reader advances an observed Worker correction',async t=>{
  const workers=[];
  const original=globalThis.Worker;
  globalThis.Worker=class {
    constructor(){this.reads=0;workers.push(this);}
    postMessage({type,data}){if(type==='poseRead'){this.reads++;this.clipped=data;}}
    terminate(){}
    emit(type,data){this.onmessage({data:{type,data}});}
  };
  const scope=new AbortController();
  t.after(()=>{scope.abort();globalThis.Worker=original;});
  const thread=walkThread(scope.signal);
  async function connect(){
    const joining=thread.open('ws://example.invalid',{},{});
    const worker=workers.at(-1);
    worker.emit('welcome',{welcome:{independentComponents:[],suffixComponents:[]}});
    await joining;
    return worker;
  }
  const first=await connect();
  thread.grant(1n);
  const pose={actor:1n,display:{x:1},travelled:7};
  first.emit('pose',pose);
  first.emit('pose',{...pose,swept:false});
  assert.equal(first.reads,2);
  first.emit('pose',{...pose,swept:true});
  assert.equal(thread.latest.travelled,7);
  assert.equal(first.reads,2);
  assert.deepEqual(thread.readDisplay(),pose.display);
  assert.deepEqual(thread.readDisplay(),pose.display);
  assert.equal(first.reads,3);
  first.emit('pose',{...pose,swept:true});
  thread.grant(undefined);
  assert.equal(first.reads,4);
  assert.equal(thread.readDisplay(),undefined);
  thread.grant(2n);
  first.emit('pose',{...pose,swept:true});
  assert.equal(first.reads,5);
  assert.equal(thread.readDisplay(),undefined);
  first.emit('pose',{...pose,actor:2n,swept:true});
  first.emit('closed');
  const second=await connect();
  thread.grant(2n);
  first.emit('pose',{...pose,actor:2n,swept:true});
  assert.equal(thread.readDisplay(),undefined);
  assert.equal(second.reads,0);
  const from={x:.325},safe={x:.324};
  second.emit('pose',{...pose,actor:2n,swept:true});
  assert.equal(thread.readDisplay(from,(a,b)=>{
    assert.equal(a,from);
    assert.equal(b,pose.display);
    return safe;
  }),safe);
  assert.equal(second.clipped,safe);
  assert.equal(thread.readDisplay(from,()=>assert.fail('duplicate sweep')),safe);
  assert.equal(second.reads,1);
  second.emit('pose',{...pose,actor:2n,swept:true});
  assert.equal(thread.readDisplay(from,(_,to)=>to),pose.display);
  assert.equal(second.reads,2);
  assert.equal(second.clipped,undefined);
});
