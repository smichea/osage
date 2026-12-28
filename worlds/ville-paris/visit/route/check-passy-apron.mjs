// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';

const [control,candidate,trace,stitched,terminals,island]=process.argv.slice(2);
const digest=data=>createHash('sha256').update(data).digest('hex');
const origin=[-171.43805647819946,-12.984889496293002];
const dx=-135.21992010752695-origin[0],dz=-55.81846722527448-origin[1];
const length=Math.hypot(dx,dz),u=dx/length,v=dz/length;
const ends=[
  [-149.54573224866493,-135.80072382929518,-123.32821916768664,-112.23486081580494,3],
  [-16.355012576645226,-194.81268743794018,-66.15632601595813,-138.55531977612364,3.6]
].map(([x,z,a,b,width])=>{
  const length=Math.hypot(x-a,z-b);
  return {x,z,width,u:(x-a)/length,v:(z-b)/length};
});
async function inspect(manifest){
  const bytes=readFileSync(manifest);
  assert.equal(basename(manifest),digest(bytes)+'.json');
  const {files}=JSON.parse(bytes);
  const path=k=>join(dirname(dirname(manifest)),files[k].path);
  function read(k){
    const data=readFileSync(path(k));
    assert.equal(digest(data),files[k].sha256);
    return data;
  }
  const visual=read('visual');
  const loader=new GLTFLoader().register(()=>({name:'geometryOnly',loadTexture:async()=>new T.Texture()}));
  const {scene}=await loader.parseAsync(visual.buffer.slice(visual.byteOffset,visual.byteOffset+visual.length),'');
  const avenue=[],road=[];
  scene.traverse(m=>{if(m.isMesh && m.userData.name==='collider/road')road.push(m)});
  assert.equal(road.length,1);
  scene.traverse(m=>{if(m.isMesh && m.userData.name==='visual/Passy-avenue')avenue.push(m)});
  assert.equal(avenue.length,1);
  assert.ok(avenue[0].material.isMeshStandardMaterial);
  const contact=JSON.parse(read('contact'));
  assert.equal(contact.scene_sha256,digest(visual));
  const header=JSON.parse(read('walkHeader')),grid=read('walkHeights');
  const samples=points=>spawnSync(trace,[path('walkHeader'),path('walkHeights')],{
    input:JSON.stringify({points}),encoding:'utf8'});
  const run=samples([origin,[origin[0]-.95*u,origin[1]-.95*v]]);
  assert.equal(run.status,0,run.stderr);
  if(terminals && (manifest===stitched || manifest===terminals)){
    const extra=samples(ends.flatMap(({x,z,u,v})=>[[x,z],[x+.95*u,z+.95*v]]));
    assert.equal(extra.status,0,extra.stderr);
    const stop=manifest===terminals?[true,-.65]:[false,null];
    assert.deepEqual(JSON.parse(extra.stdout),[stop,[false,null],stop,[false,null]]);
  }
  if(manifest===island){
    const stop=[-478.06268493323387,527.5809333734411];
    const end=samples([stop,[stop[0]-1,stop[1]+1]]);
    assert.equal(end.status,0,end.stderr);
    assert.deepEqual(JSON.parse(end.stdout),[[true,-4.735],[false,null]]);
    const ramps=[];
    scene.traverse(m=>{if(m.isMesh && m.userData.name==='collider/cygnes')ramps.push(m)});
    assert.equal(ramps.length,1);
    for(const m of [road[0],ramps[0]]){
      const shape=contact.shapes.find(s=>s.name===m.userData.name);
      prefix(shape.indices,m.geometry.index.array,0);
      prefix(shape.positions,m.geometry.attributes.position.array,0);
    }
  }
  return {mesh:avenue[0],road:road[0],shapes:contact.shapes,header,grid,support:JSON.parse(run.stdout)};
}
const a=await inspect(control),b=await inspect(candidate);
const before=a.mesh.geometry,after=b.mesh.geometry;
function prefix(old,next,extra){
  assert.equal(next.length,old.length+extra);
  assert.ok(old.every((value,i)=>value===next[i]));
}
for(const key of ['position','normal','color']){
  const attr=before.attributes[key];
  prefix(attr.array,after.attributes[key].array,18*attr.itemSize);
}
prefix(before.index.array,after.index.array,48);
const pos=after.attributes.position.array;
for(let i=0;i<9;i++){
  const source=i===8?31:i*4;
  for(let k=0;k<3;k++)assert.equal(pos[pos.length-27+i*3+k],pos[source*3+k]);
}
assert.equal(a.shapes.length,b.shapes.length);
let matched=0;
for(const [i,s] of a.shapes.entries()){
  const t=b.shapes[i];
  assert.equal(t.name,s.name);
  if(s.name!=='collider/passy-avenue'){
    assert.ok(JSON.stringify(s)===JSON.stringify(t),s.name);
    continue;
  }
  matched++;
  prefix(s.positions,t.positions,27);
  prefix(s.indices,t.indices,48);
  for(let j=1;j<=48;j++)for(let k=0;k<3;k++)
    assert.equal(t.positions[t.indices.at(-j)*3+k],pos[after.index.array.at(-j)*3+k]);
}
assert.equal(matched,1);
assert.ok(JSON.stringify(a.header)===JSON.stringify(b.header));
const {cell,columns,rows,origin:[x,z]}=a.header;
const base=2*Math.ceil(columns*rows/64);
const offset=(buf,i)=>base+256*buf.readUInt16LE(2*(i>>6))+4*(i%64);
let added=0;
for(let i=0;i<columns*rows;i++){
  const px=x+(i%columns+.5)*cell-origin[0],pz=z+(Math.floor(i/columns)+.5)*cell-origin[1];
  const along=px*u+pz*v,inside=along>=-.75 && along<=0 && Math.abs(px*v-pz*u)<=3.6;
  const left=offset(a.grid,i),right=offset(b.grid,i);
  if(inside)assert.equal(b.grid.readFloatLE(right),Math.fround(-.65));
  if(a.grid.readUInt32LE(left)===b.grid.readUInt32LE(right))continue;
  assert.ok(inside && Number.isNaN(a.grid.readFloatLE(left)),String(i));
  added++;
}
assert.ok(added>0);
assert.deepEqual(a.support,[[false,null],[false,null]]);
assert.deepEqual(b.support,[[true,-.65],[false,null]]);
console.log({added,cells:columns*rows,triangles:16,support:b.support});

if(stitched){
  const c=await inspect(stitched);
  assert.ok(c.grid.equals(b.grid));
  assert.deepEqual(c.header,b.header);
  assert.deepEqual(c.support,b.support);
  assert.equal(c.shapes.length,b.shapes.length);
  // Only the triangulation changes inside this flat, uniformly coloured patch.
  const next=c.mesh.geometry;
  for(const key of ['position','normal','color'])
    prefix(after.attributes[key].array,next.attributes[key].array,0);
  const old=after.index.array,updated=next.index.array,start=2910*3;
  assert.equal(old.length,updated.length);
  assert.ok(old.every((v,i)=>(i>=start && i<start+24) || v===updated[i]));
  function perimeter(ids){
    const edges=new Set();
    const key=i=>pos.slice(3*i,3*i+3).join();
    for(let i=start;i<start+24;i+=3){
      const [a,b,c]=Array.from(ids.slice(i,i+3));
      const vertices=[a,b,c].map(j=>new T.Vector3().fromBufferAttribute(next.attributes.position,j));
      assert.equal(new T.Triangle(...vertices).getNormal(new T.Vector3()).y,1);
      for(const [x,y] of [[a,b],[b,c],[c,a]]){
        const edge=key(x)+'/'+key(y);
        assert.ok(!edges.has(edge));
        if(!edges.delete(key(y)+'/'+key(x)))edges.add(edge);
      }
    }
    return edges;
  }
  assert.deepEqual(perimeter(old),perimeter(updated));
  for(const [i,s] of b.shapes.entries()){
    if(s.name==='collider/passy-avenue'){
      const t=c.shapes[i];
      assert.equal(t.indices.length,s.indices.length);
      for(let j=0;j<t.indices.length;j++)for(let k=0;k<3;k++){
        const expected=j>=2294*3 && j<2302*3 ? pos[updated[start+j-2294*3]*3+k] : s.positions[s.indices[j]*3+k];
        assert.equal(t.positions[t.indices[j]*3+k],expected);
      }
      continue;
    }
    if(s.name!=='collider/road')assert.ok(JSON.stringify(s)===JSON.stringify(c.shapes[i]),s.name);
  }
  const deck=c.shapes.find(s=>s.name==='collider/road');
  const g=c.road.geometry;
  assert.equal(g.index.count,897);
  prefix(deck.indices,g.index.array,0);
  prefix(deck.positions,g.attributes.position.array,0);
  assert.equal(g.attributes.normal.count,g.attributes.position.count);
  for(let i=0;i<g.index.count;i+=3){
    const vertices=[0,1,2].map(j=>new T.Vector3().fromBufferAttribute(g.attributes.position,g.index.getX(i+j)));
    const n=new T.Triangle(...vertices).getNormal(new T.Vector3());
    for(let j=0;j<3;j++)
      assert.ok(n.distanceTo(new T.Vector3().fromBufferAttribute(g.attributes.normal,g.index.getX(i+j)))<1e-6);
  }
  console.log({deckTriangles:g.index.count/3});

  if(terminals){
    const d=await inspect(terminals);
    assert.deepEqual(d.header,c.header);
    const mesh=d.mesh.geometry;
    for(const key of ['position','normal','color'])
      prefix(next.attributes[key].array,mesh.attributes[key].array,28*next.attributes[key].itemSize);
    prefix(next.index.array,mesh.index.array,72);
    assert.equal(c.shapes.length,d.shapes.length);
    for(const [i,s] of c.shapes.entries()){
      const t=d.shapes[i];
      if(s.name!=='collider/passy-avenue'){
        assert.ok(JSON.stringify(s)===JSON.stringify(t),s.name);
        continue;
      }
      prefix(s.positions,t.positions,42);
      prefix(s.indices,t.indices,72);
      for(let j=1;j<=72;j++)for(let k=0;k<3;k++)
        assert.equal(t.positions[t.indices.at(-j)*3+k],mesh.attributes.position.array[mesh.index.array.at(-j)*3+k]);
    }
    const counts=[0,0];
    for(let i=0;i<columns*rows;i++){
      const left=offset(c.grid,i),right=offset(d.grid,i);
      const px=x+(i%columns+.5)*cell,pz=z+(Math.floor(i/columns)+.5)*cell;
      const cut=ends.findIndex(({x,z,u,v,width})=>{
        const along=(px-x)*u+(pz-z)*v;
        return along>=0 && along<=.75 && Math.abs((px-x)*v-(pz-z)*u)<=width;
      });
      if(cut>=0)assert.equal(d.grid.readFloatLE(right),Math.fround(-.65));
      if(c.grid.readUInt32LE(left)===d.grid.readUInt32LE(right))continue;
      assert.ok(cut>=0 && Number.isNaN(c.grid.readFloatLE(left)),String(i));
      counts[cut]++;
    }
    assert.ok(counts.every(n=>n>0));
    console.log({terminalCells:counts});
    if(island){
      const e=await inspect(island);
      const deck=e.shapes.find(s=>s.name==='collider/road');
      const path=e.shapes.find(s=>s.name==='collider/cygnes');
      const old=d.shapes.find(s=>s.name==='collider/road');
      const vertex=(shape,i)=>shape.positions.slice(3*shape.indices[i],3*shape.indices[i]+3);
      assert.equal(deck.indices.length,old.indices.length+6);
      for(let j=0;j<old.indices.length;j++){
        if(j<9 || j>=12)assert.deepEqual(vertex(deck,j<9?j:j+6),vertex(old,j));
      }
      const edge=[vertex(old,10),vertex(path,0),vertex(path,5),vertex(old,11)];
      for(let j=0;j<3;j++){
        assert.deepEqual(vertex(deck,9+3*j),edge[j]);
        assert.deepEqual(vertex(deck,10+3*j),edge[j+1]);
        assert.deepEqual(vertex(deck,11+3*j),vertex(old,9));
      }
      for(const s of d.shapes)if(s.name!=='collider/road')
        assert.deepEqual(e.shapes.find(t=>t.name===s.name),s);
      const h=e.header;
      assert.equal(h.cell,cell);
      assert.equal(h.origin[1],z);
      assert.equal(h.height_encoding,'blocks64-v1');
      const shift=(x-h.origin[0])/cell;
      assert.ok(Number.isInteger(shift) && shift>=0 && shift+columns<=h.columns && rows<=h.rows);
      const wideBase=2*Math.ceil(h.columns*h.rows/64);
      let retained=0;
      for(let i=0;i<columns*rows;i++){
        const left=offset(d.grid,i);
        if(!Number.isFinite(d.grid.readFloatLE(left)))continue;
        const j=shift+i%columns+Math.floor(i/columns)*h.columns;
        const right=wideBase+256*e.grid.readUInt16LE(2*(j>>6))+4*(j%64);
        assert.equal(d.grid.readUInt32LE(left),e.grid.readUInt32LE(right),String(i));
        retained++;
      }
      assert.ok(retained>0);
      console.log({retained,shift,islandDeck:deck.indices.length/3});
    }
  }
}
