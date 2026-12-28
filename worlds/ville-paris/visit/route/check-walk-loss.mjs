// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Cross-check the separate transport runs and reduce paired-service results.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

const read=async name=>JSON.parse(await readFile(join(process.argv[2],'transport-'+name+'.json')));
const [queue,loss,latest]=await Promise.all(['queue','loss','latest'].map(read));
const key=r=>[r.turn,r.arm,r.guard,r.posePart,r.latency_ms].join('/');
const fixed=new Map(queue.filter(r=>r.paired && r.comparison.policy==='fixedLoss').map(r=>[key(r),r]));
assert.equal(fixed.size,24);
const all=new Map();
for(const row of [...loss,...latest]) {
  const {comparison:c,latency_ms:delay}=row;
  const {loss:s,policy}=c;
  assert(row.paired && fixed.has(key(row)));
  const id=[key(row),policy,s.drop].join('/');
  assert(!all.has(id));
  all.set(id,row);
  const sum=s.offer_ms+s.input_ms+s.service_ms+s.publish_ms;
  assert(Math.abs(sum-(s.publication-75)*1000/30)<1e-8);
  assert(Math.abs(sum+s.replacement_ms+s.queue_ms+s.return_ms-c.first_ms)<1e-8);
  assert(s.return_ms>=delay && s.return_ms<=delay+12);
  const draw=(c.first_ms+s.draw_ms)*60/1000;
  assert(s.draw_ms>=0 && s.draw_ms<1000/60 && Math.abs(draw-Math.round(draw))<1e-8);
  const misses=s.misses.waiting+s.misses.draining+s.misses.resumed;
  // 90 recovery draws. Nearest-rank p95 permits four over the target.
  assert.equal(misses<=4,c.limited_m<=.10);
  assert.equal(s.unavoidable<=4,s.floor_m<=.10);
  assert(s.unavoidable<=misses && s.floor_m<=c.limited_m+1e-8);
  if(policy==='latest') {
    assert.deepEqual(c.reserves.map(a=>a.reserve),[2,3,4]);
    for(const a of c.reserves) {
      assert.equal(a.misses.waiting,s.misses.waiting);
      assert.equal(a.misses.draining,s.misses.draining);
      assert.equal(a.misses.waiting+a.misses.draining+a.misses.resumed<=4,a.limited_m<=.10);
      assert(a.settled_ms<=row.agreement_after_release_ms && a.limited_m+1e-8>=s.floor_m);
    }
  }
  if(policy==='priority' && s.drop===(row.posePart===1?77:78)) {
    const {loss:_,...comparison}=c;
    assert.deepEqual({...row,comparison:{...comparison,policy:'fixedLoss'}},fixed.get(key(row)));
  }
}
assert.equal(all.size,648);

const summary=[];
for(const delay of [40,80])for(const policy of ['priority','bounded','latest']) {
  const subjects=[...fixed.values()].filter(r=>r.latency_ms===delay);
  assert.equal(subjects.length,12);
  for(const drop of [null,75,76,77,78,79,80,81,82]) {
    const rows=subjects.map(r=>all.get([key(r),policy,drop].join('/')));
    assert(rows.every(Boolean));
    const span=fn=>{
      const v=rows.map(r=>fn(r.comparison.loss,r.comparison,r));
      assert(v.every(Number.isFinite));
      return [Math.min(...v),Math.max(...v)];
    };
    const reserves=policy==='latest'?[0,1,2].map(i=>({
      reserve:i+2,passes:rows.filter(r=>r.comparison.reserves[i].limited_m<=.10).length,
      limited_m:span((s,c)=>c.reserves[i].limited_m),
      resumed:span((s,c)=>c.reserves[i].misses.resumed),
      settled_ms:span((s,c)=>c.reserves[i].settled_ms)
    })):undefined;
    summary.push({delay,policy,drop,reserves,passes:rows.filter(r=>r.comparison.limited_m<=.10).length,
      publication:span(s=>s.publication),received:span(s=>s.received),
      input_ms:span(s=>s.input_ms),service_ms:span(s=>s.service_ms),replacement_ms:span(s=>s.replacement_ms),
      queue_ms:span(s=>s.queue_ms),return_ms:span(s=>s.return_ms),receipt_ms:span((s,c)=>c.first_ms),
      first_draw_ms:span((s,c)=>c.first_ms+s.draw_ms),floor_m:span(s=>s.floor_m),
      limited_m:span((s,c)=>c.limited_m),unavoidable:span(s=>s.unavoidable),
      waiting:span(s=>s.misses.waiting),draining:span(s=>s.misses.draining),resumed:span(s=>s.misses.resumed),
      sibling_max_ms:span((s,c)=>c.sibling.max_ms),commands:span((s,c,r)=>r.commands),
      resume_ms:span((s,c,r)=>r.resume_ms),agreement_ms:span((s,c,r)=>r.agreement_after_release_ms)});
  }
}
console.log(JSON.stringify(summary,null,2));
