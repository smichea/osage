// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import {watchTransportWrites} from './door-network-writes.mjs';

test('count the bytes actually offered, distinguish framing and omit private payloads',async t=>{
  const captured=[], seen=[];
  let rejectBytes;
  const writer=()=>new WritableStream({write(bytes){
    if(bytes===rejectBytes)throw Error('refused');
    seen.push(bytes);
  }});
  class Socket {send(bytes){seen.push(bytes);if(bytes.length===0)throw Error('empty');}}
  const input=()=>new ReadableStream({start(controller){
    controller.enqueue(Uint8Array.of(42));controller.close();
  }});
  class Transport {
    #datagrams={writable:writer(),readable:input()};
    get datagrams(){return this.#datagrams;}
    async createBidirectionalStream(){return {writable:writer(),readable:input()};}
  }
  const nativeGetReader=ReadableStream.prototype.getReader;
  t.after(()=>{ReadableStream.prototype.getReader=nativeGetReader;});
  const nativeGetWriter=WritableStream.prototype.getWriter;
  t.after(()=>{WritableStream.prototype.getWriter=nativeGetWriter;});
  for(const [name,value] of Object.entries({WebSocket:Socket,WebTransport:Transport,
    osageDoorNetwork:raw=>captured.push(JSON.parse(raw))})) {
    const previous=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{configurable:true,writable:true,value});
    t.after(()=>previous?Object.defineProperty(globalThis,name,previous):delete globalThis[name]);
  }
  t.after(()=>{delete globalThis.doorWireCapture;delete globalThis.doorPredictionSend;});
  watchTransportWrites();
  const ws=new Socket(), wt=new Transport();
  const reads=[];
  globalThis.doorWireCapture.observeReader=(connection,lane)=>(value,requested,completed)=>{
    reads.push({connection,lane,value,requested,completed});
  };
  const hello=Uint8Array.of(10,2,0xab,0xcd);
  ws.send(hello);
  const intent=Uint8Array.of(18,17,8,2,16,144,8,26,10,8,5,18,6,8,1,18,0,18,0);
  globalThis.doorPredictionSend={actor:'1040',session:'5',generation:1,cycle:9,packetIndex:0,applied:'0',pending:2};
  ws.send(intent);
  globalThis.doorNetworkRecording=true;
  t.after(()=>{delete globalThis.doorNetworkRecording;});
  await wt.datagrams.writable.getWriter().write(intent);
  const receipts=globalThis.doorWireCapture.datagramWrites;
  assert.equal(receipts.length,1);
  assert.deepEqual(receipts[0],{realm:globalThis.doorWireCapture.scope,id:3,connection:2,
    desiredSize:1,ok:true,settledUnixMs:receipts[0].settledUnixMs});
  assert.ok(receipts[0].settledUnixMs>=captured[2].doneUnixMs);
  const stream=await wt.createBidirectionalStream(), framed=Uint8Array.of(intent.length,...intent);
  await stream.writable.getWriter().write(framed);
  for(const [lane,source] of [['wt-datagram',wt.datagrams],['wt-stream',stream]]){
    const reader=source.readable.getReader();
    const {value}=await reader.read(), read=reads.at(-1);
    assert.equal(read.value,value);
    assert.equal(read.connection,2);
    assert.equal(read.lane,lane);
    assert.ok(read.requested<=read.completed);
    assert.ok((await reader.read()).done);
  }
  await input().getReader().read();
  assert.equal(reads.length,2);
  assert.equal(receipts.length,1);
  assert.equal(globalThis.doorWireCapture.maxDatagramReads,1);
  const ahead=new Transport().datagrams.readable.getReader();
  await Promise.all(Array.from({length:8},()=>ahead.read()));
  assert.equal(globalThis.doorWireCapture.maxDatagramReads,8);
  assert.deepEqual(captured.map(r=>[r.id,r.connection,r.lane,r.wireBytes,r.protobufBytes]),[
    [1,1,'websocket',4,4],[2,1,'websocket',19,19],[3,2,'wt-datagram',19,19],[4,2,'wt-stream',20,19]]);
  assert.deepEqual(captured.slice(1).map(r=>[r.actor,r.first,r.last,r.count,r.predictor.packetIndex]),[
    ['1040','1','2',2,1],['1040','1','2',2,2],['1040','1','2',2,3]]);
  assert.ok(!('payload' in captured[0])&&!('value' in captured[0]));
  assert.deepEqual(seen,[hello,intent,intent,framed]);
  assert.throws(()=>ws.send(new Uint8Array()),/empty/);
  assert.ok(captured.at(-1).decodeError&&captured.at(-1).threw);
  rejectBytes=intent.slice();
  const rejected=new Transport().datagrams.writable.getWriter().write(rejectBytes);
  assert.equal(receipts[1].ok,undefined);
  await assert.rejects(rejected,/refused/);
  assert.equal(receipts[1].ok,false);
  assert.equal(receipts[1].id,captured.at(-1).id);
  globalThis.doorWireCapture.active=false;ws.send(intent);
  assert.equal(captured.length,6);assert.equal(seen.length,6);
});

test('observe the WebSocket Hello when a legacy worker has no WebTransport global',t=>{
  const nativeGetReader=ReadableStream.prototype.getReader;
  t.after(()=>{ReadableStream.prototype.getReader=nativeGetReader;});
  const sent=[], events=[];
  class LegacySocket {send(bytes){sent.push(bytes);}}
  for(const [name,value] of Object.entries({WebSocket:LegacySocket,WebTransport:undefined,
    osageDoorNetwork:raw=>events.push(JSON.parse(raw))})){
    const previous=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{configurable:true,writable:true,value});
    t.after(()=>previous?Object.defineProperty(globalThis,name,previous):delete globalThis[name]);
  }
  t.after(()=>{delete globalThis.doorWireCapture;});
  watchTransportWrites();
  const hello=Uint8Array.of(10,2,1,2);
  new LegacySocket().send(hello);
  assert.deepEqual(sent,[hello]);
  assert.deepEqual(events.map(row=>[row.id,row.lane,row.message,row.wireBytes]),[[1,'websocket',1,4]]);
});
