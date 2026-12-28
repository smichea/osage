// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// The catalogue error is in metres. focalPixels is half the framebuffer height
// times the perspective projection's vertical scale. Use depth along the view axis.
export function detailTier(current,errorPx) {
  if(current==='coarse') return errorPx>=1.5 ? 'full' : 'coarse';
  return errorPx<=1 ? 'coarse' : 'full';
}

// The little-endian sidecar supplies only a new triangle list. Attributes,
// bones, materials and morph targets continue to come from the verified glTF.
export function primitiveIndices(bytes,primitives) {
  const view=new DataView(bytes), result=new Map();
  let offset=0;
  for(const {mesh,primitive,start,count,vertices} of primitives) {
    const key=mesh+'/'+primitive;
    if(![mesh,primitive,start,count,vertices].every(n=>Number.isSafeInteger(n) && n>=0) ||
       start!==offset || count===0 || count%3 || !vertices || (start+count)*4>view.byteLength || result.has(key)) {
      throw Error('Table d’indices de piéton invalide.');
    }
    const indices=vertices<=65535 ? new Uint16Array(count) : new Uint32Array(count);
    for(let i=0;i<count;i++) {
      const index=view.getUint32(4*(start+i),true);
      if(index>=vertices) throw Error('Indice de piéton hors maillage.');
      indices[i]=index;
    }
    result.set(key,{vertices,indices});
    offset+=count;
  }
  if(offset*4!==view.byteLength || !result.size) throw Error('Taille de table de piéton invalide.');
  return result;
}
