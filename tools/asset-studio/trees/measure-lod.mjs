// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// D-1262 CPU control. Adapt the half-open, centre-sampled spans from
// crates/osage-procedural/web/observation.mjs to indexed, instanced triangles.
// Fixed orthographic frame across all specimens and levels. Reject clipping.
// Every surface is opaque. Union of projected triangles needs no depth sort.
import assert from 'node:assert/strict';
import {Matrix4, Vector3} from 'three';
import {treeLOD} from '../../../assets/procedural/trees/web/tree.mjs';

// Replay with the same seed and both blade representations (D-1263).
const [mode = 'original', specimen = '1253'] = process.argv.slice(2);
const seed = Number(specimen);
const bands = [{distance:20,share:.15,minRadius:.01}, {distance:50,share:.03,minRadius:.015}];
const azimuths = [0, 60, 120];
const pixels = 256, sub = 4, side = pixels * sub, pitch = side / 24;
const blank = () => new Uint8Array(side * side);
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

function draw(mesh, degrees, mask) {
  const {geometry:g} = mesh;
  const p = g.getAttribute('position'), ix = g.getIndex();
  const first = g.drawRange.start, end = Math.min(ix?.count ?? p.count, first + g.drawRange.count);
  const copies = mesh.isInstancedMesh ? mesh.count : 1;
  assert(p.count <= 2e6 && copies <= 180000 && p.count * copies <= 3e6);
  assert(end >= first && (end-first)%3 === 0 && (end-first)*copies <= 6e6);
  const indices = new Uint32Array(end-first);
  for (let i=first; i<end; ++i) {
    const index = ix ? ix.getX(i) : i;
    assert(index >= 0 && index < p.count);
    indices[i-first] = index;
  }
  const theta = degrees * Math.PI / 180, c = Math.cos(theta), s = Math.sin(theta);
  const x = new Float64Array(p.count), y = new Float64Array(p.count);
  const point = new Vector3(), matrix = new Matrix4();
  let budget = 100_000_000;
  for (let n=0; n<copies; ++n) {
    if (mesh.isInstancedMesh) {
      mesh.getMatrixAt(n, matrix);
      matrix.premultiply(mesh.matrixWorld);
    } else matrix.copy(mesh.matrixWorld);
    for (let i=0; i<p.count; ++i) {
      point.fromBufferAttribute(p,i).applyMatrix4(matrix);
      x[i] = pitch * (12 + c * point.x - s * point.z);
      y[i] = pitch * (21 - point.y);
    }
    for (let j=0; j<indices.length; j+=3) {
      const a = indices[j], b = indices[j+1], d = indices[j+2];
      const low = Math.min(y[a],y[b],y[d]), high = Math.max(y[a],y[b],y[d]);
      if (!(low >= 0 && high <= side && Math.min(x[a],x[b],x[d]) >= 0 &&
          Math.max(x[a],x[b],x[d]) <= side)) throw Error('Invalid or clipped triangle: ' + mesh.name);
      for (let row=Math.ceil(low-.5); row<high-.5; ++row) {
        const v = row + .5;
        let l = side, r = 0;
        for (let edge=0, u=d; edge<3; ++edge) {
          const w = indices[j+edge];
          if ((y[u] > v) !== (y[w] > v)) {
            const cut = x[u] + (x[w]-x[u]) * (v-y[u]) / (y[w]-y[u]);
            l = Math.min(l,cut); r = Math.max(r,cut);
          }
          u = w;
        }
        const start = Math.ceil(l-.5), stop = Math.ceil(r-.5);
        if ((budget -= 3 + stop-start) < 0 || start>stop) throw Error('Invalid span or raster budget exceeded');
        mask.fill(1, row*side+start, row*side+stop);
      }
    }
  }
  return mask;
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
