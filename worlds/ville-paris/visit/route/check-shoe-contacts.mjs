// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import * as T from 'three';
import {localWalker} from './district-walkers.js';

const scene=new T.Scene(),camera=new T.PerspectiveCamera(),root=new T.Group();
const controller=new AbortController();
const joints=new Map();
const body={getObjectByName(name){
  if(!joints.has(name)){
    const joint=new T.Bone();
    root.add(joint);
    joints.set(name,joint);
  }
  return joints.get(name);
}};
const player=await localWalker(null,scene,controller.signal,null,async()=>()=>({
  root,body,animate:()=>'Idle_Loop',dispose(){}
}));
const contacts=scene.getObjectByName('island-shoe-contacts');
const feet={x:2,y:1,z:4,clearance:.01};
const render=()=>player.draw(true,feet,Math.PI,camera,0);
function shoe(side,x,y){
  joints.get('foot_'+side).position.set(x,y+.05,0);
  joints.get('ball_'+side).position.set(x,y,.16);
}
shoe('l',-.1,.04);
shoe('r',.1,.04);
render();
assert.equal(contacts.count,2);
const matrix=new T.Matrix4(),scale=new T.Vector3();
contacts.getMatrixAt(0,matrix);
assert(Math.abs(matrix.elements[13]-.998)<1e-6);
assert(Math.abs(scale.setFromMatrixScale(matrix).x*.17-.115)<1e-6);
shoe('l',-.1,.135);
render();
contacts.getMatrixAt(0,matrix);
assert(Math.abs(scale.setFromMatrixScale(matrix).x*.17-.0575)<1e-6);
shoe('l',-.1,.24);
render();
assert.equal(contacts.count,1);
feet.clearance=null;
render();
assert(!contacts.visible && contacts.count===0);
feet.clearance=.01;
camera.position.copy(root.position);
render();
assert(!root.visible && !contacts.visible);
controller.abort();
assert.equal(scene.children.length,0);
console.log('Two contacts, half fade, lifted foot, missing floor, near camera and teardown passed.');
