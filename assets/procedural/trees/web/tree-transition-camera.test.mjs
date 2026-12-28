// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {Group, PerspectiveCamera} from 'three';
import {arborTransition} from '../../../../crates/osage-procedural/web/arbor.mjs';
import {treeTransition} from './tree.mjs';

const bands = [{distance: 20, share: .15, minRadius: .01}, {distance: 50, share: .03, minRadius: .015}];

function attributes(group) {
  return group.children.flatMap(m => [
    m.geometry.index, ...Object.values(m.geometry.attributes), m.instanceMatrix, m.instanceColor,
  ].filter(Boolean));
}

test('world-space distance, zoom, reversal and jumps only change the draw selections', () => {
  const view = treeTransition('birch', 42, bands);
  const camera = new PerspectiveCamera(), mount = new Group(), parent = new Group();
  mount.add(camera);
  mount.position.set(1, 2, 1);
  parent.add(view.group);
  parent.position.set(3, -1, -3);
  view.group.position.set(-2, 3, 5);
  camera.zoom = 2;
  const buffers = attributes(view.group).map(a => ({attr: a, array: a.array, version: a.version}));
  const snapshot = () => view.group.children.map(m => [m.visible, m.count, m.geometry.drawRange.count]);
  const seen = new Map();
  for (const [d, phase] of [[0, 0], [19, 8], [50, 32], [47.5, 24], [20, 16],
    [19, 8], [0, 0], [1000, 32], [45, 16], [47.5, 24], [18, 0]]) {
    camera.position.z = 1 + d * camera.zoom;
    assert.equal(view.update(camera), phase);
    if (seen.has(phase)) assert.deepEqual(snapshot(), seen.get(phase));
    seen.set(phase, snapshot());
    const current = attributes(view.group);
    for (const [i, {attr, array, version}] of buffers.entries()) {
      assert.equal(current[i], attr);
      assert.equal(current[i].array, array);
      assert.equal(current[i].version, version);
    }
  }
  for (const invalid of [-1, NaN, Infinity]) assert.throws(() => view.setDistance(invalid), RangeError);
  camera.zoom = 0;
  assert.throws(() => view.update(camera), RangeError);
  assert.deepEqual(snapshot(), seen.get(0));
});

test('nearby bands share a boundary and accept a non-default number of steps', () => {
  const close = [bands[0], {...bands[1], distance: 21}];
  const view = treeTransition('birch', 42, close, [], 0, 6);
  assert.deepEqual([18, 19, 20, 20.5, 21].map(view.setDistance), [0, 3, 6, 9, 12]);
  for (const steps of [1, 1.5, 257, NaN])
    assert.throws(() => arborTransition([], null, close, undefined, steps), RangeError);
});
