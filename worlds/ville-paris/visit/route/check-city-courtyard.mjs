// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {deflateSync,inflateSync} from 'node:zlib';
import * as T from 'three';
import {loadCityAtlas} from './city-skyline.mjs';

const path=process.argv[2],report=JSON.parse(await readFile(path));
const hash=data=>createHash('sha256').update(data).digest('hex');
const read=(layer,key)=>readFile(join(dirname(path),layer,key));
const material=new T.MeshBasicMaterial(),crossingMaterial=new T.MeshBasicMaterial({vertexColors:true});
const outside=[1e5,1e5,1e5,1e5],near=[1100,-870,1100,-870];
function open(courtyard,override,windowXZ=near) {
  const header=Buffer.from(JSON.stringify({...report,courtyard}));
  return loadCityAtlas({inventory:hash(header),material,crossingMaterial,windowXZ,
    read:(layer,key)=>!layer?header:override && key===courtyard.sha256+'.z'?override:read(layer,key)});
}
const page=report.courtyard;
assert.equal(report.layers.courtyard.features,4);
assert.ok(page.bytes<500000);
const atlas=await open(page,undefined,outside);
const control=await open();
assert.ok(await atlas.update(near));
const mesh=atlas.group.children.find(m=>m.userData.crossing?.kind==='courtyard');
const geometry=mesh.geometry;
assert.equal(geometry.index.count,16178*3);
assert.equal(geometry.groups.length,3);
assert.equal(geometry.groups.reduce((n,g)=>n+g.count,0),geometry.index.count);
// Only the outward glass quads have nonzero trim coordinates. Verify
// that positive U means right when facing each actual triangle.
const {uv,position}=geometry.attributes;
const vertex=i=>new T.Vector3().fromBufferAttribute(position,i);
const hits=new Map();
for(let k=geometry.groups[2].start;k<geometry.index.count;k+=3) {
  const ids=[0,1,2].map(j=>geometry.index.getX(k+j));
  if(!ids.some(i=>uv.getY(i))) continue;
  const [a,b,c]=ids.map(vertex);
  const normal=new T.Triangle(a,b,c).getNormal(new T.Vector3());
  const right=new T.Vector3(0,1,0).cross(normal);
  const code=Math.floor(uv.getY(ids[0])*.5);
  assert.ok(code>=1 && code<=42);
  hits.set(code,(hits.get(code)??0)+1);
  for(const i of ids) {
    assert.equal(Math.floor(uv.getY(i)*.5),code);
    const delta=vertex(i).sub(a);
    assert.ok(Math.abs(delta.dot(right)-uv.getX(i)+uv.getX(ids[0]))<.001);
    assert.ok(Math.abs(delta.y-uv.getY(i)+uv.getY(ids[0]))<.001);
  }
}
assert.equal(hits.size,42);
assert.ok([...hits.values()].every(count=>count===2));
const buffers=atlas.snapshot().buffers-control.snapshot().buffers;
assert.equal(buffers,geometry.index.array.byteLength+geometry.attributes.position.count*32+2*256*256*4);
assert.deepEqual(mesh.material.slice(1).map(m=>hash(m.map.image.data)),[
  'dbaf84c0f4f42122952c3729719d88eebc1c3773a8e429564b1e3dc23d7f672a',
  '414230100d344ae40231c74322a76069ffa4eac7e6081f4163581811e3849b45']);
let disposed=0;
for(const item of [geometry,...mesh.material.slice(1).flatMap(m=>[m,m.map])])
  item.addEventListener('dispose',()=>disposed++);
assert.ok(await atlas.update(outside));
assert.equal(disposed,5);
atlas.dispose();
control.dispose();
await assert.rejects(open({...page,visit:'other'}),/invalid courtyard page/);
const rows=JSON.parse(inflateSync(await read('crossing',page.sha256+'.z')));
const pane=rows.find(([id,colour])=>id==='furnish/courtyard-casements' && colour.join()==='0.17,0.28,0.32');
pane[2][17][1]-=.1;
const broken=deflateSync(JSON.stringify(rows));
await assert.rejects(open({...page,sha256:hash(broken),bytes:broken.length},broken),/invalid courtyard pane/);
pane[2][17][1]+=.1;
rows[0][5].pop();
const bad=deflateSync(JSON.stringify(rows));
await assert.rejects(open({...page,sha256:hash(bad),bytes:bad.length},bad),/invalid courtyard UVs/);
material.dispose();
crossingMaterial.dispose();
console.log({buffers,disposed,triangles:page.triangles,bytes:page.bytes});
