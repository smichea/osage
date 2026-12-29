// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {Vector3} from 'three';
import {canopyLight} from '../../../crates/osage-procedural/web/canopy-light.mjs';
import {treeGeometry} from '../../../assets/procedural/trees/web/tree.mjs';

self.onmessage = ({data: {species, seed, dna, level, yaw, modern}}) => {
  try {
    const band = level === 1 ? {distance: 30, share: modern ? .08 : .025, minRadius: .035} : undefined;
    const root = treeGeometry(species, seed, dna, band);
    if (modern) canopyLight(root,yaw,new Vector3(-.57,.733,.383));
    const buffers = [];
    const parts = root.children.filter(m => m.count).map(m => {
      const {geometry:g, name} = m;
      const arrays = {index:g.index.array, position:g.attributes.position.array,
        normal:g.attributes.normal.array, color:g.attributes.color.array};
      if (m.isInstancedMesh) {
        arrays.matrix = m.instanceMatrix.array;
        arrays.tint = m.instanceColor.array;
      }
      for (const a of Object.values(arrays)) buffers.push(a.buffer);
      return {name, arrays};
    });
    self.postMessage({parts}, buffers);
  } catch (e) { self.postMessage({error: String(e)}); }
};
