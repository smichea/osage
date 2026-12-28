// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {create,createFileRegistry,fromBinary,toBinary} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import {World,v0} from '@osage/sdk';
import {roadPassages,roadFootfalls,remoteWalker} from './road-audio.js';

export async function checkPassages(assert,readDescriptor,load,replay,walk=[]) {
  const files=[];
  for(const name of ['impact','paris'])
    files.push(...fromBinary(FileDescriptorSetSchema,await readDescriptor(name)).file);
  const schema=(pkg,name)=>createFileRegistry(files.find(f=>f.package===pkg),n=>files.find(f=>f.name===n))
    .getMessage(pkg+'.'+name);
  const door=schema('paris.v1','DoorState'), passage=schema('paris.impact.v1','Passage');
  const world=new World({schemas:{types:[{id:7,name:'paris.impact_passage/1'},{id:8,name:'paris.door/1'}]}});
  const component=(type,spec,data)=>({type,value:toBinary(spec,create(spec,data))});
  const leaf=(id,open)=>component(8,door,{id,open});
  const bands=[.25,.04,.0025], both=bands.map(x=>x*x);
  function enter(entity,z,x,open=false,shape={}) {
    const {depth=2,radius=4,ceiling=3,width=1,height=2.5}=shape;
    const doorId=String(entity);
    const cells=[z-depth,z].map(start=>({originM:[0,0,0],boundsM:[-radius,0,start,radius,ceiling,start+depth]}));
    const apertureM=[x,0,z,x+width,0,z,x+width,height,z,x,height,z];
    const openM=[x,0,z,x,0,z+width,x,height,z+width,x,height,z];
    const geometry=component(7,passage,{doorId,cells,apertureM,closedM:apertureM,openM,transmission:bands});
    return world.apply({message:{case:'entityEnter',value:{entity,components:[geometry,leaf(doorId,open)]}}});
  }
  const change=(entity,open,id=String(entity))=>world.apply({message:{case:'componentChanged',
    value:{entity,component:leaf(id,open)}}});
  const leave=entity=>world.apply({message:{case:'entityLeave',value:{entity}}});
  const a=2n,b=0xfffffffffffffffan,source=[0,1,-1],eye=[0,1,3];
  assert.equal(roadPassages(new World({}),files,door),undefined);
  const pending=roadPassages(world,files,door,load);
  enter(b,2,-.5,true);
  enter(a,0,-.5);
  change(b,false);
  const graph=await pending;
  const first=graph.route(source,eye);
  assert.deepEqual(first,{relative:[0,0,-4],energy:both});
  graph.update(change(b,true));
  assert.deepEqual(graph.route(source,eye).energy,bands);
  graph.update(change(a,true));
  assert.deepEqual(graph.route(source,eye).energy,[1,1,1]);
  graph.update(enter(a,0,-2));
  graph.update(enter(b,2,1));
  const bend=graph.route(source,eye);
  assert.deepEqual(bend.energy,both);
  assert.ok(Math.hypot(bend.relative[0]-4,bend.relative[1],bend.relative[2]+4)<1e-4);
  assert.deepEqual(first.energy,both);
  graph.update(change(b,false,'unrelated'));
  assert.deepEqual(graph.route(source,eye).energy,[1,1,1]);
  graph.update(change(b,false));
  assert.deepEqual(graph.route(source,eye).energy,both);
  graph.update(leave(a));
  assert.deepEqual(graph.route(source,eye).energy,[1,1,1]);
  assert.deepEqual(graph.route([1.5,1,1],[1.5,1,3]).energy,bands);
  graph.update(leave(b));
  assert.equal(graph.route(source,eye),undefined);
  console.log('Passage bend',bend);
  const paths=[];
  const native={depth:1.5,radius:1,ceiling:2.75,width:1.9,height:2.7};
  graph.update(enter(a,0,-.95,false,native));
  graph.update(enter(b,1.5,-.95,false,native));
  const capture=()=>paths.push(graph.route([0,1.5,-1.05],[0,1.5,2.55]));
  capture();
  graph.update(change(a,true));
  capture();
  graph.update(change(a,false));
  graph.update(change(b,true));
  capture();
  graph.update(change(a,true));
  capture();
  graph.update(leave(a));
  capture();
  if(replay) {
    graph.update(leave(b));
    const entity=BigInt(replay.entity);
    const geometry={type:7,value:Uint8Array.from(replay.passage)};
    const {source,arrival,states}=replay;
    assert.equal(states.length,3);
    for(const [revision,bytes] of states.entries()) {
      const component={type:8,value:Uint8Array.from(bytes)};
      const message=revision===0
        ? {case:'entityEnter',value:{entity,components:[geometry,component]}}
        : {case:'componentChanged',value:{entity,component}};
      graph.update(world.apply({message}));
      assert.equal(world.get(entity,'paris.door/1',door).revision,BigInt(revision));
      const path=graph.route(source,arrival);
      assert.deepEqual(path.energy,revision===1 ? [1,1,1] : bands);
      assert.ok(Math.hypot(...path.relative.map((v,i)=>v-source[i]+arrival[i]))<1e-4);
      paths.push(path);
      const start=source.map(Math.fround), end=arrival.map(Math.fround);
      for(let draw=[0,20,165][revision];draw<[20,165,640][revision];draw++) {
        const t=(draw+12)/651;
        const eye=start.map((x,i)=>Math.fround(x+(end[i]-x)*t));
        const point=graph.route(start,eye);
        assert.deepEqual(point.energy,revision===2 ? bands : [1,1,1]);
        assert.ok(Math.hypot(...point.relative.map((x,i)=>x-start[i]+eye[i]))<1e-4);
        walk.push({relative:point.relative.map(Math.fround),energy:point.energy});
      }
    }
    graph.update(leave(entity));
    assert.equal(graph.route(source,arrival),undefined);
  }
  return paths;
}

// Use the other player's complete SDK feed, including ownership and admissions.
export function regionalSteps(assert,trial) {
  const decode=(schema,bytes)=>fromBinary(schema,Uint8Array.from(bytes));
  const welcome=decode(v0.WelcomeSchema,trial.welcome);
  const files=welcome.schemas.descriptors.file;
  const schema=(pkg,name)=>createFileRegistry(files.find(f=>f.package===pkg),n=>files.find(f=>f.name===n))
    .getMessage(pkg+'.'+name);
  const walker=schema('paris.v1','Walker'),foot=schema('paris.impact.v1','Footfall');
  const world=new World(welcome), receive=roadFootfalls(world,files), hits=[];
  for(const envelope of trial.delivery) {
    const events=world.apply(decode(v0.ServerMessageSchema,envelope));
    receive(events,(id,hit)=>{
      assert.equal(id,world.controlledBy('alice'));
      assert.ok(remoteWalker(world,id,walker,'bob'));
      assert.ok(!remoteWalker(world,id,walker,'alice'));
      const expected=decode(foot,trial.packets[hits.length]);
      const {x,y,z}=hit.pose.translation;
      assert.deepEqual([x,y,z],expected.feetM);
      assert.equal(hit.sequence,expected.sequence);
      assert.equal(hit.material,expected.paving?'paving':'asphalt');
      assert.equal(hit.speed,expected.speedMps);
      hits.push({...hit,relative:[x,Math.fround(y+Math.fround(.08)),z],frame:Number(world.tick)*1600});
    });
  }
  assert.equal(hits.length,trial.packets.length);
  return hits;
}

// Keep a single mixer alive between contacts on the original 30 Hz timeline.
export async function checkFootfalls(assert,trial,reference) {
  const hits=regionalSteps(assert,trial);
  const frames=20480, rate=48000;
  assert.equal(reference.length,hits.length*frames*2);
  // An odd 30 Hz tick falls halfway through a 128-frame quantum. Keep the
  // full comparison window after Chromium rounds the last suspension up.
  const end=Math.ceil(hits.at(-1).frame/128)*128+frames;
  const context=new OfflineAudioContext(2,end,rate);
  const module=await WebAssembly.compileStreaming(fetch('/sound/osage_sound_web.wasm'));
  await context.audioWorklet.addModule('/sound/remote-footsteps-worklet.js');
  const node=new AudioWorkletNode(context,'osage-remote-footsteps',{
    numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2],processorOptions:{module}
  });
  node.connect(context.destination);
  const track=globalThis.doorAudioTape.tracks.remote;
  await track.ready();
  if(track.error) throw Error(track.error);
  const stops=hits.map(hit=>context.suspend(hit.frame/rate));
  const pending=context.startRendering();
  for(const [i,hit] of hits.entries()) {
    await stops[i];
    const receipt=new Promise((resolve,reject)=>{
      node.onprocessorerror=()=>reject(Error('Ground processor failed'));
      node.port.onmessage=({data})=>{if(data.type==='ground-result') resolve(data);};
    });
    const id=101+i;
    node.port.postMessage({type:'ground',generation:0,id,speed:hit.speed,energy:[1,1,1],
      relative:hit.relative,sequence:hit.sequence,asphalt:hit.material==='asphalt',expires:context.currentTime+.1});
    const result=await receipt;
    assert.ok(result.accepted);
    assert.equal(result.id,id);
    hit.start=result.frame;
    assert.ok(hit.start+frames<=end);
    assert.ok(Math.abs(hit.start-hit.frame)<128);
    await context.resume();
  }
  const output=await pending,ears=[output.getChannelData(0),output.getChannelData(1)];
  // Only complete 2048-frame chunks leave the diagnostic tap.
  const extent=Math.floor(output.length/2048)*2048;
  for(let i=0;i<100 && track.frames<extent;i++) await new Promise(resolve=>setTimeout(resolve,1));
  assert.equal(track.firstFrame,0);
  assert.equal(track.frames,extent);
  const captured=new Float32Array(Uint8Array.from(atob(track.bytes()),x=>x.charCodeAt(0)).buffer);
  for(let j=0;j<extent;j++) for(let c=0;c<2;c++) assert.equal(captured[2*j+c],ears[c][j]);
  // At running pace the next heel can arrive before the previous
  // reference window ends. Sum the isolated voices on the worklet clock.
  const expected=new Float32Array(end*2);
  for(const [i,hit] of hits.entries()) {
    let signal=0;
    for(let j=0;j<frames;j++) for(let c=0;c<2;c++) {
      const sample=reference[(i*frames+j)*2+c];
      signal=Math.max(signal,Math.abs(sample));
      expected[(hit.start+j)*2+c]+=sample;
    }
    assert.ok(signal>1e-5);
  }
  let peak=0;
  for(let j=0;j<end;j++) for(let c=0;c<2;c++)
    peak=Math.max(peak,Math.abs(ears[c][j]-expected[j*2+c]));
  if(!(peak<1e-5)) throw Error('Ground PCM peak difference '+peak);
  return {messages:trial.delivery.length,steps:hits.length,samples:reference.length,mixedFrames:end,capturedFrames:extent,peak};
}
