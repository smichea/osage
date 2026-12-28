// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {openTab} from './browser-tab.mjs';
import {click,enter,keyboardWalk} from './s6-browser-controls.mjs';

const [debugA,debugB,site,gateway,routeFile,journal,out,,courtFile]=process.argv.slice(2);
const tokens=JSON.parse(process.env.OSAGE_SCOPE_CREDS);
const route=JSON.parse(await readFile(routeFile)),court=JSON.parse(await readFile(courtFile));
const save=(name,data)=>writeFile(join(out,name+'.json'),JSON.stringify(data,null,2)+'\n');
const sha=data=>createHash('sha256').update(data).digest('hex');
const state=tab=>tab.evaluate('scopeProbe');
const guide=tab=>tab.evaluate("document.querySelector('#courtyard-guidance').textContent");
const prefix=['night','rain'];

async function monitor(){
  const {World,Session,components,types}=await import('@osage/sdk');
  const {createFileRegistry}=await import('@bufbuild/protobuf');
  const tracker=window.occupied={bodies:{},samples:[],rejections:0};
  let walker;
  const deliver=Session.prototype.deliver;
  Session.prototype.deliver=function(){
    if(!walker){
      const files=this.welcome.schemas.descriptors.file;
      walker=createFileRegistry(files.find(f=>f.package==='paris.v1'),n=>files.find(f=>f.name===n)).getMessage('paris.v1.Walker');
    }
    return deliver.apply(this,arguments);
  };
  const apply=World.prototype.apply;
  World.prototype.apply=function(packet){
    const events=apply.apply(this,arguments);
    for(const e of events){
      const id=String(e.entity);
      if(e.kind==='left'){delete tracker.bodies[id];continue;}
      if(!walker || (e.kind!=='entered' && e.typeName!==types.transform))continue;
      const body=this.get(e.entity,'paris.walker/1',walker);
      const pos=body && this.get(e.entity,types.transform,components.TransformSchema)?.translation;
      if(!pos)continue;
      const tick=packet.message.case==='state'?packet.message.value.tick:packet.message.value?.snapshotTick;
      if(tick==null)continue;
      tracker.bodies[id]={kind:body.passerBy?'passer':'player',tick:String(tick),xyz:[pos.x,pos.y,pos.z]};
    }
    return events;
  };
  const dev=window.__THREE_DEVTOOLS__;
  dev.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    const render=r.render;
    r.render=function(scene,camera){
      const result=render.apply(this,arguments);
      const objects=scene.children.filter(n=>n.name.startsWith('district-player/')||n.name.startsWith('district-passer/'));
      tracker.players=objects.filter(n=>n.name.startsWith('district-player/')).map(n=>n.name.split('/')[1]);
      const request=tracker.request;
      if(!request||tracker.samples.length>=2||performance.now()<(tracker.last||0)+140)return result;
      tracker.last=performance.now();
      const lights=[];scene.traverse(n=>{if(n.isPointLight&&n.name==='courtyard-lantern'&&n.visible&&n.intensity>0)lights.push(n.intensity);});
      const rain=scene.getObjectByName('visit-rain');
      const weather={selector:document.querySelector('#visit-condition')?.value,lamps:lights,rain:!!(rain?.visible&&rain.isLineSegments)};
      tracker.weather=weather;
      for(const root of objects){
        const id=root.name.split('/')[1],body=tracker.bodies[id];if(!body||body.kind!==request.kind||!root.visible)continue;
        if(request.id && id!==request.id)continue;
        const [x,y,z]=root.position.toArray(),[sx,sz]=request.from,[ex,ez]=request.to;
        const dx=ex-sx,dz=ez-sz,length=Math.hypot(dx,dz);
        const along=((x-sx)*dx+(z-sz)*dz)/length,lateral=((x-sx)*dz-(z-sz)*dx)/length;
        if(along<1.75 || along>length-.75 || Math.abs(lateral)>.85)continue;
        const prev=tracker.samples[0];
        if(prev && (prev.id!==id || BigInt(body.tick)<=BigInt(prev.tick)||Math.hypot(x-prev.xyz[0],z-prev.xyz[2])<.40))continue;
        if(Math.hypot(x-body.xyz[0],y-body.xyz[1],z-body.xyz[2])>.003)continue;
        const gl=r.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
        const read=()=>{const a=new Uint8Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,a);return a;};
        const shown=read();let hidden,restored;
        try{root.visible=false;render.call(this,scene,camera);hidden=read();}
        finally{root.visible=true;render.call(this,scene,camera);restored=read();}
        let pixels=0,unstable=0,box=[w,h,0,0];
        for(let i=0;i<w*h;i++){
          const j=4*i;
          if(shown[j]!==restored[j]||shown[j+1]!==restored[j+1]||shown[j+2]!==restored[j+2])unstable++;
          if(shown[j]===hidden[j]&&shown[j+1]===hidden[j+1]&&shown[j+2]===hidden[j+2])continue;
          const px=i%w,py=h-1-Math.floor(i/w);pixels++;box=[Math.min(box[0],px),Math.min(box[1],py),Math.max(box[2],px),Math.max(box[3],py)];
        }
        if(pixels<8||unstable){tracker.rejections++;continue;}
        const image=document.createElement('canvas');image.width=w;image.height=h;
        const ctx=image.getContext('2d'),raw=ctx.createImageData(w,h);
        for(let j=0;j<h;j++)raw.data.set(shown.subarray((h-j-1)*4*w,(h-j)*4*w),4*w*j);
        ctx.putImageData(raw,0,0);
        tracker.samples.push({id,kind:body.kind,tick:body.tick,xyz:[x,y,z],sdk:body.xyz,along,lateral,weather,
          pixels,unstable,box,size:[w,h],eye:camera.position.toArray(),png:image.toDataURL().split(',')[1]});
        break;
      }
      return result;
    };
  });
}

const tabs=[];
const report={stations:[[],[]],images:{},guidance:{}};
let drivers;
try{
  for(const address of [debugA,debugB])tabs.push(await openTab(address));
  await Promise.all(tabs.map((t,i)=>enter(t,tokens[i],i===0,site,gateway,prefix[i],monitor)));
  const status=()=>Promise.all(tabs.map(state));
  report.first=await status();report.object=report.first[0].object;
  const [a,b]=report.first;assert.notEqual(a.actor,b.actor);assert.notEqual(a.sessions[0],b.sessions[0]);assert.equal(a.object,b.object);
  assert.deepEqual(report.first.map(p=>p.identity),['bollard-traveller','bollard-witness']);
  await click(tabs[0],'#detach-bollard');
  await Promise.all(tabs.map(t=>t.waitFor("scopeProbe.mesh?.revision==='1' && scopeProbe.mesh.visible")));
  await tabs[0].waitFor('scopeProbe.result?.status===1');
  report.journal_sha256=sha(await readFile(journal));report.committed=await status();
  await save('committed',report.committed);
  drivers=await Promise.all(tabs.map((t,i)=>keyboardWalk(t,async row=>{
    report.stations[i].push(row);await save('stations-'+prefix[i],report.stations[i]);
  })));
  async function many(goals){for(const goal of goals)await Promise.all(drivers.map(d=>d.go(goal)));}
  async function guides(name,label){
    await Promise.all(tabs.map(t=>t.waitFor("document.querySelector('#courtyard-guidance').textContent.startsWith("+JSON.stringify(label)+")")));
    report.guidance[name]=await Promise.all(tabs.map(guide));await save('guidance',report.guidance);
  }
  const approach=[...route.route.slice(1,5).map(n=>n.xz),...court.route_xz.slice(1,-1)];
  const from=approach.at(-1),to=court.arrival_xz;
  const dx=to[0]-from[0],dz=to[1]-from[1],len=Math.hypot(dx,dz);
  const at=(along,side)=>[from[0]+(along*dx-side*dz)/len,from[1]+(along*dz+side*dx)/len];
  const arm=async(i,kind,id)=>tabs[i].evaluate('(()=>{occupied.samples=[];occupied.request='+JSON.stringify({from,to,kind,id})+';return true;})()');
  async function collect(i,label){
    const tab=tabs[i];
    try{await tab.waitFor('occupied.samples.length===2');}
    catch(e){await save('failure-'+label,await tab.evaluate('({scope:scopeProbe,weather:occupied.weather,rejections:occupied.rejections,request:occupied.request,bodies:occupied.bodies,players:occupied.players,samples:occupied.samples.map(({png,...s})=>s)})'));throw e;}
    const rows=await tab.evaluate('(()=>{occupied.request=null;return occupied.samples;})()');
    for(const [k,row] of rows.entries()){
      const bytes=Buffer.from(row.png,'base64');delete row.png;row.image_sha256=sha(bytes);
      await writeFile(join(out,label+'-'+k+'.png'),bytes);
      assert.equal(row.weather.selector,prefix[i]);
      if(i===0)assert.equal(row.weather.lamps.length,2);else assert(row.weather.rain);
    }
    report.images[label]=rows;await save('pixels',report.images);return rows[0].id;
  }
  await guides('departure','Cour de Grenelle');
  await many(approach);
  await Promise.all([drivers[0].go(at(2.3,-.28)),drivers[1].go(to)]);
  await Promise.all([drivers[0].aim(to),drivers[1].aim(from)]);
  await arm(0,'player',b.actor);
  await Promise.all([collect(0,'night-player'),drivers[1].go(at(9.7,.28))]);
  await arm(1,'player',a.actor);
  await Promise.all([collect(1,'rain-player'),drivers[0].go(at(6.1,-.28))]);
  report.meeting=await status();await save('meeting',report.meeting);
  assert(Math.hypot(report.meeting[0].pose.x-report.meeting[1].pose.x,report.meeting[0].pose.z-report.meeting[1].pose.z)<5);
  await Promise.all(drivers.map(d=>d.aim(at(8,0))));
  await Promise.all([arm(0,'passer'),arm(1,'passer')]);
  const npc=await Promise.all([collect(0,'night-passer'),collect(1,'rain-passer')]);assert.equal(npc[0],npc[1]);report.passer=npc[0];
  await many([to]); await guides('courtyard','Retour vers le pont');
  report.interior=await status();
  await many([...approach].reverse());await many([route.route[0].xz]);await guides('street','Rive de Passy');
  await Promise.all(tabs.map(t=>t.waitFor("scopeProbe.states.at(-1)?.kind==='entered' && scopeProbe.mesh.visible && scopeProbe.mesh.revision==='1'")));
  report.final=await status();
  assert.deepEqual(report.final[0].actions,[{action:'paris.detach_bollard/1',id:report.final[0].result.id,target:report.object}]);
  assert.equal(report.final[1].actions.length,0);assert.equal(report.final[0].clicks,1);
  for(const [i,p] of report.final.entries()){
    assert.deepEqual(p.sessions,report.first[i].sessions);assert.equal(p.actor,report.first[i].actor);
    assert.deepEqual(p.states.map(s=>[s.kind,s.revision]),[['entered','0'],['changed','1'],['left',undefined],['entered','1']]);
    assert.equal(p.states.at(-1).id,report.object);assert.equal(p.states.at(-1).model,report.first[i].states[0].model);
    assert.deepEqual(p.mesh,report.committed[i].mesh);
  }
  assert.equal(sha(await readFile(journal)),report.journal_sha256);
  await tabs[0].waitFor('occupied.players.includes('+JSON.stringify(b.actor)+') && occupied.bodies['+JSON.stringify(b.actor)+']');
  await tabs[1].close();tabs.pop();
  await tabs[0].waitFor('!occupied.players.includes('+JSON.stringify(b.actor)+') && !occupied.bodies['+JSON.stringify(b.actor)+']');
  report.departedPlayer=b.actor;await save('browser',report);
}finally{for(const t of tabs)await t.close();}
