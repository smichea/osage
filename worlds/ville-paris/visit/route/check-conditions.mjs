// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';

import {openTab} from './browser-tab.mjs';

const [debug, site, digest, output] = process.argv.slice(2);
function observe() {
  const tools = window.__THREE_DEVTOOLS__ = new EventTarget();
  tools.addEventListener('observe', ({detail: r}) => {
    if (!r.isWebGLRenderer) return;
    const render = r.render, frames = new Map();
    let eye, target, pending;
    window.locate = (e, t) => {
      eye = e;
      target = t;
    };
    window.take = (name, off) => new Promise(resolve => {
      pending = {name, off, resolve};
    });
    window.difference = (a, b) => {
      const left = frames.get(a), right = frames.get(b);
      let count = 0, sum = 0;
      for (let i = 0; i < left.length; i += 4) {
        const d = Math.max(...[0, 1, 2].map(k => Math.abs(left[i + k] - right[i + k])));
        if (d >= 8) count++;
        sum += d;
      }
      return {pixels: left.length / 4, changed_rgb8: count, mean_max_delta: sum / (left.length / 4)};
    };
    r.render = function(scene, camera) {
      if (!camera.isPerspectiveCamera) return render.apply(this, arguments);
      if (!camera.userData.pinned) {
        const set = camera.position.set;
        camera.position.set = function(x, y, z) {
          return eye ? set.call(this, ...eye) : set.call(this, x, y, z);
        };
        camera.userData.pinned = true;
      }
      if (eye) camera.lookAt(...target);
      const shot = pending;
      pending = undefined;
      const lamps = scene.children.filter(o => o.name === 'courtyard-lantern');
      const saved = lamps.map(o => o.intensity);
      if (shot?.off) lamps.forEach(o => o.intensity = 0);
      render.apply(this, arguments);
      if (!shot) return;
      const gl = r.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      const bytes = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
      frames.set(shot.name, bytes);
      const rain = scene.getObjectByName('visit-rain');
      let roadRoughness;
      scene.traverse(node => {
        if (node.userData.name === 'collider/road')
          node.traverse(mesh => {
            if (mesh.isMesh) roadRoughness = mesh.material.roughness;
          });
      });
      lamps.forEach((o, i) => o.intensity = saved[i]);
      shot.resolve({
        eye: camera.position.toArray(),
        rotation: camera.quaternion.toArray(),
        width: w,
        height: h,
        roadRoughness,
        lamps: lamps.map(o => ({xyz: o.position.toArray(), visible: o.visible, intensity: o.intensity})),
        drops: rain?.visible ? rain.userData.rainColumns : 0,
        splashSegments: rain?.visible ? (rain.geometry.drawRange.count - 2 * rain.userData.rainColumns) / 2 :
                                        0,
        png: r.domElement.toDataURL('image/png').split(',')[1]
      });
    };
  });
}

const tab = await openTab(debug);
try {
  await tab.call('Page.enable');
  await tab.call(
      'Emulation.setDeviceMetricsOverride', {width: 780, height: 640, deviceScaleFactor: 1, mobile: false});
  await tab.call('Page.addScriptToEvaluateOnNewDocument', {source: '(' + observe.toString() + ')()'});
  await tab.call(
      'Page.navigate', {url: site + '/route.html?condition=night&manifest=/manifests/' + digest + '.json'});
  await tab.waitFor(
      'document.querySelector(\'#status\')?.textContent.includes(\'quartier charg\') && typeof take===\'function\'');
  assert.equal(await tab.evaluate('document.querySelector(\'#visit-condition\').value'), 'night');
  const expectedLamps = await tab.evaluate(`(async()=>{
    const manifest=await (await fetch('/manifests/'+${JSON.stringify(digest)}+'.json')).json();
    const court=await (await fetch('/'+manifest.files.courtyard.path)).json();
    return court.dressing ? 2 : 0;
  })()`);
  const receipt = {manifest: digest, expectedLamps, views: {}, comparisons: {}};
  for (const [view, eye, target] of [
           ['entrance', [121.2, 1.77, 154.5], [125.3, 1.52, 151.6]],
           ['court', [132.93, 1.77, 142.14], [135.1, 3.6, 139.2]]]) {
    await tab.evaluate('locate(' + JSON.stringify(eye) + ',' + JSON.stringify(target) + ')');
    for (const [label, mode, off] of [
             ['day', 'day'], ['rain', 'rain'], ['rain-later', 'rain'], ['night', 'night'],
             ['unlit', 'night', true], ['restored', 'day']]) {
      await tab.evaluate(
          '(()=>{const s=document.querySelector(\'#visit-condition\');s.value=\'' + mode +
          '\';s.dispatchEvent(new Event(\'change\'));})()');
      await tab.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      const name = view + '-' + label,
            {png, ...shot} = await tab.evaluate('take(' + JSON.stringify(name) + ',' + Boolean(off) + ')');
      assert.deepEqual(shot.eye, eye);
      assert.equal(shot.lamps.length, expectedLamps);
      assert(shot.lamps.every(o => o.visible === (mode === 'night') && o.intensity > 0));
      assert(Number.isFinite(shot.roadRoughness));
      if (mode === 'rain') assert(shot.roadRoughness < receipt.views[view + '-day'].roadRoughness);
      assert.equal(shot.drops > 0, mode === 'rain');
      assert.equal(shot.splashSegments > 0, mode === 'rain');
      await writeFile(join(output, name + '.png'), Buffer.from(png, 'base64'));
      receipt.views[name] = shot;
    }
    for (const [a, b, min] of [
             ['day', 'night', .1], ['day', 'rain', .05], ['rain', 'rain-later', .00015],
             ['day', 'restored', 0],
             ...(view === 'entrance' ? [['night', 'unlit', expectedLamps ? .005 : 0]] : [])]) {
      const x = view + '-' + a, y = view + '-' + b;
      const d = await tab.evaluate('difference(' + JSON.stringify(x) + ',' + JSON.stringify(y) + ')');
      receipt.comparisons[x + '/' + b] = d;
      assert.deepEqual(receipt.views[x].rotation, receipt.views[y].rotation);
      assert(min ? d.changed_rgb8 / d.pixels > min : d.mean_max_delta === 0, JSON.stringify({x, y, d, min}));
    }
  }
  await tab.call('Emulation.setEmulatedMedia', {features: [{name:'prefers-reduced-motion',value:'reduce'}]});
  await tab.evaluate(`(()=>{const s=document.querySelector('#visit-condition');s.value='rain';s.dispatchEvent(new Event('change'));})()`);
  for(const name of ['quiet-a','quiet-b']) {
    await tab.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    const {png,...shot}=await tab.evaluate('take('+JSON.stringify(name)+',false)');
    assert(shot.drops>0 && shot.splashSegments>0);
    await writeFile(join(output,name+'.png'),Buffer.from(png,'base64'));
  }
  receipt.comparisons.reducedMotion=await tab.evaluate("difference('quiet-a','quiet-b')");
  assert.equal(receipt.comparisons.reducedMotion.mean_max_delta,0);
  await writeFile(join(output, 'conditions.json'), JSON.stringify(receipt, null, 2) + '\n');
} finally {
  await tab.close();
}
