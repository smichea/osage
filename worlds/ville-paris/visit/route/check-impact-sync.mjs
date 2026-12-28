// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Measure caption pixels and software output independently in a muted browser.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {fromBinary} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import {World} from '@osage/sdk';
import {roadAudio} from './road-audio.js';
import {openTab} from './browser-tab.mjs';
import {distribution} from './footstep-timing.mjs';

const [descriptor,trace,out,mode='current']=process.argv.slice(2);
assert(out && ['current','baseline','double','analyse'].includes(mode),
  'Expected a descriptor set and wall trace, --car and native PCM, or --footfalls and a delivery trace, output directory and optional baseline, double or analyse');
const car=descriptor==='--car';
const heels=descriptor==='--footfalls',hits=[];
if(car) assert.equal(mode,'current');
else if(heels) {
  const {regionalSteps}=await import('./check-road-passages.js');
  const steps=regionalSteps(assert,JSON.parse(await readFile(trace)));
  assert([7,8].includes(steps.length));
  assert.deepEqual(steps.map(s=>s.material),steps.map((_,i)=>i<3?'asphalt':'paving'));
  for(const step of steps) hits.push({point:step.relative,sequence:step.sequence,material:step.material,speed:step.speed});
} else {
  const files=fromBinary(FileDescriptorSetSchema,await readFile(descriptor)).file;
  const world=new World({schemas:{types:[{id:7,name:'paris.impact_limbs/1'}]}});
  const receive=roadAudio(world,files);
  for(const {detail} of JSON.parse(await readFile(trace)).poses) {
    if(!detail) continue;
    const components=[{type:7,value:Uint8Array.from(detail)}];
    receive(world.apply({message:{case:'entityEnter',value:{entity:99n,components}}}),
      hit=>hits.push({...hit,tick:String(hit.tick)}));
  }
  assert.deepEqual(hits.map(h=>h.id),['3/2/169/6','3/2/238/7']);
}

async function replay(hits,hint) {
  const Audio=AudioContext;
  if(hint) globalThis.AudioContext=class extends Audio {
    constructor(options){super({...options,latencyHint:hint});}
  };
  const {createRemoteFootstepAudio}=await import('/sound/footsteps.js');
  const {soundCues}=await import('/route/sound-cues.js');
  const html=new DOMParser().parseFromString(await (await fetch('/route.html')).text(),'text/html');
  const style=document.createElement('style');
  style.textContent=html.querySelector('style').textContent.split('\n').filter(l=>l.startsWith('#sound-cue')).join('\n');
  document.head.append(style);
  const label=html.querySelector('#sound-cue');
  document.body.replaceChildren(label);
  document.body.style.background='black';
  const controller=new AbortController();
  const cue=soundCues(label,html.querySelector('#sound-cues'),controller.signal);
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const Native=AudioWorkletNode;
  let bank,ctx;
  globalThis.AudioWorkletNode=new Proxy(Native,{construct(target,args){
    bank=new target(...args);
    ctx=args[0];
    return bank;
  }});
  const accepted=[],events=[],blocks=[];
  const wallStart=Date.now()-performance.now();
  const audio=createRemoteFootstepAudio({onStrike:({frame,id})=>accepted.push({frame,id})});
  await audio.activate();
  globalThis.AudioWorkletNode=Native;
  globalThis.AudioContext=Audio;
  const baseLatency=ctx.baseLatency;
  if(ctx.sampleRate!==48000) throw Error('Expected 48 kHz');
  const code=`class Capture extends AudioWorkletProcessor {
    constructor(){super();this.data=new Float32Array(4096);this.n=0;}
    process(inputs){
      const [left,right]=inputs[0];
      if(!left || !right) return true;
      if(!this.n) this.start=currentFrame;
      for(let i=0;i<left.length;i++){
        this.data[this.n++]=left[i];
        this.data[this.n++]=right[i];
      }
      if(this.n===this.data.length){
        this.port.postMessage({start:this.start,data:this.data},[this.data.buffer]);
        this.data=new Float32Array(4096);
        this.n=0;
      }
      return true;
    }
  } registerProcessor('impact-copy',Capture);`;
  const url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
  await ctx.audioWorklet.addModule(url);
  URL.revokeObjectURL(url);
  const tap=new Native(ctx,'impact-copy',{channelCount:2,channelCountMode:'explicit'});
  tap.port.onmessage=({data:{start,data}})=>{
    const stamp=ctx.getOutputTimestamp();
    if(blocks.length<700) blocks.push({start,stamp,pcm:btoa(String.fromCharCode(...new Uint8Array(data.buffer)))});
  };
  bank.connect(tap);
  tap.connect(ctx.destination);
  await wait(450);
  const eye={x:4,y:1.65,z:6};
  const footfalls=Boolean(hits[0].material && hits[0].sequence);
  const count=footfalls?hits.length*3:20;
  for(let i=0;i<count+2;i++) {
    const hit=hits[footfalls && i===count+1 ? 3 : i%hits.length];
    const relative=hit.point.map((v,j)=>v-[eye.x,eye.y,eye.z][j]);
    const control=i===count?'late-picture':i===count+1?'late-sound':'ordinary';
    const row=footfalls?{control,id:i+1,sequence:hit.sequence,material:hit.material}:{control,id:hit.id};
    function picture(){
      row.visualCommand=performance.now();
      cue.show(!footfalls,hit.point,eye,0);
      row.caption=label.textContent;
      if(!row.caption) throw Error('Missing caption');
    }
    function sound(){
      row.audioCommand=performance.now();
      if(footfalls) {
        if(!audio.groundStep(row.id,hit.speed,hit.point,{relative,energy:[1,1,1]},hit.sequence,hit.material))
          throw Error('Rejected step');
      } else if(!audio.impact({...hit,tick:BigInt(hit.tick),relative,energy:[1,1,1]})) throw Error('Rejected impact');
    }
    if(control==='late-picture'){sound();await wait(120);picture();}
    else {picture();if(control==='late-sound') await wait(120);sound();}
    events.push(row);
    await wait(260);
    cue.clear();
    await wait(540+i%7);
  }
  tap.disconnect();
  controller.abort();
  await audio.dispose();
  if(Math.abs(Date.now()-performance.now()-wallStart)>100) throw Error('Clock discontinuity during capture');
  return {origin:performance.timeOrigin,hint,baseLatency,events,accepted,blocks};
}

async function pixels(images) {
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
  const counts=[];
  for(const image of images) {
    const png=await createImageBitmap(new Blob([Uint8Array.fromBase64(image)],{type:'image/png'}));
    canvas.width=png.width;canvas.height=png.height;
    ctx.drawImage(png,0,0);
    png.close();
    const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;
    let white=0;
    for(let i=0;i<data.length;i+=4) if(Math.min(data[i],data[i+1],data[i+2])>200) white++;
    counts.push(white);
  }
  return counts;
}

// Render the shipped processor in Chromium with a deterministic audio clock.
async function vehicleOutput() {
  const wasm=await WebAssembly.compileStreaming(fetch('/sound/osage_sound_web.wasm'));
  const pcm=[];
  for(const [wet,power,wall=0] of [[false,0],[true,0],[false,8000],[false,0,8000]]) {
    const ctx=new OfflineAudioContext(2,6144,48000);
    await ctx.audioWorklet.addModule('/sound/remote-footsteps-worklet.js');
    const node=new AudioWorkletNode(ctx,'osage-remote-footsteps',{
      numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2],processorOptions:{module:wasm,road:true}
    });
    node.connect(ctx.destination);
    const started=new Promise((resolve,reject)=>{
      node.onprocessorerror=()=>reject(Error('Vehicle processor failed'));
      node.port.onmessage=({data})=>{if(data.type==='car-start') resolve();};
    });
    node.port.postMessage({type:'car',generation:0,id:4n,tick:30n,speed:15,accel:0,power,wall,wet,
      relative:[Math.fround(3.43),0,0],energy:[1,1,1],expires:.1});
    await started;
    const buffer=await ctx.startRendering();
    const [left,right]=[0,1].map(ch=>buffer.getChannelData(ch));
    if(right.findIndex(x=>x!==0)!==480 || !left.slice(4864).every(x=>x===0) ||
       !right.slice(4864).every(x=>x===0)) throw Error('Vehicle onset or expiry mismatch '+[right.findIndex(x=>x!==0),right.findLastIndex(x=>x!==0),left.findLastIndex(x=>x!==0)]);
    for(let i=0;i<2048;i++) pcm.push(left[i],right[i]);
    node.disconnect();
    node.port.close();
  }
  return pcm;
}

async function capture() {
  const profile=await mkdtemp(join(tmpdir(),'osage-sync-'));
  const server=spawn('python3',[fileURLToPath(new URL('../../serve-visit.py',import.meta.url)),'--port','0'],
    {stdio:['ignore','pipe','inherit']});
  const chrome=spawn(process.env.CHROMIUM??'chromium',[
    '--headless=new','--disable-gpu','--disable-background-networking','--disable-component-update',
    '--disable-extensions','--disable-sync','--no-first-run','--disable-dev-shm-usage',
    '--mute-audio','--disable-audio-output','--autoplay-policy=no-user-gesture-required',
    '--user-data-dir='+profile,'--remote-debugging-port=0','about:blank'
  ],{stdio:'ignore'});
  const exits=[server,chrome].map(child=>once(child,'exit'));
  let timer;
  const timeout=new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Error('Capture exceeded 45 seconds')),45000);
  });
  try {
    const [line]=await once(server.stdout,'data',{signal:AbortSignal.timeout(15000)});
    const site=line.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
    let port;
    for(let i=0;i<150 && !port;i++){
      try{port=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];}
      catch{await pause(100);}
    }
    assert(port);
    const frames=[];
    const tab=await openTab('http://127.0.0.1:'+port,(method,data)=>{
      if(method!=='Page.screencastFrame') return;
      frames.push({timestamp:data.metadata.timestamp,png:data.data});
      void tab.call('Page.screencastFrameAck',{sessionId:data.sessionId});
    });
    try {
      await tab.call('Emulation.setDeviceMetricsOverride',{width:480,height:120,deviceScaleFactor:1,mobile:false});
      await tab.call('Page.navigate',{url:site+'route/content.js'});
      await tab.waitFor("location.protocol==='http:' && document.readyState==='complete'");
      if(car) return await Promise.race([timeout,tab.evaluate('('+vehicleOutput.toString()+')()')]);
      await tab.call('Page.startScreencast',{format:'png',everyNthFrame:1});
      const result=await Promise.race([timeout,tab.evaluate('('+replay.toString()+')('+JSON.stringify(hits)+','+JSON.stringify(mode==='baseline'?'interactive':mode==='double'?256/48000:null)+')')]);
      await tab.call('Page.stopScreencast');
      const counts=await tab.evaluate('('+pixels.toString()+')('+JSON.stringify(frames.map(f=>f.png))+')');
      frames.forEach((f,i)=>f.white=counts[i]);
      return {...result,frames};
    } finally {await tab.close();}
  } finally {
    clearTimeout(timer);
    server.kill();chrome.kill();
    await Promise.all(exits);
    await rm(profile,{recursive:true,force:true,maxRetries:5});
  }
}

function analyse({frames,events,blocks,accepted,origin,hint,baseLatency}) {
  const count=heels?hits.length*3:20;
  assert.equal(events.length,count+2);
  assert.equal(accepted.length,events.length);
  const pictures=[];
  let blank=false;
  for(const frame of frames) {
    if(frame.white===0) blank=true;
    if(blank && frame.white>100) {
      pictures.push(frame.timestamp*1000-origin);
      blank=false;
    }
  }
  assert(blank);
  assert.equal(pictures.length,events.length);
  function detect(db) {
    const threshold=10**(db/20),attacks=[];
    let next=blocks[0].start,last=-Infinity;
    for(const {start,pcm,stamp} of blocks) {
      assert.equal(start,next);
      const data=Buffer.from(pcm,'base64');
      assert.equal(data.length,2048*8);
      for(let j=0;j<data.length;j+=8) {
        const amplitude=Math.max(Math.abs(data.readFloatLE(j)),Math.abs(data.readFloatLE(j+4)));
        assert(Number.isFinite(amplitude) && amplitude<=1);
        if(amplitude<=threshold) continue;
        const frame=start+j/8;
        if(frame-last>2400) {
          assert(stamp.performanceTime>0 && stamp.contextTime>0);
          attacks.push({frame,ms:stamp.performanceTime+frame/48-stamp.contextTime*1000});
        }
        last=frame;
      }
      next+=2048;
    }
    assert.equal(attacks.length,events.length*(heels?2:1),'attack count at '+db+' dBFS');
    if(heels) {
      // At walking pace each contact has a delayed sole. Require it independently
      // of the command timestamp, then compare the first audible heel to the pixels.
      return events.map((_,i)=>{
        const heel=attacks[2*i],sole=attacks[2*i+1];
        const roll=(sole.frame-heel.frame)/48;
        assert(roll>=98 && roll<=152,'unexpected heel-to-sole interval at '+db+' dBFS');
        return {...heel,roll};
      });
    }
    return attacks;
  }
  const attacks=detect(-65),low=detect(-68),high=detect(-60);
  const rows=events.map((event,i)=>{
    const attack=attacks[i];
    assert.equal(event.id,accepted[i].id);
    assert(attack.frame>=accepted[i].frame && attack.frame-accepted[i].frame<4800);
    const paint=pictures[i]-event.visualCommand;
    assert(paint>=-1 && paint<250);
    return {...event,roll:attack.roll,paint,output:attack.ms-event.audioCommand,skew:attack.ms-pictures[i],
      thresholdSpread:(high[i].frame-low[i].frame)/48};
  });
  const ordinary=rows.filter(r=>r.control==='ordinary');
  assert.equal(ordinary.length,count);
  if(heels) for(const [i,row] of rows.entries()) {
    const step=hits[i===count+1 ? 3 : i%hits.length];
    assert.equal(row.material,step.material);
    assert.equal(row.sequence,step.sequence);
    assert.match(row.caption,/^Pas · /);
  }
  assert.equal(rows[count].control,'late-picture');
  assert.equal(rows[count+1].control,'late-sound');
  assert(rows[count].skew<0 && rows[count+1].skew>100);
  const shift=rows.slice(-2).map(row=>row.skew-distribution(ordinary.filter(r=>heels ? r.sequence===row.sequence : r.id===row.id).map(r=>r.skew)).p50);
  assert(Math.abs(shift[0]+120)<40 && Math.abs(shift[1]-120)<40,'timing controls failed');
  const elapsed=events.at(-1).audioCommand-events[0].audioCommand;
  const drift=elapsed-(accepted.at(-1).frame-accepted[0].frame)/48;
  assert(elapsed>16000 && elapsed<25000 && Math.abs(drift)<elapsed*.05,'Capture clocks diverged');
  const summary={hint,baseLatency,elapsed,drift,shift,paint:distribution(ordinary.map(r=>r.paint)),
    output:distribution(ordinary.map(r=>r.output)),absolute:distribution(ordinary.map(r=>Math.abs(r.skew))),
    controls:rows.slice(-2).map(r=>r.skew),thresholdSpread:Math.max(...rows.map(r=>r.thresholdSpread))};
  if(heels) summary.roll=distribution(ordinary.map(r=>r.roll));
  if(heels) summary.bySurface=Object.fromEntries(['asphalt','paving'].map(material=>[
    material,distribution(ordinary.filter(r=>r.material===material).map(r=>Math.abs(r.skew)))
  ]));
  return {summary,rows};
}

if(car) {
  const native=await readFile(trace);
  const samples=await capture();
  assert.equal(samples.length,16384);
  assert.equal(samples.length*4,native.length);
  const peak=Math.max(...samples.map((x,i)=>Math.abs(x-native.readFloatLE(i*4))));
  assert(peak<1e-5);
  await mkdir(out,{recursive:true});
  const result={samples:samples.length,peak,first:480,silentFrom:4864};
  await writeFile(join(out,'car.json'),JSON.stringify(result));
  console.log(result);
} else {
  await mkdir(out,{recursive:true});
  const path=join(out,'capture.json');
  const recording=mode==='analyse'?JSON.parse(await readFile(path)):await capture();
  if(mode!=='analyse') await writeFile(path,JSON.stringify(recording));
  const result=analyse(recording);
  await writeFile(join(out,'timing.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result.summary));
  if(mode==='current') assert(result.summary.absolute.p95<=50,'Software caption to contact p95 exceeds 50 ms');
}
