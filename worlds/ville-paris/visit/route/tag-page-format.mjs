// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';

// Installed before joining. The probes observe the normal SDK receiver and its
// registered application listener. They do not attach an early consumer to its FIFO.
export async function installFormatProbe(targetPage) {
  const {Session}=await import('@osage/sdk');
  const {createFileRegistry,fromBinary}=await import('@bufbuild/protobuf');
  const name='paris.tag_display/1', rows=new Map(), counts=new Map();
  let display,type,session,raw,actor,first,firstRender;
  const scores=[];
  const probe=window.formatProbe={
    arm(id,tick){actor=id;first=tick;},
    get firstRender(){return firstRender;},
    sample(tick){return rows.get(String(tick));},
    get sampledTicks(){return [...rows.keys()];},
    report(id=actor){return {selected:session.welcome.suffixComponents,display:type,actor,session:String(session.welcome.sessionId),
      identity:session.welcome.identity.perWorldId,transport:session.transport,wireForActor:counts.get(id),firstRender,scores};}
  };
  const deliver=Session.prototype.deliver, subscribe=Session.prototype.onMessage;
  function configure(s) {
    if(session) {
      if(s!==session)throw Error('route reconnected during the format trial');
      return;
    }
    session=s;
    const files=s.welcome.schemas.descriptors.file;
    const registry=createFileRegistry(files.find(f=>f.package==='paris.v1'),n=>files.find(f=>f.name===n));
    display=registry.getMessage('paris.v1.TagDisplay');
    type=s.welcome.schemas.types.find(t=>t.name===name).id;
  }
  Session.prototype.deliver=function(packet) {
    configure(this);
    const {case:kind,value:v}=packet.message;
    raw=undefined;
    const eligible=kind==='componentSuffix' && v.type===type ||
      kind==='componentChanged' && !v.removed && v.component?.type===type ||
      kind==='entityEnter' && v.components.some(c=>c.type===type);
    if(eligible) {
      const id=String(v.entity), n=counts.get(id)??{first:kind,entityEnter:0,componentSuffix:0,componentChanged:0};
      n[kind]++;counts.set(id,n);raw={id,kind};
    }
    try{return deliver.apply(this,arguments);}finally{raw=undefined;}
  };
  Session.prototype.onMessage=function(callback) {
    configure(this);
    return subscribe.call(this,packet=>{
      const {case:kind,value:v}=packet.message;
      const c=kind==='componentChanged' && !v.removed ? v.component :
        kind==='entityEnter' ? v.components.find(c=>c.type===type) : undefined;
      if(first && c?.type===type && String(v.entity)===actor) {
        const d=fromBinary(display,c.value);
        if(d.complete && d.pose?.translation && d.tick>=BigInt(first) && rows.size<256) {
          const {translation:p,rotation:q}=d.pose;
          rows.set(String(d.tick),{tick:String(d.tick),feet:[p.x,p.y,p.z],rotation:q?[q.x,q.y,q.z,q.w]:[0,0,0,1],
            bytes:Array.from(c.value,b=>b.toString(16).padStart(2,'0')).join(''),wire:raw?.id===actor?raw.kind:undefined});
        }
      }
      return callback(packet);
    });
  };
  if(!targetPage)return;
  const score=document.querySelector('#tag-score');
  new MutationObserver(()=>{
    const row={revision:score.dataset.revision,text:score.textContent,atMs:performance.now()};
    if(row.revision && row.revision!==scores.at(-1)?.revision && scores.length<32)scores.push(row);
  }).observe(score,{attributes:true,childList:true,characterData:true,subtree:true});
  const dev=window.__THREE_DEVTOOLS__=new EventTarget();
  dev.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    const render=r.render;
    r.render=function(scene,camera) {
      const result=render.call(this,scene,camera);
      if(first && !firstRender) {
        const g=scene.children.find(c=>c.name==='sporting-visit'), tick=Number(g?.userData.viewTick);
        // The local body is represented by the first-person camera. Incomplete
        // scenes withdraw their meshes but may still have an older group tick.
        if(tick>=first && g.children.length && g.children.every(c=>Number(c.userData.viewTick)===tick)) {
          firstRender={tick:String(tick),eye:camera.position.toArray(),ownMesh:g.children.some(c=>c.name==='tag-player/'+actor)};
        }
      }
      return result;
    };
  });
}

export async function verifyMixedPages(tab,compactRegion,handoff) {
  const {evaluate,waitFor}=tab, shot=handoff.suspension.firstRendered;
  const cp=handoff.suspension.checkpoint;
  await waitFor('targetPage.formatProbe.firstRender');
  const target=await evaluate('targetPage.formatProbe.firstRender');
  const tickA=shot.view,tickB=target.tick;
  // Compare the received bytes for the first coherent frame each page actually
  // rendered, allowing the two render loops to select different ticks.
  const pages={};
  for(const [region,p] of [['A','window'],['B','targetPage']]) {
    const probe=p+'.formatProbe';
    try {await waitFor(probe+'.sample('+tickA+') && '+probe+'.sample('+tickB+')');}
    catch(error) {throw Error('Missing shared pose at '+tickA+'/'+tickB+' on '+region+'; recorded '+
      JSON.stringify(await evaluate(probe+'.sampledTicks')),{cause:error});}
    const report=await evaluate(probe+'.report()');
    assert.deepEqual(report.selected,region===compactRegion?[report.display]:[]);
    // Local players can enter before the sporting projection is attached. In
    // that case its first reliable ComponentChanged supplies the absolute base.
    assert(['entityEnter','componentChanged'].includes(report.wireForActor.first));
    assert.equal(report.wireForActor.componentSuffix>0,region===compactRegion);
    assert.equal(report.actor,String(cp.actor));
    pages[region]={...report,atShooterDraw:await evaluate(probe+'.sample('+tickA+')'),
      atTargetDraw:await evaluate(probe+'.sample('+tickB+')')};
  }
  for(const key of ['atShooterDraw','atTargetDraw']) {
    assert.equal(pages.A[key].bytes,pages.B[key].bytes,'different absolute poses at a shared tick');
    const compact=pages[compactRegion][key],legacy=pages[compactRegion==='A'?'B':'A'][key];
    assert(['componentSuffix','componentChanged','entityEnter'].includes(compact.wire));
    assert(['componentChanged','entityEnter'].includes(legacy.wire));
    assert.deepEqual(compact.feet,cp.feet);
    assert.deepEqual(compact.rotation,cp.rotation);
  }
  const pose=pages.A.atShooterDraw;
  assert.deepEqual(shot.rotation,pose.rotation);
  assert.deepEqual(shot.feet,[pose.feet[0],pose.feet[1]+0.925,pose.feet[2]]);
  assert(cp.rotation.some((v,i)=>Math.abs(v-[0,0,0,1][i])>1e-3),'turn must exercise a nonidentity quaternion');
  const home=pages.B.atTargetDraw;
  assert(!target.ownMesh);
  assert.deepEqual(target.eye,[home.feet[0],home.feet[1]+1.65,home.feet[2]]);
  const targetScore=pages.B.scores.find(r=>r.revision===handoff.subsequent.ui.revision);
  assert(targetScore && targetScore.text===handoff.targetMovement.ui && targetScore.text.endsWith('2'),
    'the original target page must display its second received point at the shooter’s committed revision');
  return {compactRegion,pages,targetScore,shooterMesh:{tick:tickA,centre:shot.feet,rotation:shot.rotation},targetCamera:target};
}
