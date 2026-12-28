// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Join the two transmission schedules and the copy delay sweep.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

const read=async name=>JSON.parse(await readFile(join(process.argv[2],'transport-'+name+'.json')));
const [single,repeat,jitter,aligned]=await Promise.all(['single','repeat','jitter','align'].map(read));
const key=r=>[r.turn,r.arm,r.guard,r.posePart,r.latency_ms].join('/');
const id=r=>[key(r),r.comparison.burst.start,r.comparison.burst.count].join('/');
const controls=new Map(single.map(r=>[id(r),r]));
assert.equal(single.length,288);
assert.equal(controls.size,288);
assert.equal(repeat.length,288);
assert.equal(jitter.length,156);
assert.equal(aligned.length,288);

function check(row,align=false) {
  const {comparison:c}=row;
  const {burst:b,loss:s}=c;
  assert(row.paired && c.policy==='latest');
  assert.equal(c.pose.offered,91);
  assert.equal(c.sibling.offered,91);
  assert.equal(b.slots,182);
  assert.equal(b.first_slot,row.latency_ms===40?155:156);
  assert.equal(b.copy_lost!==null,b.repeat && row.latency_ms===80);
  if(b.copy_lost!==null) {
    assert.equal(b.copy_lost,b.lost_slots.includes(b.first_slot+1));
    if(b.used_copy)assert.equal(s.return_ms,row.latency_ms+b.copy_jitter_ms);
  }
  assert.equal(c.replacement.bytes,647*c.replacement.ticks.length);
  assert.equal(c.replacement.idle+Number(b.copy_lost!==null),c.replacement.ticks.length);
  assert.equal(c.pose.bytes+c.sibling.bytes,184730);
  assert.equal(b.bytes+647*c.replacement.idle,184730);
  assert.deepEqual(c.replacement.ticks,align && row.latency_ms===80?[75,76,79]:[75,76]);
  assert.equal(b.sibling_wait.length,91);
  assert(b.sibling_wait.every(w=>w>=0 && w<=8));
  assert.equal(b.sibling_losses.length,c.sibling.lost);
  assert.equal(b.lost_slots.length,c.pose.lost+c.sibling.lost);
  assert.equal(b.first_lost,b.lost_slots.includes(b.first_slot));
  assert.equal(b.used_copy,b.first_lost && b.copy_lost===false);
  assert.equal(b.duplicates,Number(!b.first_lost && b.copy_lost===false));
  const firstSlot=b.first_slot+Number(b.used_copy);
  if(!b.first_lost || b.used_copy) {
    assert.equal(s.received,s.publication);
    assert(Math.abs(c.first_ms-((firstSlot-150)*1000/60+s.return_ms))<1e-8);
  }
  for(const a of [s,...c.reserves]) {
    const error=a===s?c.limited_m:a.limited_m;
    const misses=a.misses.waiting+a.misses.draining+a.misses.resumed;
    assert.equal(misses<=4,error<=.1);
    assert(misses>=s.unavoidable && error>=s.floor_m-1e-8);
  }
}

const cases=new Map();
for(const trial of repeat) {
  const base=controls.get(id(trial));
  assert(base && !cases.has(id(trial)));
  check(base);
  check(trial);
  const a=base.comparison.burst,b=trial.comparison.burst;
  assert(!a.repeat && b.repeat);
  assert.equal(a.first_slot,b.first_slot);
  assert.equal(a.first_lost,b.first_lost);
  // Compare only slots occupied in both runs. Count new tail losses separately.
  const tail=155+a.slots-base.comparison.replacement.idle;
  assert.deepEqual(a.lost_slots,b.lost_slots.filter(slot=>slot<tail));
  assert.equal(b.bytes-a.bytes,b.copy_lost===null?0:647);
  assert.equal(trial.before_m,base.before_m);
  assert.equal(trial.travel_m,base.travel_m);
  if(b.copy_lost===null) {
    assert.deepEqual({...b,repeat:false},a);
    assert.deepEqual({...trial,comparison:{...trial.comparison,burst:a}},base);
  }
  cases.set(id(trial),trial);
}

function stats(rows) {
  assert.equal(rows.length,12);
  assert.equal(new Set(rows.map(key)).size,12);
  const span=fn=>{
    const values=rows.map(r=>fn(r.comparison,r.comparison.burst,r));
    assert(values.every(Number.isFinite));
    return [Math.min(...values),Math.max(...values)];
  };
  return {passes:[0,1,2,3].map(i=>rows.filter(({comparison:c})=>
    (i?c.reserves[i-1].limited_m:c.limited_m)<=.10).length),
    p95_m:span(c=>c.reserves[2].limited_m),floor_m:span(c=>c.loss.floor_m),
    first_ms:span(c=>c.first_ms),draw_ms:span(c=>c.first_ms+c.loss.draw_ms),
    duplicates:span((c,b)=>b.duplicates),used_copy:span((c,b)=>Number(b.used_copy)),
    sibling_losses:span(c=>c.sibling.lost),pose_losses:span(c=>c.pose.lost),
    agreement_ms:span((c,b,r)=>r.agreement_after_release_ms)};
}

function displacement(rows,original) {
  const moved=rows.map((r,i)=>{
    const a=original[i].comparison.burst,b=r.comparison.burst;
    const changes=b.sibling_wait.map((w,j)=>w-a.sibling_wait[j]);
    return {delayed:changes.filter(v=>v>0).length,max_slots:Math.max(...changes),
      newly_lost:b.sibling_losses.filter(t=>!a.sibling_losses.includes(t)),
      recovered:a.sibling_losses.filter(t=>!b.sibling_losses.includes(t)),
      tail_losses:b.lost_slots.length-a.lost_slots.length};
  });
  for(const entry of moved)assert.deepEqual(entry,moved[0]);
  return moved[0];
}

const restored=new Map();
for(const trial of aligned) {
  check(trial,true);
  const base=controls.get(id(trial));
  assert(base && !restored.has(id(trial)));
  const a=base.comparison.burst,b=trial.comparison.burst;
  assert.equal(a.bytes,b.bytes);
  assert.deepEqual(a.lost_slots,b.lost_slots);
  if(trial.latency_ms===40)assert.deepEqual(trial,cases.get(id(trial)));
  else {
    assert.deepEqual(a.sibling_wait.slice(1),b.sibling_wait.slice(1));
    assert.equal(b.sibling_wait[0],a.sibling_wait[0]+1);
    assert.deepEqual(a.sibling_losses.filter(t=>t!==75),b.sibling_losses.filter(t=>t!==75));
  }
  restored.set(id(trial),trial);
}

const matrix=[];
for(const delay of [40,80])for(const count of [0,1,2]) {
  for(let start=155;start<=(count?161-count:155);start++) {
    const rows=repeat.filter(r=>r.latency_ms===delay &&
      r.comparison.burst.start===start && r.comparison.burst.count===count);
    const original=rows.map(r=>controls.get(id(r)));
    const alignedRows=rows.map(r=>restored.get(id(r)));
    const offers=group=>group.filter((r,i)=>r.offer_sha256!==original[i].offer_sha256).length;
    matrix.push({delay,start,count,single:stats(original),repeat:stats(rows),aligned:stats(alignedRows),
      siblings:displacement(rows,original),aligned_siblings:displacement(alignedRows,original),
      changed_offers:offers(rows),aligned_changed_offers:offers(alignedRows)});
  }
}

const sensitivity=[];
for(let extra=0;extra<=12;extra++) {
  const rows=jitter.filter(r=>r.comparison.burst.copy_jitter_ms===extra);
  for(const row of rows) {
    check(row);
    const reference=cases.get(id(row));
    assert(reference && row.latency_ms===80 && row.comparison.burst.used_copy);
    assert.equal(row.comparison.loss.return_ms,80+extra);
    assert.deepEqual({...row.comparison.burst,copy_jitter_ms:1},reference.comparison.burst);
    if(extra===1)assert.deepEqual(row,reference);
  }
  sensitivity.push({extra,...stats(rows)});
}
console.log(JSON.stringify({matrix,sensitivity},null,2));
