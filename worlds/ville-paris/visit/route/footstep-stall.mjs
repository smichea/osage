// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

export async function checkStall({tab, mark, analyse, out}) {
  await mark('silent');
  await sleep(350);
  await mark('walk');
  await tab.evaluate("document.querySelector('#walk').focus()");
  const key = {key:'w', code:'KeyW', windowsVirtualKeyCode:87};
  await tab.call('Input.dispatchKeyEvent', {type:'keyDown', ...key});
  try {
    await tab.waitFor('shoeProbe.renders.length >= 1');
    // Keep the real keyboard held, worker clock, gateway and AudioWorklet running.
    // Only the page's event loop is unavailable for these 2.4 seconds.
    await tab.evaluate(`(() => {
      shoeProbe.mark('freeze');
      const stop = performance.now() + 2400;
      while (performance.now() < stop) {}
      shoeProbe.mark('thaw');
      return true;
    })()`);
  } finally {
    await tab.call('Input.dispatchKeyEvent', {type:'keyUp', ...key});
  }
  await sleep(750);
  await mark('halt');
  await sleep(600);
  await mark('resume');
  await mark('end');
  await sleep(160);
  await analyse('stall');
  const data = JSON.parse(await readFile(join(out, 'stall.json'), 'utf8'));
  const {freeze, thaw} = data.marks, hits = [];
  assert(thaw.now - freeze.now >= 2400);
  assert(data.workerToWorklet && data.renders.every(r => r.source === 'worker'));
  for (const [i, event] of data.events.entries()) {
    if (event.atUnixMs < freeze.now + 75 || event.atUnixMs > thaw.now - 75) continue;
    const onset = data.onsets[i], seconds = onset.frame / data.rate;
    assert(seconds > freeze.graphTime && seconds < thaw.graphTime, 'PCM onset outside the blocked interval');
    assert(data.renders[i].now >= thaw.now, 'page processed a receipt during the stall');
    hits.push({id:event.id, eventMs:event.atUnixMs - freeze.now, pcmMs:(seconds - freeze.graphTime) * 1000});
  }
  assert(hits.length >= 3, 'expected multiple independent footsteps during the stall');
  for (let i = 1; i < hits.length; i++) {
    const separation = hits[i].pcmMs - hits[i - 1].pcmMs;
    assert(separation > 300, 'queued footfalls were played as a burst');
    assert(Math.abs(separation - (hits[i].eventMs - hits[i - 1].eventMs)) <= 50,
      'PCM spacing drifted from physical step spacing by over 50 ms');
  }
  await writeFile(join(out, 'stall-window.json'), JSON.stringify({
    blockedMs:thaw.now - freeze.now, workerStepsDuringStall:hits, wavSha256:data.wav_sha256,
  }, null, 2) + '\n');
}
