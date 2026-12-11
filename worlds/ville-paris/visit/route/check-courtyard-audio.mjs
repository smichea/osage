// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {mock} from 'node:test';
import {courtyardPath,installCourtyardAudio} from './courtyard-audio.js';

const rect=[[-.95,0,0],[.95,0,0],[.95,2.7,0],[-.95,2.7,0]];
const recipe={
  version:1,door_id:'door',door_sha256:'door-sha',source_contact_sha256:'contact-sha',source_m:[0,1.5,-1],
  material:{bands_hz:[250,1000,4000],transmission:[.25,.04,.0025]},
  rooms:[['street',-1.5,0],['court',0,1.5]].map(([id,z0,z1])=>({id,origin_m:[0,0,0],yaw_deg:0,bounds_m:[[-1,0,z0],[1,2.75,z1]]})),
  portal:{rooms:['street','court'],corners_m:rect},
  panel_corners_m:{closed:rect,open:rect.map(([x,y])=>[-.95,y,x+.95])},
};
const content={sha256:role=>role+'-sha'};
const closed={id:'door',revision:0n,open:false}, open={...closed,revision:1n,open:true};
const path=courtyardPath(recipe,{id:'door'},content), dry=[1,1,1], wet=recipe.material.transmission;
const at=(x,z,state=closed)=>path([x,1.5,z],0,0,state);
assert.deepEqual(at(0,-.8).energy,dry);
assert.deepEqual(at(0,1).energy,wet);
assert.deepEqual(at(0,1,open).energy,dry);
assert.deepEqual(at(-.99,1.4,open).energy,wet);  // Intercepts the rotated leaf inside the court.
assert.equal(at(.999,.001),undefined);           // Inside the cell, but the segment hits the jamb.
assert.equal(at(0,1.51),undefined);              // No path defined beyond the measured volumes.
assert.equal(path([0,3,1],0,0,open),undefined);
assert.equal(path([0,1.5,1],0,0,undefined),undefined);
assert.equal(path([0,1.5,1],0,0,{...closed,id:'another'}),undefined);
assert.equal(at(0,1,{...open,revision:18446744073709551615n}).revision,'18446744073709551615');
assert.throws(()=>courtyardPath({...recipe,source_contact_sha256:'old'},{id:'door'},content));
const moved=[.5,1.8,1], initial=path(moved,0,0,open), turned=path(moved,Math.PI/2,.25,open);
assert.deepEqual(initial.relative,[-.5,1.5-1.8,-2]);
assert.ok(Math.abs(turned.relative[0]-2)<1e-9);
assert.ok(Math.abs(Math.hypot(...turned.relative)-Math.hypot(...initial.relative))<1e-9);

if (process.argv[2]) {
  const file=process.argv[2],f=JSON.parse(await readFile(file)).files;
  const load=async k=>JSON.parse(await readFile(join(dirname(dirname(file)),f[k].path)));
  const cooked=await load('doorAcoustics'),door=await load('door');
  const sample=courtyardPath(cooked,door,{sha256:k=>f[k].sha256});
  const centre=cooked.listener_m, s={...closed,id:door.id};
  assert.deepEqual(sample(centre,0,0,s).energy,cooked.material.transmission);
  assert.deepEqual(sample(centre,0,0,{...s,open:true}).energy,dry);
  assert.deepEqual(sample(cooked.source_m,0,0,s).energy,dry);
  assert.equal(sample([0,0,0],0,0,s),undefined);
  console.log('Verified both poses and the source cell in',file);
}

const button=new EventTarget(), labels={};
button.setAttribute=(k,v)=>{labels[k]=v;};
let activePath=at(0,1), failed, paths=[], strikes=[], resets=0, closedVoices=0;
const create=({onError})=>{
  failed=onError;
  return {activate:async()=>true,remotePath:p=>{paths.push(p);return true;},
    remoteStrike:id=>strikes.push(id),resetRemote:()=>resets++,dispose:()=>closedVoices++};
};
const errors=[],session=new AbortController();
mock.timers.enable({apis:['setTimeout']});
try {
  const control=installCourtyardAudio(button,create,()=>activePath,e=>errors.push(e),session.signal);
  const click=async()=>{button.dispatchEvent(new Event('click'));await Promise.resolve();await Promise.resolve();};
  control.update();
  assert.deepEqual(paths,[]);
  await click();
  assert.equal(labels['aria-pressed'],'true');
  assert.equal(paths[0].revision,'0');
  mock.timers.tick(540);
  assert.deepEqual(strikes,[1]);
  activePath=at(0,1,open);control.update();
  assert.equal(paths[1].revision,'1');
  activePath=undefined;control.update();
  mock.timers.tick(1500);
  assert.equal(resets,1);
  assert.deepEqual(strikes,[1]);
  activePath=at(0,-.6);control.update();
  mock.timers.tick(540);
  assert.deepEqual(strikes,[1,2]);
  await click();
  assert.equal(labels['aria-pressed'],'false');
  assert.equal(closedVoices,1);
  await click();
  failed(Error('worklet interrupted'));
  assert.equal(labels['aria-pressed'],'false');
  assert.equal(errors.length,1);
  await click();
  session.abort();
  assert.equal(button.disabled,true);
  mock.timers.tick(1000);
  assert.deepEqual(strikes,[1,2]);
  assert.equal(closedVoices,3);
} finally {mock.timers.reset();}
console.log('Courtyard aperture, rotated leaf, head orientation, revisions, mute, re-entry and cleanup passed.');
