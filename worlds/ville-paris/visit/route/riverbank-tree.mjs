// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Static geometry only, for the verified local Island Tree 02 asset.
import {MeshoptSimplifier as simplify} from 'meshoptimizer';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

import {mask, oblique, overlap} from './tree-masks.mjs';

const [path, buffer] = process.argv.slice(2);
const model = JSON.parse(await readFile(path, 'utf8')), blob = await readFile(buffer);
await simplify.ready;
function read(index, width) {
  const a = model.accessors[index], v = model.bufferViews[a.bufferView];
  const Type = {5126: Float32Array, 5123: Uint16Array, 5125: Uint32Array}[a.componentType];
  assert(!v.byteStride && !a.sparse && width === (a.type === 'SCALAR' ? 1 : 3));
  return new Type(blob.buffer, blob.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0), a.count * width);
}

// Allocate equal-area patches at stratified points of the cumulative
// triangle area. Keep each sampled face's slope and lighting normals.
function patches(pos,norm,ix,count) {
  const sums=new Float64Array(ix.length/3);
  let area=0;
  function face(i) {
    const a=3*ix[3*i],b=3*ix[3*i+1],c=3*ix[3*i+2];
    const x=pos[b]-pos[a],y=pos[b+1]-pos[a+1],z=pos[b+2]-pos[a+2];
    const u=pos[c]-pos[a],v=pos[c+1]-pos[a+1],w=pos[c+2]-pos[a+2];
    const nx=y*w-z*v,ny=z*u-x*w,nz=x*v-y*u;
    return {a,b,c,x,y,z,nx,ny,nz,size:Math.hypot(nx,ny,nz)};
  }
  for(let i=0;i<sums.length;i++)sums[i]=area+=face(i).size*.5;
  assert(area>0 && count>0 && count%2===0);
  const position=new Float32Array(count*6),normal=new Float32Array(count*6);
  const ids=new Uint32Array(count*3);
  const step=2*area/count,half=.5*Math.sqrt(step);
  let seed=127,i=0;
  for(let j=0;j<count/2;j++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const goal=(j+seed/4294967296)*step;
    while(sums[i]<=goal)i++;
    const {a,b,c,x,y,z,nx,ny,nz,size}=face(i);
    const length=Math.hypot(x,y,z);
    const right=[x,y,z],up=[ny*z-nz*y,nz*x-nx*z,nx*y-ny*x];
    for(let d=0;d<3;d++){
      const centre=(pos[a+d]+pos[b+d]+pos[c+d])/3;
      const r=right[d]*half/length,t=up[d]*half/(size*length);
      for(let k=0;k<4;k++){
        position[12*j+3*k+d]=centre+(k===0||k===3?-r:r)+(k<2?-t:t);
        normal[12*j+3*k+d]=norm[a+d];
      }
    }
    const start=j*4;
    ids.set([start,start+1,start+2,start,start+2,start+3],6*j);
  }
  // Check the emitted float32 triangles, including index lookup.
  let emitted=0;
  for(let k=0;k<ids.length;k+=3){
    const a=ids[k]*3,b=ids[k+1]*3,c=ids[k+2]*3;
    const u=[0,1,2].map(d=>position[b+d]-position[a+d]);
    const v=[0,1,2].map(d=>position[c+d]-position[a+d]);
    const cross=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    const surface=Math.hypot(...cross)*.5;
    assert(Math.abs(surface-step*.5)<step*1e-4);
    emitted+=surface;
  }
  assert(Math.abs(emitted-area)<area*1e-5);
  return {position,normal,ids};
}

const parts = [];
for (const primitive of model.meshes[0].primitives) {
  let pos = read(primitive.attributes.POSITION, 3), norm = read(primitive.attributes.NORMAL, 3);
  const ix = new Uint32Array(read(primitive.indices, 1));
  const target = [1800, 14500, 5300][primitive.material];
  const axes = [[0, 1], [2, 1], [0, 2]];
  const reference = axes.map(([h, v]) => mask(pos, ix, h, v));
  const options = [
    ['cluster', simplify.simplifySloppy(ix, pos, 3, null, target * 3, 1)[0]],
    ['collapse', simplify.simplify(ix, pos, 3, target * 3, 1, ['Prune', 'Permissive'])[0]],
  ];
  const trials = options.map(([method, reduced]) => {
    const iou=axes.map(([h,v],i)=>overlap(reference[i],mask(pos,reduced,h,v)));
    return {method,reduced,iou,score:Math.min(...iou)};
  });
  const held=[];
  if(primitive.material===1 && process.argv.includes('--leaf-patches')){
    const candidate=patches(pos,norm,ix,options[0][1].length/3);
    const iou=axes.map(([h,v],i)=>overlap(reference[i],mask(candidate.position,candidate.ids,h,v)));
    trials.push({method:'patches',reduced:candidate.ids,iou,score:Math.min(...iou),candidate});
    for(const angle of [Math.PI/4,-Math.PI/4,Math.PI/6,-Math.PI/3]){
      const source=oblique(pos,ix,angle);
      held.push({angle,cluster:overlap(source,oblique(pos,options[0][1],angle)),
        patches:overlap(source,oblique(candidate.position,candidate.ids,angle))});
    }
  }
  const best = trials.filter(t => t.reduced.length > 0 && t.reduced.length <= target * 3)
                   .sort((a, b) => b.score - a.score)[0];
  assert(best);
  if(best.candidate){
    pos=best.candidate.position;
    norm=best.candidate.normal;
  }
  const reduced = best.reduced;
  const points = [], normals = [], indices = [], remap = new Map();
  for (const i of reduced) {
    if (!remap.has(i)) {
      remap.set(i, points.length);
      points.push([pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]]);
      normals.push([norm[3 * i], norm[3 * i + 1], norm[3 * i + 2]]);
    }
    indices.push(remap.get(i));
  }
  parts.push({
    name: model.materials[primitive.material].name,
    points,
    normals,
    indices,
    method: best.method,
    ...(held.length?{held}:{}),
    comparison: trials.map(({method, iou, reduced}) => ({method, iou, triangles: reduced.length / 3})),
    source: ix.length / 3
  });
}
console.log(JSON.stringify(parts));
