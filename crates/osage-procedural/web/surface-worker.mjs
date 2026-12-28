// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {refineSurface, surfaceTile, surfacePlane} from './surface.mjs';
import {fillPreview} from './surface-preview-data.mjs';

self.onmessage = ({data: {recipe, size, parent, packed, detailed, preview}}) => {
  if(preview) {
    const packet=fillPreview(preview);
    self.postMessage(packet,[packet.data.buffer,packet.means.buffer]);
    return;
  }
  if(packed) {
    const tile=surfacePlane(recipe,size,detailed,parent);
    self.postMessage(tile,tile.levels.map(l=>l.plane.buffer));
    return;
  }
  const tile = parent ? {levels:[refineSurface(recipe, parent)]} : surfaceTile(recipe, size);
  self.postMessage(tile, tile.levels.flatMap(l => [l.colour.buffer, l.relief.buffer]));
};
