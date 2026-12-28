// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Inject before the visit connects. Observe the actual buffers passed to the
// browser API. Never save payload bytes (the Hello can contain a credential).
export function watchTransportWrites() {
  if (globalThis.doorWireCapture) return;
  const scope=crypto.randomUUID(), stamp=()=>performance.timeOrigin+performance.now();
  const capture=globalThis.doorWireCapture={active:true,scope};
  const emit=data=>globalThis.osageDoorNetwork(JSON.stringify({kind:'transportWrite',realm:scope,...data}));
  const identities=new WeakMap(), lanes=new WeakMap();let next=0,ordinal=0;
  function identity(object) {
    if(!identities.has(object))identities.set(object,++next);
    return identities.get(object);
  }
  function number(bytes,at) {
    let value=0n;
    for(let n=0;n<10 && at+n<bytes.length;n++) {
      const byte=bytes[at+n];value|=BigInt(byte&127)<<BigInt(n*7);
      if(byte<128)return [value,at+n+1];
    }
    throw Error('invalid protobuf varint at '+at);
  }
  function fields(bytes) {
    const list=[];
    for(let pos=0;pos<bytes.length;) {
      const [tag,body]=number(bytes,pos), id=Number(tag>>3n), type=Number(tag&7n);
      if(!id)throw Error('invalid protobuf field');
      if(type===0){const [v,end]=number(bytes,body);list.push([id,v]);pos=end;continue;}
      if(type===2){
        const [size,start]=number(bytes,body);pos=start+Number(size);
        if(pos>bytes.length)throw Error('truncated field');
        list.push([id,bytes.subarray(start,pos)]);continue;
      }
      if(type!==1&&type!==5)throw Error('unsupported protobuf wire type');
      pos=body+(type===1?8:4);if(pos>bytes.length)throw Error('truncated fixed field');
    }
    return list;
  }
  function describe(buffer,lane){
    let bytes=ArrayBuffer.isView(buffer)?new Uint8Array(buffer.buffer,buffer.byteOffset,buffer.byteLength):new Uint8Array(buffer);
    const wireBytes=bytes.length;
    if(lane==='wt-stream'){
      const [size,start]=number(bytes,0);
      if(Number(size)+start!==wireBytes)throw Error('invalid single stream record');
      bytes=bytes.subarray(start);
    }
    const top=fields(bytes);
    if(top.length!==1)throw Error('expected one ClientMessage');
    const [message,body]=top[0],row={message,wireBytes,protobufBytes:bytes.length};
    if(message!==2)return row;
    const intent=new Map(fields(body)),component=new Map(fields(intent.get(3))),value=component.get(2);
    Object.assign(row,{actor:String(intent.get(2)),last:String(intent.get(1)),component:Number(component.get(1)),valueBytes:value.length});
    // Some other intent types may use different value schemas. The reducer
    // additionally checks the component ID against the live Welcome schema.
    const input=fields(value),first=input.find(r=>r[0]===1)?.[1];
    if(typeof first==='bigint' && input.every(([id,v])=>id===1 || (id===2 && v instanceof Uint8Array))) {
      const count=input.filter(r=>r[0]===2).length;
      if(count>0 && first+BigInt(count)-1n===intent.get(1))Object.assign(row,{first:String(first),count});
    }
    return row;
  }
  function offered(original,receiver,args,connection,lane) {
    if(!capture.active)return original.apply(receiver,args);
    const atUnixMs=stamp(), id=++ordinal;
    let details;
    try {details=describe(args[0],lane);}catch(error){details={decodeError:String(error)};}
    const sending=globalThis.doorPredictionSend;
    if(sending)details.predictor={...sending,packetIndex:++sending.packetIndex};
    const measure=lane==='wt-datagram' && capture.observeReader && globalThis.doorNetworkRecording;
    const desiredSize=measure?receiver.desiredSize:undefined;
    let result;
    try {result=original.apply(receiver,args);}catch(error){
      emit({id,connection,lane,atUnixMs,...details,threw:true});throw error;
    }
    const doneUnixMs=stamp();
    if(measure){
      // Buffer settlements locally. Promise completion says nothing about
      // receipt by the gateway and can include main-thread scheduling time.
      const writes=capture.datagramWrites??=[];
      if(writes.length>=100000)capture.readError='door datagram write capacity exceeded';
      else {
        const sample={realm:scope,id,connection,desiredSize};
        writes.push(sample);
        const settle=ok=>{sample.ok=ok;sample.settledUnixMs=stamp();};
        result.then(()=>settle(true),()=>settle(false));
      }
    }
    emit({id,connection,lane,atUnixMs,doneUnixMs,...details});
    return result;
  }
  if(globalThis.WebSocket){
    const original=WebSocket.prototype.send;
    WebSocket.prototype.send=function(...args){return offered(original,this,args,identity(this),'websocket');};
  }
  if(globalThis.WebTransport){
    const transport=WebTransport.prototype;
    const inputs=new WeakMap();
    function observeStream(stream,connection,lane) {
      lanes.set(stream.writable,[connection,lane]);
      if(stream.readable)inputs.set(stream.readable,[connection,lane]);
      return stream;
    }
    const getReader=ReadableStream.prototype.getReader;
    ReadableStream.prototype.getReader=function(...args){
      const reader=getReader.apply(this,args), meta=inputs.get(this);
      if(meta && capture.observeReader){
        const record=capture.observeReader(...meta), read=reader.read;
        let pending=0;
        reader.read=function(...v){
          const requestedUnixMs=stamp();
          const result=read.apply(this,v);
          pending++;
          if(meta[1]==='wt-datagram')capture.maxDatagramReads=Math.max(capture.maxDatagramReads??0,pending);
          // Register before the SDK awaits the original promise. Keep both its
          // value and rejection unchanged, including at the end of the stream.
          result.then(({value,done})=>{
            pending--;
            if(!done && capture.active)record(value,requestedUnixMs,stamp());
          },()=>{pending--;}).catch(error=>{capture.readError=String(error);});
          return result;
        };
      }
      return reader;
    };
    const datagrams=Object.getOwnPropertyDescriptor(transport,'datagrams');
    Object.defineProperty(transport,'datagrams',{...datagrams,get(){
      return observeStream(datagrams.get.call(this),identity(this),'wt-datagram');
    }});
    const bidirectional=transport.createBidirectionalStream;
    transport.createBidirectionalStream=async function(...args){
      return observeStream(await bidirectional.apply(this,args),identity(this),'wt-stream');
    };
    const getWriter=WritableStream.prototype.getWriter;
    WritableStream.prototype.getWriter=function(...args){
      const writer=getWriter.apply(this,args), meta=lanes.get(this);
      if(meta){const write=writer.write;writer.write=function(...v){return offered(write,this,v,...meta);};}
      return writer;
    };
  }
}
