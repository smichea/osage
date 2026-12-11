// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readFile,readlink} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';

// Decode the actual durable WalkerCheckpoint using the SDK's Transform schema.
// It is observed independently of the frames on the two route pages.
async function readCheckpoint(data) {
  const {BinaryReader}=await import('/protobuf/wire/index.js');
  const {fromBinary}=await import('@bufbuild/protobuf');
  const {components}=await import('@osage/sdk');
  const reader=new BinaryReader(new Uint8Array(data)), cp={};
  while(reader.pos<reader.len) {
    const [field,type]=reader.tag();
    if(field===1 || field===2 || field===9)cp[{1:'tick',2:'actor',9:'applied'}[field]]=Number(reader.uint64());
    else if(field===5) {
      const {translation:p,rotation:q}=fromBinary(components.TransformSchema,reader.bytes());
      cp.rotation=q ? [q.x,q.y,q.z,q.w] : [0,0,0,1];
      cp.feet=[p.x,p.y,p.z];
    } else reader.skip(type,field);
  }
  return cp;
}

async function until(read,accept,label) {
  const limit=performance.now()+4000;
  let value;
  do {
    value=await read();
    if(accept(value))return value;
    await pause(3);
  } while(performance.now()<limit);
  throw Error('Missing '+label+'; last observation '+JSON.stringify(value));
}

export async function suspendIncomingTarget({config,tab,actor,first,clock,cli,status,testBlank}) {
  const {A,B}=config.suspendIncoming;
  assert(Number.isSafeInteger(A) && Number.isSafeInteger(B) && A!==B);
  for(const [name,pid] of Object.entries({A,B})) {
    assert.equal(await readlink('/proc/'+pid+'/exe'),config.server);
    const argv=(await readFile('/proc/'+pid+'/cmdline','utf8')).split('\0');
    assert.equal(argv[argv.indexOf('--visit-walker-region')+1],name);
    assert.equal(argv[argv.indexOf('--visit-walker-store')+1],config.journal);
  }
  const signals=[];
  const stopped=new Set();
  const state=async pid=>(await readFile('/proc/'+pid+'/status','utf8')).match(/^State:\s+(\w)/m)[1];
  async function signal(region,sig) {
    const pid=config.suspendIncoming[region], stop=sig==='SIGSTOP';
    let transaction;
    if(stop) {
      // A process stopped during save could keep the shared transaction locked.
      // Take that same lock and observe SIGSTOP under it, then release it.
      stopped.add(pid);
      const guard=fileURLToPath(new URL('./tag-stop-between-transactions.py',import.meta.url));
      transaction=JSON.parse(execFileSync('python3',[guard,config.journal,String(pid)],{encoding:'utf8',timeout:5000}));
    } else {
      process.kill(pid,sig);stopped.delete(pid);
    }
    const observed=await until(()=>state(pid),v=>stop ? v==='T' : ['R','S','D'].includes(v),'kernel '+sig);
    signals.push({region,pid,signal:sig,kernelState:observed,transaction,operatorMs:performance.now(),clock:await clock()});
  }
  const owner=()=>JSON.parse(cli('walker-owner-at',actor,first));
  try {
    // B is the only process that can seal the first input batch. Use this
    // short fence around commit so A cannot win the race with SIGSTOP.
    await signal('B','SIGSTOP');
    const beforeCommit=await clock();
    assert.equal(cli('commit-walker',first,1),'2');
    await signal('A','SIGSTOP');
    await signal('B','SIGCONT');
    const batch=await until(status,s=>s.batch_tick===first,'original gateway to seal inputs');
    assert.equal(batch.owner,'A');assert.equal(batch.epoch,2);assert.equal(batch.first_target_tick,first);
    assert.equal(batch.confirmed_tick,null);
    assert.throws(owner,/walker tick has no confirmed execution/);
    const timed=await testBlank();
    const during={clock:await clock(),A:await state(A),B:await state(B),journal:status()};
    assert.equal(during.A,'T');assert.notEqual(during.B,'T');
    assert(during.clock>beforeCommit && during.journal.batch_tick===first && during.journal.confirmed_tick===null);
    // Keep the first new checkpoint available for exact pose readback. The
    // clock keeps running. B is already waiting for this specific answer.
    await signal('B','SIGSTOP');
    await signal('A','SIGCONT');
    const confirmed=await until(status,s=>s.confirmed_tick===first,'first A checkpoint');
    assert.equal(confirmed.batch_tick,null);
    const image=JSON.parse(await readFile(config.journal,'utf8')).operation.confirmed;
    assert.equal(image.tick,first);
    const firstOwner=owner();
    await signal('B','SIGCONT');
    const checkpoint=await tab.evaluate('('+readCheckpoint.toString()+')('+JSON.stringify(image.data)+')');
    assert.equal(checkpoint.tick,first);assert.equal(checkpoint.actor,Number(actor));assert(checkpoint.applied>0);
    assert.deepEqual(firstOwner,{tick:first,actor:Number(actor),epoch:2,owner:'A'});
    checkpoint.sha256=createHash('sha256').update(Buffer.from(image.data)).digest('hex');
    return {beforeCommit,timed,signals,batch,during,confirmed,firstOwner,checkpoint};
  } finally {
    for(const pid of stopped)process.kill(pid,'SIGCONT');
  }
}
