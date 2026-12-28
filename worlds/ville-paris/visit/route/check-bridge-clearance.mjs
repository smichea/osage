// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {surfaceClearance} from '../../../../crates/osage-hologram/web/surface-clearance.mjs';

// Inspect the actual scene before capturing any graded comparison. A
// valid manifest and a matching route can both describe the flat bank.
async function surfaces({scene,camera}){
  const {staticTriangles}=await import('/crates/osage-hologram/web/sky-layer.mjs');
  const meshes=[];
  scene.traverseVisible(m=>{
    if(m.isMesh && m.layers.test(camera.layers) && m.material.visible && m.material.colorWrite)
      meshes.push(m);
  });
  function read(name){
    const found=meshes.filter(m=>m.userData.name===name);
    if(found.length!==1)throw Error('Expected one visible '+name);
    return Array.from(staticTriangles(found));
  }
  return {road:read('collider/road'),bank:read('visual/Passy-bank')};
}

export async function checkBridgeClearance(tab){
  const {road,bank}=await tab.evaluate('('+surfaces+')(window.passes ?? window.skyTest)');
  const deck=[];
  for(let i=0;i<road.length;i+=9)
    if([1,4,7].every(j=>Math.abs(road[i+j]+1.14)<1e-4))deck.push(...road.slice(i,i+9));
  const gap=surfaceClearance(deck,bank,{minArea:1e-6,requireDisjoint:true});
  assert(gap && gap.pairArea>=480,'Missing bank under the S6 approach');
  assert(gap.minimum>=.01 && gap.maximum<=.05,
    'Expected the graded S6 bank 1 to 5 cm below the road. Measured '+JSON.stringify(gap));
  return gap;
}
