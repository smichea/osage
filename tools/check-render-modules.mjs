// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Run isolated WebGL checks using the installed Three and software Chromium.
// No world, asset server, display, credentials or hardware adapter required.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {openTab} from '../worlds/ville-paris/visit/route/browser-tab.mjs';

const checks={
  limestone:'/crates/osage-procedural/web/check-limestone.mjs',
  foliage:'/crates/osage-hologram/web/check-foliage-coverage.mjs',
  depth:'/crates/osage-hologram/web/check-depth-motion.mjs',
  scale:'/crates/osage-hologram/web/check-scale-switch.mjs',
  oblique:'/crates/osage-hologram/web/check-oblique-switch.mjs',
  turn:'/crates/osage-hologram/web/check-turn-resolve.mjs',
};
// The optional replay consumes an existing --bridge-grids result. Serve
// only its named frames. The browser checks each decoded readback hash.
const files=new Map();
async function gridInputs(dir){
  const {manifest,receipt,runs}=JSON.parse(await readFile(join(dir,'grids.profiles.json'),'utf8'));
  const digest=/^[a-f0-9]{64}$/;
  for(const hash of [manifest,receipt,runs[0].field])assert.match(hash,digest);
  assert.deepEqual(runs.map(r=>r.height),[720,1080,1440]);
  const base=runs[0],labels=base.views.map(v=>v.label);
  assert.deepEqual(labels,['return','outward','post','foot','sunset']);
  assert(base.clearance?.minimum>0);
  for(const run of runs){
    assert.equal(run.mode,'full');
    assert.equal(run.original,false);
    assert.equal(run.field,base.field);
    assert.deepEqual(run.clearance,base.clearance);
    assert.deepEqual(run.views.map(v=>v.label),labels);
  }
  const views=labels.map((label,i)=>{
    const ref=base.views[i];
    assert(ref.eye.length===3 && [3,4].includes(ref.aim.length) &&
      [...ref.eye,...ref.aim].every(Number.isFinite));
    assert.equal(ref.name,label==='sunset'?'sunset':'sun');
    const frames=runs.map(({height,views})=>{
      const v=views[i];
      for(const key of ['eye','aim','name'])assert.deepEqual(v[key],ref[key],label+' '+key);
      const {auto,full}=v.draws[0];
      assert(auto.main.profiles>0 && auto.main.profiles<full.main.profiles);
      assert(v.differences.auto.over16>0);
      if(v.differences.crossed?.changed===0)assert.equal(v.hashes.crossed,v.hashes.full);
      for(const pass of ['main','mirror']){
        assert.deepEqual(full[pass],ref.draws[0].full[pass],label+' '+pass);
        assert.equal(auto[pass].triangles-auto[pass].profiles,full[pass].triangles-full[pass].profiles);
      }
      function input(role){
        const file=height+'-'+label+'-'+role+'.png',hash=v.hashes[role];
        assert.match(hash,digest);
        files.set('/frames/'+file,join(dir,file));
        return {file,hash};
      }
      return {width:height*16/9,height,auto:input('auto'),full:input('full'),over16:v.differences.auto.over16};
    });
    return {label,frames};
  });
  return {manifest,receipt,views};
}

let grids;
if(process.argv[2]==='--grids'){
  assert(process.argv.length===4 || process.argv.length===5 && process.argv[4]==='--time',
    'Expected --grids DIRECTORY [--time]');
  grids=await gridInputs(process.argv[3]);
  grids.time=process.argv[4]==='--time';
  checks.grids='/crates/osage-hologram/web/check-resolve-grids.mjs';
}
const names=grids?['grids']:process.argv.length>2?process.argv.slice(2):Object.keys(checks);
for(const name of names)assert(Object.hasOwn(checks,name),'Unknown rendering check '+name);

const server=createServer(async(req,res)=>{
  const path=req.url;
  if(files.has(path)){
    try{
      const data=await readFile(files.get(path));
      res.setHeader('Content-Type','image/png');
      res.end(data);
    }catch{res.writeHead(404).end();}
    return;
  }
  if(path==='/'){
    res.setHeader('Content-Type','text/html');
    res.end('<!doctype html><script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js"}}</script>');
    return;
  }
  if(/^\/crates\/osage-(procedural|hologram)\/web\/[a-z0-9-]+\.mjs$/.test(path) ||
     /^\/node_modules\/three\/build\/three\.(module|core)\.js$/.test(path)){
    try {
      const source=await readFile(new URL('..'+path,import.meta.url));
      res.setHeader('Content-Type','text/javascript');
      res.end(source);
      return;
    }catch{/* fall through to a local 404 */}
  }
  res.writeHead(404).end();
});

async function run(path,inputs){
  const T=await import('three');
  const {check}=await import(path);
  const r=new T.WebGLRenderer({antialias:false,preserveDrawingBuffer:true,alpha:Boolean(inputs)});
  const gl=r.getContext();
  try{
    const info=gl.getExtension('WEBGL_debug_renderer_info');
    const adapter=info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
    if(!adapter?.includes('SwiftShader'))throw Error('Expected the software renderer');
    r.debug.onShaderError=(gl,program,vertex,fragment)=>{
      throw Error([gl.getProgramInfoLog(program),gl.getShaderInfoLog(vertex),gl.getShaderInfoLog(fragment)].join('\n'));
    };
    const result=await check(r,inputs);
    if(gl.isContextLost() || gl.getError()!==gl.NO_ERROR)throw Error('Invalid WebGL run');
    return {adapter,three:T.REVISION,result};
  }finally{r.dispose();r.forceContextLoss();}
}

server.listen(0,'127.0.0.1');
await once(server,'listening');
const home=await mkdtemp(join(tmpdir(),'osage-render-'));
const chrome=spawn('chromium',['--headless=new','--no-first-run','--disable-background-networking',
  '--disable-component-update','--disable-extensions','--disable-dev-shm-usage',
  '--use-angle=swiftshader','--enable-unsafe-swiftshader','--remote-debugging-address=127.0.0.1',
  '--remote-debugging-port=0','--user-data-dir='+home,'about:blank'],{stdio:['ignore','ignore','pipe']});
let diagnostics='';
chrome.stderr.on('data',data=>{diagnostics=(diagnostics+data).slice(-2000);});
const exit=once(chrome,'exit');
try{
  let port;
  for(let i=0;i<150 && chrome.exitCode===null;i++){
    try{port=(await readFile(join(home,'DevToolsActivePort'),'utf8')).split('\n')[0];}
    catch(e){if(e.code!=='ENOENT')throw e;}
    if(port)break;
    await delay(100);
  }
  assert(port,diagnostics || 'Chromium did not start');
  const tab=await openTab('http://127.0.0.1:'+port);
  try{
    const {product}=await tab.call('Browser.getVersion');
    await tab.call('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/'});
    await tab.waitFor("location.protocol==='http:' && document.readyState==='complete'");
    for(const name of names){
      const record=await tab.evaluate('('+run+')(...'+JSON.stringify([checks[name],grids])+')');
      console.log(JSON.stringify({name,product,...record}));
    }
  }finally{await tab.close();}
}finally{
  chrome.kill();
  await exit;
  server.closeAllConnections();
  server.close();
  await rm(home,{recursive:true,force:true,maxRetries:5});
}
