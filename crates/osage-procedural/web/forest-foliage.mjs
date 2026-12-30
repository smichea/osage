// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {InstancedBufferAttribute, InstancedInterleavedBuffer, InterleavedBufferAttribute} from 'three';

// Three linear columns with one component of translation in each w.
// A projective matrix cannot use this representation.
export function affineColumns(matrices) {
  if (!(matrices instanceof Float32Array) || matrices.length%16)
    throw new RangeError('Expected complete instance matrices');
  const columns = new Float32Array(matrices.length/16*12);
  for (let i=0, j=0; i<matrices.length; i+=16) {
    if (matrices[i+3]!==0 || matrices[i+7]!==0 || matrices[i+11]!==0 || matrices[i+15]!==1)
      throw new RangeError('Expected an affine transform');
    for (let c=0; c<3; c++) {
      const k=i+c*4;
      columns[j++]=matrices[k];
      columns[j++]=matrices[k+1];
      columns[j++]=matrices[k+2];
      columns[j++]=matrices[i+c+12];
    }
  }
  return columns;
}

// InstancedBufferGeometry on a regular Mesh. Supply the original
// matrix inside main for the stock normal, position and tint chunks.
export function affineFoliage(geometry,material,columns,colours) {
  if (!geometry.isInstancedBufferGeometry || !material.isMeshLambertMaterial ||
      !(columns instanceof Float32Array) || columns.length%12 ||
      !(colours instanceof Float32Array) || colours.length*4!==columns.length)
    throw new RangeError('Invalid foliage streams');
  geometry.instanceCount = columns.length/12;
  const buffer = new InstancedInterleavedBuffer(columns,12);
  for (const [i,name] of ['axisX','axisY','axisZ'].entries())
    geometry.setAttribute(name,new InterleavedBufferAttribute(buffer,4,i*4));
  geometry.setAttribute('bladeTint',new InstancedBufferAttribute(colours,3));
  const prepare = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.onBeforeCompile = function(shader,renderer) {
    prepare.call(this,shader,renderer);
    const entry = 'void main() {';
    if (!shader.vertexShader.includes(entry)) throw Error('Missing Lambert vertex entry');
    shader.vertexShader = `
      #define USE_INSTANCING
      #define USE_INSTANCING_COLOR
      attribute vec4 axisX;
      attribute vec4 axisY;
      attribute vec4 axisZ;
      attribute vec3 bladeTint;
    `+shader.vertexShader.replace(entry,`
      void main() {
        mat4 instanceMatrix = mat4(vec4(axisX.xyz,0.),vec4(axisY.xyz,0.),vec4(axisZ.xyz,0.),
          vec4(axisX.w,axisY.w,axisZ.w,1.));
        vec3 instanceColor = bladeTint;
    `);
  };
  material.customProgramCacheKey = ()=>key+'-affine-1';
}
