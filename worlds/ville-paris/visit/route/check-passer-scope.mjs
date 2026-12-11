// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {appearance,once,passerScope,strideSpeed} from './passer-scope.js';
const deferred=Promise.withResolvers(),shown=[],removed=[],failed=[];
const row=look=>({look,tick:1n,pose:{translation:{x:1,y:0,z:0}}});
let built=0;
const scope=passerScope(()=>deferred.promise,(id,s)=>shown.push([id,s.row.look]),s=>removed.push(s),e=>failed.push(e));
scope.update(10n,row(1n));
scope.update(10n);
scope.update(11n,row(3n));
scope.update(11n);
scope.update(11n,row(3n));
deferred.resolve(()=>++built);
await new Promise(r=>setImmediate(r));
assert.equal(built,1);
assert.deepEqual(shown,[[11n,3n]]);
scope.clear();
assert.deepEqual(removed,[1]);
assert.deepEqual(failed,[]);
assert.deepEqual(appearance(0n),{body:0,tone:1,hair:2,top:3,phase:.03});
assert.deepEqual(appearance(1n<<63n),{body:0,tone:1,hair:3,top:4,phase:.39});

const cache=new Map();
let requests=0, errors=0, arrivals=0;
const retry=passerScope(()=>once(cache,'model',async()=>{
  if(++requests===1) throw Error('temporary 503');
  return ()=>({});
}),()=>arrivals++,()=>{},()=>errors++);
retry.update(2n,row(4n));
retry.update(3n,row(5n));
await new Promise(r=>setImmediate(r));
assert.equal(errors,2);
retry.update(2n,row(4n));
assert.equal(requests,1);
retry.update(2n);
retry.update(2n,row(4n));
await new Promise(r=>setImmediate(r));
assert.equal(requests,2);
assert.equal(arrivals,1);

let now=0;
const clocked=passerScope(async()=>()=>({}),()=>{},()=>{},()=>{},()=>now);
clocked.update(4n,row(1n));
now=33;
clocked.update(4n,{look:1n,tick:2n,pose:{translation:{x:1.05,y:0,z:0}}});
const slot=clocked.slots.get(4n);
assert.ok(Math.abs(strideSpeed(slot,now)-1.5)<1e-6);
assert.equal(strideSpeed(slot,now+101),0);

const poseAt=(tick,x)=>({look:7n,tick,pose:{translation:{x,y:0,z:0}}});
clocked.update(5n,poseAt(100n,0));
clocked.update(5n,poseAt(110n,1));
clocked.update(5n,poseAt(105n,1));
assert.equal(clocked.slots.get(5n).row.tick,110n);
clocked.update(5n,poseAt(undefined,1));
clocked.update(5n,poseAt(111n,1.1));
assert.ok(Math.abs(clocked.slots.get(5n).speed-3)<1e-6);
clocked.clear();
assert.equal(clocked.slots.size,0);
clocked.update(5n,poseAt(5n,10));  // Fresh connection admits the same public ID on a new incarnation.
assert.equal(clocked.slots.get(5n).baseline.tick,5n);
assert.equal(clocked.slots.get(5n).speed,0);
