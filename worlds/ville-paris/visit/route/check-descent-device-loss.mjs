// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Use the same debugger, origins, references and output directory as check-web-descent.mjs.
import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {openTab} from './browser-tab.mjs';
import {capture,checkAdapter} from './check-descent-scene.mjs';

const [debug,site,manifest,references,out] = process.argv.slice(2);
const fixture=JSON.parse(await readFile(references));
const exceptions=[];
const tab=await openTab(debug,(method,event)=>{
  if (method==='Runtime.exceptionThrown') exceptions.push(event.exceptionDetails.exception?.description ?? event.exceptionDetails.text);
});

// Count calls to the real Wasm exports across the handoff. Restarting an identical
// trajectory could otherwise produce an identical final contact and screenshot.
function observe() {
  const trial=window.lossTrial={starts:0,steps:0,instances:0,devices:0,indirect:0,errors:[]};
  const instantiate=WebAssembly.instantiateStreaming;
  WebAssembly.instantiateStreaming=async function(...args) {
    const result=await instantiate.apply(this,args), exports=result.instance.exports;
    if (!exports.load_contacts) return result;
    trial.instances++;
    return {...result,instance:{exports:{...exports,
      start(...args) {trial.starts++; return exports.start(...args);},
      advance() {trial.steps++; return exports.advance();}
    }}};
  };
  const request=GPUAdapter.prototype.requestDevice;
  GPUAdapter.prototype.requestDevice=async function(...args) {
    const device=await request.apply(this,args);
    trial.devices++;
    trial.adapter={architecture:this.info.architecture,vendor:this.info.vendor,fallback:this.info.isFallbackAdapter};
    window.destroyReplayDevice=()=>{trial.cut=trial.steps; device.destroy();};
    device.lost.then(info=>{trial.reason=info.reason;});
    device.addEventListener('uncapturederror',e=>trial.errors.push(e.error.message));
    return device;
  };
  for (const method of ['drawIndirect','drawIndexedIndirect']) {
    const original=GPURenderPassEncoder.prototype[method];
    GPURenderPassEncoder.prototype[method]=function(...args) {
      trial.indirect++;
      return original.apply(this,args);
    };
  }
}

async function run(route,cut) {
  const expected=fixture.routes[route], mode=cut?'loss':'control';
  const url=new URL('/descent.html',site);
  url.search=new URLSearchParams({manifest,route,audit:'1'});
  if (cut) url.searchParams.set('renderer','webgpu');
  if (fixture.pages) url.searchParams.set('pages',new URL('/pages/'+fixture.pages.index,manifest).href);
  await tab.call('Page.navigate',{url:url.href});
  await tab.waitFor("!!document.querySelector('canvas')");
  await tab.evaluate(`(() => {
    const canvas=document.querySelector('canvas');
    canvas.style.setProperty('width','1280px','important');
    canvas.style.setProperty('height','720px','important');
    document.querySelector('main').style.padding='0';
    document.documentElement.style.overflow='hidden';
  })()`);
  if (cut) {
    await tab.waitFor("window.lossTrial?.steps>=180 && lossTrial.indirect>0");
    const cutAt=await tab.evaluate('destroyReplayDevice(), lossTrial.cut');
    assert(cutAt>=180 && cutAt<expected.tick,'device loss must precede contact');
    await tab.waitFor("document.body.innerText.includes('WebGPU indisponible')");
  }
  const deadline=Date.now()+Math.max(90000,8000*expected.ticks/fixture.tick_hz);
  while (!await tab.evaluate("!!document.querySelector('canvas')?.dataset.result || !!document.querySelector('#status')?.dataset.failed")) {
    assert.deepEqual(exceptions,[]);
    assert(Date.now()<deadline,'timeout waiting for '+route+' '+mode);
    await sleep(150);
  }
  const state=await tab.evaluate(`({status:document.querySelector('#status').textContent,
    result:JSON.parse(document.querySelector('canvas').dataset.result??'null'),trial:lossTrial})`);
  const {result,trial}=state;
  assert(result,state.status);
  assert.equal(result.route,route);
  assert.equal(result.manifest,fixture.manifest);
  assert.equal(result.backend,'webgl2');
  assert.equal(result.tick,expected.ticks);
  assert.equal(trial.starts,1);
  assert.equal(trial.instances,1);
  assert.equal(trial.steps,expected.ticks);
  assert.equal(trial.devices,cut?1:0);
  if (cut) {
    assert.equal(trial.reason,'destroyed');
    checkAdapter(fixture.graphics,trial.adapter);
  }
  assert.deepEqual(trial.errors,[]);
  assert.equal(result.firstContact.tick,expected.tick);
  assert.equal(result.firstContact.surface,'collider/'+expected.support);
  assert(Math.hypot(...result.firstContact.point.map((v,i)=>v-expected.point[i]))<=.01);
  const screenshot=await capture(tab,out,route+'-device-'+mode);
  checkAdapter(fixture.graphics,screenshot.renderer);
  return {result,trial,screenshot};
}

try {
  await tab.call('Runtime.enable');
  await tab.call('Page.enable');
  await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:'('+observe.toString()+')()'});
  await tab.call('Emulation.setDeviceMetricsOverride',{width:1280,height:880,deviceScaleFactor:1,mobile:false});
  await tab.call('Page.bringToFront');
  const routes={};
  for (const id of ['rail','roof']) {
    const loss=await run(id,true), control=await run(id,false);
    for (const key of ['firstContact','tick','eye','aim','viewport','triangles']) {
      assert.deepEqual(loss.result[key],control.result[key],id+' '+key);
    }
    if (fixture.pages) {
      assert.deepEqual(loss.result.visualPages.errors,[]);
      assert.deepEqual(loss.result.visualPages.residentTiles.map(x=>x.join('/')).sort(),
        control.result.visualPages.residentTiles.map(x=>x.join('/')).sort());
    }
    assert.equal(loss.screenshot.sha256,control.screenshot.sha256,id+' image differs after recovery');
    routes[id]={loss,control};
    await writeFile(join(out,'device-loss-'+id+'.json'),JSON.stringify(routes[id],null,2)+'\n');
  }
  assert.deepEqual(exceptions,[]);
  console.log(JSON.stringify({routes}));
} finally {
  await tab.close();
}
