// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import * as THREE from 'three';
import {visitConditions} from './conditions.js';

// Start in rain before GLB admission. The visual roof must supersede
// the floor without ever entering the physical shape list.
globalThis.matchMedia=()=>({matches:true});
const contact={shapes:[{positions:[-40,0,-40,40,0,-40,40,0,40,-40,0,40],indices:[0,1,2,0,2,3]}]};
const original=structuredClone(contact);
const scene=new THREE.Scene(), select=new EventTarget(), abort=new AbortController();
const conditions=visitConditions(scene,contact,'rain',select,abort.signal);
const camera=new THREE.PerspectiveCamera();
conditions.draw(camera);
const rain=()=>scene.getObjectByName('visit-rain');
const floor=rain();
assert.equal(floor.userData.rainColumns,529);
const roof=new THREE.Mesh(new THREE.PlaneGeometry(40,40).rotateX(-Math.PI/2),new THREE.MeshStandardMaterial());
roof.position.y=12;
roof.userData.name='visual/Passy-blocks';
roof.geometry.setAttribute('color',new THREE.BufferAttribute(new Uint8Array(16),4,true));
const root=new THREE.Group();
const street=new THREE.Mesh(new THREE.BoxGeometry(.46,.14,.88),new THREE.MeshStandardMaterial());
street.position.set(1,5.61,-2);
street.userData.name='visual/Passy-avenue';
street.geometry.setAttribute('color',new THREE.BufferAttribute(
  Uint8Array.from({length:96},(_,i)=>[230,210,157,255][i%4]),4,true));
const dry=street.material;
root.add(roof,street);
conditions.visual(root);
conditions.draw(camera);
assert.notEqual(rain(),floor);
assert.equal(rain().userData.rainColumns,529);
for(let i=0;i<rain().geometry.drawRange.count;i++)assert(rain().geometry.attributes.position.getY(i)>=12);
const material=roof.material;
let storm;
for(const value of ['night-rain','night','day','rain','night','night-rain']){
  select.value=value;
  select.dispatchEvent(new Event('change'));
  const dark=value==='night'||value==='night-rain';
  assert.equal(roof.material===material,!dark);
  assert.equal(rain().visible,value==='rain'||value==='night-rain');
  if(value==='night-rain'){
    storm??=street.material;
    assert.equal(street.material,storm);
    assert.equal(storm.roughness,.28);
    assert.deepEqual(storm.userData.passyHighlights.lamps.map(p=>p.toArray()),[[1,5.61,-2]]);
  }else if(value==='night'){
    assert.equal(street.material.lightMap,storm.lightMap);
    assert.equal(street.material.emissiveMap,storm.emissiveMap);
    assert.notEqual(street.material,storm);
  }else if(value==='day')assert.equal(street.material,dry);
}
let released=0;
for(const resource of [storm,storm.lightMap,storm.emissiveMap])
  resource.addEventListener('dispose',()=>released++);
abort.abort();
assert.equal(released,3);
assert.equal(street.material,dry);
assert.equal(street.geometry.attributes.uv2,undefined);
assert.equal(roof.material,material);
assert.equal(roof.geometry.attributes.uv1,undefined);
assert.equal(rain(),undefined);
assert.deepEqual(contact,original);
console.log('529 roof columns, late admission, material restoration and contact equality passed');

const [baseline,candidate]=process.argv.slice(2);
if(baseline&&candidate){
  const read=path=>JSON.parse(readFileSync(join(path,'page.json')));
  const a=read(baseline),b=read(candidate);
  assert.equal(a.digest,b.digest);
  function pixels(folder,key,row){
    const file=join(folder,key+'.png');
    assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'),row.image);
    const rgb=execFileSync('magick',[file,'-depth','8','rgb:-'],{maxBuffer:3000000});
    assert.equal(rgb.length,1280*720*3);
    return rgb;
  }
  for(const name of ['close','mid','above']){
    const old=a.views[name],now=b.views[name];
    assert.deepEqual(old.day,now.day);
    assert.deepEqual(now.day,now.restore);
    assert.equal(now.night.calls,old.night.calls);
    assert.equal(now.night.lamps,old.night.lamps);
    assert(now.night.street.bulbs>0&&now.night.blocks.windows>0);
    assert(now.night.street.bytes+now.night.blocks.bytes<2*1024*1024);
    assert.equal(now.rain.roughness,.28);
    if(name!=='above')assert(now.rain.columns>0);
    for(const preset of ['rain','night']){
      const key=name+'-'+preset;
      const x=pixels(baseline,key,old[preset]),y=pixels(candidate,key,now[preset]);
      let changed=0;
      for(let i=0;i<x.length;i+=3)
        if(Math.max(Math.abs(x[i]-y[i]),Math.abs(x[i+1]-y[i+1]),Math.abs(x[i+2]-y[i+2]))>5)changed++;
      console.log(key,changed,'changed pixels',now[preset].calls,'draws',now[preset].columns,'rain columns');
      assert(changed>(preset==='night'?10000:0));
    }
  }
}

// A translated visual water plane supplies rain beyond the physical deck.
// The bank deliberately shares the water source ID and must not replace it.
const bankScene=new THREE.Scene(), stop=new AbortController();
const deck={shapes:[{positions:[-40,1,-40,0,1,-40,0,1,40,-40,1,40],indices:[0,1,2,0,2,3]}]};
const prior=structuredClone(deck);
const bankVisit=visitConditions(bankScene,deck,'night-rain',new EventTarget(),stop.signal);
const surface=new THREE.Mesh(new THREE.PlaneGeometry(80,80).rotateX(-Math.PI/2),new THREE.MeshStandardMaterial());
surface.position.y=-6;
surface.userData={name:'water/SURF_EAU0000000000144775',sourceId:'SURF_EAU0000000000144775'};
const bank=surface.clone();
bank.position.y=8;
bank.userData.name='visual/Grenelle-riverbank';
const reach=new THREE.Group();
reach.add(surface,bank);
bankVisit.visual(reach);
bankVisit.draw(camera);
const drops=bankScene.getObjectByName('visit-rain');
assert.equal(drops.userData.rainColumns,529);
let wet=0,covered=0,high=0;
const points=drops.geometry.attributes.position;
for(let i=0;i<529*2;i+=2){
  const y=points.getY(i);
  if(points.getX(i)<0){
    assert(y>=1&&y<=8);
    covered++;
  }else{
    assert(y>=-6&&y<=8);
    if(y<0)wet++;
    if(y>4)high++;
  }
}
assert(covered>200&&wet>50&&high>20);
assert.deepEqual(deck,prior);
stop.abort();
console.log({covered,wet,high});
