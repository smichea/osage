// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {browserSample} from '../../../../packages/sdk-ts/bench/browser-memory.mjs';
import {once} from 'node:events';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,join} from 'node:path';
import {checkTrace} from './check-city-trace.mjs';
import {setTimeout as pause} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {openTab} from './browser-tab.mjs';

const runMemory=process.env.OSAGE_CITY_RUN_MEMORY==='1';
const processMemory=process.env.OSAGE_CITY_PROCESS_MEMORY==='1';
const residency=runMemory || processMemory || process.env.OSAGE_CITY_RESIDENCY==='1';
const mirror=process.env.OSAGE_RIVER_MIRROR==='1';
const riverSky=mirror || process.env.OSAGE_RIVER_SKY==='1';
const albedoOnly=process.env.OSAGE_BRIDGE_ALBEDO==='1';
const shadows=process.env.OSAGE_BRIDGE_SHADOW==='1';
const [inventory,trace,directory] = process.argv.slice(2);
const host = fileURLToPath(new URL('../../serve-visit.py',import.meta.url));
const args = [host,'--port','0','--city-replay',inventory,directory ?? trace];
const profile = await mkdtemp(join(tmpdir(),'osage-city-replay-'));
const split=process.env.OSAGE_SPLIT_CITY==='1';
const exported=split ? join(profile,'site') : process.env.OSAGE_STATIC_CITY;
let objects,readerOrigin;
const serve=exported ? ['-u','-m','http.server','0','--bind','127.0.0.1','--directory',exported] : args;
const server = spawn('python3',serve,{stdio:['ignore','pipe','pipe']});
const stopped = once(server,'close');
let errors = '';
server.stderr.on('data',data => { errors += data; });
let browser, closed, tab;
try {
  const start = await Promise.race([once(server.stdout,'data'),stopped]);
  const site = String(start[0]).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(site,errors);
  let content=site;
  if (split) {
    assert.ok(directory);
    // Generic static data origin. No executable files, API endpoints or wildcard access.
    objects=createServer(async (req,res)=>{
      if (!/^\/city\/(?:(?:objects|footprint|buildings|crossing)\/)?[a-f0-9]{64}\.(?:json|z|bin)$/.test(req.url)) {
        res.writeHead(404).end();
        return;
      }
      const data=await readFile(join(exported,req.url)).catch(()=>null);
      if (!data) return res.writeHead(404).end();
      if(readerOrigin) {
        res.setHeader('Access-Control-Allow-Origin',readerOrigin);
        res.setHeader('Timing-Allow-Origin',readerOrigin);
      }
      res.setHeader('Cache-Control','no-store');
      res.end(data);
    });
    objects.listen(0,'127.0.0.1');
    await once(objects,'listening');
    content='http://127.0.0.1:'+objects.address().port;
    const build=spawn('python3',[...args,'--export-city',exported,'--city-origin',content],{stdio:'inherit'});
    assert.equal((await once(build,'close'))[0],0);
  }
  if (directory) {
    const descriptor = await (await fetch(site+'/city.json')).json();
    assert.equal(descriptor.city_origin ?? site,content);
    assert.equal(descriptor.directory,basename(directory,'.json'));
    assert.equal(descriptor.inventory,basename(inventory,'.json'));
    assert.equal(descriptor.trace,basename(trace,'.json'));
    assert.equal((await fetch(content+'/city/'+basename(trace))).status,404);
  }
  const rawTrace = await readFile(trace);
  const record = JSON.parse(rawTrace);
  const data = JSON.stringify({...record,visit:'0'.repeat(64)});
  const wrong = join(profile,createHash('sha256').update(data).digest('hex')+'.json');
  await writeFile(wrong,data);
  const invalid = spawn('python3',[...args.slice(0,-1),wrong],{stdio:'ignore',timeout:3000});
  assert.equal((await once(invalid,'close'))[0],1);
  browser = spawn('chromium',['--headless','--disable-background-networking','--no-first-run',
    ...(runMemory?['--disable-extensions']:[]),
    '--use-angle=swiftshader','--enable-unsafe-swiftshader','--remote-debugging-port=0',
    '--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
  closed = once(browser,'close');
  let port;
  for (let i=0;i<100 && !port;++i) {
    await pause(50);
    port = (await readFile(join(profile,'DevToolsActivePort'),'utf8').catch(()=>'')).split('\n')[0];
  }
  assert.ok(port);
  const requests = [], failures = [], misplaced=[];
  tab = await openTab('http://127.0.0.1:'+port,(event,params) => {
    if (event === 'Network.requestWillBeSent') {
      const {pathname,origin}=new URL(params.request.url);
      if(origin!==(pathname.startsWith('/city/')?content:site)) misplaced.push(pathname);
      requests.push(pathname);
    }
    if (event === 'Runtime.exceptionThrown') failures.push(params.exceptionDetails.text);
  });
  await tab.call('Network.enable');
  await tab.call('Runtime.enable');
  await tab.call('Emulation.setDeviceMetricsOverride',{width:640,height:480,deviceScaleFactor:1,mobile:false});
  if(split) {
    await tab.call('Page.navigate',{url:site+'/city.json'});
    await tab.waitFor("location.pathname==='/city.json' && document.readyState==='complete'");
    const probe=content+'/city/'+basename(inventory);
    assert.equal((await fetch(probe)).status,200);
    assert.ok(await tab.evaluate(`fetch(${JSON.stringify(probe)},{credentials:'omit'}).then(()=>false,e=>e instanceof TypeError)`));
    readerOrigin=site;
    requests.length=0;
  }
  const url=new URL('/city.html',site);
  if(record.runs[0].route==='grid-walk')url.searchParams.set('measure-frames','1');
  if(residency)url.searchParams.set('measure-residency','1');
  if(shadows)url.searchParams.set('bridge-shadow','1');
  if(riverSky)url.searchParams.set('river',mirror?'mirror':'sky');
  if(albedoOnly)url.searchParams.set('bridge-finish','albedo');
  await tab.call('Page.navigate',{url:url.href});
  await tab.waitFor("document.querySelector('canvas')?.dataset.state");
  const sample = () => tab.evaluate("({...document.querySelector('canvas').dataset})");
  async function ready() {
    await tab.waitFor("document.querySelector('canvas').dataset.state !== 'loading'");
    const result = await sample();
    assert.equal(result.state,'ready',await tab.evaluate("document.querySelector('#status').textContent"));
    assert.ok(+result.triangles && +result.pages);
    return result;
  }
  const initial = await ready();
  const prepared = directory && JSON.parse(await readFile(directory));
  if (residency) {
    const report=runMemory ? await runRouteMemory(browser.pid,tab,ready,prepared) :
      processMemory ? await playbackMemory(browser.pid,tab,ready,prepared) :
      await compareResidency(tab,ready,prepared);
    assert.deepEqual(misplaced,[]);
    assert.deepEqual(failures,[]);
    assert.ok(!requests.includes('/city/'+basename(trace)));
    console.log(JSON.stringify(report));
  } else if (prepared?.runs[0].route==='grid-walk') {
    const metrics=await gridPlayback(tab,ready,prepared,requests,JSON.parse(await readFile(inventory)),content);
    assert.deepEqual(misplaced,[]);
    assert.deepEqual(failures,[]);
    assert.ok(!requests.includes('/city/'+basename(trace)));
    if(exported) {
      const files=await (await fetch(site+'/city-files.json')).json();
      for(const path of requests) if(path!=='/favicon.ico') assert.ok(files[path],path);
    }
    console.log(JSON.stringify({initial,staticSite:Boolean(exported),split,...metrics}));
  } else {
    assert.equal(initial.district,prepared?.runs[0].districts ? "15" : "");
    assert.ok(+initial.traceBytes > 0 && +initial.traceBytes < 32768);
    assert.ok(+initial.traceBuffer > 0 && +initial.traceBuffer <= 606*24);
    assert.equal(requests.filter(path => /^\/city\/[a-f0-9]{64}\.z$/.test(path)).length,1);
    const report = JSON.parse(await readFile(inventory));
    const {canopy} = report;
    const fetched = part => requests.includes('/city/crossing/'+part.sha256+'.z');
    if (canopy?.coarse) {
      assert.ok(fetched(canopy.coarse));
      assert.ok(!fetched(canopy));
    }
    const clip = await tab.evaluate("(()=>{const {x,y,width,height}=document.querySelector('canvas').getBoundingClientRect();return {x,y,width,height,scale:1}})()");
    async function pixels() {
      const {data} = await tab.call('Page.captureScreenshot',{clip});
      assert.ok(data.length > 3000);
      return createHash('sha256').update(data).digest('hex');
    }
    const first = await pixels();
    if (process.env.OSAGE_CITY_CAPTURE) await writeFile(process.env.OSAGE_CITY_CAPTURE,Buffer.from((await tab.call('Page.captureScreenshot')).data,'base64'),{flag:'wx'});
    // On the pinned long forward run the local window crosses the 729 m
    // boundary at tick 9039. Start 1.5 s before it with a cold destination.
    const points = record.runs[0].xz;
    const cells = ([x,z]) => [x-70,x+70,z-70,z+70].map(v => Math.floor(v/729));
    const entry = points.findIndex((point,i) => i>90 && cells(point).some((v,j) =>
      v !== cells(points[i-1])[j] && (j%2 ? v > cells(points[i-1])[j] : v < cells(points[i-1])[j])));
    assert.ok(entry > 90);
    await tab.evaluate(`(() => {
      const input = document.querySelector('input[type=range]');
      input.value = ${entry-90};
      input.dispatchEvent(new Event('input'));
    })()`);
    const before = await ready();
    const prior = requests.length;
    await tab.evaluate("document.querySelector('button').click()");
    await tab.waitFor("+document.querySelector('input[type=range]').value >= "+(entry+90)+" || document.querySelector('canvas').dataset.state === 'error'");
    await tab.evaluate("document.querySelector('button').click()");
    const playback = await ready();
    const during = requests.slice(prior).filter(path => path.startsWith('/city/'));
    assert.ok(+playback.samples > 0 && +playback.p95 > 0);
    assert.ok(+playback.reads > +before.reads && +playback.pendingFrames > +before.pendingFrames);
    assert.ok(during.some(path => path.startsWith('/city/footprint/')));

    const choose = i => tab.evaluate("(()=>{const s=document.querySelector('select');s.selectedIndex="+i+";s.dispatchEvent(new Event('change'))})()");
    await choose(1);
    const reverse = await ready();
    if (canopy?.coarse) assert.ok(fetched(canopy));
    assert.notEqual(await pixels(),first);
    const pivot = requests.length;
    await tab.evaluate("document.querySelector('button').click()");
    await tab.waitFor("+document.querySelector('input[type=range]').value >= 180 || document.querySelector('canvas').dataset.state === 'error'");
    await tab.evaluate("document.querySelector('button').click()");
    const turn = await ready();
    let turnHash;
    if (process.env.OSAGE_TURN_CAPTURE) {
      await tab.evaluate("(() => {const e=document.querySelector('input[type=range]');e.value=180;e.dispatchEvent(new Event('input'))})()");
      await ready();
      turnHash = await pixels();
      await writeFile(process.env.OSAGE_TURN_CAPTURE,Buffer.from((await tab.call('Page.captureScreenshot')).data,'base64'),{flag:'wx'});
    }
    assert.ok(+turn.samples > 0 && +turn.p95 > 0);
    assert.notEqual(turn.triangles,reverse.triangles);
    const turnReads = requests.slice(pivot).filter(path => path.startsWith('/city/'));
    await tab.evaluate(`for (const value of [0,1,.1,.8,0]) {
      const input=document.querySelector('input[type=range]');
      input.value = value*input.max;
      input.dispatchEvent(new Event('input'));
    }`);
    await choose(0);
    const back = await ready();
    assert.equal(await pixels(),first);
    assert.ok(+back.pendingFrames > 0);

    assert.ok(requests.some(path => path.endsWith(".z")));
    assert.ok(!requests.includes('/city/'+basename(trace)));
    assert.ok(+back.traceBytes > +initial.traceBytes);
    assert.deepEqual(failures,[]);
    assert.ok(!requests.some(path => path.endsWith('.glb')));
    for (const layer of ['buildings','crossing','footprint'])
      assert.ok(requests.some(path => path.startsWith('/city/'+layer+'/')));
    assert.deepEqual(misplaced,[]);
    const samples = await checkTrace(site,report,record,basename(trace,'.json'),rawTrace,content);
    console.log(JSON.stringify({samples,first,turnHash,initial,reverse,back,entry,before,playback,turn,turnReads,transfers:during.length,clip,requests:requests.length}));
  }
} finally {
  await tab?.close().catch(()=>{});
  browser?.kill();
  objects?.close();
  server.kill();
  await Promise.all([stopped,closed]);
  await rm(profile,{recursive:true,force:true,maxRetries:3});
}

// D-671 mixed grid fixture, including the 16th to 15th district crossing.
async function gridPlayback(tab,ready,walk,requests,{asphalt,daylight},content) {
  const labels=await tab.evaluate("Array.from(document.querySelector('select').options,o=>o.text)");
  assert.deepEqual(labels,['Marche · aller','Course · aller','Marche · retour','Course · retour']);
  const seek=async tick => {
    await tab.evaluate(`(() => {
      const input=document.querySelector('input[type=range]');
      input.value=${tick};
      input.dispatchEvent(new Event('input'));
    })()`);
    return ready();
  };
  const run=walk.runs[0],change=run.districts[1][0];
  const index=Math.floor(change/walk.width),edge=index*walk.width;
  assert.ok(edge>=walk.width && change-edge<90);
  const target='/city/'+run.pages[index][0]+'.z';
  const before=await seek(edge-90);
  const {data}=await tab.call('Page.captureScreenshot');
  const patches=await tab.evaluate(`(async () => {
    const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob('${data}'),c=>c.charCodeAt(0))],{type:'image/png'}));
    const ctx=new OffscreenCanvas(bitmap.width,bitmap.height).getContext('2d',{willReadFrequently:true});
    ctx.drawImage(bitmap,0,0);
    bitmap.close();
    function patch(x,y,w,h) {
      const pixels=ctx.getImageData(x,y,w,h).data;
      let min=255,max=0,sum=0;
      for(let i=0;i<pixels.length;i+=4){
        const value=.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2];
        min=Math.min(min,value);
        max=Math.max(max,value);
        sum+=value;
      }
      return {mean:sum/(w*h),range:max-min};
    }
    return {sun:patch(385,283,135,33),shade:patch(131,279,154,41),
      foot:patch(531,336,11,4),sky:patch(4,61,48,119)};
  })()`);
  if (process.env.OSAGE_CITY_CAPTURE) {
    await writeFile(process.env.OSAGE_CITY_CAPTURE,Buffer.from(data,'base64'),{flag:'wx'});
  }
  const skyPath=daylight && '/city/'+daylight.image.path;
  if(daylight) {
    assert.equal(requests.filter(path=>path===skyPath).length,1);
    assert.equal(+before.skyBytes,daylight.image.bytes);
    assert.ok(patches.sky.range>5 && patches.sky.mean>80,JSON.stringify(patches));
  } else assert.ok(patches.sky.range<1 && patches.sky.mean>205);
  const maps=requests.filter(path=>path.startsWith('/city/objects/') && path!==skyPath);
  if (asphalt) {
    const expected=albedoOnly?[asphalt.roadAlbedo]:Object.values(asphalt);
    assert.deepEqual(maps.slice().sort(),expected.map(m=>'/city/'+m.path).sort());
    assert.ok(patches.sun.range>4 && patches.shade.range>4,JSON.stringify(patches));
    if (shadows) assert.ok(patches.sun.mean>patches.shade.mean,JSON.stringify(patches));
  } else {
    assert.equal(maps.length,0);
    assert.ok(patches.sun.range<1 && patches.sun.mean>115);
    if(shadows) {
      assert.ok(patches.shade.mean<patches.sun.mean-20);
      assert.ok(patches.foot.mean<patches.sun.mean-10);
    } else {
      assert.ok(Math.abs(patches.sun.mean-patches.shade.mean)<1);
    }
  }
  assert.equal(before.district,'16');
  assert.ok(!requests.includes(target));
  await tab.evaluate(`(() => {
    const canvas=document.querySelector('canvas'), input=document.querySelector('input[type=range]');
    const draws=window.draws=[],demands=[];
    const original=window.fetch;
    let release;
    if(${process.env.OSAGE_DELAY_TRACE==='1'}) {
      const gate=new Promise(resolve=>{release=resolve;});
      window.fetch=async (...args)=>{
        const response=await original(...args);
        if(new URL(response.url).pathname==='${target}') await gate;
        return response;
      };
    }
    const demand=event=>{
      demands.push(event.detail);
      if(release && event.detail.tick>=${edge}) {
        setTimeout(release,250);
        release=null;
      }
    };
    canvas.addEventListener('pose-demand',demand);
    const watch=new MutationObserver(() => {
      const t=+input.value;
      const batch=demands.splice(0);
      if(draws.at(-1)?.t!==t)draws.push({t,at:performance.now(),district:canvas.dataset.district,
        ready:+canvas.dataset.poseReady,demands:batch,bytes:+canvas.dataset.traceBuffer});
    });
    watch.observe(canvas,{attributes:true,attributeFilter:['data-district']});
    window.stopWatch=()=>{
      watch.disconnect();
      canvas.removeEventListener('pose-demand',demand);
      window.fetch=original;
    };
    document.querySelector('button').click();
  })()`);
  await tab.waitFor("+document.querySelector('input[type=range]').value >= "+(change+90)+" || document.querySelector('canvas').dataset.state === 'error'");
  await tab.evaluate("document.querySelector('button').click();window.stopWatch()");
  const playback=await ready();
  assert.equal(playback.district,'15');
  const {draws,reads}=await tab.evaluate(`({draws:window.draws,
    reads:performance.getEntriesByName('${content}${target}').map(r=>[r.startTime,r.responseEnd,r.responseStart])})`);
  assert.equal(reads.length,1);
  assert.ok(reads[0][2]>0);
  assert.equal(requests.filter(path=>path===target).length,1);
  const boundary=draws.findIndex(d=>d.t>=edge);
  assert.ok(boundary>0);
  for(const d of draws)assert.equal(d.district,d.t<change?'16':'15');
  const gaps=draws.slice(1).map((d,i)=>d.at-draws[i].at);
  const first=draws[boundary].at;
  const stats={frames:draws.length,boundaryGap:gaps[boundary-1],worstGap:Math.max(...gaps),
    requestLead:first-reads[0][0],responseLead:first-reads[0][1],
    peak:Math.max(...draws.map(d=>d.bytes)),p95:+playback.p95};
  function split(i) {
    const d=draws[i],start=draws[i-1].at;
    const demand=d.demands[0].at;
    assert.equal(d.demands.at(-1).tick,d.t);
    assert.ok(start<=demand && demand<=d.ready && d.ready<=d.at);
    return {tick:d.t,gap:d.at-start,beforeDemand:demand-start,pose:d.ready-demand,
      submit:d.at-d.ready,superseded:d.demands.length-1};
  }
  stats.block=split(boundary);
  stats.district=split(draws.findIndex(d=>d.t>=change));
  stats.worst=split(1+gaps.indexOf(stats.worstGap));
  if(process.env.OSAGE_DELAY_TRACE==='1') assert.ok(stats.block.pose>=245,JSON.stringify(stats));
  assert.ok(stats.peak<=29088 && stats.p95>0);
  let transitions=0;
  for(const [i,r] of walk.runs.entries()){
    if(i) {
      await tab.evaluate(`(()=>{const s=document.querySelector('select');s.selectedIndex=${i};s.dispatchEvent(new Event('change'))})()`);
      await ready();
    }
    const [start,end]=r.direction==='forward'?['16','15']:['15','16'];
    assert.equal(r.districts.length,2);
    const tick=r.districts[1][0];
    assert.equal((await seek(tick-1)).district,start);
    assert.equal((await seek(tick)).district,end);
    ++transitions;
  }
  let water;
  if(riverSky || process.env.OSAGE_RIVER_CAPTURE) {
    await tab.evaluate("(()=>{const s=document.querySelector('select');s.selectedIndex=0;s.dispatchEvent(new Event('change'))})()");
    await ready();
    await seek(edge-90);
    const look=key=>tab.evaluate(`document.querySelector('canvas').dispatchEvent(new KeyboardEvent('keydown',{key:'${key}'}))`);
    await look('ArrowLeft');
    await ready();
    const side=await tab.call('Page.captureScreenshot');
    if(process.env.OSAGE_RIVER_CAPTURE)
      await writeFile(process.env.OSAGE_RIVER_CAPTURE,Buffer.from(side.data,'base64'),{flag:'wx'});
    const strip=async data=>tab.evaluate(`(async()=>{
      const frame=await createImageBitmap(new Blob([Uint8Array.from(atob('${data}'),c=>c.charCodeAt(0))],{type:'image/png'}));
      const ctx=new OffscreenCanvas(107,10).getContext('2d');
      ctx.drawImage(frame,-258,-235);
      frame.close();
      const p=ctx.getImageData(0,0,107,10).data;
      return Array.from({length:1070},(_,i)=>p[4*i+1]);
    })()`);
    const original=await strip(side.data);
    const range=Math.max(...original)-Math.min(...original);
    assert.ok(riverSky?range>10:range===0);
    const motion=async value=>{
      await tab.call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value}]});
      await tab.waitFor("matchMedia('(prefers-reduced-motion: "+value+")').matches");
      await seek(edge-90);
      return strip((await tab.call('Page.captureScreenshot')).data);
    };
    const frozen=await motion('reduce');
    await seek(edge-150);
    assert.deepEqual(await motion('reduce'),frozen);
    const regular=await motion('no-preference');
    const changed=frozen.filter((v,i)=>v!==regular[i]).length;
    assert.ok(riverSky?changed>500:changed===0);
    assert.deepEqual(await motion('no-preference'),regular);
    water={range,changed};
    if(mirror) {
      const stationary=await ready();
      const repeat=await seek(edge-90);
      assert.ok(+repeat.paints>+stationary.paints);
      assert.equal(repeat.mirrorPasses,stationary.mirrorPasses);
      assert.deepEqual(await strip((await tab.call('Page.captureScreenshot')).data),regular);
      await seek(edge-150);
      // Remove only the landmark from the reflected camera, leaving the main scene intact.
      await tab.evaluate(`(async()=>{
        const {Scene}=await import('/three/build/three.module.js');
        const proto=Scene.prototype,before=proto.onBeforeRender,after=proto.onAfterRender;
        const hidden=[];
        function restore(){while(hidden.length)hidden.pop().visible=true;}
        proto.onBeforeRender=function(renderer,scene,camera,target){
          before.apply(this,arguments);
          if(target?.width===320 && target.height===180) scene.traverse(n=>{
            if(n.visible && n.userData.crossing?.kind==='landmark'){hidden.push(n);n.visible=false;}
          });
        };
        window.domeTriangles={};
        proto.onAfterRender=function(renderer,scene){
          const dome=scene.children.find(n=>n.geometry?.type==='SphereGeometry');
          const view=renderer.getRenderTarget()?'mirror':'direct';
          window.domeTriangles[view]=dome.geometry.drawRange.count/3;
          restore();
          after.apply(this,arguments);
        };
        window.releaseProbe=()=>{restore();proto.onBeforeRender=before;proto.onAfterRender=after;};
      })()`);
      try {
        const probe=await seek(edge-90);
        assert.ok(+probe.mirrorPasses>+repeat.mirrorPasses);
        const dome=await tab.evaluate('window.domeTriangles');
        assert.deepEqual(dome,{mirror:1728,direct:3456});
        const without=await strip((await tab.call('Page.captureScreenshot')).data);
        water.landmark=without.filter((v,i)=>v!==regular[i]).length;
        assert.ok(water.landmark>0);
      } finally {
        await tab.evaluate('window.releaseProbe();delete window.domeTriangles;delete window.releaseProbe');
      }
    }
    assert.equal(requests.includes('/route/city-water.mjs'),riverSky);
    await look('ArrowRight');
    await ready();
    await look('ArrowLeft');
    await ready();
    assert.deepEqual(await strip((await tab.call('Page.captureScreenshot')).data),regular);
    await look('ArrowUp');
    await ready();
  }
  const restore=process.env.OSAGE_RESTORE_REPLAY==='1';
  if(restore) {
    const prior=await seek(edge-90);
    const picture=async()=>createHash('sha256').update((await tab.call('Page.captureScreenshot')).data).digest('hex');
    const original=await picture(),count=requests.length;
    await tab.call('Network.clearBrowserCache');
    await tab.evaluate(`window.gl=document.querySelector('canvas').getContext('webgl2');
      window.loss=gl.getExtension('WEBGL_lose_context');loss.loseContext()`);
    await tab.waitFor("gl.isContextLost() && document.querySelector('canvas').dataset.state==='lost'");
    const locked="Array.from(document.querySelectorAll('input,button,select')).every(e=>e.disabled)";
    assert.ok(await tab.evaluate(locked));
    await tab.evaluate("document.querySelector('canvas').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft'}))");
    await tab.evaluate("loss.restoreContext()");
    await tab.waitFor("!gl.isContextLost() && document.querySelector('canvas').dataset.state==='ready'");
    const recovered=await ready();
    assert.ok(await tab.evaluate("Array.from(document.querySelectorAll('input,button,select')).every(e=>!e.disabled)"));
    assert.equal(await tab.evaluate("+document.querySelector('input[type=range]').value"),edge-90);
    assert.equal(recovered.district,prior.district);
    assert.equal(+recovered.mirrorPasses,+prior.mirrorPasses+Number(mirror));
    assert.equal(+recovered.shadowPasses,+prior.shadowPasses+Number(shadows));
    assert.equal(await picture(),original);
    assert.equal(requests.length,count);
    assert.equal((await seek(change)).district,'15');
    await tab.evaluate(`(()=>{
      const canvas=document.querySelector('canvas'),input=document.querySelector('input[type=range]');
      const watch=new MutationObserver(()=>{
        if (+input.value<=${change}) return;
        watch.disconnect();
        gl.getExtension('WEBGL_lose_context').loseContext();
      });
      watch.observe(canvas,{attributes:true,attributeFilter:['data-district']});
      document.querySelector('button').click();
    })()`);
    await tab.waitFor("gl.isContextLost() && document.querySelector('canvas').dataset.state==='lost'");
    const stoppedAt=await tab.evaluate("+document.querySelector('input[type=range]').value");
    assert.ok(stoppedAt>change);
    await tab.evaluate("loss.restoreContext()");
    await tab.waitFor("!gl.isContextLost() && document.querySelector('canvas').dataset.state==='ready'");
    assert.equal(await tab.evaluate("+document.querySelector('input[type=range]').value"),stoppedAt);
    assert.equal(await tab.evaluate("document.querySelector('button').textContent"),'Lire');
    await tab.evaluate("document.querySelector('button').click()");
    await tab.waitFor("+document.querySelector('input[type=range]').value>"+stoppedAt);
    await tab.evaluate("document.querySelector('button').click()");
    // Lose the context after promotion, while the successor is still unavailable.
    await seek(edge-1);
    const targetCount=()=>requests.filter(path=>path===target).length;
    const priorCalls=targetCount();
    await tab.evaluate(`(()=>{
      const canvas=document.querySelector('canvas'),original=window.fetch;
      window.fetch=(url,options)=>{
        if(url.pathname!=='${target}') return original(url,options);
        window.fetch=original;
        window.heldSignal=options.signal;
        return new Promise((_,reject)=>{window.failRead=()=>reject(Error('obsolete read'));});
      };
      function interrupt(event){
        if(event.detail.tick<${edge}) return;
        canvas.removeEventListener('pose-demand',interrupt);
        queueMicrotask(()=>gl.getExtension('WEBGL_lose_context').loseContext());
      }
      canvas.addEventListener('pose-demand',interrupt);
      document.querySelector('button').click();
    })()`);
    await tab.waitFor("gl.isContextLost() && document.querySelector('canvas').dataset.state==='lost'");
    assert.ok(await tab.evaluate('window.heldSignal?.aborted'));
    await tab.evaluate('window.failRead()');
    await tab.evaluate('loss.restoreContext()');
    await tab.waitFor("!gl.isContextLost() && document.querySelector('canvas').dataset.state==='ready'");
    assert.equal(await tab.evaluate("+document.querySelector('input[type=range]').value"),edge-1);
    assert.equal((await ready()).district,'16');
    assert.equal(targetCount(),priorCalls);
    assert.equal((await seek(change)).district,'15');
    assert.equal(targetCount(),priorCalls+1);
  }
  const final=await ready();
  assert.equal(requests.filter(path=>path.startsWith('/city/objects/')).length,maps.length+Number(Boolean(daylight)));
  assert.equal(requests.includes('/route/city-finish.mjs'),Boolean(asphalt));
  assert.equal(+final.shadowPasses,shadows?1+3*Number(restore):0);
  const mirrorPasses=+final.mirrorPasses,paints=+final.paints;
  assert.ok(mirrorPasses<=paints && (mirror?mirrorPasses>0:mirrorPasses===0));
  return {edge,change,stats,transitions,patches,water,restore,mirrorPasses,paints,shadowPasses:+final.shadowPasses};
}

// Compare both directions at settled stops. Exclude the first circuit from drift.
async function compareResidency(tab,ready,walk) {
  let cold;
  const circuits=[];
  for(let lap=-1;lap<=10;lap++) {
    const stops=[];
    for(const index of [0,2]) {
      const run=walk.runs[index];
      assert.equal(run.route,'grid-walk');
      for(let step=0;step<=4;step++) {
        const tick=Math.floor(run.ticks*step/4);
        await tab.evaluate(`(()=>{
          const control=document.querySelector('${step?'input[type=range]':'select'}');
          control.${step?'value':'selectedIndex'}=${step?tick:index};
          control.dispatchEvent(new Event('${step?'input':'change'}'));
        })()`);
        const frame=await ready();
        assert.deepEqual(await tab.evaluate(`[document.querySelector('select').selectedIndex,
          document.querySelector('input[type=range]').valueAsNumber]`),[index,tick]);
        const {visible,block,cached,geometries,textures}=JSON.parse(frame.residency);
        assert.equal(block,run.pages[Math.floor(tick/walk.width)][0]);
        assert.equal(visible.length,+frame.pages);
        assert.ok(visible.every(key=>/^[a-f0-9]{64}$/.test(key)));
        const pages=createHash('sha256').update(JSON.stringify(visible)).digest('hex');
        const decoded=+frame.buffers,trace=+frame.traceBuffer;
        assert.ok(decoded>0 && trace>0 && geometries>0 && textures>=0 && cached>=0);
        stops.push({index,tick,pages,block,decoded,trace,cached,bytes:decoded+trace+cached,geometries,textures});
      }
    }
    if(lap<0) cold=stops;
    else circuits.push(stops);
  }
  assert.ok(new Set(circuits[0].map(stop=>stop.pages)).size>1);
  let growth=0;
  for(const stops of circuits.slice(1)) {
    for(const [i,stop] of stops.entries()) {
      const warm=circuits[0][i];
      assert.equal(stop.pages,warm.pages);
      growth=Math.max(growth,stop.bytes/warm.bytes-1);
      assert.ok(stop.geometries<=warm.geometries && stop.textures<=warm.textures,
        JSON.stringify({warm,stop}));
    }
  }
  assert.ok(growth<=0.05,String(growth));
  return {growth,cold,circuits};
}

async function playbackMemory(root,tab,ready,walk) {
  const run=walk.runs[0],change=run.districts[1][0];
  const edge=Math.floor(change/walk.width)*walk.width;
  const start=edge-150,end=start+360;
  assert.ok(start>0 && change<end && end<edge+walk.width);
  const laps=[];
  // Let short-lived startup helpers exit before the reference passage.
  const warmup=6;
  for(let n=0;n<warmup+11;n++) {
    await tab.evaluate(`(()=>{
      const input=document.querySelector('input[type=range]');
      input.value=${start};
      input.dispatchEvent(new Event('input'));
    })()`);
    const first=await ready();
    assert.equal(first.district,'16');
    const epoch=performance.now();
    const before=await browserSample(root,epoch);
    await tab.evaluate(`(()=>{
      const input=document.querySelector('input[type=range]'),canvas=document.querySelector('canvas');
      const button=document.querySelector('button');
      window.peakTrace=0;
      const watch=new MutationObserver(()=>{
        window.peakTrace=Math.max(window.peakTrace,+canvas.dataset.traceBuffer);
        if(+input.value>=${end}) {
          watch.disconnect();
          button.click();
        }
      });
      watch.observe(canvas,{attributes:true,attributeFilter:['data-paints']});
      button.click();
    })()`);
    const began=performance.now(),samples=[];
    for(let i=0;i<12;i++) {
      const due=began+250+i*500;
      await pause(Math.max(0,due-performance.now()));
      const tick=await tab.evaluate("+document.querySelector('input[type=range]').value");
      const sample=await browserSample(root,epoch);
      samples.push({...sample,tick,delay:sample.at+epoch-due});
    }
    await tab.waitFor("+document.querySelector('input[type=range]').value >= "+end);
    const last=await ready();
    const peakTrace=await tab.evaluate('window.peakTrace');
    assert.equal(last.district,'15');
    assert.ok(peakTrace>+first.traceBuffer && peakTrace>+last.traceBuffer);
    assert.equal(JSON.parse(last.residency).block,run.pages[edge/walk.width][0]);
    const after=await browserSample(root,epoch);
    laps.push({before,samples,after,peakTrace,paints:last.paints-first.paints});
  }
  const measured=laps.slice(warmup+1);
  const frames=measured.flatMap(lap=>[lap.before,...lap.samples,lap.after]);
  const ids=s=>s.processes.map(p=>p.pid);
  const reference=laps[warmup].before;
  for(const frame of frames) assert.deepEqual(ids(frame),ids(reference),
    JSON.stringify({reference:reference.processes,observed:frame.processes}));
  for(const {samples} of measured) {
    assert.ok(samples[0].tick<edge && samples.at(-1).tick>change);
    assert.ok(samples.every((s,i)=>s.delay<500 && (!i || samples[i-1].tick<=s.tick)));
  }
  const peak=key=>Math.max(...frames.map(frame=>frame[key]));
  const drift=key=>measured.at(-1).before[key]/reference[key]-1;
  return {start,end,change,warmup,laps,startDrift:{rss:drift('rss'),pss:drift('pss'),anon:drift('anon')},
    peakKiB:{rss:peak('rss'),pss:peak('pss'),anon:peak('anon')}};
}

// This function runs inside the replay page. Keep one summary per trace block.
function watchRun(width) {
  const canvas=document.querySelector('canvas'),slider=document.querySelector('input[type=range]');
  const stats=window.runStats={blocks:[],districts:[],regressions:0,maxGap:0};
  let previous=-1;
  function paint() {
    const data=canvas.dataset;
    if(data.state!=='ready') return;
    const tick=slider.valueAsNumber, index=Math.floor(tick/width);
    const {block,cached,geometries,textures}=JSON.parse(data.residency);
    if(tick<previous) stats.regressions++;
    if(previous>=0) stats.maxGap=Math.max(stats.maxGap,tick-previous);
    previous=tick;
    if(stats.districts.at(-1)?.[1]!==+data.district) stats.districts.push([tick,+data.district]);
    const row=stats.blocks[index]??={block,first:tick,frames:0,bytes:0,trace:0,geometries:0,textures:0};
    if(row.block!==block) stats.regressions++;
    row.last=tick;
    row.frames++;
    row.bytes=Math.max(row.bytes,+data.buffers+cached+Number(data.traceBuffer));
    row.trace=Math.max(row.trace,+data.traceBuffer);
    row.geometries=Math.max(row.geometries,geometries);
    row.textures=Math.max(row.textures,textures);
  }
  paint();
  const observer=new MutationObserver(paint);
  observer.observe(canvas,{attributes:true,attributeFilter:['data-paints']});
  document.querySelector('button').click();
}

async function runRouteMemory(root,tab,ready,walk) {
  const run=walk.runs[1];
  assert.equal(run.route,'grid-run');
  await tab.evaluate(`(()=>{
    const select=document.querySelector('select');
    select.selectedIndex=1;
    select.dispatchEvent(new Event('change'));
  })()`);
  await ready();
  const samples=[],misses=[];
  const epoch=performance.now();
  await tab.evaluate('('+watchRun.toString()+')('+walk.width+')');
  for(let second=0;second<run.ticks*walk.step_s+40;second++) {
    await pause(Math.max(0,epoch+1000*second-performance.now()));
    const [tick,state]=await tab.evaluate(`[document.querySelector('input[type=range]').valueAsNumber,
      document.querySelector('canvas').dataset.state]`);
    assert.ok(!['lost','error'].includes(state),state);
    try {
      samples.push({tick,...await browserSample(root,epoch)});
    } catch(error) {
      if(error.code!=='ENOENT' && error.code!=='ESRCH' && error.operator!=='deepStrictEqual') throw error;
      misses.push({tick,second,reason:error.code});
    }
    if(second%30===0) console.error({second,tick,samples:samples.length,misses:misses.length});
    if(tick===run.ticks) break;
  }
  await ready();
  const stats=await tab.evaluate('window.runStats');
  return {elapsed:performance.now()-epoch,run:1,width:walk.width,samples,misses,...stats};
}
