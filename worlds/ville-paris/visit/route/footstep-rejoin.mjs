// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

function disconnect(gateway) {
  const peer=new URL(gateway);
  assert.equal(peer.protocol,'ws:');
  assert.equal(peer.hostname,'127.0.0.1');
  const filter=['state','established','dst',peer.hostname,'dport','=',peer.port];
  const sockets=(option,extra=[])=>execFileSync('ss',[option,...filter,...extra],{encoding:'utf8'}).trim();
  const rows=sockets('-Htn').split('\n');
  assert.equal(rows.length,1,'expected only the admitted socket on this gateway');
  const [local,remote]=rows[0].split(/\s+/).slice(-2);
  assert.match(local,/^127\.0\.0\.1:\d+$/);
  assert.equal(remote,peer.host);
  const source=['sport','=',local.split(':')[1]];
  const destroyed=sockets('-HtnK',source).split(/\s+/).slice(-2);
  assert.deepEqual(destroyed,[local,remote],'kernel did not destroy the intended socket');
  assert.equal(sockets('-Htn',source),'','original TCP tuple still exists');
  return {local,remote};
}

async function watchTransportMotion() {
  const {WalkPrediction}=await import('/route/prediction.js');
  const rows=shoeProbe.localWalk=[], totals=new Map();
  const timestamp=()=>performance.timeOrigin+performance.now();
  const step=WalkPrediction.prototype.step;
  WalkPrediction.prototype.step=function(input) {
    const from=this.position, result=step.call(this,input),to=this.position;
    if ((input.forward||input.right)&&to.grounded) {
      const actor=String(this.entity),length=Math.hypot(to.x-from.x,to.z-from.z);
      const total=(totals.get(actor)??0)+length;
      totals.set(actor,total);
      if(length) rows.push({actor,total,time:timestamp()});
    }
    return result;
  };
  const seen=new WeakSet(),original=Worker.prototype.postMessage;
  Worker.prototype.postMessage=function(message,...args) {
    if (!seen.has(this)) {
      seen.add(this);
      this.addEventListener('message',({data})=>{
        if(data?.type==='pose'){
          const {actor,travelled}=data.data;
          rows.push({actor:String(actor),total:travelled,time:timestamp()});
        }
      });
    }
    return original.call(this,message,...args);
  };
}

export async function checkRejoin({tab,gateway,mark,walkThrough,analyse,mode,out}) {
  const {evaluate,waitFor}=tab;
  await evaluate('('+watchTransportMotion.toString()+')()');
  const snapshot=()=>evaluate('({actor:scopeProbe.actor,identity:scopeProbe.identity,sessions:[...scopeProbe.sessions],pose:{...scopeProbe.pose},sdkMetres:shoeProbe.distance,contexts:shoeProbe.contexts,timeOrigin:performance.timeOrigin,audio:document.querySelector("#footstep-audio").getAttribute("aria-pressed")})');
  const range=(a,b)=>Math.hypot(b.pose.x-a.pose.x,b.pose.z-a.pose.z);
  const initial=await snapshot();
  await mark('silent');await sleep(400);await mark('walk');
  await walkThrough(initial.sdkMetres+.29);
  const before=await snapshot();
  const oldDistance=range(initial,before);
  assert(oldDistance>.25 && oldDistance<.74,'first actor did not stop short of a stride: '+oldDistance);
  assert.equal(await evaluate("shoeProbe.renders.length"),0);
  const destroyed=disconnect(gateway);
  await waitFor('scopeProbe.sessions.length===2 && scopeProbe.actor!=='+JSON.stringify(before.actor));
  await sleep(450);
  const rejoined=await snapshot();
  assert.equal(rejoined.identity,initial.identity);
  assert.equal(rejoined.timeOrigin,initial.timeOrigin);
  assert.equal(rejoined.contexts,1);
  assert.equal(rejoined.audio,'true');
  assert.equal(rejoined.sessions[0],initial.sessions[0]);
  assert.notEqual(rejoined.sessions[1],initial.sessions[0]);
  await walkThrough(rejoined.sdkMetres+Math.max(.27,.80-oldDistance));
  const partial=await snapshot();
  const newPartial=range(rejoined,partial);
  assert(newPartial>.23 && newPartial<.74 && oldDistance+newPartial>.75,
    'the two separate partial strides must exceed one stride only if pooled: '+[oldDistance,newPartial]);
  await mark('halt');await sleep(700);await mark('resume');
  await walkThrough(rejoined.sdkMetres+.87);
  const final=await snapshot();
  assert(range(rejoined,final)>.75 && range(rejoined,final)<1.45);
  assert.equal(final.contexts,initial.contexts);
  await mark('end');await sleep(250);await analyse('reconnect');
  const raw=JSON.parse(await readFile(join(out,'reconnect.json'),'utf8'));
  assert.equal(raw.onsets.length,1);
  const onset=raw.onsets[0];
  assert(onset.frame>raw.marks.resume.graphTime*raw.rate && onset.frame<raw.marks.end.graphTime*raw.rate,
    'first nonzero PCM must follow the second partial stride and the resuming movement');
  const fresh=raw.localWalk.filter(row=>row.actor===rejoined.actor),event=raw.events[0];
  let threshold;
  if(mode==='main'){
    // Normal forward simulation and replay have distinct entry points in WalkPrediction.
    const at=fresh.filter(row=>row.time<=event.atUnixMs).at(-1);
    assert(at && at.total>=.75-1e-6 && at.total<.775,'main stride was not on the first physical threshold');
    threshold={crossingMetres:at.total};
  } else {
    // Capture the cumulative position actually sent BEFORE the direct audio message
    // inside the worker. The page receives those poses on its ordered worker channel.
    const before=event.previousPublishedPose;
    assert.equal(before?.actor,rejoined.actor,'worker strike must follow a pose of the new actor');
    const i=fresh.findLastIndex(row=>row.total===before.metres);
    const above=fresh.slice(i+1).find(row=>row.total>before.metres);
    assert(i>=0 && above && before.metres<.751 && above.total>=.749,
      'worker pose stream did not bracket the 0.75 m stride: '+JSON.stringify({before,above}));
    threshold={beforeMetres:before.metres,afterMetres:above.total};
  }
  const result={mode,destroyed,initial,before,rejoined,partial,final,oldDistance,newPartial,
    newTotal:range(rejoined,final),threshold,onset,contexts:raw.contexts,pcmSha256:raw.wav_sha256};
  await writeFile(join(out,'connection-reset.json'),JSON.stringify(result,null,2)+'\n');
}
