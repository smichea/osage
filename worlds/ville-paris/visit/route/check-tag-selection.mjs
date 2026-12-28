// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createFileRegistry,fromBinary} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import {v0} from '@osage/sdk';
import {Group,PerspectiveCamera} from 'three';
import {sportingVisit} from './tag.js';
import {installTagView} from './tag-view.js';

const temp=mkdtempSync(join(tmpdir(),'osage-tag-selection-'));
let schemas;
try {
  const file=join(temp,'descriptors.pb');
  execFileSync('protoc',['-Ispec/proto','-Iworlds/paris/world/proto','--include_imports',
    '--descriptor_set_out='+file,'paris/v1/paris.proto']);
  schemas=createFileRegistry(fromBinary(FileDescriptorSetSchema,readFileSync(file)));
} finally {rmSync(temp,{recursive:true});}
const registry=name=>schemas.getMessage(name);
let now=0;
Object.defineProperty(globalThis,'performance',{value:{now:()=>now},configurable:true});
const nodes=new Map(), saved=new Map(), sent=[];
globalThis.document={querySelector(id){
  if(!nodes.has(id))nodes.set(id,Object.assign(new EventTarget(),{dataset:{}}));
  return nodes.get(id);
}};
globalThis.sessionStorage={getItem:k=>saved.get(k)??null,setItem:(k,v)=>saved.set(k,v)};
globalThis.requestAnimationFrame=()=>{}; // Pending feedback paint can wait while the test withholds redraw.
const display='paris.tag_display/1', mine=2n, worldId=1n, rows=new Map([
  [worldId,{'paris.world/1':{}}], [mine,{'paris.tag_player/1':{epoch:1n}}],
]);
let notify=()=>{};
const game=sportingVisit({typeId:()=>1,get:(id,t)=>rows.get(id)?.[t],controlledBy:()=>mine},
  {welcome:{identity:{level:v0.AssuranceLevel.A2,perWorldId:'alice'}},send:m=>sent.push(m.value)},
  registry,()=>notify());
game.open('test gateway','test manifest');
const lifetime=new AbortController(), canvas=new EventTarget(), camera=new PerspectiveCamera();
const draw=installTagView({tagReady:true,onTag:fn=>{notify=()=>fn(game,true);notify();},tag:f=>game.send(f)},
  new Group(),canvas,lifetime.signal);
const envelope={message:{case:'state',value:{tick:100n}}};
game.update([...rows.keys()].map(entity=>({kind:'entered',entity})),envelope);
function mark(tick,complete) {
  rows.get(worldId)[display]={tick,complete};
  game.update([{kind:'changed',entity:worldId,typeName:display}],envelope);
}
function assemble(tick) {
  rows.get(mine)[display]={tick,complete:true,pose:{translation:{x:Number(tick),y:0,z:0}}};
  game.update([{kind:'changed',entity:mine,typeName:display}],envelope);
  mark(tick,true);
}
function space() {
  canvas.dispatchEvent(Object.assign(new Event('keydown',{cancelable:true}),{code:'Space'}));
}
const args=message=>fromBinary(registry('paris.v1.TagAttempt'),message.arguments);
const reply=status=>game.receive({requestId:sent.at(-1).requestId,status});

assemble(1n);
now=120; draw(camera);
now=199; assemble(2n);
now=200; space();
assert.equal(sent.length,0,'a newer received tick cannot extend the 200 ms life of the selected image');

draw(camera); // Tick 2 was assembled at 199.
now=300; assemble(3n);
now=398.99; space();
assert.equal(sent.length,1,'the previous draw remains valid at 199.99 ms with uninterrupted authority');
assert.equal(args(sent[0]).viewTick,2n);
assert.equal(args(sent[0]).origin.x,2);

reply(v0.ActionStatus.UNKNOWN);
now=1000; mark(4n,false); draw(camera); space();
assert.equal(sent.length,2);
assert.deepEqual(sent[1],sent[0],'checking a pending operation preserves the entire original request');
reply(v0.ActionStatus.REJECTED);

now=1010; assemble(5n); draw(camera);
now=1011; mark(6n,false); assemble(6n);
now=1012; space();
assert.equal(sent.length,2,'restored authority cannot revive a previous draw with the same roster');
draw(camera); space();
assert.equal(sent.length,3);
assert.equal(args(sent[2]).viewTick,6n);
reply(v0.ActionStatus.REJECTED);

now=1020;
// A native body can lose its stamped pose while its player score and controller
// remain present, before the world marker or a remote leave reaches this socket.
delete rows.get(mine)[display];
game.update([{kind:'changed',entity:mine,typeName:display}],{message:{case:'componentChanged',
  value:{entity:mine,component:{type:1},removed:true}}});
space();
assert.equal(sent.length,3,'a received pose removal immediately retires the drawn image');
assert.equal(game.displayed(),undefined);
now=1030; assemble(7n);
space();
assert.equal(sent.length,3,'recovering the pose cannot reactivate the old draw');
draw(camera);
nodes.get('#tag-action').dispatchEvent(new Event('click'));
assert.equal(sent.length,4,'the button can use the freshly drawn recovered pose');
assert.equal(args(sent[3]).viewTick,7n);
assert.equal(args(sent[3]).origin.x,7);
reply(v0.ActionStatus.REJECTED);

// A camera cut between draws must first take effect on the next presented view.
camera.rotation.y=Math.PI/2;
now=1040; assemble(8n); space();
assert.equal(sent.length,5);
assert.equal(args(sent.at(-1)).viewTick,7n);
assert.equal(args(sent.at(-1)).direction.z,-1);
reply(v0.ActionStatus.REJECTED);
draw(camera); space();
assert.equal(sent.length,6);
const cut=args(sent.at(-1));
assert.equal(cut.viewTick,8n);
assert.equal(cut.origin.x,8);
assert.equal(cut.direction.x,-1);
assert.ok(Math.abs(cut.direction.z)<1e-6);
lifetime.abort();
console.log('Draw/Space enforces the drawn image age and authority generation, with byte-exact pending replay.');
