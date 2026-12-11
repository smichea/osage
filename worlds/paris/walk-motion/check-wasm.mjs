// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {LoadingManager} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';

const [wasmPath,manifestPath,tracePath]=process.argv.slice(2);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const raw=await readFile(manifestPath), manifestSha=hash(raw);
assert(manifestPath.endsWith('/'+manifestSha+'.json'));
const {files}=JSON.parse(raw);
async function object(role) {
  const {path,sha256,bytes}=files[role],raw=await readFile(join(dirname(dirname(manifestPath)),path));
  assert.equal(raw.length,bytes);assert.equal(hash(raw),sha256);
  return raw;
}
const spec=JSON.parse(await object('bollard')), contact=JSON.parse(await object('contact'));
assert.equal(files.contact.sha256,spec.contact_sha256);assert.equal(files.bollardModel.sha256,spec.model_sha256);
const roads=contact.shapes.filter(s=>s.name==='collider/road');
assert.equal(roads.length,1);
const glb=await object('bollardModel'), loader=new GLTFLoader(new LoadingManager());
loader.manager.setURLModifier(()=>{throw Error('expected embedded bollard GLB');});
const asset=await loader.parseAsync(glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.length),'');
const geom=asset.scene.getObjectByName('bollard').geometry, vertices=[];
for(let i=0;i<geom.attributes.position.count;i++) {
  const p=geom.attributes.position;vertices.push(p.getX(i),p.getY(i),p.getZ(i));
}
const streams=[roads[0].positions,roads[0].indices,vertices,geom.index.array];
const rawWasm=await readFile(wasmPath), module=await WebAssembly.compile(rawWasm);
assert.deepEqual(WebAssembly.Module.imports(module),[]);
const make=()=>new WebAssembly.Instance(module).exports;
const prepare=e=>{
  streams.forEach((values,i)=>{
    const p=e.motion_buffer(i,values.length);
    assert(p>0&&p%4===0);
    new (i%2?Uint32Array:Float32Array)(e.memory.buffer,p,values.length).set(values);
  });
  return e.motion_prepare(...spec.anchor_m,...spec.detached_pivot_m,...spec.detached_rotation_xyzw);
};
function step(e,a,b,r=.3) {
  const p=e.motion_step(...a,...b,r); assert(p>0);
  const feet=[...new Float32Array(e.memory.buffer,p,3)];assert(feet.every(Number.isFinite));
  return feet;
}
const a=make(),b=make(), radius=.3;
assert.equal(a.motion_buffer(4,3),0);
assert.equal(a.motion_buffer(1,2),0);
assert.equal(a.motion_prepare(...Array(10).fill(0)),0);
assert.equal(a.motion_detached(1),0);
assert.equal(a.motion_step(...Array(6).fill(0),radius),0);
assert.equal(prepare(a),1);assert.equal(prepare(b),1);
assert.equal(a.motion_detached(2),0);
assert.equal(a.motion_step(0,NaN,0,0,0,0,radius),0);
assert.equal(a.motion_near(0,0,0,0,0,1,radius),0);
assert.deepEqual(step(a,[0,0,0],[0,0,1]),[0,0,1]);
assert.equal(a.motion_near(...spec.anchor_m,...spec.anchor_m,radius),1);
function sweep(e,offset) {
  const [x,y,z]=spec.anchor_m;
  let p=[x+offset,y,z-1];
  for(let i=0;i<84;i++)p=step(e,p,[p[0],p[1],p[2]+1/45]);
  return p;
}
const anchored=sweep(a,.45);
assert.equal(a.motion_detached(1),1);
const detached=sweep(a,.45);
assert(Math.hypot(...anchored.map((v,i)=>v-detached[i]))>.05,'the second pose must change the sweep');
assert.deepEqual(sweep(b,.45),anchored,'Wasm instances own separate scene state');
assert.equal(a.motion_detached(0),1);
assert.deepEqual(sweep(a,.45),anchored);
assert.equal(b.motion_prepare(...Array(10).fill(0)),0);
assert.equal(b.motion_step(...Array(6).fill(0),radius),0);
const report={wasm_sha256:hash(rawWasm),manifest_sha256:manifestSha,wasm_bytes:rawWasm.length,anchored,detached};
if(tracePath) {
  const bytes=await readFile(tracePath), traces=JSON.parse(bytes);
  const bits=n=>new Uint32Array(Float32Array.of(n).buffer)[0];
  const rows=[];
  for(const trace of traces) {
    assert.equal(a.motion_detached(Number(trace.stage!==0)),1);
    let steps=0,near=0,different=0,maxMetres=0;
    const firstMismatch=[];
    for(const ack of trace.checkpoints) for(const sample of ack.path) {
      const {from,grid_to,swept}=sample;
      assert.equal(Boolean(a.motion_near(...from,...grid_to,radius)),sample.near,'same neighbourhood decision');
      const got=step(a,from,grid_to,radius);
      const delta=Math.hypot(...got.map((value,i)=>value-swept[i]));
      if(got.some((v,i)=>bits(v)!==bits(swept[i]))) {
        different++;
        if(!firstMismatch.length)firstMismatch.push({applied:ack.applied,from,grid_to,native:swept,wasm:got});
      }
      steps++;near+=Number(sample.near);maxMetres=Math.max(maxMetres,delta);
    }
    assert(steps>0);
    rows.push({stage:trace.stage,offset_m:trace.offset_m,steps,near,different,maxMetres,firstMismatch});
  }
  assert.deepEqual([...new Set(rows.map(r=>r.stage))].sort(),[0,1,2]);
  assert(rows.some(r=>r.near>0) && rows.some(r=>r.steps>r.near));
  report.native_reference={trace_sha256:hash(bytes),rows};
}
console.log(JSON.stringify(report));
if(report.native_reference)assert(report.native_reference.rows.every(r=>r.different===0),'native/Wasm f32 bit mismatch');
