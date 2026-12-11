// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Run the mapped native page decoder through a real browser and static HTTP.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,basename,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as pause} from 'node:timers/promises';
import {openTab} from './browser-tab.mjs';

async function oracle(pin) {
  const {openVisualPages} = await import('/route/visual-pages.js');
  const {Box3} = await import('three');
  function check(ok,message) { if (!ok) throw Error(message); }
  const base = location.origin, api = await openVisualPages(base+'/pages/'+pin);
  const coarse = await api.loadParent();
  check(coarse.children.length===379,'missing coarse placements');
  const all = [], byRoute = {};
  const bridge = ['0,0','0,1','1,1','1,0','-1,0','-1,1'];
  const roof = ['2,1','1,1','1,2','2,2','2,0','1,0'];
  let textured = 0, maxDelta = 0, maxRoundedDelta = 0;
  const started = performance.now();
  for (const t of api.index.tiles) {
    const group = await api.loadTile(t), box = new Box3().setFromObject(group,true);
    const actual = [...box.min.toArray(),...box.max.toArray()];
    const indexed = t.visual.bounds.flat();
    const delta = Math.max(...actual.map((v,i)=>Math.abs(v-indexed[i])));
    const roundedDelta = Math.max(...actual.map((v,i)=>Math.abs(v-Math.fround(indexed[i]))));
    maxRoundedDelta = Math.max(maxRoundedDelta,roundedDelta);
    maxDelta = Math.max(maxDelta,delta);
    let triangles = 0, mesh = null, tileHasTexture = false;
    group.traverse(n => {
      if (!n.isMesh) return;
      mesh = n;
      const g = n.geometry, positions = g.getAttribute('position');
      check(positions?.count>0 && g.getAttribute('normal')?.count===positions.count, 'missing vertex attributes');
      triangles += (g.index?.count ?? positions.count)/3;
      for (const m of [].concat(n.material)) if (m.map) {
        check(m.map.image.width>0 && m.map.image.height>0,'texture undecoded'); textured++; tileHasTexture = true;
      }
    });
    check(mesh && triangles===t.visual.triangles && roundedDelta===0, 'bad triangles/bounds at '+[t.x,t.z]+': '+[triangles,delta,roundedDelta]);
    const owners = new Set(group.children.map(c=>c.userData.osage_source_node));
    check([...owners].every(Number.isInteger),'missing fine owner index');
    for (const parent of coarse.children.slice(t.parent_first,t.parent_first+t.parent_count)) {
      check(owners.has(parent.userData.osage_source_node),'coarse range maps to wrong owners');
    }
    let disposed = 0;
    mesh.geometry.addEventListener('dispose',()=>disposed++);
    all.push({tile:[t.x,t.z],bytes:t.visual.bytes,triangles,placements:group.children.length,texture:tileHasTexture});
    api.release(group); api.release(group);
    check(disposed===1 && group.children.length===0,'release did not dispose once');
  }
  check(textured===1,'expected one material with the mapped texture');
  for (const [label,cells] of [['bridge',bridge],['roof',roof],['union',[...new Set([...bridge,...roof])]]]) {
    const rows=all.filter(r=>cells.includes(r.tile.join(',')));
    check(rows.length===cells.length,'missing mapped tile');
    byRoute[label]={tiles:rows.length,bytes:rows.reduce((a,r)=>a+r.bytes,0),triangles:rows.reduce((a,r)=>a+r.triangles,0),external_texture:rows.some(r=>r.texture)};
  }
  const elapsed=performance.now()-started;
  const slow=await openVisualPages(base+'/slow/'+pin);
  const t=slow.index.tiles[0], abort=new AbortController();
  const first=slow.loadTile(t,{signal:abort.signal}).then(()=>false,e=>e.name==='AbortError');
  const second=slow.loadTile(t);
  setTimeout(()=>abort.abort(),20);
  check(await first,'cancelled read succeeded');
  const survivor=await second;
  check(survivor.children.length>0,'cancellation destroyed concurrent read');
  slow.dispose();
  check(survivor.children.length===0 && await slow.loadParent().then(()=>false,e=>e.name==='AbortError'), 'dispose lifetime');
  const damaged=await openVisualPages(base+'/bad/'+pin);
  check(await damaged.loadTile(damaged.index.tiles[0]).then(()=>false,e=>e.message.includes('divergent')), 'corrupt tile accepted');
  damaged.dispose(); api.dispose();
  return {source_sha256:api.index.source_sha256,index:pin,tiles:all.length,triangles:all.reduce((a,r)=>a+r.triangles,0),
    placements:all.reduce((a,r)=>a+r.placements,0),coarse_placements:379,textured_meshes:textured,max_bounds_delta_m:maxDelta,max_f32_bounds_delta_m:maxRoundedDelta,all_fine_fetch_decode_check_ms:elapsed,byRoute};
}

const [indexPath,threePath]=process.argv.slice(2);
assert(indexPath && threePath,'usage: node check-visual-pages.mjs STORE/PIN.json node_modules/three');
const store=dirname(resolve(indexPath)), route=dirname(fileURLToPath(import.meta.url)),three=resolve(threePath);
const pin=basename(indexPath), requests=new Map();
const server=createServer(async (request,response)=>{
  try {
    const path=new URL(request.url,'http://localhost/').pathname;
    let data, type='application/octet-stream';
    if(path==='/'){
      type='text/html';data='<script type="importmap">'+JSON.stringify({imports:{three:'/three/build/three.module.js','three/addons/':'/three/examples/jsm/'}})+'</script>';
    }else if(/^\/(pages|slow|bad)\/[a-f0-9]{64}\.[a-z0-9]+$/.test(path)){
      requests.set(path,(requests.get(path)||0)+1);
      data=await readFile(resolve(store,basename(path)));
      if(path.startsWith('/slow/') && path.endsWith('.vpage')) await pause(150);
      if(path.startsWith('/bad/') && path.endsWith('.vpage')) data[0]^=1;
    }else{
      const root=path.startsWith('/three/')?three:route;
      const file=resolve(root,path.replace(/^\/(three|route)\//,''));
      if(!file.startsWith(root+sep) || !file.endsWith('.js')) throw Error('unexpected path');
      data=await readFile(file);type='text/javascript';
    }
    response.writeHead(200,{'Content-Type':type});response.end(data);
  }catch{response.writeHead(404);response.end();}
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const home=await mkdtemp(resolve(tmpdir(),'osage-browser-pages-'));
const chrome=spawn(process.env.CHROME || 'chromium',['--headless=new','--disable-gpu','--no-sandbox','--disable-background-networking',
  '--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+home,'about:blank'],{stdio:'ignore'});
const exit=new Promise(resolve=>chrome.once('exit',resolve));
try{
  let port;
  for(let i=0;i<100 && !port;i++){
    try{port=(await readFile(resolve(home,'DevToolsActivePort'),'utf8')).split('\n')[0];}catch{await pause(100);}
  }
  assert(port,'Chromium debugger did not start');
  const tab=await openTab('http://127.0.0.1:'+port);
  try{
    await tab.call('Page.enable');
    await tab.call('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/'});
    await tab.waitFor("document.readyState==='complete' && location.protocol==='http:'");
    const result=await tab.evaluate('('+oracle.toString()+')('+JSON.stringify(pin)+')');
    const counted=type=>[...requests].filter(([p])=>p.startsWith('/pages/')&&p.endsWith(type)).reduce((n,[,v])=>n+v,0);
    assert.equal(counted('.vpage'),290); assert.equal(counted('.png'),1);
    assert.equal([...requests].filter(([p])=>p.startsWith('/slow/')&&p.endsWith('.vpage'))[0][1],1);
    console.log(JSON.stringify({...result,visual_http_requests:{index:counted('.json'),coarse:counted('.coarse'),fine:counted('.vpage'),texture:counted('.png')}},null,2));
  }finally{await tab.close();}
}finally{
  chrome.kill();await exit;server.closeAllConnections();await new Promise(ok=>server.close(ok));await rm(home,{recursive:true,force:true,maxRetries:5,retryDelay:120});
}
