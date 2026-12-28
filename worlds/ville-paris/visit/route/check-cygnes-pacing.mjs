// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Usage: node check-cygnes-pacing.mjs MANIFEST FEEDBACK PACED PACED FEEDBACK
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const [manifest,...runs]=process.argv.slice(2);
assert.equal(runs.length,4);
assert.equal(new Set(runs.map(dir=>realpathSync(dir))).size,4);
const checker=fileURLToPath(new URL('./check-cygnes-frames.mjs',import.meta.url));
let fixture;
const visits=runs.map((dir,i)=>{
  const receipt=JSON.parse(readFileSync(join(dir,'receipt.json')));
  const {clock,server,client,worker,hints,frames}=receipt;
  assert.equal(clock,['feedback','paced','paced','feedback'][i]);
  assert(hints>0,'missing queue reports');
  const hashes=[server,client,worker];
  assert(hashes.every(h=>/^[a-f0-9]{64}$/.test(h)));
  fixture??=hashes;
  assert.deepEqual(hashes,fixture);
  const {metrics,stops}=JSON.parse(execFileSync(process.execPath,[checker,manifest,dir]));
  for(const leg of metrics)assert.equal(leg.pending.count,leg.frames-1);
  return {clock,seconds:(frames.at(-1)[0]-frames[0][0])/1000,worstStop:Math.max(...stops),metrics};
});
function within(a,b){return Math.abs(b/a-1)<=.05;}
const pairs=[[0,1],[3,2]].map(([control,candidate])=>{
  const before=visits[control],after=visits[candidate];
  const legs=before.metrics.map((a,i)=>{
    const b=after.metrics[i];
    assert.equal(a.phase,b.phase);
    return {phase:a.phase,depth:[a.pending.p95,b.pending.p95],
      separation:[a.separation.p95,b.separation.p95],tail:[a.toTail.p95,b.toTail.p95],
      seconds:[a.seconds,b.seconds],passed:b.pending.p95<=6 &&
        b.separation.p95<a.separation.p95 && within(a.seconds,b.seconds)};
  });
  return {control,candidate,seconds:[before.seconds,after.seconds],legs,
    passed:within(before.seconds,after.seconds)&&legs.every(l=>l.passed)};
});
console.log(JSON.stringify({pairs,visits},null,2));
assert(pairs.every(pair=>pair.passed),'worker pacing target missed');
