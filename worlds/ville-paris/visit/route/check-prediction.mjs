// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Called by check-s5.py --prediction inside its impaired network namespace.
import assert from 'node:assert/strict';
import {writeFile, readFile, access} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';
import {openTab} from './browser-tab.mjs';

// Each send contains the oldest pending inputs, from the current ack + 1
// through the packet's recorded sequence. Match first sends to actual server poses.
function submissionTiming(rows, beforeCut) {
  const inputs=new Map(), times={localToSend:[],sendToRegionStamp:[],regionStampToReceipt:[]};
  let ack=0;
  for (const row of rows) {
    if (row.kind==='physical') {
      ack=row.ack;
      if (row.forward && row.t<beforeCut && !inputs.has(row.n)) inputs.set(row.n,{local:row.t});
    } else if (row.kind==='replay') {
      ack=row.n;
    } else if (row.kind==='send' && row.t<beforeCut) {
      assert(row.n>ack && row.n-ack<=24);
      for (let seq=ack+1;seq<=row.n;seq++) {
        const input=inputs.get(seq);
        if (input && input.sent===undefined) input.sent=row.t;
      }
    } else if (row.kind==='server' && row.server<beforeCut) {
      const input=inputs.get(row.n);
      if (!input || input.sent===undefined || input.counted) continue;
      input.counted=true;
      times.localToSend.push(input.sent-input.local);
      times.sendToRegionStamp.push(row.server-input.sent);
      times.regionStampToReceipt.push(row.t-row.server);
    }
  }
  const samples=times.localToSend.length;
  assert(samples>=8,'insufficient matched walking samples before the outage');
  const result={samples};
  for (const [name,values] of Object.entries(times)) {
    values.sort((a,b)=>a-b);
    const at=q=>Math.round(values[Math.ceil(q*samples)-1]*10)/10;
    result[name]={p50_ms:at(.5),p95_ms:at(.95)};
  }
  return result;
}

if (process.argv[2]==='--timing') {
  const {samples,beforeCut}=JSON.parse(await readFile(process.argv[3],'utf8'));
  console.log(JSON.stringify(submissionTiming(samples,beforeCut)));
  process.exit(0);
}

const [debug, site, gateway, transport, digest, marker, out, mode, ...options] = process.argv.slice(2);
const tab = await openTab(debug);
async function install(baseline,worker) {
  const {default:RAPIER} = await import('/rapier/rapier.es.js');
  const {Session, World, components, types} = await import('@osage/sdk');
  const {createFileRegistry,fromBinary} = await import('@bufbuild/protobuf');
  const rows = window.walkSamples = [];
  if (worker) {
    const Original=window.Worker;
    window.Worker=class extends Original {
      constructor(url,options) {
        const sportingWorker=String(url)==='/route/walk-worker.bundle.js';
        super(sportingWorker ? '/route/check-worker.bundle.js' : url,options);
        if(sportingWorker) {
          this.postMessage({type:'trace',data:performance.timeOrigin});
          this.addEventListener('message',({data})=>{if(data.type==='walkTrace') rows.push(...data.data);});
        }
      }
    };
  }
  document.addEventListener('visibilitychange',()=>rows.push({kind:'visibility',hidden:document.hidden,t:performance.now()}));
  const at = () => performance.now();
  const xyz = p => [p.x,p.y,p.z];
  // Independently read the accepted server component through a second SDK replica.
  const packetSchema=new WeakMap();
  const listen = Session.prototype.onMessage;
  Session.prototype.onMessage = function(listener) {
    const w = new World(this.welcome), who = this.welcome.identity.perWorldId;
    let holdAdmission = !baseline;
    const held = [];
    window.releaseWalkAdmission = () => {
      holdAdmission = false;
      for (const envelope of held) listener(envelope);
      return held.length;
    };
    const files = this.welcome.schemas.descriptors.file;
    const reg=createFileRegistry(files.find(f=>f.package==='paris.v1'),n=>files.find(f=>f.name===n));
    const schema=reg.getMessage('paris.v1.WalkPose');
    packetSchema.set(this,reg.getMessage('paris.v1.WalkSteps'));
    return listen.call(this, envelope=>{
      const events=w.apply(envelope), actor=w.controlledBy(who);
      if (actor!==undefined && events.some(e=>e.entity===actor && (e.kind==='entered' || e.typeName==='paris.walk_pose/1' || e.typeName===types.transform))) {
        const transform=w.get(actor,types.transform,components.TransformSchema);
        if (transform?.translation) rows.push({kind:'transform',t:at(),actor:String(actor),p:xyz(transform.translation),
          rotation:transform.rotation && [transform.rotation.x,transform.rotation.y,transform.rotation.z,transform.rotation.w]});
        const p=w.get(actor,'paris.walk_pose/1',schema);
        if (!worker && p && envelope.message.case==='state' && events.some(e=>e.entity===actor && e.typeName==='paris.walk_pose/1')) {
          const state=envelope.message.value;
          rows.push({kind:'server',t:at(),server:Number(state.serverTimeUs)/1000-performance.timeOrigin,
                     tick:String(state.tick),actor:String(actor),n:Number(p.applied),p:xyz(p)});
        }
      }
      const m = envelope.message;
      if (holdAdmission && actor !== undefined && m.value?.entity === actor &&
          (m.case === 'entityEnter' || m.case === 'componentChanged')) held.push(envelope);
      else listener(envelope);
    });
  };
  const packet = Session.prototype.sendIntent;
  Session.prototype.sendIntent = function(n,actor,type,value) {
    const wire=fromBinary(packetSchema.get(this),value);
    rows.push({kind:'send',t:at(),first:Number(wire.first),count:wire.steps.length,bytes:value.length,n:Number(n),actor:String(actor),transport:this.transport});
    return packet.call(this,n,actor,type,value);
  };
  // Read the kinematic body at draw time for the baseline as well as the controlled client.
  let capsule;
  const next = RAPIER.RigidBody.prototype.setNextKinematicTranslation;
  RAPIER.RigidBody.prototype.setNextKinematicTranslation = function(position) {
    capsule=this;
    return next.call(this,position);
  };
  if (!baseline) {
    const {WalkPrediction} = await import('/route/prediction.js');
    const body = pred => {
      const pos=pred.walker.position;
      return [pos.x,pos.y-pred.walker.foot,pos.z];
    };
    const step=WalkPrediction.prototype.step;
    WalkPrediction.prototype.step=function(input) {
      const previous=this.applied+BigInt(this.pending.length);
      step.call(this,input);
      rows.push({kind:'physical',t:at(),n:Number(this.applied)+this.pending.length,ack:Number(this.applied),
                 forward:input.forward,right:input.right,heading:input.heading,grounded:this.position.grounded,numbered:this.applied+BigInt(this.pending.length)>previous,p:body(this)});
    };
    const reconcile=WalkPrediction.prototype.reconcile;
    WalkPrediction.prototype.reconcile=function(pose) {
      const from=body(this), previous=this.applied;
      reconcile.call(this,pose);
      if (previous!==this.applied) rows.push({kind:'replay',t:at(),n:Number(this.applied),remaining:this.pending.length,from,p:body(this)});
    };
  }
  // Observe the actual eye pose given to Three on each ordinary frame.
  const devtools=window.__THREE_DEVTOOLS__=new EventTarget();
  devtools.addEventListener('observe', ({detail:renderer})=>{
    if (!renderer.isWebGLRenderer) return;
    const render=renderer.render;
    renderer.render=function(scene,camera) {
      const pos=capsule?.translation(), shape=capsule?.collider(0);
      rows.push({kind:'display',t:at(),p:[camera.position.x,camera.position.y-1.65,camera.position.z],
                 feet:pos && [pos.x,pos.y-shape.radius()-shape.halfHeight(),pos.z]});
      return render.call(this,scene,camera);
    };
  });
  window.addEventListener('keydown',e=>rows.push({kind:'keydown',t:at(),trusted:e.isTrusted,code:e.code}));
}
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const p95=values=>values.sort((a,b)=>a-b)[Math.ceil(.95*values.length)-1];
try {
  const url=new URL('/route.html',site);
  url.search=new URLSearchParams({world:gateway,transport});
  if (options.includes('--worker')) url.searchParams.set('walk-worker','1');
  if (options.includes('--deadline-clock')) url.searchParams.set('walk-clock','deadline');
  if (options.includes('--confirmed-idle')) url.searchParams.set('confirmed-idle','1');
  await tab.call('Page.navigate',{url:url.href});
  await tab.waitFor("document.querySelector('#join-visit')?.hidden === false");
  await tab.evaluate('('+install.toString()+')('+String(mode==='baseline')+','+options.includes('--worker')+')');
  await tab.evaluate("document.querySelector('#credential').value="+JSON.stringify(process.env.OSAGE_VISIT_CREDENTIAL)+";document.querySelector('#join-visit').requestSubmit()");
  await tab.waitFor("document.querySelector('#status').textContent.includes('quartier chargés') && walkSamples.some(s=>s.kind==='transform')");
  let waitingFrames;
  if (mode!=='baseline') {
    await tab.waitFor("document.querySelector('#surface').textContent === 'En attente du piéton'");
    await tab.evaluate("document.querySelector('#walk').focus()");
    const arrow = {key:'ArrowUp',code:'ArrowUp',windowsVirtualKeyCode:38};
    const draws = "walkSamples.filter(s=>s.kind==='display').length";
    const first = await tab.evaluate(draws);
    await tab.call('Input.dispatchKeyEvent',{type:'keyDown',...arrow});
    await pause(800);
    await tab.waitFor(draws+' >= '+(first+3));
    await tab.call('Input.dispatchKeyEvent',{type:'keyUp',...arrow});
    waitingFrames = (await tab.evaluate(draws)) - first;
    assert.equal(await tab.evaluate("parseInt(document.querySelector('#distance').value,10)"),0);
    assert.equal(await tab.evaluate("walkSamples.some(s=>s.kind==='send')"),false);
    assert(await tab.evaluate("releaseWalkAdmission()") > 0);
    await tab.waitFor("walkSamples.some(s=>s.kind==='server')");
  }
  // Let shader compilation and the initial GLB draw finish before injecting the key.
  await pause(2400);
  assert.equal(await tab.evaluate("document.querySelector('#door-status').dataset.manifest"),digest);
  const key=type=>tab.call('Input.dispatchKeyEvent',{type,key:'w',code:'KeyW',windowsVirtualKeyCode:87});
  await tab.evaluate("document.querySelector('#walk').focus()");
  const starts = [];
  await key('keyDown');
  if (options.includes('--start-stop')) {
    const started=await tab.evaluate('performance.now()');
    await pause(options.includes('--long-walk') ? 8000 : 1800);
    await key('keyUp');
    const stopped=await tab.evaluate('performance.now()');
    await pause(800);
    const centre=await tab.evaluate("(()=>{const r=document.querySelector('#walk').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
    await tab.call('Input.dispatchMouseEvent',{type:'mouseMoved',...centre});
    await tab.call('Input.dispatchMouseEvent',{type:'mousePressed',...centre,button:'left',buttons:1,clickCount:1});
    await tab.call('Input.dispatchMouseEvent',{type:'mouseMoved',x:centre.x+20,y:centre.y,button:'left',buttons:1});
    await tab.call('Input.dispatchMouseEvent',{type:'mouseReleased',x:centre.x+20,y:centre.y,button:'left',buttons:0,clickCount:1});
    const turned=await tab.evaluate('performance.now()');
    await pause(1200);
    await key('keyDown');
    const restarted=await tab.evaluate('performance.now()');
    starts.push({started,stopped,turned,restarted});
  }
  await pause(options.includes('--long-walk') ? 8000 : 2600);
  const beforeCut=await tab.evaluate('performance.now()');
  await writeFile(marker,'start');
  // The runner drops all traffic for two seconds; wait for its explicit completion.
  const deadline=Date.now()+10000;
  while (!await access(marker+'.restored').then(()=>true,()=>false)) {
    if (Date.now()>deadline) throw Error('No network recovery marker');
    await pause(50);
  }
  const restored=await tab.evaluate('performance.now()');
  await pause(2000);
  if (mode==='sustained') {
    await tab.waitFor(`(() => {
      const cap=walkSamples.find(s=>s.kind==='physical' && s.t>=${beforeCut} && s.t<${restored} && s.n-s.ack===48);
      const resumed=cap && walkSamples.find(s=>s.kind==='physical' && s.n>cap.n && s.t>=${restored});
      if (!resumed) return false;
      return new Set(walkSamples.filter(s=>s.kind==='server' && s.n>=resumed.n && s.server>=resumed.t)
        .map(s=>s.n)).size >= 60;
    })()`);
  }
  await key('keyUp');
  const released=await tab.evaluate('performance.now()');
  await pause(1600);
  const samples=await tab.evaluate('walkSamples.slice().sort((a,b)=>a.t-b.t)');
  let independence;
  if(options.includes('--worker-checks')) {
    // Independent of the timed walk and recovery samples above.
    await key('keyDown');
    await pause(350);
    const block=await tab.evaluate("(()=>{const start=performance.now();while(performance.now()-start<260){}return [start,performance.now()]})()");
    // Keep the physical key down while hiding. Blur must clear the held stride.
    const front=await openTab(debug);
    try {
      await front.call('Page.bringToFront');
      await pause(600);
    } finally {await front.close();await tab.call('Page.bringToFront');}
    await pause(400);
    await key('keyUp');
    const extra=await tab.evaluate('walkSamples.slice().sort((a,b)=>a.t-b.t)');
    const between=(s,a,b)=>s.t>a && s.t<b;
    const active=extra.filter(s=>between(s,...block));
    const hidden=extra.find(s=>s.kind==='visibility' && s.hidden && s.t>block[1]);
    const visible=hidden && extra.find(s=>s.kind==='visibility' && !s.hidden && s.t>hidden.t);
    const physical=active.filter(s=>s.kind==='physical' && s.numbered && s.forward);
    const hiddenSteps=hidden && visible && extra.filter(s=>s.kind==='physical' && between(s,hidden.t+100,visible.t)).length;
    independence={block,numbered:physical.length,sends:active.filter(s=>s.kind==='send').length,
      firstNumber:physical[0]?.n,lastNumber:physical.at(-1)?.n,
      travelled:physical.length>1 ? distance(physical[0].p,physical.at(-1).p) : 0,
      hiddenDuration:visible && visible.t-hidden.t,hiddenSteps,
      resumedNeutral:visible && extra.some(s=>s.kind==='physical' && s.t>visible.t+50 && !s.forward),
      staleHeldAfterResume:visible && extra.filter(s=>s.kind==='physical' && s.t>visible.t+50 && s.forward).length};

  }
  const timeOrigin=await tab.evaluate("performance.timeOrigin");
  await writeFile(out,JSON.stringify({timeOrigin,beforeCut,restored,released,starts,independence,samples}));
  if(independence) {
    assert(independence.hiddenDuration>300 && independence.hiddenSteps===0 && independence.resumedNeutral &&
           independence.staleHeldAfterResume===0,JSON.stringify(independence));
    if(options.includes('--worker')) assert(independence.numbered>=6 && independence.sends>=6 && independence.travelled>.10,JSON.stringify(independence));
    else assert(independence.numbered===0 && independence.sends===0,JSON.stringify(independence));
  }
  const physical=samples.filter(s=>s.kind==='physical'), authority=samples.filter(s=>s.kind==='server');
  const display=samples.filter(s=>s.kind==='display'), replay=samples.filter(s=>s.kind==='replay');
  const keydown=samples.find(s=>s.kind==='keydown' && s.trusted && s.code==='KeyW');
  if (mode==='baseline') {
    const transforms=samples.filter(s=>s.kind==='transform');
    const first=display.filter(s=>s.t<keydown.t).at(-1), last=display.at(-1);
    const displacement=Math.max(...transforms.map(s=>distance(s.p,transforms[0].p)));
    const sends=samples.filter(s=>s.kind==='send').length;
    assert.equal(new Set(transforms.map(s=>s.actor)).size,1);
    assert.equal(sends,0);
    assert(transforms.length>1 && displacement<.001 && distance(first.feet,last.feet)>1 && distance(first.p,last.p)>1);
    console.log(JSON.stringify({transport,digest,actor:transforms[0].actor,transforms:transforms.length,
      authoritative_displacement_m:displacement,local_capsule_displacement_m:distance(first.feet,last.feet),
      displayed_displacement_m:distance(first.p,last.p),walk_intents:sends}));
  } else {
    const base=physical.filter(s=>s.t<keydown.t).at(-1);
    const moved=physical.find(s=>s.forward && distance(s.p,base.p)>.012);
    const acknowledged=authority.find(s=>s.n>=moved.n);
    const baseDisplay=display.filter(s=>s.t<keydown.t).at(-1);
    const shown=display.find(s=>s.t>=keydown.t && distance(s.p,baseDisplay.p)>.012);
    const predicted=new Map(physical.map(s=>[s.n,s]));
    const uniqueAuthority=authority.filter((s,i)=>!i || s.n!==authority[i-1].n);
    const errors=uniqueAuthority.filter(s=>predicted.get(s.n)?.forward).map(s=>distance(predicted.get(s.n).p,s.p));
    const gaps=authority.slice(1).map((s,i)=>({gap:s.t-authority[i].t,from:authority[i],to:s}));
    const outage=gaps.sort((a,b)=>b.gap-a.gap)[0];
    const blocked=physical.filter(s=>s.t>outage.from.t && s.t<outage.to.t && s.n-s.ack===48);
    const finalA=authority.at(-1), finalP=physical.at(-1), finalD=display.at(-1);
    assert.equal(new Set(authority.map(s=>s.actor)).size,1);
    assert(samples.filter(s=>s.kind==='send').every(s=>s.actor===finalA.actor && s.transport===transport));
    // The controller must move before the acknowledgement. The next actual draw can
    // miss that deadline on a slow renderer; report its latency independently.
    assert(moved.t<acknowledged.t && shown);
    assert(outage.gap>1700 && blocked.length>=2 && blocked.every(s=>s.n===blocked[0].n && distance(s.p,blocked[0].p)<1e-6));
    assert(replay.some(s=>s.remaining>0) && finalA.n>blocked[0].n);
    assert(distance(finalP.p,finalA.p)<.05 && distance(finalD.p,finalA.p)<.05);
    assert(errors.length>=5 && distance(finalA.p,base.p)>1);
    const periods=physical.filter(s=>s.forward && s.t<beforeCut);
    const simultaneous=[], recovery=[];
    for (const s of uniqueAuthority) {
      const local=physical.findLast(local=>local.t<=s.server);
      if (!local?.forward) continue;
      if (s.server>=keydown.t && s.server<beforeCut) simultaneous.push(distance(local.p,s.p));
      if (s.server>restored && s.server<released) recovery.push(distance(local.p,s.p));
    }
    assert(simultaneous.length>=8);
    const arrivalErrors=[];
    for (const now of periods) {
      const latest=uniqueAuthority.findLast(s=>s.t<=now.t);
      if (latest) arrivalErrors.push(distance(now.p,latest.p));
    }
    console.log(JSON.stringify({transport,digest,independence,actor:finalA.actor,waitingFrames,sustainedRecovery:mode==='sustained',
      acks:uniqueAuthority.length,steps:physical.length,display_frames:display.length,
      input_to_capsule_ms:moved.t-keydown.t,input_to_camera_ms:shown.t-keydown.t,input_to_matching_ack_ms:acknowledged.t-keydown.t,
      outage_ack_gap_ms:outage.gap,cap_repeated_steps:blocked.length,cap_last_input:blocked[0].n,final_ack:finalA.n,
      submissionTiming:submissionTiming(samples,beforeCut),same_input_p95_m:p95(errors),same_input_samples:errors.length,latest_received_p95_m:p95(arrivalErrors),
      same_time_p95_m:p95(simultaneous),same_time_samples:simultaneous.length,recovery_same_time_p95_m:p95(recovery),replayed_max:Math.max(...replay.map(s=>s.remaining)),
      final_capsule_error_m:distance(finalP.p,finalA.p),final_display_error_m:distance(finalD.p,finalA.p),
      authoritative_displacement_m:distance(finalA.p,base.p)}));
  }
} finally {await tab.close();}
