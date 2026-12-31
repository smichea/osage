// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {mkdir, writeFile, copyFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {catalogue} from './catalogue.mjs';
import {signature, overlap, conflictLeader} from './coverage.mjs';
import {inSeason} from '../../../assets/procedural/trees/web/life.mjs';
import {treeDNA} from '../../../assets/procedural/trees/web/habit.mjs';
import {treeGeometry} from '../../../assets/procedural/trees/web/tree.mjs';
import {projectCrown, tileSize, views} from '../../../crates/osage-procedural/web/forest-atlas.mjs';

const [lib, original, cache, out, name='osage-v7-2000.json'] = process.argv.slice(2);
if (!/^osage-v[0-9]+-2000\.json$/.test(name)) throw Error('Bad library file name');
if (resolve(cache) === resolve(original) || resolve(out,name) === resolve(lib))
  throw Error('Use separate output locations');
await Promise.all([cache,out].map(dir=>mkdir(dir,{recursive:true})));
const {data:{library,frames,seed},pixels} = await catalogue(lib,original);
const profiles = library.profiles;
const size = tileSize**2*views;
const masks = frames.map(states=>states.map(({offset})=>signature(pixels.subarray(offset,offset+size))));
const before = masks.slice(), changed = new Set(), excluded = new Set();
const pairs = [], edits = [], all = [];
function worst(a,b) {
  let score = overlap(a[0],b[0]);
  for (let k=1; k<Math.max(a.length,b.length); k++)
    score = Math.max(score,overlap(a[k] ?? a[0],b[k] ?? b[0]));
  return score;
}
for (let i=0; i<masks.length; i++) for (let j=0; j<i; j++) {
  const peak = worst(masks[i],masks[j]);
  if (peak < .9) continue;
  all.push([i,j,peak]);
  const score = overlap(masks[i][0],masks[j][0]);
  if (score >= .9) pairs.push([i,j,score]);
}
function candidate(p,direction,amount) {
  // Keep the complete archived scaffold and calendar recoverable by
  // dropping life. Try the bearing first, then leaf size and bias.
  if (p.dna.life) {
    const [key,step] = amount;
    const life = {...p.dna.life};
    const value = life[key]+direction*step;
    life[key] = key==='bearing' ? value-Math.floor(value) : value;
    if (life[key]<0 || life[key]>1) return;
    return {...p,dna:treeDNA(p.species,{...p.dna,life})};
  }
  const g = p.dna.growth;
  // A fan's dense radial arrangement is insensitive to rotation.
  // Change the fall of the outer fronds in that case.
  const key = p.species === 'fan' ? 'droop' : 'twist';
  const value = g[key] + direction*amount;
  if (value<0 || value>(key === 'twist' ? 1.1 : 1)) return;
  const growth = {...g,[key]:value};
  const dna = treeDNA(p.species,{...p.dna,growth});
  return {...p,dna};
}
function project({dna,species},season) {
  const d = season ? inSeason(dna,season) : dna;
  return projectCrown(treeGeometry(species,seed,d));
}
function nearest(i,m) {
  let max = -1;
  for (let j=0; j<masks.length; j++) if (i!==j) max = Math.max(max,worst(m,masks[j]));
  return max;
}

let edges = all;
while (edges.length) {
  const i = conflictLeader(edges,excluded);
  if (i===undefined) break;
  excluded.add(i);
  const p = profiles[i], states = frames[i], base = states[0];
  let accepted;
  const steps = p.dna.life ? [['bearing',.07],['bearing',.17],['vigour',.21],
    ['asymmetry',.28],['bearing',.32],['maturity',.16]] : [.045,.075,.11,.15,.19];
  for (const step of steps) {
    for (const direction of [1,-1]) {
      const q = candidate(p,direction,step);
      if (!q) continue;
      const baked = states.map(({season})=>project(q,season));
      const m = baked.map(f=>signature(f.pixels));
      const radius = baked[0].radius/base.radius, area = m[0].area/before[i][0].area;
      if (Math.abs(radius-1)>.12 || Math.abs(area-1)>.14) continue;
      const score = nearest(i,m);
      if (score < .89 && (!accepted || score<accepted.score)) accepted={q,baked,m,score,radius,area};
    }
    if (accepted) break;
  }
  if (!accepted) continue;
  const {q,baked,m,score,radius,area} = accepted;
  const chunks = [];
  const output = states.map(({season},k)=>{
    const {pixels,...stats} = baked[k];
    chunks.push(pixels);
    return {...stats,season};
  });
  const {id,species,dna} = q;
  await writeFile(resolve(cache,id+'.json'),JSON.stringify({id,species,dna,frames:output}));
  await writeFile(resolve(cache,id+'.bin'),Buffer.concat(chunks));
  const block = dna.life ? 'life' : 'growth';
  const control = Object.keys(dna[block]).find(key=>dna[block][key]!==p.dna[block][key]);
  edits.push({id,control,from:p.dna[block][control],to:dna[block][control],radiusRatio:radius,
    areaRatio:area,atSelection:score,ownOverlap:overlap(m[0],before[i][0])});
  masks[i]=m;
  profiles[i]=q;
  changed.add(i);
  edges=edges.filter(([a,b])=>a!==i && b!==i);
  console.log(id,score.toFixed(4),edges.length,'remaining');
}
for (const [i,{id}] of profiles.entries()) if (!changed.has(i))
  for (const ext of ['.json','.bin']) await copyFile(resolve(original,id+ext),resolve(cache,id+ext));
const comparisons = pairs.map(([i,j,old])=>({a:profiles[i].id,b:profiles[j].id,old,now:overlap(masks[i][0],masks[j][0])}));
await writeFile(resolve(out,name),JSON.stringify(library)+'\n');
const allSeasons = all.map(([i,j,old])=>({a:profiles[i].id,b:profiles[j].id,old,now:worst(masks[i],masks[j])}));
await writeFile(resolve(out,'variations.json'),JSON.stringify({seed,edits,comparisons,allSeasons},null,2)+'\n');
console.log(changed.size,'edits,',edges.length,'unresolved');
