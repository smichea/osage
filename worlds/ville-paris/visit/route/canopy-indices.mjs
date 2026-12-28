// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {MeshoptSimplifier as simplify} from 'meshoptimizer';
import {mask,oblique,overlap} from './tree-masks.mjs';

await simplify.ready;
const vertices = Number(process.argv[2]);
const data = Uint8Array.from(readFileSync(0)).buffer;
const pos = new Float32Array(data,0,vertices*3);
const ix = Uint32Array.from(new Uint16Array(data,vertices*12));
const target = 6500*3;
const trunk = 1795;
const axes = [[0,1],[2,1],[0,2]];
const reference = axes.map(([h,v]) => mask(pos,ix,h,v));
// Maintain marginal scores by visiting each pixel's incident faces once.
function coverage() {
  const faces = Array.from({length:ix.length/3},() => []);
  const pixels = Array.from({length:5*128*128},() => []);
  const hit = view => (face,key) => {
    const pixel = key+view*128*128;
    faces[face].push(pixel);
    pixels[pixel].push(face);
  };
  axes.forEach(([h,v],i) => mask(pos,ix,h,v,hit(i)));
  oblique(pos,ix,Math.PI/4,hit(3));
  oblique(pos,ix,3*Math.PI/4,hit(4));
  const scores = faces.map(f => f.length);
  const selected = new Set();
  while (selected.size < target/3) {
    let best = selected.size < trunk ? selected.size : -1;
    for (let i=0;selected.size >= trunk && i<scores.length;i++)
      if (scores[i] > 0 && (best < 0 || scores[i] > scores[best])) best = i;
    if (best < 0) break;
    selected.add(best);
    for (const p of faces[best]) {
      for (const i of pixels[p]) --scores[i];
      pixels[p].length = 0;
    }
  }
  if (selected.size < target/3) {
    for (const i of Array.from(faces.keys()).sort((a,b) => faces[b].length-faces[a].length)) {
      selected.add(i);
      if (selected.size === target/3) break;
    }
  }
  return ix.filter((_,i) => selected.has(Math.floor(i/3)));
}
const trials = [
  ['trunk-coverage',coverage()],
  ['cluster',simplify.simplifySloppy(ix,pos,3,null,target,1)[0]],
  ['collapse',simplify.simplify(ix,pos,3,target,1,['Prune','Permissive'])[0]],
].map(([method,reduced]) => {
  const axial = axes.map(([h,v],i) => overlap(reference[i],mask(pos,reduced,h,v)));
  return {method,reduced,triangles:reduced.length/3,axial,score:Math.min(...axial)};
});
const best = trials.filter(t => t.triangles > 0 && t.reduced.length <= target).sort((a,b) => b.score-a.score)[0];
assert(best);
assert.deepEqual(best.reduced.subarray(0,trunk*3),ix.subarray(0,trunk*3));
const obliques = [1,3,5,7].map(i => {
  const angle = i*Math.PI/8;
  return overlap(oblique(pos,ix,angle),oblique(pos,best.reduced,angle));
});
const held = [1,3,5,7,9,11,13,15].map(i => {
  const angle = i*Math.PI/16;
  return overlap(oblique(pos,ix,angle),oblique(pos,best.reduced,angle));
});
console.log(JSON.stringify({method:best.method,obliques,held,trials:trials.map(({reduced,...scores}) => scores),
  indices:Array.from(best.reduced)}));
