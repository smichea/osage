// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {openTab} from './browser-tab.mjs';
import {click,enter} from './s6-browser-controls.mjs';
import {workerStrikes,distribution,timing} from './footstep-timing.mjs';

const [debug,site,gateway,mode,out]=process.argv.slice(2),token=process.env.OSAGE_FOOTSTEP_CREDENTIAL;

// A silent parallel branch copies the actual worklet output, preserving the application's
// original destination connection. Every consecutive audio frame is retained, including silence.
function recorder(){
  const measurements=globalThis.shoeProbe={commands:[],renders:[],events:[],marks:{},motion:[],distance:0};
  const Node=AudioWorkletNode, buffers=[];
  let ctx,frame0,nextFrame,total=0,node;
  const stamp=()=>({now:performance.timeOrigin+performance.now(),graphTime:ctx?.currentTime,
    output:ctx?.getOutputTimestamp(),sdkMetres:measurements.distance});
  measurements.mark=name=>{measurements.marks[name]={...stamp(),pose:window.scopeProbe?.pose,actor:window.scopeProbe?.actor};};
  const nativeConnect=AudioNode.prototype.connect;
  AudioNode.prototype.connect=function(target,...args){
    if(this===node && target===ctx.destination)measurements.destination=true;
    return nativeConnect.call(this,target,...args);
  };
  const code=`class CopyPCM extends AudioWorkletProcessor {
    constructor(){super();this.left=new Float32Array(2048);this.n=0;}
    process(inputs,outputs){
      const src=inputs[0]?.[0],right=inputs[0]?.[1];
      if(src){
        if(!this.n)this.start=currentFrame;
        for(let i=0;i<src.length;i++)if(right&&src[i]!==right[i])this.stereo=true;
        this.left.set(src,this.n);this.n+=src.length;
        if(this.n===this.left.length){this.port.postMessage({start:this.start,samples:this.left,stereo:!!this.stereo},[this.left.buffer]);this.left=new Float32Array(2048);this.n=0;}
      }
      for(const ch of outputs[0])ch.fill(0);
      return true;
    }
  } registerProcessor('s6-independent-pcm',CopyPCM);`;
  globalThis.AudioWorkletNode=new Proxy(Node,{construct(target,args,newTarget){
    const real=Reflect.construct(target,args,newTarget);
    if(args[1]!=='osage-footsteps')return real;
    measurements.contexts=(measurements.contexts??0)+1;
    node=real;ctx=args[0];measurements.rate=ctx.sampleRate;
    const post=real.port.postMessage;
    real.port.postMessage=function(message,...rest){
      if(message.type==='strike'||message.type==='reset')measurements.commands.push({...message,...stamp()});
      return post.call(this,message,...rest);
    };
    real.port.addEventListener('message',({data})=>{if(data.type==='strike')measurements.renders.push({...data,...stamp()});});
    real.port.start();
    const url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
    ctx.audioWorklet.addModule(url).then(()=>{
      URL.revokeObjectURL(url);
      const tap=new Node(ctx,'s6-independent-pcm',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1],channelCount:2,channelCountMode:'explicit'});
      tap.port.onmessage=({data:{start,samples,stereo}})=>{
        if(frame0===undefined)frame0=start;
        if(nextFrame!==undefined&&start!==nextFrame)measurements.gap=true;
        nextFrame=start+samples.length;total+=samples.length;
        if(total>ctx.sampleRate*100){measurements.overflow=true;return;}
        if(stereo)measurements.stereoDifference=true;
        buffers.push(samples);measurements.ready=true;
      };
      real.connect(tap);tap.connect(ctx.destination);
    }).catch(e=>measurements.error=String(e));
    return real;
  }});
  measurements.tape=()=>{
    const bytes=new Uint8Array(total*4);
    let at=0;for(const b of buffers){bytes.set(new Uint8Array(b.buffer),at);at+=b.byteLength;}
    const chunks=[];for(let i=0;i<bytes.length;i+=16384)chunks.push(String.fromCharCode(...bytes.subarray(i,i+16384)));
    return {frame0,data:btoa(chunks.join(''))};
  };

}

async function watchMotion(){
  const {World}=await import('@osage/sdk'),{FootstepCadence}=await import('/route/prediction.js');
  const cadence=FootstepCadence.prototype.advance,apply=World.prototype.apply,p=shoeProbe;
  FootstepCadence.prototype.advance=function(before,after,walking){
    const id=cadence.call(this,before,after,walking);
    if(id)p.events.push({origin:'main',id,atUnixMs:performance.timeOrigin+performance.now(),pose:{x:after.x,y:after.y,z:after.z,support:after.support,grounded:after.grounded},material:this.material,speed:this.speed});
    return id;
  };
  let last;
  World.prototype.apply=function(packet){
    const result=apply.call(this,packet),pos=window.scopeProbe?.pose;
    if(pos&&(!last||pos.applied!==last.applied)){
      if(last)p.distance+=Math.hypot(pos.x-last.x,pos.z-last.z);
      p.motion.push({now:performance.timeOrigin+performance.now(),distance:p.distance,...pos});
      last=pos;
    }
    return result;
  };
  document.querySelector('#footstep-audio').addEventListener('click',e=>p.trustedClick=e.isTrusted,true);
}

const materials=process.argv[7]==='--materials' ? await (await import('./footstep-materials.mjs')).materialTrial(process.argv[8],process.argv[9],out) : undefined;
const sender=workerStrikes(materials?.breakpoint);
const tab=await openTab(debug,sender.event),{call,evaluate,waitFor}=tab;
const report={mode,runs:[]};
async function mark(label){await evaluate('shoeProbe.mark('+JSON.stringify(label)+')');}
async function walkThrough(metres){
  await evaluate("document.querySelector('#walk').focus()");
  const key={key:'w',code:'KeyW',windowsVirtualKeyCode:87};
  await call('Input.dispatchKeyEvent',{type:'keyDown',...key});
  try{
    await evaluate(`new Promise((ok,fail)=>{const until=performance.now()+16000;const id=setInterval(()=>{
      if(shoeProbe.distance>=${metres}){clearInterval(id);ok(true);}
      else if(performance.now()>until){clearInterval(id);fail(Error('walk stalled at '+shoeProbe.distance));}
    },10);})`);
  }finally{await call('Input.dispatchKeyEvent',{type:'keyUp',...key});}
  await sleep(430);
}
function wave(raw,rate){
  const h=Buffer.alloc(44);h.write('RIFF');h.writeUInt32LE(36+raw.length,4);h.write('WAVEfmt ',8);h.writeUInt32LE(16,16);
  h.writeUInt16LE(3,20);h.writeUInt16LE(1,22);h.writeUInt32LE(rate,24);h.writeUInt32LE(4*rate,28);
  h.writeUInt16LE(4,32);h.writeUInt16LE(32,34);h.write('data',36);h.writeUInt32LE(raw.length,40);return Buffer.concat([h,raw]);
}
async function analyse(label){
  const data=await evaluate('({...shoeProbe, session:scopeProbe.sessions, actor:scopeProbe.actor, worker:scopeProbe.worker})');
  const direct=sender.take();
  if(direct.length){data.events=direct;data.workerToWorklet=true;}
  const tape=await evaluate('shoeProbe.tape()');
  const raw=Buffer.from(tape.data,'base64'),rate=data.rate;
  assert.equal(raw.length%4,0);
  const wav=wave(raw,rate);await writeFile(join(out,label+'.wav'),wav);
  const save=async()=>writeFile(join(out,label+'.json'),JSON.stringify(data,null,2)+'\n');
  await save();assert.equal(rate,48000);assert(data.trustedClick && data.destination && data.ready);
  assert(!data.gap&&!data.overflow&&!data.stereoDifference);
  // Detect impulses in the independent complete tape before consulting the engine telemetry.
  const onsets=materials?materials.materialOnsets(raw,tape.frame0):[];
  let last=-Infinity;
  if(!materials)for(let i=0;i<raw.length/4;i++){
    const amplitude=Math.abs(raw.readFloatLE(4*i));assert(Number.isFinite(amplitude)&&amplitude<=1.001);
    if(amplitude<=1e-6)continue;
    if(i-last>rate*.10)onsets.push({frame:tape.frame0+i,peak:0,end:tape.frame0+i});
    const edge=onsets.at(-1);edge.peak=Math.max(amplitude,edge.peak);edge.end=tape.frame0+i;last=i;
  }
  data.onsets=onsets;data.firstFrame=tape.frame0;data.frames=raw.length/4;data.wav_sha256=createHash('sha256').update(wav).digest('hex');
  await save();
  const commands=data.commands.filter(m=>m.type==='strike');
  assert.equal(data.events.length,data.renders.length,'movement/voice count');
  assert.equal(onsets.length,data.renders.length,'independent PCM/voice count');
  if(mode==='worker')assert(data.workerToWorklet,'no physical crossing observed on the direct worker port');
  assert.equal(commands.length,data.workerToWorklet?0:data.events.length);
  const seen=new Set();let previousGeneration,expectedId=0;
  for(let i=0;i<onsets.length;i++){
    const c=commands[i],e=data.events[i],r=data.renders[i],o=onsets[i];
    if(r.generation!==previousGeneration)expectedId=0;
    previousGeneration=r.generation;
    assert.equal(e.origin,mode);assert.equal(e.id,r.id);
    if(c)assert.deepEqual([r.id,r.generation],[c.id,c.generation]);
    if(data.workerToWorklet){
      assert.equal(r.source,'worker');assert.equal(r.workerGeneration,e.generation);assert.equal(r.atUnixMs,e.atUnixMs);
    }
    const key=r.generation+'/'+r.id;assert(!seen.has(key));seen.add(key);
    assert.equal(e.id,++expectedId);assert(o.peak>.001);
    assert(Math.abs(o.frame-r.firstNonzeroFrame)<=5,'PCM envelope does not agree with the applied strike');
    o.id=e.id;o.generation=r.generation;o.sdkMetresAtDelivery=(c??r).sdkMetres;
    timing(e,r,c,o,data.timeOrigin,rate);
  }
  data.timing={eventToPcmMs:distribution(onsets.map(o=>o.eventToPcmMs)),
    eventToSoftwareOutputMs:distribution(onsets.map(o=>o.eventToSoftwareOutputMs).filter(Number.isFinite)),
    decodedPeak:distribution(onsets.map(o=>o.peak))};
  const m=data.marks;
  const intervals=[];
  for(let i=1;i<onsets.length;i++){
    const prior=onsets[i-1],current=onsets[i],ms=1000*(current.frame-prior.frame)/rate;
    const crossesRest=prior.frame<m.halt.graphTime*rate&&current.frame>=m.resume.graphTime*rate;
    if(crossesRest)continue;
    const priorEvent=data.events[i-1],currentEvent=data.events[i];
    const eventMs=currentEvent.atUnixMs-priorEvent.atUnixMs;
    const errorMs=ms-eventMs;
    const distance=currentEvent.pose&&priorEvent.pose
      ? Math.hypot(currentEvent.pose.x-priorEvent.pose.x,currentEvent.pose.z-priorEvent.pose.z)
      : currentEvent.previousPublishedPose?.metres-priorEvent.previousPublishedPose?.metres;
    const simulationMs=Number.isFinite(distance)&&distance>0?1000*distance/currentEvent.speed:undefined;
    // Compare the rendered PCM cadence with the actual movement events. This
    // tolerates slow browser frames while still detecting delayed/bunched audio.
    assert(Math.abs(errorMs)<=35,`PCM interval diverges from movement event interval by ${errorMs} ms`);
    intervals.push({ms,eventMs,errorMs,simulationMs,realMinusSimulationMs:Number.isFinite(simulationMs)?eventMs-simulationMs:undefined});
  }
  data.timing.strikeIntervalMs=distribution(intervals.map(x=>x.ms));
  data.timing.strikeIntervalErrorMs=distribution(intervals.map(x=>x.errorMs));
  data.timing.movementEventIntervalMs=distribution(intervals.map(x=>x.eventMs));
  data.timing.simulatedTravelIntervalMs=distribution(intervals.map(x=>x.simulationMs).filter(Number.isFinite));
  data.timing.realMinusSimulationIntervalMs=distribution(intervals.map(x=>x.realMinusSimulationMs).filter(Number.isFinite));
  data.timing.checkedIntervals=intervals.length;
  const between=(name,end)=>onsets.filter(o=>o.frame>=m[name].graphTime*rate && o.frame<m[end].graphTime*rate);
  assert.equal(between('silent','walk').length,0);
  assert.equal(between('halt','resume').length,0);
  assert.equal(m.halt.pose.x,m.resume.pose.x);assert.equal(m.halt.pose.z,m.resume.pose.z);
  for(let i=Math.ceil(m.halt.graphTime*rate-tape.frame0);i<Math.floor(m.resume.graphTime*rate-tape.frame0);i++) {
    assert(Math.abs(raw.readFloatLE(4*i))<=1e-6,'non-silent PCM at rest');
  }
  if(label==='fresh'){
    assert.equal(between('walk','halt').length,10);
    assert(m.halt.sdkMetres>=7.5&&m.halt.sdkMetres<8.25);
    assert(m.end.sdkMetres>=9.75&&m.end.sdkMetres<11.25);
    assert.equal(onsets.length,Math.floor(m.end.sdkMetres/.75),'settled SDK distance and voice stride count');
  } else if(label==='rejoined'){
    assert.equal(between('walk','halt').length,0);
    assert(m.halt.sdkMetres>.10 && m.halt.sdkMetres<.72);
    assert.equal(between('resume','end').length,1);
    assert(m.end.sdkMetres>.76 && m.end.sdkMetres<1.49);
  }
  const {motion,...summary}=data;
  report.runs.push(summary);await save();
  if(materials)await materials.validate(data,raw);
}
try{
  await call('Page.enable');
  if(mode==='worker')await sender.start(tab);
  await call('Page.addScriptToEvaluateOnNewDocument',{source:'('+recorder.toString()+')()'});
  const reconnect=process.argv[7]==='--reconnect';
  const stall=process.argv[7]==='--stall';
  for(const label of (materials?['materials']:reconnect?['reconnect']:stall?['stall']:['fresh','rejoined'])){
    await enter(tab,token,mode==='worker',site,gateway,undefined,watchMotion);
    await waitFor("document.querySelector('#status').textContent==='Façade et quartier chargés.'");
    if(materials)await materials.approach(tab);
    assert.equal(await evaluate("document.querySelector('#footstep-audio').getAttribute('aria-pressed')"),'false');
    await waitFor("!document.querySelector('#footstep-audio').disabled");
    await evaluate("document.querySelector('#footstep-audio').scrollIntoView({block:'center'});true");
    await click(tab,'#footstep-audio');await waitFor("shoeProbe.ready && document.querySelector('#footstep-audio').getAttribute('aria-pressed')==='true'");
    await evaluate('shoeProbe.timeOrigin=performance.timeOrigin');
    if(materials){await materials.cross(tab,mark,analyse);break;}
    if(stall){
      await (await import('./footstep-stall.mjs')).checkStall({tab,mark,analyse,out});
      break;
    }
    if(reconnect){
      await (await import('./footstep-rejoin.mjs')).checkRejoin({tab,gateway,mark,walkThrough,analyse,mode,out});
      break;
    }
    await mark('silent');await sleep(400);await mark('walk');
    await walkThrough(label==='fresh'?7.53:.15);await mark('halt');await sleep(1050);await mark('resume');
    await walkThrough(label==='fresh'?9.80:.80);await mark('end');await sleep(200);await analyse(label);
    if(label==='fresh'){await call('Page.navigate',{url:'about:blank'});await waitFor("location.href==='about:blank'");}
  }
  if(!reconnect && !stall && !materials){
    assert.notDeepEqual(report.runs[0].session,report.runs[1].session);
    assert.notEqual(report.runs[0].actor,report.runs[1].actor);
  }
  await writeFile(join(out,'probe.json'),JSON.stringify(report,null,2)+'\n');
}finally{await tab.close();}
