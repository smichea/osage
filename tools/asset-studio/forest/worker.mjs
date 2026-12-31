// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {forestBand} from './trees.mjs';
import {affineColumns} from '../../../crates/osage-procedural/web/forest-foliage.mjs';
import {Vector3} from 'three';
import {canopyLight} from '../../../crates/osage-procedural/web/canopy-light.mjs';
import {treeGeometry} from '../../../assets/procedural/trees/web/tree.mjs';

self.onmessage = ({data: {species, seed, dna, level, yaw, version}}) => {
  try {
    const band = level === 1 ? forestBand(species,dna,version) : undefined;
    const root = treeGeometry(species, seed, dna, band);
    if (version>=7) canopyLight(root,yaw,new Vector3(-.57,.733,.383),version>=10 && level===0 ? 32 : 20);
    const buffers = [];
    const parts = root.children.filter(m => m.count).map(m => {
      const {geometry:g, name} = m;
      const arrays = {index:g.index.array, position:g.attributes.position.array,
        normal:g.attributes.normal.array, color:g.attributes.color.array};
      if (m.isInstancedMesh) {
        if (version>=8) arrays.columns = affineColumns(m.instanceMatrix.array);
        else arrays.matrix = m.instanceMatrix.array;
        arrays.tint = m.instanceColor.array;
      }
      for (const a of Object.values(arrays)) buffers.push(a.buffer);
      return {name, arrays};
    });
    self.postMessage({parts}, buffers);
  } catch (e) { self.postMessage({error: String(e)}); }
};
