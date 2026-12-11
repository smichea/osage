// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import {Group, PerspectiveCamera, Quaternion} from 'three';
import {displayFrames} from '../../../../ville-paris/visit/route/tag.js';
import {installTagView} from '../../../../ville-paris/visit/route/tag-view.js';

const own = 1n, subject = 2n;
const roster = new Map([[own, {player:{}}], [subject, {player:{}}]]);
// Nonidentity turns observed in the SDK's first snapshots before and after handoff.
const firstRotation = {x:0, y:0.4484228, z:0, w:0.89382154};
const secondRotation = {x:0, y:-0.23284298, z:0, w:0.97251433};

for (const [policy, finalRotation] of [['absolute', secondRotation], ['repeat', undefined]]) {
  const frames = displayFrames();
  const scene = new Group(), camera = new PerspectiveCamera(), lifetime = new AbortController();
  const game = {
    regional:true, actor:own, epoch:1n,
    displayed:() => frames.current(performance.now()),
    status:() => ({state:{}, canWrite:true})
  };
  globalThis.document = {querySelector:() => Object.assign(new EventTarget(), {dataset:{}})};
  const draw = installTagView({tagReady:true, onTag:fn => fn(game,true)}, scene, new EventTarget(), lifetime.signal);

  function receive(tick, subjectRotation) {
    for (const id of roster.keys()) {
      const translation = {x:Number(id), y:0, z:0};
      const rotation = id === subject ? subjectRotation : firstRotation;
      frames.pose(id, {tick, complete:true, pose:{translation, rotation}});
    }
    frames.mark({tick, complete:true});
    frames.assemble(roster, performance.now());
  }

  receive(1n, firstRotation);
  draw(camera);
  receive(2n, secondRotation); // The SDK gets the turn while the application skips this draw.
  receive(3n, finalRotation);
  draw(camera);

  const shown = scene.getObjectByName('tag-player/' + subject).quaternion.clone().normalize();
  const expected = new Quaternion(secondRotation.x, secondRotation.y, secondRotation.z, secondRotation.w).normalize();
  const degrees = shown.angleTo(expected) * 180 / Math.PI;
  const selectedTick = String(frames.current(performance.now()).tick);
  assert.equal(selectedTick, '3');
  assert.ok(policy === 'absolute' ? degrees < 0.001 : degrees > 26);
  console.log(JSON.stringify({policy, selectedTick, degrees}));
  lifetime.abort();
}
