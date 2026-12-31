// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {Box3, DynamicDrawUsage, Frustum, Matrix4, Vector3} from 'three';

// Static indexed grids with two consecutive triangles per cell in row
// order. Only rewrite the active prefix when the set of tiles changes.
// Call before rendering a single camera. Pass null to restore all faces.
export function gridVisibility(geometry, columns, rows, edge=16) {
  const index = geometry.index, position = geometry.getAttribute('position');
  if (![columns,rows,edge].every(x=>Number.isSafeInteger(x) && x>0) ||
      !position || !index || index.count!==6*columns*rows || geometry.groups.length)
    throw new RangeError('Expected an indexed triangle grid');
  const source = index.array.slice(), tiles = [];
  const point = new Vector3(), clip = new Matrix4(), field = new Frustum();
  index.setUsage(DynamicDrawUsage);
  for (let y=0; y<rows; y+=edge) for (let x=0; x<columns; x+=edge) {
    const box = new Box3(), length = 6*Math.min(edge,columns-x);
    const end = Math.min(y+edge,rows);
    for (let j=y; j<end; j++) {
      const start = 6*(j*columns+x);
      for (let k=start; k<start+length; k++) box.expandByPoint(point.fromBufferAttribute(position,source[k]));
    }
    tiles.push({box,x,y,end,length,draw:true});
  }
  return (camera, matrixWorld)=>{
    if (camera) {
      clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
      if (matrixWorld) clip.multiply(matrixWorld);
      field.setFromProjectionMatrix(clip,camera.coordinateSystem,camera.reversedDepth);
    }
    let changed=false, all=true;
    for (const tile of tiles) {
      const draw = !camera || field.intersectsBox(tile.box);
      if (draw !== tile.draw) changed=true;
      if (!draw) all=false;
      tile.draw=draw;
    }
    if (!changed) return;
    let count=0;
    if (all) {
      index.array.set(source);
      count=source.length;
    } else for (const {x,y,end,length,draw} of tiles) {
      if (!draw) continue;
      for (let j=y; j<end; j++) {
        const start=6*(j*columns+x);
        index.array.set(source.subarray(start,start+length),count);
        count+=length;
      }
    }
    geometry.setDrawRange(0,count);
    if (count) {
      index.clearUpdateRanges();
      index.addUpdateRange(0,count);
      index.needsUpdate=true;
    }
  };
}
