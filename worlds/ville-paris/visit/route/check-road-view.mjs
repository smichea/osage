// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import * as T from 'three';
import {toCreasedNormals} from 'three/addons/utils/BufferGeometryUtils.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {clearanceProbe} from './passy-clearance.mjs';
import {roadBody,roadView,cityTraffic} from './road-view.js';
import {createWalker} from './walker.js';
import {avenueContacts} from './road-contacts.js';
import {roadMotor} from './road-audio.js';

const scene=new T.Scene(),camera=new T.PerspectiveCamera(64);
const quad=(name,positions)=>({name,positions,indices:[0,1,2,0,2,3]});
const wall=quad('wall',[-6,0,-3,6,0,-3,6,4,-3,-6,4,-3]);
const ground=quad('collider/road',[-12,0,-12,-12,0,12,12,0,12,12,0,-12]);
const walker=await createWalker({route:[{xz:[1,1]}]}, {shapes:[ground,wall]});
const view=roadView(scene,walker);
function row([x,y,z],[qx,qy,qz,w],id=7n,observer=true) {
  return {id,observer,pose:{translation:{x,y,z},rotation:{x:qx,y:qy,z:qz,w}}};
}
const at=(z,id,observer)=>row([0,.66,z],[0,0,0,1],id,observer);
assert(!view.update(at(0,7n,false)));
assert(!view.draw(camera,'aboard',0));
assert(scene.children[0].visible);
assert(view.update(at(0)));
assert(view.draw(camera,'chase',16));
assert(Math.abs(camera.position.z+2.799)<.003,'arm through wall');
assert(view.draw(camera,'aboard',32));
assert(Math.abs(camera.position.z)<1e-6);
view.update(at(-5));
view.draw(camera,'aboard',500);
assert(Math.abs(camera.position.z+2.799)<.003,'moving eye through wall');
for(const invalid of [undefined,at(NaN),row([0,0,0],[0,0,0,0])]) {
  assert(!view.update(invalid));
  assert(!view.draw(camera,'chase',600));
  assert(!scene.children[0].visible);
  assert(view.update(at(1)));
  assert(view.draw(camera,'aboard',700));
  assert.equal(camera.position.z,1);
}
view.update(at(2,8n));
view.draw(camera,'aboard',701);
assert.equal(camera.position.z,2);
// A duplicate speed packet must not extend the lamp lifetime.
{
  let sample={tick:1n,speedMS:5,lateralPowerW:0};
  const motor=roadMotor({typeId:()=>1,get:()=>sample},{});
  const shader={uniforms:{},vertexShader:'#include <color_vertex>'};
  scene.getObjectByName('Light clusters').material.onBeforeCompile(shader);
  const lamp=shader.uniforms.brakeLamp;
  function show(age){
    const state=motor(7n);
    view.update({...at(0),motor:state});
    view.draw(camera,'walk',state.received+age);
    return lamp.value;
  }
  assert(!show(0));
  sample={...sample,tick:7n,speedMS:4.8};
  assert(show(0) && show(499) && !show(500));
  sample={...sample,tick:13n,speedMS:5};
  assert(!show(0));
  sample={...sample,tick:19n,speedMS:0,braking:false};
  assert(!show(0),'explicit release overrides deceleration');
  sample={...sample,tick:25n,braking:true};
  assert(show(0) && show(499) && !show(500),'stationary hold and expiry');
  sample={...sample,tick:31n,braking:false};
  assert(!show(0));
}
const granted={...at(0),crossing:{walk:true,step:601n},motor:{id:7n,tick:1080n,received:100}};
view.update(granted);
assert(view.walkOpen(1099));
view.update(granted);
assert(!view.walkOpen(1100));
for(const invalid of [undefined,{...granted,motor:undefined},{...granted,crossing:{walk:false,step:601n}},
  {...granted,pose:at(NaN).pose},...[{id:9n},{tick:600n},{tick:1081n},{received:201}]
    .map(change=>({...granted,motor:{...granted.motor,...change}}))]){
  view.update(invalid);
  assert(!view.walkOpen(200));
}
view.update({...granted,motor:{...granted.motor,received:1200}});
assert(view.walkOpen(1200));
view.dispose();
assert.equal(scene.children.length,0);
{
  const spec={version:1,id:'car',collider:'collider/road'};
  const controller=new AbortController(),atlas={group:new T.Group()};
  const roofs=[];
  const page=()=>{
    atlas.group.clear();
    const mesh=new T.Group(),walk={value:false};
    mesh.userData.finish={walk,film:{
      resetCars(){roofs.length=0;},
      placeCar(model,tint,braking,profile){roofs.push(profile);}
    }};
    atlas.group.add(mesh);
    return walk;
  };
  let update,follow,paints=0;
  const visit={onRoadVehicle(key,lead,follower){
    assert.equal(key,lead?'car':undefined);
    update=lead;
    follow=follower;
  }};
  const motors=new Map();
  let current=page();
  const sky=new T.Object3D(),map=new T.Texture();
  sky.material={map};
  let released=0;
  map.addEventListener('dispose',()=>released++);
  const paint=cityTraffic({spec,visit,group:scene,atlas,sky,signal:controller.signal,
    onMotor:(slot,row)=>motors.set(slot,row),
    refresh:()=>{paints++;paint(camera);}});
  const traffic=scene.getObjectByName('Passy traffic');
  const driver=traffic.children.find(mesh=>mesh.geometry.userData.driverStart)?.geometry;
  assert(driver);
  const position=driver.attributes.position;
  assert.equal(position.count-driver.userData.driverStart,276*3);
  const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3();
  for(let i=driver.userData.driverStart;i<position.count;i+=3){
    a.fromBufferAttribute(position,i);
    b.fromBufferAttribute(position,i+1);
    c.fromBufferAttribute(position,i+2);
    for(const v of [a,b,c])assert(v.x>0 && v.x<.716-.119*(v.y-.32)/.518 && v.y>.30 && v.y<.83 && v.z>-.148 && v.z<.454);
    assert(b.sub(a).cross(c.sub(a)).lengthSq()>1e-14);
  }
  const glass=traffic.children.find(mesh=>mesh.material.customProgramCacheKey()==='passy-fronts-1');
  const shader={uniforms:{},fragmentShader:'#include <opaque_fragment>'};
  glass.material.onBeforeCompile(shader);
  assert.equal(shader.uniforms.glassSky.value,map);
  assert.equal(shader.uniforms.glassReflection,traffic.userData.glassReflection);
  const frontage=new T.Group();
  frontage.userData.finish={fronts:new Float32Array(144).fill(17),sign:new T.Texture()};
  atlas.group.add(frontage);
  paint(camera);
  assert.equal(shader.uniforms.glassCount.value,12);
  assert.equal(shader.uniforms.glassLots.value[0],17);
  assert.equal(shader.uniforms.shopSign.value,frontage.userData.finish.sign);
  frontage.visible=false;
  paint(camera);
  assert.equal(shader.uniforms.glassCount.value,0);
  assert.equal(shader.uniforms.shopSign.value,null);
  frontage.visible=true;
  frontage.userData.finish.fronts=new Float32Array(144).fill(9);
  paint(camera);
  assert.equal(shader.uniforms.glassLots.value[0],9);
  const grant=()=>({...granted,motor:{...granted.motor,received:performance.now()}});
  const sample=grant();
  update(sample);
  assert.equal(motors.get(0),sample);
  assert.equal(paint(camera),true);
  assert.ok(current.value);
  atlas.group.clear();
  const beforeEvicted=paints;
  update(sample);
  assert.equal(paints,beforeEvicted);
  assert.equal(paint(camera),undefined);
  assert.equal(scene.getObjectByName('Passy traffic').visible,false);
  assert.equal(shader.uniforms.glassCount.value,0);
  assert.equal(shader.uniforms.shopSign.value,null);
  current=page();
  paint(camera);
  assert.ok(current.value && scene.getObjectByName('Passy traffic').visible);
  for(let i=1;i<=7;i++)follow(i,at(i,i+7));
  const panels=scene.getObjectByName('Passy convoy/0');
  const paintShader={uniforms:{},fragmentShader:'#include <opaque_fragment>'};
  panels.material.onBeforeCompile(paintShader);
  assert.equal(paintShader.uniforms.glassReflection,traffic.userData.coat);
  assert.equal(paintShader.uniforms.glassSky.value,map);
  assert(!paintShader.fragmentShader.includes('frontHit'));
  assert.equal(panels.count,8);
  const reference=new T.Scene(),separate=roadView(reference,{});
  separate.update(sample);
  for(let i=1;i<=7;i++)separate.follower(i,at(i,i+7));
  separate.draw(camera,'walk',performance.now());
  reference.updateMatrixWorld(true);
  const parts=reference.children[0].getObjectsByProperty('isMesh',true);
  assert.equal(parts.length,14);
  const packed=scene.getObjectByName('Passy traffic');
  const shaped=packed.children.filter(m=>m.morphTexture);
  assert.equal(shaped.length,3);
  let profileBytes=0;
  for(const mesh of shaped){
    const g=mesh.geometry,base=g.attributes.position;
    assert.equal(mesh.morphTexture.image.height,8);
    profileBytes+=mesh.morphTexture.image.data.byteLength;
    for(const [j,target] of g.morphAttributes.position.entries()){
      const normal=g.morphAttributes.normal[j];
      assert.equal(target.count,base.count);
      profileBytes+=target.count*2*4*4;
      for(let i=0;i<base.count;i++){
        assert.equal(target.getX(i),base.getX(i));
        assert.equal(target.getY(i),base.getY(i));
        assert(Math.abs(a.fromBufferAttribute(normal,i).length()-1)<1e-5);
        const z=target.getZ(i),t=(target.getY(i)-.32)/.518;
        // Interior range excludes the 20 liner and 16 seam triangles.
        const fixed=g===driver && ((i>=36*3 && i<144*3) || i>=g.userData.driverStart);
        if(t<1e-5 || fixed)assert.equal(z,base.getZ(i));
        if(fixed){
          assert(Math.abs(target.getX(i))<.716-.119*t);
          assert(z>=-1.68+[.105,.74][j]*t && z<=1.055-[.59,.84][j]*t);
        }
      }
    }
  }
  console.log({profileBytes});
  assert(profileBytes<=150000);
  const compare=(withLead,followers)=>{
    assert.equal(packed.children.length,parts.length);
    const order=[0,1,2,0,2,1,0,1].filter((_,i)=>(withLead || i!==0) && (followers===7 || i!==3));
    assert.deepEqual(roofs,order);
    for(const mesh of shaped)for(const [i,profile] of order.entries()){
      const actual={morphTargetInfluences:[0,0]};
      mesh.getMorphAt(i,actual);
      assert.deepEqual(actual.morphTargetInfluences,[[0,0],[1,0],[0,1]][profile]);
    }
    for(const [i,part] of parts.entries()){
      const batch=packed.children[i],other=reference.getObjectByName(batch.name);
      assert.equal(batch.count,followers+Number(withLead));
      assert.equal(other.count,followers);
      const offset=Number(withLead)*16;
      if(withLead)assert.deepEqual(batch.instanceMatrix.array.slice(0,16),Float32Array.from(part.matrixWorld.elements));
      assert.deepEqual(batch.instanceMatrix.array.slice(offset,offset+16*followers),
        other.instanceMatrix.array.slice(0,16*followers));
      if(batch.instanceColor){
        const c=Number(withLead)*3;
        if(withLead)assert.deepEqual(batch.instanceColor.array.slice(0,c),Float32Array.from(part.material.color.toArray()));
        assert.deepEqual(batch.instanceColor.array.slice(c,c+3*followers),other.instanceColor.array.slice(0,3*followers));
      }
    }
  };
  compare(true,7);
  follow(3,undefined);
  assert.equal(motors.get(3),undefined);
  separate.follower(3,undefined);
  separate.draw(camera,'walk',performance.now());
  compare(true,6);
  update(undefined);
  compare(false,6);
  assert.equal(motors.get(0),undefined);
  update(sample);
  follow(3,at(3,10));
  assert.ok(motors.get(3));
  separate.follower(3,at(3,10));
  separate.draw(camera,'walk',performance.now());
  compare(true,7);
  separate.dispose();
  const cluster=packed.children[parts.findIndex(m=>m.name==='Light clusters')];
  const braking=(slot,accel,id=slot+7)=>({...at(slot,id),motor:{id,accel,received:performance.now()}});
  const flags=()=>Array.from({length:cluster.count},(_,i)=>cluster.instanceColor.getX(i));
  follow(3,braking(3,-1));
  follow(6,braking(6,-.6));
  assert.deepEqual(flags(),[1,1,1,0,1,1,1,1]);
  follow(3,braking(3,-.4));
  follow(2,undefined);
  assert.deepEqual(flags(),[1,1,0,1,1,1,1]);
  follow(3,braking(3,-.3));
  assert(flags().every(x=>x===1));
  follow(3,braking(3,-2));
  follow(3,braking(3,-.5,31));
  assert(flags().every(x=>x===1));
  follow(3,braking(3,-2));
  follow(3,{...braking(3,-2),motor:{id:99,accel:-2,received:performance.now()}});
  assert(flags().every(x=>x===1));
  assert.ok(current.value);
  update(sample);
  const slow=braking(3,-2);
  follow(3,slow);
  assert.equal(flags()[2],0);
  const prior=paints;
  await new Promise(resolve=>setTimeout(resolve,600));
  assert(paints>prior && flags()[2]===1,'lamp expiry on quiet stream');
  follow(3,slow);
  assert.equal(flags()[2],1);
  await new Promise(resolve=>setTimeout(resolve,500));
  assert.ok(paints>prior && !current.value,'stale go while stationary');
  assert.equal(paint(camera),false);
  update(sample);
  assert.ok(!current.value);
  update(grant());
  assert.ok(current.value);
  update(undefined);
  assert.ok(!current.value);
  update(grant());
  controller.abort();
  assert.ok(!current.value && !update && !follow);
  assert.equal(released,0);
  map.dispose();
  assert.equal(released,1);
  assert.equal(scene.children.length,0);
  console.log('City signal passed page replacement, idle expiry, stale duplicate, departure and teardown.');
}
{
  // The rendered stripe splits the carriageway. A coplanar stone
  // face touches the right edge and an asphalt layer lies below it.
  const g=new T.BufferGeometry(),points=[],colours=[],order=[];
  function strip(a,b,y,rgb){
    const first=points.length/3;
    points.push(a,y,-4,a,y,4,b,y,4,b,y,-4);
    for(let i=0;i<4;i++)colours.push(...rgb.map(v=>v/255));
    for(const j of [0,1,2,0,2,3])order.push(first+j);
  }
  strip(-2,0,0,[30,32,34]);
  strip(0,.3,0,[214,205,177]);
  strip(.3,2,0,[155,142,117]);
  strip(-2,2,-.12,[30,32,34]);
  g.setAttribute('position',new T.Float32BufferAttribute(points,3));
  g.setAttribute('color',new T.Float32BufferAttribute(colours,3));
  g.setIndex(order);
  const road=new T.Mesh(g),group=new T.Group(),car=new T.Group();
  road.position.set(910,36,-1100);
  road.userData.finish={deckY:0};
  group.position.copy(road.position);
  group.rotation.y=Math.PI/2;
  const patches=avenueContacts(road,group);
  const mesh=road.getObjectByName('Road contacts');
  assert.equal(mesh.material.color.getHex(),0);
  let disposed=0;
  mesh.geometry.addEventListener('dispose',()=>disposed++);
  function place(z,y=.66){
    car.position.set(0,y,z);
    patches.begin();
    patches.place(car);
    patches.finish();
    return mesh.userData.contacts;
  }
  assert.equal(place(0),1);
  const pos=mesh.geometry.attributes.position;
  let area=0;
  for(let i=0;i<mesh.geometry.drawRange.count;i+=3){
    for(let j=i;j<i+3;j++){
      assert.ok(pos.getX(j)<=.30001 && pos.getX(j)>=-2.00001);
      assert.ok(Math.abs(pos.getY(j)-.009)<1e-6);
    }
    area+=new T.Triangle().setFromAttributeAndIndices(pos,i,i+1,i+2).getArea();
  }
  assert.ok(Math.abs(area-2.3*2.44)<1e-5,'missing stripe or overlapping road');
  assert.equal(place(3),0);
  assert.equal(place(0,.8),0);
  assert.equal(place(0,.5),0);
  car.rotation.x=.4;
  assert.equal(place(0),0);
  g.dispose();
  patches.dispose();
  assert.equal(road.children.length,0);
  assert.equal(disposed,1);
  road.material.dispose();
  console.log({contactArea:area,disposed});
}
{
  const sky=new T.Object3D();
  sky.material={map:new T.Texture()};
  const {car,cabin}=roadBody(sky);
  car.visible=true;
  car.updateMatrixWorld(true);
  const glazing=car.getObjectByName('Glazing'),inside=car.getObjectByName('Window surrounds');
  assert(glazing.material.transparent && glazing.material.depthWrite);
  assert.equal(glazing.material.opacity,.5);
  assert.equal(inside.parent,cabin);
  assert.equal(inside.geometry.userData.driverStart,undefined);
  const ray=new T.Raycaster(),triangle=new T.Triangle();
  const {position}=glazing.geometry.attributes;
  let rays=0;
  for(let i=0;i<position.count;i+=3){
    triangle.setFromAttributeAndIndices(position,i,i+1,i+2);
    const centre=triangle.getMidpoint(new T.Vector3()),inward=triangle.getNormal(new T.Vector3()).negate();
    for(const x of [-.25,0,.25])for(const y of [-.25,0,.25])for(const z of [-.25,0,.25]){
      const direction=inward.clone().add(new T.Vector3(x,y,z)).normalize();
      ray.set(centre,direction);
      const contact=ray.intersectObject(inside,false)[0];
      assert(contact && contact.distance>.01 && contact.distance<3,'missing cabin backing');
      rays++;
    }
  }
  for(const [x,y,z,expected] of [[.335,.66,2,-.16],[0,.49,-2,-1.06],[0,.39,2,.81]]){
    ray.set(new T.Vector3(x,y,z),new T.Vector3(0,0,-Math.sign(z)));
    const pane=ray.intersectObject(glazing,false)[0],hit=ray.intersectObject(inside,false)[0];
    assert(pane.distance<hit.distance && Math.abs(hit.point.z-expected)<.025);
  }
  cabin.visible=false;
  const visible=[];
  car.traverseVisible(mesh=>visible.push(mesh));
  assert(!visible.includes(inside) && !visible.includes(glazing));
  console.log({cabinRays:rays});
  sky.material.map.dispose();
}
{
  const {car,wheels,reflection}=roadBody();
  assert.equal(car.getObjectByName('Window surrounds').geometry.userData.driverStart,undefined);
  assert.equal(reflection,undefined);
  assert.equal(car.getObjectByName('Glazing').material.onBeforeCompile,T.Material.prototype.onBeforeCompile);
  car.updateMatrixWorld(true);
  const shell=car.getObjectByName('Body panels');
  const triangle=new T.Triangle();
  for(const {geometry} of car.getObjectsByProperty('isMesh',true)){
    const {position,normal}=geometry.attributes;
    for(const attribute of [position,normal])assert(attribute.array.every(Number.isFinite));
    const indices=geometry.index;
    const at=i=>indices?indices.getX(i):i;
    for(let i=0;i<(indices??position).count;i+=3){
      triangle.setFromAttributeAndIndices(position,at(i),at(i+1),at(i+2));
      assert(triangle.getArea()>1e-10,'degenerate road body face');
    }
  }
  const pos=shell.geometry.attributes.position;
  function inspect(geometry){
    const groups=new Map(),normal=geometry.attributes.normal;
    assert.deepEqual(geometry.attributes.position.array,pos.array);
    for(let i=0;i<pos.count;i++){
      const n=new T.Vector3().fromBufferAttribute(normal,i);
      assert(Math.abs(n.length()-1)<1e-5);
      const p=new T.Vector3().fromBufferAttribute(pos,i);
      if(Math.abs(p.z)>2.049 || p.y<.122)continue;
      const key=p.toArray().join(',');
      if(!groups.has(key))groups.set(key,{p,list:[]});
      groups.get(key).list.push(n);
    }
    let crown=0,belt=180,symmetry=0;
    for(const {p,list} of groups.values()){
      let spread=0;
      for(const a of list)for(const b of list)spread=Math.max(spread,T.MathUtils.radToDeg(a.angleTo(b)));
      if(p.y<.124){belt=Math.min(belt,spread);continue;}
      crown=Math.max(crown,spread);
      // The forward and rear overhangs have the same section sweep.
      const other=groups.get([p.x,p.y,-p.z].join(','));
      if(!other || Math.abs(p.z)<1.7)continue;
      for(const n of list){
        const mirror=new T.Vector3(n.x,n.y,-n.z);
        symmetry=Math.max(symmetry,Math.min(...other.list.map(v=>T.MathUtils.radToDeg(mirror.angleTo(v)))));
      }
    }
    return {crown,belt,symmetry};
  }
  const direct=shell.geometry.clone();
  direct.computeVertexNormals();
  const flat=inspect(direct);
  const creased=[30,45,60].map(angle=>({angle,...inspect(toCreasedNormals(direct,T.MathUtils.degToRad(angle)))}));
  const sweep=inspect(shell.geometry);
  console.log(JSON.stringify({flat,creased,sweep}));
  assert(sweep.crown<.001 && sweep.belt>18 && sweep.symmetry<.001);
  assert(flat.crown>10 && creased.every(row=>row.symmetry>sweep.symmetry));
  assert(creased.every(row=>row.crown>1 || row.belt<sweep.belt));
  direct.dispose();
  for(let i=0;i<pos.count;i++){
    const taper=Math.max(0,Math.abs(pos.getZ(i))-1.70)*.18/.35;
    assert(Math.abs(pos.getX(i))<=.880001-taper);
  }
  const ray=new T.Raycaster();
  function hit(origin,direction){
    ray.set(new T.Vector3(...origin),new T.Vector3(...direction));
    return ray.intersectObject(shell,false)[0];
  }
  assert(Math.abs(hit([0,2,1.28],[0,-1,0]).point.y-.32)<1e-6);
  assert.equal(wheels.length,4);
  for(const {position:{x,y,z}} of wheels){
    const side=Math.sign(x);
    for(let i=0;i<=32;i++){
      const angle=Math.PI*i/32;
      assert(!hit([2*side,y+.31*Math.sin(angle),z+.31*Math.cos(angle)],[-side,0,0]));
    }
    assert(hit([2*side,y+.40,z],[-side,0,0]));
  }
  const roof=car.getObjectByName('Roof and pillars').geometry.attributes.position;
  const widths=[];
  for(let i=0;i<roof.count;i++)if(roof.getY(i)>.837)widths.push(Math.abs(roof.getX(i)));
  assert(widths.length && Math.max(...widths)<.61);
  // Compare the actual triangles with an equally dense uniform grid.
  const crown=car.getObjectByName('Roof and pillars');
  const profile=(x,t)=>.838+.057*(1-x**4)*(1-t**4);
  const point=(x,t)=>new T.Vector3(.597*x,profile(x,t),-.4425+.7775*t);
  const grid=[];
  for(let i=0;i<10;i++)for(let j=0;j<8;j++){
    const x=i/5-1,t=j/4-1;
    const a=point(x,t),b=point(x,t+.25),c=point(x+.2,t+.25),d=point(x+.2,t);
    grid.push(a,b,c,a,c,d);
  }
  const uniform=new T.Mesh(new T.BufferGeometry().setFromPoints(grid),new T.MeshBasicMaterial());
  uniform.geometry.computeBoundingSphere();
  function errors(mesh){
    let peak=0,sum=0;
    for(let i=0;i<64;i++)for(let j=0;j<64;j++){
      const target=point((i+.37)/32-1,(j+.43)/32-1);
      ray.set(new T.Vector3(target.x,2,target.z),new T.Vector3(0,-1,0));
      const sample=ray.intersectObject(mesh,false)[0];
      assert(sample,'roof gap');
      const mm=1000*Math.abs(sample.point.y-target.y);
      peak=Math.max(peak,mm);
      sum+=mm*mm;
    }
    return {peak,rms:Math.sqrt(sum/4096)};
  }
  const regular=errors(uniform),rounded=errors(crown);
  uniform.geometry.dispose();
  uniform.material.dispose();
  let maxInset=0;
  for(let i=0;i<pos.count;i++){
    if(Math.abs(pos.getY(i)-.123)>.00001)continue;
    const width=.88-Math.max(0,Math.abs(pos.getZ(i))-1.70)*.18/.35;
    maxInset=Math.max(maxInset,1000*(width-Math.abs(pos.getX(i))));
  }
  console.log(JSON.stringify({regular,rounded,maxInset}));
  assert(maxInset>7 && maxInset<8);
  assert(rounded.peak<regular.peak && rounded.rms<regular.rms);
  assert(Math.abs(Math.max(...Array.from({length:roof.count},(_,i)=>roof.getY(i)))-.895)<1e-6);
  for(let i=0;i<roof.count;i++){
    if(roof.getY(i)<.83799)continue;
    if(Math.abs(roof.getX(i))>.59699 || roof.getZ(i)<-1.21999 || roof.getZ(i)>.33499)
      assert(Math.abs(roof.getY(i)-.838)<1e-6);
  }
  assert.equal(car.getObjectByName('Glazing').geometry.attributes.position.count,36);
}

{
  const rig=roadView(scene,walker);
  const patch=scene.getObjectByName('Road contacts');

  assert(!patch.material.depthWrite && patch.material.depthTest);
  const draw=row=>{
    rig.update(row);
    rig.draw(camera,'walk',0);
    assert(patch.geometry.drawRange.count<=patch.userData.contacts*256*3);
    return patch.userData.contacts;
  };
  assert.equal(draw(at(0)),1);
  assert(Math.abs(patch.geometry.attributes.position.getY(0)-.009)<1e-5);
  assert.equal(draw(at(15,8n)),0,'outside road');
  assert.equal(draw(row([0,2,0],[0,0,0,1],9n)),0,'airborne');
  assert.equal(draw(row([0,.66,0],[1,0,0,0],10n)),0,'overturned');
  rig.follower(3,at(5));
  assert.equal(draw(at(1)),2);
  assert.equal(draw(undefined),1);
  for(let i=0;i<patch.geometry.drawRange.count;i++)
    assert(Math.abs(patch.geometry.attributes.position.getZ(i)-5)<2.361);
  rig.follower(3,undefined);
  assert.equal(draw(undefined),0);
  assert(!patch.visible);
  let disposed=0;
  for(const item of [patch.material.alphaMap,patch.geometry,patch.material])item.addEventListener('dispose',()=>disposed++);
  rig.dispose();
  assert.equal(disposed,3);
}

// A sloped road rotates the patch while preserving the projected heading.
{
  const ramp=quad('collider/passy-avenue',[-6,-.6,-12,-6,-.6,12,6,.6,12,6,.6,-12]);
  const slope=await createWalker({route:[{xz:[1,1]}]}, {shapes:[ramp]});
  const rig=roadView(scene,slope);
  const patch=scene.getObjectByName('Road contacts');
  rig.update(row([1,.76,0],[0,Math.SQRT1_2,0,Math.SQRT1_2]));
  rig.draw(camera,'walk',0);
  assert.equal(patch.userData.contacts,1);
  const {position,uv}=patch.geometry.attributes;
  for(let i=0;i<patch.geometry.drawRange.count;i++){
    const p=new T.Vector3().fromBufferAttribute(position,i);
    assert(Math.abs(p.y-.1*p.x-.009)<1e-5);
    assert(Math.abs((p.x-1)*Math.hypot(1,.1)-(uv.getY(i)-.5)*4.72)<1e-5);
  }
  const {data}=patch.material.alphaMap.image;
  const opacity=(x,z)=>data[4*(64*Math.floor((z/2.36+1)*64)+Math.floor((x/1.22+1)*32))+1];
  for(const x of [-.76,.76])for(const z of [-1.28,1.28])assert(opacity(x,z)>190);
  assert(opacity(0,0)<130);
  rig.dispose();
}

// An edge, a change of grade and a second road below the first.
{
  const strip=(x,a,b,h,k)=>quad('collider/road',[-4,h,a,-4,k,b,x,k,b,x,h,a]);
  for(const edge of [true,false]){
    const shapes=edge?[strip(.85,-4,4,0,0)]:[strip(4,-4,.25,0,0),strip(4,.25,4,0,.375)];
    shapes.push(strip(4,-4,4,-.5,-.5));
    const road=await createWalker({route:[{xz:[0,0]}]},{shapes});
    const rig=roadView(scene,road);
    rig.update(at(0));
    rig.draw(camera,'walk',0);
    const patch=scene.getObjectByName('Road contacts');
    assert.equal(patch.userData.contacts,1);
    const {position}=patch.geometry.attributes;
    const count=patch.geometry.drawRange.count;
    assert.equal(position.updateRanges[0].count,count*3);
    let far=-Infinity,right=-Infinity,error=0;
    for(let i=0;i<count;i++){
      const x=position.getX(i),z=position.getZ(i);
      right=Math.max(right,x);
      far=Math.max(far,z);
      error=Math.max(error,Math.abs(position.getY(i)-.009-(edge?0:.1*Math.max(0,z-.25))));
    }
    assert(error<.0001 && far>2.359);
    assert(Math.abs(right-(edge ? .85 : 1.22))<.0001);
    console.log({edge,error,triangles:count/3});
    rig.dispose();
  }
}

// A highly tessellated patch cannot overwrite an earlier follower.
{
  const dense={name:'collider/road',positions:[],indices:[]};
  for(let i=0;i<150;i++){
    const a=-1+i/75,b=-1+(i+1)/75;
    dense.positions.push(a,0,-2,a,0,2,b,0,2,b,0,-2);
    for(const j of [0,1,2,0,2,3])dense.indices.push(4*i+j);
  }
  const sparse=quad('collider/road',[-2,0,5,-2,0,11,2,0,11,2,0,5]);
  const road=await createWalker({route:[{xz:[0,0]}]},{shapes:[dense,sparse]});
  const rig=roadView(scene,road);
  rig.follower(1,at(8));
  rig.update(at(0));
  rig.draw(camera,'walk',0);
  const patch=scene.getObjectByName('Road contacts');
  assert.equal(patch.userData.contacts,1);
  assert(patch.geometry.drawRange.count>0);
  for(let i=0;i<patch.geometry.drawRange.count;i++)
    assert(patch.geometry.attributes.position.getZ(i)>=5);
  rig.dispose();
}

// A stationary root can hide a moving hand. The fourth vertex is
// unreferenced and would land inside the car in the initial pose.
{
  const probe=clearanceProbe(),geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute([
    0,.1,0, .1,.1,0, .1,.16,0, -1,.1,0
  ],3));
  geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(16),4));
  geometry.setAttribute('skinWeight',new T.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0],4));
  geometry.setIndex([0,1,2]);
  const actor=new T.SkinnedMesh(geometry,new T.MeshBasicMaterial());
  const hand=new T.Bone();
  hand.name='hand_l';
  actor.add(hand);
  actor.bind(new T.Skeleton([hand]));
  actor.position.x=1.7;
  const {car}=roadBody();
  car.updateMatrixWorld(true);
  const parts=car.getObjectsByProperty('isMesh',true);
  const batches=parts.map(piece=>{
    const mesh=new T.InstancedMesh(piece.geometry,piece.material,1);
    mesh.setMatrixAt(0,new T.Matrix4().makeTranslation(0,0,9).multiply(piece.matrixWorld));
    return mesh;
  });
  const reach=(offset,slot=0)=>{
    hand.position.x=offset;
    actor.updateMatrixWorld(true);
    const skin=probe.skin(actor);
    assert.equal(skin.vertices,3);
    return probe.measure(skin,car,batches,slot);
  };
  assert(reach(0).gaps.handL>.7);
  assert.equal(reach(-.88).metres,0);
  assert(actor.position.x-.98-.2>.5);
  assert(reach(-.88,1).metres>6);
  actor.position.z=9;
  assert.equal(reach(-.88,1).metres,0);
  assert(reach(-.88).metres>6);
  actor.position.z=0;
  function sample(frame,offset,slot=0){
    const pose=reach(offset,slot);
    assert(pose.metres>0,'expected separated endpoint');
    return probe.interval(actor,probe.skin(actor),car,batches,slot,frame);
  }
  assert.equal(sample(1,0),undefined);
  assert.equal(sample(2,-3.5).metres,0,'hand passed through the chassis');
  assert.equal(sample(4,0),undefined,'missing observation');
  assert.equal(sample(5,0,1),undefined,'different car');
  // Both objects move five metres. Their swept volumes overlap but
  // the lateral distance between them is constant at every instant.
  assert.equal(sample(6,0),undefined);
  car.position.x=5;
  car.updateMatrixWorld(true);
  assert(sample(7,5).metres>.7);
  car.position.x=0;
  car.updateMatrixWorld(true);
  assert.equal(sample(9,.3),undefined);
  car.rotation.y=Math.PI;
  car.updateMatrixWorld(true);
  const turn=sample(10,.3);
  assert(turn.margin>0 && turn.metres===0,'missed half-turn across the hand');
  car.rotation.y=Math.PI/2;
  car.updateMatrixWorld(true);
  assert.equal(reach(.3).metres,0,'midpoint of the half-turn');
  // The closest point to the front corner is strictly between the
  // endpoints. One axis gap decreases while the other increases.
  car.rotation.y=0;
  car.updateMatrixWorld(true);
  actor.position.z=1.85;
  assert.equal(sample(12,0),undefined);
  actor.position.z=2.85;
  const corner=sample(13,-1);
  assert(corner.metres>.24 && corner.metres<.26);
  actor.position.z=-2.85;
  const cross=sample(14,-1);
  assert(cross.passed && cross.metres===0);
  assert.equal(sample(16,-1),undefined);
  for(const item of batches)item.dispose();
  geometry.dispose();
  actor.material.dispose();
  actor.skeleton.dispose();
}

// Compare all seven follower poses with the original lead geometry.
// Remove a middle slot and ensure neither colour nor roll follows the packed index.
{
  const fleet=roadView(scene,walker);
  const lead=scene.children[0].getObjectsByProperty('isMesh',true);
  for(let i=1;i<=7;i++)fleet.follower(i,at(-6*i,BigInt(i)));
  assert(!fleet.draw(camera,'aboard',0));
  const parts=scene.children.filter(m=>m.name.startsWith('Passy convoy/'));
  assert.equal(parts.length,lead.length);
  for(const [i,part] of parts.entries()){
    assert.equal(part.geometry,lead[i].geometry);
    assert.equal(part.count,7);
    assert(part.visible);
  }
  const hue=i=>parts[0].getColorAt(i,new T.Color())?.getHex();
  const colors=Array.from({length:7},(_,i)=>hue(i));
  assert.equal(new Set(colors).size,7);
  const tyre=parts.find(m=>m.geometry.type==='CylinderGeometry');
  function wheel(i){
    const matrix=new T.Matrix4();
    tyre.getMatrixAt(i,matrix);
    return matrix.elements;
  }
  assert.equal(fleet.casters.count,7);
  fleet.update(at(4,8n));
  fleet.draw(camera,'walk',1);
  assert.equal(fleet.casters.count,8);
  assert.equal(fleet.casters.poses[7*8+2],4);
  const original=wheel(4);
  fleet.follower(3,undefined);
  fleet.follower(5,at(-29.7,5n));
  fleet.draw(camera,'walk',1000);
  assert.equal(fleet.casters.count,7);
  assert.equal(fleet.casters.poses[6*8+2],4);
  assert(Math.abs(fleet.casters.poses[3*8+2]+29.7)<1e-5);
  assert.equal(tyre.count,6);
  assert.equal(hue(3),colors[4]);
  assert(Math.abs(wheel(3)[5]-Math.cos(1))<1e-5);
  assert(Math.abs(wheel(3)[14]-original[14]-.3)<1e-5);
  assert.equal(wheel(4)[5],1);
  fleet.follower(3,at(-18,10n));
  fleet.draw(camera,'walk',1001);
  assert.equal(hue(4),colors[4]);
  assert(Math.abs(wheel(4)[5]-Math.cos(1))<1e-5);
  for(let i=1;i<=7;i++)fleet.follower(i,at(NaN));
  fleet.update(undefined);
  fleet.draw(camera,'walk',1010);
  assert.equal(fleet.casters.count,0);
  assert(parts.every(m=>!m.visible && !m.count));
  fleet.dispose();
  assert.equal(scene.children.length,0);
  console.log('Seven convoy slots passed geometry, wheel roll, compaction, colour and removal.');
}
// Ablation on identical inputs. Disable only the chord between displayed eyes.
// A rapid position correction puts the whole arm on the far side of the wall.
function correction(chord) {
  let sweeps=0;
  const rig=roadView(scene,{sweepEye(from,to,slide){
    if(slide && !chord) return to;
    sweeps++;
    return walker.sweepEye(from,to,slide);
  }});
  rig.update(at(0));
  rig.draw(camera,'chase',0);
  const start=camera.position.z;
  rig.update(at(-5));
  rig.draw(camera,'chase',500);
  const end=camera.position.z;
  rig.dispose();
  return {start,end,sweeps,crossed:start>-3 && end<-3};
}
const armOnly=correction(false),both=correction(true);
assert.equal(armOnly.start,both.start);
assert(armOnly.crossed && !both.crossed);
assert(both.end>=-2.801 && both.sweeps===armOnly.sweeps+1);
console.log({armOnly,both});
console.log('Road camera passed observer gating, wall, invalid pose, re-entry and disposal.');

const [root,output]=process.argv.slice(2);
if(output) await mkdir(output,{recursive:true});
if(root) for(const surface of ['dry','wet']) {
  const native=JSON.parse(await readFile(root+'/native-'+surface+'.json'));
  const frames=(await readFile(root+'/'+surface+'.frames.jsonl','utf8')).trim().split('\n').map(JSON.parse);
  async function verified(path,digest) {
    assert.match(digest,/^[0-9a-f]{64}$/);
    const data=await readFile(root+'/store/'+path);
    assert.equal(createHash('sha256').update(data).digest('hex'),digest);
    return path.endsWith('.glb') ? data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength) : JSON.parse(data);
  }
  const hash=native.manifest_sha256;
  const {files}=await verified('manifests/'+hash+'.json',hash);
  const object=key=>{
    const {path,sha256}=files[key];
    assert.equal(path,'objects/'+sha256+(key==='visual'?'.glb':'.json'));
    return verified(path,sha256);
  };
  const [route,mesh,spec]=await Promise.all(['route','contact','roadVehicle'].map(object));
  assert.equal(spec.drive,'grenelle-deck-100m/1');
  assert.equal(spec.surface,surface+'-asphalt');
  const street=await createWalker(route,mesh);
  const saved=street.position;
  const triangles=[];
  for(const {positions,indices} of mesh.shapes) {
    const point=i=>new T.Vector3().fromArray(positions,3*indices[i]);
    for(let i=0;i<indices.length;i+=3) {
      const tri=new T.Triangle(point(i),point(i+1),point(i+2));
      triangles.push({tri,box:new T.Box3().setFromPoints([tri.a,tri.b,tri.c])});
    }
  }
  assert.equal(mesh.scene_sha256,files.visual.sha256);
  // Keep the glTF hierarchy, instancing and transforms. Textures do not affect distances.
  const loader=new GLTFLoader().register(()=>({name:'geometryOnly',loadTexture:async()=>new T.Texture()}));
  const visual=await loader.parseAsync(await object('visual'),'');
  visual.scene.updateMatrixWorld(true);
  const contactCount=triangles.length;
  visual.scene.traverseVisible(node=>{
    if(!node.isMesh) return;
    const {index,attributes:{position}}=node.geometry;
    for(let instance=0;instance<(node.isInstancedMesh ? node.count : 1);instance++) {
      const matrix=new T.Matrix4();
      if(node.isInstancedMesh) node.getMatrixAt(instance,matrix);
      matrix.premultiply(node.matrixWorld);
      const point=i=>new T.Vector3().fromBufferAttribute(position,index ? index.getX(i) : i).applyMatrix4(matrix);
      for(let i=0;i<(index?.count??position.count);i+=3) {
        const tri=new T.Triangle(point(i),point(i+1),point(i+2));
        triangles.push({tri,box:new T.Box3().setFromPoints([tri.a,tri.b,tri.c])});
      }
    }
  });
  assert(triangles.length>contactCount && contactCount>0);
  const nearest=new T.Vector3(),runs=[];
  for(const [source,states,hz] of [['solver',native.states,1/native.step_s],
      ['SDK',frames.map(f=>f.public[0]),30],
      ['spatial',frames.map(f=>({...f.spatial,tick:f.tick})),30]]) {
    assert(states.length>500);
    for(const mode of ['aboard','chase']) {
      const ride=roadView(scene,street),rows=[];
      let previous,first,min=Infinity,maxStep=0;
      // Cull distant triangles only when their boxes cannot lower the measured bound.
      const bounds=new T.Box3();
      for(const {center_m} of states) bounds.expandByPoint(new T.Vector3(...center_m));
      bounds.expandByScalar(10);
      const candidates=triangles.filter(({box})=>box.intersectsBox(bounds));
      min=4;
      for(const {center_m,rotation_xyzw,tick} of states) {
        assert(ride.update(row(center_m,rotation_xyzw)));
        assert(ride.draw(camera,mode,tick*1000/hz));
        const forward=new T.Vector3(0,0,1).applyQuaternion(new T.Quaternion(...rotation_xyzw));
        assert(camera.getWorldDirection(new T.Vector3()).dot(forward)>.9);
        const eye=camera.position;
        if(output) rows.push([center_m,rotation_xyzw,eye.toArray(),camera.getWorldDirection(new T.Vector3()).toArray()]);
        first??=eye.clone();
        if(previous) maxStep=Math.max(maxStep,previous.distanceTo(eye));
        previous=eye.clone();
        assert(bounds.containsPoint(eye) && bounds.clone().expandByScalar(-4).containsPoint(eye));
        for(const {tri,box} of candidates) {
          if(box.distanceToPoint(eye)>=min) continue;
          min=Math.min(min,tri.closestPointToPoint(eye,nearest).distanceTo(eye));
        }
      }
      // Distance to a closed surface changes by at most the length travelled.
      const clearance=min-maxStep/2;
      assert(clearance>.2 && previous.distanceTo(first)>95);
      assert(!ride.draw(camera,'walk',30000));
      assert(camera.position.equals(previous));
      assert.deepEqual(street.position,saved);
      ride.dispose();
      if(output) runs.push({source,mode,hz,rows});
      console.log({surface,source,mode,frames:states.length,clearance,maxStep});
    }
  }
  if(output) {
    const vertices=triangles.slice(contactCount).flatMap(({tri})=>[tri.a.toArray(),tri.b.toArray(),tri.c.toArray()]);
    const manifest=resolve(root,'store/manifests/'+hash+'.json');
    const visual=resolve(root,'store',files.visual.path);
    await writeFile(resolve(output,surface+'.json'),JSON.stringify({manifest,visual,vertices,runs}));
  }
}
