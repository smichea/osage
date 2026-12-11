// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import {Group, PerspectiveCamera} from 'three';
import {observeBoundary} from './tag-view-boundary.mjs';
import {sportingVisit} from './tag.js';
import {installTagView} from './tag-view.js';

const display='paris.tag_display/1', player='paris.tag_player/1', gate='paris.tag_gate/1';
const rows=new Map(), mine=2n, target=3n, obstacle=4n, worldId=1n;
const world={typeId:()=>1, controlledBy:()=>mine, get:(id,type)=>rows.get(id)?.[type]};
const game=sportingVisit(world,{welcome:{identity:{perWorldId:'a'}}},n=>n,()=>{});
const pose=(id,tick)=>({tick,complete:true,pose:{translation:{x:Number(id),y:0,z:Number(tick)}}});
function enter(id,fields) {
  rows.set(id,fields);
  game.update([{kind:'entered',entity:id}],{message:{case:'entityEnter',value:{snapshotTick:5n}}});
}
function change(id,type,value,wireTick=37n) {
  rows.get(id)[type]=value;
  game.update([{kind:'changed',entity:id,typeName:type}],{message:{case:'state',value:{tick:wireTick}}});
}
function mark(tick,complete=true){change(worldId,display,{tick,complete});}

enter(worldId,{'paris.world/1':{},[display]:{tick:5n,complete:true}});
enter(mine,{[player]:{epoch:1n},[display]:pose(mine,5n)});
enter(target,{[player]:{epoch:1n},[display]:pose(target,5n)});
enter(obstacle,{[gate]:{halfExtents:{x:1,y:1,z:1}},[display]:pose(obstacle,5n)});
assert.equal(game.displayed(),undefined,'unordered join snapshots cannot certify the visible roster');
change(mine,display,pose(mine,6n));
mark(6n);
change(target,'osage.transform/1',{translation:{x:300,y:0,z:99}},99n);
change(obstacle,display,pose(obstacle,6n));
assert.equal(game.displayed(),undefined,'an unrelated or newer datagram cannot fill a missing pose');
change(target,display,pose(target,6n));
assert.equal(game.displayed().tick,6n);
assert.equal(game.displayed().objects.get(target).transform.translation.x,3);
change(target,display,pose(target,7n));
mark(7n);
assert.equal(game.displayed().objects.get(target).transform.translation.z,6);
mark(7n,false);
assert.equal(game.displayed(),undefined,'incomplete authority clears the selectable scene');
for(const id of [mine,target,obstacle])change(id,display,pose(id,8n));
mark(8n);
assert.equal(game.displayed().objects.size,3);
rows.delete(target);
game.update([{kind:'left',entity:target}],{message:{case:'entityLeave',value:{}}});
assert.equal(game.displayed(),undefined,'out-of-scope actors disappear immediately');
for(const id of [mine,obstacle])change(id,display,pose(id,9n));
mark(9n);
assert.equal(game.displayed().objects.has(target),false);
// Draw consecutive complete poses onto the same mesh through the normal route renderer.
globalThis.document={querySelector:()=>Object.assign(new EventTarget(),{dataset:{}})};
const scene=new Group(), camera=new PerspectiveCamera(), lifetime=new AbortController();
const draw=installTagView({onTag:fn=>fn(game,true),tagReady:true},scene,new EventTarget(),lifetime.signal);
const rotation={x:0.5,y:0.5,z:0.5,w:0.5}, nonUnit={x:1.0000001192092896,y:2,z:0.25};
let previous;
for(const [tick,scale,orientation] of [[10n,nonUnit,rotation],[11n,undefined,rotation],[12n,undefined,undefined]]) {
  const stamp=pose(obstacle,tick);
  if (orientation) stamp.pose.rotation=orientation;
  if (scale) stamp.pose.scale=scale;
  change(mine,display,pose(mine,tick));
  change(obstacle,display,stamp);
  mark(tick);
  draw(camera);
  const mesh=scene.getObjectByName('tag-gate/'+obstacle);
  if (previous) assert.equal(mesh,previous);
  previous=mesh;
  assert.deepEqual(mesh.position.toArray(),[4,0,Number(tick)]);
  assert.deepEqual(mesh.quaternion.toArray(),orientation ? [0.5,0.5,0.5,0.5] : [0,0,0,1]);
  assert.deepEqual(mesh.scale.toArray(),scale ? [2*nonUnit.x,4,0.5] : [2,2,2]);
}
lifetime.abort();
console.log('Regional route assembles exact named poses, rejects mixed ticks, and invalidates its image on leave.');

// A late scene can omit the final source tick entirely from the actual draws.
const button={disabled:false};
globalThis.document={querySelector:k=>k==='#tag-action' ? button : {textContent:'Façade et quartier chargés.'}};
globalThis.court={scene:{shapes:[]}};
observeBoundary({point:[0,0],normal:[1,0]});
const drawSource=(tick,x)=>court.observeRender({view:String(tick),origin:[x,0,0],player:'tag-player/3'});
drawSource(10,-0.02);
drawSource(11,0.02);
assert.deepEqual(court.boundary.crossing.map(row=>row.tick),['10','11']);
court.boundary.waiting=14;
button.disabled=true;
court.observeRender();
assert.equal(court.boundary.last.tick,'11');
button.disabled=false;
drawSource(13,0.1);
assert.equal(court.boundary.hidden,undefined,'a later actual draw cancels a temporary gap');
button.disabled=true;
court.observeRender();
assert.equal(court.boundary.last.tick,'13');
assert.equal(court.boundary.hidden.visible,0);
assert.equal(court.boundary.hidden.enabled,false);
