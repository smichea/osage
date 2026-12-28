// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Usage in a private loopback namespace: PARIS_SERVER MANIFEST FRESH_OUT [ordinary|feedback|paced]
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,rmSync,openSync,closeSync} from 'node:fs';
import {createServer} from 'node:http';
import {networkInterfaces,tmpdir} from 'node:os';
import {dirname,join,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {build} from 'vite';

assert(Object.values(networkInterfaces()).flat().every(a=>a.internal));
const [server,manifest,out,clock='ordinary']=process.argv.slice(2);
assert(['ordinary','feedback','paced'].includes(clock));
mkdirSync(out);
const hash=data=>createHash('sha256').update(data).digest('hex');
const bytes=readFileSync(manifest);
assert.equal(basename(manifest),hash(bytes)+'.json');
const {files}=JSON.parse(bytes);
function load(role){
  const file=readFileSync(join(dirname(dirname(manifest)),files[role].path));
  assert.equal(hash(file),files[role].sha256);
  return JSON.parse(file);
}
async function bundle(name){
  const entry=fileURLToPath(new URL(name,import.meta.url));
  const result=await build({configFile:false,logLevel:'error',build:{
    write:false,minify:false,target:'esnext',lib:{entry,formats:['es'],fileName:'walk'},
  }});
  const chunks=[result].flat().flatMap(r=>r.output).filter(item=>item.type==='chunk');
  assert.equal(chunks.length,1);
  return chunks[0].code;
}
const worker=await bundle('./walk-worker.js'),client=await bundle('./cygnes-browser.js');
const result=Promise.withResolvers(),children=[];
// A process can exit before the page is listening.
result.promise.catch(()=>{});
function launch(exe,args,name,env=process.env){
  const fd=openSync(join(out,name+'.log'),'wx');
  const child=spawn(exe,args,{env,stdio:['ignore',fd,fd]});
  closeSync(fd);
  children.push(child);
  child.once('error',result.reject);
  child.once('exit',code=>result.reject(Error(name+' exited '+code)));
}
const profile=mkdtempSync(join(tmpdir(),'cygnes-'));
const page=createServer();
let timer;
try{
  launch(server,['--visit-manifest',manifest,'--visit-fixed-walk',
    ...(clock==='ordinary'?[]:['--visit-walk-admission-hint']),'--content-url','http://127.0.0.1/',
    '--listen','127.0.0.1:0','--webtransport','off'],'server',
    {...process.env,NO_COLOR:'1',RUST_LOG:'osage_server::gateway=info,osage_door_motion=trace,osage_input_timing=trace'});
  let address;
  for(let i=0;i<500 && !address;i++){
    await Promise.race([delay(20),result.promise]);
    address=/gateway listening \(WebSocket\).*address=(127\.0\.0\.1:\d+)/.exec(readFileSync(join(out,'server.log'),'utf8'))?.[1];
  }
  assert(address);
  const scene=JSON.stringify({address,clock,route:load('route'),contact:load('contact')});
  page.on('request',async(req,res)=>{
    if(req.method==='POST' && (req.url==='/result'||req.url==='/progress')){
      let data='';
      for await(const part of req)data+=part;
      res.end();
      if(req.url==='/result')result.resolve(data);
      else console.log(data);
    }else if(req.url==='/')res.end('<!doctype html><script type="module" src="/client.js"></script>');
    else if(req.url==='/scene')res.end(scene);
    else if(req.url==='/client.js'||req.url==='/route/walk-worker.bundle.js'){
      res.setHeader('content-type','text/javascript');
      res.end(req.url==='/client.js'?client:worker);
    }else res.writeHead(404).end();
  });
  page.listen(0,'127.0.0.1');
  await once(page,'listening');
  launch(process.env.CHROMIUM??'chromium',['--headless=new','--no-sandbox','--disable-gpu',
    '--disable-dev-shm-usage','--no-first-run','--disable-background-networking','--mute-audio',
    '--user-data-dir='+profile,'http://127.0.0.1:'+page.address().port+'/'],'browser');
  timer=setTimeout(()=>result.reject(Error('browser timeout')),130000);
  const data=JSON.parse(await result.promise);
  writeFileSync(join(out,'receipt.json'),JSON.stringify({...data,clock,server:hash(readFileSync(server)),manifest:hash(bytes),worker:hash(worker),client:hash(client)})+'\n');
  assert(!data.error,data.stack||data.error);
  console.log(data.frames.length);
}finally{
  clearTimeout(timer);
  page.close();
  page.closeAllConnections();
  await Promise.all(children.map(async child=>{
    if(child.exitCode===null && child.signalCode===null && child.pid){
      const ended=once(child,'exit');
      child.kill();
      await ended;
    }
  }));
  rmSync(profile,{recursive:true,force:true,maxRetries:3});
}
