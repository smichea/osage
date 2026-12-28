// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {courtyardPath} from './courtyard-audio.js';

const [manifestArg,wasmArg,outputArg]=process.argv.slice(2);
if (!manifestArg || !wasmArg) throw Error('usage: measure-mobile-door-pcm.mjs manifest.json osage_sound_web.wasm [output.json]');
const manifestPath=resolve(manifestArg),manifest=JSON.parse(await readFile(manifestPath));
const files=manifest.files,store=dirname(dirname(manifestPath));
const load=async role=>JSON.parse(await readFile(join(store,files[role].path)));
const [recipe,door,wasm]=await Promise.all([load('doorAcoustics'),load('door'),readFile(wasmArg)]);
const path=courtyardPath(recipe,door,{sha256:role=>files[role].sha256});
const contains=room=>p=>{
  const a=room.yaw_deg*Math.PI/180,c=Math.cos(a),s=Math.sin(a),dx=p[0]-room.origin_m[0],dz=p[2]-room.origin_m[2];
  const q=[c*dx-s*dz,p[1]-room.origin_m[1],s*dx+c*dz];
  return q.every((v,i)=>v>=room.bounds_m[0][i]&&v<=room.bounds_m[1][i]);
};
const world=(room,x,y,z)=>{
  const a=room.yaw_deg*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
  return [room.origin_m[0]+c*x+s*z,room.origin_m[1]+y,room.origin_m[2]-s*x+c*z];
};
const street=recipe.rooms.find(r=>r.id===recipe.portal.rooms[0]);
const court=recipe.rooms.find(r=>r.id===recipe.portal.rooms[1]);
const cases=[
  {name:'closed',source:world(street,0,.18,-.8),eye:world(court,0,1.65,.8),open:false,expected:recipe.material.transmission},
  {name:'open',source:world(street,0,.18,-.8),eye:world(court,0,1.65,.8),open:true,expected:[1,1,1]},
  {name:'reclosed',source:world(street,0,.18,-.8),eye:world(court,0,1.65,.8),open:false,expected:recipe.material.transmission},
  {name:'same-side',source:world(court,0,.18,.55),eye:world(court,.1,1.65,1.05),open:false,expected:[1,1,1]},
];
for (const c of cases) {
  assert(contains(c.name==='same-side'?court:street)(c.source),c.name+' source cell');
  assert(contains(c.name==='same-side'?court:court)(c.eye),c.name+' eye cell');
}
const api=(await WebAssembly.instantiate(wasm,{})).instance.exports;
function render(c,energy){
  const p=path.forSource(c.source,c.eye,0,0,{id:door.id,revision:BigInt(c.name==='open'?2:c.name==='reclosed'?3:1),open:c.open});
  assert(p,'path unavailable: '+c.name);assert.deepEqual(p.energy,c.expected,c.name+' energy');
  api.remote_reset();assert.equal(api.remote_path(...energy,...p.relative),1);
  const block=api.sound_block();for(let i=0;i<400;i++)api.remote_render();
  assert.equal(api.remote_strike(17,1.4),1);
  const pcm=new Float32Array(2*16384);
  for(let i=0;i<pcm.length;i+=2*block){const ptr=api.remote_render();pcm.set(new Float32Array(api.memory.buffer,ptr,2*block),i);}
  return {path:p,pcm};
}
const rows=[];
for (const c of cases) {
  const seen=render(c,c.expected),direct=render(c,[1,1,1]);
  let signal=0,baseline=0,peak=0;
  for(let i=0;i<seen.pcm.length;i++){signal+=seen.pcm[i]**2;baseline+=direct.pcm[i]**2;peak=Math.max(peak,Math.abs(seen.pcm[i]));}
  assert(signal>0&&baseline>0&&peak>1e-5,c.name+' produced silent PCM');
  rows.push({name:c.name,revision:seen.path.revision,source_m:c.source,eye_m:c.eye,energy:seen.path.energy,
    framesPerChannel:seen.pcm.length/2,rmsLevelAgainstDirectDb:10*Math.log10(signal/baseline),peak});
}
for (const name of ['closed','reclosed']) assert(rows.find(r=>r.name===name).rmsLevelAgainstDirectDb < -5,name+' attenuation');
for (const name of ['open','same-side']) assert(Math.abs(rows.find(r=>r.name===name).rmsLevelAgainstDirectDb)<1e-6,name+' direct control');
const report={manifest_sha256:manifestPath.split('/').at(-1).replace(/\.json$/,''),wasm_sha256:(await import('node:crypto')).createHash('sha256').update(wasm).digest('hex'),rows};
if(outputArg) await writeFile(outputArg,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
