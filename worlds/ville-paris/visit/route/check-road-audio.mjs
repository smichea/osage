// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {create,createFileRegistry,fromBinary,toBinary} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import {World} from '@osage/sdk';
import {convoyVoices} from './city-footsteps.mjs';
import {courtyardPath} from './courtyard-audio.js';
import {soundCues} from './sound-cues.js';
import {roadAudio,roadFootfalls} from './road-audio.js';
import {createRemoteFootstepAudio} from '../../../../crates/osage-sound-web/web/footsteps.js';

const [wasmPath,descriptorPath]=process.argv.slice(2);
const wasm=await readFile(wasmPath);
const files=fromBinary(FileDescriptorSetSchema,await readFile(descriptorPath)).file;
const schema=createFileRegistry(files.find(f=>f.package==='paris.impact.v1'),()=>undefined).getMessage('paris.impact.v1.Limbs');
const world=new World({schemas:{types:[{id:7,name:'paris.impact_limbs/1'}]}});
assert.equal(roadAudio(new World({}),files),undefined);
const receive=roadAudio(world,files), hits=[];
const walker=2n, vehicle=3n;
const onset={vehicle,tick:169n,substep:6,part:5,pointM:[-0.26,.84,3.11],workJ:0.08769759};
const packet=(tick,onsets,entity=8n)=>{
  const value=toBinary(schema,create(schema,{walker,tick,onsets}));
  return world.apply({message:{case:'entityEnter',value:{entity,components:[{type:7,value}]}}});
};
// The SDK can drive a visible cue before an audio graph even exists.
const label={textContent:''},toggle=new EventTarget(),connection=new AbortController();
toggle.checked=true;
const captions=soundCues(label,toggle,connection.signal);
const collect=hit=>{
  hits.push(hit);
  captions.show(true,hit.point,{x:0,y:1.65,z:0},0);
};
receive(packet(170n,[onset,{...onset,tick:171n}]),collect);
assert.equal(hits.length,0);
assert.equal(label.textContent,'');
receive(packet(170n,[onset]),collect);
assert.equal(label.textContent,'Choc · derrière · 3 m');
captions.clear();
receive(packet(172n,[onset],9n),collect);
assert.equal(label.textContent,'');
connection.abort();
assert.equal(hits.length,1);
assert.equal(hits[0].id,'3/2/169/6');
assert.equal(hits[0].offset,600);
const second={...onset,tick:238n,substep:7,part:1,workJ:11.458916};
const value=toBinary(schema,create(schema,{walker,tick:243n,onsets:[second]}));
receive(world.apply({message:{case:'state',value:{tick:122n,values:[{entity:9n,component:{type:7,value}}]}}}),collect);
receive(packet(244n,[second]),collect);
assert.equal(hits.length,2);
const reconnect=roadAudio(world,files);
reconnect(packet(170n,[onset]),collect);
assert.deepEqual(hits[0],hits[2]);
const large=0xfffffffffffffffan;
reconnect(packet(large+4n,[{...onset,tick:large,vehicle:large},{...second,tick:large+3n}]),collect);
assert.equal(hits[3].id,large+'/2/'+large+'/6');
assert.equal(hits[4].offset,3100);

// Exercise the shipped worklet and Wasm. Replace only browser I/O and clocks.
let Processor, processor;
globalThis.fetch=async()=>new Response(wasm,{headers:{'Content-Type':'application/wasm'}});
globalThis.sampleRate=48000;
globalThis.currentTime=globalThis.currentFrame=0;
globalThis.registerProcessor=(name,ctor)=>{assert.equal(name,'osage-remote-footsteps');Processor=ctor;};
globalThis.AudioWorkletProcessor=class {
  port={postMessage:message=>queueMicrotask(()=>this.reply(message))};
};
globalThis.AudioContext=class {
  state='running';
  get currentTime(){return currentFrame/48000;}
  audioWorklet={addModule:url=>import(url)};
  async resume(){}
  async close(){this.state='closed';}
};
globalThis.AudioWorkletNode=class {
  constructor(context,name,options){
    processor=new Processor(options);
    this.port={postMessage:data=>processor.port.onmessage({data:structuredClone(data)}),close(){}};
    processor.reply=data=>this.port.onmessage?.({data});
  }
  connect(){}
  disconnect(){}
};
function render(blocks){
  const pair=[new Float32Array(128*blocks),new Float32Array(128*blocks)];
  for(let i=0;i<blocks;i++){
    processor.process([], [pair.map(ch=>ch.subarray(i*128,i*128+128))]);
    globalThis.currentFrame+=128;
    globalThis.currentTime=currentFrame/48000;
  }
  assert(pair.every(ch=>ch.every(x=>Number.isFinite(x) && Math.abs(x)<=1)));
  return pair;
}
const receipts=[];
const audio=createRemoteFootstepAudio({onStrike:r=>receipts.push(r)});
const right={...hits[0],relative:[3.43,0,0],energy:[1,1,1]};
assert(!audio.impact(right));
await audio.activate();
assert(!audio.impact({...right,energy:[1,-1,1]}));
assert(audio.impact(right));
const [l,r]=render(38).map(ch=>ch.subarray(0,4800));
const energy=x=>x.reduce((s,v)=>s+v*v,0);
const first=r.findIndex(x=>Math.abs(x)>1e-8);
assert(first>=1080 && first<1090,first);
assert(energy(r)>energy(l) && energy(r)>0);
if (process.env.OSAGE_TEST_ROAD_PCM) {
  const pcm=await readFile(process.env.OSAGE_TEST_ROAD_PCM);
  assert.equal(pcm.length,4800*2*4);
  let peak=0;
  for (let i=0;i<4800;i++) {
    peak=Math.max(peak,Math.abs(pcm.readFloatLE(i*8)-l[i]),Math.abs(pcm.readFloatLE(i*8+4)-r[i]));
  }
  console.log({nativeComparisonFrames:4800,peak});
  assert(peak<1e-5);
}
await Promise.resolve();
assert.deepEqual(receipts.map(e=>e.id),[right.id]);
audio.resetRemote();
assert(render(10).every(ch=>energy(ch)===0));
assert(audio.impact({...right,energy:[0,0,0]}));
assert(render(20).every(ch=>energy(ch)===0));
audio.resetRemote();
globalThis.currentTime+=.2;
assert(audio.impact(right));
assert(render(20).every(ch=>energy(ch)===0));
await Promise.resolve();
const before=receipts.length;
for(let i=0;i<8;i++) assert(audio.impact({...right,id:String(i)}));
assert(!audio.impact(right));
await Promise.resolve();
assert(audio.impact(right));
await Promise.resolve();
assert.equal(receipts.length-before,8);
render(400);
assert(audio.impact({...right,...hits[1]}));
await Promise.resolve();
assert.equal(receipts.at(-1).id,hits[1].id);
// Replay the same strike across the native listener's two-room fixture.
const face=[[-.95,0,0],[.95,0,0],[.95,2.7,0],[-.95,2.7,0]];
const material={bands_hz:[250,1000,4000],transmission:[.25,.04,.0025]};
const passage=courtyardPath({
  version:1,door_id:'grenelle-door',door_sha256:'door',source_contact_sha256:'contact',
  source_m:[0,1.5,-1.05],material,
  rooms:[['street',-1.5,0],['court',0,1.5]].map(([id,a,b])=>({
    id,origin_m:[0,0,0],yaw_deg:0,bounds_m:[[-1,0,a],[1,2.75,b]]
  })),
  portal:{rooms:['street','court'],corners_m:face},
  panel_corners_m:{closed:face,open:face.map(([x,y])=>[-.95,y,x+.95])},
},{id:'grenelle-door'},{sha256:role=>role});
const buffers=[false,true].map(open=>{
  audio.resetRemote();
  const path=passage.forSource([0,1.5,-1.05],[0,1.5,1.05],0,0,{id:'grenelle-door',open,revision:BigInt(open)});
  assert(audio.impact({...right,...path}));
  return render(400);
});
if(process.argv[4]) {
  const {checkPassages}=await import('./check-road-passages.js');
  const module=await readFile(process.argv[4]);
  const courtWalk=[];
  const paths=await checkPassages(assert,name=>readFile(process.argv[5]+'/'+name+'_descriptors.bin'),
    ()=>WebAssembly.instantiate(module),process.argv[6] && JSON.parse(await readFile(process.argv[6],'utf8')),courtWalk);
  const runs=paths.map(path=>{
    audio.resetRemote();
    assert(audio.impact({...right,...path}));
    return render(400);
  });
  const levels=runs.map(([l,r])=>energy(l)+energy(r));
  const db=levels.map(level=>10*Math.log10(level/levels[3]));
  console.log({seriesEnergy:levels.slice(0,5),seriesDb:db.slice(0,5)});
  if(process.argv[6]) {
    assert.deepEqual(runs[5],runs[7]);
    assert.equal(courtWalk.length,640);
    const reference=process.env.OSAGE_TEST_COURT_WALK_PCM && await readFile(process.env.OSAGE_TEST_COURT_WALK_PCM);
    const source=JSON.parse(await readFile(process.argv[6],'utf8')).source.map(Math.fround);
    audio.resetRemote();
    let peak=0,steps=0,offset=0,interval=0;
    for(const [draw,path] of courtWalk.entries()) {
      audio.updateGroundSteps(()=>path);
      if(draw%32===0) assert(audio.groundStep(++steps,1.4,source,path));
      const pair=render(6);
      interval+=energy(pair[0])+energy(pair[1]);
      if(draw%32===31) {
        assert(interval>1e-10);
        interval=0;
      }
      for(let i=0;i<pair[0].length;i++) for(const ear of pair) {
        if(reference) peak=Math.max(peak,Math.abs(ear[i]-reference.readFloatLE(offset)));
        offset+=4;
      }
    }
    console.log({walkFrames:offset/8,steps,walkPeak:reference ? peak : undefined});
    if(reference) {
      assert.equal(reference.length,offset);
      assert(peak<1e-5);
    }
    const arrivalDb=10*Math.log10(levels[5]/levels[6]);
    assert(Math.abs(arrivalDb+6.0346)<.1);
    console.log({arrivalDb,arrivalDistance:Math.hypot(...paths[5].relative)});
    if(process.env.OSAGE_TEST_ARRIVAL_PCM) {
      const native=await readFile(process.env.OSAGE_TEST_ARRIVAL_PCM);
      let offset=0, peak=0;
      for(const pair of runs.slice(5)) for(let i=0;i<pair[0].length;i++) for(const ear of pair) {
        peak=Math.max(peak,Math.abs(ear[i]-native.readFloatLE(offset)));
        offset+=4;
      }
      assert.equal(offset,native.length);
      console.log({arrivalStereoFrames:offset/8,peak});
      assert(peak<1e-5);
    }
  }
  assert.deepEqual(runs[1],runs[2]);
  assert.deepEqual(runs[3],runs[4]);
  assert(Math.abs(db[0]+12.0592)<.01 && Math.abs(db[1]+6.0346)<.01);
}
function amplitude(samples,hz){
  let x=0,y=0;
  for(let i=0;i<samples.length;i++){
    const phase=i*2*Math.PI*hz/48000;
    x+=samples[i]*Math.cos(phase);
    y+=samples[i]*Math.sin(phase);
  }
  return Math.hypot(x,y);
}
for (const [k,hz] of material.bands_hz.entries()){
  const [shut,open]=buffers.map(pair=>amplitude(pair[0],hz));
  const measured=20*Math.log10(shut/open), expected=10*Math.log10(material.transmission[k]);
  console.log({hz,measured,expected});
  assert(Math.abs(measured-expected)<=3);
}
if(process.env.OSAGE_TEST_DOOR_PCM){
  const pcm=await readFile(process.env.OSAGE_TEST_DOOR_PCM);
  let at=0, peak=0;
  for(const pair of buffers) for(let i=0;i<pair[0].length;i++) for(const ch of pair) {
    peak=Math.max(peak,Math.abs(ch[i]-pcm.readFloatLE(at)));
    at+=4;
  }
  assert.equal(at,pcm.length);
  console.log({doorSamples:at/4,peak});
  assert(peak<1e-5);
}
audio.resetRemote();
assert(audio.remotePath({energy:[1,1,1],relative:[Math.fround(3.43),0,0],revision:'0'}));
assert(audio.remoteStrike(1,2.5));
const step=render(160);
const stepFirst=step[1].findIndex(x=>Math.abs(x)>1e-8);
assert(stepFirst>=480 && stepFirst<500,stepFirst);
if(process.env.OSAGE_TEST_STEP_PCM) {
  const pcm=await readFile(process.env.OSAGE_TEST_STEP_PCM);
  assert.equal(pcm.length,step[0].length*8);
  let peak=0;
  for(let i=0;i<step[0].length;i++) for(let ear=0;ear<2;ear++)
    peak=Math.max(peak,Math.abs(step[ear][i]-pcm.readFloatLE(i*8+ear*4)));
  console.log({stepFirst,stepSamples:pcm.length/4,peak});
  assert(peak<1e-5);
}
// Render the same contact with the single-source baseline and independent
// paths. The 180-degree turn occurs between the heel and sole.
const point=[Math.fround(3.43),0,0], other=[-2,0,0];
const route=(xyz,draw,door)=>({
  relative:[Math.fround(xyz[0]-Math.fround(Math.fround(.02)*draw))*(draw>=4 ? -1 : 1),0,0],
  energy:door && draw>=6 && draw<12 && xyz[0]>0 ? [.25,.04,.0025] : [1,1,1],
  revision:String(draw)
});
function walk(mode,door=false) {
  audio.resetRemote();
  const pcm=new Float32Array(2*128*160);
  for(let draw=0;draw<32;draw++) {
    const resolve=xyz=>route(xyz,draw,door);
    if(mode==='baseline') {
      assert(audio.remotePath(resolve(point)));
      if(!draw) assert(audio.remoteStrike(1,2.5));
    } else {
      audio.updateGroundSteps(resolve);
      if(!draw && mode!=='other') assert(audio.groundStep(1,2.5,point,resolve(point)));
      if(draw===2 && (mode==='other' || mode==='both')) assert(audio.groundStep(2,1.4,other,resolve(other)));
    }
    const pair=render(5);
    for(let i=0;i<5*128;i++) for(let ear=0;ear<2;ear++) pcm[2*(draw*5*128+i)+ear]=pair[ear][i];
  }
  return pcm;
}
const moving=walk('first'), legacy=walk('baseline');
const firstWet=walk('first',true), legacyWet=walk('baseline',true);
const secondDry=walk('other',true), together=walk('both',true);
let singlePeak=0, overlapPeak=0, nativePeak=0;
const nativeMove=process.env.OSAGE_TEST_MOVING_PCM && await readFile(process.env.OSAGE_TEST_MOVING_PCM);
if(nativeMove) assert.equal(nativeMove.length,moving.length*4);
for(let i=0;i<moving.length;i++) {
  singlePeak=Math.max(singlePeak,Math.abs(legacy[i]-moving[i]),Math.abs(legacyWet[i]-firstWet[i]));
  overlapPeak=Math.max(overlapPeak,Math.abs(together[i]-Math.fround(firstWet[i]+secondDry[i])));
  if(nativeMove) nativePeak=Math.max(nativePeak,Math.abs(nativeMove.readFloatLE(i*4)-moving[i]));
}
console.log({singlePeak,overlapPeak,nativePeak:nativeMove ? nativePeak : undefined});
assert(energy(moving)>0 && energy(secondDry)>0 && energy(firstWet)<energy(moving));
assert(singlePeak<1e-5 && overlapPeak<1e-7 && nativePeak<1e-5);
audio.resetRemote();
assert(audio.groundStep(1,2.5,point,route(point,0)));
assert(!audio.groundStep(1,2.5,point,route(point,0)));
assert.deepEqual(render(160),step);
audio.resetRemote();
assert(render(10).every(ch=>energy(ch)===0));
const heelName='paris.impact_footfall/1';
const heelSchema=createFileRegistry(files.find(f=>f.package==='paris.impact.v1'),()=>undefined).getMessage('paris.impact.v1.Footfall');
const street=new World({schemas:{types:[{id:7,name:heelName}]}});
const heel=roadFootfalls(street,files);
assert.equal(roadFootfalls(world,files),undefined);
street.apply({message:{case:'entityEnter',value:{entity:2n,components:[]}}});
const packets=process.env.OSAGE_TEST_HEEL_REPLAY ?
  JSON.parse(await readFile(process.env.OSAGE_TEST_HEEL_REPLAY,'utf8')).packets :
  [false,true].map((paving,i)=>toBinary(heelSchema,create(heelSchema,{
    tick:BigInt(10+i*10),sequence:7+i,feetM:[1,0,1],speedMps:1.4,paving
  })));
const nativeHeels=process.env.OSAGE_TEST_HEEL_PCM && await readFile(process.env.OSAGE_TEST_HEEL_PCM);
let peakError=0,bytes=0,asphalt=0;
for(const packet of packets) {
  const value=Uint8Array.from(packet),hit=fromBinary(heelSchema,value),received=[];
  for(const tick of [hit.tick+1n,hit.tick+2n]) {
    const events=street.apply({message:{case:'state',value:{tick,values:[{entity:2n,component:{type:7,value}}]}}});
    heel(events,(id,step)=>received.push(step));
  }
  assert.equal(received.length,1);
  const {sequence,speed,material,pose}=received[0];
  assert.equal(sequence,hit.sequence);
  assert.equal(material,hit.paving?'paving':'asphalt');
  if(!hit.paving) asphalt++;
  const {x,y,z}=pose.translation,relative=[x,Math.fround(y+Math.fround(.08)),z];
  audio.resetRemote();
  assert(audio.groundStep(100+sequence,speed,relative,{relative,energy:[1,1,1]},sequence,material));
  const channels=render(160);
  assert(energy(channels[0])+energy(channels[1])>0);
  for(let i=0;i<channels[0].length;i++) for(const ch of channels) {
    if(nativeHeels) peakError=Math.max(peakError,Math.abs(ch[i]-nativeHeels.readFloatLE(bytes)));
    bytes+=4;
  }
}
assert(asphalt>0 && asphalt<packets.length);
if(nativeHeels) assert.equal(nativeHeels.length,bytes);
console.log({heels:packets.length,asphalt,samples:bytes/4,peakError:nativeHeels ? peakError : undefined});
assert(peakError<1e-5);
await audio.dispose();
assert(!audio.impact(right));
console.log({first,rightEnergy:energy(r),leftEnergy:energy(l),voices:8,identity:hits[0].id});

// Same entity, path and solver controls as continuous_car_follows_sdk_camera_and_visit.
async function checkCar() {
  const nativeCar=process.env.OSAGE_TEST_CAR_PCM && await readFile(process.env.OSAGE_TEST_CAR_PCM);
  if(nativeCar)assert.equal(nativeCar.length,4*2048*2*4,'Expected four stereo float32 cases including wall scrape');
  const car=createRemoteFootstepAudio({banks:'road'});
  await car.activate();
  let carPeak=0,offset=0;
  const route={relative:[Math.fround(3.43),0,0],energy:[1,1,1]};
  for(const [wet,power,wall=0] of [[false,0],[true,0],[false,8000],[false,0,8000]]) {
    car.resetRemote();
    const control={id:4n,tick:30n,speed:15,accel:0,power,wall,wet,received:performance.now()};
    assert(car.car(control,route));
    const pair=render(16);
    assert.equal(pair[1].findIndex(x=>x!==0),480);
    assert(energy(pair[1])>energy(pair[0]));
    for(let i=0;i<2048;i++) for(const ch of pair) {
      if(nativeCar) carPeak=Math.max(carPeak,Math.abs(ch[i]-nativeCar.readFloatLE(offset)));
      offset+=4;
    }
    assert(car.car(control,{...route,relative:[-3.43,0,0]}));
    const turned=render(16);
    assert(energy(turned[0])>energy(turned[1]));
    render(6);
    assert(render(1).every(ch=>ch.every(x=>x===0)),'camera renewed the control');
    assert(!car.car({...control,received:performance.now()-101},route));
    assert(car.car({...control,tick:31n,received:performance.now()},route));
    assert(energy(render(8)[1])>0);
    assert(car.car());
    assert(render(1).every(ch=>ch.every(x=>x===0)));
  }
  if(nativeCar) assert.equal(nativeCar.length,offset);
  console.log({carSamples:offset/4,carPeak:nativeCar?carPeak:undefined});
  assert(carPeak<1e-5);
  await car.dispose();
}
await checkCar();

// Two moving sources exchange distance rank. A lane change would reset a
// delay line, which is observable even when the other motor fills the gap.
async function encounter(mode){
  const count=mode==='pair'?2:1;
  const graph=createRemoteFootstepAudio({banks:count===2?'convoy':'road'});
  await graph.activate();
  const current=new Array(count).fill(undefined),samples=[];
  let starts=0,gap=0;
  const path=relative=>({relative,energy:[1,1,1]});
  for(let i=0;i<41;i++){
    const now=performance.now();
    const rows=[1n,2n].map((id,j)=>({
      id,pose:{translation:{x:j?3:-3,y:0,z:(j?1:-1)*i*.25+(j?-10:0)}},
      motor:{id,tick:BigInt(i+1),speed:11.71875,accel:0,power:0,wall:0,wet:!!j,received:now}
    }));
    if(typeof mode==='number')rows[1-mode]=undefined;
    const {lanes}=convoyVoices(rows,path,current,now);
    let changed=false;
    for(const [lane,item] of lanes.entries()){
      if(current[lane]!==item.motor.id){starts++;changed=true;}
      current[lane]=item.motor.id;
      assert(graph.car(item.motor,item.route,lane));
    }
    const [left,right]=render(8);
    if(i && changed)gap=left.findIndex((v,k)=>v!==0 || right[k]!==0);
    for(let k=0;k<left.length;k++)samples.push(left[k],right[k]);
  }
  if(count===2){
    assert.deepEqual(current,[1n,2n]);
    render(20);
    const second=processor.motors[1];
    assert(graph.car({...second,tick:42n,received:performance.now()},second,1));
    render(11);
    assert.equal(processor.motors[0],undefined);
    assert.equal(processor.motors[1].id,2n);
    assert(energy(render(1)[1])>0);
    assert(graph.car(undefined,undefined,1));
    assert(render(1).every(ch=>energy(ch)===0));
  }
  await graph.dispose();
  return {samples,starts,gap};
}
{
  const a=await encounter(0),b=await encounter(1),single=await encounter('single'),pair=await encounter('pair');
  assert.equal(pair.starts,2);
  assert.equal(single.starts,2);
  assert(single.gap>0);
  let peak=0;
  for(const [i,x] of pair.samples.entries())peak=Math.max(peak,Math.abs(x-Math.fround(a.samples[i]+b.samples[i])));
  assert(peak<1e-6);
  console.log({encounterFrames:pair.samples.length/2,singleGap:single.gap,pairStarts:pair.starts,peak});
}

// Isolate the displaced lane. The closer incumbent holds lane zero in
// the selector, but stays silent here so it cannot hide a gap in lane one.
async function replacement(mode){
  const graph=createRemoteFootstepAudio({banks:'convoy'});
  await graph.activate();
  const car=(id,x)=>({id,pose:{translation:{x,y:0,z:0}},
    motor:{id,tick:1n,speed:14,accel:0,power:0,wall:0,wet:id===2n,received:performance.now()}});
  const path=relative=>({relative,energy:relative[0]<0?[.8,.7,.1]:[1,1,1]});
  const rows=[car(1n,1),car(2n,-6.86)];
  const old=convoyVoices(rows,path,[undefined,undefined],performance.now()).lanes[1];
  if(mode!=='new')assert(graph.car(old.motor,old.route,1));
  render(16);
  rows.push(car(3n,3.43));
  if(mode==='leave')rows[1]=undefined;
  const next=convoyVoices(rows,path,[1n,2n],performance.now()).lanes[1];
  assert.equal(next.motor.id,3n);
  assert.equal(next.retire,mode==='leave'?undefined:2n);
  if(mode==='short')processor.motors[1].expires=currentTime+256.5/sampleRate;
  if(mode!=='old')assert(graph.car(next.motor,next.route,1,mode==='cut'?undefined:next.retire));
  if(mode==='reset')graph.resetRemote();
  if(mode==='stop')assert(graph.car(undefined,undefined,1));
  const result=render(10);
  await graph.dispose();
  return result;
}
{
  const old=await replacement('old'),next=await replacement('new'),mixed=await replacement('mix');
  const cut=await replacement('cut'),short=await replacement('short');
  const onset=pair=>pair[0].findIndex((v,i)=>v!==0 || pair[1][i]!==0);
  assert.equal(onset(cut),480);
  assert.equal(onset(mixed),0);
  assert.deepEqual(await replacement('leave'),cut);
  for(const mode of ['stop','reset'])assert((await replacement(mode)).every(ch=>energy(ch)===0));
  let peak=0;
  for(let c=0;c<2;c++){
    assert.deepEqual(cut[c],next[c]);
    assert.deepEqual(short[c].slice(0,128),old[c].slice(0,128));
    assert(short[c].slice(256,480).every(x=>x===0));
    assert.deepEqual(short[c].slice(480),next[c].slice(480));
    for(let i=0;i<mixed[c].length;i++){
      const ramp=Math.max(0,Math.min(1,(i+1-480)/128));
      const expected=old[c][i]*(1-ramp)+next[c][i]*ramp;
      peak=Math.max(peak,Math.abs(mixed[c][i]-expected));
    }
  }
  assert(peak<1e-7);
  console.log({replacementGap:onset(cut),retiredGap:onset(mixed),replacementPeak:peak});
}

// Separate the local control from the shared native parity fixture.
// A flat deck keeps distance and time exact for the worklet comparison.
async function islandMotor(){
  const T=await import('three');
  const {islandTraffic}=await import('./road-view.js');
  const {horizontalFaces}=await import('./passy-stance.js');
  const route={support_ids:['cygnes'],passy_walk_xz:[[0,0]],bridge_direction_xz:[0,1],bridge_end_xz:[0,0]};
  const road={name:'collider/road',positions:[0,0,-230,15,0,-230,15,0,-60,0,0,-60],indices:[0,1,2,0,2,3]};
  const drive=islandTraffic(new T.Scene(),{},route,{shapes:[road]},horizontalFaces);
  const listener={x:7.2,y:.008,z:-123.13};
  const voice=createRemoteFootstepAudio({banks:'road'});
  await voice.activate();
  const path={relative:[3.43,0,0],energy:[1,1,1]};
  assert.equal(drive.motor('day'),undefined);
  assert(render(2).every(ch=>energy(ch)===0));
  drive.step(listener);
  const first=drive.motor('day');
  assert.equal(first.tick,1n);
  assert.equal(first.accel,2);
  assert.deepEqual(drive.motor('day'),first);
  for(let i=1;i<180;i++)drive.step(listener);
  function listen(preset){
    voice.resetRemote();
    const control=drive.motor(preset);
    assert.equal(control.speed,5);
    assert.equal(control.accel,0);
    assert.equal(control.wet,preset.includes('rain'));
    assert(voice.car(control,path));
    const [left,right]=render(24);
    assert(energy(right)>energy(left));
    return right;
  }
  const dry=listen('sun'),wet=listen('rain');
  assert(energy(dry)>0 && energy(wet)>0);
  assert.deepEqual(listen('night-rain'),wet);
  assert.deepEqual(listen('night'),dry);
  assert.deepEqual(listen('late'),dry);
  assert.deepEqual(listen('late-rain'),wet);
  assert.notDeepEqual(dry,wet);
  for(let i=0;i<600;i++)drive.step(listener);
  assert.equal(drive.phase,'waiting');
  const idle=drive.motor('day');
  assert.equal(idle.speed,0);
  assert.equal(idle.accel,0);
  assert(Math.abs(idle.point[2]+117.13)<1e-6);
  voice.resetRemote();
  assert(voice.car(idle,path));
  const idlePower=energy(render(24)[1]);
  assert(idlePower>0);
  drive.step(listener);
  assert.equal(drive.motor('day').tick,idle.tick+1n);
  listener.x=11;
  drive.step(listener);
  assert.equal(drive.motor('day').accel,2);
  assert(voice.car(drive.motor('day'),path));
  assert(energy(render(12)[1])>0);
  for(let i=0;i<1800;i++)drive.step(listener);
  assert.equal(drive.phase,'arrived');
  assert.equal(drive.motor('day'),undefined);
  assert(voice.car());
  assert(render(2).every(ch=>energy(ch)===0));
  console.log({dry:energy(dry),wet:energy(wet),idlePower});
  drive.dispose();
  await voice.dispose();
}
await islandMotor();
