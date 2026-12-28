// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Local counterbalanced browser measurement for the motion-resolution option.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {openTab} from './browser-tab.mjs';

const [site,out,variantPath]=process.argv.slice(2);
assert(site && out,'usage: node bench-motion-resolution.mjs http://127.0.0.1:18765/route.html OUT.json [VIEWPORT_CLIENT.js]');
const clientURL=new URL('/route/client.js',site).href;
const sourceResponse=await fetch(clientURL);
assert(sourceResponse.ok,'Could not read served route client');
const baseline=Buffer.from(await sourceResponse.arrayBuffer());
const variant=variantPath && await readFile(variantPath);
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const sequence=variant ? ['full','resize','viewport','viewport','resize','full'] : ['full','resize','resize','full'];
const profile=await mkdtemp(join(tmpdir(),'osage-motion-ab-'));
const browser=spawn(process.env.CHROMIUM??'chromium',[
  '--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking',
  '--disable-component-update','--no-first-run','--disable-extensions','--disable-sync',
  '--use-gl=angle','--use-angle=swiftshader','--enable-webgl','--remote-debugging-port=0',
  '--user-data-dir='+profile,'about:blank'
],{stdio:'ignore'});
const walkMs=8500, stopMs=1400, onsetMs=500;
const round=n=>Math.round(n*100)/100;
let tab,quality,interceptError;
function sampleMotion(holdAfterStopMs) {
  const canvas=document.querySelector('#walk'), distance=document.querySelector('#distance');
  const rows=[],keys={};
  window.__motionCapture={rows,keys,done:false};
  function captureKey(event) {
    if (event.code==='KeyW' && event.isTrusted && !event.repeat) {
      keys[event.type]={t:performance.now(),eventTime:event.timeStamp};
    }
  }
  window.addEventListener('keydown',captureKey,true);
  window.addEventListener('keyup',captureKey,true);
  function sample(t) {
    const rect=canvas.getBoundingClientRect();
    const crop=canvas.style.objectViewBox.match(/^inset\((\d+)px (\d+)px 0px(?: 0px)?\)$/);
    rows.push({t,sampledAt:performance.now(),backing:[canvas.width,canvas.height],
      rendered:crop ? [canvas.width-Number(crop[2]),canvas.height-Number(crop[1])] : [canvas.width,canvas.height],
      css:[rect.width,rect.height],distance:distance.value});
    if (keys.keyup && t>=keys.keyup.t+holdAfterStopMs) {
      window.removeEventListener('keydown',captureKey,true);
      window.removeEventListener('keyup',captureKey,true);
      window.__motionCapture.done=true;
    } else {
      requestAnimationFrame(sample);
    }
  }
  requestAnimationFrame(sample);
  return true;
}
function intervals(rows) {
  return rows.slice(1).map(({t},i)=>({t,ms:t-rows[i].t}));
}
function windowStats(series, after, before=Infinity) {
  const selected=series.filter(({t})=>t>=after && t<before);
  assert(selected.length>0,'Missing rAF intervals in measurement window');
  const durations=selected.map(({ms})=>ms).sort((a,b)=>a-b);
  const largest=selected.reduce((a,b)=>b.ms>a.ms ? b : a);
  return {count:durations.length,mean_fps:round(1000*durations.length/durations.reduce((a,b)=>a+b,0)),
    p95_ms:round(durations[Math.ceil(durations.length*.95)-1]),max_ms:round(largest.ms),
    max_ends_after_ms:round(largest.t-after)};
}
try {
  let port;
  for(let i=0;i<200&&!port;i++){
    try{port=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]}
    catch(e){if(e.code!=='ENOENT')throw e;await pause(50)}
  }
  assert(port,'Chromium DevTools endpoint did not start');
  tab=await openTab('http://127.0.0.1:'+port,(method,params)=>{
    if (method!=='Fetch.requestPaused') return;
    const body=quality==='viewport' ? variant : baseline;
    tab.call('Fetch.fulfillRequest',{requestId:params.requestId,responseCode:200,
      responseHeaders:[{name:'Content-Type',value:'text/javascript'},{name:'Cache-Control',value:'no-store'}],
      body:body.toString('base64')}).catch(error=>{interceptError=error});
  });
  await tab.call('Fetch.enable',{patterns:[{urlPattern:clientURL}]});
  await tab.call('Emulation.setDeviceMetricsOverride',{width:1280,height:800,deviceScaleFactor:1,mobile:false});
  const ready="!document.querySelector('#start')?.disabled && document.querySelector('#status')?.textContent==='Façade et quartier chargés.'";
  const runs=[];
  let reference;
  for(const [i,pass] of sequence.entries()){
    quality=pass;
    const reduced=quality!=='full';
    await tab.call('Page.navigate',{url:site});
    await tab.waitFor(ready);
    if (interceptError) throw interceptError;
    await pause(2000);
    const setup=await tab.evaluate(`(()=>{
      const box=document.querySelector('#motion-quality');
      box.checked=${reduced};box.dispatchEvent(new Event('change',{bubbles:true}));
      const c=document.querySelector('#walk'),r=c.getBoundingClientRect(),gl=c.getContext('webgl2');
      const debug=gl.getExtension('WEBGL_debug_renderer_info');
      return {checked:box.checked,css:[r.width,r.height],dpr:devicePixelRatio,canvas:[c.width,c.height],
        renderer:debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL),userAgent:navigator.userAgent};
    })()`);
    assert.equal(setup.checked,reduced);
    assert.match(setup.renderer,/SwiftShader/);
    reference??=setup;
    assert.deepEqual(setup.css,reference.css,'CSS canvas size changed between passes');
    assert.deepEqual(setup.canvas,reference.canvas,'Initial backing size changed between passes');
    assert.equal(setup.dpr,1);
    const focus=await tab.evaluate("(()=>{const c=document.querySelector('#walk');c.scrollIntoView({block:'center'});const r=c.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
    await tab.call('Input.dispatchMouseEvent',{type:'mouseMoved',...focus});
    await tab.call('Input.dispatchMouseEvent',{type:'mousePressed',...focus,button:'left',clickCount:1});
    await tab.call('Input.dispatchMouseEvent',{type:'mouseReleased',...focus,button:'left',clickCount:1});
    assert.equal(await tab.evaluate("document.activeElement===document.querySelector('#walk')"),true,'canvas did not receive real pointer focus');
    const key={key:'w',code:'KeyW',windowsVirtualKeyCode:87};
    await tab.evaluate('('+sampleMotion.toString()+')('+stopMs+')');
    await tab.waitFor('window.__motionCapture.rows.length>=2');
    await tab.call('Input.dispatchKeyEvent',{...key,type:'keyDown'});
    await pause(walkMs);
    await tab.call('Input.dispatchKeyEvent',{...key,type:'keyUp'});
    await tab.waitFor('window.__motionCapture.done');
    const {keys,rows}=await tab.evaluate('window.__motionCapture');
    const begin=keys.keydown.t,end=keys.keyup.t;
    const first=rows[0],last=rows.at(-1);
    const motionPixels=setup.canvas.map(dimension=>Math.floor(dimension*.65));
    const down=reduced && rows.find(row=>row.rendered.join()===motionPixels.join());
    const restore=rows.find(row=>row.t>=end && row.rendered.join()===setup.canvas.join());
    const actualSizes=[...new Set(rows.map(row=>row.rendered.join('x')))];
    const backingSizes=[...new Set(rows.map(row=>row.backing.join('x')))];
    assert.match(first.distance,/^0 m /,'Walking did not start from the route origin');
    assert.notEqual(last.distance,first.distance,'W/KeyW did not move the visitor');
    assert.deepEqual(actualSizes,reduced ? [setup.canvas.join('x'),motionPixels.join('x')] : [setup.canvas.join('x')]);
    assert.deepEqual(backingSizes,quality==='resize' ? actualSizes : [setup.canvas.join('x')]);
    assert(rows.every(row=>row.css.join()===setup.css.join()),'CSS canvas resized during a measurement');
    assert(restore && last.rendered.join()===setup.canvas.join(),'Full resolution did not return after key release');
    const series=intervals(rows);
    runs.push({order:i+1,quality,setup,walk:windowStats(series,begin,end),
      first_500_ms:windowStats(series,begin,begin+onsetMs),after_release:windowStats(series,end),
      first_reduced_after_keydown_ms:down ? round(down.t-begin) : null,
      first_full_after_keyup_ms:reduced ? round(restore.t-end) : null,
      steady_walk:windowStats(series,begin+onsetMs,end),measured_key_hold_ms:round(end-begin),
      initial_distance:first.distance,final_distance:last.distance,actualSizes,backingSizes,keys,rows});
    const {rows: samples,...summary}=runs.at(-1);
    console.log(JSON.stringify(summary));
    await pause(350);
  }
  const receipt={schema:2,created_at:new Date().toISOString(),site,sequence,
    client_sha256:{baseline:sha256(baseline),viewport:variant ? sha256(variant) : null},
    browser:'One private Chromium headless process, ANGLE SwiftShader. CDP serves the recorded route client for each pass.',
    viewport_css:reference.css,device_pixel_ratio:1,target_key_hold_ms:walkMs,stop_observation_ms:stopMs,
    notes:['rAF frame intervals end at the recorded rAF timestamp; the interval straddling a keyboard event belongs to the window it ends in.',
      'The first 500 ms window starts at the observed trusted keydown. Each series retains long intervals. CSS crops report the configured render region.',
      'Walk distance is the page output rounded to whole metres. SwiftShader results apply to this software-rendered run.'],runs};
  await mkdir(dirname(out),{recursive:true});
  await writeFile(out,JSON.stringify(receipt,null,2)+'\n');
} finally {
  await tab?.close().catch(()=>{});
  browser.kill('SIGTERM');
  await pause(200);
  await rm(profile,{recursive:true,force:true});
}
