// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Local Chromium replay of full gateway selections and the matching Rust packets.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {cpus,tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {openTab} from './visit/route/browser-tab.mjs';
import {audit} from './check-shooter-draws.mjs';
import {crossCheck} from './check-state-layout-cost.mjs';
import {measureThread} from './state-thread-time.mjs';

const [binary,cell,...options] = process.argv.slice(2);
assert(options.every(o=>['--reverse','--thread-cpu','--batch-four'].includes(o)));
const reverse = options.includes('--reverse'), thread = options.includes('--thread-cpu');
const batch = options.includes('--batch-four') ? 4 : 1;
assert(thread || batch===1,'--batch-four requires --thread-cpu');
assert(binary && cell,'usage: node check-state-browser.mjs RUST_EXAMPLE CELL [--reverse] [--thread-cpu [--batch-four]]');
const hash = data=>createHash('sha256').update(data).digest('hex');
const raw = [], indices = [], frames = [];
const verified = await audit(cell,undefined,{
  state(index,bytes) {indices.push(index); raw.push(bytes);},
  frame(offset,poses) {frames.push([offset,[...poses]]);}
});
const capture = await readFile(join(cell,'shooter-draws.json'));
assert.equal(hash(capture),verified.trace_sha256);
const {messages,start,transform,display} = JSON.parse(capture);
const {packed} = crossCheck(binary,transform,raw);
const packets = indices.map((offset,i)=>[offset,raw[i].toString('base64'),packed[i].toString('base64')]);
const data = JSON.stringify({messages,start,transform,display,frames,packets,reverse,thread,batch});

async function run(input) {
  const {v0,World,components,types} = await import('@osage/sdk');
  const {fromBinary,toBinary} = await import('@bufbuild/protobuf');
  const {readState} = await import('/layouts.mjs');
  const {messages,start,transform,display,frames,packets} = input;
  const check = (ok,note)=>{ if (!ok) throw Error(note); };
  check(crossOriginIsolated,'missing timer isolation');
  const make = ()=>new World({projectedTransformSource:0,
    schemas:{types:[{id:transform,name:types.transform},{id:display,name:'paris.tag_display/1'}]}});
  const parse = bytes=>fromBinary(v0.ServerMessageSchema,bytes);
  const items = messages.map(s=>({message:parse(Uint8Array.fromBase64(s))}));
  for (const [at,full,packed] of packets) {
    check(items[at].message.message.case==='state','wrong State callback');
    items[at].raw = Uint8Array.fromBase64(full);
    items[at].packed = Uint8Array.fromBase64(packed);
  }
  const ordinary = make(), trial = make();
  let cursor = 0, samples = 0, measured = 0, accepted = 0, totalEvents = 0;
  function verify(end) {
    while (cursor<end) {
      const {raw,packed,message} = items[cursor];
      check(!!raw === (message.message.case==='state'),'unpaired State');
      const a = raw ? parse(raw) : message;
      const b = packed ? readState(packed,transform) : message;
      if (raw) {
        const bytes = toBinary(v0.ServerMessageSchema,b);
        check(bytes.length===raw.length && bytes.every((x,j)=>x===raw[j]),'State bytes changed');
      }
      const left = ordinary.apply(a), right = trial.apply(b);
      totalEvents += left.length;
      check(left.length===right.length && left.every((e,j)=>e.entity===right[j].entity &&
        e.kind===right[j].kind && e.typeName===right[j].typeName),'SDK event mismatch');
      if (raw && cursor>=start) {
        measured++;
        accepted += left.filter(e=>e.typeName===types.transform).length;
      }
      cursor++;
    }
  }
  for (const [offset,expected] of frames) {
    verify(offset);
    for (const world of [ordinary,trial]) {
      let i = 0;
      for (const id of world.entities()) {
        const pose = world.get(id,types.transform,components.TransformSchema);
        if (!pose) continue;
        const row = expected[i++];
        check(row && row[0]===String(id) && row[1]===toBinary(components.TransformSchema,pose).toBase64(),
          'unexpected sampled transform at '+offset);
      }
      check(i===expected.length,'missing sampled pose');
    }
    samples += expected.length;
  }
  verify(items.length);

  if (input.thread) {
    // One synchronous pass between CDP thread-clock samples, including admission.
    function replayAll(compact) {
      const world = make();
      let events = 0;
      for (const {raw,packed,message} of items) {
        const msg = raw ? (compact ? readState(packed,transform) : parse(raw)) : message;
        events += world.apply(msg).length;
      }
      check(events===totalEvents,'thread pass event count changed');
      return events;
    }
    for (let i=0;i<4;i++) replayAll((i%2===1)!==input.reverse);
    window.statePass = compact=>{
      let events = 0;
      for (let i=0;i<input.batch;i++) events += replayAll(compact);
      return events;
    };
    return {frames:frames.length,samples,measured,accepted,callbacks:items.length,totalEvents};
  }

  // Attribute each callback to the first recorded frame that could read it.
  const counts = new Uint32Array(frames.length+1);
  let frame = 0;
  for (let i=start;i<items.length;i++) {
    if (!items[i].raw) continue;
    while (frame<frames.length && frames[frame][0]<=i) frame++;
    items[i].frame = frame;
    counts[frame]++;
  }
  const active = Array.from(counts.keys()).filter(i=>i<frames.length && counts[i]);
  check(active.length>0,'no State arrivals before any measured frame');
  // Exclude non-State callbacks, setup, frame validation and result handling from timing.
  function pass(compact) {
    const world = make();
    const byFrame = new Float64Array(counts.length);
    let elapsed = 0, changes = 0;
    for (let i=0;i<items.length;i++) {
      const {raw,packed,message} = items[i];
      if (!raw) { world.apply(message); continue; }
      const before = performance.now();
      const events = world.apply(compact ? readState(packed,transform) : parse(raw));
      const after = performance.now();
      if (i>=start) {
        elapsed += after-before;
        byFrame[items[i].frame] += after-before;
        changes += events.length;
      }
    }
    check(changes===accepted,'timed SDK event count changed');
    const times = active.map(i=>byFrame[i]*1000).sort((a,b)=>a-b);
    return {mean_us:elapsed*1000/measured,active_frame_p95_us:times[Math.ceil(.95*times.length)-1]};
  }
  pass(input.reverse); pass(!input.reverse);
  const rounds = [];
  for (let i=0;i<12;i++) {
    await new Promise(resolve=>setTimeout(resolve,0));
    const first = (i%2===1)!==input.reverse;
    const a = pass(first), b = pass(!first);
    rounds.push({packedFirst:first,ordinary:first?b:a,packed:first?a:b});
  }
  function median(values) {
    const sorted = values.sort((a,b)=>a-b), mid = sorted.length/2;
    return (sorted[mid-1]+sorted[mid])/2;
  }
  const delta = rows=>median(rows.map(r=>r.packed.mean_us-r.ordinary.mean_us));
  return {frames:frames.length,samples,measured,accepted,activeFrames:active.length,
    afterFinalFrame:counts.at(-1),maxPacketsBeforeFrame:Math.max(...active.map(i=>counts[i])),rounds,
    median_us:{
      ordinary:median(rounds.map(r=>r.ordinary.mean_us)),packed:median(rounds.map(r=>r.packed.mean_us)),
      ordinary_frame_p95:median(rounds.map(r=>r.ordinary.active_frame_p95_us)),
      packed_frame_p95:median(rounds.map(r=>r.packed.active_frame_p95_us)),
      paired_delta:delta(rounds),ordinary_first_delta:delta(rounds.filter(r=>!r.packedFirst)),
      packed_first_delta:delta(rounds.filter(r=>r.packedFirst))}};
}

const imports = {'@osage/sdk':'/sdk/index.js','@bufbuild/protobuf':'/pb/index.js',
  '@bufbuild/protobuf/codegenv2':'/pb/codegenv2/index.js','@bufbuild/protobuf/wkt':'/pb/wkt/index.js'};
const roots = {sdk:import.meta.resolve('@osage/sdk'),pb:import.meta.resolve('@bufbuild/protobuf')};
const modules = {};
const server = createServer(async (req,res)=>{
  try {
    let source, mime = 'text/javascript';
    if (req.url==='/') {
      mime = 'text/html';
      source = '<script type="importmap">'+JSON.stringify({imports})+'</script>';
    } else {
      const match = /^\/(sdk|pb)\/([a-zA-Z0-9_/-]+\.js)$/.exec(req.url);
      if (req.url==='/layouts.mjs') source = await readFile(new URL('./score-state-layouts.mjs',import.meta.url));
      else if (match) source = await readFile(new URL(match[2],roots[match[1]]));
      else throw Error('unserved');
      modules[req.url] = hash(source);
    }
    res.writeHead(200,{'Content-Type':mime,'Cross-Origin-Opener-Policy':'same-origin',
      'Cross-Origin-Embedder-Policy':'require-corp'});
    res.end(source);
  } catch {res.writeHead(404);res.end();}
});
const home = await mkdtemp(join(tmpdir(),'osage-state-browser-'));
server.listen(0,'127.0.0.1');
await once(server,'listening');
const chrome = spawn(process.env.CHROMIUM || 'chromium',[
  '--headless=new','--disable-gpu','--disable-background-networking','--disable-component-update',
  '--disable-extensions','--disable-sync','--no-first-run','--remote-debugging-port=0',
  '--user-data-dir='+home,'about:blank'
],{stdio:'ignore'});
const exit = once(chrome,'exit');
try {
  let port;
  for(let i=0;i<150 && !port && chrome.exitCode===null;i++){
    try {port=(await readFile(join(home,'DevToolsActivePort'),'utf8')).split('\n')[0];}
    catch (err) {if (err.code!=='ENOENT') throw err; await pause(100);}
  }
  assert(port,'Chromium did not start');
  const tab = await openTab('http://127.0.0.1:'+port);
  try {
    const {product} = await tab.call('Browser.getVersion');
    await tab.call('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/'});
    await tab.waitFor("location.protocol==='http:' && document.readyState==='complete'");
    const result = await tab.evaluate('('+run.toString()+')('+data+')');
    if (thread) {
      result.thread = await measureThread(tab,reverse,raw.length,batch);
      assert(result.thread.rows.every(row=>row.events===result.totalEvents*batch));
    }
    const receipt = JSON.parse(await readFile(join(cell,'../receipt.json')));
    assert.equal(modules['/layouts.mjs'],verified.codec.layouts_sha256);
    assert.equal(modules['/sdk/world.js'],verified.world_sha256);
    assert.equal(modules['/sdk/gen/osage/v0/protocol_pb.js'],receipt.sdk_protocol_sha256);
    assert.equal(modules['/sdk/session.js'],receipt.sdk_session_sha256);
    for (const [field,key] of [['frames','frames'],['samples','samples'],['accepted','accepted'],['measured','packets']])
      assert.equal(result[field],verified.codec[key]);
    console.log(JSON.stringify({product,cpu:cpus()[0].model,trace_sha256:verified.trace_sha256,
      rust_sha256:hash(await readFile(binary)),modules,codec:verified.codec,result},null,2));
  } finally {await tab.close();}
} finally {
  chrome.kill();
  await exit;
  server.closeAllConnections();
  server.close();
  await rm(home,{recursive:true,force:true,maxRetries:5});
}
