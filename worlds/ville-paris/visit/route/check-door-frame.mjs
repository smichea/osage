// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const threeURL=pathToFileURL(resolve(process.argv[2]??'.','node_modules/three/build/three.module.js')).href;
const THREE=await import(threeURL);
const source=(await readFile(new URL('../door-mesh.js',import.meta.url),'utf8')).replace("from 'three'",'from '+JSON.stringify(threeURL));
const {installDoor}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
for (const yaw of [undefined,90,-35]) {
  const scene=new THREE.Scene(),hinge=[8,2,-5];
  const leaf=installDoor(scene,{id:'grenelle-door',hinge,frame_yaw_deg:yaw,parts:[
    {leaf:false,rgb:[100,100,100],size:[.1,2,.1],center:[0,1,0]},
    {leaf:true,rgb:[100,100,100],size:[2,2,.1],center:[1,1,0]}]});
  for(const open of [false,true,false]){
    const angle=open?-74:0;
    leaf.rotation.y=THREE.MathUtils.degToRad(angle);
    const tip=leaf.localToWorld(new THREE.Vector3(2,1,0));
    const a=((yaw??0)+angle)*Math.PI/180;
    assert(tip.distanceTo(new THREE.Vector3(8+2*Math.cos(a),3,-5-2*Math.sin(a)))<1e-9);
    assert.deepEqual(leaf.parent.children[1].getWorldPosition(new THREE.Vector3()).toArray(),[8,3,-5]);
  }
}
console.log('Historical, positive and negative frame orientations keep the hinge fixed across closed/open/closed.');
