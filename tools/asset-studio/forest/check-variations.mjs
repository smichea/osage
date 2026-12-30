// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {readLibrary} from '../trees/library.mjs';
import {treeGeometry} from '../../../assets/procedural/trees/web/tree.mjs';
import {projectCrown} from '../../../crates/osage-procedural/web/forest-atlas.mjs';
import {signature,overlap} from './coverage.mjs';

// Repeat the original conflicts on two seeds outside the tuning run.
// This checks selected pairs only, not the global maximum on other seeds.
const [baseline, output] = process.argv.slice(2);
const load = async path=>JSON.parse(await readFile(path));
const {comparisons,edits} = await load(resolve(output,'variations.json'));
const read = async path=>new Map(readLibrary(await load(path)).profiles.map(p=>[p.id,p]));
const original = await read(baseline), updated = await read(resolve(output,'osage-v7-2000.json'));
const changed = new Set(edits.map(e=>e.id));
const results = [];
for (const seed of [3,7]) {
  const cached = new Map();
  function mask(id,after) {
    const key = id+(after && changed.has(id) ? '/edited' : '');
    if (cached.has(key)) return cached.get(key);
    const {species,dna} = (after ? updated : original).get(id);
    const d = dna.bloom ? {...dna,bloom:{...dna.bloom,season:'spring'}} : dna;
    const value = signature(projectCrown(treeGeometry(species,seed,d)).pixels);
    cached.set(key,value);
    return value;
  }
  const pairs = comparisons.map(({a,b})=>({a,b,old:overlap(mask(a,false),mask(b,false)),
    now:overlap(mask(a,true),mask(b,true))}));
  assert(pairs.every(p=>Number.isFinite(p.old+p.now)));
  const mean = key=>pairs.reduce((s,p)=>s+p[key],0)/pairs.length;
  const summary = {seed,count:pairs.length,meanOld:mean('old'),meanNew:mean('now'),
    improved:pairs.filter(p=>p.now<p.old).length,
    above90Before:pairs.filter(p=>p.old>=.9).length,above90After:pairs.filter(p=>p.now>=.9).length};
  console.log(summary);
  results.push({...summary,pairs});
}
await writeFile(resolve(output,'autres-graines.json'),JSON.stringify(results,null,2)+'\n');
