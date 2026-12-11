// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Photograph the loaded visit at reproducible eye positions using its renderer and lights.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {openTab} from './browser-tab.mjs';

const [debug,site,digest,output] = process.argv.slice(2);
const views = {
  street:[[121.2,1.77,154.5],[132.9,1.7,142.14]],
  passage:[[127,1.77,149],[132.9,2.1,142.14]],
  court:[[132.93,1.77,142.14],[125,2.4,152]],
  courtyardWall:[[132.93,1.77,142.14],[135.1,3.6,139.2]],
};
const tab = await openTab(debug);
try {
  await tab.call('Page.enable');
  await tab.call('Emulation.setDeviceMetricsOverride',{width:1024,height:768,deviceScaleFactor:1,mobile:false});
  await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:`(() => {
    const dev=window.__THREE_DEVTOOLS__=new EventTarget();
    dev.addEventListener('observe',({detail:renderer})=>{
      if(!renderer.isWebGLRenderer)return;
      const render=renderer.render;
      renderer.render=function(scene,camera) {
        if(camera.isPerspectiveCamera) window.captureCourt=(eye,target)=>{
          const copy=camera.clone();
          copy.position.fromArray(eye);
          copy.lookAt(...target);
          copy.updateMatrixWorld();
          render.call(renderer,scene,copy);
          return renderer.domElement.toDataURL('image/png').split(',')[1];
        };
        return render.apply(this,arguments);
      };
    });
  })()`});
  await tab.call('Page.navigate',{url:site+'/route.html?manifest=/manifests/'+digest+'.json'});
  await tab.waitFor("document.querySelector('#status')?.textContent.includes('quartier charg') && typeof captureCourt==='function'");
  const guidance=await tab.evaluate("document.querySelector('#courtyard-guidance')?.textContent");
  assert.match(guidance,/Cour de Grenelle/);
  const receipt={manifest:digest,guidance,views:{}};
  for (const [name,[eye,target]] of Object.entries(views)) {
    const bytes=Buffer.from(await tab.evaluate('captureCourt('+JSON.stringify(eye)+','+JSON.stringify(target)+')'),'base64');
    await writeFile(join(output,name+'.png'),bytes);
    receipt.views[name]={eye,target,sha256:createHash('sha256').update(bytes).digest('hex')};
  }
  await writeFile(join(output,'views.json'),JSON.stringify(receipt,null,2)+'\n');
} finally {
  await tab.close();
}
