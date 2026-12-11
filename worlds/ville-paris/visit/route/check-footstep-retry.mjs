// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {openTab} from './browser-tab.mjs';
import {click} from './s6-browser-controls.mjs';

const [debug, site, digest, output] = process.argv.slice(2);
const path = '/sound/osage_sound_web.wasm';
const requests = new Map();
const tab = await openTab(debug, (method, event) => {
  if (method === 'Network.requestWillBeSent' && new URL(event.request.url).pathname === path)
    requests.set(event.requestId, {});
  const request = requests.get(event.requestId);
  if (!request) return;
  if (method === 'Network.loadingFailed')
    request.failure = {reason:event.blockedReason, error:event.errorText};
  if (method === 'Network.responseReceived') request.status = event.response.status;
});
const button = "document.querySelector('#footstep-audio')";
const distance = "parseInt(document.querySelector('#distance').value, 10)";
async function toggle() {
  await tab.evaluate(button + ".scrollIntoView({block:'center'})");
  await click(tab, '#footstep-audio');
}
try {
  await tab.call('Network.enable');
  await tab.call('Network.setBlockedURLs', {urls:[site + path]});
  await tab.call('Page.navigate', {url:site + '/route.html?manifest=/manifests/' + digest + '.json'});
  await tab.waitFor(button + '?.disabled === false && ' +
    "document.querySelector('#status').textContent.includes('chargés')");
  assert.equal(requests.size, 0, 'sound must load only on demand');
  const generation = await tab.evaluate('performance.timeOrigin');
  await toggle();
  await tab.waitFor(button + '.disabled === false && ' +
    "document.body.textContent.includes('indisponible')");
  assert.equal(await tab.evaluate(button + ".getAttribute('aria-pressed')"), 'false');
  const failed = [...requests.values()];
  assert.equal(failed.length, 1);
  assert.equal(failed[0].failure?.reason, 'inspector', 'the browser must block the Wasm fetch');
  const before = await tab.evaluate(distance);
  const key = {key:'w', code:'KeyW', windowsVirtualKeyCode:87};
  await tab.evaluate("document.querySelector('#walk').focus()");
  await tab.call('Input.dispatchKeyEvent', {type:'keyDown', ...key});
  try {
    await tab.waitFor(distance + ' >= ' + (before + 2));
  } finally {
    await tab.call('Input.dispatchKeyEvent', {type:'keyUp', ...key});
  }
  const after = await tab.evaluate(distance);
  await tab.call('Network.setBlockedURLs', {urls:[]});
  await toggle();
  await tab.waitFor(button + ".getAttribute('aria-pressed') === 'true'");
  assert.deepEqual([...requests.values()].map(row => row.status), [undefined, 200]);
  await toggle();
  await tab.waitFor(button + ".getAttribute('aria-pressed') === 'false'");
  assert.equal(await tab.evaluate('performance.timeOrigin'), generation);
  await writeFile(output, JSON.stringify({requests:[...requests.values()], metresDisplayed:[before, after],
    reactivated:true, muted:true, samePage:true}, null, 2) + '\n');
} finally {
  await tab.close();
}
