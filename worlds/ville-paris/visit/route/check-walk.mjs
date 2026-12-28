// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// node check-walk.mjs <CDP base> <visit base as seen by the browser> <output JSON>
import {writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

import {summarizeWalk, assertSupportedWalk} from './walk-trace.mjs';

const [debug, site, output] = process.argv.slice(2);
const pause = ms => new Promise(ok=>setTimeout(ok,ms));
const receipt = {browser:(await (await fetch(debug+'/json/version')).json()).Browser, trials:{}};

async function trial(delayed) {
  const target=await (await fetch(debug+'/json/new?about:blank',{method:'PUT'})).json();
  const wsUrl=new URL(target.webSocketDebuggerUrl);
  wsUrl.host=new URL(debug).host;
  const ws=new WebSocket(wsUrl);
  await new Promise((ok,fail)=>{ws.onopen=ok;ws.onerror=fail});
  const pending=new Map();
  let sequence=0, intercepted, interceptedTime;
  ws.onmessage=({data})=>{
    const event=JSON.parse(data);
    if (event.method==='Fetch.requestPaused') {
      intercepted=event.params.requestId;
      interceptedTime=performance.now();
    }
    if (!event.id) return;
    const [ok,fail]=pending.get(event.id);
    pending.delete(event.id);
    event.error ? fail(Error(JSON.stringify(event.error))) : ok(event.result);
  };
  function call(method,params={}) {
    return new Promise((ok,fail)=>{
      pending.set(++sequence,[ok,fail]);
      ws.send(JSON.stringify({id:sequence,method,params}));
    });
  }
  async function evaluate(expression) {
    const response=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    return response.result.value;
  }
  try {
    await call('Network.enable');
    await call('Network.setCacheDisabled',{cacheDisabled:true});
    if (delayed) await call('Fetch.enable',{patterns:[{urlPattern:'*/route/data/route.glb',requestStage:'Request'}]});
    await call('Page.navigate',{url:site+'/route.html?audit=1'});
    let ready=false;
    for(let i=0;i<120;i++){
      const error=await evaluate('window.routeLoadError');
      if(error) throw Error(error);
      ready=await evaluate('Boolean(window.routeAudit)');
      if(ready) break;
      await pause(250);
    }
    assert(ready,'Route did not initialise');
    const fixture=await evaluate('routeAudit.fixture');
    let publication={at_tick:0,distance_m:0,held_wall_ms:0};
    if(delayed){
      for(let i=0;i<50 && !intercepted;i++) await pause(50);
      assert(intercepted,'Visual GLB was not intercepted');
      const checkpoint=await evaluate('routeAudit.advance('+fixture.stops[5].distance_m+')');
      assert(!checkpoint.visual && checkpoint.support==='collider/quay','Must reach the quay before the visual response');
      await call('Fetch.continueRequest',{requestId:intercepted});
      publication={at_tick:checkpoint.ticks,distance_m:checkpoint.travelled,held_wall_ms:Math.round(performance.now()-interceptedTime)};
    }
    await evaluate('routeAudit.ready()');
    const end=await evaluate('routeAudit.advance('+fixture.end+')');
    const stats=await evaluate('('+summarizeWalk.toString()+')(routeAudit.trace(),routeAudit.fixture)');
    const result={scene:fixture.digest,rapier:fixture.rapier,ticks:end.ticks,end,publication,...stats};
    if (!delayed) {
      // Remove only the receiving support in a disposable world. The replay must fall.
      result.missing_quay_control=await evaluate(`(async()=>{
        const {createWalker,pointOnRoute,speed,stepTime}=await import('/route/walker.js');
        const path=await (await fetch('/route/data/route-path.json')).json();
        const mesh=await (await fetch('/route/data/contact.json')).json();
        mesh.shapes=mesh.shapes.filter(s=>s.name!=='collider/quay');
        const walker=await createWalker(path,mesh);
        let d=0, first=null, sample;
        while(d<path.handoff_m+6) {
          const next=d+speed*stepTime;
          const a=pointOnRoute(path,d), b=pointOnRoute(path,next);
          sample=walker.move(b[0]-a[0],b[1]-a[1]);
          if(!sample.support && first===null) first=next;
          d=next;
        }
        return {lost_support_at_m:first,final_foot_y_m:sample.y,final_support:sample.support};
      })()`);
      assert(result.missing_quay_control.lost_support_at_m !== null);
      assert.equal(result.missing_quay_control.final_support,null);
      // Exercise the same application without the deterministic input driver.
      await call('Page.navigate',{url:site+'/route.html'});
      let loaded=false;
      for(let i=0;i<90;i++){
        loaded=await evaluate("location.search==='' && document.querySelector('#status')?.textContent==='Façade et quartier chargés.'");
        if(loaded) break;
        await pause(300);
      }
      assert(loaded,'Interactive walker did not render the district');
      await evaluate("document.querySelector('#walk').focus()");
      const key={code:'ArrowUp',key:'ArrowUp',windowsVirtualKeyCode:38};
      await call('Input.dispatchKeyEvent',{type:'keyDown',...key});
      await pause(2400);
      await call('Input.dispatchKeyEvent',{type:'keyUp',...key});
      result.manual_keyboard=await evaluate("({distance:document.querySelector('#distance').value, support:document.querySelector('#surface').textContent})");
      assert(parseInt(result.manual_keyboard.distance,10)>0 && result.manual_keyboard.support==='Chaussée du pont');
    }
    return result;
  } finally {
    ws.close();
    await fetch(debug+'/json/close/'+target.id);
  }
}
receipt.trials.ordinary=await trial(false);
receipt.trials.delayed=await trial(true);
const {ordinary,delayed}=receipt.trials;
receipt.identical_physics=ordinary.trace_sha256===delayed.trace_sha256;
await writeFile(output,JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt));
assert(receipt.identical_physics,'Physical replay diverged');
assert.equal(ordinary.input_sha256,delayed.input_sha256,'Walking input diverged');
for (const result of Object.values(receipt.trials)) assertSupportedWalk(result);
assert(ordinary.without_visual_ticks===0 && delayed.without_visual_ticks===delayed.publication.at_tick);
