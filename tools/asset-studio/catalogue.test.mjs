// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Use the very samples that the local build ships, without running its UI.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {coil} from '../../assets/procedural/coil/web/program.mjs';
import {oak} from '../../assets/procedural/oak/web/program.mjs';
import {calibrate, identify, silhouette} from '../../crates/osage-procedural/web/fit.mjs';
import {overlap} from '../../crates/osage-procedural/web/inverse.mjs';

test('a missing limb explains a held-out view better than any intact seed selected from the front', async t => {
  const file = new URL('../../bench/out/asset-studio/atelier-osage.html', import.meta.url);
  const page = await readFile(file, 'utf8');
  const data = page.match(/<script id="catalogue" type="application\/json">([^<]+)<\/script>/);
  assert(data, 'Build the offline studio and its catalogue first');
  const asset = oak(JSON.parse(data[1]));
  const truth = {spread: 1, girth: 1};
  const [intact, cut] = asset.events;
  const view = (seed, event, yaw) => silhouette(asset.segments(truth, seed, event), yaw);
  const front = (seed, event) => ({views: [{yaw: 0, mask: view(seed, event, 0)}]});
  const [fit, next] = await calibrate([coil, asset], [front(3, intact), front(7, intact)]);
  assert.equal(fit.program, asset);
  assert.deepEqual(fit.dna, truth);
  assert.deepEqual(fit.best.map(row => row.seeds), [[3], [7]]);
  assert.equal(fit.score, 1);
  assert(next.score < 1);

  const input = front(1253, cut);
  const [control] = await identify(asset, fit.dna, input, {events: [intact]});
  const [edited, runnerUp] = await identify(asset, fit.dna, input);
  assert.equal(edited.candidate.seed, 1253);
  assert.deepEqual(edited.candidate.event.cut, [0]);
  assert.equal(edited.score, 1);
  assert(runnerUp.score < 1);

  // Neither search has access to this view.
  const side = Math.PI / 2;
  const heldOut = view(1253, cut, side);
  function check({candidate: {program, seed, event, dna}, score}) {
    const prediction = silhouette(program.segments(dna, seed, event), side);
    const agreement = overlap(heldOut, prediction);
    t.diagnostic(JSON.stringify({seed, cut: event.cut, front: score, side: agreement}));
    return agreement;
  }
  assert(check(control) < 1);
  assert.equal(check(edited), 1);
});
