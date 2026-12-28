// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {hello,v0,World} from '@osage/sdk';
import {createFileRegistry} from '@bufbuild/protobuf';
import {walkThread} from './walk-thread.js';
import {createWalker,walkCamera} from './walker.js';
import {islandPath} from './cygnes-path.mjs';

async function run(){
  const {route,contact,address,clock}=await (await fetch('/scene')).json();
  const walker=await createWalker(route,contact);
  const camera=walkCamera(walker);
  const thread=walkThread(new AbortController().signal);
  thread.scene(route,contact,{pace:clock==='paced'});
  const session=await thread.open('ws://'+address,
    hello('cygnes-browser','1',v0.Role.PLAYER,v0.Tier.T1_MINIMAL),{transport:'websocket'});
  const world=new World(session.welcome);
  const files=session.welcome.schemas.descriptors.file;
  const schema=createFileRegistry(files.find(f=>f.package==='paris.v1'),n=>files.find(f=>f.name===n))
    .getMessage('paris.v1.WalkPose');
  let actor,authority,hints=0;
  session.onMessage(message=>{
    world.apply(message);
    const mine=world.controlledBy(session.welcome.identity.perWorldId);
    if(mine===undefined)return;
    if(actor===undefined){
      actor=mine;
      thread.grant(actor);
      thread.enable(true);
    }
    authority=world.get(actor,'paris.walk_pose/1',schema);
    if(authority?.admittedThrough!==undefined)hints++;
  });
  const {path}=islandPath(route);
  const targets=[path[0],path[1],path[2],path[3],path[2]];
  const frames=[],stops=[];
  const xyz=p=>[p.x,p.y,p.z];
  let feet,heading=0,stopping;
  const start=performance.now();
  while(stops.length<targets.length){
    const t=await new Promise(requestAnimationFrame);
    if(t-start>115000)throw Error('timeout '+JSON.stringify(frames.at(-1)));
    feet=thread.readDisplay(feet,walker.sweepPanel);
    if(!feet)continue;
    const [x,z]=targets[stops.length];
    const distance=Math.hypot(feet.x-x,feet.z-z);
    if(distance<.08 && !stopping)stopping=t;
    if(!stopping)heading=Math.atan2(feet.x-x,feet.z-z);
    thread.input({forward:stopping?0:1,right:0,heading,run:false});
    const eye=camera.sample(feet,heading,0,true,t);
    if(!authority)continue;
    frames.push([t,stops.length,Number(authority.applied),...xyz(authority),...xyz(feet),...xyz(eye),!!stopping]);
    if(stopping && t-stopping>650){
      stops.push([x,z,Math.hypot(authority.x-x,authority.z-z),...xyz(authority)]);
      await fetch('/progress',{method:'POST',body:JSON.stringify(stops.at(-1))});
      stopping=undefined;
    }
  }
  thread.enable(false);
  session.close();
  return {actor:String(actor),frames,stops,hints};
}
run().catch(e=>({error:String(e),stack:e.stack})).then(value=>fetch('/result',{method:'POST',body:JSON.stringify(value)}));
