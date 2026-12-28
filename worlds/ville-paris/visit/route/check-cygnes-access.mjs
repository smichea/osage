// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import {islandPath} from './cygnes-path.mjs';
import {createWalker} from './walker.js';

const manifest=process.argv[2], raw=await readFile(manifest);
const sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(basename(manifest),sha(raw)+'.json');
const {files}=JSON.parse(raw);
async function read(role,source=manifest,records=files) {
  const record=records[role], data=await readFile(join(dirname(dirname(source)),record.path));
  assert.equal(sha(data),record.sha256);
  return role==='walkHeights'?data:JSON.parse(data);
}
const [route,contact,grid,heights]=await Promise.all(['route','contact','walkHeader','walkHeights'].map(role=>read(role)));
assert.equal(route.scene_sha256,files.visual.sha256);
const cells=grid.rows*grid.columns;
const table=2*Math.ceil(cells/64);
function offset(id){
  if(!grid.height_encoding)return id*4;
  return table+256*heights.readUInt16LE(2*Math.floor(id/64))+4*(id%64);
}
if(grid.height_encoding){
  assert.equal(grid.height_encoding,'blocks64-v1');
  assert.equal((heights.length-table)%256,0);
  assert(heights.length<1024*1024);
  const control=process.argv[3],source=await readFile(control);
  assert.equal(basename(control),sha(source)+'.json');
  const records=JSON.parse(source).files;
  const dense=await read('walkHeights',control,records);
  assert.equal(dense.length,cells*4);
  const {height_encoding,...header}=grid;
  assert.deepEqual(header,await read('walkHeader',control,records));
  for(const role of Object.keys(records))
    if(!['walkHeights','walkHeader'].includes(role))assert.deepEqual(files[role],records[role]);
  for(let id=0;id<cells;id+=64){
    const start=offset(id),length=Math.min(64,cells-id)*4;
    assert(heights.subarray(start,start+length).equals(dense.subarray(4*id,4*id+length)));
  }
}else assert.equal(heights.length,cells*4);
const floor=contact.shapes.find(n=>n.name==='collider/cygnes');
assert(floor && route.support_ids.includes('cygnes'));
const {path,u,v,entrance}=islandPath(route);
const walker=await createWalker(route,contact);
let p=walker.move(0,0),length=0,maxError=0,steps=0;
const supports=[];
for(const [x,z] of [...path.slice(1),...path.slice(0,-1).reverse()]){
  const distance=()=>Math.hypot(x-p.x,z-p.z);
  const limit=Math.ceil(distance()*60)+120;
  for(let i=0;distance()>.025;i++){
    assert(i<limit,JSON.stringify({stuck:p,x,z,steps}));
    const prev=p,scale=1.4/60/distance();
    p=walker.move((x-p.x)*scale,(z-p.z)*scale);
    steps++;
    length+=Math.hypot(p.x-prev.x,p.z-prev.z);
    assert(p.support && Math.abs(p.clearance)<.09,JSON.stringify({p,steps}));
    if(supports.at(-1)!==p.support)supports.push(p.support);
    const col=Math.floor((p.x-grid.origin[0])/grid.cell),row=Math.floor((p.z-grid.origin[1])/grid.cell);
    for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
      const height=heights.readFloatLE(offset((row+dz)*grid.columns+col+dx));
      assert(Number.isFinite(height),JSON.stringify({p,steps,col,row,dx,dz}));
      if(!dx&&!dz)maxError=Math.max(maxError,Math.abs(height-p.y));
    }
  }
}
assert.deepEqual(supports,['collider/road','collider/cygnes','collider/road']);
assert(length>1500 && maxError<.09,JSON.stringify({length,maxError}));
const lateral=[];
for(const sign of [-1,1]){
  const x=(entrance[0]+path[3][0])/2,z=(entrance[1]+path[3][1])/2;
  walker.reset({x,y:-2.90,z});
  for(let i=0;i<180;i++){
    p=walker.move(sign*u*1.4/60,sign*v*1.4/60);
    assert.equal(p.support,'collider/cygnes');
  }
  const travel=sign*((p.x-x)*u+(p.z-z)*v);
  assert(travel>1.3 && travel<1.95,JSON.stringify({p,travel}));
  lateral.push(travel);
}
console.log(JSON.stringify({steps,length,maxError,supports,lateral}));

// Both sweep attempts must respect a wall or a low ceiling across the ascent.
const uphill=[];
const a=path[3],b=entrance,span=Math.hypot(b[0]-a[0],b[1]-a[1]);
const dx=(b[0]-a[0])/span,dz=(b[1]-a[1])/span;
const centre={x:(a[0]+b[0])/2,y:-2.90,z:(a[1]+b[1])/2};
for(const barrier of ['clear','wall','ceiling']){
  const mesh=structuredClone(contact);
  if(barrier!=='clear'){
    const corners=barrier==='wall'?
      [[1,-.2,-2],[1,2,-2],[1,2,2],[1,-.2,2]]:
      [[.5,2,-2],[3,2,-2],[3,2,2],[.5,2,2]];
    const positions=corners.flatMap(([along,h,side])=>
      [centre.x+along*dx+side*dz,centre.y+h,centre.z+along*dz-side*dx]);
    mesh.shapes.push({name:'collider/obstruction',positions,indices:[0,1,2,0,2,3,2,1,0,3,2,0]});
  }
  const probe=await createWalker(route,mesh);
  probe.reset(centre);
  for(let i=0;i<120;i++){
    p=probe.move(dx*1.4/60,dz*1.4/60);
    assert.equal(p.support,'collider/cygnes');
  }
  const travel=(p.x-centre.x)*dx+(p.z-centre.z)*dz;
  uphill.push({barrier,travel});
  assert(travel>0 && (barrier==='clear'?travel>2.4:travel<(barrier==='wall'?1:1.6)),JSON.stringify(uphill));
}
console.log(JSON.stringify(uphill));
