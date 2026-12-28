// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createFileRegistry,fromBinary} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import {weatherCycle} from './regional-weather.js';
import {withReplayBrowser} from './recovery-browser.mjs';

const [descriptors,wire,manifest,out]=process.argv.slice(2);
const schema=createFileRegistry(fromBinary(FileDescriptorSetSchema,await readFile(descriptors))).getMessage('paris.v1.World');
const data=Uint8Array.from(JSON.parse(await readFile(wire,'utf8')));
const section=fromBinary(schema,data);
const sample=weatherCycle(section);
assert.equal(weatherCycle({}),undefined);
assert.throws(()=>weatherCycle({...section,weatherHz:0}));
assert.throws(()=>weatherCycle({...section,weather:section.weather.slice(1)}));
assert.throws(()=>weatherCycle({...section,weather:[...section.weather,section.weather.at(-1)]}));
assert.throws(()=>weatherCycle({...section,weather:section.weather.map(k=>({...k,windX:Infinity}))}));
assert.equal(section.weatherHz,30);
assert.equal(section.weather.at(-1).tick,3600);
for(let tick=0n;tick<3600n;tick++){
  const frame=sample(tick);
  assert(Math.abs(Math.hypot(frame.sunX,frame.sunY,frame.sunZ)-1)<1e-6);
  assert(frame.wetness>=0 && frame.wetness<=1);
  const late=tick+3600n*5000000000000000n;
  assert.deepEqual(sample(late),{...frame,tick:late});
}
assert.equal(sample(900n).rainMmH,6);
assert.equal(sample(1650n).rainMmH,0);
assert.equal(sample(1650n).wetness,1);
assert.equal(sample(2100n).wetness,.75);
assert.equal(sample(2850n).wetness,.375);
console.log('3600 ticks matched after 5 quadrillion cycles.');

async function replay(pin,section,riverOnly){
  const imports=document.createElement('script');
  imports.type='importmap';
  imports.textContent=JSON.stringify({imports:{three:'/three/build/three.module.js','three/addons/':'/three/examples/jsm/'}});
  document.head.append(imports);
  const T=await import('three');
  const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
  const {openContent}=await import('/route/content.js');
  const {finishRoad,visitConditions}=await import('/route/conditions.js');
  const {weatherCycle}=await import('/route/regional-weather.js');
  const sample=weatherCycle(section),stop=new AbortController(),select=document.createElement('select');
  for(const name of ['day','rain'])select.add(new Option(name,name));
  const content=await openContent(location.origin+'/',pin,stop.signal);
  const [court,contact,bytes]=await Promise.all([content.json('courtyard'),content.json('contact'),content.file('visual')]);
  const {scene:root}=await new GLTFLoader().parseAsync(bytes,'');
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(67,16/9,.08,900);
  const renderer=new T.WebGLRenderer({preserveDrawingBuffer:true,antialias:true});
  renderer.setSize(768,432);
  const gl=renderer.getContext();
  if(!gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL).includes('SwiftShader'))
    throw Error('software renderer required');
  const session={weather:sample(0n)};
  const conditions=visitConditions(scene,contact,'world',select,stop.signal,renderer,session);
  scene.add(root);
  await finishRoad(content,root,renderer,stop.signal);
  conditions.visual(root);
  if(riverOnly){
    camera.position.set(7,-4.75,39);
    camera.lookAt(3,-5.95,35);
    const river=root.getObjectsByProperty('isMesh',true).find(n=>n.material.userData.seine);
    const state=river.material.userData.seine;
    function frame(tick,force=false,legacy=false){
      session.weather=sample(BigInt(tick));
      conditions.draw(camera);
      if(force){
        state.dirty=true;
        // The control includes both scene passes at the same solar angle.
        const sun=scene.getObjectByName('Grenelle simulated sun');
        if(sun?.castShadow)sun.shadow.needsUpdate=true;
      }
      const before=state.refreshes;
      if(legacy){
        const drift=renderer.properties.get(river.material).uniforms.seineDrift.value;
        drift[0].set(24.3,.43,-.61);
        drift[1].set(10.1,-.19,-.46);
        drift[2].set(4.7,.16,-.23);
      }
      renderer.render(scene,camera);
      const pixels=new Uint8Array(768*432*4);
      gl.readPixels(0,0,768,432,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      return {pixels,fresh:state.refreshes-before,time:state.time.value,calls:renderer.info.render.calls};
    }
    function diff(a,b){
      let sum=0,n=0;
      for(let i=0;i<a.pixels.length;i+=4){
        const r=Math.abs(a.pixels[i]-b.pixels[i]),g=Math.abs(a.pixels[i+1]-b.pixels[i+1]);
        const z=Math.abs(a.pixels[i+2]-b.pixels[i+2]);
        sum+=r+g+z;
        if(Math.max(r,g,z)>5)n++;
      }
      return {n,mean:sum/(768*432*3)};
    }
    let result;
    if(riverOnly==='twilight'){
      function choose(value){
        select.value=value;
        select.dispatchEvent(new Event('change'));
      }
      choose('hours');
      function boundary(day,edge){
        const plain=frame(day);
        const first=frame(edge);
        const saved=state.blend.value;
        state.blend.value=1;
        const hard=frame(edge,true);
        state.blend.value=saved;
        const restored=frame(edge,true);
        return {calls:[plain.calls,first.calls,hard.calls],dayRefresh:plain.fresh,edgeRefresh:first.fresh,weight:saved,
          abrupt:diff(plain,hard),smooth:diff(plain,first),repeat:diff(first,restored)};
      }
      const dusk=boundary(900,901),dawn=boundary(23400,23399);
      const ticks=[1350,1351,1352,1353,1354,1355,1356,1357,1358,1359,1360];
      const cached=ticks.map(tick=>frame(tick));
      const reuse=cached.map((a,i)=>({fresh:a.fresh,time:a.time,calls:a.calls,...diff(a,frame(ticks[i],true))}));
      const midpoint=frame(1350,true);
      const moving=scene.getObjectByName('Grenelle simulated sun');
      const west=moving.position.clone();
      const morning=frame(22950,true);
      const east=moving.position.clone();
      moving.position.copy(west);
      const control=frame(22950,true);
      moving.position.copy(east);
      frame(1799,true);
      const full=frame(1800);
      select.add(new Option('night','night'));
      choose('night');
      const manual=frame(1800);
      result={dusk,dawn,reuse,fullRefresh:full.fresh,night:diff(full,manual),sameDirection:diff(midpoint,control),opposite:diff(midpoint,morning)};
    }else if(riverOnly==='still'){
      const ticks=[0,1,7,8,1350,1650,2100,2850,3600];
      const cached=ticks.map(tick=>frame(tick));
      const rows=ticks.map((tick,i)=>{
        const exact=frame(tick,true),a=cached[i];
        if(exact.fresh!==1)throw Error('missing reference refresh');
        return {tick,fresh:a.fresh,time:a.time,...diff(a,exact)};
      });
      result={rows};
    }else{
      const a=frame(3598,true),b=frame(3599,true),c=frame(3600,true),d=frame(3601,true);
      const again=frame(0,true);
      const old=frame(3599,true,true);
      result={left:diff(a,b),seam:diff(b,c),right:diff(c,d),replay:diff(c,again),old:diff(old,c)};
    }
    stop.abort();
    renderer.dispose();
    return result;
  }
  const floor=root.getObjectsByProperty('isMesh',true).find(n=>n.userData.name==='collider/'+court.support_id);
  const [start,end]=court.route_xz.slice(-2).map(([x,z])=>new T.Vector3(x,0,z));
  camera.position.copy(start).lerp(end,.53).setY(1.66);
  camera.lookAt(end.clone().setY(.35));
  // Same light after the clouds clear. Compare exposed paving with the
  // bottom of the view where the ceiling still intercepts the rain.
  function green(fraction){
    const p=start.clone().lerp(end,fraction).setY(.12).project(camera);
    const y=Math.round((p.y+1)*216)-16;
    if(y<0 || y+32>432)throw Error('paving checkpoint outside frame');
    const rgba=new Uint8Array(32*32*4);
    gl.readPixels(368,y,32,32,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    let sum=0;
    for(let i=1;i<rgba.length;i+=4)sum+=rgba[i];
    return sum/1024;
  }
  // Check shelter independently with world-space ray/triangle tests.
  const meshes=contact.shapes.map(({positions,indices})=>new T.Mesh(
    new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(positions,3)).setIndex(indices),
    new T.MeshBasicMaterial({side:T.DoubleSide})));
  const target=start.clone().lerp(end,.98).setY(.12);
  const hits=w=>new T.Raycaster(target,new T.Vector3(-1.5*w,6.4,.5*w).normalize(),.25).intersectObjects(meshes);
  if(hits(0).length || Math.abs(hits(1)[0]?.point.y-12.7)>.02 || !hits(1).length)throw Error('courtyard ray changed');
  for(const mesh of meshes){mesh.material.dispose();mesh.geometry.dispose();}
  const frames=[],images=[],vertical=[],controls=[];
  const calm=weatherCycle({...section,weather:section.weather.map(k=>({...k,windX:0,windZ:0}))});
  for(const get of [sample,calm]){
  for(const seconds of [0,30,45,55,70,95,120,45]){
    session.weather=get(BigInt(seconds*30));
    conditions.draw(camera);
    renderer.render(scene,camera);
    const rain=scene.getObjectByName('visit-rain');
    (get===sample?frames:vertical).push({seconds,open:green(.98),covered:green(.67),visible:rain.visible,opacity:rain.material.opacity,roughness:floor.material.roughness,
      tint:floor.material.color.r,selected:select.value});
    (get===sample?images:controls).push(renderer.domElement.toDataURL().split(',')[1]);
  }
  }
  session.weather=sample(1350n);
  conditions.draw(camera);
  renderer.render(scene,camera);
  if(renderer.domElement.toDataURL().split(',')[1]!==images[2])throw Error('projection restoration');
  select.value='rain';
  select.dispatchEvent(new Event('change'));
  session.weather=sample(0n);
  conditions.draw(camera);
  if(!scene.getObjectByName('visit-rain').visible || floor.material.roughness!==.28)throw Error('manual override');
  select.value='world';
  select.dispatchEvent(new Event('change'));
  conditions.draw(camera);
  if(scene.getObjectByName('visit-rain').visible)throw Error('regional re-entry');
  stop.abort();
  renderer.dispose();
  return {frames,images,vertical,controls};
}

if(manifest)await withReplayBrowser(manifest,async(tab,pin)=>{
  const schedule={weather:section.weather,weatherHz:section.weatherHz};
  if(out==='--river' || out==='--still' || out==='--twilight'){
    const still=out!=='--river';
    await tab.call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:still?'reduce':'no-preference'}]});
    const result=await tab.evaluate('('+replay.toString()+')(...'+JSON.stringify([pin,schedule,out.slice(2)])+')');
    console.log(JSON.stringify(result));
    if(out==='--twilight'){
      for(const row of [result.dusk,result.dawn]){
        assert.equal(row.calls[1],row.calls[2]);
        assert.equal(row.dayRefresh,0);
        assert.equal(row.edgeRefresh,1);
        assert(row.weight>0 && row.weight<.001);
        assert(row.abrupt.mean>1 && row.smooth.mean<row.abrupt.mean*.1);
        assert.equal(row.repeat.mean,0);
      }
      assert.equal(result.fullRefresh,1);
      assert.equal(result.night.mean,0);
      assert(result.reuse.every(x=>x.time===0 && x.mean<1));
      assert(result.sameDirection.mean<.1);
      assert(result.opposite.mean>result.sameDirection.mean);
      const cached=result.reuse.find(x=>!x.fresh),fresh=result.reuse.find(x=>x.fresh);
      assert(cached && fresh && fresh.calls>cached.calls);
      assert(result.reuse.slice(1,8).some(x=>x.fresh));
    }else if(still){
      assert.deepEqual(result.rows.map(f=>f.fresh),[1,0,0,1,1,1,1,1,1]);
      assert(result.rows.every(f=>f.time===0 && f.mean===0));
    }else{
      const {left,seam,right,replay,old}=result;
      assert.equal(replay.mean,0);
      assert(left.mean>0 && right.mean>0 && seam.mean>0);
      assert(seam.mean<=left.mean+right.mean && seam.mean<old.mean*.5);
    }
    return;
  }
  const {frames,images,vertical,controls}=await tab.evaluate('('+replay.toString()+')('+JSON.stringify(pin)+','+JSON.stringify(schedule)+')');
  console.log({frames,vertical});
  assert(frames.every(frame=>frame.selected==='world'));
  assert.deepEqual(frames.map(f=>f.visible),[false,true,true,false,false,false,false,true]);
  assert.equal(frames[1].opacity,.3);
  assert(frames[3].roughness<frames[4].roughness && frames[4].roughness<frames[5].roughness);
  assert(frames[5].tint<frames[6].tint);
  assert(vertical[4].open+3<vertical[5].open && vertical[5].open+3<vertical[6].open);
  assert(vertical.slice(4,7).every(f=>Math.abs(f.covered-vertical[0].covered)<1));
  assert(frames.slice(4,7).every(f=>Math.abs(f.open-frames[0].open)<1));
  assert(frames[4].open-vertical[4].open>20);
  assert(controls[0]===controls[6] && controls[2]===controls[7]);
  assert(frames.slice(4,7).every(f=>Math.abs(f.covered-frames[0].covered)<1));
  assert(images[0]===images[6] && images[2]===images[7],'seek changed the image');
  if(out)for(const [i,image] of images.entries())
    await writeFile(join(out,'weather-'+frames[i].seconds+'.png'),Buffer.from(image,'base64'));
  if(out){
    const cards=frames.slice(0,-1).map(({seconds},i)=>{
      const {rainMmH,wetness}=sample(BigInt(seconds*30));
      return {seconds,rain:rainMmH.toFixed(1).replace('.',','),wet:Math.round(wetness*100),image:images[i],calm:controls[i]};
    });
    await writeFile(join(out,'grenelle-meteo.html'),`<!doctype html>
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: MIT OR Apache-2.0 -->
<html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Grenelle · La pluie et le vent</title>
<style>
*{box-sizing:border-box}body{background:#10232b;color:#eff8f5;font:17px system-ui;margin:4vh auto;width:min(94vw,900px)}
h1{font-size:clamp(22px,4vw,36px)}img{width:100%;display:block;border-radius:6px}
nav{display:flex;flex-wrap:wrap;gap:6px;margin:18px 0}button{flex:auto;background:#25414b;color:inherit;cursor:pointer;font:inherit;border:0;border-radius:4px;padding:.6em}
button[aria-pressed=true]{background:#99e5cc;color:#10232b}output{display:block;color:#a8e8d6;font-variant-numeric:tabular-nums;margin:16px 0}
</style>
<h1>Grenelle · La pluie et le vent</h1>
<img id="photo" alt="Cour de Grenelle vue depuis le passage couvert">
<label><input id="wind" type="checkbox" checked> Vent de 1,58 m/s</label>
<nav aria-label="Temps écoulé"></nav><output aria-live="polite"></output>
<p>À 70 secondes, coche puis décoche le vent. La façade intercepte la pluie oblique. Sans vent, la cour reçoit la pluie et sèche progressivement. Le passage au premier plan reste abrité dans les deux cas.</p>
<script>
const frames=${JSON.stringify(cards)};
let current;
document.querySelector('#wind').onchange=()=>choose(current);
function choose(i){
  current=i;
  const f=frames[i];
  document.querySelector('#photo').src='data:image/png;base64,'+(document.querySelector('#wind').checked?f.image:f.calm);
  document.querySelector('output').textContent=f.seconds+' s  ·  Pluie '+f.rain+' mm/h  ·  Humidité hors abri '+f.wet+' %';
  document.querySelectorAll('button').forEach((b,j)=>b.setAttribute('aria-pressed',j===i));
}
frames.forEach((f,i)=>{
  const b=document.createElement('button');
  b.textContent=f.seconds+' s';
  b.onclick=()=>choose(i);
  document.querySelector('nav').append(b);
});
choose(4);
</script></html>`);
  }
});
