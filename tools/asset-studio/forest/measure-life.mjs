// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {treeSchema} from '../../../assets/procedural/trees/web/habit.mjs';
import {seasons} from '../../../assets/procedural/trees/web/bloom.mjs';
import {provenance, readLibrary} from '../trees/library.mjs';
import {readRecipe, wound} from '../trees/recipe.mjs';
import {catalogue} from './catalogue.mjs';
import {signature, overlap} from './coverage.mjs';
import {specimens} from './trees.mjs';

const [baseline,input,cache,plan,output]=process.argv.slice(2);
const old=readLibrary(JSON.parse(await readFile(baseline)));
const {data,pixels}=await catalogue(input,cache,plan);
const {profiles,attribution,schema}=data.library;
assert.equal(old.schema,'osage.tree-library/4');
assert.equal(schema,'osage.tree-library/5');
assert.deepEqual(old.attribution,attribution);
assert.equal(old.profiles.length,profiles.length);
const report={seed:data.seed,profiles:profiles.length,habits:{},sources:{},seasons:{}};
const record=(target,key)=>{ target[key]=(target[key] ?? 0)+1; };
const dir=resolve(output,'ADN');
await mkdir(dir,{recursive:true});
for (const [i,p] of profiles.entries()) {
  const {cycleSource,dna,...identity}=p;
  const {life,...original}=dna;
  assert.deepEqual({...identity,dna:original},old.profiles[i]);
  record(report.habits,(dna.bloom ?? life).habit);
  record(report.sources,dna.bloom ? 'bloom' : cycleSource);
}
const unique = new Set(profiles.map(p=>JSON.stringify(p.dna)));
assert.equal(unique.size,profiles.length);
for (const season of seasons) {
  const entries=specimens(data,season);
  const masks=[];
  let bare=0,flowers=0,conflicts=0,maxOverlap=0;
  const closest=new Float64Array(entries.length);
  for (const [i,e] of entries.entries()) {
    const {dna,id,species}=e;
    const calendar=dna.bloom ?? dna.life;
    assert.equal(calendar.season,season);
    for (let v=0; v<3; v++) {
      const offset=e.offset+v*4096;
      assert(pixels.subarray(offset,offset+4096).some(Boolean),id);
    }
    const tile=pixels.subarray(e.offset,e.offset+12288);
    if (!tile.some(c=>c>>6===1)) bare++;
    if (season==='winter' && calendar.habit==='deciduous')
      assert(!tile.some(c=>c>>6===1),id);
    if (dna.bloom?.peak===season) flowers++;
    else assert(!tile.some(c=>c>>6===2),id);
    const recipe={schema:treeSchema(dna),species,seed:data.seed,detail:0,year:0,history:[wound],
      view:'tree',dna,origin:provenance(profiles[i],attribution)};
    const encoded=JSON.stringify(recipe,null,2)+'\n';
    assert(Buffer.byteLength(encoded)<=16384);
    assert.deepEqual(readRecipe(JSON.parse(encoded)),recipe);
    if (season==='spring') await writeFile(resolve(dir,id+'.json'),encoded);
    const mask=signature(tile);
    for (const [j,other] of masks.entries()) {
      const score=overlap(mask,other);
      closest[i]=Math.max(closest[i],score);
      closest[j]=Math.max(closest[j],score);
      maxOverlap=Math.max(maxOverlap,score);
      if (score>=.9) conflicts++;
    }
    masks.push(mask);
  }
  closest.sort();
  const q=t=>closest[Math.ceil(t*(closest.length-1))];
  report.seasons[season]={nonemptyViews:3*entries.length,recipes:entries.length,bare,flowers,
    pairs:entries.length*(entries.length-1)/2,conflicts,maxOverlap,median:q(.5),p95:q(.95)};
  console.log(season,report.seasons[season]);
}
await writeFile(resolve(output,'audit-saisons.json'),JSON.stringify(report,null,2)+'\n');
