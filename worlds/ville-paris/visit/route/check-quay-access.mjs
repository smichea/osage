// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Local static contact replay for quay_acquisition.py --walk-access.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {WalkPrediction, stepTime} from './prediction.js';
import {createWalker} from './walker.js';

const {route, contact, start, target, turn, steer} = JSON.parse(readFileSync(0, 'utf8'));
const walker = await createWalker(route, contact);
const [x,z] = start.xz_m;
const dx = target[0]-x, dz = target[1]-z;
const heading = Math.atan2(-dx,-dz);
const steps = turn ?? Math.floor(Math.hypot(dx,dz)/(1.4*stepTime));
assert(Number.isInteger(steps) && steps > 0 && steps <= 6000);
walker.reset({x, y:start.y, z});
const initial = walker.move(0,0);
const prediction = new WalkPrediction(walker, 1n, {...initial, applied:0n}, {confirmedIdle:true});
const samples = [initial];
let outbound;
for (const forward of turn === undefined ? [1] : [1,-1]) {
  const [tx,tz] = forward === 1 ? target : start.xz_m;
  const count = steer && (forward === -1 || turn === undefined) ? steps*2 : steps;
  for (let i=0; i<count; i++) {
    const {x:cx,z:cz} = prediction.position;
    if (steer && Math.hypot(tx-cx,tz-cz) <= 1.4*stepTime) break;
    const direction = steer ? Math.atan2((cx-tx)*forward,(cz-tz)*forward) : heading;
    prediction.move({forward, right:0, heading:direction});
    const p = prediction.position;
    assert([p.x,p.y,p.z].every(Number.isFinite));
    samples.push(p);
  }
  if (forward === 1) outbound = samples.length-1;
}
console.log(JSON.stringify({outbound, rapier:walker.version, step_s:stepTime, samples}));
