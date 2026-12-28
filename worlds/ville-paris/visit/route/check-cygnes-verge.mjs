// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {dirname,join,basename} from 'node:path';
import * as THREE from 'three';
import {crownViews,prepareCrowns,upstreamRoots,upstreamCards} from './cygnes-cards.js';
import {rasterCrown} from './cygnes-raster.js';
import {islandStairs} from './cygnes-stairs.js';
import {cygnesGirders,bridgeLattice} from './cygnes-girders.js';
import {cygnesBark,cygnesCoping,cygnesStone,cygnesGrove,cygnesVerge,visitConditions} from './conditions.js';

const manifest=process.argv[2],bytes=readFileSync(manifest);
const hash=data=>createHash('sha256').update(data).digest('hex');
assert.equal(basename(manifest),hash(bytes)+'.json');
const {files:{visual}}=JSON.parse(bytes);
const glb=readFileSync(join(dirname(dirname(manifest)),visual.path));
assert.equal(hash(glb),visual.sha256);
const end=20+glb.readUInt32LE(12);
const doc=JSON.parse(glb.subarray(20,end));
function attribute(key){
  const a=doc.accessors[key],b=doc.bufferViews[a.bufferView];
  const Type={5121:Uint8Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array}[a.componentType];
  const stride=a.type==='VEC3'?3:a.type==='VEC4'?4:1;
  assert(!b.byteStride);
  return new THREE.BufferAttribute(new Type(glb.buffer,
    glb.byteOffset+end+8+(b.byteOffset??0)+(a.byteOffset??0),stride*a.count),stride,a.normalized);
}
function mesh(name){
  const node=doc.nodes.find(n=>n.name===name);
  const primitive=doc.meshes[node.mesh].primitives[0];
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',attribute(primitive.attributes.POSITION));
  if(primitive.attributes.COLOR_0!==undefined)geometry.setAttribute('color',attribute(primitive.attributes.COLOR_0));
  if(primitive.attributes.NORMAL!==undefined)geometry.setAttribute('normal',attribute(primitive.attributes.NORMAL));
  geometry.setIndex(attribute(primitive.indices));
  const result=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial());
  result.userData=node.extras??{};
  result.material.name=doc.materials[primitive.material].name;
  return result;
}
const roots=doc.nodes.filter(n=>n.name?.startsWith('visual/Cygnes-tree-'))
  .map(n=>({position:new THREE.Vector3(...n.translation)}));
const ground=mesh('visual/Cygnes'),walk=mesh('collider/cygnes'),wall=mesh('collider/cygnes-wall');
function checkGirders(){
  const rail=mesh('visual/Cygnes-rail'),batch=cygnesGirders(rail);
  assert(batch.isInstancedMesh && batch.count===59);
  assert.equal(batch.geometry.groups.length,0);
  const panelTriangles=batch.count*batch.geometry.index.count/3;
  assert(panelTriangles<20000);
  const deck=mesh('collider/road'),top=rail.geometry.attributes.position.getY(48);
  const point=i=>new THREE.Vector3().fromBufferAttribute(rail.geometry.attributes.position,i);
  const along=point(72).sub(point(48)).normalize();
  const out=new THREE.Vector3().crossVectors(along,new THREE.Vector3(0,1,0));
  const centre=point(48).lerp(point(72),.5);
  const matrix=new THREE.Matrix4(),v=new THREE.Vector3();
  const ranges=[];
  for(let i=0;i<batch.count;i++){
    batch.getMatrixAt(i,matrix);
    assert(matrix.determinant()>0);
    const pos=batch.geometry.attributes.position;
    let left=Infinity,right=-Infinity;
    for(let j=0;j<pos.count;j++){
      v.fromBufferAttribute(pos,j).applyMatrix4(matrix).sub(centre);
      assert(v.y<0 && v.y>=-1.6);
      assert(v.dot(out)>=-.003 && v.dot(out)<.19);
      left=Math.min(left,v.dot(along));
      right=Math.max(right,v.dot(along));
    }
    assert(right<=-2.199 || left>=2.199);
    ranges.push([left,right]);
  }
  ranges.sort((a,b)=>a[0]-b[0]);
  assert(Math.abs(ranges[0][0]-point(0).sub(centre).dot(along))<.001);
  assert(Math.abs(ranges.at(-1)[1]-point(27).sub(centre).dot(along))<.001);
  for(let i=1;i<ranges.length;i++){
    const gap=ranges[i][0]-ranges[i-1][1];
    assert(Math.abs(gap-(i===50?4.4:0))<.001);
  }
  const edge=deck.geometry.attributes.position,heights=[];
  for(let i=0;i<edge.count;i++){
    v.fromBufferAttribute(edge,i).sub(centre);
    if(Math.abs(v.dot(out))<.001 && Math.abs(v.dot(along)-ranges[0][0])<.001)
      heights.push(v.y+centre.y);
  }
  assert(Math.abs(Math.max(...heights)-top)<.001 && Math.abs(Math.min(...heights)-top+1.6)<.001);
  const iron=mesh('visual/viaduct'),lattice=bridgeLattice(rail,iron);
  const corners=iron.geometry.attributes.position;
  const station=i=>new THREE.Vector3().fromBufferAttribute(corners,i).sub(centre).dot(along);
  function railHeight(s){
    for(let i=0;i<240;i+=24){
      const a=station(i+4),b=station(i+7);
      if(s<=b+.0001 || i===216)
        return THREE.MathUtils.lerp(corners.getY(i+4),corners.getY(i+7),(s-a)/(b-a));
    }
  }
  assert(lattice?.isInstancedMesh);
  assert.equal(lattice.geometry.groups.length,0);
  const triangles=lattice.count*lattice.geometry.index.count/3;
  assert(triangles<20000);
  const sides=[0,0],extents=[[Infinity,-Infinity],[Infinity,-Infinity]];
  for(let i=0;i<lattice.count;i++){
    lattice.getMatrixAt(i,matrix);
    assert(matrix.determinant()>0);
    const p=lattice.geometry.attributes.position;
    let region;
    for(let j=0;j<p.count;j++){
      v.fromBufferAttribute(p,j).applyMatrix4(matrix).sub(centre);
      const d=-v.dot(out),side=d>12?1:0,s=v.dot(along);
      assert(Math.abs(d-(side?24.45:.25))<.075);
      assert(side || Math.abs(s)>2);
      const zone=side?0:Math.sign(s);
      region??=zone;
      assert.equal(zone,region);
      const below=railHeight(s)-v.y-centre.y;
      assert(below>0 && below<.82,JSON.stringify({i,s,d,below}));
      sides[side]++;
      extents[side][0]=Math.min(extents[side][0],s);
      extents[side][1]=Math.max(extents[side][1],s);
    }
  }
  for(const [a,b] of extents)assert(b-a>260 && b-a<261);
  console.log({panels:batch.count,panelTriangles,triangles,sides,extents});
  lattice.dispose();
  lattice.geometry.dispose();
  lattice.material.dispose();
  batch.geometry.dispose();
  batch.material.dispose();
  batch.dispose();
}
checkGirders();
function checkStairs(source){
  const g=source.clone();
  assert(islandStairs(g));
  assert.equal(g.userData.islandRisers,32);
  const position=g.attributes.position;
  const point=i=>new THREE.Vector3().fromBufferAttribute(position,i);
  const index=g.index.array,original=source.index.array;
  assert.deepEqual([...index.slice(0,original.length-6)],[...original.slice(6)]);
  assert.deepEqual(position.array.slice(0,source.attributes.position.array.length),source.attributes.position.array);
  const [a,b,c,d]=[0,1,2,5].map(point);
  const first=new THREE.Plane().setFromCoplanarPoints(a,b,c);
  const second=new THREE.Plane().setFromCoplanarPoints(a,c,d);
  const seam=new THREE.Plane().setFromCoplanarPoints(a,c,c.clone().add(new THREE.Vector3(0,1,0)));
  const side=seam.distanceToPoint(b);
  let peak=0,area=0,risers=0,treads=0;
  function sample(v){
    const floor=seam.distanceToPoint(v)*side>0?first:second;
    peak=Math.max(peak,Math.abs(floor.distanceToPoint(v)/floor.normal.y));
  }
  for(let i=original.length-6;i<index.length;i+=3){
    const tri=new THREE.Triangle(...Array.from(index.slice(i,i+3),point));
    const n=tri.getNormal(new THREE.Vector3());
    assert(tri.getArea()>1e-5 && n.y>=-1e-5);
    assert(n.dot(new THREE.Vector3().fromBufferAttribute(g.attributes.normal,index[i]))>.9999);
    if(n.y>.9999)treads++;
    if(Math.abs(n.y)<.00001){
      assert(n.dot(b.clone().sub(a))>0);
      risers++;
    }
    area+=tri.getArea()*n.y;
    // The error is affine on either side of the old diagonal. Check
    // all vertices and crossings, including the bevel diagonals.
    for(const edge of [[tri.a,tri.b],[tri.b,tri.c],[tri.c,tri.a]]){
      sample(edge[0]);
      const cut=seam.intersectLine(new THREE.Line3(...edge),new THREE.Vector3());
      if(cut)sample(cut);
    }
  }
  const plan=new THREE.Triangle(a,b,c).getArea()*first.normal.y+
    new THREE.Triangle(a,c,d).getArea()*second.normal.y;
  console.log({peak,area,plan,risers:risers/2,treads:treads/2});
  assert.equal(risers,64);
  assert.equal(treads,66);
  assert(peak<.09 && Math.abs(area-plan)<.0001);
  assert(point(source.attributes.position.count).equals(a));
  assert(point(position.count-2).equals(c));
  g.dispose();
}
checkStairs(walk.geometry);
const build=()=>cygnesVerge(ground,walk,wall,roots);
const {map,grass,surface}=build(),repeat=build();
assert.equal(ground.geometry.attributes.uv,undefined);
assert.deepEqual(surface.geometry.attributes.position.array,ground.geometry.attributes.position.array);
assert.deepEqual(map.image.data,repeat.map.image.data);
const pos=grass.geometry.attributes.position;
assert.deepEqual(pos.array,repeat.grass.geometry.attributes.position.array);
assert(pos.count>0 && pos.count<=40000*3);
assert.equal(pos.count%12,0);
const vector=(g,i)=>new THREE.Vector3().fromBufferAttribute(g.attributes.position,g.index.getX(i));
function triangles(g,count=g.index.count){
  const list=[];
  for(let i=0;i<count;i+=3){
    const tri=new THREE.Triangle(...[0,1,2].map(j=>vector(g,i+j).setY(0)));
    if(tri.getArea()>1e-8)list.push(tri);
  }
  return list;
}
const cap=triangles(ground.geometry,3*ground.userData.capTriangles);
const barriers=[...triangles(walk.geometry),...triangles(wall.geometry)];
const point=new THREE.Vector3(),y=vector(ground.geometry,0).y;
for(let i=0;i<pos.count;i++){
  point.fromBufferAttribute(pos,i);
  assert(i%3===2?point.y>y && point.y<y+.35:point.y===y);
  point.y=0;
  assert(cap.some(t=>t.containsPoint(point)),'outside bank at '+i);
  assert(!barriers.some(t=>t.containsPoint(point)),'inside path at '+i);
}
console.log({triangles:pos.count/3,tufts:pos.count/12,tile:hash(map.image.data)});

function checkCoping(){
  const stone=cygnesStone(1),original=ground.geometry.attributes.position.array.slice();
  const rim=cygnesCoping(ground,stone),g=rim.geometry;
  assert.equal(rim.material.map,stone);
  assert.equal(rim.material.bumpMap,stone);
  assert.deepEqual(ground.geometry.attributes.position.array,original);
  assert.equal(cygnesCoping({geometry:ground.geometry,userData:{...ground.userData,treesFirst:0}},stone),undefined);
  assert.equal(g.index.count,740*3);
  for(const attr of Object.values(g.attributes))assert(attr.array.every(Number.isFinite));
  const v=i=>new THREE.Vector3().fromBufferAttribute(g.attributes.position,i);
  const uv=i=>new THREE.Vector2().fromBufferAttribute(g.attributes.uv,i);
  // Separating axes for convex polygons projected onto the river plane.
  function separated(a,b){
    return a.some((p,i)=>{
      const q=a[(i+1)%a.length];
      const project=r=>(q.x-p.x)*(r.z-p.z)-(q.z-p.z)*(r.x-p.x);
      return Math.max(...a.map(project))<Math.min(...b.map(project)) ||
        Math.max(...b.map(project))<Math.min(...a.map(project));
    });
  }
  for(let i=0;i<37;i++){
    const start=40*i,next=40*((i+1)%37);
    const a=vector(ground.geometry,105+6*i+5),b=vector(ground.geometry,105+6*i+2);
    const d=b.clone().sub(a).normalize(),out=new THREE.Vector3(-d.z,0,d.x);
    for(let j=0;j<10;j++){
      const k=start+j*4,l=next+j*4;
      assert(v(k+3).equals(v(l)) && v(k+2).equals(v(l+1)));
      if(j<9)assert(v(k+1).equals(v(k+4)));
      assert(uv(k+1).y>uv(k).y && uv(k+3).x>uv(k).x);
      const n=new THREE.Vector3().fromBufferAttribute(g.attributes.normal,k);
      assert(Math.abs(n.length()-1)<1e-5);
      if(j===2)assert(n.y>.999);
      if(j>=7){
        assert(n.dot(out)>.999);
        assert(Math.abs(v(k).sub(a).dot(out)-.042)<.0001);
      }
    }
    const band=[0,16,19,3].map(k=>v(start+k).setY(0));
    const box=new THREE.Box3().setFromPoints(band);
    function clear(t){
      const tri=[t.a,t.b,t.c];
      assert(separated(band,tri)||separated(tri,band),'overlap at bank edge '+i);
    }
    barriers.forEach(clear);
    const t=new THREE.Triangle();
    for(let k=0;k<pos.count;k+=3){
      t.a.fromBufferAttribute(pos,k).setY(0);
      t.b.fromBufferAttribute(pos,k+1).setY(0);
      t.c.fromBufferAttribute(pos,k+2).setY(0);
      if(box.intersectsTriangle(t))clear(t);
    }
  }
  console.log({bankEdges:37,copingTriangles:g.index.count/3});
}
checkCoping();

function checkRimWeather(){
  globalThis.matchMedia=()=>({matches:false});
  globalThis.Option=class {};
  const scene=new THREE.Scene(),root=new THREE.Group(),stop=new AbortController();
  const select=Object.assign(new EventTarget(),{add(){}});
  const session={weather:{cloud:1,rainMmH:0,wetness:.5,sunX:0,sunY:1,sunZ:0,seconds:0}};
  const visit=visitConditions(scene,{shapes:[]},'day',select,stop.signal,undefined,session);
  scene.add(root);
  for(const name of ['visual/Cygnes','collider/cygnes','collider/cygnes-wall']){
    const node=mesh(name);
    node.userData.name=name;
    root.add(node);
  }
  for(const [i,tree] of roots.entries()){
    const node=new THREE.Mesh();
    node.userData.name='visual/Cygnes-tree-'+i;
    node.position.copy(tree.position);
    root.add(node);
  }
  visit.visual(root);
  const lamps=root.getObjectByName('Cygnes lanterns'),posts=root.getObjectByName('Cygnes lamp posts');
  const stairs=root.children.find(m=>m.userData.name==='collider/cygnes');
  const day=stairs.material;
  const wallPoint=i=>new THREE.Vector3().fromBufferAttribute(wall.geometry.attributes.position,i);
  let triangles=0;
  for(const batch of [posts,lamps]){
    assert(batch.isInstancedMesh && batch.count===4);
    assert.equal(batch.geometry.groups.length,0);
    triangles+=batch.geometry.index.count*batch.count/3;
    for(let i=0;i<4;i++){
      const m=new THREE.Matrix4();
      batch.getMatrixAt(i,m);
      const foot=new THREE.Vector3().setFromMatrixPosition(m);
      const k=i<2?0:32;
      const start=wallPoint(k+4).lerp(wallPoint(k+7),.5);
      const end=wallPoint(k+5).lerp(wallPoint(k+6),.5);
      assert(start.lerp(end,i%2===0?.24:.83).distanceTo(foot)<.00001);
    }
  }
  assert(triangles<=2500);
  assert.equal(scene.getObjectsByProperty('isPointLight',true).length,0);
  console.log({lanterns:lamps.count,triangles});
  const rim=root.getObjectByName('Cygnes limestone coping'),dry=rim.material;
  select.value='world';
  select.dispatchEvent(new Event('change'));
  const wet=rim.material;
  assert.notEqual(wet,dry);
  assert.equal(wet.map,dry.map);
  const camera=new THREE.PerspectiveCamera();
  for(const amount of [.5,.25,0]){
    session.weather={...session.weather,wetness:amount};
    visit.draw(camera);
    assert.equal(rim.material,wet);
    assert(Math.abs(wet.roughness-(.86-.58*amount))<1e-6);
    assert(Math.abs(wet.color.r-(1-.37*amount))<1e-6);
  }
  const choose=value=>{
    select.value=value;
    select.dispatchEvent(new Event('change'));
  };
  choose('night-rain');
  const wetNight=stairs.material;
  assert.equal(wetNight.roughness,.28);
  assert.equal(lamps.material.emissiveIntensity,2.4);
  choose('night');
  const night=stairs.material;
  assert.equal(night.roughness,.81);
  assert.notEqual(night,day);
  choose('day');
  assert.equal(stairs.material,day);
  assert.equal(lamps.material.emissiveIntensity,0);
  choose('night-rain');
  assert.equal(stairs.material,wetNight);
  assert.equal(wet.roughness,.28);
  const disposed=[dry,wet,dry.map,rim.geometry,night,wetNight,lamps,posts,
    lamps.geometry,posts.geometry,lamps.material,posts.material].map(item=>{
    let count=0;
    item.addEventListener('dispose',()=>count++);
    return ()=>count;
  });
  stop.abort();
  assert.equal(rim.parent,null);
  assert.equal(lamps.parent,null);
  assert.equal(posts.parent,null);
  assert(disposed.every(count=>count()===1));
  console.log('rim drying and teardown passed');
}
checkRimWeather();



// Undo a known radial offset from the authored trunk in cygnes.py.
const source=mesh('visual/Cygnes-tree-0');
{
  const {index,attributes:{color}}=source.geometry;
  const wood=i=>color.getX(index.getX(i))>=color.getY(index.getX(i));
  let trunks=0;
  for(let i=0;i<index.count;i+=3){
    assert.equal(wood(i),wood(i+1));
    assert.equal(wood(i),wood(i+2));
    if(wood(i))trunks++;
  }
  assert(trunks>0 && trunks<index.count/3);
  const tree=source.clone(),other=tree.clone(),base=tree.material=other.material=source.material.clone();
  base.vertexColors=true;
  const restore=cygnesBark([tree,other]);
  assert.equal(tree.material,other.material);
  assert.notEqual(tree.material,base);
  const shader={uniforms:{},vertexShader:'',fragmentShader:''};
  tree.material.onBeforeCompile(shader);
  const tile=shader.uniforms.barkTile.value;
  assert(tile.generateMipmaps && tile.image.data.length*4/3<350*1024);
  let disposed=0;
  for(const item of [tile,tree.material])item.addEventListener('dispose',()=>disposed++);
  restore();
  assert.equal(disposed,2);
  assert.equal(tree.material,base);
  assert.equal(other.material,base);
  console.log({trunks,leaves:index.count/3-trunks});
}
// Optional reference module from the same checkout before the change.
if(process.argv[3]){
  const paths={original:pathToFileURL(process.argv[3]),candidate:new URL('./cygnes-cards.js',import.meta.url)};
  const runs=[];
  source.geometry.computeBoundingBox();
  let reference;
  for(let i=0;i<8;i++){
    const order=Object.keys(paths);
    if(i%2)order.reverse();
    for(const label of order){
      const {crownViews:generate}=await import(paths[label].href+'?trial='+i);
      for(const phase of ['first','repeat']){
        const cpu=process.cpuUsage(),start=performance.now();
        const result=generate(source.geometry);
        const ms=performance.now()-start,usage=process.cpuUsage(cpu);
        const signature={texture:hash(result.map.image.data),views:result.views};
        reference??=signature;
        assert.deepEqual(signature,reference);
        result.map.dispose();
        runs.push({i,label,phase,ms,cpuMs:(usage.user+usage.system)/1000});
      }
    }
  }
  console.log(JSON.stringify({reference,runs}));
}
const grove=cygnesGrove(surface,source);
if(doc.nodes.some(n=>n.name==='visual/Eiffel-bank')){
  const bank=mesh('visual/Eiffel-bank'),rail=mesh('visual/Cygnes-rail'),tower=mesh('visual/Eiffel');
  tower.position.fromArray(doc.nodes.find(n=>n.name==='visual/Eiffel').translation);
  const bounds=source.geometry.boundingBox;
  const sites=upstreamRoots(bank,rail,tower,bounds);
  assert(sites.length>50 && sites.length<=66);
  assert.deepEqual(upstreamRoots(bank,rail,tower,bounds),sites);
  assert.deepEqual(upstreamRoots(undefined,rail,tower,bounds),[]);
  const planting=upstreamCards(sites,grove.views,surface.material);
  assert.equal(planting.material,surface.material);
  assert.equal(planting.geometry.index.count,sites.length*18);
  assert(!planting.castShadow);
  const ray=new THREE.Raycaster();
  bank.material.side=THREE.DoubleSide;
  ray.ray.direction.set(0,-1,0);
  let minGap=Infinity,worst=0;
  for(const [i,{root,matrix}] of sites.entries()){
    if(i)minGap=Math.min(minGap,root.distanceTo(sites[i-1].root));
    ray.ray.origin.copy(root).y+=10;
    const support=ray.intersectObject(bank)[0];
    assert(support);
    const foot=new THREE.Vector3(0,bounds.min.y,0).applyMatrix4(matrix);
    worst=Math.max(worst,support.point.distanceTo(foot));
    for(let k=0;k<12;k++){
      const id=i*12+k;
      assert.equal(planting.geometry.attributes.crownLayer.getX(id),1+Math.floor(k/4));
      assert.equal(planting.geometry.attributes.groveSlot.getX(id),0);
    }
  }
  assert(minGap>11 && worst<.001);
  console.log({upstream:sites.length,minGap,worst});
  planting.geometry.dispose();
}
const cards=surface.geometry.index.array.slice();
const original=ground.geometry.index.array.slice();
const first=ground.userData.treesFirst*3,stride=92*3;
const centres=[];
for(let i=first;i<original.length;i+=stride){
  const tree=centres.length+8,angle=tree*.73,radius=.22*(1+.16*Math.cos(tree));
  const root=vector(ground.geometry,i+6);
  root.x-=radius*Math.cos(angle);
  root.z-=radius*Math.sin(angle);
  const top=Math.max(...Array.from(original.subarray(i,i+stride),j=>ground.geometry.attributes.position.getY(j)));
  centres.push({root,top});
}
assert.equal(centres.length,110);
const {trees,update}=grove;
const before=performance.now();
const {map:atlas,views}=crownViews(source.geometry);
const elapsed=performance.now()-before;
const rgba=atlas.image.data;
assert.equal(rgba.length,3*256*256*4);
assert.equal(hash(rgba),'47ed9633c43f6e2f56ff9f62136d9c9b4be1de6cfe04da92b2866b8105ad88b6');
assert.deepEqual(rgba,crownViews(source.geometry).map.image.data);
const occupied=views.map((view,k)=>{
  let n=0;
  for(let i=0;i<256*256;i++)if(rgba[(k*256*256+i)*4+3]>=128)n++;
  assert(n>3000 && n<60000);
  return n;
});
console.log({elapsed,occupied,atlas:hash(rgba)});
// A controlled message boundary exercises abort and synchronous fallback.
// The browser activation probe separately starts a real module worker.
{
  const workers=[],controller=new AbortController(),model=source.geometry;
  const previous=globalThis.Worker;
  globalThis.Worker=class{
    constructor(){workers.push(this);}
    postMessage(data,transfer){
      this.input=structuredClone(data,{transfer});
      assert(transfer.every(buffer=>buffer.byteLength===0));
    }
    terminate(){assert(!this.stopped);this.stopped=true;}
  };
  try{
    const prepare=()=>prepareCrowns(model,controller.signal);
    prepare();
    prepare();
    assert.equal(workers.length,1);
    const ready=rasterCrown(workers[0].input);
    workers[0].onmessage({data:ready});
    assert(workers[0].stopped);
    prepare();
    assert.equal(workers.length,1);
    assert.equal(crownViews(model).map.image.data,ready.rgba);
    assert.deepEqual(ready.rgba,rgba);
    prepare();
    assert.deepEqual(crownViews(model).map.image.data,rgba);
    assert(workers[1].stopped && !workers[1].onmessage);
    prepare();
    workers[2].onerror();
    assert(workers[2].stopped);
    assert.deepEqual(crownViews(model).map.image.data,rgba);
    prepare();
    controller.abort();
    assert(workers[3].stopped && !workers[3].onmessage);
    prepare();
    assert.equal(workers.length,4);
    // A planted visit consumes the result without a selector gesture.
    const planted=new AbortController();
    let deliveries=0;
    const consume=()=>{
      deliveries++;
      const {map}=crownViews(model);
      assert.deepEqual(map.image.data,rgba);
      map.dispose();
    };
    prepareCrowns(model,planted.signal,consume);
    workers[4].onmessage({data:ready});
    assert.equal(deliveries,1);
    prepareCrowns(model,planted.signal,consume);
    crownViews(model).map.dispose();
    assert(workers[5].stopped && !workers[5].onmessage);
    prepareCrowns(model,planted.signal,consume);
    workers[6].onerror();
    await new Promise(resolve=>setTimeout(resolve,0));
    assert.equal(deliveries,2);
    prepareCrowns(model,planted.signal,consume);
    workers[7].onmessageerror();
    planted.abort();
    await new Promise(resolve=>setTimeout(resolve,0));
    assert.equal(deliveries,2);
  }finally{
    if(previous)globalThis.Worker=previous;
    else delete globalThis.Worker;
  }
}
assert.deepEqual(cards.slice(0,first),original.slice(0,first));
for(const id of new Set(cards.subarray(0,first))){
  assert.equal(surface.geometry.attributes.crownLayer.getX(id),0);
  for(const name of ['position','normal','color','uv']){
    const a=surface.geometry.attributes[name],b=repeat.surface.geometry.attributes[name];
    for(let k=0;k<a.itemSize;k++)assert.equal(a.getComponent(id,k),b.getComponent(id,k));
  }
}
for(const [i,{root,top}] of centres.entries()){
  const used=new Set();
  for(const [k,view] of views.entries()){
    const offset=first+18*i+6*k;
    const ids=cards.slice(offset,offset+6);
    const [a,b,c,,,d]=ids;
    assert.deepEqual([...ids],[a,b,c,c,b,d]);
    for(const id of ids){
      assert.equal(surface.geometry.attributes.crownLayer.getX(id),k+1);
      assert(original.subarray(first+i*stride,first+(i+1)*stride).includes(id));
      used.add(id);
    }
    const foot=vector(surface.geometry,offset).lerp(vector(surface.geometry,offset+1),-view.left/view.width);
    const tip=vector(surface.geometry,offset+2).lerp(vector(surface.geometry,offset+5),-view.left/view.width);
    assert(foot.clone().lerp(tip,4/512).distanceTo(root)<.001);
    assert(Math.abs(foot.lerp(tip,508/512).y-top)<.001);
  }
  assert.equal(used.size,12);
}
const matrix=new THREE.Matrix4(),bounds=source.geometry.boundingBox;
const visited=new Set();
let max=0;
function check(eye){
  update(eye);
  assert(!update(eye),'unstable stationary selection');
  assert.equal(grove.casters.instanceMatrix.version,casterVersion);
  assert(trees.count<=8);
  max=Math.max(max,trees.count);
  const active=new Map();
  for(let i=0;i<trees.count;i++){
    trees.getMatrixAt(i,matrix);
    const foot=new THREE.Vector3(0,bounds.min.y,0).applyMatrix4(matrix);
    const id=centres.findIndex(c=>c.root.distanceTo(foot)<.001);
    assert(id>=0 && !active.has(id),JSON.stringify({foot,id}));
    assert(Math.abs(new THREE.Vector3(0,bounds.max.y,0).applyMatrix4(matrix).y-centres[id].top)<.001);
    assert(eye.distanceTo(foot)<22.001);
    const weight=Math.max(0,Math.min(16,Math.round((20-eye.distanceTo(foot))*4)));
    assert.equal(grove.levels[i+1],weight);
    if(shadowMatrices.has(id))assert(matrix.equals(shadowMatrices.get(id)));
    active.set(id,i+1);
    visited.add(id);
  }
  const visible=surface.geometry.index.array;
  let cursor=first;
  for(let i=0;i<centres.length;i++){
    const slot=active.get(i)??0;
    if(grove.levels[slot]===16)continue;
    const start=first+i*18;
    assert(visible.subarray(cursor,cursor+18).every((v,k)=>v===cards[start+k]));
    assert(visible.subarray(cursor,cursor+18).every(v=>surface.geometry.attributes.groveSlot.getX(v)===slot));
    cursor+=18;
  }
  assert.equal(surface.geometry.drawRange.count,cursor);
  return active;
}
const pointAt=d=>centres[0].root.clone().add(new THREE.Vector3(0,d,0));
let layout="";
const depth=ground.customDepthMaterial;
const sun=new THREE.DirectionalLight();
sun.position.set(-215,130,62);
Object.assign(sun.shadow.camera,{left:-156,right:156,top:156,bottom:-156,near:1,far:520});
sun.shadow.camera.updateProjectionMatrix();
const {banks,casters}=grove;
const parent=new THREE.Group();
parent.position.set(1,0,-2);
parent.add(banks,casters,trees);
const originalMask=sun.shadow.camera.layers.mask;
grove.active(true,sun);
assert(!trees.castShadow && banks.castShadow && casters.castShadow);
assert.deepEqual(banks.geometry.index.array,original.slice(0,first));
for(const node of [banks,casters]){
  assert(node.visible && node.layers.test(sun.shadow.camera.layers));
  assert(!node.layers.test(new THREE.PerspectiveCamera().layers));
}
const shadowMatrices=new Map();
for(let i=0;i<casters.count;i++){
  const transform=new THREE.Matrix4();
  casters.getMatrixAt(i,transform);
  const foot=new THREE.Vector3(0,bounds.min.y,0).applyMatrix4(transform);
  const id=centres.findIndex(c=>c.root.distanceTo(foot)<.001);
  assert(id>=0 && !shadowMatrices.has(id));
  if(i<8)assert.equal(id,i); // The shape probe exposes these casters as its reference.
  shadowMatrices.set(id,transform);
}
assert(shadowMatrices.size>0 && shadowMatrices.size<centres.length);
for(const [id,{root}] of centres.entries()){
  if(sun.shadow.getFrustum().containsPoint(root.clone().add(parent.position)))assert(shadowMatrices.has(id));
}
grove.active(false);
assert(!banks.visible && !casters.visible && sun.shadow.camera.layers.mask===originalMask);
grove.active(true,sun);
assert.equal(casters.count,shadowMatrices.size);
const casterVersion=casters.instanceMatrix.version;
sun.shadow.needsUpdate=false;
for(let step=0;step<=16;step++){
  const version=surface.geometry.index.version;
  const active=check(pointAt(step===0?19.99:20-step/4));
  assert.equal(grove.levels[active.get(0)],step);
  const next=Array.from(active,([id,slot])=>id+"-"+(grove.levels[slot]===16)).join(",");
  assert.equal(surface.geometry.index.version,version+Number(layout!==next));
  layout=next;
}
assert(check(pointAt(19)).has(0));
assert(check(pointAt(21)).has(0));
assert(!check(pointAt(23)).has(0));
assert(!check(pointAt(21)).has(0));
for(const [i,{root}] of centres.entries())assert(check(root).has(i));
assert.equal(visited.size,110);
assert(update(null));
assert.equal(trees.count,0);
assert.deepEqual(surface.geometry.index.array,cards);
assert.deepEqual(ground.geometry.index.array,original);
// Approach the first trunk from the unplanted quadrant so a second
// tree cannot contribute extra shadow events to this measurement.
const away=centres[0].root.clone().sub(centres[1].root).normalize()
  .add(centres[0].root.clone().sub(centres[2].root).normalize()).normalize();
for(const direction of [1,-1]){
  let lights=0,steps=0;
  for(let j=0;j<=400;j++){
    const distance=direction===1?20-j/100:16+j/100;
    const eye=centres[0].root.clone().addScaledVector(away,distance);
    const previous=trees.count?grove.levels[1]:0;
    update(eye);
    assert(trees.count<=1);
    if((trees.count?grove.levels[1]:0)!==previous)steps++;
    if(sun.shadow.needsUpdate)lights++;
  }
  assert.deepEqual({steps,lights},{steps:16,lights:0});
}
update(null);
grove.dispose();
assert(!banks.parent && !casters.parent && sun.shadow.camera.layers.mask===originalMask);
assert.equal(ground.customDepthMaterial,depth);
console.log({replaced:visited.size,max,levels:17});
