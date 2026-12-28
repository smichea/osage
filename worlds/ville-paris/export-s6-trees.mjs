// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Freeze the S6 tree instances and camera inputs for a native shared-draw comparison.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {endianness} from 'node:os';
import {dirname,join} from 'node:path';
import {Matrix4,PerspectiveCamera,Quaternion,Vector3,WebGPUCoordinateSystem} from 'three';
import {walkNear} from './visit/route/walker.js';

const [manifest,receipt,out]=process.argv.slice(2);
assert(out,'usage: node export-s6-trees.mjs MANIFEST RECEIPT NEW_DIRECTORY');
assert.equal(endianness(),'LE');
const sha=data=>createHash('sha256').update(data).digest('hex');
const scene=await readFile(manifest),trace=await readFile(receipt);
const {stations,manifest_sha256,route_sha256,pathMode}=JSON.parse(trace);
assert.equal(sha(scene),manifest_sha256);
assert.equal(pathMode,'courtyard-passy');
assert.equal(stations.length,58);
const {visual,route}=JSON.parse(scene).files;
assert.equal(route.sha256,route_sha256);
assert.match(visual.sha256,/^[a-f0-9]{64}$/);
assert.equal(visual.path,'objects/'+visual.sha256+'.glb');
const glb=await readFile(join(dirname(manifest),'..',visual.path));
assert.equal(sha(glb),visual.sha256);
assert.equal(glb.toString('ascii',0,4),'glTF');
assert.equal(glb.readUInt32LE(4),2);
assert.equal(glb.readUInt32LE(8),glb.length);
assert.equal(glb.toString('ascii',16,20),'JSON');
const end=20+glb.readUInt32LE(12);
const doc=JSON.parse(glb.toString('utf8',20,end));
assert.equal(glb.toString('ascii',end+4,end+8),'BIN\0');
const data=glb.subarray(end+8);
assert.equal(data.length,glb.readUInt32LE(end));

// The graded visit stores a single indexed primitive with tightly packed arrays.
const trees=doc.scenes[doc.scene].nodes.map(i=>doc.nodes[i])
  .filter(n=>/^visual\/(Grenelle|Cygnes)-tree-\d+$/.test(n.name));
assert.equal(trees.length,14);
assert(trees.every(n=>n.mesh===trees[0].mesh && !n.matrix));
const primitives=doc.meshes[trees[0].mesh].primitives;
assert.equal(primitives.length,1);
const {attributes,indices,mode=4}=primitives[0];
assert.equal(mode,4);
function array(i,index=false){
  const a=doc.accessors[i],v=doc.bufferViews[a.bufferView];
  assert(!a.sparse && !a.normalized && !v.byteStride && v.buffer===0);
  assert.equal(a.componentType,index?5125:5126);
  assert.equal(a.type,index?'SCALAR':'VEC3');
  const start=(v.byteOffset??0)+(a.byteOffset??0);
  const bytes=a.count*(index?4:12);
  assert((a.byteOffset??0)+bytes<=v.byteLength && start+bytes<=data.length);
  return data.subarray(start,start+bytes);
}
const positions=array(attributes.POSITION),colors=array(attributes.COLOR_0),normals=array(attributes.NORMAL);
const ids=array(indices,true);
assert.equal(positions.length,18415*12);
assert.equal(colors.length,positions.length);
assert.equal(normals.length,positions.length);
assert.equal(ids.length,20143*12);
for(let i=0;i<ids.length;i+=4)assert(ids.readUInt32LE(i)<positions.length/12);

const models=trees.flatMap(n=>new Matrix4().compose(
  new Vector3(...n.translation),new Quaternion(...n.rotation),new Vector3(...n.scale)).elements);
// Match the browser's setView(eye, target). WebGPU depth spans zero to one.
const aspect=16/9, fov=64, near=walkNear(aspect,fov), far=900;
const view=new PerspectiveCamera(fov,aspect,near,far);
view.coordinateSystem=WebGPUCoordinateSystem;
view.updateProjectionMatrix();
const cameras=stations.flatMap(({camera:{eye,aim}})=>{
  assert(eye.length===3 && eye.every(Number.isFinite));
  assert(aim.length===4 && aim.every(Number.isFinite) && Math.abs(Math.hypot(...aim)-1)<1e-6);
  view.position.fromArray(eye);
  view.lookAt(new Vector3(0,0,-1).applyQuaternion(new Quaternion(...aim)).add(view.position));
  view.updateMatrixWorld();
  return new Matrix4().multiplyMatrices(view.projectionMatrix,view.matrixWorldInverse).elements;
});
assert([...models,...cameras].every(Number.isFinite));
await mkdir(out);
const info={manifest:sha(scene),receipt:sha(trace),visual:sha(glb),names:trees.map(t=>t.name),
  vertices:positions.length/12,indices:ids.length/4,cameras:stations.length,aspect,fov,near,far,
  matrices:'column-major f32, cameras = projection * view, WebGPU depth 0..1',files:{}};
for(const [name,bytes] of Object.entries({positions,colors,normals,indices:ids,
    models:new Float32Array(models),cameras:new Float32Array(cameras)})){
  await writeFile(join(out,name+'.bin'),bytes);
  info.files[name]={bytes:bytes.byteLength,sha256:sha(bytes)};
}
await writeFile(join(out,'metadata.json'),JSON.stringify(info,null,2)+'\n');
console.log(info.vertices,info.indices,info.names.length,info.cameras);
