// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import * as T from 'three';
import {affineFoliage} from '../../../crates/osage-procedural/web/forest-foliage.mjs';
import {fadeMaterial} from '../../../crates/osage-procedural/web/forest-transition.mjs';
import {forestResidency} from '../../../crates/osage-procedural/web/forest.mjs';
import {inSeason} from '../../../assets/procedural/trees/web/life.mjs';
import {seasonalGreen} from '../../../assets/procedural/trees/web/flowers.mjs';

const bark = {birch:0xc9bd9c, oak:0x735640, beech:0x82715b, fir:0x674930,
  willow:0x75513c, ringed:0x8c785a, fibrous:0x756147};
const rgb = n => [n >> 16, (n >> 8) & 255, n & 255];
export function specimens(data, season) {
  return data.library.profiles.map((profile,i) => {
    const d = profile.dna;
    const dna = inSeason(d,season);
    const green = dna.bloom || dna.life ? seasonalGreen(dna) : new T.Color(dna.green);
    const wood = bark[dna.bark];
    const palette = [rgb(wood),rgb(green.getHex()),rgb(new T.Color(dna.bloom?.colour ?? '#ffffff').getHex())];
    const f = data.frames[i].find(v => !v.season || v.season === season);
    return {...data.slots[i], ...f, species: profile.species, dna, wood, palette,
      variation:.96 + .08 * Math.cos(i * 5.54)};
  });
}

export function forestBand(species,dna,version) {
  const band = {distance:30, share:version>=7 ? .08 : .025, minRadius:.035};
  if (version>=8 && dna?.growth) band.woodError = dna.growth.height/(species==='fir' ? 512 : 256);
  return band;
}

function restore(parts, entry, version) {
  const coverage = {value:1};
  const group = new T.Group();
  group.position.fromArray(entry.position);
  group.rotation.y = entry.yaw;
  let bytes = 0, triangles = 0;
  for (const {name, arrays} of parts) {
    const g = arrays.columns ? new T.InstancedBufferGeometry() : new T.BufferGeometry();
    for (const k of ['position','normal','color']) g.setAttribute(k, new T.BufferAttribute(arrays[k],3));
    g.setIndex(new T.BufferAttribute(arrays.index,1));
    const material = new T.MeshLambertMaterial({color:arrays.tint ? 0xffffff : entry.wood,
      side:T.DoubleSide, vertexColors:true});
    if (version>=7) fadeMaterial(material,coverage,version>=10);
    let mesh;
    if (arrays.columns) {
      affineFoliage(g,material,arrays.columns,arrays.tint);
      mesh = new T.Mesh(g,material);
    } else if (arrays.matrix) {
      mesh = new T.InstancedMesh(g, material, 0);
      mesh.instanceMatrix = new T.InstancedBufferAttribute(arrays.matrix,16);
      mesh.instanceColor = new T.InstancedBufferAttribute(arrays.tint,3);
      mesh.count = arrays.matrix.length/16;
    } else mesh = new T.Mesh(g,material);
    mesh.name = name;
    mesh.frustumCulled = false;
    group.add(mesh);
    triangles += (g.instanceCount ?? mesh.count) * arrays.index.length / 3;
    bytes += Object.values(arrays).reduce((s,a) => s+a.byteLength,0);
  }
  return {group, bytes, triangles, coverage};
}

export function treePool(data, getEntries, invalidate, getVersion) {
  const src = document.getElementById('worker').textContent;
  const url = URL.createObjectURL(new Blob([src],{type:'text/javascript'}));
  const worker = new Worker(url);
  URL.revokeObjectURL(url);
  return forestResidency((index,level) => new Promise((resolve,reject) => {
    const entry = getEntries()[index], version = getVersion();
    worker.onmessage = ({data: {parts, error}}) => {
      if (error) reject(Error(error));
      else {
        try { resolve(restore(parts,entry,version)); }
        catch (e) { reject(e); }
      }
      invalidate();
    };
    worker.onerror = e => { reject(Error(e.message)); invalidate(); };
    worker.postMessage({seed:data.seed, species:entry.species, dna:entry.dna, level, yaw:entry.yaw, version});
  }), ({group}) => {
    group.removeFromParent();
    for (const m of group.children) {
      if (m.isInstancedMesh) m.dispose();
      m.material.dispose();
      m.geometry.dispose();
    }
  });
}
