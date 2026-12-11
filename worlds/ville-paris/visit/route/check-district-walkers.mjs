// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';
import {openTab} from './browser-tab.mjs';

const [debug,site,gateway,digest,expected,output]=process.argv.slice(2);
const errors=[];
const {call,evaluate,waitFor,close}=await openTab(debug,(method,p)=>{
  if(method==='Runtime.exceptionThrown') errors.push(p.exceptionDetails.text);
});
try {
  await call('Runtime.enable');
  await call('Page.navigate',{url:site+'/route.html?audit=1&transport=websocket&world='+encodeURIComponent(gateway)});
  await waitFor("!document.querySelector('#join-visit')?.hidden && document.querySelector('#credential')");
  await evaluate("document.querySelector('#join-visit').requestSubmit()");
  await waitFor("window.routeAudit?.loaded()");
  assert.equal(await evaluate("document.querySelector('#door-status').dataset.manifest"),digest);
  const count=Number(expected);
  if(count) {
    await waitFor("routeAudit.district().filter(x=>x.feet && x.clip==='Walk_Loop').length>=30");
    await evaluate('routeAudit.advance(42)');
  } else {
    await pause(1000);
  }
  const first=await evaluate('routeAudit.district()');
  await pause(600);
  const second=await evaluate('routeAudit.district()');
  assert.equal(new Set(second.map(w=>w.id)).size,count);
  assert.equal(new Set(second.map(w=>w.look)).size,count);
  const changed=second.filter(w=>{
    const old=first.find(o=>o.id===w.id);
    assert.deepEqual(w.feet,[w.sdk.x,w.sdk.y,w.sdk.z]);
    return old && BigInt(w.tick)>BigInt(old.tick) && Math.hypot(w.feet[0]-old.feet[0],w.feet[2]-old.feet[2])>.05 &&
      w.clipTime>old.clipTime && w.leg.some((x,i)=>Math.abs(x-old.leg[i])>1e-4);
  });
  const pixels=await evaluate('routeAudit.districtPixels()');
  const visible=second.filter(x=>x.triangles>0);
  if(count) {
    assert.ok(second.every(s=>s.dressed && s.light===(s.appearance.tone===0)));
    assert.ok(second.some(s=>s.appearance.body===0 && s.light),'light male variant');
    assert.ok(changed.length>=24,`moving with articulated clip: ${changed.length}`);
    assert.ok(visible.length>0 && pixels>0,`submitted walkers ${visible.length}, visible pixels ${pixels}`);
    const shot=await call('Page.captureScreenshot',{format:'png'});
    await writeFile(output+'/quay.png',Buffer.from(shot.data,'base64'));
  }
  const requests=await evaluate("performance.getEntriesByType('resource').map(e=>new URL(e.name).pathname)");
  assert.equal(errors.length,0);
  console.log(JSON.stringify({digest,count,changed:changed.length,pixels,visible:visible.map(x=>x.id),
    submittedTriangles:visible.reduce((n,s)=>n+s.triangles,0),first,second,requests},null,2));
} finally {await close();}
