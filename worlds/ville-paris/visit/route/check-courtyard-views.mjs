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
// Append a test-only message handler after the shipped module. Both calls enter
// its own createWalker and Rapier instance, without a server to correct the position.
async function bridgeWorkerCheck(digest) {
  const {openReplay}=await import('/route/content.js');
  const content=await openReplay(new URL('/manifests/'+digest+'.json',location.href));
  const route=await content.json('route'), mesh=await content.json('contact');
  const url='/route/walk-worker.bundle.js';
  const response=await fetch(url);
  if(!response.ok) throw Error('Worker bundle unavailable');
  const bytes=await response.arrayBuffer();
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
  function inspect() {
    self.addEventListener('message',async event=>{
      const {route,mesh}=event.data;
      try {
        const travel=[];
        for(const [sign,x,y,z] of [[-1,-4.2818169593811035,-1.1380323719978331,-22.23834991455078],
                                   [1,-6.401566028594971,-1.1404432010650634,-25.473722457885742]]){
          const w=await createWalker(route,mesh);
          w.reset({x,y,z});
          const target=sign>0 ? route.route[0].xz : event.data.passy;
          const l=Math.hypot(target[0]-x,target[1]-z),dx=(target[0]-x)/l,dz=(target[1]-z)/l;
          let p;
          for(let i=0;i<90;i++) {
            p=w.move(dx*1.4/60,dz*1.4/60);
            if(p.support!=='collider/road')throw Error('Lost road support in worker');
          }
          travel.push((p.x-x)*dx+(p.z-z)*dz);
        }
        self.postMessage({travel});
      } catch(error) {self.postMessage({reason:String(error)});}
    });
  }
  const blob=URL.createObjectURL(new Blob([bytes,'\n;('+inspect.toString()+')()'],{type:'text/javascript'}));
  const worker=new Worker(blob,{type:'module'});
  try {
    const result=new Promise((resolve,reject)=>{
      worker.onmessage=e=>e.data.reason ? reject(Error(e.data.reason)) : resolve(e.data.travel);
      worker.onerror=e=>reject(Error(e.message));
    });
    worker.postMessage({type:'bridgeOracle',route,mesh,passy:(await content.json('courtyard')).passy_xz});
    return {original_bundle_sha256:hash,travel_m:await result};
  } finally {worker.terminate();URL.revokeObjectURL(blob);}
}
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
  const bridgeWorker=await tab.evaluate('('+bridgeWorkerCheck.toString()+')('+JSON.stringify(digest)+')');
  assert(bridgeWorker.travel_m.every(d=>d>1.8 && d<2.2), JSON.stringify(bridgeWorker));
  const receipt={manifest:digest,guidance,bridgeWorker,views:{}};
  for (const [name,[eye,target]] of Object.entries(views)) {
    const bytes=Buffer.from(await tab.evaluate('captureCourt('+JSON.stringify(eye)+','+JSON.stringify(target)+')'),'base64');
    await writeFile(join(output,name+'.png'),bytes);
    receipt.views[name]={eye,target,sha256:createHash('sha256').update(bytes).digest('hex')};
  }
  await writeFile(join(output,'views.json'),JSON.stringify(receipt,null,2)+'\n');
} finally {
  await tab.close();
}
