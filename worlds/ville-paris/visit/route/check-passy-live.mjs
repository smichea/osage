// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {closeSync,mkdirSync,openSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import * as T from 'three';
import {clearanceProbe} from './passy-clearance.mjs';
import {withReplayBrowser} from './recovery-browser.mjs';

async function observe(address,pin){
  const {joinVisit}=await import('/route/shared.js');
  const visit=joinVisit('ws://'+address,'websocket',undefined,()=>{});
  if((await visit.descriptor).digest!==pin)throw Error('wrong manifest');
  const log={cars:{},changes:[],cleared:false,walkers:{},stop:()=>visit.stop()};
  visit.ready();
  visit.onDistrictWalker((id,row)=>{
    const p=row?.pose.translation;
    if(!p || row.player || Math.hypot(p.x+96.26,p.z+102.7)>6)return;
    const range=log.walkers[id]??=[Infinity,-Infinity];
    range[0]=Math.min(range[0],p.x);
    range[1]=Math.max(range[1],p.x);
  });
  visit.onRoadVehicle('grenelle-bridge-car',row=>{
    if(!row){log.cleared=true;record(0);return;}
    log.cleared=false;
    const {crossing,pose:{translation:{x,z}},motor}=row;
    if(!crossing)return;
    const step=Number(crossing.step);
    if(log.changes.at(-1)?.step!==step)log.changes.push({step,walk:crossing.walk,x,z});
    if(motor)log.last={tick:Number(motor.tick),speed:motor.speed,x,z};
    record(0,row);
  },record);
  function record(slot,row){
    if(!row){delete log.cars[slot];return;}
    const {x,z}=row.pose.translation;
    const car=log.cars[slot]??={id:String(row.id),start:[x,z]};
    if(car.id!==String(row.id))car.changed=true;
    car.x=x;
    car.z=z;
  }
  window.trials.push(log);
  return true;
}

async function convoyTrial(tab,start,region){
  await start();
  await tab.waitFor('trials[0].changes.length>=2');
  await start();
  await tab.waitFor('trials[1].changes.length>=3');
  await tab.waitFor('trials.every(t=>t.last?.tick>3200)');
  const [a,b]=await tab.evaluate('trials.map(({changes,cars})=>({changes,cars}))');
  console.log(JSON.stringify({a,b}));
  const phases=[[1,true],[481,false],[1441,true],[1921,false],[2881,true]];
  for(const [i,t] of [a,b].entries()){
    assert.deepEqual(t.changes.slice(0,5-i).map(c=>[c.step,c.walk]),phases.slice(i));
    assert.equal(new Set(Object.values(t.cars).map(c=>c.id)).size,8);
  }
  const gaps=[];
  for(let i=0;i<8;i++){
    const car=a.cars[i],peer=b.cars[i];
    assert(!car.changed && !peer.changed && car.id===peer.id);
    assert(Math.hypot(car.x-peer.x,car.z-peer.z)<.01);
    assert(Math.hypot(car.x-car.start[0],car.z-car.start[1])>55);
    if(i)gaps.push(Math.hypot(car.x-a.cars[i-1].x,car.z-a.cars[i-1].z));
  }
  console.log('Final centre spacing',gaps);
  assert(gaps.every(d=>d>5.9 && d<6.4));
  region.kill();
  await tab.waitFor('trials.every(t=>t.cleared && !Object.keys(t.cars).length)');
  console.log('Eight cars cleared on both sessions');
}

const useConvoy=process.argv.includes('--convoy');
const [server,manifest,out]=process.argv.slice(2,5).map(p=>resolve(p));
mkdirSync(out);
await withReplayBrowser(manifest,async(tab,pin)=>{
  const site=await tab.evaluate("location.origin+'/'");
  await tab.evaluate(`(async()=>{
    const page=new DOMParser().parseFromString(await (await fetch('/route.html')).text(),'text/html');
    const map=document.createElement('script');
    map.type='importmap';
    map.textContent=page.querySelector('script[type=importmap]').textContent;
    document.head.append(map);
    window.trials=[];
  })()`);
  const log=join(out,'server.log'),fd=openSync(log,'wx');
  const region=spawn(server,['--visit-manifest',manifest,'--visit-fixed-walk',useConvoy?'--visit-passy-convoy':'--visit-passy-crossing',
    '--content-url',site,'--listen','127.0.0.1:0','--webtransport','off'],
    {env:{...process.env,NO_COLOR:'1',RUST_LOG:'osage_server::gateway=info'},stdio:['ignore',fd,fd]});
  closeSync(fd);
  const exit=once(region,'exit');
  try{
    let address;
    for(let i=0;i<1000 && !address;i++){
      assert.equal(region.exitCode,null);
      await pause(20);
      address=/gateway listening \(WebSocket\).*address=(127\.0\.0\.1:\d+)/.exec(readFileSync(log,'utf8'))?.[1];
    }
    assert(address);
    if(process.argv.includes('--page'))return await inspectPage(tab,site,address,pin,out,region);
    const start=()=>tab.evaluate('('+observe.toString()+')('+JSON.stringify(address)+','+JSON.stringify(pin)+')');
    if(useConvoy)return await convoyTrial(tab,start,region);
    await start();
    await tab.waitFor('trials[0].changes.length>=3');
    await start();
    await tab.waitFor('trials[1].changes.length>=3 && trials[0].last?.tick>1250');
    const [a,b]=await tab.evaluate('trials.map(({changes,last,walkers})=>({changes,last,walkers}))');
    console.log(JSON.stringify({a,b}));
    assert.deepEqual(a.changes.slice(0,3).map(c=>[c.step,c.walk]),[[1,true],[481,false],[645,true]]);
    assert.deepEqual(b.changes.slice(0,3).map(c=>[c.step,c.walk]),[[645,true],[1081,false],[1201,true]]);
    assert(Object.values(a.walkers).some(([x,y])=>y-x>7));
    assert(Math.hypot(a.last.x-a.changes[0].x,a.last.z-a.changes[0].z)>20);
    assert.deepEqual(a.changes.slice(3,5).map(c=>[c.step,c.walk]),[[1081,false],[1201,true]]);
    assert(Math.hypot(a.last.x-b.last.x,a.last.z-b.last.z)<.01);
    assert(a.last.speed<.05 && b.last.speed<.05);
    region.kill();
    await tab.waitFor('trials.every(t=>t.cleared)');
    console.log('Both sessions cleared the vehicle on disconnect');
  }finally{
    if(!process.argv.includes('--page'))await tab.evaluate('trials.forEach(t=>t.stop())');
    if(!region.killed)region.kill();
    await exit;
  }
});

// Keep the normal client, subscription and material chain. Only move
// the eye to the crossing and take a frame when the permission changes.
function aim(){
  window.framesSeen=[];
  const hooks=window.__THREE_DEVTOOLS__=new EventTarget();
  hooks.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    const render=r.render;
    let road,center,eye;
    r.render=function(scene,camera){
      if(!camera.isPerspectiveCamera || !scene.isScene || r.getRenderTarget())
        return render.apply(this,arguments);
      if(!road){
        road=scene.getObjectsByProperty('isMesh',true).find(m=>m.geometry.attributes.stopFace);
        if(!road)return render.apply(this,arguments);
        const {stopFace,position}=road.geometry.attributes;
        const point=i=>camera.position.clone().fromBufferAttribute(position,i).applyMatrix4(road.matrixWorld);
        let i=0;
        while(i<position.count && stopFace.getY(i)<=0)i++;
        const normal=point(i+1).sub(point(i)).cross(point(i+2).sub(point(i))).normalize();
        center=point(i).lerp(point(i+2),.5);
        center.y-=.165;
        eye=center.clone().addScaledVector(normal,3.8);
        eye.y-=.15;
      }
      camera.position.copy(eye);
      camera.lookAt(center);
      camera.fov=13;
      camera.updateProjectionMatrix();
      const result=render.apply(this,arguments);
      const walk=r.properties.get(road.material).uniforms?.passyWalk?.value;
      if(walk!==undefined && framesSeen.at(-1)?.walk!==walk){
        const gl=r.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
        const data=new Uint8Array(w*h*4);
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
        let red=0,green=0;
        for(let i=0;i<data.length;i+=4){
          const x=(i/4%w-w/2)/h,y=(Math.floor(i/4/w)-h/2)/h;
          if(Math.abs(x)>.11 || Math.abs(y)>.3)continue;
          if(y>0 && data[i]-data[i+1]>100)red++;
          if(y<0 && data[i+1]-data[i]>100)green++;
        }
        framesSeen.push({walk,red,green,image:r.domElement.toDataURL()});
      }
      return result;
    };
  });
}
function stance(rows){
  const contact=JSON.parse(readFileSync(manifest)).files.contact;
  const shapes=JSON.parse(readFileSync(join(dirname(manifest),'..',contact.path))).shapes;
  const road=shapes.find(s=>s.name==='collider/passy-avenue');
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(road.positions,3));
  geo.setIndex(road.indices);
  const surface=new T.Mesh(geo,new T.MeshBasicMaterial({side:T.DoubleSide}));
  const ray=new T.Raycaster();
  ray.ray.direction.set(0,-1,0);
  const gap=([x,y,z])=>{
    ray.ray.origin.set(x,y+1,z);
    const hit=ray.intersectObject(surface,false)[0];
    assert(hit,'missing avenue');
    return y-hit.point.y;
  };
  const observations=rows.map(({root,feet,...other})=>({root,feet,gaps:feet.map(gap),base:gap(root),...other}));
  writeFileSync(join(out,'stance.json'),JSON.stringify(observations));
  const stationary=[];
  let previous,since;
  for(const row of observations){
    if(previous?.id!==row.id || row.root.some((v,i)=>Math.abs(v-previous.root[i])>.001))since=row.now;
    previous=row;
    if(row.now-since>=500)stationary.push(row);
  }
  console.log('Stance samples',observations.length,'settled',stationary.length,
    'shadows',stationary.filter(r=>r.shadows.length>=2).length,
    'worst',Math.max(...stationary.flatMap(r=>r.gaps.map(Math.abs))));
  if(process.argv.includes('--sweep')){
    assert(stationary.length>=2);
    for(const row of stationary){
      assert(row.gaps.every(g=>Math.abs(g)<.015));
      assert.equal(row.shadows.length,2);
      assert(row.shadows.every(p=>Math.abs(gap(p)-.006)<.001));
    }
  }
  geo.dispose();
  surface.material.dispose();
}

async function inspectPage(tab,site,address,pin,out,region){
  await tab.call('Page.enable');
  await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:useConvoy?'('+aimConvoy.toString()+')(('+clearanceProbe.toString()+')())':'('+aim.toString()+')()'});
  await tab.call('Emulation.setDeviceMetricsOverride',{width:720,height:540,deviceScaleFactor:1,mobile:false});
  const query=new URLSearchParams({world:'ws://'+address,transport:'websocket',condition:useConvoy?'day':'night'});
  if(useConvoy && process.argv.includes('--sweep'))query.set('audit','sampling');
  await tab.call('Page.navigate',{url:site+'route.html?'+query});
  await tab.waitFor("!document.querySelector('#join-visit')?.hidden && document.querySelector('#credential')");
  await tab.evaluate("document.querySelector('#join-visit').requestSubmit()");
  if(useConvoy){
    if(process.argv.includes('--sweep')){
      await tab.waitFor('window.routeAudit?.setView');
      await tab.evaluate('requestAnimationFrame(function tick(){routeAudit.setView([-111,6,-94],[-86,0,-119]);if(!window.fleetGone)requestAnimationFrame(tick);})');
    }
    await tab.waitFor('window.fleetFrame');
    const {image,...stats}=await tab.evaluate('fleetFrame');
    writeFileSync(join(out,'convoy.png'),Buffer.from(image.split(',')[1],'base64'));
    console.log(stats);
    assert.equal(stats.contacts,8);
    assert(stats.triangles>0 && stats.triangles<=stats.contacts*256);
    assert.equal(stats.shadowCalls,1);
    assert(stats.darker>100);
    assert.equal(stats.parts,14);
    assert.equal(stats.calls,stats.parts);
    assert.equal(stats.count,7);
    assert.equal(await tab.evaluate("document.querySelector('#door-status').dataset.manifest"),pin);
    await tab.waitFor('window.proximity?.frames>=4 && proximity.alongside>0');
    if(process.argv.includes('--sweep')){
      await tab.waitFor('proximity.passed[3]');
      await tab.waitFor('proximity.passed[7]');
    }
    const {close,skinImage,detail,stanceRows,...distance}=await tab.evaluate('proximity');
    console.log(distance);
    stance(stanceRows);
    writeFileSync(join(out,'closest.png'),Buffer.from(close.split(',')[1],'base64'));
    writeFileSync(join(out,'skin.png'),Buffer.from(skinImage.split(',')[1],'base64'));
    writeFileSync(join(out,'detail.png'),Buffer.from(detail.split(',')[1],'base64'));
    assert.equal(distance.pairs,distance.actors*8);
    if(process.argv.includes('--sweep'))assert(distance.passed.every(Boolean),'incomplete crossing trace');
    assert(distance.intervals>=8 && distance.intervals%8===0);
    assert(distance.swept.metres>0,'unresolved interval between displayed poses');
    for(const key of ['armL','armR','handL','handR','legL','legR','footL','footR','head','torso'])
      assert(distance.gaps[key]>0 && Number.isFinite(distance.gaps[key]),key);
    assert(distance.skin.metres>0 && Number.isFinite(distance.skin.metres),'animated clearance unproven');
    assert(distance.clearance>0,'displayed passer overlaps a car');
    region.kill();
    await tab.waitFor('window.fleetGone');
    return;
  }
  await tab.waitFor('framesSeen.length>=3 && framesSeen.at(-1).walk');
  assert.equal(await tab.evaluate("document.querySelector('#door-status').dataset.manifest"),pin);
  // Freeze only this trial's producer. Keep the WebSocket open.
  if(process.argv.includes('--stall')){
    const before=await tab.evaluate('framesSeen.length');
    assert(region.kill('SIGSTOP'));
    try{
      await tab.waitFor('framesSeen.at(-1)?.walk===false');
      assert.equal(region.exitCode,null);
      assert.equal(await tab.evaluate('framesSeen.length'),before+1);
    }finally{
      region.kill('SIGCONT');
    }
    await tab.waitFor('framesSeen.at(-1)?.walk===true');
    console.log('Signal closed during a producer stall and reopened on fresh ticks.');
  }
  region.kill();
  await tab.waitFor('framesSeen.at(-1)?.walk===false');
  const frames=await tab.evaluate('framesSeen.slice(-4)');
  for(const [i,{image,...frame}] of frames.entries()){
    console.log(frame);
    writeFileSync(join(out,i+'.png'),Buffer.from(image.split(',')[1],'base64'));
    assert(frame.walk?frame.green>100 && frame.red<20:frame.red>100 && frame.green<20);
  }
  assert.deepEqual(frames.map(f=>f.walk),[true,false,true,false]);
}

function aimConvoy(probe){
  const hooks=window.__THREE_DEVTOOLS__=new EventTarget();
  hooks.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    const render=r.render;
    let frameNumber=0,lastTime;
    r.render=function(scene,camera){
      if(!camera.isPerspectiveCamera || !scene.isScene || r.getRenderTarget())
        return render.apply(this,arguments);
      const now=performance.now(),elapsed=now-lastTime;
      lastTime=now;
      frameNumber++;
      const parts=scene.children.filter(m=>m.name.startsWith('Passy convoy/'));
      if(!parts.length)return render.apply(this,arguments);
      const shadow=scene.getObjectByName('Road contacts');
      if(window.fleetFrame && !shadow.visible && !shadow.userData.contacts && parts.every(p=>!p.visible && p.count===0))window.fleetGone=true;
      camera.position.set(-111,6,-94);
      camera.lookAt(-86,0,-119);
      camera.fov=52;
      camera.updateProjectionMatrix();
      let calls=0,shadowCalls=0;
      shadow.onAfterRender=()=>shadowCalls++;
      for(const part of parts)part.onAfterRender=()=>calls++;
      const result=render.apply(this,arguments);
      let detail;
      const lead=scene.getObjectByName('Body panels')?.parent;
      if(lead?.visible && parts[0].count===7 && scene.getObjectByName('Cygnes lanterns')){
        const passers=scene.children.filter(m=>m.visible && m.name.startsWith('district-passer/') &&
          Math.hypot(m.position.x+96.26,m.position.z+102.7)<6);
        if(passers.length){
          const sample=window.proximity??={stanceRows:[],frames:0,alongside:0,clearance:Infinity,actors:0,pairs:0,ms:0,gaps:{},coarse:Infinity,intervals:0,longestMs:0,passed:Array(8).fill(false)};
          sample.frames++;
          const start=performance.now();
          let closest=false;
          for(const passer of passers){
            const actor=probe.skin(passer);
            const feet=['footL','footR'].map(name=>actor.groups.get(name).reduce((a,b)=>a.y<b.y?a:b).toArray());
            const footprints=scene.getObjectByName('district-walker-contact-shadows');
            const shadows=[],matrix=passer.matrixWorld.clone();
            for(let i=0;i<footprints.count;i++){
              footprints.getMatrixAt(i,matrix);
              const center=passer.position.clone().setFromMatrixPosition(matrix);
              if(center.distanceTo(passer.position)<.8)shadows.push(center.toArray());
            }
            sample.stanceRows.push({id:passer.name,now,root:passer.position.toArray(),feet,shadows});
            sample.actors++;
            for(let slot=0;slot<=7;slot++){
              const gap=probe.measure(actor,lead,parts,slot);
              sample.pairs++;
              const swept=probe.interval(passer,actor,lead,parts,slot,frameNumber);
              if(swept){
                sample.intervals++;
                if(swept.passed)sample.passed[slot]=true;
                sample.longestMs=Math.max(sample.longestMs,elapsed);
                if(!sample.swept || swept.metres<sample.swept.metres)
                  sample.swept={...swept,slot,elapsed,frameNumber};
              }
              sample.coarse=Math.min(sample.coarse,gap.coarse);
              for(const [key,value] of Object.entries(gap.gaps))
                sample.gaps[key]=Math.min(sample.gaps[key]??Infinity,value);
              if(!sample.skin || gap.metres<sample.skin.metres){
                sample.skin={...gap,vertices:actor.vertices,triangles:actor.triangles};
                closest=true;
                const frame=lead.matrixWorld.clone();
                if(slot)parts[0].getMatrixAt(slot-1,frame);
                const center=passer.position.clone().lerp(lead.position.clone().setFromMatrixPosition(frame),.42);
                center.y=passer.position.y+.88;
                const forward=lead.position.clone().setFromMatrixColumn(frame,2).normalize();
                const side=lead.position.clone().setFromMatrixColumn(frame,0).normalize();
                if(side.dot(passer.position.clone().sub(center))<0)side.negate();
                detail=camera.clone();
                detail.position.copy(center).addScaledVector(forward,5.9).addScaledVector(side,1.65);
                detail.position.y+=1.55;
                detail.lookAt(center);
                detail.fov=31;
                detail.updateProjectionMatrix();
              }
            }
          }
          sample.ms+=performance.now()-start;
          if(closest)sample.skinImage=r.domElement.toDataURL();
          const matrix=lead.matrixWorld.clone();
          for(let slot=0;slot<=7;slot++){
            if(slot)parts[0].getMatrixAt(slot-1,matrix);
            const e=matrix.elements,n=Math.hypot(e[8],e[10]);
            for(const passer of passers){
              const dx=passer.position.x-e[12],dz=passer.position.z-e[14];
              const lateral=Math.abs(dx*e[10]-dz*e[8])/n;
              const along=Math.abs(dx*e[8]+dz*e[10])/n;
              const clearance=Math.hypot(Math.max(0,lateral-.98),Math.max(0,along-2.05))-.2;
              if(along<=2.05 && lateral<4)sample.alongside++;
              if(clearance<sample.clearance)Object.assign(sample,{clearance,slot,lateral,along,
                close:r.domElement.toDataURL()});
            }
          }
        }
      }
      if(!window.fleetFrame && scene.getObjectByName('Cygnes lanterns') && parts.every(p=>p.visible && p.count===7)){
        const canvas=r.domElement;
        const copy=document.createElement('canvas');
        copy.width=canvas.width;
        copy.height=canvas.height;
        const ctx=copy.getContext('2d');
        function pixels(){
          ctx.drawImage(canvas,0,0);
          return ctx.getImageData(0,0,copy.width,copy.height).data;
        }
        const frame={parts:parts.length,count:parts[0].count,calls,contacts:shadow.userData.contacts,triangles:shadow.geometry.drawRange.count/3,
          shadowCalls,image:canvas.toDataURL(),darker:0};
        const shaded=pixels();
        shadow.visible=false;
        render.apply(this,arguments);
        shadow.visible=shadow.userData.contacts>0;
        const bare=pixels();
        for(let i=0;i<bare.length;i+=4)
          if(bare[i]+bare[i+1]+bare[i+2]-shaded[i]-shaded[i+1]-shaded[i+2]>24)frame.darker++;
        window.fleetFrame=frame;
      }
      if(detail){
        render.call(this,scene,detail);
        window.proximity.detail=r.domElement.toDataURL();
        render.apply(this,arguments);
      }
      return result;
    };
  });
}
