// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {openTab} from './browser-tab.mjs';
import {click,enter} from './s6-browser-controls.mjs';
import {observeDoorAudio} from './live-door-pcm.mjs';

const [debug,debugWalker,site,gateway,manifest,out]=process.argv.slice(2), creds=JSON.parse(process.env.OSAGE_SCOPE_CREDS);
const tabs=[];
function recorder(){
  window.__THREE_DEVTOOLS__=new EventTarget();
  window.addEventListener('error',e=>{(window.nearbyErrors??=[]).push(String(e.error||e.message));});
}
function wave(raw,rate){const h=Buffer.alloc(44);h.write('RIFF');h.writeUInt32LE(36+raw.length,4);h.write('WAVEfmt ',8);h.writeUInt32LE(16,16);h.writeUInt16LE(3,20);h.writeUInt16LE(2,22);h.writeUInt32LE(rate,24);h.writeUInt32LE(8*rate,28);h.writeUInt16LE(8,32);h.writeUInt16LE(32,34);h.write('data',36);h.writeUInt32LE(raw.length,40);return Buffer.concat([h,raw]);}
try {
  const listener=await openTab(debug),walker=await openTab(debugWalker);tabs.push(listener,walker);
  for(const tab of tabs){
    await tab.call('Page.enable');
    await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:'('+recorder.toString()+')()'});
  }
  await enter(listener,creds[1],false,site,gateway,undefined,undefined,'websocket');
  await enter(walker,creds[0],true,site,gateway,undefined,undefined,'websocket');
  for(const tab of tabs)await tab.waitFor("document.querySelector('#status').textContent==='Façade et quartier chargés.'");
  await listener.call('Page.addScriptToEvaluateOnNewDocument',{source:'('+observeDoorAudio.toString()+')()'});
  // The initial document already exists; install the same worklet tap before enabling audio.
  await listener.evaluate('('+observeDoorAudio.toString()+')()');
  await listener.waitFor("document.querySelector('#footstep-audio') && !document.querySelector('#footstep-audio').disabled");
  const walkerStartPose=await walker.evaluate('scopeProbe.pose');
  await listener.call('Page.bringToFront');
  await listener.evaluate("document.querySelector('#footstep-audio').scrollIntoView({block:'center'})");await click(listener,'#footstep-audio');
  await listener.waitFor("document.querySelector('#footstep-audio').getAttribute('aria-pressed')==='true' && doorAudioTape.tracks.remote?.frames>0");
  const initial=await Promise.all(tabs.map(tab=>tab.evaluate(`(()=>({pose:{...scopeProbe.pose},actor:scopeProbe.actor,session:[...scopeProbe.sessions],identity:scopeProbe.identity}))()`)));
  await listener.evaluate("doorAudioTape.tracks.remote.mark('idle')");
  await sleep(1100);
  const key={key:'w',code:'KeyW',windowsVirtualKeyCode:87};
  await walker.evaluate("document.querySelector('#walk').focus()");
  await walker.call('Input.dispatchKeyEvent',{type:'keyDown',...key});
  await listener.call('Page.bringToFront');
  await listener.evaluate("doorAudioTape.tracks.remote.mark('walk')");
  await sleep(1800);
  await walker.call('Input.dispatchKeyEvent',{type:'keyUp',...key});
  // Let the key-up and the last server-side pose notification traverse the
  // separate browser sessions before closing the listener's walk window.
  await sleep(500);
  await listener.evaluate("doorAudioTape.tracks.remote.mark('halt')");
  await sleep(900);
  const result=await listener.evaluate(`(()=>{const t=doorAudioTape.tracks.remote;return {rate:t.rate,firstFrame:t.firstFrame,frames:t.frames,gap:t.gap,error:t.error,events:t.events,markers:t.markers,pcm:t.bytes(),errors:window.nearbyErrors||[],pose:scopeProbe.pose,actor:scopeProbe.actor,session:scopeProbe.sessions,identity:scopeProbe.identity,remoteButton:document.querySelector('#footstep-audio').getAttribute('aria-pressed'),hidden:document.hidden,focus:document.hasFocus()};})()`);
  result.walker=await walker.evaluate(`(()=>({pose:scopeProbe.pose,actor:scopeProbe.actor,session:scopeProbe.sessions,identity:scopeProbe.identity,errors:window.nearbyErrors||[],distance:document.querySelector('#distance')?.textContent,hidden:document.hidden,focus:document.hasFocus()}))()`);
  result.initial={listener:initial[0],walker:initial[1]};
  result.authoritative_travel_m=Math.hypot(result.walker.pose.x-initial[1].pose.x,result.walker.pose.z-initial[1].pose.z);
  result.listener_drift_m=Math.hypot(result.pose.x-initial[0].pose.x,result.pose.z-initial[0].pose.z);
  result.walker.startPose=walkerStartPose;
  result.walker.displacement=Math.hypot(result.walker.pose.x-walkerStartPose.x,result.walker.pose.z-walkerStartPose.z);
  const raw=Buffer.from(result.pcm,'base64');delete result.pcm;
  const wav=wave(raw,result.rate);await writeFile(join(out,'nearby-remote.wav'),wav);
  const amplitude=[];for(let i=0;i<raw.length/8;i++){const a=Math.max(Math.abs(raw.readFloatLE(i*8)),Math.abs(raw.readFloatLE(i*8+4)));if(a>1e-6)amplitude.push(i);}
  const attacks=[];for(const i of amplitude)if(!attacks.length||i-attacks.at(-1).end>4800)attacks.push({start:i,end:i,peak:0});else attacks.at(-1).end=i;
  for(const a of attacks)for(let i=a.start;i<=a.end;i++)a.peak=Math.max(a.peak,Math.abs(raw.readFloatLE(i*8)),Math.abs(raw.readFloatLE(i*8+4)));
  result.attacks=attacks;result.remote_strikes=result.events.length;result.wavFrames=raw.length/8;
  result.wav_sha256=createHash('sha256').update(wav).digest('hex');
  await writeFile(join(out,'nearby-audio.json'),JSON.stringify(result,null,2)+'\n');
  assert.equal(result.rate,48000);assert(!result.error);assert.equal(result.errors.length,0);
  assert(!result.gap && result.frames===result.wavFrames,'discontinuous remote PCM capture');
  assert(attacks.length>0,'no remote PCM attack captured; diagnostic saved');assert(result.events.length>0,'no remote worklet strike event; diagnostic saved');
  assert.equal(result.hidden,false,'listener document was suspended');assert.equal(result.focus,true,'listener was not focused');
  assert.equal(result.walker.hidden,false,'walker document was backgrounded');assert.equal(result.walker.focus,true,'walker was not focused');
  assert.equal(result.actor,result.initial.listener.actor,'listener actor changed during the trial');
  assert.equal(result.walker.actor,result.initial.walker.actor,'walker actor changed during the trial');
  assert.equal(result.identity,result.initial.listener.identity,'listener role changed during the trial');
  assert.equal(result.walker.identity,result.initial.walker.identity,'walker role changed during the trial');
  assert.notEqual(result.actor,result.walker.actor,'listener and walker shared an actor');
  assert.notEqual(result.session[0],result.walker.session[0],'listener and walker shared a session');
  assert.notEqual(result.identity,result.walker.identity,'listener and walker shared a role');
  assert(result.authoritative_travel_m>.75,'writer authoritative poses did not travel one received stride');
  assert(result.listener_drift_m<.05,`listener moved ${result.listener_drift_m} m`);
  assert(result.events.every(e=>e.frame>=result.markers.walk && e.frame<result.markers.halt),'remote strike outside walker motion window');
  assert.equal(attacks.length,result.events.length,'PCM attacks do not match remote worklet receipts');
  const captureOffset=attacks[0].start-result.events[0].frame;
  for(let i=0;i<attacks.length;i++) {
    // Worklet receipts and the silent PCM tap can have different fixed graph
    // latency. Their per-run offset is arbitrary, but strike spacing must agree.
    assert(Math.abs(attacks[i].start-result.events[i].frame-captureOffset)<480,'PCM onset spacing does not match remote strikes');
    assert(attacks[i].peak>.001);
  }
  for(let i=result.markers.idle-result.firstFrame;i<result.markers.walk-result.firstFrame;i++)
    assert(Math.max(Math.abs(raw.readFloatLE(i*8)),Math.abs(raw.readFloatLE(i*8+4)))<=1e-6,'remote PCM during stationary listening');
  for(let i=result.markers.halt-result.firstFrame+18000;i<result.wavFrames;i++)
    assert(Math.max(Math.abs(raw.readFloatLE(i*8)),Math.abs(raw.readFloatLE(i*8+4)))<=1e-6,'remote PCM failed to return to silence after halt');
} finally {for(const t of tabs.reverse())await t.close();}
