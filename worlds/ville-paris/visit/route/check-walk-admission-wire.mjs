// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Run two real Paris gateways at the same externally released ticks, one player each.
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {closeSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {resolve, join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {create, createFileRegistry, fromBinary, toBinary} from '@bufbuild/protobuf';
import {components, connect, DELEGATE_AGENT, hello, types, v0, World} from '@osage/sdk';
import {WalkPrediction} from './prediction.js';

const args = process.argv.slice(2);
assert.equal(args.length, 3, 'usage: node check-walk-admission-wire.mjs PARIS_SERVER MANIFEST FRESH_OUT');
const [server, manifest, out] = args.map(p => resolve(p));
mkdirSync(out); // A failed or previous experiment must not be overwritten.
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');

async function until(check, description, child) {
  for (let i = 0; i < 2000; i++) {
    const value = check();
    if (value) return value;
    assert.equal(child.exitCode, null, description + ': process exited');
    await delay(5);
  }
  throw Error('timed out waiting for ' + description);
}

async function exercise(name, useHint, {ledger, interrupt, retiredActor} = {}) {
  const clock = join(out, name + '.clock'), log = join(out, name + '.log');
  writeFileSync(clock, '100\n');
  const fd = openSync(log, 'wx');
  const child = spawn(server, ['--visit-manifest', manifest, '--visit-fixed-walk', '--region-tick-file', clock,
    '--content-url', 'http://127.0.0.1/', '--listen', '127.0.0.1:0', '--webtransport', 'off',
    ...(ledger ? ['--entity-id-ledger',ledger] : []), ...(useHint ? ['--visit-walk-admission-hint'] : [])], {
    env: {...process.env, NO_COLOR:'1', RUST_LOG:'osage_server::gateway=info,osage_input_timing=trace,osage_door_motion=trace'},
    stdio:['ignore',fd,fd]
  });
  const exited = once(child, 'exit');
  closeSync(fd);
  let session;
  try {
    const address = await until(() => /gateway listening \(WebSocket\).*address=(127\.0\.0\.1:\d+)/.exec(readFileSync(log,'utf8'))?.[1],
      'loopback listener', child);
    session = await connect('ws://'+address, hello('walk-admission-test','1',v0.Role.PLAYER,v0.Tier.T1_MINIMAL), {transport:'websocket'});
    const w = new World(session.welcome), descriptors = session.welcome.schemas.descriptors.file;
    const registry = createFileRegistry(descriptors.find(f => f.package==='paris.v1'), n => descriptors.find(f => f.name===n));
    const poseSchema = registry.getMessage('paris.v1.WalkPose'), stepsSchema = registry.getMessage('paris.v1.WalkSteps');
    const stepType = w.typeId('paris.walk_steps/1'), poseType = w.typeId('paris.walk_pose/1');
    assert.ok(stepType && poseType && poseSchema && stepsSchema);
    if (useHint) assert.ok(poseSchema.fields.some(f => f.number===5 && f.name==='admitted_through'));
    const states = new Map(), offers = [], confirmations = new Set();
    let actor, serial=0n, tick=100;
    session.onMessage(msg => {
      w.apply(msg);
      const m = msg.message;
      if (m.case==='actionResult' && m.value.status===v0.ActionStatus.REJECTED) confirmations.add(m.value.requestId);
      if (m.case!=='state' || actor===undefined) return;
      for (const v of m.value.values) if (v.entity===actor && v.component?.type===poseType) {
        const pose=fromBinary(poseSchema,v.component.value);
        states.set(Number(m.value.tick), {pose, wireBytes:v.component.value.length});
      }
    });
    async function barrier() {
      const requestId=++serial;
      session.send({case:'actionRequest',value:{requestId,action:DELEGATE_AGENT}});
      await until(() => confirmations.has(requestId), 'gateway ingress acknowledgement', child);
    }
    async function advance(wantPose=true) {
      await barrier();
      tick++;
      writeFileSync(clock+'.next', String(tick));
      renameSync(clock+'.next',clock);
      await until(() => w.tick===BigInt(tick) && (!wantPose || states.has(tick)), 'state at '+tick, child);
      return states.get(tick)?.pose;
    }
    await advance(false);
    actor=w.controlledBy(session.welcome.identity.perWorldId);
    assert.ok(actor);
    if (retiredActor !== undefined) {
      assert.notEqual(actor, BigInt(retiredActor));
      const stale=toBinary(stepsSchema,create(stepsSchema,{first:3n,steps:[{right:1}]}));
      session.sendIntent(3n,BigInt(retiredActor),stepType,stale);
    }
    const start=w.get(actor,types.transform,components.TransformSchema).translation;
    // This adapter supplies local feet to the production queue. Physical truth below comes from both live servers.
    let feet;
    const walker={reset(p){feet={x:p.x,y:p.y,z:p.z,grounded:true};},move(dx,dz){return feet={...feet,x:feet.x+dx,z:feet.z+dz};}};
    const pred=new WalkPrediction(walker,actor,{...start,applied:0n},{admittedPrefix:useHint});
    let produced=0;
    function generate(count) {
      for (let i=0;i<count;i++) {
        produced++;
        pred.step({forward:1,right:produced%7===0 ? .35 : 0,heading:produced<28 ? .32 : -.47,run:false});
      }
    }
    function offer(stage, deliver=true) {
      const before=offers.length;
      pred.send({sendWalk(id,first,steps) {
        assert.equal(id,actor);
        const last=first+BigInt(steps.length)-1n, bytes=toBinary(stepsSchema,create(stepsSchema,{first,steps}));
        offers.push({tick,stage,first:Number(first),last:Number(last),delivered:deliver,bytes:bytes.length});
        if (deliver) session.sendIntent(last,id,stepType,bytes);
      }});
      assert.equal(offers.length,before+1);
      return [offers.at(-1).first,offers.at(-1).last];
    }
    generate(24);
    assert.deepEqual(offer('initial'),[1,24]);
    const a=await advance();
    assert.equal(a.applied,2n);
    assert.equal(a.admittedThrough,useHint ? 24n : undefined);
    pred.reconcile(a);
    generate(26);
    assert.equal(pred.pending.length,48);
    assert.deepEqual(offer('omitted at sender',false),useHint ? [25,48] : [3,26]);
    if (interrupt) {
      child.kill('SIGKILL');
      const [,signal]=await exited;
      assert.equal(signal,'SIGKILL');
      return {actor:String(actor),applied:Number(a.applied),admitted:Number(a.admittedThrough),
        pending:pred.pending.length,offers,signal};
    }
    assert.deepEqual(offer('fallback prefix'),[3,26]);
    const b=await advance();
    assert.equal(b.applied,4n);
    assert.equal(b.admittedThrough,useHint ? 26n : undefined);
    // Keep the newly delivered ACK out of the predictor for this one call, as can happen between UI dispatches.
    assert.deepEqual(offer('retry on previous ACK'),useHint ? [25,48] : [3,26]);
    pred.reconcile(b);
    const c=await advance();
    assert.equal(c.applied,6n);
    assert.equal(c.admittedThrough,useHint ? 48n : undefined);
    pred.reconcile(c);
    while (pred.pending.length) {
      offer('drain');
      const pose=await advance();
      assert.equal(Number(pose.applied),2*(tick-101));
      pred.reconcile(pose);
    }
    const acks=[...states].map(([tick,{pose,wireBytes}])=>({tick,applied:Number(pose.applied),xyz:[pose.x,pose.y,pose.z],
      admitted:pose.admittedThrough===undefined ? null : Number(pose.admittedThrough),wireBytes}));
    assert.equal(acks.length,25);
    if (!useHint) assert.ok(acks.every(a=>a.admitted===null));
    assert.equal(acks.at(-1).applied,50);
    assert.ok(Math.hypot(acks.at(-1).xyz[0]-start.x,acks.at(-1).xyz[2]-start.z)>.25,'actual walker must move');
    const samples=readFileSync(log,'utf8').split('\n').filter(l=>l.includes('osage_door_motion') && l.includes('stage="step"')).map(l=>{
      const val=key=>{const m=new RegExp('(?:^| )'+key+'=([^ ]+)').exec(l);assert.ok(m,key+': '+l);return Number(m[1]);};
      assert.equal(val('actor'),Number(actor));
      return {seq:val('seq'),tick:val('tick'),xyz:['x','y','z'].map(val)};
    });
    assert.equal(samples.length,50);
    for (const [i,s] of samples.entries()) {
      assert.equal(s.seq,i+1);
      assert.equal(s.tick,102+Math.floor(i/2));
      assert.ok(s.xyz.every(Number.isFinite));
      if (s.seq%2===0) assert.deepEqual(s.xyz.map(Math.fround),acks[i>>1].xyz);
    }
    return {actor:String(actor),acks,offers,samples};
  } finally {
    try { session?.close(); } finally { child.kill(); await exited; }
  }
}
const control=await exercise('control',false);
const candidate=await exercise('candidate',true);
assert.deepEqual(candidate.samples,control.samples);
assert.deepEqual(candidate.acks.map(a=>[a.tick,a.applied,a.xyz]),control.acks.map(a=>[a.tick,a.applied,a.xyz]));
const ledger=join(out,'ids');
execFileSync(server,['--visit-manifest',manifest,'--content-url','http://127.0.0.1/',
  '--create-entity-id-ledger',ledger,'1000','32']);
const interrupted=await exercise('interrupted',true,{ledger,interrupt:true});
const restarted=await exercise('restarted',true,{ledger,retiredActor:interrupted.actor});
assert.deepEqual(restarted.samples,candidate.samples);
assert.deepEqual(restarted.acks,candidate.acks);
const receipt={interrupted,restarted,serverSha256:sha(server),manifestSha256:sha(manifest),predictorSha256:sha(new URL('./prediction.js',import.meta.url)),
  sdkTransport:'websocket',control,candidate};
writeFileSync(join(out,'receipt.json'),JSON.stringify(receipt,null,2)+'\n');
console.log('50 authoritative substeps and 25 SDK ACKs matched, admitted frontier 24 → 26 → 48, one omitted local offer per arm and fresh actor after a server crash.');
