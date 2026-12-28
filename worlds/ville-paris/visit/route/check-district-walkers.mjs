// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';
import {openTab} from './browser-tab.mjs';

const [debug,site,gateway,digest,expected,output]=process.argv.slice(2);
const farAnimation=process.env.OSAGE_FAR_WALKERS==='1';
const errors=[];
const {call,evaluate,waitFor,close}=await openTab(debug,(method,p)=>{
  if(method==='Runtime.exceptionThrown') errors.push(p.exceptionDetails.text);
});
try {
  await call('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
  await call('Runtime.enable');
  const query=new URLSearchParams({audit:'1',transport:'websocket',world:gateway});
  if(farAnimation)query.set('walker-animation','far-20hz');
  await call('Page.navigate',{url:site+'/route.html?'+query});
  await waitFor("!document.querySelector('#join-visit')?.hidden && document.querySelector('#credential')");
  await evaluate("document.querySelector('#join-visit').requestSubmit()");
  await waitFor("window.routeAudit?.loaded()");
  await evaluate("document.querySelector('#walk').style.cssText='position:fixed;inset:0;width:1280px;height:720px;max-width:none;z-index:1000';true");
  assert.equal(await evaluate("document.querySelector('#door-status').dataset.manifest"),digest);
  const count=Number(expected);
  let first,second,cadence;
  if(count) {
    await waitFor("routeAudit.district().filter(x=>x.feet && x.clip==='Walk_Loop').length>=30");
    await evaluate('routeAudit.advance(42)');
    first=await evaluate('routeAudit.district()');
    if(farAnimation) {
      const anchor=first[0].feet;
      const nearEye=[anchor[0],anchor[1]+1.65,anchor[2]];
      await evaluate(`routeAudit.setEye(${JSON.stringify(nearEye)})`);
      const nearBefore=await evaluate('routeAudit.district()');
      const nearClock=await evaluate('({frames:routeAudit.frameCount(),time:performance.now()})');
      await pause(600);
      const nearAfter=await evaluate('routeAudit.district()');
      const nearEnd=await evaluate('({frames:routeAudit.frameCount(),time:performance.now()})');
      const mean=values=>values.reduce((sum,n)=>sum+n,0)/values.length;
      const near=nearBefore.map(w=>({w,after:nearAfter.find(n=>n.id===w.id)}));
      const nearDeltas=near.map(x=>x.after.evaluations-x.w.evaluations);
      await evaluate(`routeAudit.setEye(${JSON.stringify([anchor[0]+80,anchor[1]+1.65,anchor[2]])})`);
      const farBefore=await evaluate('routeAudit.district()');
      const farClock=await evaluate('({frames:routeAudit.frameCount(),time:performance.now()})');
      await pause(600);
      const farAfter=await evaluate('routeAudit.district()');
      const farEnd=await evaluate('({frames:routeAudit.frameCount(),time:performance.now()})');
      const far=farBefore.map(w=>({w,after:farAfter.find(n=>n.id===w.id)}));
      const farDeltas=far.map(x=>x.after.evaluations-x.w.evaluations);
      assert(nearBefore.every(w=>w.animationDistance<32 && w.skeletonNear),'browser near rig state');
      assert(farBefore.every(w=>w.animationDistance>40 && !w.skeletonNear),'browser far rig state');
      cadence={nearMixerEvaluations:mean(nearDeltas),farMixerEvaluations:mean(farDeltas),
        nearAnimationFrames:nearEnd.frames-nearClock.frames,farAnimationFrames:farEnd.frames-farClock.frames,
        nearDurationMs:nearEnd.time-nearClock.time,farDurationMs:farEnd.time-farClock.time,
        nearDeltas,farDeltas};
      if(cadence.nearAnimationFrames/(cadence.nearDurationMs/1000)>=20)
        assert(cadence.farMixerEvaluations<cadence.nearMixerEvaluations*.9,
          `far mixer cadence ${cadence.farMixerEvaluations} vs near ${cadence.nearMixerEvaluations}`);
      await evaluate('routeAudit.setEye(null)');
      first=nearBefore;second=nearAfter;
    }
  } else {
    await pause(1000);
  }
  first??=await evaluate('routeAudit.district()');
  second??=await (async()=>{await pause(600);return evaluate('routeAudit.district()');})();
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
    const anchor=visible.length?second.find(x=>x.id===visible[0].id).feet:second[0].feet;
    await evaluate(`routeAudit.setView(${JSON.stringify([anchor[0]+1.6,anchor[1]+1.45,anchor[2]+2.1])},${JSON.stringify([anchor[0],anchor[1]+.78,anchor[2]])})`);
    await evaluate('routeAudit.freezeWalkers(true);routeAudit.district()');
    await mkdir(output,{recursive:true});
    await evaluate('routeAudit.contactShadows(false);routeAudit.district()');
    const before=Buffer.from((await call('Page.captureScreenshot',{format:'png'})).data,'base64');
    assert.equal(before.readUInt32BE(16),1280);assert.equal(before.readUInt32BE(20),720);
    await writeFile(output+'/walker-contact-before.png',before);
    await evaluate('routeAudit.contactShadows(true);routeAudit.district()');
    const after=Buffer.from((await call('Page.captureScreenshot',{format:'png'})).data,'base64');
    assert.equal(after.readUInt32BE(16),1280);assert.equal(after.readUInt32BE(20),720);
    await writeFile(output+'/walker-contact-after.png',after);
    const contactShadowComparison=await evaluate('routeAudit.compareContactShadows()');
    assert(contactShadowComparison.changedPixels>0,'contact shadow changed no framebuffer pixels');
    assert.equal(contactShadowComparison.addedDrawCalls,1,'contact shadows must add one instanced draw');
    await writeFile(output+'/contact-shadow-comparison.json',JSON.stringify(contactShadowComparison,null,2)+'\n');
  }
  const requests=await evaluate("performance.getEntriesByType('resource').map(e=>new URL(e.name).pathname)");
  assert.equal(errors.length,0);
  console.log(JSON.stringify({digest,count,changed:changed.length,pixels,cadence,visible:visible.map(x=>x.id),
    contactShadowComparison:count?JSON.parse(await (await import('node:fs/promises')).readFile(output+'/contact-shadow-comparison.json','utf8')):null,
    submittedTriangles:visible.reduce((n,s)=>n+s.triangles,0),first,second,requests},null,2));
} finally {await close();}
