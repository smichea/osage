// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {deflateSync} from 'node:zlib';
import {traceReader} from './city-trace.mjs';

const key='a'.repeat(64),count=17;
const report={visit:key,manifests:{streets:{sha256:key},footprint:{sha256:key}}};
function fixture(data) {
  const run={ticks:count-1,route:'grid-run',direction:'forward',pages:[[key,data.length]]};
  const walk={format:'osage.paris.walk-pages/1',source:key,visit:key,streets:key,
    footprint:key,width:600,step_s:1/60,runs:[run]};
  const reader=traceReader(walk,key,report,null,new AbortController().signal,()=>data);
  return {reader,run};
}

test('lane offsets survive chunks splitting samples and crossing multiple lanes',t=>{
  const raw=new DataView(new ArrayBuffer(count*24));
  for(let i=0;i<3*count;i++) raw.setFloat64(i*8,(i-15)/7,true);
  const bytes=new Uint8Array(raw.buffer);
  const shuffled=bytes.map((_,i)=>bytes[24*(i%count)+Math.floor(i/count)]);
  const compressed=deflateSync(shuffled);
  const Inflate=globalThis.DecompressionStream;
  t.mock.method(globalThis,'DecompressionStream',function(format) {
    const {writable,readable}=new Inflate(format);
    return {writable,readable:readable.pipeThrough(new TransformStream({
      transform(chunk,controller) {
        for(let i=0;i<chunk.length;i+=43) {
          controller.enqueue(chunk.subarray(i,i+1));
          controller.enqueue(chunk.subarray(i+1,i+43));
        }
      },
    }))};
  });
  const {reader,run}=fixture(compressed);
  const point=i=>[(3*i-15)/7,(3*i-14)/7];
  return Promise.all(Array.from({length:count},async (_,i)=>{
    assert.deepEqual(await reader.pose(run,i),{xz:point(i),feet:(3*i-13)/7,
      a:point(Math.max(i-3,0)),b:point(Math.min(i+3,count-1))});
  }));
});

test('reject short, excess and highly expanded streams before publication',async()=>{
  for(const size of [count*24-1,count*24+1,1024*1024]) {
    const {reader,run}=fixture(deflateSync(new Uint8Array(size)));
    await assert.rejects(reader.pose(run,0),/Taille/);
    assert.equal(reader.stats().resident,0);
  }
});

test('an exact prefix cannot hide a corrupt deflate trailer',async()=>{
  const data=deflateSync(new Uint8Array(count*24));
  data[data.length-1]^=1;
  const {reader,run}=fixture(data);
  await assert.rejects(reader.pose(run,0));
  assert.equal(reader.stats().resident,0);
});
