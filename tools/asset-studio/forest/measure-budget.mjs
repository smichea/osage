// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {Box3} from 'three';
import {forestBand} from './trees.mjs';
import {readLibrary} from '../trees/library.mjs';
import {treeGeometry} from '../../../assets/procedural/trees/web/tree.mjs';
import {projectCrown} from '../../../crates/osage-procedural/web/forest-atlas.mjs';
import {signature,overlap} from './coverage.mjs';

const [path,out] = process.argv.slice(2);
const {profiles} = readLibrary(JSON.parse(await readFile(path)));
const seed = 1253;
const rows = [];
const divisions = [0,1024,512,256,128,'V8'];
const classes = ['oak','beech','birch','willow','fir','palm','fan','fern','bloom'];
for (const group of classes) {
  const members = profiles.filter(p=>(p.dna.bloom?'bloom':p.species)===group && p.id.endsWith('-base'));
  for (let k=0; k<Math.min(5,members.length); k++) {
    const {id,dna,species} = members[Math.floor((k+.5)*members.length/Math.min(5,members.length))];
    const original = treeGeometry(species,seed,dna);
    const models = divisions.map(divisor=>treeGeometry(species,seed,dna,
      divisor==='V8' ? forestBand(species,dna,8) :
        {...forestBand(species,dna,7),woodError:divisor ? dna.growth.height/divisor : 0}));
    const bounds = new Box3().setFromObject(original);
    // Retain the exact framing of the four-share V7 experiment.
    bounds.expandByObject(models[0]);
    for (const share of [.025,.05,.12])
      bounds.expandByObject(treeGeometry(species,seed,dna,{share,minRadius:.035,distance:30}));
    const ref = signature(projectCrown(original,bounds).pixels);
    let base;
    const levels = models.map((root,i)=>{
      const {pixels,triangles} = projectCrown(root,bounds);
      let bytes=0, organs=0;
      const mask = signature(pixels);
      base ??= mask;
      assert.deepEqual(root.children.map(m=>m.name),models[0].children.map(m=>m.name));
      for (const [j,mesh] of root.children.entries()) {
        const old = models[0].children[j];
        const g = mesh.geometry;
        if (mesh.count) bytes += g.index.array.byteLength + ['position','normal','color']
          .reduce((n,k)=>n+g.attributes[k].array.byteLength,0);
        if (mesh.isInstancedMesh) {
          organs += mesh.count;
          bytes += mesh.count*(divisions[i]==='V8' ? 60 : 76);
        }
        assert.deepEqual(mesh.instanceMatrix?.array,old.instanceMatrix?.array);
        assert.deepEqual(mesh.instanceColor?.array,old.instanceColor?.array);
        if (mesh.name==='branches') assert(mesh.geometry.index.count<=old.geometry.index.count);
        else {
          assert.deepEqual(mesh.geometry.index.array,old.geometry.index.array);
          for (const [key,a] of Object.entries(mesh.geometry.attributes))
            assert.deepEqual(a.array,old.geometry.attributes[key].array);
        }
      }
      return {divisor:divisions[i],iou:overlap(mask,ref),vsV7:overlap(mask,base),triangles,bytes,organs};
    });
    rows.push({id,group,levels});
  }
}
const totals = divisions.map((divisor,i)=>{
  const l = rows.map(r=>r.levels[i]);
  const mean = k=>l.reduce((s,v)=>s+v[k],0)/l.length;
  return {divisor,meanIoU:mean('iou'),vsV7:mean('vsV7'),minVsV7:Math.min(...l.map(v=>v.vsV7)),
    meanTriangles:mean('triangles'),meanBytes:mean('bytes'),meanOrgans:mean('organs')};
});
console.log(rows.length,totals);
await writeFile(out,JSON.stringify({seed,totals,rows},null,2)+'\n');
