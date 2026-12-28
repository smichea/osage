// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import * as T from 'three';
import {loadCityAtlas} from './city-skyline.mjs';
import {cityWater} from './city-water.mjs';

const path=process.argv[2],report=JSON.parse(await readFile(path));
const root=join(dirname(path),'crossing',report.manifests.crossing.sha256+'.json');
const waterPages=JSON.parse(await readFile(root)).pages.filter(p=>p.kind==='water');
const extent=[0,2,3,5].map(i=>(i<3?Math.min:Math.max)(...waterPages.map(p=>p.bounds[i])));
const material=new T.MeshLambertMaterial();
const crossingMaterial=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide});
const atlas=await loadCityAtlas({inventory:basename(path,'.json'),material,crossingMaterial,
  windowXZ:extent,
  read:(layer,name,signal)=>readFile(join(dirname(path),layer,name),{signal})});
const sky=new T.Mesh(new T.SphereGeometry(),new T.MeshBasicMaterial({map:new T.Texture()}));
const origin=new T.Vector3().fromArray(report.daylight.sun);
sky.rotation.y=Math.atan2(origin.z,origin.x)-Math.atan2(3,-5);
const water=cityWater(crossingMaterial,sky);
const shader={...T.ShaderLib.lambert,uniforms:{}};
water.material.onBeforeCompile(shader);
assert.ok(shader.vertexShader.includes('modelMatrix*vec4(transformed,1.)'));
assert.ok(shader.fragmentShader.includes('textureGrad(riverSky'));
const {riverSky,riverTime,riverSlopes,inverseSky,riverDrift}=shader.uniforms;
assert.equal(riverTime,water.time);
assert.equal(riverSky.value,sky.material.map);
const sun=origin.clone().applyQuaternion(sky.quaternion);
assert.ok(sun.clone().applyMatrix3(inverseSky.value).distanceTo(origin)<1e-12);
assert.ok(Math.abs(sun.x/sun.z+5/3)<1e-12);
const tile=riverSlopes.value;
assert.equal(createHash('sha256').update(tile.image.data).digest('hex'),
  '14db8db5975f9e0688dd12cb4f0fdca395efb7f02114a4e104cf2d1c5f69ef22');
const seams=new Map();
let pages=0;
for(const mesh of atlas.group.children) {
  if(mesh.userData.crossing?.kind!=='water') continue;
  ++pages;
  const points=mesh.geometry.attributes.position;
  for(let i=0;i<points.count;++i) {
    const {x,z}=new T.Vector3().fromBufferAttribute(points,i).add(mesh.position);
    if(x%729 && z%729) continue;
    const key=[x,z].join();
    const uv=riverDrift.value.map(({x:w,y:u,z:v})=>[(x+198.5*u)/w,(z+198.5*v)/w]);
    const copies=seams.get(key) ?? [];
    if(copies.length) assert.deepEqual(uv,copies[0]);
    copies.push(uv);
    seams.set(key,copies);
  }
}
assert.equal(pages,waterPages.length);
assert.ok(pages>1 && seams.size>0);
for(const copies of seams.values()) assert.ok([2,4].includes(copies.length));
let released=0,borrowed=0;
for(const item of [water.material,tile]) item.addEventListener('dispose',()=>++released);
for(const item of [crossingMaterial,sky.material.map]) item.addEventListener('dispose',()=>++borrowed);
water.dispose();
const tiles=atlas.group.children.filter(m=>m.userData.crossing?.kind==='water');
const renderer={info:{autoReset:true}};
const camera=new T.PerspectiveCamera();
camera.position.y=50;
let fail=false;
class Probe extends T.Object3D {
  material={uniforms:{}};
  constructor(geometry){super();this.geometry=geometry;}
  onBeforeRender(){
    assert.ok(atlas.group.children.every(m=>m.userData.crossing?.kind!=='water' || !m.visible));
    assert.equal(sky.position.y,2*this.position.y-camera.position.y);
    assert.equal(renderer.info.autoReset,false);
    if(fail) throw Error('probe');
  }
  dispose(){}
}
const plane=cityWater(crossingMaterial,sky,Probe);
const paint=()=>plane.material.onBeforeRender(renderer,null,camera);
const bind=()=>plane.bind(atlas.group,atlas.renderRevision());
bind();
for(const tile of tiles) {
  assert.equal(tile.material,plane.material);
  paint();
}
assert.equal(plane.passes,1);
const draw=()=>{bind();paint();return plane.passes;};
plane.time.value=12;
assert.equal(draw(),1);
camera.position.x++;
camera.updateMatrixWorld();
assert.equal(draw(),2);
camera.aspect=1.5;
camera.updateProjectionMatrix();
assert.equal(draw(),3);
atlas.setLandmarkNight(true);
assert.equal(draw(),4);
atlas.setLandmarkNight(true);
assert.equal(draw(),4);
atlas.setLandmarkNight(false);
fail=true;
bind();
assert.throws(paint,/probe/);
assert.equal(renderer.info.autoReset,true);
assert.equal(sky.position.y,0);
assert.ok(tiles.every(m=>m.visible));
assert.equal(plane.passes,4);
fail=false;
assert.equal(draw(),5);
const revision=atlas.renderRevision();
await atlas.update(extent);
assert.equal(atlas.renderRevision(),revision);
await atlas.update([extent[0],extent[1],extent[0]+1,extent[1]+1]);
assert.ok(atlas.renderRevision()>revision);
await atlas.update(extent);
assert.equal(draw(),6);
plane.invalidate();
assert.equal(draw(),7);
assert.equal(draw(),7);
plane.dispose();
atlas.dispose();
assert.equal(released,2);
assert.equal(borrowed,0);
console.log({pages,seams:seams.size,released,borrowed});
