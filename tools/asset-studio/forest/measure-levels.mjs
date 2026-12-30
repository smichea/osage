// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {readFile, writeFile} from 'node:fs/promises';
import {Box3} from 'three';
import {readLibrary} from '../trees/library.mjs';
import {treeGeometry} from '../../../assets/procedural/trees/web/tree.mjs';
import {projectCrown} from '../../../crates/osage-procedural/web/forest-atlas.mjs';
import {signature,overlap} from './coverage.mjs';

const [path,out] = process.argv.slice(2);
const {profiles} = readLibrary(JSON.parse(await readFile(path)));
const seed = 1253;
const rows = [];
const shares = [.025,.05,.08,.12];
const classes = ['oak','beech','birch','willow','fir','palm','fan','fern','bloom'];
for (const group of classes) {
  const members = profiles.filter(p=>(p.dna.bloom?'bloom':p.species)===group && p.id.endsWith('-base'));
  for (let k=0; k<Math.min(5,members.length); k++) {
    const {id,dna,species} = members[Math.floor((k+.5)*members.length/Math.min(5,members.length))];
    const models = [treeGeometry(species,seed,dna),...shares.map(share=>
      treeGeometry(species,seed,dna,{share,minRadius:.035,distance:30}))];
    const bounds = new Box3();
    for (const root of models) bounds.expandByObject(root);
    const [original,...levels] = models.map(root=>projectCrown(root,bounds));
    const ref = signature(original.pixels);
    rows.push({id,group,triangles:original.triangles,levels:levels.map(({pixels,triangles,bytes},i)=>{
      const mask = signature(pixels);
      return {share:shares[i],iou:overlap(mask,ref),area:mask.area/ref.area,triangles,bytes};
    })});
  }
}
const totals = shares.map((share,i)=>{
  const l = rows.map(r=>r.levels[i]);
  const sum = k=>l.reduce((s,v)=>s+v[k],0);
  return {share,meanIoU:sum('iou')/l.length,meanTriangles:sum('triangles')/l.length,
    meanBytes:sum('bytes')/l.length,better:l.filter((v,j)=>v.iou>rows[j].levels[0].iou).length};
});
console.log(rows.length,totals);
await writeFile(out,JSON.stringify({seed,totals,rows},null,2)+'\n');
