// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// node check-web-cadence.mjs CDP_BASE VISIT_BASE OUTPUT_PREFIX [WORLD_GATEWAY]
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, readdir, writeFile} from 'node:fs/promises';
import {loadavg} from 'node:os';
import {setTimeout as sleep} from 'node:timers/promises';

const [debug, site, prefix, gateway] = process.argv.slice(2);
if (!prefix) throw Error('Supply a private Chromium debugging endpoint, visit site and output prefix.');
const hash = data => createHash('sha256').update(data).digest('hex');

async function connect(url, onEvent = () => {}) {
  const ws = new WebSocket(url);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
  const pending = new Map();
  let sequence = 0;
  ws.onclose = () => {
    for (const [,fail] of pending.values()) fail(Error('Debugging connection closed'));
    pending.clear();
  };
  ws.onmessage = ({data}) => {
    const event = JSON.parse(data);
    if (!event.id) return onEvent(event);
    const [ok, fail] = pending.get(event.id);
    pending.delete(event.id);
    if (event.error) fail(Error(JSON.stringify(event.error))); else ok(event.result);
  };
  return {
    call(method, params = {}) {
      return new Promise((ok, fail) => {
        pending.set(++sequence, [ok, fail]);
        ws.send(JSON.stringify({id:sequence, method, params}));
      });
    },
    close() { ws.close(); },
  };
}

// Linux DRM fdinfo counts engine time per open GPU client. Duplicated file
// descriptors share a client ID; count its render engine only once.
async function renderEngineNs(pid) {
  if (process.platform !== 'linux' || !pid) return null;
  const clients = new Map(), dir='/proc/'+pid+'/fdinfo';
  try {
    await Promise.all((await readdir(dir)).map(async name => {
      try {
        const data=await readFile(dir+'/'+name,'utf8');
        const id=data.match(/^drm-client-id:\s*(\d+)/m)?.[1];
        const ns=data.match(/^drm-engine-render:\s*(\d+) ns/m)?.[1];
        if (id && ns) clients.set(id,Math.max(clients.get(id)??0,Number(ns)));
      } catch { /* The process may close a descriptor during enumeration. */ }
    }));
    return clients.size ? [...clients.values()].reduce((a,b)=>a+b,0) : null;
  } catch { return null; }
}

function stats(values) {
  assert(values.length >= 2, 'too few timestamps');
  const periods = values.slice(1).map((v,i) => v-values[i]).sort((a,b) => a-b);
  const quantile = p => periods[Math.ceil(p*periods.length)-1];
  return {frames:values.length, elapsed_ms:values.at(-1)-values[0], fps:1000*periods.length/(values.at(-1)-values[0]),
          median_ms:quantile(.5), p95_ms:quantile(.95), p99_ms:quantile(.99), max_ms:periods.at(-1)};
}

// Three's existing development event exposes the renderer. Retain its ordinary camera on
// its first draw, then restore the render method before scene loading and all measurements.
function installProbe() {
  const probe = window.cadenceProbe = {};
  const devtools = window.__THREE_DEVTOOLS__ = new EventTarget();
  devtools.addEventListener('observe', ({detail}) => {
    if (!detail.isWebGLRenderer) return;
    probe.renderer = detail;
    const render = detail.render;
    detail.render = function(scene,camera) {
      probe.camera = camera;
      this.render = render;
      return render.call(this,scene,camera);
    };
  });
}

const version = await (await fetch(debug+'/json/version')).json();
const browser = await connect(version.webSocketDebuggerUrl);
const target = await (await fetch(debug+'/json/new?about:blank',{method:'PUT'})).json();
const trace = [];
let finish;
const done = new Promise(ok => {finish = ok;});
const page = await connect(target.webSocketDebuggerUrl, event => {
  if (event.method === 'Tracing.dataCollected') {
    for (const row of event.params.value) {
      if (row.name === 'Display::FrameDisplayed' || row.name.startsWith('q17.')) trace.push(row);
    }
  } else if (event.method === 'Tracing.tracingComplete') finish();
});
const call = page.call.bind(page);
async function evaluate(expression) {
  const result = await call('Runtime.evaluate',{expression, returnByValue:true, awaitPromise:true});
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}
async function waitFor(expr) {
  for (let i=0; i<600; i++) {
    const error = await evaluate('window.routeLoadError');
    if (error) throw Error(error);
    if (await evaluate(expr)) return;
    await sleep(150);
  }
  throw Error('Timed out waiting for '+expr);
}
const key = type => call('Input.dispatchKeyEvent',{type, key:'w',code:'KeyW',windowsVirtualKeyCode:87});
async function capture(name) {
  const clip = await evaluate(`(()=>{const r=document.querySelector('#walk').getBoundingClientRect();
    return {x:r.left+scrollX,y:r.top+scrollY,width:r.width,height:r.height,scale:1};})()`);
  const {data} = await call('Page.captureScreenshot',{format:'png',clip});
  const png = Buffer.from(data,'base64');
  await writeFile(prefix+'-'+name+'.png',png);
  return hash(png);
}

try {
  const gpu = (await browser.call('SystemInfo.getInfo')).gpu;
  const route = await (await fetch(site+'/route/data/route-path.json')).json();
  const glb = await (await fetch(site+'/route/data/route.glb')).arrayBuffer();
  assert.equal(hash(Buffer.from(glb)),route.scene_sha256);
  const receipt = {browser:version.Browser, device:gpu.devices, features:gpu.featureStatus,
    site, visual_sha256:route.scene_sha256, load_before:loadavg(), screenshots:{}, phases:{}};
  await call('Page.enable');
  await call('Page.addScriptToEvaluateOnNewDocument',{source:'('+installProbe.toString()+')()'});
  await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
  const url=new URL('/route.html',site);
  if (gateway) { url.searchParams.set('world',gateway); url.searchParams.set('transport','websocket'); }
  await call('Page.navigate',{url:url.href});
  await call('Page.bringToFront');
  if (gateway) {
    await waitFor("document.querySelector('#join-visit')?.hidden===false");
    await evaluate("document.querySelector('#join-visit button').click()");
  }
  await waitFor("document.querySelector('#status')?.textContent==='Façade et quartier chargés.' && window.cadenceProbe?.camera");
  await evaluate(`(()=>{const c=document.querySelector('#walk');c.style.width='1280px';c.style.height='720px';
    c.scrollIntoView({block:'center'});c.focus({preventScroll:true});})()`);
  await waitFor("document.querySelector('#walk').width===1280 && document.querySelector('#walk').height===720");
  await sleep(1500);
  receipt.setup = await evaluate(`(()=>{const p=cadenceProbe,r=p.renderer,g=r.getContext(),d=g.getExtension('WEBGL_debug_renderer_info');
    return {api:g.getParameter(g.VERSION),gpu:d&&g.getParameter(d.UNMASKED_RENDERER_WEBGL),
      gpu_vendor:d&&g.getParameter(d.UNMASKED_VENDOR_WEBGL),attrs:g.getContextAttributes(),
      buffer:[g.drawingBufferWidth,g.drawingBufferHeight],active:document.activeElement?.id,
      visibility:document.visibilityState,audit:Boolean(window.routeAudit),draw_calls:r.info.render.calls,
      triangles:r.info.render.triangles,eye:p.camera.position.toArray(),quaternion:p.camera.quaternion.toArray(),fov:p.camera.fov};})()`);
  assert.deepEqual(receipt.setup.buffer,[1280,720]);
  assert(!receipt.setup.audit && receipt.setup.active==='walk' && receipt.setup.visibility==='visible');
  if (gateway) {
    const {manifest,entity}=await evaluate("({...document.querySelector('#door-status').dataset})");
    const bundle=await (await fetch(site+'/manifests/'+manifest+'.json')).json();
    assert.equal(bundle.files.visual.sha256,route.scene_sha256);
    assert(entity, 'shared door must have been replicated');
    receipt.shared={manifest,entity};
  }
  const gpuProcess=(await browser.call('SystemInfo.getProcessInfo')).processInfo.find(p=>p.type==='GPU');
  receipt.gpu_pid=gpuProcess?.id;
  receipt.screenshots.start = await capture('start');
  await call('Tracing.start',{categories:'-*,blink.user_timing,disabled-by-default-display.framedisplayed',
                               transferMode:'ReportEvents'});
  const gpuBefore=await renderEngineNs(receipt.gpu_pid);
  const gpuStartMs=performance.now();
  await evaluate(`(()=>{const p=cadenceProbe,initial=p.camera.position.clone();
    p.samples=[]; p.mark=(name)=>performance.mark('q17.'+name);
    function watch(t){const pos=p.camera.position;
      const metres=Math.hypot(pos.x-initial.x,pos.z-initial.z);
      p.samples.push([t,p.renderer.info.render.frame,pos.x,pos.y,pos.z,metres]);
      if(metres>=1 && !p.walkStart){p.walkStart=true;p.mark('walking.begin');}
      if(metres>=8 && !p.walkEnd){p.walkEnd=true;p.mark('walking.end');}
      if(!p.finished)requestAnimationFrame(watch);
    }
    requestAnimationFrame(watch);p.mark('standing.begin');})()`);
  await sleep(3000);
  await waitFor('cadenceProbe.samples.length>=36');
  await evaluate("cadenceProbe.mark('standing.end')");
  await key('keyDown');
  try { await waitFor('cadenceProbe.walkEnd'); } finally { await key('keyUp'); }
  await evaluate('cadenceProbe.finished=true');
  const gpuAfter=await renderEngineNs(receipt.gpu_pid);
  receipt.gpu_window={elapsed_ms:performance.now()-gpuStartMs,render_engine_ns_before:gpuBefore,
                      render_engine_ns_after:gpuAfter};
  await call('Tracing.end');
  const timeout = setTimeout(() => finish(false), 10_000);
  try { assert.notEqual(await done,false,'Chromium did not finish its frame trace'); }
  finally { clearTimeout(timeout); }
  receipt.screenshots.end = await capture('end');
  const read = await evaluate(`(()=>{const p=cadenceProbe;return {samples:p.samples,marks:performance.getEntriesByType('mark')
    .filter(m=>m.name.startsWith('q17.')).map(m=>[m.name,m.startTime]),
    end_eye:p.camera.position.toArray(),end_quaternion:p.camera.quaternion.toArray(),
    support:document.querySelector('#surface').textContent,distance:document.querySelector('#distance').value};})()`);
  receipt.end = {eye:read.end_eye,quaternion:read.end_quaternion,support:read.support,distance:read.distance};
  assert.equal(receipt.end.support,'Chaussée du pont');
  assert.deepEqual(receipt.setup.quaternion,receipt.end.quaternion);
  assert.notEqual(receipt.screenshots.start,receipt.screenshots.end);
  const marks = Object.fromEntries(read.marks);
  for (const name of ['standing','walking']) {
    const begin='q17.'+name+'.begin', end='q17.'+name+'.end';
    const stamp=n=>{const matches=trace.filter(r=>r.name===n);assert.equal(matches.length,1,n);return matches[0].ts;};
    const lo=stamp(begin), hi=stamp(end);
    const displayed=trace.filter(r=>r.name==='Display::FrameDisplayed' && r.ph==='I' && lo<=r.ts && r.ts<hi);
    assert.equal(new Set(displayed.map(r=>r.pid+':'+r.tid)).size,1,'use one active browser display');
    const rows=read.samples.filter(row=>row[0]>=marks[begin] && row[0]<marks[end]);
    receipt.phases[name]={display:stats(displayed.map(r=>r.ts/1000).sort((a,b)=>a-b)),
                         animation:stats(rows.map(r=>r[0])),draws:rows.at(-1)[1]-rows[0][1],
                         first_eye:rows[0].slice(2,5),last_eye:rows.at(-1).slice(2,5)};
    await writeFile(prefix+'-'+name+'-frames.json',JSON.stringify({trace_us:[lo,hi],
      display_us:displayed.map(r=>r.ts),raf_time_render_eye_distance:rows}));
  }
  receipt.load_after=loadavg();
  await writeFile(prefix+'.json',JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify({gpu:receipt.setup.gpu,phases:receipt.phases}));
} finally {
  await fetch(debug+'/json/close/'+target.id);
  page.close(); browser.close();
}
