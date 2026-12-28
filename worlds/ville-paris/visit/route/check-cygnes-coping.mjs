// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Usage: node check-cygnes-coping.mjs MANIFEST FRESH_OUT
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {withReplayBrowser} from './recovery-browser.mjs';

const [manifest,out]=process.argv.slice(2);
await mkdir(out);
await withReplayBrowser(manifest,async(tab,pin)=>{
  await tab.call('Page.enable');
  await tab.call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await tab.call('Emulation.setDeviceMetricsOverride',{width:800,height:540,deviceScaleFactor:1,mobile:false});
  await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:`
    const tools=window.__THREE_DEVTOOLS__=new EventTarget();
    tools.addEventListener('observe',({detail:r})=>{
      if(!r.isWebGLRenderer)return;
      const render=r.render;
      r.render=function(scene,camera){
        if(!r.getRenderTarget() && camera.isPerspectiveCamera && scene.isScene)
          window.mainPass={r,scene,camera};
        return render.apply(this,arguments);
      };
    });
  `});
  const site=await tab.evaluate('location.origin');
  await tab.call('Page.navigate',{url:site+'/route.html?manifest=/manifests/'+pin+'.json&depart=cygnes&condition=sun&audit=stone'});
  await tab.waitFor('window.routeAudit?.loaded()');
  await tab.evaluate("document.querySelector('#walk').style.cssText='position:fixed;inset:0;width:800px;height:540px;max-width:none;z-index:1000';true");
  for(const [name,eye,target] of [['water',[3,-4.95,39],[1,-5.15,31]],['stairs',[-5,-.4,26],[0,-4,32]]]){
    await tab.evaluate('routeAudit.setView('+JSON.stringify(eye)+','+JSON.stringify(target)+')');
    const result=await tab.evaluate(`(()=>{
      const {r,scene,camera}=mainPass,mesh=scene.getObjectByName('Cygnes limestone coping');
      const gl=r.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
      function frame(visible){
        mesh.visible=visible;
        r.render(scene,camera);
        const pixels=new Uint8Array(w*h*4);
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
        return {pixels,triangles:r.info.render.triangles,calls:r.info.render.calls,png:r.domElement.toDataURL()};
      }
      const a=frame(false),b=frame(true);
      let changed=0;
      for(let i=0;i<a.pixels.length;i+=4)
        if(a.pixels[i]!==b.pixels[i] || a.pixels[i+1]!==b.pixels[i+1] || a.pixels[i+2]!==b.pixels[i+2])changed++;
      return {changed,w,h,triangles:b.triangles-a.triangles,calls:b.calls-a.calls,before:a.png,after:b.png};
    })()`);
    const {before,after,...metrics}=result;
    for(const [key,data] of Object.entries({before,after}))
      await writeFile(join(out,name+'-'+key+'.png'),Buffer.from(data.split(',')[1],'base64'));
    console.log(name,metrics);
    assert(metrics.changed>100 && metrics.calls===1 && metrics.triangles===740);
  }
  await tab.evaluate(`(()=>{
    const select=document.querySelector('#visit-condition');
    select.value='day';
    select.dispatchEvent(new Event('change'));
    window.riverMesh=mainPass.scene.getObjectsByProperty('isMesh',true).find(m=>m.userData.name==='water/SURF_EAU0000000000144775');
    window.flatRiver=riverMesh.material;
    window.dryRim=mainPass.scene.getObjectByName('Cygnes limestone coping').material;
    select.value='rain';
    select.dispatchEvent(new Event('change'));
    return true;
  })()`);
  await tab.evaluate('routeAudit.setView([7,-3.3,39],[0,-5,32])');
  const rain=await tab.evaluate(`(()=>{
    const {r,scene,camera}=mainPass,mesh=scene.getObjectByName('Cygnes limestone coping');
    const wet=mesh.material,blanket=wet.clone();
    const gl=r.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    function frame(material){
      mesh.material=material;
      r.render(scene,camera);
      const pixels=new Uint8Array(w*h*4);
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      return {pixels,calls:r.info.render.calls,png:r.domElement.toDataURL()};
    }
    const a=frame(dryRim),b=frame(blanket),c=frame(wet);
    blanket.dispose();
    let dry=0,exposed=0,mixed=0;
    for(let i=0;i<a.pixels.length;i+=4){
      const diff=(x,y)=>Math.max(...[0,1,2].map(j=>Math.abs(x.pixels[i+j]-y.pixels[i+j])));
      if(diff(a,b)<5)continue;
      if(diff(a,c)<=1)dry++;
      else if(diff(b,c)<=1)exposed++;
      else mixed++;
    }
    const grid=m=>r.properties.get(m).uniforms.coverHeights.value;
    const map=grid(wet);
    const path=scene.getObjectsByProperty('isMesh',true).find(m=>m.userData.name==='collider/cygnes');
    return {dry,exposed,mixed,calls:[a.calls,b.calls,c.calls],shared:map===grid(path.material),
      size:[map.image.width,map.image.height],images:[a.png,b.png,c.png]};
  })()`);
  const {images,...counts}=rain;
  for(const [i,name] of ['dry','blanket','sheltered'].entries())
    await writeFile(join(out,'rain-'+name+'.png'),Buffer.from(images[i].split(',')[1],'base64'));
  console.log('rain',counts);
  assert(counts.shared && new Set(counts.calls).size===1);
  assert(counts.dry>100 && counts.exposed>100);
  await tab.evaluate('routeAudit.setView([7,-4.75,39],[3,-5.95,35])');
  const river=await tab.evaluate(`(()=>{
    const {r,scene,camera}=mainPass,gl=r.getContext();
    const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    const water=riverMesh.material,state=water.userData.seine;
    const {rainStrength,rainHits}=r.properties.get(water).uniforms;
    function frame(material,strength){
      riverMesh.material=material;
      rainStrength.value=strength;
      r.render(scene,camera);
      const pixels=new Uint8Array(w*h*4);
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      return {pixels,calls:r.info.render.calls,png:r.domElement.toDataURL()};
    }
    const drops=scene.getObjectByName('visit-rain');
    let draws=0;
    const before=drops.onBeforeRender;
    drops.onBeforeRender=function(...args){draws++;before.apply(this,args);};
    const a=frame(flatRiver,0);
    state.dirty=true;
    const b=frame(water,0),c=frame(water,1);
    state.dirty=true;
    const d=frame(water,1);
    drops.onBeforeRender=before;
    function changed(x,y){
      let n=0;
      for(let i=0;i<x.pixels.length;i+=4)
        if(Math.max(Math.abs(x.pixels[i]-y.pixels[i]),Math.abs(x.pixels[i+1]-y.pixels[i+1]),
          Math.abs(x.pixels[i+2]-y.pixels[i+2]))>=3)n++;
      return n;
    }
    return {draws,flat:changed(a,c),impacts:changed(b,c),repeat:changed(c,d),time:state.time.value,
      hits:rainHits.value.image.data.filter((v,i)=>i%4===3 && v).length,
      calls:[a.calls,b.calls,c.calls,d.calls],frames:[a.png,b.png,c.png]};
  })()`);
  const {frames,...stats}=river;
  for(const [i,name] of ['flat','waves','hits'].entries())
    await writeFile(join(out,'river-'+name+'.png'),Buffer.from(frames[i].split(',')[1],'base64'));
  console.log('river',stats);
  assert(stats.draws===4 && stats.hits && stats.flat>1000 && stats.impacts>20 && stats.repeat===0 && stats.time===0);
  assert(stats.calls[0]===stats.calls[2] && stats.calls[1]===stats.calls[3]);
});
