// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import {Group,PerspectiveCamera,Quaternion} from 'three';
import {displayFrames} from '../../../../ville-paris/visit/route/tag.js';
import {installTagView} from '../../../../ville-paris/visit/route/tag-view.js';
const own=1n, subject=2n, roster=new Map([[own,{player:{}}],[subject,{player:{}}]]);
// Published nonidentity turns measured before and after the SDK handoff.
const qA={x:0,y:0.4484228,z:0,w:0.89382154}, qB={x:0,y:-0.23284298,z:0,w:0.97251433};
for(const [policy,last] of [['absolute',qB],['repeat',undefined]]) {
 const state=displayFrames(), scene=new Group(), camera=new PerspectiveCamera(), lifetime=new AbortController();
 const game={regional:true,actor:own,epoch:1n,displayed:()=>state.current(performance.now()),status:()=>({state:{},canWrite:true})};
 globalThis.document={querySelector:()=>Object.assign(new EventTarget(),{dataset:{}})};
 const draw=installTagView({tagReady:true,onTag:fn=>fn(game,true)},scene,new EventTarget(),lifetime.signal);
 const held=(tick,turn)=>{
   for(const id of roster.keys()) state.pose(id,{tick,complete:true,pose:{translation:{x:Number(id),y:0,z:0},rotation:id===subject?turn:qA}});
   state.mark({tick,complete:true}); state.assemble(roster,performance.now());
 };
 held(1n,qA); draw(camera);
 held(2n,qB); // SDK received the turn; the application did not draw this image.
 held(3n,last); draw(camera);
 const got=scene.getObjectByName('tag-player/'+subject).quaternion.clone().normalize();
 const reference=new Quaternion(qB.x,qB.y,qB.z,qB.w).normalize();
 const degrees=got.angleTo(reference)*180/Math.PI;
 console.log(JSON.stringify({policy,selectedTick:String(state.current(performance.now()).tick),degrees}));
 assert.ok(policy==='absolute' ? degrees<0.001 : degrees>26);
 lifetime.abort();
}
