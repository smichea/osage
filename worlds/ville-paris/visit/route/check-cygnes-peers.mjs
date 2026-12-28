// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Usage: node check-cygnes-peers.mjs PARIS_SERVER MANIFEST FRESH_OUT
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {closeSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {create, createFileRegistry, toBinary} from '@bufbuild/protobuf';
import {components, connect, DELEGATE_AGENT, hello, types, v0, World} from '@osage/sdk';
import {islandPath,islandPreviewStop} from './cygnes-path.mjs';
import {remoteWalker,roadFootfalls} from './road-audio.js';

const [server,manifest,out]=process.argv.slice(2).map(p=>resolve(p));
mkdirSync(out);
const sha=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
assert.equal(basename(manifest),sha(manifest)+'.json');
const route=JSON.parse(readFileSync(manifest)).files.route;
const file=join(dirname(dirname(manifest)),route.path);
assert.equal(sha(file),route.sha256);
const path=islandPath(JSON.parse(readFileSync(file))).path.slice(0,islandPreviewStop+1);
const clock=join(out,'tick'),log=join(out,'server.log');
let tick=100;
writeFileSync(clock,String(tick)+'\n');
const fd=openSync(log,'wx');
const child=spawn(server,['--visit-manifest',manifest,'--visit-fixed-walk','--region-tick-file',clock,
  '--visit-spatial-interest','--visit-road-vehicle','--visit-road-impacts',
  '--content-url','http://127.0.0.1/','--listen','127.0.0.1:0','--webtransport','off'],
  {env:{...process.env,NO_COLOR:'1',RUST_LOG:'info'},stdio:['ignore',fd,fd]});
closeSync(fd);
const exited=once(child,'exit'),peers=[];
async function until(test,label){
  for(let i=0;i<2000;i++){
    const result=test();
    if(result)return result;
    assert.equal(child.exitCode,null,'region exited, see '+log);
    await delay(1);
  }
  throw Error('timeout at '+tick+' waiting for '+label);
}
async function joinGuest(address,name){
  const session=await connect('ws://'+address,hello(name,'1',v0.Role.PLAYER,v0.Tier.T1_MINIMAL),{transport:'websocket'});
  const w=new World(session.welcome),files=session.welcome.schemas.descriptors.file;
  const registry=createFileRegistry(files.find(f=>f.package==='paris.v1'),n=>files.find(f=>f.name===n));
  const pose=registry.getMessage('paris.v1.WalkPose');
  const peer={session,w,steps:registry.getMessage('paris.v1.WalkSteps'),walker:registry.getMessage('paris.v1.Walker'),
    falls:roadFootfalls(w,files),frames:[],own:new Map(),seq:0n,serial:0n};
  peers.push(peer);
  session.onMessage(msg=>{
    const events=w.apply(msg),m=msg.message;
    if(m.case==='actionResult' && m.value.status===v0.ActionStatus.REJECTED)peer.confirmed=m.value.requestId;
    const stamp=m.case==='state'?m.value.tick:m.value?.snapshotTick;
    if(stamp===undefined || !peer.actor)return;
    const ack=w.get(peer.actor,'paris.walk_pose/1',pose);
    if(ack && ack.applied===peer.seq){
      peer.pose=ack;
      peer.at=stamp;
      peer.own.set(stamp,ack);
    }
    const id=peer.other;
    if(!remoteWalker(w,id,peer.walker,session.welcome.identity.perWorldId))return;
    let landing;
    peer.falls(events,(who,hit)=>{if(who===id)landing=hit;});
    if(!events.some(e=>e.entity===id && (e.kind!=='changed'||e.typeName===types.transform)) && !landing)return;
    const {translation,rotation}=w.get(id,types.transform,components.TransformSchema);
    const {look}=w.get(id,'paris.walker/1',peer.walker);
    peer.frames.push({tick:stamp,look,translation,rotation,landing});
  });
}
async function advance(){
  await Promise.all(peers.map(async peer=>{
    const requestId=++peer.serial;
    peer.session.send({case:'actionRequest',value:{requestId,action:DELEGATE_AGENT}});
    await until(()=>peer.confirmed===requestId,'ingress');
  }));
  writeFileSync(clock+'.next',String(++tick));
  renameSync(clock+'.next',clock);
  for(const p of peers)await until(()=>p.actor ? p.at===BigInt(tick) : p.w.controlledBy(p.session.welcome.identity.perWorldId),'state');
}
try{
  const address=await until(()=>/gateway listening \(WebSocket\).*address=(127\.0\.0\.1:\d+)/.exec(readFileSync(log,'utf8'))?.[1],'listener');
  for(const name of ['cygnes-one','cygnes-two'])await joinGuest(address,name);
  await advance();
  for(const p of peers){
    p.actor=p.w.controlledBy(p.session.welcome.identity.perWorldId);
    assert(p.actor && p.falls,'expected a controlled walker and regional footfalls');
    p.pose=p.w.get(p.actor,types.transform,components.TransformSchema).translation;
    console.log(String(p.actor),p.pose);
  }
  assert.notEqual(peers[0].actor,peers[1].actor);
  peers.forEach((p,i)=>p.other=peers[1-i].actor);
  const waypoints=[...path,...path.slice(0,-1).reverse()];
  for(const [index,[x,z]] of waypoints.entries()){
    const gap=p=>Math.hypot(x-p.pose.x,z-p.pose.z);
    const limit=tick+Math.ceil(Math.max(...peers.map(gap))*30)+90;
    while(peers.some(p=>gap(p)>.04)){
      assert(tick<limit,'stalled at '+[x,z]);
      for(const [i,p] of peers.entries()){
        const onStairs=index===3 || index===6;
        const step={forward:gap(p)>.04?1:0,right:0,heading:Math.atan2(p.pose.x-x,p.pose.z-z),run:gap(p)>2 && (!onStairs || (index===3)===(i===0))};
        const payload=create(p.steps,{first:p.seq+1n,steps:[step,step]});
        p.seq+=2n;
        p.session.sendIntent(p.seq,p.actor,p.w.typeId('paris.walk_steps/1'),toBinary(p.steps,payload));
      }
      await advance();
      for(const p of peers)assert.equal(p.pose.applied,p.seq);
    }
    if(index===islandPreviewStop)for(const p of peers)assert(Math.abs(p.pose.y+4.735)<.01);
    console.log(tick,x,z,peers.map(p=>[p.pose.y,p.frames.length]));
  }
  for(const [i,p] of peers.entries()){
    const owner=peers[1-i];
    let worst=0;
    for(const {tick,translation:t} of p.frames){
      const ack=owner.own.get(tick);
      assert(ack,'no owner pose for tick '+tick);
      worst=Math.max(worst,Math.hypot(t.x-ack.x,t.y-ack.y,t.z-ack.z));
    }
    const landings=p.frames.filter(f=>f.landing).length;
    console.log({observer:String(p.actor),frames:p.frames.length,landings,worst});
    assert(p.frames.length>1000 && landings>50 && worst<.001);
  }
  const receipt={server:sha(server),manifest:sha(manifest),peers:peers.map(p=>({actor:p.actor,other:p.other,frames:p.frames}))};
  writeFileSync(join(out,'peers.json'),JSON.stringify(receipt,(_,x)=>typeof x==='bigint'?String(x):x));
}finally{
  for(const p of peers)p.session.close();
  child.kill();
  await exited;
}
