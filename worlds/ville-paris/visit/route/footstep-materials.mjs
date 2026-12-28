// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {keyboardWalk} from './s6-browser-controls.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const road='collider/road',quay='collider/quay',floor='collider/courtyard-floor';
const comparisonFrames=16384;

// Only for the isolated walking trial. A quiet gap between a heel and
// its sole can exceed 100 ms. Locate the attack without event messages.
export function materialOnsets(raw,firstFrame){
  const onsets=[];
  for(let i=0;i<raw.length/4;i++){
    const amplitude=Math.abs(raw.readFloatLE(4*i));
    assert(Number.isFinite(amplitude) && amplitude<=1.001);
    if(amplitude<=1e-6)continue;
    const frame=firstFrame+i;
    if(!onsets.length || frame-onsets.at(-1).frame>=comparisonFrames)
      onsets.push({frame,peak:0,end:frame});
    const edge=onsets.at(-1);
    edge.peak=Math.max(amplitude,edge.peak);
    edge.end=frame;
  }
  return onsets;
}

function silence(raw,start,end){
  assert(end>=start,'overlapping footstep comparison windows');
  for(let i=start;i<end;i++)
    assert.equal(raw.readFloatLE(4*i),0,'unexpected PCM between strikes at sample '+i);
}

// Intersect the vertical through the measured foot with the actual selected mesh.
// Report the closest sheet at this x/z, since names alone cannot distinguish elevations.
function supportHeight(shape,foot){
  let best;
  const p=shape.positions,a=shape.indices;
  for(let i=0;i<a.length;i+=3){
    const j=a[i]*3,k=a[i+1]*3,l=a[i+2]*3;
    const dx=p[k]-p[j], dz=p[k+2]-p[j+2], ex=p[l]-p[j], ez=p[l+2]-p[j+2];
    const det=dx*ez-dz*ex;
    if(Math.abs(det)<1e-12)continue;
    const x=foot.x-p[j],z=foot.z-p[j+2];
    const u=(x*ez-z*ex)/det,v=(dx*z-dz*x)/det;
    if(u<-.00001||v<-.00001||u+v>1.00001)continue;
    const y=p[j+1]+u*(p[k+1]-p[j+1])+v*(p[l+1]-p[j+1]);
    if(!best||Math.abs(y-foot.y)<Math.abs(best.y-foot.y))best={triangle:i/3,y};
  }
  assert(best&&Math.abs(best.y-foot.y)<.095,'no supporting triangle at '+JSON.stringify(foot));
  return best;
}

// Exercise both voices for this exact ID and float walking speed, independently of
// the worklet metadata. Straight walking leaves more than the 341 ms heel-and-sole test window.
function voice(api,id,speed,material){
  api.footsteps_reset();
  assert.equal(api.footsteps_strike_material(id,speed,material==='paving'?1:0),1);
  const n=api.sound_block(),samples=new Float32Array(comparisonFrames);
  for(let i=0;i<samples.length;i+=n){
    const ptr=api.footsteps_render();
    samples.set(new Float32Array(api.memory.buffer,ptr,n),i);
  }
  return samples;
}

export async function materialTrial(manifest,build,out) {
  const description=JSON.parse(await readFile(manifest));
  const read=async name=>{
    const meta=description.files[name],bytes=await readFile(join(dirname(dirname(manifest)),meta.path));
    assert.equal(sha(bytes),meta.sha256);return JSON.parse(bytes);
  };
  const [route,courtyard,contact,bundle,wasm]=await Promise.all([read('route'),read('courtyard'),read('contact'),
    readFile(join(build,'bench/out/walk-worker/walk-worker.bundle.js'),'utf8'),
    readFile(join(build,'target/wasm32-unknown-unknown/release/osage_sound_web.wasm'))]);
  const shapes=new Map(contact.shapes.map(shape=>[shape.name,shape]));
  const authored=shapes.get(floor).footstepMaterial==='paving';
  assert.equal(shapes.get(road).footstepMaterial,authored?'asphalt':undefined);
  assert.equal(shapes.get(quay).footstepMaterial,undefined);
  const api=(await WebAssembly.instantiate(wasm,{})).instance.exports;
  const line=bundle.split('\n').findIndex(s=>s.includes('footstepLink.pending.add(id)'));
  assert(line>=0,'worker strike capture site missing');
  const marks=[];
  const [seam,interior]=courtyard.route_xz;
  const direction=Math.hypot(interior[0]-seam[0],interior[1]-seam[1]);
  const paved=seam.map((v,i)=>v+6.5*(interior[i]-v)/direction);
  const from=route.route[2].xz,to=route.route[3].xz;
  // Start 7 m before the quay junction; the real visitor walks here from the spawn.
  const distance=Math.hypot(to[0]-from[0],to[1]-from[1]);
  const start=to.map((v,i)=>v+7*(from[i]-v)/distance);
  let walk;
  return {
    materialOnsets,
    breakpoint:{urlRegex:'/route/walk-worker\\.bundle\\.js$',lineNumber:line,
      condition:'(self.osageFootstepPose = {x:prediction.position.x,y:prediction.position.y,z:prediction.position.z,support:prediction.position.support,grounded:prediction.position.grounded},false)'},
    async approach(tab){
      walk=await keyboardWalk(tab,async row=>{marks.push(row);});
      for(const goal of [route.route[1].xz,from,start])await walk.go(goal);
    },
    async cross(tab,mark,analyse){
      await tab.evaluate("document.querySelector('#walk').focus()");await mark('silent');await sleep(430);await mark('walk');
      try {
        for(const goal of [to,seam,paved])await walk.go(goal);
        await sleep(550);await mark('halt');await sleep(800);await mark('resume');
        for(const goal of [seam,to,start])await walk.go(goal);
      }finally{await walk.keys([]);}
      await sleep(550);await mark('end');await analyse('materials');
    },
    async validate(data,raw,outputFile='material-steps.json'){
      const rows=[],sides=[new Set(),new Set()];
      let previous=0;
      assert.equal(data.onsets.length,data.events.length);
      assert.equal(data.renders.length,data.events.length);
      for(let i=0;i<data.onsets.length;i++){
        const onset=data.onsets[i],r=data.renders[i],e=data.events[i],foot=e.pose;
        assert(foot?.grounded && shapes.has(foot.support),'missing solver support for '+JSON.stringify(e));
        const shape=shapes.get(foot.support),expected=shape.footstepMaterial??'asphalt';
        const hit=supportHeight(shape,foot);
        assert.equal(r.material,expected);assert.equal(e.material,expected);
        const other=expected==='paving'?'asphalt':'paving';
        const wanted=voice(api,r.id,e.speed,expected),control=voice(api,r.id,e.speed,other);
        const offset=r.frame-data.firstFrame;
        assert(Number.isSafeInteger(offset) && offset>=0 && offset+wanted.length<=raw.length/4);
        silence(raw,previous,offset);
        previous=offset+wanted.length;
        let err=0,contrast=0;
        for(let j=0;j<wanted.length;j++){
          const sample=raw.readFloatLE(4*(offset+j));
          err=Math.max(err,Math.abs(sample-wanted[j]));
          contrast+=(sample-control[j])**2;
        }
        const oppositeRms=Math.sqrt(contrast/wanted.length);
        assert.equal(err,0,'PCM mismatch at stride '+r.id);assert(oppositeRms>.001,'opposite material matched the PCM');
        const leg=onset.frame<data.marks.halt.graphTime*data.rate?0:1;sides[leg].add(foot.support);
        rows.push({id:e.id,leg:leg?'return':'out',support:foot.support,expected,speed:e.speed,foot,hit,
          frame:onset.frame,mismatch:err,oppositeRms,pcmSha256:sha(raw.subarray(4*offset,4*(offset+wanted.length)))});
      }
      silence(raw,previous,raw.length/4);
      for(const side of sides){assert(side.has(road),'road not crossed');assert(side.has(floor),'courtyard paving not crossed');}
      assert(rows.some(r=>r.support===quay),'quay fallback not observed');
      const sound=rows.map(r=>r.expected).filter((m,i)=>!i||m!==rows[i-1].expected);
      assert.deepEqual(sound,authored?['asphalt','paving','asphalt']:['asphalt']);
      for(const m of new Set(rows.map(r=>r.expected))){
        const speeds=rows.filter(r=>r.expected===m).map(r=>r.speed).sort((a,b)=>a-b);
        const median=speeds[Math.floor(speeds.length/2)];assert(median>1.30&&median<1.47);
      }
      await writeFile(join(out,outputFile),JSON.stringify({annotated:authored,manifest,
        wasmSha256:sha(wasm),sourceGeometry:description.files.contact.sha256,comparedFramesPerStride:comparisonFrames,
        supports:Object.fromEntries([...shapes].filter(([name])=>[road,quay,floor].includes(name)).map(([name,s])=>[name,s.footstepMaterial??null])),
        marks,rows},null,2)+'\n');
    }
  };
}

// Recheck a frozen WAV with a longer comparison window without altering its original receipt.
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  const [out,build]=process.argv.slice(2);
  const stored=await readFile(join(out,'material-steps.json'));
  const recorded=JSON.parse(stored),receipt=JSON.parse(await readFile(join(out,'receipt.json')));
  assert.equal(sha(stored),receipt.material_steps_sha256);
  assert.equal(sha(await readFile(recorded.manifest)),receipt.manifest_sha256);
  assert.equal(sha(await readFile(join(build,'target/wasm32-unknown-unknown/release/osage_sound_web.wasm'))),recorded.wasmSha256);
  const data=JSON.parse(await readFile(join(out,'materials.json'))),wav=await readFile(join(out,'materials.wav'));
  assert.equal(sha(wav),receipt.runs[0].wav_sha256);
  assert.deepEqual(data.onsets,receipt.runs[0].onsets);assert.deepEqual(data.events,receipt.runs[0].events);
  assert.deepEqual(data.renders,receipt.runs[0].renders);assert.deepEqual(data.marks,receipt.runs[0].marks);
  const trial=await materialTrial(recorded.manifest,build,out);
  await trial.validate(data,wav.subarray(44),'material-waveform-check.json');
  console.log(data.onsets.length+' strikes: '+comparisonFrames+' matching PCM frames each.');
}
