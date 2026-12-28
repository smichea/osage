// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';

const paths=process.argv.slice(2).map(p=>realpathSync(p));
assert(paths.length>=2 && paths.length%2===0,'supply start and ready directories in pairs');
assert.equal(new Set(paths).size,paths.length,'reused activation run');
const load=(dir,name)=>JSON.parse(readFileSync(join(dir,name+'.json'),'utf8'));
const inputs=load(paths[0],'inputs');
const runs=paths.map((dir,i)=>{
  assert.deepEqual(load(dir,'inputs'),inputs,'different inputs or browser');
  const row=load(dir,'page');
  assert.equal(row.digest,inputs.manifest);
  assert.match(row.image,/^[a-f0-9]{64}$/);
  assert.equal(row.workers,i%2);
  assert(Number.isFinite(row.first) && row.first>=row.setup && row.setup>0);
  if(i%2)assert(Number.isFinite(row.lead) && row.lead>=row.launch && row.launch>=0);
  return row;
});
assert(runs.every(row=>row.image===runs[0].image),'first sunset frame changed');
function stats(values){
  const sorted=values.toSorted((a,b)=>a-b);
  const mid=Math.floor(values.length/2);
  return {min:sorted[0],median:(sorted[mid]+sorted[values.length-1-mid])/2,max:sorted.at(-1)};
}
function report(rows){
  return {setup:stats(rows.map(r=>r.setup)),first:stats(rows.map(r=>r.first))};
}
const start=runs.filter((_,i)=>!(i%2)),ready=runs.filter((_,i)=>i%2);
console.log(JSON.stringify({
  image:runs[0].image,pairs:start.length,start:report(start),ready:report(ready),
  launch:stats(ready.map(r=>r.launch)),lead:stats(ready.map(r=>r.lead)),
  setupSaved:stats(start.map((r,i)=>r.setup-ready[i].setup)),
  firstSaved:stats(start.map((r,i)=>r.first-ready[i].first)),
},null,2));
