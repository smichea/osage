// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Exercise the ordinary route in Chromium against a sporting Paris server.
import assert from 'node:assert/strict';
import {openTab} from './browser-tab.mjs';

const [debug,site,gateway,transport,gateCount]=process.argv.slice(2);
const credential=process.env.OSAGE_VISIT_CREDENTIAL, peerCredential=process.env.OSAGE_TAG_PEER;
assert(credential && peerCredential);
const tab=await openTab(debug);
const {evaluate,waitFor,call}=tab;
const url=new URL('/route.html',site);
url.search=new URLSearchParams({world:gateway,transport});
async function join() {
  await waitFor("document.querySelector('#join-visit')?.hidden===false");
  await evaluate(`(async()=>{
    const {Session}=await import('@osage/sdk');
    const send=Session.prototype.send, deliver=Session.prototype.deliver;
    const a=window.tagAudit={sends:[],answers:[],mode:'ordinary',firstFrame:null};
    document.querySelector('#tag-action').addEventListener('click',event=>{
      a.clicked=performance.now(); a.trusted=event.isTrusted;
    },true);
    const dev=window.__THREE_DEVTOOLS__=new EventTarget();
    dev.addEventListener('observe',({detail:renderer})=>{
      if (!renderer.isWebGLRenderer) return;
      const original=renderer.render;
      renderer.render=function(scene,camera){
        let gates=0, players=0;
        for(const m of scene.children.find(c=>c.name==='sporting-visit')?.children??[]){
          if(m.name.startsWith('tag-gate/'))gates++;
          if(m.name.startsWith('tag-player/'))players++;
        }
        a.frameTime=performance.now();a.frameState=a.lastState;
        a.gates=gates; a.players=players;
        return original.call(this,scene,camera);
      };
    });
    Session.prototype.send=function(msg){
      if (msg.case==='actionRequest' && msg.value.action==='paris.tag/1' && this!==a.peer) {
        const v=msg.value;
        a.main=this;
        a.sends.push({request:String(v.requestId),actor:String(v.target),bytes:Array.from(v.arguments)});
        a.submitted=performance.now(); a.frameAge=a.submitted-a.frameTime; a.submittedView=a.frameState; a.latestAtSend=a.lastState;
        if(a.mode==='delay'){
          requestAnimationFrame(()=>{
            a.firstFrame={ms:performance.now()-a.clicked,label:document.querySelector('#tag-status').textContent};
          });
        }
      }
      return send.call(this,msg);
    };
    Session.prototype.deliver=function(e){
      if(this!==a.peer && e.message.case==='state') a.lastState=String(e.message.value.tick);
      if(this===a.main && e.message.case==='actionResult' && String(e.message.value.requestId)===a.sends.at(-1)?.request){
        a.answers.push({time:performance.now(),status:e.message.value.status,reason:e.message.value.reason,bytes:Array.from(e.message.value.result)});
        if(a.mode==='delay'){
          a.mode='ordinary';
          // An unrelated result on the same connection must leave the active action pending.
          deliver.call(this,{message:{case:'actionResult',value:{...e.message.value,requestId:19n}}});
          a.unrelatedIgnored=document.querySelector('#tag-status').textContent.includes('attente');
          const session=this;
          setTimeout(()=>deliver.call(session,e),300);
          return;
        }
        if(a.mode==='drop'){
          a.mode='ordinary';
          if(e.message.value.status===1) {a.dropped=true; this.close(); return;}
          if(e.message.value.reason==='view tick expired' && a.sends.length<9){
            deliver.call(this,e);
            requestAnimationFrame(()=>{a.mode='drop';document.querySelector('#tag-action').click()});
            return;
          }
          a.dropFailure=e.message.value.reason;
        }
      }
      return deliver.call(this,e);
    };
  })()`);
  await evaluate("document.querySelector('#credential').value="+JSON.stringify(credential)+";document.querySelector('#join-visit').requestSubmit()");
  await waitFor("document.querySelector('#status').textContent.includes('quartier chargés')");
  // Wait for fresh snapshots after the route's GLB and shaders have loaded.
  const loadedTick=await evaluate("tagAudit.lastState??'0'");
  await waitFor("BigInt(tagAudit.lastState??'0')>="+String(BigInt(loadedTick)+12n)+"n");
  await waitFor("!document.querySelector('#tag-game').hidden && !document.querySelector('#tag-action').disabled");
}
async function click(mode) {
  const position=await evaluate(`(()=>{tagAudit.mode=${JSON.stringify(mode)};
    const button=document.querySelector('#tag-action');button.scrollIntoView({block:'center'});
    const bounds=button.getBoundingClientRect();return {x:bounds.x+bounds.width/2,y:bounds.y+bounds.height/2};})()`);
  for(const type of ['mousePressed','mouseReleased']) {
    await call('Input.dispatchMouseEvent',{type,...position,button:'left',clickCount:1});
  }
}
const state=()=>evaluate(`({message:document.querySelector('#tag-status').textContent,
                           ...document.querySelector('#tag-status').dataset,
                           score:document.querySelector('#tag-score').textContent,
                           scoreRevision:document.querySelector('#tag-score').dataset.revision})`);
try {
  await call('Emulation.setDeviceMetricsOverride',{width:420,height:360,deviceScaleFactor:1,mobile:false});
  await call('Page.navigate',{url:url.href});
  await join();
  await waitFor('tagAudit.gates==='+Number(gateCount));
  await click('delay');
  await waitFor("tagAudit.answers.length && !document.querySelector('#tag-status').textContent.includes('attente')");
  const first=await state();
  const timing=await evaluate(`({frame:tagAudit.firstFrame,unrelatedIgnored:tagAudit.unrelatedIgnored,
             clientToSendMs:tagAudit.submitted-tagAudit.clicked,
             liveRoundTripMs:tagAudit.answers[0].time-tagAudit.submitted,gateCount:tagAudit.gates,trusted:tagAudit.trusted})`);
  assert(timing.trusted && timing.frame.label.includes('attente') && timing.unrelatedIgnored);
  const firstAnswer=await evaluate('tagAudit.answers[0]');
  if (firstAnswer.status===1) assert(Number(first.decision)>=1 && Number(first.revision)>0);
  else {assert.equal(firstAnswer.status,2); assert.equal(first.message,firstAnswer.reason);}

  // This peer sends one normal tag towards the test player's visible avatar.
  await evaluate(`(async()=>{
    const {connect,hello,v0,withIdentity,World,components,types}=await import('@osage/sdk');
    const {create,createFileRegistry,toBinary,fromBinary}=await import('@bufbuild/protobuf');
    const peer=await connect(${JSON.stringify(gateway)},withIdentity(hello('sporting-peer','1',v0.Role.PLAYER,v0.Tier.T1_MINIMAL),${JSON.stringify(peerCredential)}),{transport:${JSON.stringify(transport)}});
    const a=tagAudit; a.peer=peer;
    const w=new World(peer.welcome), files=peer.welcome.schemas.descriptors.file;
    const registry=createFileRegistry(files.find(f=>f.package==='paris.v1'),n=>files.find(f=>f.name===n));
    const player=registry.getMessage('paris.v1.TagPlayer'), attempt=registry.getMessage('paris.v1.TagAttempt');
    const ready=performance.now()+1000;
    a.peerSends=0; a.peerExpired=0;
    peer.onMessage(e=>{
      if(e.message.case==='actionResult' && e.message.value.requestId===BigInt(a.peerSends)+1n){
        const v=e.message.value;
        if(v.status===v0.ActionStatus.REJECTED && v.reason==='view tick expired' && a.peerSends<8) {
          a.peerSent=false; a.peerExpired++;
        } else a.peerAnswer=v.status===v0.ActionStatus.OK ? fromBinary(registry.getMessage('paris.v1.TagResult'),v.result).decision : v.reason;
      }
      w.apply(e);
      if (performance.now()<ready || a.peerSent || e.message.case!=='state' || !w.tick) return;
      const me=w.controlledBy(peer.welcome.identity.perWorldId), target=w.controlledBy(a.main.welcome.identity.perWorldId);
      if(!me || !target)return;
      const state=w.get(me,'paris.tag_player/1',player), feet=id=>w.get(id,types.transform,components.TransformSchema)?.translation;
      const p=feet(me),q=feet(target);
      if(!state || !p || !q)return;
      const origin={x:p.x,y:p.y+1.65,z:p.z}, dx=q.x-p.x, dy=q.y-p.y-.55, dz=q.z-p.z, length=Math.hypot(dx,dy,dz);
      if (!length)return;
      const direction={x:dx/length,y:dy/length,z:dz/length};
      a.peerSent=true; a.peerSends++;
      peer.send({case:'actionRequest',value:{requestId:BigInt(a.peerSends)+1n,target:me,action:'paris.tag/1',
        arguments:toBinary(attempt,create(attempt,{epoch:state.epoch,sequence:BigInt(a.peerSends),viewTick:w.tick,origin,direction}))}});
    });
  })()`);
  await waitFor('tagAudit.peerAnswer!==undefined');
  assert.equal(await evaluate('tagAudit.peerAnswer'),1);
  await waitFor("document.querySelector('#tag-score').dataset.revision!=="+JSON.stringify(first.scoreRevision));
  await waitFor('tagAudit.players>=1');
  const tagged=await state();
  const received=s=>BigInt(s.score.match(/([0-9]+)$/)[1]);
  assert.equal(received(tagged),received(first)+1n);
  const peerExpired=await evaluate('tagAudit.peerExpired');

  // Drive this particular loss case at a render boundary. A trusted click
  // between two slow software-rendered frames can legitimately expire.
  await evaluate("tagAudit.mode='drop';requestAnimationFrame(()=>document.querySelector('#tag-action').click())");
  await waitFor("tagAudit.dropFailure || tagAudit.dropped && document.querySelector('#tag-action').textContent.includes('Vérifier') && !document.querySelector('#tag-action').disabled");
  const original=await evaluate('tagAudit.sends.at(-1)');
  const lost=await evaluate('tagAudit.answers.at(-1)');
  assert.equal(lost.status,1,lost.reason);
  const expiredBeforeDrop=await evaluate('tagAudit.sends.length-2');
  await evaluate('tagAudit.peer.close()');
  // Reload the tab, reauthenticate and explicitly retry the identical persisted operation.
  await call('Page.reload',{ignoreCache:true});
  await join();
  await waitFor("document.querySelector('#tag-action').textContent.includes('Vérifier') && document.querySelector('#tag-score').dataset.revision==="+JSON.stringify(tagged.scoreRevision));
  assert.equal((await state()).score,tagged.score);
  assert.equal((await state()).scoreRevision,tagged.scoreRevision);
  assert.equal(await evaluate('tagAudit.sends.length'),0);
  await click('ordinary');
  await waitFor("document.querySelector('#tag-status').dataset.decision");
  assert.deepEqual(await evaluate('tagAudit.sends[0]'),original);
  assert.deepEqual(await evaluate('tagAudit.answers[0].bytes'),lost.bytes);
  const recovered=await state();
  assert(BigInt(recovered.revision)>BigInt(tagged.scoreRevision));
  assert.equal(recovered.score,tagged.score);
  console.log(JSON.stringify({transport,first,timing,tagged,recovered,
    peerExpired,expiredBeforeDrop,firstStatus:firstAnswer.status,firstReason:firstAnswer.reason,exactBytesReplayed:true,identicalServerResult:true,explicitRetry:true}));
} catch (error) {
  console.error(JSON.stringify(await state()));
  console.error(JSON.stringify(await evaluate("({sends:tagAudit?.sends,answers:tagAudit?.answers,frameAge:tagAudit?.frameAge,latestAtSend:tagAudit?.latestAtSend,submittedView:tagAudit?.submittedView,disabled:document.querySelector('#tag-action')?.disabled})")));
  throw error;
} finally {await tab.close();}
