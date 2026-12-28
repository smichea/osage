// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Recheck a silent Chromium visit without modifying the original evidence.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {materialOnsets,materialTrial} from './footstep-materials.mjs';
import {distribution,timing} from './footstep-timing.mjs';

const [folder,build,manifest,mode]=process.argv.slice(2);
const sha=data=>createHash('sha256').update(data).digest('hex');
const read=name=>readFile(join(folder,name));
const [raw,steps,wav,observed]=await Promise.all(
  ['receipt.json','material-steps.json','materials.wav','materials.json'].map(read));
const receipt=JSON.parse(raw),recorded=JSON.parse(steps),worker=mode==='worker';
assert(['main','worker'].includes(mode) && receipt.mode===mode && !receipt.stall && !receipt.reconnect);
assert.equal(receipt.manifest_sha256,sha(await readFile(manifest)));
assert.equal(sha(steps),receipt.material_steps_sha256);
assert.equal(receipt.runs.length,1);
const [data]=receipt.runs;
const {motion,...summary}=JSON.parse(observed);
assert.deepEqual(summary,data);
assert(data.trustedClick && data.destination && data.ready && !data.gap && !data.overflow && !data.stereoDifference);
assert.equal(Boolean(data.workerToWorklet),worker);
assert.equal(data.rate,48000);
assert.equal(data.wav_sha256,sha(wav));
assert.equal(wav.toString('ascii',0,4),'RIFF');
assert.equal(wav.toString('ascii',8,16),'WAVEfmt ');
assert.equal(wav.toString('ascii',36,40),'data');
assert.equal(wav.readUInt32LE(4),wav.length-8);
assert.equal(wav.readUInt32LE(40),wav.length-44);
assert.equal(wav.readUInt32LE(16),16);
assert.equal(wav.readUInt16LE(20),3);
assert.equal(wav.readUInt16LE(22),1);
assert.equal(wav.readUInt32LE(24),data.rate);
assert.equal(wav.readUInt32LE(28),4*data.rate);
assert.equal(wav.readUInt16LE(32),4);
assert.equal(wav.readUInt16LE(34),32);
const pcm=wav.subarray(44);
assert.equal(pcm.length,data.frames*4);
assert(Number.isSafeInteger(data.firstFrame) && data.firstFrame>=0);

const attacks=materialOnsets(pcm,data.firstFrame);
assert(attacks.length>0,'empty recorded tape');
assert.equal(attacks.length,data.renders.length,'independent PCM/voice count');
assert.equal(attacks.length,data.events.length,'independent PCM/stride count');
const {silent,walk,halt,resume,end}=data.marks;
assert(silent.graphTime<walk.graphTime && walk.graphTime<halt.graphTime &&
  halt.graphTime<resume.graphTime && resume.graphTime<end.graphTime);
assert.equal(halt.pose.x,resume.pose.x);
assert.equal(halt.pose.z,resume.pose.z);
for(let n=Math.ceil(halt.graphTime*data.rate);n<Math.floor(resume.graphTime*data.rate);n++)
  assert(Math.abs(pcm.readFloatLE((n-data.firstFrame)*4))<=1e-6,'non-silent rest');
const commands=data.commands.filter(row=>row.type==='strike');
assert.equal(commands.length,worker?0:attacks.length);
const delays=[];
for(const [i,onset] of attacks.entries()){
  const event=data.events[i],hit=data.renders[i],command=commands[i];
  assert(onset.frame>=walk.graphTime*data.rate && onset.frame<end.graphTime*data.rate);
  if(i && !(attacks[i-1].frame<halt.graphTime*data.rate && onset.frame>=resume.graphTime*data.rate)){
    const interval=1000*(onset.frame-attacks[i-1].frame)/data.rate;
    assert(Math.abs(interval-(event.atUnixMs-data.events[i-1].atUnixMs))<=35,
      'rendered interval does not match movement at stride '+event.id);
  }
  assert.equal(event.origin,mode);
  assert.equal(event.id,i+1);
  assert.equal(hit.id,event.id);
  assert.equal(hit.source,worker?'worker':'page');
  assert.equal(hit.sampleRate,data.rate);
  assert.equal(hit.atUnixMs,(command??event).atUnixMs);
  if(worker) assert.equal(hit.workerGeneration,event.generation);
  else {
    assert.equal(command.id,event.id);
    assert.equal(command.generation,hit.generation);
    assert.equal(command.material,event.material);
    assert.equal(command.speed,Math.fround(event.speed));
  }
  assert(Math.abs(onset.frame-hit.firstNonzeroFrame)<=5 && onset.peak>.001);
  Object.assign(onset,{id:event.id,generation:hit.generation,sdkMetresAtDelivery:(command??hit).sdkMetres});
  timing(event,hit,command,onset,data.timeOrigin,data.rate);
  assert.deepEqual(onset,data.onsets[i]);
  assert(Number.isFinite(onset.eventToSoftwareOutputMs));
  delays.push(onset.eventToSoftwareOutputMs);
}
assert.equal(data.onsets.length,attacks.length);
assert.deepEqual(distribution(delays),data.timing.eventToSoftwareOutputMs);
const out=await mkdtemp(join(tmpdir(),'osage-s6-material-'));
try {
  const trial=await materialTrial(manifest,build,out);
  await trial.validate(data,pcm);
  const recomputed=JSON.parse(await readFile(join(out,'material-steps.json')));
  // The archived absolute path may have moved. Navigation marks come
  // from keyboard commands and cannot be inferred from audio samples.
  assert.deepEqual({...recorded,manifest,marks:[]},recomputed);
  const rows=recomputed.rows;
  const paving=rows.filter(row=>row.expected==='paving').length;
  assert(paving>0 && paving<rows.length);
  console.log(JSON.stringify({receipt:sha(raw),wav:sha(wav),material:sha(steps),mode,
    attacks:rows.length,paving,asphalt:rows.length-paving,frames:data.frames,
    min_opposite_rms:Math.min(...rows.map(row=>row.oppositeRms)),
    software_output_ms:distribution(delays)}));
} finally {
  await rm(out,{recursive:true});
}
