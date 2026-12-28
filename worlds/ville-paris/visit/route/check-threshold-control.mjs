// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Replay a distinct-heading browser receipt on a single Paris simulator.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {networkInterfaces,tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {assets,hash,stageThreshold} from './door-browser-assets.mjs';
import {joinVisit} from './shared.js';

assert(Object.values(networkInterfaces()).flat().every(a=>a.internal),'use loopback only');
const [file,wasm,bin,...receipts]=process.argv.slice(2);
assert(receipts.length,'supply at least one queued reopening receipt');
const server=join(bin,'paris-server'), serverHash=hash(await readFile(server));
const {bytes,resources}=await assets(file,wasm,{});
const json=async path=>JSON.parse(await readFile(path));
const xyz=p=>[p.x,p.y,p.z];

async function replay(dir,record) {
  // Each server has its own ledger. Start a fresh tab journal as well.
  sessionStorage.clear();
  const {offers,network,changes,panelTimeline}=record,w=network.walker;
  assert(w.distinct && w.before_reopen);
  assert.equal(record.source,hash(bytes));
  assert.equal(network.server_sha256,serverHash);
  const manifest=await stageThreshold(dir,file,bytes,resources);
  assert.equal(hash(await readFile(manifest)),record.manifest);
  const capture=w.committed.capture_tick, actor=BigInt(offers.actor), door=BigInt(network.transfer.entity);
  assert.equal(w.close_tick,capture+3);
  assert.equal(w.reopen_tick,capture+9);
  assert.deepEqual(offers.steps.map(s=>s.heading),w.headings);
  assert.equal(new Set(w.headings.map(Math.fround)).size,48);
  assert(offers.steps.every(s=>s.forward===1 && s.right===0 && !s.run));
  assert.equal(w.history.length,48);
  const ledger=join(dir,'ledger'),clock=join(dir,'tick'),journal=join(dir,'door.json'),walk=join(dir,'walker.json');
  const flags=['--visit-manifest',manifest,'--content-url','http://127.0.0.1/'];
  execFileSync(server,[...flags,'--create-entity-id-ledger',ledger,'1000','32']);
  const schedule=panelTimeline?.slice(1);
  if(schedule) {
    assert.equal(schedule.length,4);
    assert(schedule[0].effective<capture && schedule[3].effective>capture+23);
    assert.equal(schedule[1].effective,w.close_tick);
    assert.equal(schedule[2].effective,w.reopen_tick);
  }
  let tick=(schedule?.[0].effective??capture)-60;
  await writeFile(clock,tick+'\n');
  const region=spawn(server,[...flags,'--entity-id-ledger',ledger,'--region-tick-file',clock,
    '--visit-walker-store',walk,'--visit-walker-region','courtyard','--visit-fixed-walk',
    '--visit-door-store',journal,'--door-region','courtyard','--visit-route-door-actions',
    '--visit-bollard-store',join(dir,'bollard.json'),'--trust-dev-issuer','--webtransport','off',
    '--listen','127.0.0.1:7878'],{stdio:['ignore','pipe','pipe'],env:{...process.env,NO_COLOR:'1',
      RUST_LOG:'warn,osage_server::gateway=info,osage_door_motion=trace,osage_input_timing=trace'}});
  let log='';
  for(const stream of [region.stdout,region.stderr]) stream.on('data',chunk=>{log+=chunk;});
  const clients=[];
  async function wait(test,what) {
    const until=performance.now()+5000;
    while(!await test()) {
      if(region.exitCode!==null || performance.now()>until) throw Error('waiting for '+what+' at tick '+tick);
      await delay(5);
    }
  }
  async function advance() {
    await writeFile(clock+'.next',++tick+'\n');
    await rename(clock+'.next',clock);
    await wait(async()=> (await json(walk)).regions.courtyard?.finished===tick,'region completion');
  }
  async function connect(role) {
    const credential=execFileSync(join(bin,'osage-dev-credential'),['threshold-'+role,'A1','osage-paris','60'],{encoding:'utf8'}).trim();
    const client={revisions:[]};
    client.session=joinVisit('ws://127.0.0.1:7878','websocket',credential,update=>{
      client.view=update;
      const revision=update.state?.revision;
      if(revision!==undefined && revision!==client.revisions.at(-1)) client.revisions.push(revision);
    });
    clients.push(client);
    client.session.onWalk((id,pose)=>Object.assign(client,{id,pose}));
    client.session.ready();
    await wait(()=>log.includes('session joined session='+clients.length+' '),'gateway join');
    while(!client.view?.enabled || !client.pose) {
      assert(tick<(schedule?.[0].effective??capture)-1,'admission missed capture');
      await advance();
      await delay(20);
    }
    assert.equal((await client.session.descriptor).digest,record.manifest);
    return client;
  }
  try {
    await wait(()=>log.includes('gateway listening'),'gateway');
    const walker=await connect('walker'),operator=await connect('operator');
    assert.equal(walker.id,actor);
    assert.deepEqual(xyz(walker.pose),record.grants[0].feet);
    const decisions=[];
    async function edit(revision) {
      const open=revision%2===1;
      if(schedule) {
        const target=schedule[revision-1].effective;
        assert(Number.isSafeInteger(target) && target>tick && target-tick<2000);
        while(tick<target-1) await advance();
      }
      operator.session.submit();
      await wait(()=>operator.view.confirmation?.revision===BigInt(revision),'door receipt '+revision);
      const state=(await json(journal)).door;
      assert.equal(state.identity.entity,Number(door));
      assert.deepEqual(state.panel.poses[tick+1],{revision,open});
      const change=changes[revision-1];
      assert.deepEqual([change.entity,change.revision],[String(door),revision]);
      decisions.push({revision,open,effective:tick+1});
    }
    const seen=revision=>wait(()=>clients.every(c=>c.view.entity===door && c.view.state?.revision===BigInt(revision)),
      'both views at revision '+revision);
    await edit(1);
    while(tick<capture-1) await advance();
    await seen(1);
    for(const first of [1,25]) {
      walker.session.sendWalk(actor,BigInt(first),offers.steps.slice(first-1,first+23));
      await wait(()=>log.includes('stage="gateway" session=1 actor='+actor+' last='+(first+23)),'packet '+first);
    }
    for(let i=0;i<24;i++) {
      if(i===3) await edit(2);
      if(i===9) await edit(3);
      await advance();
      if(i===5) await seen(2);
      if(i===11) await seen(3);
    }
    await wait(()=>walker.pose.applied===48n,'public pose 48');
    await edit(4);
    await advance();
    await seen(4);
    const coordinator=await json(walk);
    assert.deepEqual(Object.keys(coordinator.regions),['courtyard']);
    assert(!coordinator.operation);
    if(schedule) assert.deepEqual(decisions,schedule);
    assert.equal(record.draws.at(-1).revision,4);
    assert.equal(changes.at(-1).revision,4);
    assert.equal((await json(journal)).epoch,1);
    for(const client of clients) assert.deepEqual(client.revisions,[0n,1n,2n,3n,4n]);
    const steps=log.split('\n').filter(line=>line.includes('osage_door_motion: stage="step"')).map(line=>{
      const fields=Object.fromEntries([...line.matchAll(/(\w+)=(\S+)/g)].map(([,k,v])=>[k,v]));
      assert.equal(fields.actor,String(actor));
      return [Number(fields.seq),Number(fields.tick),fields.panel,[+fields.x,+fields.y,+fields.z]];
    });
    assert.equal(steps.length,48);
    for(const [i,[,at,panel,feet]] of w.history.entries()) {
      assert.deepEqual(steps[i],[i+1,at,'Some('+panel+')',feet],'step '+(i+1)+' differs');
    }
    assert.deepEqual(xyz(walker.pose),steps.at(-1)[3]);
    return {capture,matchedRevisions:schedule?[1,2,3,4]:[2,3],actor:String(actor),door:String(door),decisions,steps,views:clients.map(c=>c.revisions.map(Number)),
      manifest:record.manifest,serverHash};
  } catch(error) {
    console.error(log.slice(-1000));
    throw error;
  } finally {
    for(const c of clients) c.session.stop();
    if(region.exitCode===null && region.signalCode===null) {
      const done=once(region,'exit');
      region.kill();
      await done;
    }
  }
}

for(const path of receipts) {
  const dir=await mkdtemp(join(tmpdir(),'threshold-control-'));
  try { console.log(JSON.stringify({path,...await replay(dir,await json(path))})); }
  finally {await rm(dir,{recursive:true,force:true});}
}
