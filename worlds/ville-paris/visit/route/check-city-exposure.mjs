// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {exposureClock} from './city-exposure.mjs';
import {passageLight} from './city-passage-light.mjs';

const abort=new AbortController();
const recipe={rooms:[{bounds_m:[[-1,0,-1.5],[1,2.75,0]]},
  {origin_m:[0,0,0],yaw_deg:0,bounds_m:[[-1,0,0],[1,2.75,7.8758]]}]};
const light=passageLight(recipe,({x,y,z})=>({xz:[x,z],feet:y}),abort.signal);
const material=()=>({userData:{},map:{image:{data:Uint8Array.of(180,150,130,255)}}});
light.bind({children:[{userData:{crossing:{kind:'courtyard'}},material:[{},material(),material()]}]});
const meter=(z,x=0,y=1.65)=>light.meter({x,y,z});
for(const p of [[-2],[9],[3,1.1],[3,0,3]]) assert.equal(meter(...p),0);
const centre=meter(3),street=meter(-.8),inside=meter(.5);
assert.ok(centre>inside && centre<=2 && street>0);
light.door(false);
assert.ok(meter(.5)>inside);
const results=[];
for(const hz of [15,30,60,120]) {
  const clock=exposureClock();
  assert.equal(clock.advance(centre,0).gain,1);
  let sample;
  for(let i=1;i<=hz;i++) sample=clock.advance(centre,i*1000/hz);
  const dark=sample.gain;
  assert.ok(Math.abs(Math.log2(dark)-centre*(1-Math.exp(-2)))<1e-10);
  clock.pause();
  assert.equal(clock.advance(0,30000).gain,dark);
  for(let i=1;i<=hz;i++) sample=clock.advance(0,30000+i*1000/hz);
  results.push([dark,sample.gain]);
  assert.deepEqual(clock.advance(0,35000),{gain:1,pending:false});
  assert.deepEqual(clock.advance(centre,35001,true),{gain:2**centre,pending:false});
}
assert.ok(results.every(row=>Math.abs(row[1]-results[0][1])<1e-10));
const idle=exposureClock();
idle.advance(0,0);
assert.deepEqual(idle.advance(centre,60000),{gain:1,pending:true});
assert.ok(idle.advance(centre,60050).gain>1);
idle.advance(centre,70000);
assert.equal(idle.advance(0,130000).gain,2**centre);
assert.equal(idle.advance(0,132000).gain,1);
abort.abort();
console.log({street,centre,inside,results});

// A shaded court spans z=8..12 and extends beyond the passage laterally.
const pixels=Buffer.alloc(64*64,255);
for(let z=32;z<48;z++) for(let x=20;x<44;x++) pixels[z*64+x]=x<32?10:40;
const sky={origin:[-8,0],span:16,slope:.4,opening:.1,pixels:pixels.toString('base64')};
const lifetime=new AbortController();
function yard(sunSlope) {
  const model=passageLight(recipe,({x,y,z})=>({xz:[x,z],feet:y}),lifetime.signal,false,sky,sunSlope);
  model.bind({children:[{userData:{crossing:{kind:'courtyard'}},material:[{},material(),material()]}]});
  return (z,x=0,y=1.65)=>model.meter({x,y,z});
}
const shaded=yard(.7),sunlit=yard(.3);
const bounce=.055/(.45+.055);
const expected=code=>-.5*Math.log2(bounce+(1-bounce)*code/2540);
for(const [x,code] of [[-2,10],[0,25],[2,40]])
  assert.ok(Math.abs(shaded(10,x)-expected(code))<1e-10);
assert.equal(shaded(9,5),0);
assert.equal(shaded(9,0,3),0);
assert.equal(sunlit(10),0);
assert.equal(shaded(-.8),street);
assert.equal(shaded(3),centre);
let previous=shaded(5),maxDelta=0;
for(let i=1;i<=500;i++) {
  const next=shaded(5+i*.01);
  assert.ok(next>1 && next<=2);
  maxDelta=Math.max(maxDelta,Math.abs(next-previous));
  previous=next;
}
assert.ok(maxDelta<.01);
console.log({court:shaded(10),maxDelta});
lifetime.abort();
