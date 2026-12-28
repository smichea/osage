// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Pair ordinary/packed with ordinary/ordinary using the same two pass positions.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

export function schedule(reverse) {
  const plan = [];
  for (let block=0;block<12;block++) {
    const candidateFirst = (block%2===1)!==reverse;
    const controlFirst = (block%4>=2)!==reverse;
    for (const control of [controlFirst,!controlFirst]) {
      for (const candidate of [candidateFirst,!candidateFirst]) {
        plan.push({block,control,candidate,packed:candidate && !control});
      }
    }
  }
  return plan;
}

function median(values) {
  const sorted = values.slice().sort((a,b)=>a-b);
  const mid = Math.floor(sorted.length/2);
  return (sorted[mid]+sorted[sorted.length-1-mid])/2;
}

function reconstruct(rows,reverse,packets) {
  assert(Number.isInteger(packets) && packets>0);
  const plan = schedule(reverse);
  assert.equal(rows.length,plan.length);
  let previous = 0;
  const blocks = [];
  for (let index=0;index<rows.length;index++) {
    const {before,after,events,...pass} = rows[index];
    assert.deepEqual(pass,plan[index]);
    assert(events===rows[0].events && Number.isInteger(events) && events>0);
    assert(Number.isFinite(before) && Number.isFinite(after) && before>=previous && after>before,'invalid ThreadTime');
    previous = after;
    const block = blocks[pass.block] ??= {candidateFirst:plan[4*pass.block].candidate};
    const arm = pass.control?'control':'trial';
    const result = block[arm] ??= {};
    result[pass.candidate?'candidate':'ordinary'] = (after-before)*1e6/packets;
  }
  return blocks;
}

export function summarize(rows,reverse,packets) {
  return summarizeBlocks(reconstruct(rows,reverse,packets));
}

function summarizeBlocks(blocks) {
  function stats(group) {
    const delta = arm=>arm.candidate-arm.ordinary;
    return {
      pairs:group.length,
      ordinary:median(group.map(b=>b.trial.ordinary)),packed:median(group.map(b=>b.trial.candidate)),
      trial:median(group.map(b=>delta(b.trial))),control:median(group.map(b=>delta(b.control))),
      adjusted:median(group.map(b=>delta(b.trial)-delta(b.control))),
      controlAbs:median(group.map(b=>Math.abs(delta(b.control)))),
      positive:group.filter(b=>delta(b.trial)>delta(b.control)).length
    };
  }
  return {all:stats(blocks),ordinaryFirst:stats(blocks.filter(b=>!b.candidateFirst)),
    candidateFirst:stats(blocks.filter(b=>b.candidateFirst))};
}

export async function measureThread(tab,reverse,packets,batch) {
  await tab.call('Performance.enable',{timeDomain:'threadTicks'});
  async function clock() {
    const {metrics} = await tab.call('Performance.getMetrics');
    const value = metrics.find(m=>m.name==='ThreadTime')?.value;
    assert(Number.isFinite(value),'missing renderer ThreadTime');
    return value;
  }
  const rows = [];
  for (const pass of schedule(reverse)) {
    const before = await clock();
    const events = await tab.evaluate('window.statePass('+pass.packed+')');
    const after = await clock();
    rows.push({...pass,before,after,events});
  }
  return {reverse,packets,batch,rows,usPerPacket:summarize(rows,reverse,packets*batch)};
}

// Rebuild both orders from the clocks. Keep the two batch lengths separate.
export function compare(visits) {
  const groups = new Map(), captures = new Map(), first = visits[0];
  for (const visit of visits) {
    for (const key of ['product','cpu','modules','rust_sha256']) assert.deepEqual(visit[key],first[key]);
    const {thread,...fixed} = visit.result;
    const {packets,batch=1,reverse,rows,usPerPacket} = thread;
    assert([1,4].includes(batch) && typeof reverse==='boolean');
    assert(packets>=fixed.measured && fixed.measured===visit.codec.packets);
    assert(rows.every(row=>row.events===batch*fixed.totalEvents));
    const key = visit.trace_sha256;
    assert(key && visit.rust_sha256);
    const pin = {fixed,packets,codec:visit.codec};
    if (captures.has(key)) assert.deepEqual(pin,captures.get(key));
    else captures.set(key,pin);
    if (!groups.has(batch)) groups.set(batch,new Map());
    const group = groups.get(batch);
    assert(!group.has(key+reverse),'duplicate capture order');
    const blocks = reconstruct(rows,reverse,batch*packets);
    assert.deepEqual(summarizeBlocks(blocks),usPerPacket);
    group.set(key+reverse,blocks);
  }
  assert(captures.size>0);
  const output = {};
  for (const [batch,group] of groups) {
    assert.equal(group.size,2*captures.size,'missing reversed capture');
    output[batch] = summarizeBlocks([...group.values()].flat());
  }
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const visits = await Promise.all(process.argv.slice(2).map(async file=>JSON.parse(await readFile(file))));
  console.log(JSON.stringify(compare(visits),null,2));
}
