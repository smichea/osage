// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {nearbyFootsteps} from './passer-scope.js';

const steps=nearbyFootsteps();
const row=(tick,x,player=true)=>({player,tick:BigInt(tick),pose:{translation:{x,y:0,z:0}}});
const listener={x:0,y:0,z:0};
assert.equal(steps.update(7,row(1,0),listener),undefined,'admission is a silent baseline');
// A stride can arrive over several network samples while rAF is absent.
steps.update(7,row(2,.4),listener);
const first=steps.update(7,row(3,.8),listener);
assert.equal(first.id,7,'received travel returns the crossing player immediately');
assert.equal(steps.update(7,row(4,3.2),listener).id,7,'a multi-stride packet coalesces to one strike');
assert.equal(steps.update(7,row(5,3.2),listener),undefined,'standing still is silent');

steps.update(7,row(6,20),listener);
assert.equal(steps.update(7,row(7,20.8),listener),undefined,'out-of-range step is discarded immediately');
assert.equal(steps.update(88,row(7,20.8,false),{x:20,y:0,z:0}),undefined,
  'a passer callback cannot replay an out-of-range player step');
assert.equal(steps.update(7,row(8,20.8),{x:20,y:0,z:0}),undefined,
  'moving listener closer after the player stops does not replay a step');
assert.equal(steps.update(7,undefined),undefined,'disappearance clears the baseline');
steps.update(7,row(1,20.8),{x:20,y:0,z:0});
assert.equal(steps.update(7,row(2,21.6),{x:20,y:0,z:0}).id,7,'re-admission needs new movement');

steps.suspend(true);
steps.update(7,row(3,22.4),{x:20,y:0,z:0});
steps.suspend(false);
assert.equal(steps.update(7,row(4,22.4),{x:20,y:0,z:0}),undefined,'hidden movement is discarded on restore');
assert.equal(steps.update(7,row(5,24.0),{x:20,y:0,z:0}).id,7,'new received movement after restore is audible');
console.log('nearby footsteps: movement, idle, teleport, removal, rejoin and visibility verified');
