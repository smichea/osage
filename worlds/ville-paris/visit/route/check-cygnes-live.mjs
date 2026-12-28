// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Usage: node check-cygnes-live.mjs PARIS_SERVER MANIFEST FRESH_OUT [--trio]
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {closeSync,mkdirSync,openSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {islandPath} from './cygnes-path.mjs';
import {withReplayBrowser,withRouteTab} from './recovery-browser.mjs';

const [server,manifest,out]=process.argv.slice(2,5).map(p=>resolve(p));
mkdirSync(out);
const {files}=JSON.parse(readFileSync(manifest));
const route=JSON.parse(readFileSync(join(dirname(dirname(manifest)),files.route.path)));
const {path}=islandPath(route);

async function admit(tab,url,pin){
  await tab.call('Emulation.setDeviceMetricsOverride',{width:800,height:540,deviceScaleFactor:1,mobile:false});
  await tab.call('Page.navigate',{url});
  await tab.waitFor("!document.querySelector('#join-visit')?.hidden && document.querySelector('#credential')");
  await tab.evaluate("document.querySelector('#join-visit').requestSubmit()");
  await tab.waitFor('window.routeAudit?.loaded() && routeAudit.walk?.sample()');
  assert.equal(await tab.evaluate("document.querySelector('#door-status').dataset.manifest"),pin);
  await tab.evaluate("document.querySelector('#walk').style.cssText='position:fixed;inset:0;width:800px;height:540px;max-width:none;z-index:1000';true");
  return tab.evaluate('routeAudit.walk.sample()');
}

async function go(tab,[x,z],run){
  for(let n=0;n<150;n++){
    const pose=await tab.evaluate('routeAudit.walk.sample()');
    const gap=Math.hypot(pose.x-x,pose.z-z);
    if(gap<.04)return pose;
    const fast=run && gap>1.8;
    const count=Math.max(2,Math.min(24,2*Math.round(gap*30/(fast?4:1.4))));
    const heading=Math.atan2(pose.x-x,pose.z-z);
    assert(await tab.evaluate('routeAudit.walk.advance('+[heading,fast,count]+')'));
    await tab.waitFor('routeAudit.walk.sample().seq==='+ (pose.seq+count));
  }
  throw Error('failed to reach '+[x,z]);
}

async function capture(tab,id,name){
  const row=await tab.evaluate(`(()=>{
    const id=${JSON.stringify(id)};
    const player=()=>routeAudit.walk.players().find(p=>p.id===id);
    const [x,y,z]=player().feet;
    routeAudit.setView([x+2.7,y+1.75,z-.7],[x,y+.95,z]);
    const pixels=routeAudit.playerPixels(id);
    return {pixels,player:player(),self:routeAudit.walk.sample(),shadow:routeAudit.compareContactShadows(true),sun:routeAudit.compareContactShadows(true,true)};
  })()`);
  const {data}=await tab.call('Page.captureScreenshot',{format:'png'});
  writeFileSync(join(out,name+'.png'),Buffer.from(data,'base64'));
  console.log(name,row.pixels,row.shadow.changedPixels,row.sun.darker,row.player.feet,row.player.triangles);
  return row;
}

async function movingPair(tabs,poses,heading){
  // Arm both observers before either guest sends a command. Sample the
  // rendered frame synchronously, before later packets can change the rig.
  await Promise.all(tabs.map((tab,i)=>tab.evaluate(`(()=>{
    const before=${JSON.stringify(poses[1-i])};
    const player=()=>routeAudit.walk.players().find(p=>p.id===before.id);
    window.movingFrame=new Promise(resolve=>{
      const start=performance.now();
      const timer=setInterval(()=>{
        const {x,y,z}=player().sdk;
        if(Math.abs(x-before.x)>.015){
          clearInterval(timer);
          routeAudit.setView([x+2.7,y+1.75,z-.7],[x,y+.95,z]);
          resolve(player());
        }else if(performance.now()-start>15000){
          clearInterval(timer);
          resolve(null);
        }
      },8);
    });
    return true;
  })()`)));
  await Promise.all(tabs.map(async tab=>assert(await tab.evaluate(`routeAudit.walk.advance(${heading},false,24)`))));
  return Promise.all(tabs.map(async(tab,i)=>{
    const player=await tab.evaluate('window.movingFrame');
    assert(player);
    const {data}=await tab.call('Page.captureScreenshot',{format:'png'});
    writeFileSync(join(out,'moving-'+i+'.png'),Buffer.from(data,'base64'));
    console.log('moving',player.id,player.clip,player.stairFit,player.triangles);
    await tab.waitFor('routeAudit.walk.sample().seq==='+ (poses[i].seq+24));
    return player;
  }));
}

async function comparePair(tab,targets){
  await tab.waitFor(`(()=>{const players=routeAudit.players();return ${JSON.stringify(targets)}.every(
    t=>players.some(p=>p.id===t.id && p.feet && Math.abs(p.sdk.x-t.x)<.05));})()`);
  const rows=[];
  for(const near of targets){
    const row=await tab.evaluate(`(()=>{
      const [a,b]=${JSON.stringify(targets)},near=${JSON.stringify(near)};
      const mid=[(a.x+b.x)/2,(a.y+b.y)/2+.8,(a.z+b.z)/2];
      routeAudit.setView([near.x+2.7,mid[1]+3.4,near.z+2.4],mid);
      const players=routeAudit.walk.players();
      const shadows=[0,1].map(i=>routeAudit.compareContactShadows(true,true,i));
      return {players,shadows};
    })()`);
    const {data}=await tab.call('Page.captureScreenshot',{format:'png'});
    writeFileSync(join(out,'near-'+near.id+'.png'),Buffer.from(data,'base64'));
    console.log('pair',near.id,row.shadows.map(s=>[s.origin,s.darker]));
    rows.push(row);
  }
  writeFileSync(join(out,'pair.json'),JSON.stringify({targets,rows},null,2));
  for(const [i,{players,shadows}] of rows.entries()){
    for(const [j,s] of shadows.entries()){
      const target=targets[i===j?0:1];
      assert(players.some(p=>p.id===target.id && p.triangles>0 && p.stairFit));
      assert(Math.abs(s.origin-target.x)<.3);
      assert(s.darker>100 && s.darker===s.changedPixels && !s.addedTriangles && !s.addedDrawCalls);
    }
  }
}

await withReplayBrowser(manifest,async(first,pin)=>{
  const site=await first.evaluate("location.origin+'/'");
  await withRouteTab(site,async second=>{
    const tabs=[first,second],log=join(out,'server.log'),fd=openSync(log,'wx');
    const region=spawn(server,['--visit-manifest',manifest,'--visit-fixed-walk',
      '--visit-spatial-interest','--visit-road-vehicle','--visit-road-impacts',
      '--content-url',site,'--listen','127.0.0.1:0','--webtransport','off'],
      {env:{...process.env,NO_COLOR:'1',RUST_LOG:'osage_server::gateway=info'},stdio:['ignore',fd,fd]});
    const exit=once(region,'exit');
    closeSync(fd);
    try{
      let address;
      for(let i=0;i<500 && !address;i++){
        assert.equal(region.exitCode,null);
        await pause(20);
        address=/gateway listening \(WebSocket\).*address=(127\.0\.0\.1:\d+)/.exec(readFileSync(log,'utf8'))?.[1];
      }
      assert(address);
      const query=new URLSearchParams({world:'ws://'+address,transport:'websocket',audit:'stairs',condition:'sun'});
      if(process.argv.includes('--trio')){
        await withRouteTab(site,async third=>{
          const group=[first,second,third];
          const guests=await Promise.all(group.map(tab=>admit(tab,site+'route.html?'+query,pin)));
          assert.equal(new Set(guests.map(g=>g.id)).size,3);
          console.log('trio admitted');
          for(const point of path.slice(0,3))await Promise.all(group.map(tab=>go(tab,point,true)));
          const [x,z]=path[2],[u,v]=path[3];
          const poses=await Promise.all(group.map((tab,i)=>{
            const t=[.44,.36,.52][i];
            return go(tab,[x+t*(u-x),z+t*(v-z)],false);
          }));
          console.log('trio on stairs');
          await comparePair(first,poses.slice(1));
        });
        assert.equal(region.exitCode,null);
        return;
      }
      const guests=await Promise.all(tabs.map(tab=>admit(tab,site+'route.html?'+query,pin)));
      console.log('guests',guests);
      assert.notEqual(guests[0].id,guests[1].id);
      const cross=async(targets,fast)=>Promise.all(tabs.map((tab,i)=>go(tab,targets[i],fast)));
      for(const point of path.slice(0,3))console.log('approach',await cross([point,point],true));
      const [x,z]=path[2],[u,v]=path[3];
      const at=t=>[x+t*(u-x),z+t*(v-z)];
      const views=[],moving=[];
      for(const t of [.32,.58]){
        const poses=await cross([at(t),at(t+.1)],false);
        console.log('stairs',poses);
        await Promise.all(tabs.map((tab,i)=>tab.waitFor(`routeAudit.players().some(p=>p.id==='${guests[1-i].id}' && p.feet && Math.abs(p.sdk.x - ${poses[1-i].x})<.05)`)));
        const pair=await Promise.all(tabs.map((tab,i)=>capture(tab,guests[1-i].id,'step-'+t+'-'+i)));
        views.push(...pair);
        if(t===.32)moving.push(...await movingPair(tabs,poses,Math.atan2(x-u,z-v)));
      }
      writeFileSync(join(out,'views.json'),JSON.stringify({pin,guests,views,moving},null,2));
      for(const row of views){
        assert(row.pixels>100 && row.player.triangles>0 && row.player.stairFit);
        assert(row.shadow.changedPixels>0 && row.shadow.addedDrawCalls===1);
        assert(row.sun.darker>100 && row.sun.addedDrawCalls===0 && row.sun.addedTriangles===0);
      }
      for(const player of moving)assert(player.clip==='Walk_Loop' && player.triangles>0 && player.stairFit);
      assert.equal(region.exitCode,null);
    }finally{
      region.kill();
      await exit;
    }
  });
});
