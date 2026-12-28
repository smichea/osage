// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {coil} from '../../../assets/procedural/coil/web/program.mjs';
import {oak} from '../../../assets/procedural/oak/web/program.mjs';
import {calibrate, identify, silhouette} from './fit.mjs';
import {overlap} from './inverse.mjs';

// A small version 1 catalogue. The second limb still identifies each
// specimen after removal of the first limb and its descendant.
function specimen(seed, reach, depth) {
  return {seed, axes: [
    ['', 0, 0, 0, .24, 0, 2, 0, 0, 4, 0, .09],
    ['0', 0, 1, 0, .13, -.8, 1.4, -.6, -1.6, 2, -1.2, .06],
    ['0.0', -.8, 1.4, -.6, .05, -.9, 2, -.8, -1, 2.6, -.9, .02],
    ['1', 0, 2, 0, .12, .5, 2.5, .4, reach, 3.2, depth, .05],
  ]};
}

// Strip all identifying metadata before fitting. Only the inputs and the
// geometry callback cross the asset boundary.
function anonymous({parameters, seeds, events, segments}) {
  return {parameters, seeds, events, segments};
}

const axes = anonymous(oak({version: 1, trees: [
  specimen(3, .8, .6), specimen(7, 1.3, 1.6), specimen(11, 1.9, 1.1),
]}));
const spiral = anonymous(coil);
const size = 72;
const side = Math.PI / 2;
const oblique = Math.PI / 4;

function observe({program, dna, seed, event}, ...angles) {
  const segments = program.segments(dna, seed, event);
  return {views: angles.map(yaw => ({yaw, mask: silhouette(segments, yaw, size)}))};
}

for (const [name, program, other, dna, event, yaw] of [
  ['branched axes', axes, spiral, {spread: 1, girth: 1.4}, axes.events[1], 0],
  ['spiral', spiral, axes, {turns: 2.1, aperture: .22}, spiral.events[2], oblique],
]) {
  test(name + ' model shares one profile across specimens and predicts a third from a single view', async () => {
    const intact = seed => ({program, dna, seed, event: program.events[0]});
    const references = [observe(intact(3), 0, oblique), observe(intact(7), oblique)];
    const fits = await calibrate([other, program], references, {size});
    assert.equal(fits.length, 18);
    const [fit, runnerUp] = fits;
    assert.equal(fit.program, program);
    assert.deepEqual(fit.dna, dna);
    assert.deepEqual(fit.best.map(row => row.seed), [3, 7]);
    assert.equal(fit.score, 1);
    assert(runnerUp.score < 1);

    const third = {program, dna, seed: 11, event};
    const input = observe(third, yaw);
    const frozen = Object.freeze(fit.dna);
    const [control] = await identify(fit.program, frozen, input, {size, events: [program.events[0]]});
    const ranked = await identify(fit.program, frozen, input, {size});
    assert.equal(ranked.length, program.seeds.length * program.events.length);
    assert.equal(ranked[0].candidate.dna, frozen);
    assert.equal(ranked[0].candidate.seed, 11);
    assert.equal(ranked[0].candidate.event, event);
    assert.equal(ranked[0].score, 1);
    assert(ranked[1].score < 1);
    assert(control.score < 1);

    // Neither fit received this third specimen's side view.
    const unseen = observe(third, side).views[0].mask;
    const verify = row => overlap(unseen, observe(row.candidate, side).views[0].mask);
    assert.equal(verify(ranked[0]), 1);
    assert(verify(control) < 1);
  });
}

test('calibration keeps a single seed across views of one specimen and excludes private edits', async () => {
  const dna = {spread: 1, girth: 1};
  const sample = (seed, event, yaw) => observe({program: axes, seed, dna, event}, yaw).views[0];
  const mixed = {views: [sample(3, axes.events[0], 0), sample(7, axes.events[0], side)]};
  const edited = {views: [sample(11, axes.events[1], 0)]};
  const scores = await calibrate([axes], [mixed, edited], {size});
  const profile = scores.find(row => row.dna.spread === 1 && row.dna.girth === 1);
  const [mixedFit, editedFit] = profile.best;
  assert(mixedFit.score < 1);
  assert(editedFit.score < 1);
  assert.equal(profile.score, (mixedFit.score + editedFit.score) / 2);
});

test('a front view leaves the rise of the spiral undetermined', async () => {
  const dna = {turns: 2.1, aperture: .22};
  const target = {program: spiral, dna, seed: 11, event: spiral.events[2]};
  const ranked = await identify(spiral, dna, observe(target, 0), {size});
  const ties = ranked.filter(row => row.score === 1);
  assert.deepEqual(ties.map(row => row.candidate.seed), [3, 7, 11, 15]);
  const unseen = observe(target, side).views[0].mask;
  assert(overlap(unseen, observe(ties[0].candidate, side).views[0].mask) < 1);
});

test('a cut removes the whole addressed subtree with no effect on a sibling', () => {
  const dna = {spread: 1, girth: 1};
  const intact = axes.segments(dna, 11, axes.events[0]);
  const pruned = axes.segments(dna, 11, axes.events[1]);
  assert.equal(intact.length, 8);
  assert.deepEqual(pruned, [...intact.slice(0, 2), ...intact.slice(6)]);
});

test('each specimen retains all equally good seeds during calibration', async () => {
  const dna = {turns: 2.1, aperture: .22};
  const target = {program: spiral, dna, seed: 11, event: spiral.events[0]};
  const [fit] = await calibrate([spiral], [observe(target, 0), observe(target, 0, side)], {size});
  assert.deepEqual(fit.best[0].seeds.toSorted((a, b) => a - b), [3, 7, 11, 15]);
  assert.deepEqual(fit.best[1].seeds, [11]);
});

test('projection rejects invalid grids and degenerate or non-finite segments', () => {
  const point = [0, 0, 0, 0];
  for (const n of [8, 513, 15.5]) assert.throws(() => silhouette([[point, [1, 0, 0, 1]]], 0, n), RangeError);
  for (const tip of [point, [1, NaN, 0, 1], [1, 0, 0, -1]]) {
    assert.throws(() => silhouette([[point, tip]], 0), RangeError);
  }
});
