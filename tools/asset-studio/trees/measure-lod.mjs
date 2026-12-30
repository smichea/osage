// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import assert from 'node:assert/strict';
import {Matrix4, Vector3} from 'three';
import {blank, draw, pixels, side, sub} from './tree-mask.mjs';
import {treeLOD} from '../../../assets/procedural/trees/web/tree.mjs';

// Replay with the same seed and both blade representations (D-1263).
const [mode = 'original', specimen = '1253'] = process.argv.slice(2);
const seed = Number(specimen);
const bands = [{distance:20,share:.15,minRadius:.01}, {distance:50,share:.03,minRadius:.015}];
const azimuths = [0, 60, 120];
const union = (a,b) => a.map((v,i) => v | b[i]);

// Measure a blade relative to its insertion, in metres. Width is the
// span along the local transverse axis, independent of camera direction.
function bladeStats(group) {
  const mesh = group.getObjectByName('foliage'), p = mesh.geometry.attributes.position;
  const matrix = new Matrix4(), point = new Vector3();
  mesh.geometry.computeBoundingBox();
  const {min, max} = mesh.geometry.boundingBox;
  let reachSq = 0, widthSq = 0;
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    matrix.premultiply(mesh.matrixWorld).setPosition(0, 0, 0);
    widthSq = Math.max(widthSq, point.set(max.x - min.x, 0, 0).applyMatrix4(matrix).lengthSq());
    for (let j = 0; j < p.count; j++)
      reachSq = Math.max(reachSq, point.fromBufferAttribute(p, j).applyMatrix4(matrix).lengthSq());
  }
  return {
    count: mesh.count, triangles: mesh.geometry.index.count * mesh.count / 3,
    instanceBytes: mesh.instanceMatrix.array.byteLength + mesh.instanceColor.array.byteLength,
    maxReach: Math.sqrt(reachSq), maxWidth: Math.sqrt(widthSq),
  };
}

// Threshold each output pixel at half coverage. Preserve fractional area
// independently so thin structures lost during thresholding still count.
function compare(a,b) {
  let aArea=0, bArea=0, lost=0, gained=0, both=0;
  for (let y=0; y<side; y+=sub) for (let x=0; x<side; x+=sub) {
    let n=0, m=0;
    for (let j=0; j<sub; ++j) for (let i=0; i<sub; ++i) {
      const k=(y+j)*side+x+i;
      n+=a[k]; m+=b[k];
    }
    aArea+=n; bArea+=m;
    const inA = 2*n >= sub*sub, inB = 2*m >= sub*sub;
    if (inA && inB) ++both;
    else if (inA) ++lost;
    else if (inB) ++gained;
  }
  assert(both > 0);
  return {aPx:both+lost,bPx:both+gained,lost,gained,xorPx:lost+gained,iou:both/(both+lost+gained),
    areaA:aArea/(sub*sub),areaB:bArea/(sub*sub),areaDeltaPx:(bArea-aArea)/(sub*sub),relativeArea:bArea/aArea-1};
}

console.log(JSON.stringify({seed,mode,bands,azimuths,pixels,sub,frameMetres:{horizontal:[-12,12],vertical:[-3,21]}}));
for (const species of ['oak','fir','beech','birch','willow']) {
  const lod = treeLOD(species,seed,bands,[],0,mode);
  lod.updateMatrixWorld(true);
  const [full,...reduced] = lod.levels.map(l => l.object);
  assert.equal(reduced.length,bands.length);
  const blades = reduced.map(bladeStats);
  for (const degrees of azimuths) {
    const wood = group => draw(group.getObjectByName('branches'),degrees,
      draw(group.getObjectByName('trunk'),degrees,blank()));
    const foliage = group => draw(group.getObjectByName('foliage'),degrees,blank());
    const allWood = wood(full), reference = union(allWood,foliage(full));
    for (const [i,g] of reduced.entries()) {
      const leaves = foliage(g), control = union(allWood,leaves), pruned = union(wood(g),leaves);
      const fullToControl = compare(reference,control), fullToPruned = compare(reference,pruned);
      const controlToPruned = compare(control,pruned);
      assert.equal(controlToPruned.gained,0,'Unexpected added silhouette after removing wood');
      console.log(JSON.stringify({species,degrees,...bands[i],blades:blades[i],fullToControl,fullToPruned,controlToPruned}));
    }
  }
}
