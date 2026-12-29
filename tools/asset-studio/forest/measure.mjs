// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {silhouette} from './coverage.mjs';
import {catalogue} from './catalogue.mjs';
import {shore, trail} from './valley.mjs';
import {pageLayout} from '../../../crates/osage-procedural/web/forest-pages.mjs';

const [path, dir, out] = process.argv.slice(2);
const {data: {library, slots, frames, seed}, pixels} = await catalogue(path, dir);
const n = slots.length;
const mask = new Uint32Array(384*n), counts = new Int32Array(n);
const closest = new Float64Array(n), neighbours = new Uint32Array(n);
const separation = new Float64Array(n).fill(Infinity);
const distinct = new Set(), singles = new Set(), images = new Set();
const scales = [64,32,16,8].map(size=>({size, top:new Set(), front:new Set(), triple:new Set(), empty:0}));
const hash = a => createHash('sha256').update(a).digest('hex');
const rows = library.profiles.map((p, i) => {
  const f = frames[i][0];
  const bytes = pixels.subarray(f.offset, f.offset+12288);
  for (const scale of scales) {
    const shape = silhouette(bytes,scale.size), width = shape.length/3;
    scale.triple.add(hash(shape));
    scale.front.add(hash(shape.subarray(0,width)));
    const top = shape.subarray(2*width);
    scale.top.add(hash(top));
    if (!top.some(Boolean)) scale.empty++;
    if (scale.size === 64) {
      mask.set(shape,i*384);
      for (const word of shape) counts[i] += popcount(word);
      if (!counts[i]) throw Error('Empty tree mask '+p.id);
    }
  }
  singles.add(hash(mask.subarray(i*384, i*384+128)));
  distinct.add(hash(mask.subarray(i*384, i*384+384)));
  images.add(hash(bytes));
  const [x,y,z] = slots[i].position;
  return {id: p.id, name: p.name, species: p.species, position: [x,y,z], yaw: slots[i].yaw,
    radius: f.radius, height: f.height, triangles: f.triangles, bytes: f.bytes,
    distanceFromWater: shore(x,z), trailOffset: Math.abs(x-trail(z))};
});
function popcount(x) {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}
const similar = [];
let pairs90 = 0, pairs95 = 0, pairs = 0;
for (let i=0; i<n; i++) for (let j=0; j<i; j++) {
  let shared = 0;
  for (let k=0; k<384; k++) shared += popcount(mask[384*i+k] & mask[384*j+k]);
  const score = shared / (counts[i]+counts[j]-shared);
  if (score > closest[i]) { closest[i] = score; neighbours[i] = j; }
  if (score > closest[j]) { closest[j] = score; neighbours[j] = i; }
  if (score >= .9) {
    pairs90++;
    similar.push([rows[i].id,rows[j].id,score]);
  }
  if (score >= .95) pairs95++;
  const [x,,z] = rows[i].position, [a,,b] = rows[j].position;
  const d = Math.hypot(x-a,z-b);
  separation[i] = Math.min(d,separation[i]);
  separation[j] = Math.min(d,separation[j]);
  pairs++;
}
for (const [i,row] of rows.entries()) {
  row.closestSilhouette = rows[neighbours[i]].id;
  row.overlap = closest[i];
  row.nearestMetres = separation[i];
}
const quantile = arr => {
  const sorted = Array.from(arr).sort((a,b) => a-b);
  return Object.fromEntries([0,.5,.95,1].map(q => [q, sorted[Math.ceil(q*(n-1))]]));
};
const report = {seed, season:'spring', minimumCoveredSubpixels:2, count:n, names:new Set(rows.map(r => r.name)).size,
  masksBySize:scales.map(s=>({size:s.size,front:s.front.size,top:s.top.size,
    emptyTop:s.empty,three:s.triple.size})),
  frames: frames.flat().length, views: 3, uniqueFrontMasks:singles.size, uniqueThreeMasks:distinct.size,
  uniquePackedProjections:images.size, pairs, pairs90, pairs95, bestOverlap:quantile(closest),
  nearestMetres:quantile(separation), waterClearance:Math.min(...rows.map(r=>r.distanceFromWater)),
  pathClearanceX:Math.min(...rows.map(r=>r.trailOffset)),
  originalLightTriangles:rows.reduce((s,r)=>s+r.triangles,0),
  originalLightBufferBytes:rows.reduce((s,r)=>s+r.bytes,0),
  packedSourceBytes:pixels.length, farTriangles:2*n,
  textureBytes:[32,64].map(size=>pageLayout(n,size).bytes)};
console.log(JSON.stringify(report,null,2));
await writeFile(resolve(out,'mesures-foret.json'),JSON.stringify(report,null,2)+'\n');
await writeFile(resolve(out,'plantation.json'), JSON.stringify({schema:'osage.forest-measurements/1',seed,season:'spring',
  attribution:library.attribution, trees:rows})+'\n');
const csv = [['id','species','x','y','z','yaw','height','radius','triangles','buffer_bytes','nearest_m','closest_id','overlap'],
  ...rows.map(r=>[r.id,r.species,...r.position,r.yaw,r.height,r.radius,r.triangles,r.bytes,r.nearestMetres,r.closestSilhouette,r.overlap])];
await writeFile(resolve(out,'mesures-2000.csv'),csv.map(r=>r.join(',')).join('\n')+'\n');
similar.sort((a,b)=>b[2]-a[2]);
await writeFile(resolve(out,'paires-proches.csv'),'id_a,id_b,overlap\n'+similar.map(r=>r.join(',')).join('\n')+'\n');
