// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {deflateSync,inflateSync,gzipSync} from 'node:zlib';
import {districtAt,traceReader} from './city-trace.mjs';
import {hex,verifiedBytes} from './content.js';

export async function checkTrace(site,report,record,source,rawTrace,content=site) {
  const base = new URL('/city/',content);
  const {directory,trace} = await (await fetch(new URL('/city.json',site))).json();
  assert.equal(trace,source);
  const lifetime = new AbortController(), {signal} = lifetime;
  const header = await verifiedBytes(base,directory+'.json',directory,undefined,signal);
  const walk = JSON.parse(new TextDecoder().decode(header));
  const reader = traceReader(walk,trace,report,base,signal);
  assert.throws(() => traceReader({...walk,source:'invalid'},trace,report,base,signal));
  assert.equal(walk.runs.length,record.runs.length);
  const demo = {...walk.runs[0],districts:[[0,16],[1,15],[2,0],[3,7]]};
  assert.deepEqual([3,1,2,0,4].map(t => districtAt(demo,t)),[7,15,0,16,7]);
  for (const districts of [[],[[1,15]],[[0,21]],[[0,1],[0,2]],[[0,1],[1,1]],[[0,1],[demo.ticks+1,2]]])
    assert.throws(() => traceReader({...walk,runs:[{...demo,districts}]},trace,report,base,signal),/Arrondissements/);
  let count = 0, unshuffled = 0, blocks = 0;
  for (const [i,run] of walk.runs.entries()) {
    const original = record.runs[i];
    for (const field of ['route','direction','ticks']) assert.equal(run[field],original[field]);
    for (let tick=0;tick<=run.ticks;++tick) {
      const pose = await reader.pose(run,tick);
      assert.deepEqual(pose,{xz:original.xz[tick],feet:original.feet_ign69_m[tick],
        a:original.xz[Math.max(0,tick-3)],b:original.xz[Math.min(run.ticks,tick+3)]});
      ++count;
      if (tick%walk.width) continue;
      const start = Math.max(0,tick-3), end = Math.min(run.ticks+1,tick+walk.width+3);
      assert.equal(reader.stats().resident,24*(end-start));
      const data = Buffer.alloc(24*(end-start));
      for (let j=start;j<end;++j)
        [...original.xz[j],original.feet_ign69_m[j]].forEach((v,k) => data.writeDoubleLE(v,24*(j-start)+8*k));
      unshuffled += deflateSync(data).length;
      ++blocks;
    }
  }
  const bytes = reader.stats().bytes;
  assert.equal(bytes,walk.runs.flatMap(r => r.pages).reduce((s,p) => s+p[1],0));
  const gzip = gzipSync(rawTrace).length;
  assert.ok(bytes < unshuffled && header.byteLength+bytes < gzip);
  const run = walk.runs[0];
  const make = read => traceReader(walk,trace,report,base,signal,read);
  const [key,length] = run.pages[0];
  const good = await verifiedBytes(base,key+'.z',key,length,signal);
  let release, delayed, calls = 0;
  const stalled = make((...args) => {
    ++calls;
    if (args[2] !== key) return verifiedBytes(...args);
    delayed = args[4];
    return new Promise(resolve => { release = () => resolve(good); });
  });
  const a = stalled.pose(run,0), b = stalled.pose(run,1);
  assert.equal(calls,1);
  const jump = stalled.pose(run,600);
  assert.ok(delayed.aborted);
  release();
  assert.deepEqual(await Promise.all([a,b]),[null,null]);
  assert.deepEqual((await jump).xz,record.runs[0].xz[600]);
  assert.equal(calls,2);
  await assert.rejects(stalled.pose(run,run.ticks+1),RangeError);
  const malformed = inflateSync(new Uint8Array(good));
  await assert.rejects(make(() => deflateSync(malformed.subarray(24))).pose(run,0),/Taille/);
  const n = malformed.length/24;
  malformed[6*n] = 0xf8;
  malformed[7*n] = 0x7f;
  await assert.rejects(make(() => deflateSync(malformed)).pose(run,0),/Position/);
  const late = make(() => new Promise(resolve => { release = () => resolve(good); }));
  const pending = late.pose(run,0);
  lifetime.abort();
  release();
  await assert.rejects(pending,{name:'AbortError'});
  await assert.rejects(reader.pose(run,0),{name:'AbortError'});
  for (const view of [reader,stalled,late]) assert.equal(view.stats().resident,0);
  return {count,blocks,header:header.byteLength,bytes,unshuffled,gzip};
}

// Compare both readers against the original JSON without opening a browser.
// Await each speculative decode to isolate a delivery within the lead window.
export async function checkAhead(site,raw) {
  const base = new URL('/city/',site);
  const {directory,trace,inventory} = await (await fetch(new URL('/city.json',site))).json();
  const life = new AbortController();
  const load = async key => JSON.parse(new TextDecoder().decode(
    await verifiedBytes(base,key+'.json',key,undefined,life.signal)));
  const report = await load(inventory), walk = await load(directory);
  const source = JSON.parse(raw);
  assert.equal(trace,hex(new Uint8Array(await crypto.subtle.digest('SHA-256',raw))));
  assert.equal(source.runs.length,walk.runs.length);
  const make = read => traceReader(walk,trace,report,base,life.signal,read);
  const totals = [];
  for (const prefetch of [false,true]) {
    let calls=0,cold=0,peak=0,ticks=0,transitions=0;
    const delivery=[];
    const reader = make((...args) => { ++calls; return verifiedBytes(...args); });
    for (const [i,run] of walk.runs.entries()) {
      const expected = source.runs[i];
      let change=0;
      for (let t=0;t<=run.ticks;++t) {
        const before=calls;
        const pose=await reader.pose(run,t);
        if (t && t%walk.width===0 && calls>before) ++cold;
        assert.deepEqual(pose,{xz:expected.xz[t],feet:expected.feet_ign69_m[t],
          a:expected.xz[Math.max(0,t-3)],b:expected.xz[Math.min(run.ticks,t+3)]});
        if (run.districts[change+1]?.[0]===t) { ++change; ++transitions; }
        assert.equal(districtAt(run,t),run.districts[change][1]);
        if (prefetch) {
          const start=performance.now(), prior=calls;
          const ready=reader.ahead(run,t);
          if (calls!==prior) {
            assert.equal(t%walk.width,walk.width-30);
            assert.equal(await ready,true);
            delivery.push(performance.now()-start);
          }
        }
        const {resident,staged}=reader.stats();
        assert.ok(staged<=14544 && resident<=14544);
        peak=Math.max(peak,resident+staged);
        ++ticks;
      }
    }
    const blocks=walk.runs.flatMap(r => r.pages);
    assert.equal(calls,blocks.length);
    assert.equal(cold,prefetch ? 0 : blocks.length-walk.runs.length);
    assert.equal(reader.stats().bytes,blocks.reduce((bytes,p) => bytes+p[1],0));
    delivery.sort((a,b) => a-b);
    totals.push({prefetch,ticks,transitions,calls,cold,peak,bytes:reader.stats().bytes,
      deliveries:delivery.length,p95ms:delivery[Math.ceil(.95*delivery.length)-1] ?? null,
      maxMs:delivery.at(-1) ?? null,overLead:delivery.filter(ms => ms>500).length});
  }
  const run=walk.runs.find(r => r.pages.length>1);
  if (run) {
    for (const action of ['cancel','seek','fail','race','join','cold-loss','promoted-loss']) {
      let calls=0,release,abort;
      const reader=make((...args) => {
        if (++calls!==2) return verifiedBytes(...args);
        abort=args[4];
        return new Promise((resolve,reject) => {
          release=() => {
            if (action==='join') resolve(verifiedBytes(...args));
            // Simulate transport completing even though cancellation was requested.
            else if (action==='cold-loss') resolve(verifiedBytes(...args.slice(0,4)));
            else reject(Error('late read'));
          };
        });
      });
      const edge=walk.width;
      await reader.pose(run,edge-31);
      assert.equal(reader.ahead(run,edge-31),undefined);
      const cold=action==='cold-loss';
      const ready=cold ? undefined : reader.ahead(run,edge-30);
      if (!cold) assert.equal(reader.ahead(run,edge-1),ready);
      await reader.pose(run,edge-1);
      if (cold || action==='promoted-loss') {
        const previous=reader.stats();
        const waiting=[reader.pose(run,edge),reader.pose(run,edge)];
        reader.cancelPending();
        assert.ok(abort.aborted);
        release();
        assert.deepEqual(await Promise.all(waiting),[null,null]);
        if (!cold) assert.equal(await ready,false);
        assert.equal(reader.stats().digest,previous.digest);
        assert.equal(reader.stats().resident,previous.resident);
        assert.equal(reader.stats().staged,0);
        assert.equal(reader.stats().bytes,previous.bytes+(cold ? run.pages[1][1] : 0));
        assert.ok(await reader.pose(run,edge-1));
        assert.equal(calls,2);
        assert.ok(await reader.pose(run,edge));
        assert.equal(calls,3);
        continue;
      }
      assert.equal(calls,2);
      if (action==='cancel' || action==='seek') {
        if (action==='cancel') reader.cancelAhead();
        else await reader.pose(walk.runs.find(r => r!==run),0);
        assert.ok(abort.aborted);
        release();
        assert.equal(await ready,false);
      } else {
        if (action==='fail') {
          release();
          assert.equal(await ready,false);
          assert.equal(reader.ahead(run,edge-1),ready);
        }
        const first=reader.pose(run,edge), second=reader.pose(run,edge);
        if (action!=='fail') release();
        assert.ok(await first);
        assert.deepEqual(await first,await second);
        assert.equal(calls,action==='join' ? 2 : 3);
      }
      assert.equal(reader.stats().staged,0);
    }
  }
  life.abort();
  return totals;
}
