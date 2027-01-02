// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {surfacePreview, samplePreview} from './surface-preview.mjs';
import {surfaceStream} from './surface-stream.mjs';

const map=size=>new T.DataTexture(new Uint8Array(2*size*size),size,size,T.RGFormat);
const ids=textures=>textures.map(texture=>texture.uuid);
const stone=Object.freeze({version:1,room:127,material:'limestone'});
const oak=Object.freeze({...stone,material:'oak'});
const enamel=Object.freeze({...stone,material:'enamel'});

function setup(t,observe=()=>{},options={}) {
  const sent=[],errors=[];
  const pool=surfaceStream({
    capabilities:{getMaxAnisotropy:()=>1},
    initTexture(texture){sent.push(texture);observe(texture,pool,sent.length);},
  },{onError:error=>errors.push(error.message),...options});
  t.after(()=>pool.dispose());
  return {pool,sent,errors};
}

const previewPool=(t,maxBytes)=>setup(t,undefined,{maxBytes,packed:true});

function fakeWorker(t) {
  const prior=Object.getOwnPropertyDescriptor(globalThis,'Worker');
  t.after(()=>{
    if(prior)Object.defineProperty(globalThis,'Worker',prior);
    else delete globalThis.Worker;
  });
  let worker;
  globalThis.Worker=class{
    constructor(){worker=this}
    postMessage(){}
    terminate(){}
  };
  return data=>worker.onmessage({data});
}

function allowance(limit) {
  const offered=[],charged=[];
  let remaining=limit;
  return {
    offered,charged,
    get remaining(){return remaining;},
    admitFixed(bytes) {
      offered.push(bytes);
      if(bytes>remaining)return false;
      remaining-=bytes;
      charged.push(bytes);
      return true;
    },
  };
}

function assertAllowance(frame,offered,charged,remaining) {
  assert.deepEqual(frame.offered,offered);
  assert.deepEqual(frame.charged,charged);
  assert.equal(frame.remaining,remaining);
}

function assertUsage(pool,textureBytes,levelBytes) {
  assert.deepEqual(pool.usage,{textureBytes,levelBytes});
}

function fallback(slot) {
  assert.equal(slot.sampler.value,null);
  assert.equal(slot.scale.value,0);
  assert(slot.mean.toArray().every(v=>Number.isFinite(v) && v>=0 && v<=1));
  assert(Number.isFinite(slot.roughness));
  assert(slot.roughness>=0 && slot.roughness<=255);
  return [...slot.mean.toArray(),slot.roughness,...slot.region.toArray()];
}

test('reentry from admission charges and submits once',t=>{
  const {pool,sent,errors}=setup(t);
  const handle=pool.pin(map(2)),inner=[];
  let charges=0;
  const admitFixed=()=>{
    if(++charges===1)inner.push(pool.advance({admitFixed}),pool.advance({maxGrowthSize:3}));
    return true;
  };
  assert(pool.advance({admitFixed}));
  assert.deepEqual(inner,[false,false]);
  assert.equal(charges,1);
  assert.deepEqual(sent,[handle.current]);
  assert.deepEqual(errors,[]);
});

test('reentry from an upload observer is a no-op',t=>{
  const inner=[];
  const {pool,sent}=setup(t,(texture,pool,count)=>{
    if(count===1)inner.push(pool.advance());
  });
  pool.pin(map(2));
  pool.pin(map(4));
  pool.advance();
  assert.deepEqual(inner,[false]);
  assert.equal(sent.length,1);
  pool.advance();
  assert.equal(sent.length,2);
  assert.equal(pool.pending,false);
});

test('another pool may advance during admission',t=>{
  const first=setup(t),second=setup(t);
  first.pool.pin(map(2));
  second.pool.pin(map(2));
  first.pool.advance({admitFixed:()=>second.pool.advance()});
  assert.equal(first.sent.length,1);
  assert.equal(second.sent.length,1);
});

test('re-pinning during admission is tried once per update',t=>{
  const {pool,sent}=setup(t),texture=map(2);
  let calls=0;
  const admitFixed=()=>{
    // The limit turns an unbounded scan into a failure, not a hang.
    if(++calls<8){texture.dispose();pool.pin(texture);}
    return true;
  };
  pool.pin(texture);
  assert.equal(pool.advance({admitFixed}),false);
  assert.equal(calls,1);
  assert.equal(pool.advance({admitFixed}),false);
  assert.equal(calls,2);
  assert(pool.advance());
  assert.equal(sent.length,1);
});

test('maps appended during a scan wait for the next update',t=>{
  const {pool}=setup(t),first=map(2),costs=[];
  pool.pin(first);
  pool.pin(map(4));
  pool.advance({admitFixed:bytes=>{
    costs.push(bytes);
    if(costs.length===1){first.dispose();pool.pin(first);pool.pin(map(8));}
    return false;
  }});
  assert.deepEqual(costs,[8,32]);
  costs.length=0;
  pool.advance({admitFixed:bytes=>{costs.push(bytes);return false;}});
  assert.deepEqual(costs,[32,8,128]);
});

test('the guard is released after a throw',t=>{
  const {pool,sent}=setup(t,undefined,{onError:error=>{throw error;}});
  pool.pin(map(2));
  assert.throws(()=>pool.advance({admitFixed:()=>{throw new Error('refused');}}),/refused/);
  assert(pool.advance());
  assert.equal(sent.length,1);
});

test('disposal during a fixed upload publishes nothing',t=>{
  for(const end of [texture=>texture.dispose(),(texture,pool)=>pool.dispose()]) {
    const {pool,errors}=setup(t,end);
    const handle=pool.pin(map(2));
    pool.advance();
    assert.equal(handle.current,undefined);
    assert.equal(pool.pending,false);
    assertUsage(pool,0,0);
    assert.deepEqual(errors,[]);
  }
});

test('release or disposal during a streamed upload publishes nothing',t=>{
  const reply=fakeWorker(t);
  const levels=()=>Array.from({length:7},(_,i)=>{
    const size=64>>i;
    return {size,colour:new Uint8Array(4*size*size),relief:new Uint8Array(2*size*size)};
  });
  for(const at of [1,2])for(const whole of [false,true]) {
    let handle;
    const {pool,sent,errors}=setup(t,(texture,pool,count)=>{
      if(count!==at)return;
      if(whole)pool.dispose();
      else handle.release();
    });
    handle=pool.acquire(stone);
    reply({levels:levels()});
    for(let i=0;i<at;i++)assert.equal(pool.advance(),false);
    assert.equal(sent.length,at);
    assert.equal(handle.current,undefined);
    assert.equal(pool.pending,false);
    assertUsage(pool,0,0);
    assert.deepEqual(errors,[]);
  }
});

test('positive control: without admission one advance submits the pinned map',t=>{
  const {pool,sent,errors}=setup(t);
  const texture=map(2),handle=pool.pin(texture);
  assert.equal(pool.pending,true);
  assert.equal(pool.advance(),true);
  assert.deepEqual(sent,[texture]);
  assert.equal(handle.current,texture);
  assert.equal(pool.pending,false);
  assert.deepEqual(errors,[]);
});

test('only a literal true admits, and the cost is seen before any submission',t=>{
  const {pool,sent,errors}=setup(t);
  const texture=map(2),handle=pool.pin(texture),calls=[];
  const answering=answer=>bytes=>{calls.push([bytes,sent.length]);return answer;};
  for(const answer of [1,'yes',{}]) {
    pool.advance({admitFixed:answering(answer)});
    assert.equal(sent.length,0,'a non-true answer admitted the upload: '+String(answer));
    assert.equal(handle.current,undefined);
    assert.equal(pool.pending,true);
  }
  assert.deepEqual(calls,[[8,0],[8,0],[8,0]]);
  pool.advance({admitFixed:answering(true)});
  assert.deepEqual(sent,[texture]);
  assert.equal(handle.current,texture);
  assert.equal(pool.pending,false);
  assert.deepEqual(calls.at(-1),[8,0]);
  assert.deepEqual(errors,[]);
});

test('padded preview survives refusal, binds once and releases its reservation',t=>{
  const size=8;
  // Three finishes occupy a two-by-two atlas with one unused slot.
  // Each occupied tile has a one-texel gutter on all four sides.
  const width=2*(size+2),height=2*(size+2),bytes=width*height*2;
  const preview=surfacePreview([stone,oak,enamel,stone],{size,maxBytes:bytes});
  const {pool,sent,errors}=previewPool(t,bytes);
  assert.equal(bytes,800);
  assert.equal(preview.bytes,bytes);
  const slots=[stone,oak,enamel].map(recipe=>preview.get(recipe));
  const initial=slots.map(fallback);
  preview.pin(pool);
  assertUsage(pool,0,bytes);

  const short=allowance(bytes-1);
  assert.equal(pool.advance(short),false);
  assertAllowance(short,[bytes],[],bytes-1);
  assert.equal(sent.length,0);
  assert.equal(preview.current,undefined);
  assert.deepEqual(slots.map(fallback),initial);
  assert.equal(pool.pending,true);
  assertUsage(pool,0,bytes);

  const exact=allowance(bytes);
  assert.equal(pool.advance(exact),true);
  assertAllowance(exact,[bytes],[bytes],0);
  assert.equal(sent.length,1);
  const texture=sent[0];
  assert.equal(preview.current,texture);
  assert.equal(texture.image.width,width);
  assert.equal(texture.image.height,height);
  assert.equal(texture.image.data.byteLength,bytes);
  assert.equal(texture.generateMipmaps,false);

  // Check actual sampled bytes and the wrapped upper-left gutter.
  const sampled=samplePreview(stone,size).bytes;
  const data=texture.image.data,first=2*(width+1);
  assert.deepEqual(data.slice(first,first+2),sampled.slice(0,2));
  assert.deepEqual(data.slice(0,2),sampled.slice(-2));
  for(const slot of slots) {
    assert.equal(slot.sampler.value,texture);
    assert.equal(slot.scale.value,size);
  }
  assert.equal(pool.pending,false);
  assertUsage(pool,bytes,bytes);

  const next=allowance(bytes);
  assert.equal(pool.advance(next),false);
  assertAllowance(next,[],[],bytes);
  assert.equal(sent.length,1);
  assert.equal(preview.current,texture);

  preview.dispose();
  preview.dispose();
  assert.equal(preview.current,undefined);
  assert.deepEqual(slots.map(fallback),initial);
  assert.equal(pool.pending,false);
  assertUsage(pool,0,0);
  assert.equal(pool.advance(next),false);
  assert.deepEqual(next.offered,[]);
  assert.equal(sent.length,1);
  assert.deepEqual(errors,[]);
});

test('independent pools consume one shared allowance without double charging',t=>{
  const a=surfacePreview([stone],{size:8}),b=surfacePreview([oak],{size:16});
  assert.equal(a.bytes,200);
  assert.equal(b.bytes,648);
  const first=previewPool(t,a.bytes),second=previewPool(t,b.bytes);
  a.pin(first.pool);
  b.pin(second.pool);
  const slot=b.get(oak),original=fallback(slot);
  const shared=allowance(a.bytes+b.bytes-1);

  assert.equal(first.pool.advance(shared),true);
  assert.equal(second.pool.advance(shared),false);
  assertAllowance(shared,[200,648],[200],647);
  assert.equal(first.sent.length,1);
  assert.equal(second.sent.length,0);
  assert.equal(a.current,first.sent[0]);
  assert.equal(b.current,undefined);
  assert.deepEqual(fallback(slot),original);
  assert.equal(first.pool.pending,false);
  assert.equal(second.pool.pending,true);
  assertUsage(first.pool,200,200);
  assertUsage(second.pool,0,648);

  const next=allowance(b.bytes);
  assert.equal(first.pool.advance(next),false);
  assert.equal(second.pool.advance(next),true);
  assertAllowance(next,[648],[648],0);
  assert.equal(first.sent.length,1);
  assert.equal(second.sent.length,1);
  assert.equal(slot.sampler.value,second.sent[0]);
  assert.equal(slot.scale.value,16);
  assert.equal(second.pool.pending,false);

  first.pool.dispose();
  assert.equal(a.current,undefined);
  assertUsage(first.pool,0,0);
  assert.equal(b.current,second.sent[0]);
  assertUsage(second.pool,648,648);

  second.pool.dispose();
  assert.equal(b.current,undefined);
  assert.deepEqual(fallback(slot),original);
  assertUsage(second.pool,0,0);
  assert.deepEqual(first.errors,[]);
  assert.deepEqual(second.errors,[]);
});

test('disposing a refused preview removes pending work without charging later',t=>{
  const preview=surfacePreview([stone]);
  const {pool,sent,errors}=previewPool(t,preview.bytes);
  const slot=preview.get(stone),original=fallback(slot);
  preview.pin(pool);
  assert.equal(pool.advance(allowance(preview.bytes-1)),false);
  assert.equal(pool.pending,true);
  preview.dispose();

  const later=allowance(preview.bytes);
  assert.equal(pool.advance(later),false);
  assertAllowance(later,[],[],preview.bytes);
  assert.deepEqual(fallback(slot),original);
  assert.equal(pool.pending,false);
  assertUsage(pool,0,0);
  assert.equal(sent.length,0);
  assert.deepEqual(errors,[]);
});

test('synchronous admission re-entry must not submit a preview twice',t=>{
  const {pool,sent,errors}=setup(t);
  const preview=surfacePreview([stone]);
  preview.pin(pool);
  let entered=false,charges=0;
  function admitFixed(bytes) {
    charges+=bytes;
    if(!entered) {
      entered=true;
      pool.advance({admitFixed});
    }
    return true;
  }
  pool.advance({admitFixed});
  assert.equal(sent.length,1);
  assert.equal(sent[0],preview.current);
  assert.equal(charges,preview.bytes);
  assert.deepEqual(errors,[]);
});

test('a deferred map lets an affordable one upload and is submitted once later',t=>{
  const {pool,sent,errors}=setup(t);
  const large=map(4),small=map(2);
  const first=pool.pin(large),second=pool.pin(small);
  assert(pool.advance(allowance(31)));
  assert.deepEqual(ids(sent),ids([small]));
  assert.equal(first.current,undefined);
  assert.equal(second.current,small);
  assert(pool.pending);
  assert.equal(pool.advance(allowance(31)),false);
  assert.equal(sent.length,1);
  assert(pool.advance(allowance(32)));
  assert.equal(first.current,large);
  assert.equal(pool.pending,false);
  const extra=[];
  pool.advance({admitFixed:bytes=>{extra.push(bytes);return false;}});
  assert.deepEqual(extra,[],'charged twice');
  assert.equal(sent.length,2);
  assert.deepEqual(errors,[]);
});

test('omitting admission keeps the automatic order',t=>{
  const {pool,sent}=setup(t);
  const large=map(4),small=map(2);
  pool.pin(large);
  pool.pin(small);
  pool.advance();
  assert.deepEqual(ids(sent),ids([large]));
  pool.advance();
  assert.deepEqual(ids(sent),ids([large,small]));
  assert.equal(pool.pending,false);
});

test('refusal, disposal and upload failure release reservations',t=>{
  const bad=map(2);
  const {pool,sent,errors}=setup(t,texture=>{
    if(texture===bad)throw new Error('rejected upload');
  });
  const waiting=map(4);
  pool.pin(waiting);
  pool.advance({admitFixed:()=>false});
  assert.equal(sent.length,0);
  waiting.dispose();
  assert.equal(pool.pending,false);
  const handle=pool.pin(bad);
  pool.advance({admitFixed:()=>true});
  assert.equal(handle.current,undefined);
  assert.equal(pool.pending,false);
  assert.deepEqual(errors,['rejected upload']);
  const gone=map(2);
  pool.pin(gone);
  pool.advance({admitFixed:()=>{gone.dispose();return true;}});
  assert.equal(sent.length,1);
  pool.pin(map(2));
  assert.throws(()=>pool.advance({admitFixed:true}),RangeError);
  pool.dispose();
  assert.equal(pool.pending,false);
  assertUsage(pool,0,0);
});

test('admission is asked only after preparation completes',t=>{
  const reply=fakeWorker(t);
  const {pool,sent}=setup(t),texture=map(2),costs=[];
  pool.pin(texture,0,{input:{data:texture.image.data},accept(){}});
  const admitFixed=bytes=>{costs.push(bytes);return false;};
  pool.advance({admitFixed});
  assert.deepEqual(costs,[]);
  reply({});
  pool.advance({admitFixed});
  assert.deepEqual(costs,[8]);
  assert.equal(sent.length,0);
  assert(pool.pending);
});

test('a nested advance reads no options and submits nothing',t=>{
  const {pool,sent}=setup(t);
  pool.pin(map(2));
  let reads=0;
  const nested={
    get maxGrowthSize(){reads++;return 64;},
    get admitFixed(){reads++;return undefined;},
  };
  const inner=[];
  assert.equal(pool.advance({get admitFixed(){
    inner.push(pool.advance(nested));
    return ()=>false;
  }}),false);
  assert.deepEqual(inner,[false]);
  assert.equal(reads,0);
  assert.equal(sent.length,0);
  assert(pool.pending);
});

test('a throwing or invalid option releases the update guard',t=>{
  const {pool,sent}=setup(t);
  pool.pin(map(2));
  for(const name of ['maxGrowthSize','admitFixed']){
    const options=Object.defineProperty({},name,{get(){throw new Error(name);}});
    assert.throws(()=>pool.advance(options),{message:name});
  }
  assert.throws(()=>pool.advance({admitFixed:true}),RangeError);
  assert(pool.advance());
  assert.equal(sent.length,1);
});

test('a failed upload keeps a new reservation of the same texture',t=>{
  const texture=map(2);
  let replacement;
  const {pool,sent,errors}=setup(t,(uploaded,pool,count)=>{
    if(count!==1)return;
    uploaded.dispose();
    replacement=pool.pin(uploaded);
    throw new Error('old slot failed');
  });
  const prior=pool.pin(texture);
  pool.advance();
  assert.notEqual(replacement,prior);
  assert.equal(prior.current,undefined);
  assert.equal(replacement.current,undefined);
  assert(pool.pending);
  assert(pool.advance());
  assert.equal(replacement.current,texture);
  assert.equal(sent.length,2);
  assert.deepEqual(errors,['old slot failed']);
});

test('refusals do not recount the pool for each map',t=>{
  const walks=maps=>{
    const {pool}=setup(t,undefined,{maxBytes:maps*2});
    for(let i=0;i<maps;i++)pool.pin(map(1));
    let calls,offered=0;
    // Count walks during this synchronous pass only. A wall-clock
    // threshold would depend on the machine running the suite.
    const spy=t.mock.method(Map.prototype,'values');
    try {
      pool.advance({admitFixed:()=>{offered++;return false;}});
      calls=spy.mock.callCount();
    } finally {
      spy.mock.restore();
    }
    assert.equal(offered,maps);
    return calls;
  };
  assert.equal(walks(64),walks(4));
});

test('disposal and appends during refusals keep one bounded pass',t=>{
  const {pool}=setup(t),gone=map(4),offered=[];
  pool.pin(map(2));
  pool.pin(gone);
  pool.pin(map(8));
  const admitFixed=bytes=>{
    offered.push(bytes);
    if(offered.length===1){gone.dispose();pool.pin(map(1));}
    return false;
  };
  pool.advance({admitFixed});
  assert.deepEqual(offered,[8,128]);
  offered.length=0;
  pool.advance({admitFixed});
  assert.deepEqual(offered,[8,128,2]);
});

test('a predicate error leaves its map pending and allows the next offer',t=>{
  const {pool,sent,errors}=setup(t);
  const a=map(4),b=map(2);
  const waiting=pool.pin(a),ready=pool.pin(b);
  assert(pool.advance({admitFixed:bytes=>{
    if(bytes===32)throw new Error('budget unavailable');
    return true;
  }}));
  assert.deepEqual(errors,['budget unavailable']);
  assert.deepEqual(sent,[b]);
  assert.equal(waiting.current,undefined);
  assert.equal(ready.current,b);
  assert(pool.pending);
  assert(pool.advance());
  assert.deepEqual(sent,[b,a]);
  assert.equal(pool.pending,false);
});

test('an upload that disposes its texture and throws releases it once',t=>{
  const texture=map(2);
  let disposals=0;
  texture.addEventListener('dispose',()=>disposals++);
  const {pool,errors}=setup(t,uploaded=>{
    uploaded.dispose();
    throw new Error('aborted');
  });
  const handle=pool.pin(texture);
  pool.advance();
  assert.equal(disposals,1);
  assert.equal(handle.current,undefined);
  assert.equal(pool.pending,false);
  assertUsage(pool,0,0);
  assert.deepEqual(errors,['aborted']);
});
