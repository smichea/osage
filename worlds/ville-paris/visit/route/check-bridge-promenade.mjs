// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import * as T from 'three';
import {islandTraffic} from './road-view.js';
import {bridgePromenade,horizontalFaces} from './passy-stance.js';
import {islandPath,islandPreviewStop} from './cygnes-path.mjs';
import {courtyardGuide} from './courtyard-guide.js';
import {createWalker,speed,stepTime} from './walker.js';
import {strideAmount} from './prediction.js';

const manifest=process.argv[2];
function read(path,sha){
  const bytes=readFileSync(path);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),sha);
  return JSON.parse(bytes);
}
const {files}=read(manifest,basename(manifest,'.json'));
const data=key=>read(join(dirname(dirname(manifest)),files[key].path),files[key].sha256);
const route=data('route'),contact=data('contact');
const {positions,indices}=contact.shapes.find(s=>s.name==='collider/road');
const geometry=new T.BufferGeometry();
geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
geometry.setIndex(Array.from(indices));
const deck=new T.Mesh(geometry,new T.MeshBasicMaterial({side:T.DoubleSide}));
const ray=new T.Raycaster();
ray.ray.direction.set(0,-1,0);
const [ox,oz]=route.bridge_end_xz,[u,v]=route.bridge_direction_xz;
const visitor=(along,side)=>({x:ox+u*along+v*side,z:oz+v*along-u*side});
const ids=new Set();
let low=Infinity,high=-Infinity,gap=Infinity,error=0,peak=0,samples=0,turns=0;
function observe(){
  const source=bridgePromenade(route,contact),people=new Map();
  source.onDistrictWalker((id,row)=>{
    if(!row){people.delete(id);return;}
    ids.add(id);
    const p=row.pose.translation,q=row.pose.rotation;
    const side=(p.x-ox)*v-(p.z-oz)*u;
    low=Math.min(low,side);
    high=Math.max(high,side);
    const last=people.get(id);
    if(last){
      const dx=p.x-last.x,dz=p.z-last.z,d=Math.hypot(dx,dz);
      assert(d<=1.28/30+1e-8);
      if(d>1e-6){
        const fx=-2*q.y*q.w,fz=2*q.y*q.y-1;
        assert((dx*fx+dz*fz)/d>.999);
        if(Math.abs(fx*v-fz*u)>.1)turns++;
      }
    }
    if(++samples%43===0){
      ray.ray.origin.set(p.x,2,p.z);
      const hit=ray.intersectObject(deck)[0];
      assert(hit);
      error=Math.max(error,Math.abs(hit.point.y-p.y));
    }
    people.set(id,p);
  });
  return {people,clip:source.clip,step(eye){
    source.step(eye);
    const rows=[...people.values()];
    for(let i=0;i<rows.length;i++)for(let j=0;j<i;j++)
      gap=Math.min(gap,Math.hypot(rows[i].x-rows[j].x,rows[i].z-rows[j].z));
  },clear(){source.clear();assert.equal(people.size,0);}};
}
for(const station of [-238,-175,-110,-53,-20]){
  const trial=observe(),eye=visitor(station,10.95);
  for(let i=0;i<11500;i++){
    trial.step(eye);
    peak=Math.max(peak,trial.people.size);
  }
  trial.clear();
}
assert.equal(ids.size,10);
assert(peak<=6 && peak>=3 && turns>200 && error<.001);
assert(low>=10.319 && high<=11.581);
const trial=observe(),block=visitor(-70,10.32);
for(let i=0;i<30*185;i++)trial.step(block);
const first=trial.people.get('bridge-0');
assert(first && Math.abs(Math.hypot(first.x-block.x,first.z-block.z)-.95)<.002);
for(let i=0;i<30;i++)trial.step(visitor(-70,10.95));
const after=trial.people.get('bridge-0');
assert(Math.hypot(first.x-after.x,first.z-after.z)>1.27);
trial.clear();
assert(gap>.8);
console.log({actors:ids.size,samples,low,high,gap,error,peak,turns});

const walker=await createWalker(route,contact);
const scene=new T.Scene();
function drive(){
  const traffic=islandTraffic(scene,walker,route,contact,horizontalFaces);
  const car=scene.getObjectByName('Local island crossing car');
  const shadow=scene.getObjectByName('Road contacts');
  const wheels=car.children.filter(part=>part.geometry?.type==='CylinderGeometry');
  assert.equal(wheels.length,4);
  const shader={uniforms:{},vertexShader:'#include <color_vertex>'};
  car.getObjectByName('Light clusters').material.onBeforeCompile(shader);
  const brake=shader.uniforms.brakeLamp;
  assert.equal(brake.value,false);
  let error=0,steps=0,peak=0,slowing=0;
  const phases=new Set();
  return {
    clip:traffic.clip,traffic,
    step(p){
      const previous=traffic.distance,speed=traffic.speed;
      traffic.step(p);
      phases.add(traffic.phase);
      if(traffic.phase==='waiting')assert.equal(brake.value,true);
      else if(traffic.phase==='arrived' || traffic.speed>speed || traffic.speed===5)assert.equal(brake.value,false);
      else if(speed-traffic.speed>.02){
        assert.equal(brake.value,true);
        slowing++;
      }
      assert(car.visible && traffic.distance>=previous && traffic.distance-previous<=5/60+1e-8);
      peak=Math.max(peak,traffic.speed);
      if(Math.abs(p.y-car.position.y)<1){
        const along=-(p.x-ox)*u-(p.z-oz)*v-traffic.distance;
        const across=(p.x-ox)*v-(p.z-oz)*u-7.2;
        assert(Math.abs(along)>=2.42 || Math.abs(across)>=1.33,JSON.stringify({p,along,across}));
      }
      if(steps++%10===0){
        traffic.draw();
        assert.equal(shadow.userData.contacts,1,String(traffic.distance));
        for(const wheel of wheels){
          assert(Math.abs(.3*wheel.rotation.x-(traffic.distance-85))<1e-6);
          const q=wheel.getWorldPosition(new T.Vector3());
          ray.ray.origin.set(q.x,2,q.z);
          const hit=ray.intersectObject(deck)[0];
          assert(hit);
          error=Math.max(error,Math.abs(q.y-hit.point.y-.30));
        }
      }
    },
    finish(){
      assert(slowing>0);
      console.log({peak,phases:[...phases],wheelError:error,slowing});
      assert(peak===5 && phases.has('waiting') && phases.has('depart') && phases.has('arrived'));
      assert(error<.025);
      traffic.dispose();
      assert.equal(scene.children.length,0);
    }
  };
}
walker.move(0,0);
const stop=drive();
const wait={...visitor(-123.13,7.2),y:-.49};
for(let i=0;i<60*90;i++)stop.step(wait);
assert.equal(stop.traffic.phase,'waiting');
assert.equal(stop.traffic.distance,117.13);
const probe={...visitor(-120,7.2),y:-.49};
for(let i=0;i<60;i++){
  const [dx,dz]=stop.clip(probe,u/15,v/15);
  probe.x+=dx;
  probe.z+=dz;
  stop.step(probe);
}
assert(Math.abs(Math.hypot(probe.x-wait.x,probe.z-wait.z)-3.57)<.001);
const safe={...visitor(-123.13,10.95),y:-.49};
assert.deepEqual(stop.clip({...probe,y:-5},u/15,v/15),[u/15,v/15]);
// Re-enter after the car starts moving. It must brake and yield again.
for(let i=0;i<35;i++)stop.step(safe);
assert.equal(stop.traffic.phase,'depart');
const back={...safe};
for(let i=0;i<56;i++){
  const [dx,dz]=stop.clip(back,-v/15,u/15);
  back.x+=dx;
  back.z+=dz;
  stop.step(back);
}
for(let i=0;i<300;i++)stop.step(back);
assert(stop.traffic.speed<.001 && stop.traffic.distance<121);
for(let i=0;i<60*40;i++)stop.step(safe);
stop.finish();
let minimum=Infinity;
function advance(cast,p,dx,dz,tick){
  [dx,dz]=cast.clip(p,dx,dz,id=>cast.people.has(id));
  if(cast.car)[dx,dz]=cast.car.clip(p,dx,dz);
  const next=walker.move(dx,dz);
  cast.car?.step(next);
  if(tick%2===0)cast.step(next);
  for(const q of cast.people.values()){
    if(Math.abs(q.y-next.y)<1.74)minimum=Math.min(minimum,Math.hypot(next.x-q.x,next.z-q.z));
  }
  assert(minimum>=.50,String(minimum));
  return next;
}
const queue=observe();
for(let i=0;i<30*185;i++)queue.step(block);
const front=queue.people.get('bridge-0');
walker.reset({...block,y:front.y+.008});
let pose=walker.move(0,0);
const run=4*stepTime;
for(let i=1;i<=12;i++)pose=advance(queue,pose,-u*run,-v*run,i);
assert(Math.hypot(pose.x-front.x,pose.z-front.z)<.52);
assert.deepEqual(queue.clip(pose,-u*run,-v*run,()=>false),[-u*run,-v*run]);
assert.deepEqual(queue.clip({...pose,y:front.y-3},-u*run,-v*run,()=>true),[-u*run,-v*run]);
for(let i=1;i<=10;i++)pose=advance(queue,pose,v*run,-u*run,i);
for(let i=1;i<=60;i++)pose=advance(queue,pose,-u*run,-v*run,i);
assert((pose.x-front.x)*u+(pose.z-front.z)*v< -3);
queue.clear();
const [x,z]=islandPath(route).path[islandPreviewStop];
for(const delay of [0,380]){
  const cast=observe();
  cast.car=drive();
  walker.reset({x,y:-4.727,z});
  pose=walker.move(0,0);
  for(let i=0;i<delay;i++)cast.step(pose);
  const guide=courtyardGuide(route,data('courtyard'),{islandStart:true,pavedEdge:true});
  assert.equal(guide.takePhoto(pose),'Île aux Cygnes');
  let ticks=0,yaw=Math.PI;
  for(const name of ['Pont de Bir-Hakeim','Vitrines de Passy']){
    const follow=guide.followPhoto();
    for(let step;(step=follow(pose,yaw,stepTime));){
      assert(++ticks<18000);
      yaw=step.heading;
      const amount=step.forward*strideAmount(step,speed);
      pose=advance(cast,pose,-Math.sin(yaw)*amount,-Math.cos(yaw)*amount,ticks);
    }
    assert.equal(guide.takePhoto(pose),name,JSON.stringify(pose));
  }
  cast.car.finish();
  console.log({delay,ticks,minimum});
}
