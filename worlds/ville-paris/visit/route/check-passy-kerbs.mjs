// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {WalkPrediction} from './prediction.js';
import {createWalker} from './walker.js';

const [manifest,grid]=process.argv.slice(2);
const sha=data=>createHash('sha256').update(data).digest('hex');
const raw=readFileSync(manifest);
assert.equal(basename(manifest),sha(raw)+'.json');
const {files}=JSON.parse(raw);
function path(role){
  const file=join(dirname(dirname(manifest)),files[role].path);
  assert.equal(sha(readFileSync(file)),files[role].sha256);
  return file;
}
const load=role=>JSON.parse(readFileSync(path(role)));
const header=path('walkHeader'),heights=path('walkHeights');
const {street_barriers,raised_strips}=load('walkHeader');
assert.equal(raised_strips.length,load('route').passy_kerbs==='tapered-v1'?161:157);
const posts=street_barriers.filter(b=>b.depth>.05 && b.depth<1);
const route=load('route'),contact=load('contact');
const walker=await createWalker(route,contact);
assert.equal(posts.length,21);
const cases=[];
for(const [id,b] of posts.entries()){
  if(b.depth<.2)continue; // Signals stand beside the lowered crossing.
  const a=b.yaw_deg*Math.PI/180,u=Math.cos(a),v=-Math.sin(a);
  const side=id<10?1:-1;
  // A station 3 m before each lamp. The kerb is 75 cm inboard.
  const x=b.start[0]+u*(b.width/2-3)+side*.75*v;
  const z=b.start[1]+v*(b.width/2-3)-side*.75*u;
  for(const run of [false,true])for(const up of [false,true])for(const along of [-.6,0,.6]){
    const across=side*(up?1:-1)*Math.sqrt(1-along*along);
    const heading=Math.fround(Math.atan2(across*v-along*u,-across*u-along*v));
    const feet=[x+across*.7*v,up?-.65:-.5,z-across*.7*u];
    cases.push({id,up,along,heading,session:{run,feet,steps:Array(run?21:60).fill([1,heading])}});
  }
}
assert.equal(cases.length,228);
const input=JSON.stringify(cases.map(c=>c.session));
const trace=spawnSync(grid,[header,heights],{input,encoding:'utf8'});
assert.equal(trace.status,0,trace.stderr);
const paths=JSON.parse(trace.stdout);
assert.equal(paths.length,cases.length);
for(const reset of [false,true]){
  const results=cases.map(({id,up,along,heading,session},i)=>{
    const {feet,steps,run}=session;
    const prediction=new WalkPrediction(walker,1n,{applied:0n,x:feet[0],y:feet[1]+.008,z:feet[2]});
    assert.equal(paths[i].length,steps.length);
    let peak=0,end=0,height=0,vertical=0,unsupported=0;
    for(const [j,[sx,sy,sz]] of paths[i].entries()){
      prediction.move({forward:1,right:0,heading,run});
      const p=prediction.position;
      assert([p.x,p.y,p.z,sx,sy,sz].every(Number.isFinite));
      end=Math.hypot(p.x-sx,p.z-sz);
      peak=Math.max(peak,end);
      vertical=Math.max(vertical,Math.abs(p.y-sy));
      height=Math.max(Math.abs(p.y-(up?-.5:-.65)),Math.abs(sy-(up?-.5:-.65)));
      if(!p.support)unsupported++;
      if(reset && j%2===1)walker.reset({x:sx,y:sy,z:sz});
    }
    const row={reset,id,up,along,run,peak,end,height,vertical,unsupported};
    console.log(JSON.stringify(row));
    return row;
  });
  for(const run of [false,true])for(const up of [false,true]){
    const rows=results.filter(r=>r.run===run && r.up===up);
    const max=key=>Math.max(...rows.map(r=>r[key]));
    const failed=rows.filter(r=>r.peak>.05 || r.height>.02 || r.vertical>.03 || r.unsupported);
    console.log(JSON.stringify({run,up,reset,count:rows.length,failed:failed.length,peak:max('peak'),
      end:max('end'),height:max('height'),vertical:max('vertical'),unsupported:max('unsupported')}));
    if(failed.length)process.exitCode=1;
  }
}

// A ceiling leaves 6 cm above a standing pedestrian on the road.
// A vertical fence at the lip also rules out a clear raised sweep.
for(const ceiling of [true,false]){
  const approaches=cases.filter(c=>c.id===0 && c.up && c.along===0);
  assert.equal(approaches.length,2);
  const {session:{feet:[x,,z]},heading}=approaches[0];
  const u=-Math.sin(heading),v=-Math.cos(heading);
  const point=(d,t,h)=>[x+u*d-v*t,h,z+v*d+u*t];
  const positions=ceiling
    ? [point(-1,-1,1.15),point(-1,1,1.15),point(2,1,1.15),point(2,-1,1.15)]
    : [point(.7,-1,-.65),point(.7,1,-.65),point(.7,1,2),point(.7,-1,2)];
  const obstacle={name:'test/obstruction',positions:positions.flat(),indices:[0,1,2,0,2,3]};
  const blocked=await createWalker(route,{...contact,shapes:[...contact.shapes,obstacle]});
  for(const {session:{run,steps}} of approaches){
    const p=new WalkPrediction(blocked,1n,{applied:0n,x,y:-.642,z});
    for(let i=0;i<steps.length;i++){
      p.move({forward:1,right:0,heading,run});
      const q=p.position;
      assert((q.x-x)*u+(q.z-z)*v<.55,'crossed blocked kerb');
      if(ceiling)assert(q.y+1.74<=1.151,'head through ceiling');
    }
    assert((p.position.x-x)*u+(p.position.z-z)*v>.3);
  }
}
