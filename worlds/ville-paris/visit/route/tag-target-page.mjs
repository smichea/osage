// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import {addFrameObserver,installRenderWindow} from './sport-frame-window.mjs';
import {installFormatProbe} from './tag-page-format.mjs';

// Read the normal target page's own received messages and keyboard events.
// This observer never issues a world intent or opens an extra SDK connection.
async function watchTarget() {
  const {Session,World}=await import('@osage/sdk');
  const {createFileRegistry}=await import('@bufbuild/protobuf');
  const observer=window.walkingTarget={keys:[],replaced:false};
  document.querySelector('#walk').addEventListener('keydown',event=>{
    if(event.code==='KeyS' && !event.repeat)observer.keys.push({code:event.code,trusted:event.isTrusted});
  },true);
  const subscribe=Session.prototype.onMessage;
  let world,pose,player;
  Session.prototype.onMessage=function(listener) {
    if(!observer.session){
      observer.session=this;
      this.closed().then(()=>{observer.closed=true;});
      const files=this.welcome.schemas.descriptors.file;
      const registry=createFileRegistry(files.find(f=>f.package==='paris.v1'),n=>files.find(f=>f.name===n));
      pose=registry.getMessage('paris.v1.WalkPose'); player=registry.getMessage('paris.v1.TagPlayer');
      world=new World(this.welcome);
    }
    if(this!==observer.session)observer.replaced=true;
    return subscribe.call(this,msg=>{
      world.apply(msg);
      const id=world.controlledBy(this.welcome.identity.perWorldId);
      if(id){
        parent.court.target=String(id);
        const p=world.get(id,'paris.walk_pose/1',pose);
        const s=world.get(id,'paris.tag_player/1',player);
        if(p && p.applied){
          const row={actor:String(id),applied:Number(p.applied),feet:[p.x,p.y,p.z]};
          const line=observer.line;
          if(line){
            row.signed=(p.x-line.point[0])*line.normal[0]+(p.z-line.point[1])*line.normal[1];
            if(!observer.crossing && observer.pose?.signed<0 && row.signed>=0)observer.crossing=[observer.pose,row];
          }
          observer.pose=row;
        }
        if(s)observer.score=[Number(s.timesTagged),Number(s.lastTagRevision)];
      }
      return listener(msg);
    });
  };
}

export async function walkTargetPage(tab,url,transport,credential,waypoint,inspectFormat=false,measureCadence=false) {
  const {evaluate,waitFor,call}=tab;
  url.searchParams.set('transport',transport);
  await evaluate(`(()=>{const f=document.createElement('iframe');f.id='target-route';f.title='Target route on gateway B';
    f.style.cssText='position:fixed;right:0;bottom:0;width:185px;height:140px;z-index:1000;';
    f.src=${JSON.stringify(url.href)};document.body.append(f);window.targetPage=f.contentWindow;})()`);
  await waitFor("targetPage.document.querySelector('#join-visit')?.hidden===false");
  await evaluate('targetPage.eval('+JSON.stringify('('+watchTarget.toString()+')()')+')');
  if(inspectFormat)await evaluate('targetPage.eval('+JSON.stringify('('+installFormatProbe.toString()+')(true)')+')');
  if(measureCadence)await evaluate('targetPage.eval('+JSON.stringify('('+installRenderWindow.toString()+')()')+')');
  await evaluate(`(()=>{const d=targetPage.document;d.querySelector('#credential').value=${JSON.stringify(credential)};
    d.querySelector('#join-visit').requestSubmit();
    window.remote={get session(){return targetPage.walkingTarget.session;},
      get closed(){return targetPage.walkingTarget.closed||targetPage.walkingTarget.replaced;},
      feet:()=>targetPage.walkingTarget.pose?.feet,score:()=>targetPage.walkingTarget.score};})()`);
  await waitFor("remote.feet() && court.camera && targetPage.document.querySelector('#status').textContent.includes('quartier chargés')");
  assert.equal(await evaluate('remote.session.transport'),transport);
  if(measureCadence)await addFrameObserver(tab,url.searchParams.get('world'),transport);
  const normal=waypoint.bridgeOffset.map(x=>x/Math.hypot(...waypoint.bridgeOffset));
  const start=waypoint.goal.map((x,i)=>x-waypoint.bridgeOffset[i]);
  const initial=await evaluate('remote.feet()');
  await evaluate('window.courseDistance=()=>{const [x,,z]=remote.feet();return (x-'+start[0]+')*('+normal[0]+')+(z-'+start[1]+')*('+normal[1]+');}');
  await targetKey(tab,'keyDown');
  try {
    // KeyS walks away along the authored bridge, opposite its initial camera heading.
    for(const distance of [25,50,75,90])await waitFor('courseDistance()>='+distance);
  } finally {await targetKey(tab,'keyUp');}
  const feet=await evaluate('remote.feet()'), movedM=Math.hypot(feet[0]-initial[0],feet[2]-initial[2]);
  assert(movedM>=89 && movedM<94,'staged walk must stop on the near side of the 95 m boundary: '+movedM);
  return {initial,feet,movedM,normal,start};
}

export async function targetKey(tab,type,code='KeyS') {
  if(type==='keyDown')await tab.evaluate("targetPage.focus();targetPage.document.querySelector('#walk').focus();");
  await tab.call('Input.dispatchKeyEvent',{type,code,key:code.slice(-1).toLowerCase(),windowsVirtualKeyCode:code.charCodeAt(3)});
}
