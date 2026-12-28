// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Run in a loopback-only network namespace with the server test binary.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {assets,hash} from './door-browser-assets.mjs';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {networkInterfaces,tmpdir} from 'node:os';
import {join} from 'node:path';
import {create,createFileRegistry,fromBinary,toBinary} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import {components,types,v0} from '@osage/sdk';

assert(Object.values(networkInterfaces()).flat().every(address=>address.internal),'use loopback only');
const [manifestFile,wasm,proto]=process.argv.slice(2);
const {bytes,resources}=await assets(manifestFile,wasm,{
  'door-recovery-browser':'door-recovery-browser','walk-worker':'walk-worker'});
const descriptors=fromBinary(FileDescriptorSetSchema,await readFile(proto));
const registry=createFileRegistry(descriptors);
const schema=name=>registry.getMessage('paris.v1.'+name);
const encode=(type,value)=>toBinary(type,create(type,value));
const [x,y,z]=JSON.parse(resources.get('/doorAcoustics')).rooms[0].origin_m;
const yaw=JSON.parse(resources.get('/door')).frame_yaw_deg*Math.PI/180;
const dir=await mkdtemp(join(tmpdir(),'osage-door-'));
const server=spawn(process.env.OSAGE_SERVER_TEST,['--exact','outbox::door_recovery_loopback',
  '--ignored','--nocapture','--test-threads=1'],{stdio:['pipe','pipe','inherit']});
const stopped=once(server,'exit'),ready=Promise.withResolvers(),result=Promise.withResolvers();
let output='',timer,browser,index=0;
server.stdout.on('data',data=>{
  output+=data;
  const port=output.match(/door-port=(\d+)/);
  if(port) ready.resolve(port[1]);
});
const send=(kind,value)=>{
  const data=encode(v0.ServerMessageSchema,{message:{case:kind,value}});
  server.stdin.write(JSON.stringify([...data])+'\n');
};
const leaf=(open,revision)=>({type:2,value:encode(schema('DoorState'),{
  id:'grenelle-door',open,revision,ownerEpoch:1n,ownerRegion:'A'})});
const pose=(applied,distance)=>({type:12,value:encode(schema('WalkPose'),{
  applied,x:x+distance*Math.sin(yaw),y,z:z+distance*Math.cos(yaw)})});
function start() {
  const perWorldId='local-door-walker';
  send('welcome',{sessionId:BigInt(index+1),identity:{perWorldId,level:v0.AssuranceLevel.A1},
    world:{contentBaseUrl:'http://127.0.0.1/'},schemas:{descriptors,types:[
      {id:1,name:'paris.world/1'},{id:2,name:'paris.door/1'},{id:3,name:types.controller},
      {id:5,name:'paris.walk_steps/1'},{id:12,name:'paris.walk_pose/1',volatile:true}]}});
  send('entityEnter',{entity:3n,components:[{type:1,value:encode(schema('World'),{manifestSha256:Buffer.from(hash(bytes),'hex')})}]});
  send('entityEnter',{entity:4n,components:[leaf(true,1n)]});
  send('entityEnter',{entity:9n,components:[{type:3,value:encode(components.ControllerSchema,{perWorldId})},pose(10n,0)]});
}
const page=createServer(async(req,res)=>{
  if(req.url==='/result') {
    let data='';
    for await(const part of req) data+=part;
    result.resolve(JSON.parse(data));
  } else if(req.method==='POST') {
    switch(req.url) {
      case '/close':send('componentChanged',{entity:4n,component:leaf(false,2n)});break;
      case '/confirm':send('state',{tick:40n,values:[{entity:9n,component:pose(58n,(index%2?1:-1)*48*1.4/60)}]});break;
      case '/leave':send('entityLeave',{entity:4n,reason:v0.LeaveReason.OUT_OF_SCOPE});break;
      case '/stale':send('entityEnter',{entity:4n,components:[leaf(true,1n)]});break;
      case '/return':send('componentChanged',{entity:4n,component:leaf(false,2n)});break;
      case '/open':send('componentChanged',{entity:4n,component:leaf(true,3n)});break;
      case '/done':server.stdin.write('done\n');if(++index<4) start();break;
      default:res.statusCode=404;
    }
  } else if(resources.has(req.url)) {
    res.setHeader('content-type',req.url==='/motion'?'application/wasm':req.url.endsWith('.js')?'text/javascript':'application/json');
    return res.end(resources.get(req.url));
  } else if(req.url==='/') {
    res.setHeader('content-type','text/html');
    return res.end('<!doctype html><script type="module" src="/route/door-recovery-browser.bundle.js"></script>');
  } else res.statusCode=404;
  res.end();
});
try {
  const limit=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('door trial timeout')),45000);});
  const failed=stopped.then(([code])=>{assert.equal(code,0,output);return result.promise;});
  const port=await Promise.race([ready.promise,limit,failed]);
  page.listen(0,'127.0.0.1');
  await once(page,'listening');
  start();
  browser=spawn(process.env.CHROMIUM??'chromium',['--headless=new','--no-sandbox','--disable-gpu',
    '--disable-dev-shm-usage','--no-first-run','--disable-background-networking','--mute-audio',
    '--user-data-dir='+dir,'http://127.0.0.1:'+page.address().port+'/#'+port],{stdio:'ignore'});
  const rows=await Promise.race([result.promise,limit,failed,once(browser,'exit').then(()=>{throw Error('Chromium exited');})]);
  if(rows.error) throw Error(rows.error+' '+rows.stack);
  await Promise.race([failed,limit]);
  const offers=[...output.matchAll(/door-offers=(.*)/g)].map(([,row])=>JSON.parse(row));
  assert.equal(offers.length,4);
  assert.deepEqual(rows.map(r=>[r.worker,r.sign]),[[false,-1],[false,1],[true,-1],[true,1]]);
  for(const [i,r] of rows.entries()) {
    assert.deepEqual(r.phases,[0,1,2,0,2,3]);
    assert(Math.abs(r.predicted+1.12)<.003 && Math.abs(r.confirmed-1.12)<.001);
    assert(r.nearest>.002 && r.nearest<.005 && Math.abs(r.absent+.3255)<.001 && Math.abs(r.held-r.absent)<.001);
    assert(Math.abs(r.final-r.confirmed)<.001);
    for(const end of [34,58]) {
      const offer=offers[i].find(([seq])=>seq===end);
      assert(offer,'missing packet ending at '+end);
      const packet=fromBinary(schema('WalkSteps'),Uint8Array.from(offer[1]));
      assert.equal(packet.first,BigInt(end-23));
      assert.equal(packet.steps.length,24);
      assert(packet.steps.every(s=>s.forward===-r.sign && !s.right && Math.abs(s.heading-yaw-Math.PI)<1e-5));
    }
  }
  console.log(JSON.stringify({manifest:hash(bytes),rows}));
} finally {
  clearTimeout(timer);
  page.close();
  page.closeAllConnections();
  for(const proc of [browser,server]) if(proc?.pid && proc.exitCode===null && proc.signalCode===null) {
    proc.kill();
    await once(proc,'exit');
  }
  await rm(dir,{recursive:true,force:true,maxRetries:5});
}
