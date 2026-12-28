// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {createWalker} from './walker.js';
import {WalkPrediction} from './prediction.js';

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
const piers=load('walkHeader').street_barriers.slice(33);
assert.equal(piers.length,4);
const contact=load('contact'),route=load('route');
const shape=contact.shapes.find(s=>s.name==='collider/cygnes-arch');
// Test complete triangles in the local deck frame. Any triangle
// reaching the rail level must be wholly outside its side plane.
const [ax,az]=route.bridge_direction_xz,[ox,oz]=route.bridge_end_xz;
const local=(x,z)=>[(x-ox)*ax+(z-oz)*az+122.13,(z-oz)*ax-(x-ox)*az];
const rail=contact.shapes.find(s=>s.name==='collider/rail');
const underside=Math.min(...rail.positions.filter((_,i)=>i%3===1 &&
  Math.abs(local(rail.positions[i-1],rail.positions[i+1])[0])<35));
const deck=contact.shapes.find(s=>s.name==='collider/road');
const roadTop=Math.max(...deck.positions.filter((_,i)=>i%3===1 &&
  Math.abs(local(deck.positions[i-1],deck.positions[i+1])[0]-26.795)<.01));
assert(Math.abs(roadTop+1.14)<.001 && Math.abs(underside-4.37)<.001);
const seen=new Set();
let opening=Infinity,centre=Infinity;
for(let i=0;i<shape.indices.length;i+=3){
  const tri=shape.indices.slice(i,i+3).map(id=>{
    const [x,y,z]=shape.positions.slice(3*id,3*id+3);
    const [along,across]=local(x,z);
    return {along,across,y};
  });
  const outside=(key,span)=>[-1,1].some(sign=>tri.every(p=>sign*p[key]>span));
  if(tri.some(p=>p.y>=underside))assert(outside('across',3.8));
  if(tri.some(p=>p.y<roadTop+2.6)){
    assert(outside('along',6.59) && outside('across',2.24));
    for(const p of tri){
      opening=Math.min(opening,2*Math.abs(p.along));
      centre=Math.min(centre,2*Math.abs(p.across));
      seen.add(Math.sign(p.along)+','+Math.sign(p.across));
    }
  }
}
assert.equal(seen.size,4);
console.log({opening,centre,roadTop,underside});
const walker=await createWalker(route,contact);
const cases=[];
for(const [id,b] of piers.entries()){
  const a=b.yaw_deg*Math.PI/180,u=Math.cos(a),v=-Math.sin(a);
  const x=b.start[0]+u*b.width/2,z=b.start[1]+v*b.width/2;
  for(const [nx,nz,half] of [[u,v,b.width/2],[-u,-v,b.width/2],[-v,u,b.depth/2],[v,-u,b.depth/2]]){
    const edge=[x+half*nx,z+half*nz];
    for(const run of [false,true])for(const skew of [0,.28,-.28]){
      const feet=[edge[0]+.9*nx,-1.14,edge[1]+.9*nz];
      const heading=Math.fround(Math.atan2(nx+skew*nz,nz-skew*nx));
      cases.push({id,nx,nz,edge,skew,session:{run,feet,steps:Array(run?21:60).fill([1,heading])}});
    }
  }
}
const trace=spawnSync(grid,[path('walkHeader'),path('walkHeights')],{
  input:JSON.stringify(cases.map(c=>c.session)),encoding:'utf8'});
assert.equal(trace.status,0,trace.stderr);
const paths=JSON.parse(trace.stdout);
assert.equal(paths.length,96);
let peak=0,clearance=Infinity,worst;
for(const [i,{session:{feet,run,steps},edge,nx,nz,id,skew}] of cases.entries()){
  const prediction=new WalkPrediction(walker,1n,{applied:0n,x:feet[0],y:feet[1]+.008,z:feet[2]});
  const gap=(x,z)=>(x-edge[0])*nx+(z-edge[1])*nz;
  assert.equal(paths[i].length,steps.length);
  for(const [sx,,sz] of paths[i]){
    prediction.move({forward:1,right:0,heading:steps[0][1],run});
    const p=prediction.position;
    assert.equal(p.support,'collider/road');
    clearance=Math.min(clearance,gap(p.x,p.z),gap(sx,sz));
    const delta=Math.hypot(sx-p.x,sz-p.z);
    if(delta>peak){peak=delta;worst={id,i,run,skew,sx,sz,x:p.x,z:p.z};}
  }
  assert(gap(prediction.position.x,prediction.position.z)<.32);
}
console.log(JSON.stringify({triangles:shape.indices.length/3,approaches:paths.length,peak,clearance,worst}));
assert(clearance>=.299 && peak<.05);

// Cross under both portals and along the three unobstructed strips.
// Exercise the same original road triangles with continuous input.
const lanes=[];
for(const run of [false,true])for(const direction of [-1,1]){
  for(const offset of [null,-8.39,0,8.39]){
    const across=offset===null;
    const distance=across?22:26;
    const dx=direction*(across?-az:ax),dz=direction*(across?ax:az);
    const x=ox-122.13*ax-(offset??0)*az-dx*distance/2;
    const z=oz-122.13*az+(offset??0)*ax-dz*distance/2;
    const count=Math.round(60*distance/(run?4:1.4));
    const heading=Math.fround(Math.atan2(-dx,-dz));
    lanes.push({feet:[x,roadTop,z],steps:Array(count).fill([1,heading]),run});
  }
}
const travel=spawnSync(grid,[path('walkHeader'),path('walkHeights')],{
  input:JSON.stringify(lanes),encoding:'utf8',maxBuffer:4*1024*1024});
assert.equal(travel.status,0,travel.stderr);
const runs=JSON.parse(travel.stdout);
assert.equal(runs.length,lanes.length);
let drift=0,detail;
for(const [i,{feet:[x,y,z],steps,run}] of lanes.entries()){
  const prediction=new WalkPrediction(walker,1n,{applied:0n,x,y:y+.008,z});
  const heading=steps[0][1];
  assert.equal(runs[i].length,steps.length);
  for(const [j,[sx,,sz]] of runs[i].entries()){
    prediction.move({forward:1,right:0,heading,run});
    const p=prediction.position;
    assert.equal(p.support,'collider/road');
    const d=(j+1)*(run?4:1.4)/60;
    const tx=x-d*Math.sin(heading),tz=z-d*Math.cos(heading);
    const error=Math.max(Math.hypot(sx-tx,sz-tz),Math.hypot(p.x-tx,p.z-tz));
    if(error>drift){drift=error;detail={i,j,tx,tz,sx,sz,x:p.x,z:p.z};}
  }
}
console.log({crossings:runs.length,drift,detail});
assert(drift<.05);
