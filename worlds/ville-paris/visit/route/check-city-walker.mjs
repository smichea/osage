// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Driven by check-city-walker.py on a disposable region.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import * as T from 'three';
import {loadCityAtlas} from './city-skyline.mjs';
import {openContent,joinVisit} from './shared.js';

const [path,control,gateway,expected]=process.argv.slice(2);
const points=JSON.parse(await readFile(control));
const atlas=await loadCityAtlas({inventory:basename(path,'.json'),windowXZ:[0,0,0,0],
  material:new T.MeshLambertMaterial(),crossingMaterial:new T.MeshLambertMaterial({vertexColors:true}),
  read:(layer,name,signal)=>readFile(join(dirname(path),layer,name),{signal})});
const signal=AbortSignal.timeout(15000);
const expiry=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)));
const visit=joinVisit(gateway,'websocket',undefined,()=>{});
try {
  const {base,digest}=await Promise.race([visit.descriptor,expiry]);
  assert.equal(base,expected);
  const content=await openContent(base,digest,signal);
  await assert.rejects(atlas.bindWalker({...content,digest:'0'.repeat(64)}),/incompatible/);
  const {project,route}=await atlas.bindWalker(content);
  assert.throws(()=>project({x:NaN,y:0,z:0}),RangeError);
  const origin=project({x:0,y:0,z:0}).xz;
  const derivative=(x,z)=>{
    const hi=project({x,y:0,z}).xz,lo=project({x:-x,y:0,z:-z}).xz;
    return hi.map((value,i)=>(value-lo[i])/2);
  };
  const dx=derivative(1,0),dz=derivative(0,1);
  let error=0,translation=0,affine=0;
  const start=performance.now();
  for(const [x,y,z,u,h,v] of points) {
    const {xz,feet}=project({x,y,z});
    error=Math.max(error,Math.hypot(u-xz[0],v-xz[1]));
    translation=Math.max(translation,Math.hypot(u-x-origin[0],v-z-origin[1]));
    affine=Math.max(affine,Math.hypot(u-origin[0]-x*dx[0]-z*dz[0],v-origin[1]-x*dx[1]-z*dz[1]));
    assert.ok(Math.abs(feet-h)<1e-10);
  }
  const elapsed=performance.now()-start;
  if(process.argv.includes('--stride-evidence')) {
    const {CityStride}=await import('./city-footsteps.mjs');
    const gait=new CityStride(),legacy=new CityStride();
    const live=[];
    let next=Promise.withResolvers(),goal=0n;
    visit.onWalk((id,pose)=>{
      if(!pose || pose.applied!==goal) return;
      const {x,y,z,applied}=pose;
      live.push({x,y,z,applied:Number(applied),...project(pose)});
      next.resolve({id,pose});
    });
    visit.ready();
    const first=await Promise.race([next.promise,expiry]);
    let before=first.pose;
    const counts=[];
    let peak=0;
    for(const run of [false,true]) {
      gait.reset();
      legacy.reset();
      const commands=Array.from({length:6},(_,n)=>({forward:n<3?1:-1,right:0,run,heading:0}));
      for(let i=0;i<20;i++) {
        next=Promise.withResolvers();
        goal+=6n;
        assert.notEqual(visit.sendWalk(first.id,goal-5n,commands),false);
        const {id,pose}=await Promise.race([next.promise,expiry]);
        assert.equal(id,first.id);
        assert.equal(pose.unimpededSteps,6);
        peak=Math.max(peak,Math.hypot(pose.x-before.x,pose.z-before.z));
        gait.advance(before,pose,goal,undefined,commands);
        legacy.advance(before,{...pose,unimpededSteps:undefined},goal,undefined,commands);
        before=pose;
      }
      assert.equal(gait.cadence.id,run?10:3);
      assert.equal(legacy.cadence.id,0);
      counts.push({run,strikes:gait.cadence.id,legacy:legacy.cadence.id});
    }
    assert(peak<.0001);
    console.log(JSON.stringify({live,peak,counts}));
  } else {
    assert.ok(error<1e-6 && points.length>0);
    const first=Promise.withResolvers(),last=Promise.withResolvers();
    const live=[];
    visit.onWalk((id,pose)=>{
      if(!pose) return;
      const {x,y,z,applied}=pose;
      live.push({x,y,z,applied:Number(applied),...project(pose)});
      first.resolve({id,applied});
      if(applied>=24n) last.resolve(id);
    });
    visit.ready();
    const {id,applied}=await Promise.race([first.promise,expiry]);
    assert.equal(applied,0n);
    const [a,b]=route.map(row=>row.xz);
    const heading=Math.atan2(a[0]-b[0],a[1]-b[1]);
    const steps=Array.from({length:24},()=>({forward:1,right:0,run:false,heading}));
    assert.notEqual(visit.sendWalk(id,1n,steps),false);
    assert.equal(await Promise.race([last.promise,expiry]),id);
    visit.stop();
    const [x,z]=live.at(-1).xz;
    const distance=Math.hypot(x-live[0].xz[0],z-live[0].xz[1]);
    assert.ok(distance>.5 && distance<.6,JSON.stringify(live.at(-1)));
    await atlas.update([x-70,z-70,x+70,z+70]);
    assert.ok(atlas.group.children.some(m=>m.userData.crossing?.kind==='bridge'));
    assert.ok(atlas.cell(x,z)?.parts.length);
    console.log(JSON.stringify({samples:points.length,error,translation,affine,elapsed,distance,live}));
  }
} finally {
  visit.stop();
  atlas.dispose();
}
