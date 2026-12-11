// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {click} from './s6-browser-controls.mjs';
import {observeDoorAudio} from './live-door-pcm.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const dist=(p,q)=>Math.hypot(...p.map((v,i)=>v-q[i]));
const median=arr=>[...arr].sort((x,y)=>x-y)[Math.floor(arr.length/2)];
function wave(raw,rate){
  // IEEE float stereo with fact frame count and a standard interleaved data chunk.
  const h=Buffer.alloc(56);h.write('RIFF');h.writeUInt32LE(48+raw.length,4);h.write('WAVEfmt ',8);h.writeUInt32LE(16,16);
  h.writeUInt16LE(3,20);h.writeUInt16LE(2,22);h.writeUInt32LE(rate,24);h.writeUInt32LE(8*rate,28);
  h.writeUInt16LE(8,32);h.writeUInt16LE(32,34);h.write('fact',36);h.writeUInt32LE(4,40);h.writeUInt32LE(raw.length/8,44);
  h.write('data',48);h.writeUInt32LE(raw.length,52);return Buffer.concat([h,raw]);
}
async function enable(tab,selector){
  await tab.waitFor(`document.querySelector('${selector}') && !document.querySelector('${selector}').disabled`);
  await tab.evaluate(`document.querySelector('${selector}').scrollIntoView({block:'center'})`);
  await click(tab,selector);
  await tab.waitFor(`document.querySelector('${selector}').getAttribute('aria-pressed')==='true'`);
}
function localPoint(world,room){
  const dx=world[0]-room.origin_m[0], dz=world[2]-room.origin_m[2], a=room.yaw_deg*Math.PI/180;
  return [Math.cos(a)*dx-Math.sin(a)*dz,world[1]-room.origin_m[1],Math.sin(a)*dx+Math.cos(a)*dz];
}
function checkedDry(api,track,bytes){
  assert(track.events.length>=4,'too few actual local physical strides');
  assert.equal(track.commands.length,track.events.length);
  const block=api.sound_block(),scheduled=new Map();
  const checks=track.events.map((e,i)=>{
    const cmd=track.commands[i],offset=e.frame-track.firstFrame;
    assert.equal(cmd.id,e.id);assert.equal(cmd.material,e.material);
    assert(offset>=0 && offset+16384<=track.frames && offset%block===0);
    assert(!scheduled.has(offset));scheduled.set(offset,{id:e.id,speed:cmd.speed,material:e.material});
    return {id:e.id,frame:e.frame,material:e.material,speed:cmd.speed,framesPerChannel:16384,maxError:0};
  });
  // Nearby strikes can share the tail of a 341 ms observation window. Replay
  // the entire sequence on one dry voice at its actual frames, including silence.
  api.footsteps_reset();
  for(let offset=0;offset<track.frames;offset+=block){
    const event=scheduled.get(offset);
    if(event)assert.equal(api.footsteps_strike_material(event.id,event.speed,event.material==='paving'?1:0),1);
    const ptr=api.footsteps_render(),ref=new Float32Array(api.memory.buffer,ptr,block);
    let peak=0;
    for(let j=0;j<block;j++){
      const at=8*(offset+j);
      if(bytes.readFloatLE(at)!==ref[j] || bytes.readFloatLE(at+4)!==ref[j])
        throw Error('local PCM differs from dry timeline at frame '+(track.firstFrame+offset+j));
      peak=Math.max(peak,Math.abs(ref[j]));
    }
    if(event)assert(peak>.001,'silent dry onset for stride '+event.id);
  }
  return checks;
}
function attack(api,e,energy){
  api.remote_reset();assert.equal(api.remote_path(...energy,...e.relative),1);
  const block=api.sound_block();
  for(let i=0;i<400;i++)api.remote_render();
  assert.equal(api.remote_strike(e.id,e.speed),1);
  const pcm=new Float32Array(2*16384);
  for(let i=0;i<pcm.length;i+=2*block){
    const ptr=api.remote_render();pcm.set(new Float32Array(api.memory.buffer,ptr,2*block),i);
  }
  return pcm;
}
function remoteChecks(api,phase,track,pcm){
  const direct=[1,1,1];
  const checks=[];
  for(const e of phase.events){
    const expected=attack(api,e,e.energy),control=attack(api,e,direct);
    const offset=e.frame-track.firstFrame;assert(offset>=0 && offset+expected.length/2<=track.frames);
    let sum=0,dry=0,err=0,peak=0,first=null;
    for(let j=0;j<expected.length;j++){
      const sample=pcm.readFloatLE(8*offset+4*j);assert(Number.isFinite(sample));
      peak=Math.max(peak,Math.abs(sample));sum+=sample*sample;dry+=control[j]**2;err+=(expected[j]-sample)**2;
      if(first===null&&Math.abs(sample)>1e-6)first=e.frame+Math.floor(j/2);
    }
    assert(peak>.0001 && peak<1 && first!==null,'remote impulse missing or clipped');
    const residual=Math.sqrt(err/sum),levelAgainstDirectDb=10*Math.log10(sum/dry);
    checks.push({id:e.id,frame:e.frame,firstSignalFrame:first,framesPerChannel:expected.length/2,
      levelAgainstDirectDb,expectedWaveformRelativeRmsError:residual,peak});
  }
  return checks;
}

export function liveDoorAudio(geometry,built,out,digest){
  const phases=[],delivered=new Map(),wasmPath=join(built,'target/wasm32-unknown-unknown/release/osage_sound_web.wasm');
  const marker=(tab,label)=>tab.evaluate("(()=>{doorAudioTape.tracks.local.mark("+JSON.stringify(label)+");return doorAudioTape.tracks.remote.mark("+JSON.stringify(label)+");})()");
  const pose=tab=>tab.evaluate('({ear_m:[...scopeProbe.camera.eye],yaw_rad:scopeProbe.camera.yaw,aim_xyzw:[...scopeProbe.camera.aim],feet_m:[scopeProbe.pose.x,scopeProbe.pose.y,scopeProbe.pose.z],state:doorRead.states.at(-1),actor:scopeProbe.actor,session:scopeProbe.sessions[0],principal:scopeProbe.identity})');
  return {
    event(method,p){
      if(method!=='Network.responseReceived')return;
      const url=new URL(p.response.url),path=url.pathname;
      if(path.startsWith('/sound/')||['/route/client.js','/route/courtyard-audio.js','/route/prediction.js'].includes(path)){
        delivered.set(path,{requestId:p.requestId,status:p.response.status});
      }
    },
    async install(tab){await tab.call('Page.enable');await tab.call('Network.enable',{maxTotalBufferSize:32000000,maxResourceBufferSize:3000000});await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:'('+observeDoorAudio.toString()+')()'});},
    async activate(tab,walk){
      await enable(tab,'#footstep-audio');await enable(tab,'#courtyard-audio');
      await tab.waitFor('doorAudioTape.tracks.local?.frames>0 && doorAudioTape.tracks.remote?.frames>0');
      await tab.evaluate("document.querySelector('#walk').focus()");
      await walk.go([geometry.listener_m[0],geometry.listener_m[2]]);
      await walk.aim([geometry.hinge_m[0]+(geometry.panel_corners_m.closed[1][0]-geometry.hinge_m[0])*.5,
                      geometry.hinge_m[2]+(geometry.panel_corners_m.closed[1][2]-geometry.hinge_m[2])*.5]);
    },
    async phase(tab,name,revision){
      // Let arrivals and the preceding sole decay after the previous position or door change.
      await sleep(750);
      const start=await pose(tab),startFrame=await marker(tab,name+'Start');
      assert.equal(start.state.revision,String(revision));
      const local=localPoint(start.ear_m,geometry.rooms[0]),src=localPoint(geometry.source_m,geometry.rooms[0]);
      assert(Math.abs(local[0])<1.001&&Math.abs(local[2])<1.5,'walk stopped outside the two measured cells '+JSON.stringify(local));
      assert.equal(Math.sign(local[2])===Math.sign(src[2]),name==='same-side');
      await tab.waitFor(`doorAudioTape.tracks.remote.events.filter(e=>e.frame>=${startFrame} && String(e.revision)==='${revision}').length>=5`);
      await sleep(400);const endFrame=await marker(tab,name+'End'),end=await pose(tab);
      assert(dist(start.ear_m,end.ear_m)<.01 && dist(start.feet_m,end.feet_m)<.01);
      const events=await tab.evaluate(`doorAudioTape.tracks.remote.events.filter(e=>e.frame>=${startFrame} && e.frame+16384<=${endFrame})`);
      assert(events.length>=4);
      const expected=(name==='closed'||name==='reclosed')?geometry.material.transmission:[1,1,1];
      for(const e of events){
        assert.equal(String(e.revision),String(revision));assert(dist(e.energy,expected)<.0001);
        const delta=geometry.source_m.map((v,i)=>v-start.ear_m[i]);
        // Invert the actual rendered camera quaternion, including pitch.
        const [qx,qy,qz,qw]=start.aim_xyzw.map((v,i)=>i===3?v:-v);
        const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
        const q=[qx,qy,qz],v=cross(q,delta),w=cross(q,v);
        const head=delta.map((value,i)=>value+2*(qw*v[i]+w[i]));
        assert(dist(e.relative,head)<.035,'head-relative vector mismatches independently observed camera');
      }
      phases.push({name,revision,...start,listener_local_m:local,startFrame,endFrame,events});
      await writeFile(join(out,'live-progress.json'),JSON.stringify(phases,null,2)+'\n');
    },
    async crossToSource(tab,walk){
      await tab.evaluate("document.querySelector('#walk').focus()");
      // Reach the street-side room while the panel is open.
      const t=.82,goal=geometry.hinge_m.map((_v,i)=>geometry.rooms[0].origin_m[i]+t*(geometry.source_m[i]-geometry.rooms[0].origin_m[i]));
      await walk.go([goal[0],goal[2]]);
    },
    async finish(tab,revision){
      await this.phase(tab,'same-side',revision);await sleep(150);
      const tracks=await tab.evaluate('doorAudioTape.tracks');
      const raws={};
      for(const key of ['remote','local']){
        const t=tracks[key];assert(t.destination&&!t.gap&&!t.overflow&&!t.error);assert.equal(t.rate,48000);
        const raw=Buffer.from(await tab.evaluate("doorAudioTape.tracks."+key+".bytes()"),'base64');
        // The live callback can append another contiguous chunk between the two reads.
        assert(raw.length>=8*t.frames);raws[key]=raw.subarray(0,8*t.frames);
        const wav=wave(raws[key],t.rate);await writeFile(join(out,'live-'+key+'.wav'),wav);t.wav_sha256=sha(wav);
      }
      const sources={};
      for(const [path,{requestId,status}] of delivered){
        assert.equal(status,200);
        const body=await tab.call('Network.getResponseBody',{requestId});
        sources[path]=sha(Buffer.from(body.body,body.base64Encoded?'base64':'utf8'));
      }
      const browserSourcePaths=Object.keys(sources);
      const served=(await readFile(join(out,'live-served.ndjson'),'utf8')).trim().split('\n').map(row=>JSON.parse(row));
      for(const r of served.filter(r=>r.path.startsWith('/sound/'))){
        if(sources[r.path])assert.equal(sources[r.path],r.sha256);
        sources[r.path]=r.sha256;
      }
      const wasm=await readFile(wasmPath);
      assert.equal(sources['/sound/osage_sound_web.wasm'],sha(wasm));
      for(const path of ['/route/courtyard-audio.js','/sound/footsteps-worklet.js','/sound/remote-footsteps-worklet.js'])assert(sources[path]);
      const data={sources,browserSourcePaths,manifest_sha256:digest,source_m:geometry.source_m,wasmPath,wasm_sha256:sha(wasm),tracks,phases};
      const save=()=>writeFile(join(out,'live-audio.json'),JSON.stringify(data,null,2)+'\n');
      await save();
      const api=(await WebAssembly.instantiate(wasm,{})).instance.exports;
      data.localChecks=checkedDry(api,tracks.local,raws.local);
      for(const phase of phases){
        const local=tracks.local,lo=local.markers[phase.name+'Start']-local.firstFrame,hi=local.markers[phase.name+'End']-local.firstFrame;
        assert(lo>=0 && hi<=local.frames && lo<hi);
        for(let k=2*lo;k<2*hi;k++)assert.equal(raws.local.readFloatLE(4*k),0,'local worklet emitted sound while resident stood still');
        phase.silentLocalFrames=hi-lo;
        phase.checks=remoteChecks(api,phase,tracks.remote,raws.remote);
        phase.medianDbAgainstDirect=median(phase.checks.map(c=>c.levelAgainstDirectDb));
      }
      await save();
      for(const p of phases){
        assert(p.checks.every(c=>c.expectedWaveformRelativeRmsError<.01),'remote reference mismatch in '+p.name);
        assert(['closed','reclosed'].includes(p.name)?p.medianDbAgainstDirect<-5:Math.abs(p.medianDbAgainstDirect)<.1,'measured remote level in '+p.name);
      }
    }
  };
}


// Isolate the response to a recorded step at the material's three declared
// frequencies. A matched counterfactual uses the same stride ID, speed, range
// and stereo pan; comparing consecutive numbered strikes would change the cue.
function spectralPower(frames,read,hz,rate){
  let sum=0;
  for(let channel=0;channel<2;channel++){
    let real=0,imag=0;
    for(let i=0;i<frames;i++){
      const sample=read(i,channel),angle=2*Math.PI*hz*i/rate;
      real+=sample*Math.cos(angle);imag+=sample*Math.sin(angle);
    }
    sum+=real**2+imag**2;
  }
  return sum;
}
async function spectrum(out,override){
  const data=JSON.parse(await readFile(join(out,'live-audio.json'))),track=data.tracks.remote;
  const wav=await readFile(join(out,'live-remote.wav')),wasm=await readFile(override??data.wasmPath);
  assert.equal(sha(wav),track.wav_sha256);assert.equal(sha(wasm),data.wasm_sha256);
  assert.equal(wav.toString('ascii',48,52),'data');assert.equal(wav.readUInt32LE(52),track.frames*8);
  const pcm=wav.subarray(56),api=(await WebAssembly.instantiate(wasm,{})).instance.exports;
  const localWav=await readFile(join(out,'live-local.wav')),local=data.tracks.local;
  assert.equal(sha(localWav),local.wav_sha256);assert.equal(localWav.readUInt32LE(52),local.frames*8);
  const localChecks=checkedDry(api,local,localWav.subarray(56));
  const evidence={waveform:track.wav_sha256,wasm:data.wasm_sha256,manifest:data.manifest_sha256,
    dryWaveform:local.wav_sha256,dryFramesPerChannel:local.frames,localChecks,phases:[]};
  for(const phase of data.phases){
    const rows=[];
    for(const event of phase.events){
      const direct=attack(api,event,[1,1,1]),n=direct.length/2,offset=event.frame-track.firstFrame;
      const bands=[250,1000,4000].map((hz,i)=>{
        const seen=spectralPower(n,(j,ch)=>pcm.readFloatLE(8*(offset+j)+4*ch),hz,track.rate);
        const baseline=spectralPower(n,(j,ch)=>direct[2*j+ch],hz,track.rate);
        assert(baseline>1e-6);
        const measuredDb=10*Math.log10(seen/baseline),targetDb=10*Math.log10(event.energy[i]);
        assert(Math.abs(measuredDb-targetDb)<=3,'material frequency response at '+hz+' Hz');
        return {hz,measuredDb,targetDb};
      });
      rows.push({id:event.id,frame:event.frame,bands});
    }
    evidence.phases.push({name:phase.name,revision:phase.revision,rows,medianDb:[0,1,2].map(i=>median(rows.map(r=>r.bands[i].measuredDb)))});
  }
  await writeFile(join(out,'live-bands.json'),JSON.stringify(evidence,null,2)+'\n');
  console.log(evidence.phases.map(p=>[p.name,...p.medianDb.map(d=>Number(d.toFixed(2)))]));
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await spectrum(...process.argv.slice(2));
