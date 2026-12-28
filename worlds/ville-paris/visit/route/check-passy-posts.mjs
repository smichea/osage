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
const barriers=load('walkHeader').street_barriers;
const contact=load('contact');
const walker=await createWalker(load('route'),contact);
const batch=contact.shapes.find(s=>s.name==='collider/passy-kerbs');
const posts=barriers.filter(b=>b.depth>.05 && b.depth<1);
assert.equal(posts.length,21);
// Compare browser clearance to the actual base quad. The oriented
// server box encloses a slightly skewed pavement-aligned mesh.
const faces=batch.indices.slice(-posts.length*4*36);
for(const index of batch.indices.slice(0,-faces.length))assert(batch.positions[3*index+1]<=-.5);
function distanceToQuad(quad,px,pz){
  let nearest=Infinity,left=false,right=false;
  for(let i=0;i<4;i++){
    const [x,z]=quad[i],[u,v]=quad[(i+1)%4];
    const dx=u-x,dz=v-z;
    const cross=dx*(pz-z)-dz*(px-x);
    left ||= cross>0;
    right ||= cross<0;
    const t=Math.max(0,Math.min(1,((px-x)*dx+(pz-z)*dz)/(dx*dx+dz*dz)));
    nearest=Math.min(nearest,Math.hypot(px-x-t*dx,pz-z-t*dz));
  }
  return left && right?nearest:0;
}
const cases=[];
for(const [id,b] of posts.entries()){
  const a=b.yaw_deg*Math.PI/180,u=Math.cos(a),v=-Math.sin(a);
  const x=b.start[0]+u*b.width/2,z=b.start[1]+v*b.width/2;
  // S6 emits one side up to and including its signal, then the other.
  const side=id<10?1:-1;
  const quad=[0,1,2,5].map(k=>{
    const i=faces[id*4*36+k];
    return [batch.positions[3*i],batch.positions[3*i+2]];
  });
  assert(distanceToQuad(quad,x,z)===0);
  const clearance=(px,pz)=>Math.hypot(
    Math.max(0,Math.abs((px-x)*u+(pz-z)*v)-b.width/2),
    Math.max(0,Math.abs((pz-z)*u-(px-x)*v)-b.depth/2));
  for(const run of [false,true])for(const sign of [-1,1])for(const mode of ['turn','graze','clear']){
    const offset=side*(mode==='turn'?0:b.depth/2+(mode==='graze'?.26:.35));
    const feet=[x-sign*.65*u-offset*v,-.5,z-sign*.65*v+offset*u];
    const forward=sign*(mode==='turn'?.9:1),outward=side*Math.sqrt(1-forward*forward);
    const heading=Math.fround(Math.atan2(-(forward*u-outward*v),-(forward*v+outward*u)));
    cases.push({id,sign,mode,quad,clearance,u,v,x,z,heading,session:{
      run,feet,steps:Array(run?21:60).fill([1,heading])}});
  }
}
const input=JSON.stringify(cases.map(c=>c.session));
const trace=spawnSync(grid,[header,heights],{input,encoding:'utf8'});
assert.equal(trace.status,0,trace.stderr);
const paths=JSON.parse(trace.stdout);
assert.equal(paths.length,cases.length);
const results=cases.map(({id,sign,mode,quad,clearance,u,v,x,z,heading,session},index)=>{
  const {feet,steps,run}=session;
  const positions=paths[index];
  assert.equal(positions.length,steps.length);
  const prediction=new WalkPrediction(walker,1n,{applied:0n,x:feet[0],y:-.492,z:feet[2]});
  let meshGap=Infinity,boxGap=Infinity,peak=0,end=0,along=0,server=0,unsupported=0;
  for(const [sx,,sz] of positions){
    prediction.move({forward:1,right:0,heading,run});
    const p=prediction.position;
    assert([p.x,p.z,sx,sz].every(Number.isFinite));
    if(!p.support || Math.abs(p.clearance)>.09)unsupported++;
    boxGap=Math.min(boxGap,clearance(sx,sz));
    meshGap=Math.min(meshGap,distanceToQuad(quad,p.x,p.z));
    end=Math.hypot(sx-p.x,sz-p.z);
    peak=Math.max(peak,end);
    along=sign*((p.x-x)*u+(p.z-z)*v);
    server=sign*((sx-x)*u+(sz-z)*v);
  }
  const row={id,sign,mode,run,meshGap,boxGap,peak,end,along,server,unsupported};
  console.log(JSON.stringify(row));
  return row;
});
assert.equal(results.length,252);
for(const run of [false,true])for(const mode of ['turn','graze','clear']){
  const rows=results.filter(r=>r.mode===mode && r.run===run);
  const failed=rows.filter(r=>r.peak>.05 || r.along<.15 || r.server<.15 || r.unsupported || r.meshGap<.299 || r.boxGap<.299
    || (mode==='clear' && (Math.abs(r.along-.75)>.005 || Math.abs(r.server-.75)>.005)));
  console.log(JSON.stringify({mode,run,cases:rows.length,peak:Math.max(...rows.map(r=>r.peak)),
    meshGap:Math.min(...rows.map(r=>r.meshGap)),boxGap:Math.min(...rows.map(r=>r.boxGap)),failed:failed.length}));
  if(failed.length)process.exitCode=1;
}
