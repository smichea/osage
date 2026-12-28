// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {FrameStats} from './prediction.js';

const stats=new FrameStats(100,8);
for(const t of [0,10,20,30,40,60]) stats.add(t);
assert.deepEqual(stats.summary(60),{fps:1000*5/60,p95:20,worst:20,samples:5});
assert.deepEqual(stats.summary(145),{fps:50,p95:20,worst:20,samples:1});
stats.add(1200); // A long pause starts a fresh sample window.
assert.equal(stats.summary(1200),undefined);
stats.add(1220);
assert.deepEqual(stats.summary(1220),{fps:50,p95:20,worst:20,samples:1});
stats.reset();
assert.equal(stats.summary(1230),undefined);
console.log('frame statistics quantiles, recent window, pause and reset passed');
