// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {visitConditions} from './conditions.js';

globalThis.matchMedia=()=>({matches:true});
const scene=new THREE.Scene(),select=new EventTarget(),abort=new AbortController();
const session={weather:{tick:0n,tickHz:30}};
globalThis.Option=class {};
select.add=()=>{};
const conditions=visitConditions(scene,{shapes:[]},'day',select,abort.signal,undefined,session);
const root=new THREE.Group(),original=new THREE.MeshStandardMaterial({roughness:.73});
const ground=new THREE.Mesh(new THREE.PlaneGeometry(10,10),original);
const tower=new THREE.Mesh(new THREE.BoxGeometry(1,330,1).translate(0,165,0),original);
tower.userData={sourceId:'Q243',platformsM:[57,115,276]};
const g=tower.geometry;
g.setAttribute('color',new THREE.BufferAttribute(
  Uint8Array.from({length:96},(_,i)=>[47,31,24,255][i%4]),4,true));
root.add(tower,ground);
conditions.visual(root);
assert.equal(g.attributes.uv1,undefined);
let lit;
for(const value of ['night','day','night-rain','rain','night']){
  select.value=value;
  select.dispatchEvent(new Event('change'));
  assert.equal(ground.material,original);
  assert.equal(original.emissiveMap,null);
  assert.equal(original.emissive.getHex(),0);
  if(value.startsWith('night')){
    lit??=tower.material;
    assert.equal(tower.material,lit);
    assert.equal(lit.emissiveMap.channel,1);
    assert.equal(lit.emissiveMap.image.data.length,32768);
    assert.equal(g.attributes.uv1.count,g.attributes.position.count);
  }else assert.equal(tower.material,original);
}
const sky=scene.children.find(m=>m.isHemisphereLight);
const sun=scene.children.find(m=>m.isDirectionalLight);
const moving=scene.getObjectByName('Grenelle simulated sun');
function sample(tick){
  session.weather={tick,tickHz:30};
  conditions.draw(new THREE.PerspectiveCamera());
  return [scene.background,sky.color.clone().multiplyScalar(sky.intensity),
    sky.groundColor.clone().multiplyScalar(sky.intensity),sun.color.clone().multiplyScalar(sun.intensity)
      .add(moving.color.clone().multiplyScalar(moving.visible?moving.intensity:0))]
    .flatMap(c=>c.toArray());
}
select.value='hours';
select.dispatchEvent(new Event('change'));
const day=sample(900n),night=sample(1800n),half=sample(1350n);
assert.equal(lit.emissiveIntensity,.46);
for(const [i,x] of half.entries())assert(Math.abs(x-(day[i]+night[i])/2)<1e-12);
assert.deepEqual(sample(22950n),half);
const step=sample(1351n);
assert(step.every((x,i)=>x<half[i] && x>night[i]));
const latitude=THREE.MathUtils.degToRad(48.8557191467);
const axis=new THREE.Vector3(0,-Math.sin(latitude),Math.cos(latitude));
const camera=new THREE.PerspectiveCamera(),expected=new THREE.Vector3();
let error=0,previous=0;
for(let i=1;i<22500;i++){
  session.weather={tick:BigInt(22500+i),tickHz:30};
  conditions.draw(camera);
  const direction=moving.position.clone().normalize();
  expected.set(1,0,0).applyAxisAngle(axis,Math.PI*i/22500);
  assert(moving.visible && direction.y>0 && direction.z>0);
  assert(Math.abs(direction.length()-1)<1e-12);
  assert(i<=11250?direction.y>previous:direction.y<previous);
  previous=direction.y;
  error=Math.max(error,direction.distanceTo(expected));
}
assert(error<1e-10);
console.log({solarTicks:22499,error});
select.value='night';
select.dispatchEvent(new Event('change'));
assert.equal(lit.emissiveIntensity,.92);
assert(!moving.visible && sun.visible);
assert.deepEqual(sample(0n),night);
let disposed=0;
for(const item of [lit,lit.emissiveMap])item.addEventListener('dispose',()=>disposed++);
abort.abort();
assert.equal(disposed,2);
assert.equal(tower.material,original);
assert.equal(g.attributes.uv1,undefined);
console.log('Shared ground material, lazy allocation, night reuse, restoration and disposal passed');
