// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Render 380 quanta, including the end of one second of emission at 3.43 m.
// Compare two local builds when a pre-change Wasm is available.
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

const modules=await Promise.all(process.argv.slice(2).map(async file=>
  (await WebAssembly.instantiate(await readFile(file))).instance.exports));
assert(modules.length===1 || modules.length===2);
function trial(api,count,energy) {
  api.remote_reset();
  for(let id=1;id<=count;id++) assert.equal(api.remote_ground_step(id,1.4,...energy,0,0,-3.43),1);
  const frames=api.sound_block(), pcm=new Float32Array(2*frames*380);
  const start=performance.now();
  for(let j=0;j<380;j++) {
    const pointer=api.remote_render();
    pcm.set(new Float32Array(api.memory.buffer,pointer,2*frames),j*frames*2);
  }
  const elapsed=performance.now()-start;
  assert(pcm.every(Number.isFinite) && pcm.some(x=>Math.abs(x)>1e-5));
  return {elapsed,pcm};
}
for(const energy of [[1,1,1],[.25,.04,.0025]]) for(const count of [1,8]) {
  const ms=modules.map(()=>[]);
  let peak=0;
  for(let run=0;run<4;run++) {
    const rendered=[];
    for(const i of run%2 ? [...modules.keys()].reverse() : modules.keys()) {
      const {elapsed,pcm}=trial(modules[i],count,energy);
      ms[i].push(+elapsed.toFixed(2));
      rendered.push(pcm);
    }
    if(rendered.length===2) for(let j=0;j<rendered[0].length;j++)
      peak=Math.max(peak,Math.abs(rendered[0][j]-rendered[1][j]));
  }
  console.log(JSON.stringify({energy,count,ms,peak:modules.length===2?peak:undefined}));
  assert(peak<1e-7);
}
