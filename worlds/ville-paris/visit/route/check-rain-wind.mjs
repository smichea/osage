// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import * as T from 'three';
import {visitConditions} from './conditions.js';
import {weatherCycle} from './regional-weather.js';

globalThis.matchMedia=()=>({matches:false});
globalThis.Option=class {};
const plane=(x,y)=>({positions:[-25,y,-25,x,y,-25,x,y,25,-25,y,25],indices:[0,1,2,0,2,3]});
const wall={positions:[4,0,-25,4,0,25,4,6.4,25,4,6.4,-25],indices:[0,1,2,0,2,3]};
const contact={shapes:[plane(25,0),plane(0,6.4),wall]};
const before=structuredClone(contact);
const camera=new T.PerspectiveCamera(),scene=new T.Scene(),stop=new AbortController();
const select=Object.assign(new EventTarget(),{add(){}});
function episode(windX){
  const key={rainMmH:12,wetness:1,sunY:1,sunX:0,sunZ:0,windX,windZ:0,cloud:1};
  return weatherCycle({weatherHz:30,weather:[{...key,tick:0},{...key,tick:3600}]});
}
const sample=episode(1.5),session={weather:sample(0n)};
const visit=visitConditions(scene,contact,'world',select,stop.signal,undefined,session);
const floor=new T.Mesh(new T.PlaneGeometry(50,50).rotateX(-Math.PI/2),new T.MeshStandardMaterial());
floor.userData.name='collider/road';
visit.visual(floor);
const shader={uniforms:{},vertexShader:'',fragmentShader:''};
floor.material.onBeforeCompile(shader);
function edge(){
  const {coverGrid,coverHeights}=shader.uniforms;
  const {data,width,height}=coverHeights.value.image;
  const {x,z:step}=coverGrid.value;
  const offset=Math.floor(height/2)*width;
  return x+step*data.subarray(offset,offset+width).findIndex((v,i)=>x+i*step>-2 && v<10);
}
const shifted=edge();
assert(Math.abs(shifted-1.5)<.2);
let previous,travel=0,wallHits=0,rings=0;
for(let tick=0n;tick<36n;tick++){
  session.weather=sample(tick);
  visit.draw(camera);
  const rain=scene.getObjectByName('visit-rain'),geo=rain.geometry;
  assert.equal(rain.userData.rainColumns,529);
  const p=geo.attributes.position;
  for(let i=0;i<1058;i+=2){
    const x=p.getX(i),y=p.getY(i),ray=x+y*1.5/6.4;
    const support=ray<=1.5?6.4:ray>=4 && ray<=5.5?(ray-4)*6.4/1.5:0;
    assert(y>=support-1e-5 && y<=support+7.00001);
    assert(Math.abs(p.getX(i+1)+p.getY(i+1)*1.5/6.4-ray)<1e-5);
    if(ray>4 && ray<5.5 && p.getY(i+1)<support+1e-5){
      assert(Math.abs(p.getX(i+1)-4)<1e-5);
      wallHits++;
    }
    if(previous && y<previous[i*3+1]){
      assert(Math.abs(x-previous[i*3]-.05)<1e-5);
      travel++;
    }
  }
  for(let i=1058;i<geo.drawRange.count;i+=12){
    const y=p.getY(i);
    assert(Math.abs(y-.008)<1e-5 || Math.abs(y-6.408)<1e-5);
    rings++;
  }
  previous=p.array.slice(0,1058*3);
}
assert(travel>16000 && wallHits>0 && rings>0);
session.weather=episode(0)(0n);
visit.draw(camera);
const vertical=edge();
assert(Math.abs(vertical)<.2);
assert.deepEqual(contact,before);
stop.abort();
assert.equal(scene.getObjectByName('visit-rain'),undefined);
console.log({shifted,vertical,travel,wallHits,rings});

// Both wind axes and a tilted receiver exercise the inverse projection.
const ramp=plane(25,0);
for(let i=0;i<ramp.positions.length;i+=3)
  ramp.positions[i+1]=.25*ramp.positions[i]-.125*ramp.positions[i+2];
const end=new AbortController();
session.weather={...sample(0n),rainWindZ:-.5};
const incline=visitConditions(scene,{shapes:[ramp]},'world',select,end.signal,undefined,session);
incline.draw(camera);
const drops=scene.getObjectByName('visit-rain'),points=drops.geometry.attributes.position;
const start=drops.userData.rainColumns*2;
assert(drops.geometry.drawRange.count>start);
for(let i=start;i<drops.geometry.drawRange.count;i++){
  const surface=.25*points.getX(i)-.125*points.getZ(i);
  assert(Math.abs(points.getY(i)-surface-.008)<1e-5);
}
console.log('inclined rings',(drops.geometry.drawRange.count-start)/12);
end.abort();

// A roof 6.4 m above the river shifts the edge by exactly 1.5 m.
function riverTrial(floatTargets){
  const scene=new T.Scene(),abort=new AbortController();
  const water=new T.Mesh(new T.PlaneGeometry(50,50).rotateX(-Math.PI/2),new T.MeshStandardMaterial());
  water.userData.name='water/SURF_EAU0000000000144775';
  water.position.y=-6;
  scene.add(water);
  const original=water.material,renderer={extensions:{has:()=>floatTargets}};
  const weather=tick=>({...sample(tick),rainWindZ:-.5});
  const session={weather:weather(0n)};
  const visit=visitConditions(scene,{shapes:[plane(0,.4)]},'world',select,abort.signal,renderer,session);
  visit.visual(water);
  visit.draw(camera);
  if(!floatTargets){
    assert.equal(water.material,original);
    assert(scene.getObjectByName('visit-rain').userData.rainColumns>0);
    abort.abort();
    return;
  }
  const shader={uniforms:{},vertexShader:'',fragmentShader:''};
  water.material.onBeforeCompile(shader);
  const {rainHits,rainOrigin,rainStrength,seineTime}=shader.uniforms;
  const map=rainHits.value,grid=rainOrigin.value;
  const drift=()=>shader.uniforms.seineDrift.value.map(v=>v.toArray());
  const manual=[[24.3,.43,-.61],[10.1,-.19,-.46],[4.7,.16,-.23]];
  const regional=drift();
  assert.equal(session.weather.periodSeconds,120);
  for(const [i,[width,x,z]] of regional.entries()){
    assert.equal(width,manual[i][0]);
    for(const [j,speed] of [x,z].entries()){
      const turns=speed*120/width;
      assert(Math.abs(turns-Math.round(turns))<1e-10);
      assert(Math.abs(speed-manual[i][j+1])<=width/240);
    }
  }
  const {width,data}=map.image;
  assert.equal(data.length,2116);
  const initial=data.slice();
  let total=0,maxError=0,disposed=0;
  map.addEventListener('dispose',()=>disposed++);
  for(let tick=0n;tick<60n;tick++){
    session.weather=weather(tick);
    visit.draw(camera);
    assert.equal(seineTime.value,session.weather.seconds);
    const rain=scene.getObjectByName('visit-rain'),g=rain.geometry,p=g.attributes.position;
    const rings=[];
    for(let i=rain.userData.rainColumns*2;i<g.drawRange.count;i+=12){
      if(Math.abs(p.getY(i)+5.992)>.0001)continue;
      const x=(p.getX(i)+p.getX(i+6))/2;
      assert(x>1.5);
      rings.push([x,p.getZ(i),p.getX(i)-x]);
    }
    for(let i=0;i<data.length;i+=4){
      if(!data[i+3])continue;
      const x=grid.x+((i/4)%width+data[i]/255)*.95+6*grid.z;
      const z=grid.y+(Math.floor(i/(4*width))+data[i+1]/255)*.95+6*grid.w;
      const radius=.015+.086*data[i+2]/255;
      const [rx,rz,rr]=rings.shift();
      maxError=Math.max(maxError,Math.hypot(x-rx,z-rz));
      assert(Math.abs(radius-rr)<.0002);
      total++;
    }
    assert.equal(rings.length,0);
  }
  assert(total>500 && maxError<.004);
  session.weather=weather(0n);
  visit.draw(camera);
  assert.deepEqual(data,initial);
  session.weather={...weather(1n),rainMmH:0};
  visit.draw(camera);
  assert.equal(rainStrength.value,0);
  const state=water.material.userData.seine;
  assert.equal(state.motion,'full');
  for(const [preset,mode] of [['rain','rain'],['night-rain','ray'],['night','ray'],['world','full']]){
    state.dirty=false;
    select.value=preset;
    select.dispatchEvent(new Event('change'));
    assert.equal(water.material.userData.seine,state);
    visit.draw(camera);
    assert.deepEqual(drift(),preset==='world'?regional:manual);
    assert.equal(state.weatherSeconds,preset==='world'?session.weather.seconds:undefined);
    assert.equal(state.motion,mode);
    assert(state.dirty);
  }
  session.weather=weather(1350n);
  select.value='hours';
  select.dispatchEvent(new Event('change'));
  visit.draw(camera);
  assert.equal(shader.uniforms.seineBlend.value,.5);
  assert.equal(rainStrength.value,0);
  assert.deepEqual(drift(),regional);
  assert.equal(seineTime.value,45);
  session.weather=undefined;
  visit.draw(camera);
  assert.equal(seineTime.value,45);
  assert.equal(state.blend.value,.5);
  session.weather=weather(1800n);
  visit.draw(camera);
  assert.equal(state.blend.value,1);
  assert.equal(seineTime.value,60);
  session.weather=weather(900n);
  visit.draw(camera);
  assert.equal(water.material,original);
  select.value='night';
  select.dispatchEvent(new Event('change'));
  visit.draw(camera);
  assert.equal(state.blend.value,1);
  assert.deepEqual(drift(),manual);
  abort.abort();
  assert.equal(disposed,1);
  assert.equal(water.material,original);
  console.log({riverHits:total,maxError});
}
riverTrial(false);
riverTrial(true);
