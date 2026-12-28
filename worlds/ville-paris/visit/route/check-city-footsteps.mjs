// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import {CitySteps} from './city-steps.mjs';
import {CityStride,groundVoice,cityPaths,convoyVoices} from './city-footsteps.mjs';

{
  function convoyVoice(rows,path,current,now){
    const {lanes,best}=convoyVoices(rows,path,[current],now);
    return lanes[0] && {...lanes[0],best};
  }
  const car=(id,x)=>({id,motor:{id,received:10},pose:{translation:{x,y:0,z:0}}});
  const direct=relative=>({relative,energy:[1,1,1]});
  const incumbents=[1n,2n];
  let changes=0,rawChanges=0,priorWinner;
  for(let i=0;i<60;i++){
    const rows=[car(1n,2),car(2n,i%2?5:5.15),car(3n,i%2?5.15:5)];
    const {lanes}=convoyVoices(rows,direct,incumbents,50);
    const instant=convoyVoices(rows,direct,[undefined,undefined],50).lanes;
    if(lanes[1].motor.id!==2n)changes++;
    if(i && instant[1].motor.id!==priorWinner)rawChanges++;
    priorWinner=instant[1].motor.id;
  }
  assert.equal(changes,0);
  assert.equal(rawChanges,59);
  for(const [rows,expected] of [
    [[car(1n,9),car(2n,6),car(3n,2)],[3n,2n]],
    [[undefined,car(2n,2)],[undefined,2n]],
    [[car(1n,5),car(2n,1)],[1n,2n]]])
    assert.deepEqual(convoyVoices(rows,direct,incumbents,50).lanes.map(item=>item?.motor.id),expected);
  // Sweep all eight entities through the two-slot threshold. Also cover
  // a departure while the incumbent on the other lane remains audible.
  let ids=[undefined,undefined],worst=0;
  for(let i=0;i<512;i++){
    const rows=Array.from({length:8},(_,j)=>(i+7*j)%17?
      car(BigInt(j+1),1+Math.abs((i+13*j)%71-35)):undefined);
    const {lanes}=convoyVoices(rows,direct,ids,50);
    const reference=rows.filter(Boolean).map(row=>1/row.pose.translation.x**2).sort((a,b)=>b-a);
    const selected=lanes.map(item=>item.score).sort((a,b)=>b-a);
    const next=lanes.map(item=>item.motor.id);
    assert.notEqual(next[0],next[1]);
    for(let j=0;j<2;j++){
      if(ids.includes(next[j]))assert.equal(next[j],ids[j]);
      assert(selected[j]*2>=reference[j]);
      worst=Math.max(worst,10*Math.log10(reference[j]/selected[j]));
    }
    ids=next;
  }
  console.log('Convoy pair sweep, worst rank loss dB',worst.toFixed(3));
  let current,previous,switches=0,instant=0,loss=0;
  for(let i=0;i<60;i++){
    const rows=[car(1n,i%2?5.15:5),car(2n,i%2?5:5.15)];
    const pick=convoyVoice(rows,direct,current,50),best=convoyVoice(rows,direct,undefined,50);
    if(i && current!==pick.motor.id)switches++;
    if(i && previous!==best.motor.id)instant++;
    current=pick.motor.id;
    previous=best.motor.id;
    loss=Math.max(loss,10*Math.log10(pick.best/pick.score));
  }
  assert.equal(instant,59);
  assert.equal(switches,0);
  assert.ok(loss>0 && loss<3.011);
  assert.equal(convoyVoice([car(1n,8),car(2n,1)],direct,current,50).slot,1);
  assert.equal(convoyVoice([car(1n,5),car(2n,5)],direct,undefined,50).slot,0);
  const wall=relative=>({relative,energy:[1,relative[0]<0?.01:1,1]});
  assert.equal(convoyVoice([car(1n,-2),car(2n,5)],wall,current,50).slot,1);
  assert.equal(convoyVoice([undefined,car(2n,5)],direct,current,50).slot,1);
  for(const now of [9,110])assert.equal(convoyVoice([car(1n,5)],direct,current,now),undefined);
  for(const row of [car(1n,687),car(1n,NaN),{...car(1n,1),id:2n}])
    assert.equal(convoyVoice([row],direct,current,50),undefined);
  console.log('Convoy switches',switches,'vs',instant,'max loss dB',loss.toFixed(3));
}

const gait=new CityStride();
const pose=(n,x=n*1.4/60)=>({applied:BigInt(n),x,y:0,z:0});
assert.equal(gait.advance(undefined,pose(0),0n),undefined);
assert.equal(gait.advance(pose(0),pose(24),24n),undefined);
assert.equal(gait.advance(pose(24),pose(24),48n),undefined);
const first=gait.advance(pose(24),pose(33),48n);
assert.equal(first.id,1);
assert.ok(Math.abs(first.speed-1.4)<1e-6);
assert.equal(gait.advance(pose(33),pose(32),48n),undefined);
assert.equal(gait.advance(pose(33),pose(34,30),48n),undefined);
assert.equal(gait.cadence.metres,0);
assert.equal(gait.advance(pose(34),pose(58),40n),undefined);
assert.equal(gait.cadence.metres,0);
gait.reset();
assert.equal(gait.advance(pose(0),pose(6,.4),6n),undefined);
assert.deepEqual(gait.advance(pose(6,.4),pose(12,.8),12n),{id:1,speed:4});
gait.reset();
assert.equal(gait.advance(pose(0),pose(24),24n),undefined);
gait.reset();
assert.equal(gait.advance(pose(24),pose(48),48n),undefined);

const path=process.argv[2];
const {files}=JSON.parse(await readFile(path));
const read=async role=>JSON.parse(await readFile(join(dirname(dirname(path)),files[role].path)));
const contact=await read('contact');
const lookup=groundVoice(contact,files.visual.sha256);
const {xz:[x,z],y}=(await read('route')).route[0];
assert.equal(lookup({x,y,z}),'asphalt');
const approach=(await read('courtyard')).route_xz;
const [cx,cz]=approach.at(-1);
assert.equal(lookup({x:cx,y:.12,z:cz}),'paving');
assert.equal(lookup({x:cx,y:1,z:cz}),'asphalt');
assert.throws(()=>groundVoice(contact,'wrong'));
// Locate the asphalt/paving transition on the first straight of the
// published approach, independently of cadence or packet size.
const [[ax,az],[bx,bz]]=approach;
const length=Math.hypot(bx-ax,bz-az);
const feet=d=>({x:ax+d*(bx-ax)/length,y:.12,z:az+d*(bz-az)/length});
let low=0,high=length;
assert.equal(lookup(feet(low)),'asphalt');
assert.equal(lookup(feet(high)),'paving');
while(high-low>1e-6) {
  const mid=(low+high)/2;
  if(lookup(feet(mid))==='asphalt') low=mid;
  else high=mid;
}
for(const speed of [1.4,4]) {
  const batches=speed===4?[1,2,6]:[1,2,6,24];
  const count=speed===4?18:48;
  for(const direction of [1,-1]) {
    let endpoints=0,crossings=0,trials=0;
    for(let mm=-295;mm<=295;mm+=10) {
      const centre=(low+high)/2+mm/1000;
      const expected=lookup(feet(centre));
      const at=n=>({...feet(centre+direction*(n*speed/60-.75)),applied:BigInt(n)});
      for(const batch of batches) {
        const strides=new CityStride();
        let rays=0,hits=0;
        for(let n=batch;n<=count;n+=batch) {
          const end=at(n);
          const hit=strides.advance(at(n-batch),end,end.applied,point=>{
            rays++;
            const target=feet(centre);
            assert(Math.hypot(point.x-target.x,point.y-target.y,point.z-target.z)<1e-9);
            return lookup(point);
          });
          if(!hit) continue;
          assert.equal(hit.id,1);
          hits++;
          trials++;
          if(lookup(end)!==expected) endpoints++;
          if(hit.material!==expected) crossings++;
        }
        assert.equal(hits,1);
        assert.equal(rays,1);
      }
    }
    assert(endpoints>0);
    assert.equal(crossings,0);
    console.log('Material errors at',direction*speed,'m/s over',trials,'strikes: endpoint',endpoints,'crossing',crossings);
  }
}
// Independent grid of exact axis and diagonal displacements. The reference
// gets one pose per input. The batch gets only the end and sent controls.
function turns(run,directions,start,batch,mode) {
  const grant=Symbol(),queue=new CitySteps(()=>true),stride=new CityStride();
  queue.accept(grant,0n);
  let pose={...start,applied:0n};
  const strikes=[];
  for(let i=0;i<360;i+=batch) {
    const before=pose;
    for(let n=0;n<batch;n++) {
      const [right,forward]=directions[Math.floor((i+n)/3)%directions.length];
      const length=(run?4:1.4)/60/Math.hypot(right,forward);
      pose={x:Math.fround(pose.x+right*length),z:Math.fround(pose.z-forward*length),
        y:pose.y,applied:pose.applied+1n};
      assert(queue.offer(0,{right,forward,run},1));
    }
    const inputs=queue.pending,offered=queue.head;
    assert(queue.accept(grant,pose.applied));
    let point;
    const strike=stride.advance(before,pose,offered,p=>{point=p;return lookup(p);},
      mode==='chord'?undefined:inputs);
    if(strike) strikes.push({id:strike.id,point,material:strike.material});
  }
  return strikes;
}

for(const run of [false,true]) {
  const axis=[[1,0],[0,1]];
  const start={x:83,y:.12,z:111};
  const full=turns(run,axis,start,1);
  const chord=turns(run,axis,start,6,'chord');
  assert.equal(full.length,run?31:11);
  assert.equal(chord.length,run?22:7);
  assert.deepEqual(turns(run,axis,start,6),full);
  console.log('Right-angle strikes, running',run,'chord',chord.length,'recovered',full.length);
  for(const dirs of [[[1,0],[0,-1]],[[1,0],[1,-1]],[[1,0],[-1,-1]]]) {
    const origin=feet(low-1);
    const reference=turns(run,dirs,origin,1);
    for(const batch of [2,3,4,5,6]) {
      const result=turns(run,dirs,origin,batch);
      assert.equal(result.length,reference.length,JSON.stringify({run,dirs,batch}));
      for(const [i,{point,id,material}] of result.entries()) {
        const expected=reference[i];
        assert.equal(id,expected.id);
        assert.equal(material,expected.material);
        assert(Math.hypot(point.x-expected.point.x,point.z-expected.point.z)<.0001);
      }
    }
  }
}

// A wall, reversal, partial prefix or out-of-window pose must never earn
// the length of a speculative detour. The two accepted steps end 5 cm east.
{
  const east={right:1,forward:0,run:true,heading:0};
  const north={...east,right:0,forward:1};
  const test=(inputs,offered=2n,point={x:.05,z:0})=>{
    const stride=new CityStride();
    stride.advance(pose(0),{...pose(2),...point},offered,undefined,inputs);
    return stride.cadence.metres;
  };
  assert.equal(test([east,north]),.05);
  assert.equal(test([east,north],2n,{x:.06,z:-.06}),Math.hypot(.06,.06));
  assert.equal(test([east,{...east,right:-1}],2n,{x:0,z:0}),0);
  assert.equal(test([east]),.05);
  assert.equal(test([east,north],1n),0);
  const end={x:Math.fround(4/60),z:Math.fround(-4/60)};
  assert.equal(test([east,north,east],3n,end),2*end.x);
  // A turn through the atan2 wrap from northwest to southwest. Both
  // displacements come from forward commands with different camera yaw.
  const westward=[Math.PI/4,3*Math.PI/4].map(heading=>({...north,heading}));
  const west={x:-Math.SQRT2*4/60,z:0};
  assert(Math.abs(test(westward,2n,west)-8/60)<1e-7);
  const clipped={...west,x:west.x+.0002};
  assert.equal(test(westward,2n,clipped),-clipped.x);
  // A true reversal followed by forward progress still uses the chord.
  const reversal=new CityStride();
  reversal.advance(pose(0),pose(3,end.x),3n,undefined,[east,{...east,right:-1},east]);
  assert.equal(reversal.cadence.metres,end.x);
  for(const free of [0,1,2,7,-1,NaN,2.5]) {
    const clipped=new CityStride();
    clipped.advance(pose(0),{...pose(3,end.x),unimpededSteps:free},3n,undefined,[east,{...east,right:-1},east]);
    assert.equal(clipped.cadence.metres,end.x);
  }
  const mismatch=new CityStride();
  mismatch.advance(pose(0),{...pose(3,.01),unimpededSteps:3},3n,undefined,[east,{...east,right:-1},east]);
  assert.equal(mismatch.cadence.metres,.01);
  const clippedTurn=new CityStride();
  clippedTurn.advance(pose(0),{...pose(2),...end,unimpededSteps:1},2n,undefined,[east,north]);
  assert.equal(clippedTurn.cadence.metres,Math.hypot(end.x,end.z));
}

if(process.env.OSAGE_CITY_STRIDE_GRID) {
  const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
  assert.equal(basename(path),sha(await readFile(path))+'.json');
  const args=[];
  for(const role of ['walkHeader','walkHeights']) {
    const file=join(dirname(dirname(path)),files[role].path);
    assert.equal(sha(await readFile(file)),files[role].sha256);
    args.push(file);
  }
  function grid(request) {
    const result=spawnSync(process.env.OSAGE_CITY_STRIDE_GRID,args,{
      input:JSON.stringify(request),encoding:'utf8',maxBuffer:16*1024*1024});
    assert.equal(result.status,0,result.stderr);
    return JSON.parse(result.stdout);
  }
  const {start,street_barriers}=await read('walkHeader');
  const cases=[];
  function add(kind,run,x,z,headings) {
    const steps=headings.map(angle=>[1,Math.fround(angle)]);
    cases.push({kind,run,feet:[x,0,z],steps});
  }
  for(const run of [false,true]) {
    // Stay within a square around the initial grid station.
    for(const kind of ['bend','reverse']) {
      const turn=kind==='bend'?Math.PI/2:Math.PI;
      add(kind,run,start[0],start[2],Array.from({length:120},(_,i)=>Math.floor(i/3)%4*turn));
    }
    for(const b of street_barriers.filter(b=>b.depth>=.2 && b.depth<1)) {
      const angle=b.yaw_deg*Math.PI/180,u=Math.cos(angle),v=-Math.sin(angle);
      const x=b.start[0]+u*(b.width/2-1.6),z=b.start[1]+v*(b.width/2-1.6);
      const head=Math.atan2(-u,-v);
      const count=run?48:120;
      add('stop',run,x,z,Array(count).fill(head));
      // Alternate pressing into the lamp and stepping sideways.
      const straight=run?18:54;
      add('slide',run,x,z,Array.from({length:count},(_,i)=>
        i<straight || i%6<3?head:head+Math.PI/2));
    }
  }
  const supports=grid({points:cases.map(({feet:[x,,z]})=>[x,z])});
  for(const [i,[held,height]] of supports.entries()) {
    assert(held && Number.isFinite(height),'unsupported grid start '+i);
    cases[i].feet[1]=height;
  }
  const paths=grid(cases);
  assert.equal(paths.length,cases.length);
  const rows={};
  for(const [i,{kind,run,steps,feet}] of cases.entries()) {
    const points=[feet,...paths[i]].map(([x,y,z],n)=>({
      x:Math.fround(x),y:Math.fround(y),z:Math.fround(z),applied:BigInt(n)}));
    assert.equal(points.length,steps.length+1);
    const commands=steps.map(([forward,heading])=>({forward,heading,right:0,run}));
    function replay(batch,withInputs) {
      const gait=new CityStride();
      for(let n=batch;n<points.length;n+=batch) {
        gait.advance(points[n-batch],points[n],BigInt(n),undefined,
          withInputs?commands.slice(n-batch,n):undefined);
      }
      return gait.cadence.id;
    }
    const reference=replay(1,false),chord=replay(6,false),actual=replay(6,true);
    const row=rows[kind]??={cases:0,reference:0,chord:0,actual:0,missed:0,extra:0};
    row.cases++;
    row.reference+=reference;
    row.chord+=chord;
    row.actual+=actual;
    row.missed+=Math.max(0,reference-actual);
    row.extra+=Math.max(0,actual-reference);
    if(kind==='stop') {
      const a=points.at(-7),b=points.at(-1);
      assert(Math.hypot(a.x-b.x,a.z-b.z)<.001,'lamp did not stop walk '+i);
    }
  }
  console.log('Rust grid strikes',JSON.stringify(rows));
  assert(rows.bend.reference>rows.bend.chord && !rows.bend.missed && !rows.bend.extra);
  assert(rows.stop.reference>0 && !rows.stop.missed && !rows.stop.extra);
  assert(rows.slide.actual>rows.slide.chord && !rows.slide.extra && !rows.slide.missed);
  assert(rows.reverse.reference>0 && !rows.reverse.actual);
}

const floor=contact.shapes.find(s=>s.footstepMaterial==='paving');
floor.footstepMaterial='unknown';
assert.throws(()=>groundVoice(contact,files.visual.sha256));
console.log('Confirmed strides, duplicate and reset handling, asphalt and courtyard paving passed.');

if(process.argv[3]) {
  const recipe=await read('doorAcoustics');
  const content={has:key=>Boolean(files[key]),json:read,sha256:key=>files[key].sha256};
  const visit={};
  const route=await cityPaths(content,visit);
  const closed={id:recipe.door_id,open:false,revision:0n};
  const open={...closed,open:true,revision:1n};
  const direct=[1,1,1];
  const source=[recipe.source_m[0],recipe.rooms[0].origin_m[1]+.08,recipe.source_m[2]];
  const wasm=await WebAssembly.compile(await readFile(process.argv[3]));
  function render({energy,relative}) {
    const api=new WebAssembly.Instance(wasm).exports;
    api.remote_reset();
    assert.equal(api.remote_ground_step(1,1.4,...energy,...relative,1,false),1);
    const block=2*api.sound_block(),pcm=new Float32Array(400*block);
    for(let i=0;i<pcm.length;i+=block) {
      const ptr=api.remote_render();
      pcm.set(new Float32Array(api.memory.buffer,ptr,block),i);
    }
    return pcm;
  }
  const energy=pcm=>pcm.reduce((s,x)=>s+x*x,0);
  for(const eye of [recipe.listener_m,recipe.exit.listener_m]) {
    const a=route(source,eye,.3,closed),b=route(source,eye,.3,open);
    assert.deepEqual(a.energy,[.25,.04,.0025]);
    assert.deepEqual(b.energy,direct);
    assert.deepEqual(a.relative,b.relative);
    const blocked=render(a),clear=render(b);
    assert.deepEqual(render(route(source,eye,.3,{...closed,revision:2n})),blocked);
    assert.ok(energy(blocked)>0 && energy(blocked)<energy(clear));
    console.log('paving energy closed/open',energy(blocked)/energy(clear));
  }
  assert.deepEqual(route(source,recipe.source_m,0,closed).energy,direct);
  assert.deepEqual(route(source,recipe.listener_m,0,undefined).energy,direct);
  visit.passages={route:()=>({relative:[1,0,0],energy:[.8,.7,.6]})};
  const regional=route(source,recipe.listener_m,Math.PI/2,closed);
  assert.deepEqual(regional.energy,[.8,.7,.6]);
  assert.ok(Math.abs(regional.relative[2]-1)<1e-8);
}
