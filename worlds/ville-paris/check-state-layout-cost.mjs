// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Cross-check the offline Rust example and Node model, without a network session.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {cpus} from 'node:os';
import {pathToFileURL} from 'node:url';
import {audit} from './check-shooter-draws.mjs';
import {decodeState,encodeState} from './score-state-codec.mjs';

export function crossCheck(binary,type,raw,invalid=[],rounds=0) {
  const packed = raw.map(bytes=>encodeState(bytes,type));
  const rows = raw.map((bytes,i)=>bytes.toString('hex')+' '+packed[i].toString('hex'));
  for (const packet of invalid) {
    assert.throws(()=>decodeState(packet,type));
    rows.push('- '+packet.toString('hex'));
  }
  const lines = execFileSync(binary,[String(type),String(rounds)],{
    input:rows.join('\n')+'\n',encoding:'utf8',maxBuffer:32*1024*1024
  }).trimEnd().split('\n');
  const times = JSON.parse(lines.pop());
  assert.equal(lines.length,raw.length);
  for (let i=lines.length-1;i>=0;i--) {
    const rust = Buffer.from(lines[i],'hex');
    assert(rust.equals(packed[i]),'different encodings at '+i);
    assert(decodeState(rust,type).equals(raw[i]),'different bytes at '+i);
    packed[i] = rust;
  }
  return {packed,times};
}

function measure(packets,convert,expected) {
  let total = 0;
  const start = process.threadCpuUsage();
  for (const bytes of packets) total += convert(bytes).length;
  const elapsed = process.threadCpuUsage(start);
  assert.equal(total,expected);
  return (elapsed.user+elapsed.system)*1000;
}

function summary(times,count,rounds) {
  const result = {};
  for (const [name,samples] of Object.entries(times)) {
    assert.equal(samples.length,rounds);
    const sorted = samples.map(ns=>ns/count).sort((a,b)=>a-b);
    result[name] = {median:Math.round(sorted[Math.floor(rounds/2)]),
      min:Math.round(sorted[0]),max:Math.round(sorted.at(-1)),batch_ns:samples};
  }
  return result;
}

async function benchmark(binary,cell) {
  const raw = [], rounds = 11;
  let type;
  const {codec,trace_sha256,inputs_sha256} = await audit(cell,(bytes,packet,id)=>{
    type ??= id;
    assert.equal(type,id);
    raw.push(bytes);
  });
  assert.equal(raw.length,codec.packets);
  const {packed,times} = crossCheck(binary,type,raw,[],rounds);
  const js = {encode_ns:[],decode_ns:[]};
  const send = ()=>js.encode_ns.push(measure(raw,b=>encodeState(b,type),codec.encodedBytes));
  const receive = ()=>js.decode_ns.push(measure(packed,b=>decodeState(b,type),codec.fullBytes));
  for (let i=0;i<rounds;i++) {
    if (i%2===0) {send(); receive();}
    else {receive(); send();}
  }
  return {codec,trace_sha256,inputs_sha256,rounds,node:process.version,cpu:cpus()[0].model,
    binary_sha256:createHash('sha256').update(await readFile(binary)).digest('hex'),
    thread_cpu_ns_per_packet:{rust:summary(times,raw.length,rounds),node:summary(js,raw.length,rounds)}};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(await benchmark(process.argv[2],process.argv[3]),null,2));
}
