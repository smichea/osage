// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import {soundCues} from './sound-cues.js';
import {nearbyFootsteps} from './passer-scope.js';

const label={textContent:''},control=new EventTarget(),session=new AbortController();
control.checked=true;
let now=0;
const timers=new Map();
const clock={
  performance:{now:()=>now},
  setTimeout(fn,ms) {const id=Symbol();timers.set(id,{fn,at:now+ms});return id;},
  clearTimeout(id) {timers.delete(id);},
};
function advance(ms) {
  now+=ms;
  for (const {fn,at} of timers.values()) if (now>=at) fn();
}
const cues=soundCues(label,control,session.signal,clock);
const eye={x:2,y:1.6,z:10};
for(const [x,z,name] of [[0,-1,'devant'],[1,-1,'devant à droite'],[1,0,'à droite'],
  [1,1,'derrière à droite'],[0,1,'derrière'],[-1,1,'derrière à gauche'],
  [-1,0,'à gauche'],[-1,-1,'devant à gauche']]) {
  cues.show(true,[2+x,1.6,10+z],eye,0);
  assert.equal(label.textContent,'Choc · '+name+' · 1 m');
}
cues.show(true,[-1,1.6,10],eye,Math.PI/2);
assert.equal(label.textContent,'Choc · devant · 3 m');
assert.equal(timers.size,1);
const steps=nearbyFootsteps();
const pose=(tick,x)=>steps.update(7,{tick,player:true,pose:{translation:{x,y:0,z:10}}},eye);
assert.equal(pose(1n,4),undefined);
const p=pose(2n,5).pose.translation;
const step=()=>cues.show(false,[p.x,p.y+.08,p.z],eye,0);
advance(1799);
step();
assert.equal(label.textContent,'Choc · devant · 3 m');
advance(1);
assert.equal(label.textContent,'');
step();
assert.equal(label.textContent,'Pas · à droite · 3 m');
advance(1100);
assert.equal(label.textContent,'');
step();
cues.show(true,[2,1.5,10],eye,0);
assert.equal(label.textContent,'Choc · ici · moins de 1 m');
cues.clear();
step();
assert.match(label.textContent,/^Pas/);
control.checked=false;
control.dispatchEvent(new Event('change'));
step();
assert.equal(label.textContent,'');
control.checked=true;
step();
session.abort();
step();
assert.equal(label.textContent,'');
assert.equal(timers.size,0);
console.log('Eight bearings, yaw, stride, impact priority, expiry, reset, opt-out and abort passed.');
